'use strict';
const { toast } = require('./toast');
const consignMix = require('./consign-mix');
const handoff = require('./update-resume');
const {Recovery,durable} = require('./post-recovery');
const { timedJob } = require('./perf');
const PriceSync = require('./price-sync');
const JP = require('./job-prices');
/* =====================================================================
   LC Radar – 📤 ĐĂNG BÀI v3.1
   App tự đăng bài bán gậy lên nhóm Facebook bằng Chrome riêng của từng acc, rồi theo dõi bài:
   up bài, tự trả lời khách hỏi mua, báo khách trên máy, báo cáo nhóm / giờ / acc nào ra khách.

   Mỗi MÓN (bài đăng):
     · caption riêng cho TỪNG ACC (mỗi acc một giọng, spintax {a|b})
     · acc chính (Long chọn) – acc bị Facebook chặn thì bài tự chuyển sang acc khác, dùng caption của acc đó
     · NHÓM: 'auto' = app tự chọn theo món (nhóm cùng hãng + nhóm đa hãng ra khách nhiều nhất) | 'list' = Long chọn list
     · GIỜ:  'auto' = app tự xếp (dồn vào giờ khách hay hỏi) | 'manual' = Long chọn giờ + ngày
     · cùng món, cùng nhóm: đăng lại sau 48–72 giờ (ngẫu nhiên)

   Vì sao làm bằng trình duyệt: Meta gỡ Groups API (đăng nhóm) từ 22/04/2024 → mọi tool đăng nhóm hiện nay đều điều khiển
   trình duyệt như người thật. Tham khảo: WahuVN/facebook-group-poster, otf31/autofbpost, 0amaal89-bot/facebook-group-poster-ai,
   cry4ego/Qc-Facebook (bot bán màn hình HN – xử lý nhóm "Bán gì đó", nhóm đầy bài chờ duyệt, hỏng 3 nhóm liền thì dừng),
   duongbirken2510/AI-Money (gõ chữ trước – gắn ảnh sau – kiểm 4 điều kiện rồi mới bấm Đăng), Nongcode/TPE_OpenClaw (bộ chọn),
   HARON416/Postika (mã lỗi 1390008, "limit for pending content"), blog MultiGroupPoster / fbgroupbulkposter (tăng ≤ 30%/tuần,
   nghỉ 24–72 giờ khi bị chặn, quay lại ~40%).

   An toàn:
   · TẮT tự chạy cho tới khi Long bật · mỗi acc tự TĂNG DẦN số nhóm/ngày (bắt đầu 30, mỗi tuần sạch +30%, trần 100)
   · ngẫu nhiên hoá: giãn cách, nghỉ giữa phiên, thứ tự nhóm, giờ bắt đầu, ngày nhẹ (CN), lướt nhóm trước khi đăng, tốc độ gõ
   · Facebook cảnh báo → acc nghỉ 24–72 giờ, quay lại 40% · bấm Đăng mà không chắc → "không rõ", KHÔNG đăng lại
   ===================================================================== */
const fs = require('fs');
const path = require('path');
const C = require('./core');
const { DATA_DIR } = require('./db');
const watermark = require('./watermark');
const tong = require('./tong');
const tongCaption = require('../public/tong-caption');
const PRICE_STYLES = require('../public/price-labels').styles;
const collageRenderer = require('./collage');
const UP = require('./up-plan');
const { inPageComments, readComments } = require('./comments');
const listText = require('./list-text');
const commentReplies = require('./comment-replies');
const replyBox = require('./reply-box');
const buyerReply = require('./buyer-reply');
const { findWarning, pageText } = require('./fb-warning');
const { publicationLink, postIdFromHref, postLink, captionMatch, normalizedCaption, needsReview, readGroupStatuses, REVIEW_WAIT, reviewDelay } = require('./publication-review');
const autoReview = require('./auto-review');
const upBlock = require('./up-block');
const accHealth = require('./acc-health');
const accEase = require('./acc-ease');
const postLevels = require('./post-levels');
const postProbe = require('./post-probe');
const postRefused = require('./post-refused');
const postExpire = require('./post-expire');
const groupPool = require('./group-pool');
const SLOT_MAX = 30;   // món đặt giờ cố định gửi hết nhóm trong một lượt, nên chỉ lấy tối đa 30 nhóm tốt nhất

const MEDIA_DIR = path.join(DATA_DIR, 'media');
const MAX_IMAGES = 30, TONG_IMAGES = 12;   // mức ảnh một bài: tối đa cho mọi bài, mặc định của bài tổng
const SHOT_DIR = path.join(DATA_DIR, 'post-shots');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));
const pick = a => a[Math.floor(Math.random() * a.length)];
const pad = n => String(n).padStart(2, '0');
const dayKey = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const gidOf = url => { const m = String(url || '').match(/groups\/([^/?#\s]+)/); return m ? m[1] : ''; };
const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const hm = m => pad(Math.floor(m / 60) % 24) + ':' + pad(Math.floor(m % 60));
const H = 3600e3, DAY = 86400e3;
/* ước lượng số phút đăng n nhóm (trung bình speed/5 phút/nhóm + nghỉ dài sau mỗi ~9 nhóm) – dùng cho lịch */
const estMin = (n, s) => Math.max(5, Math.round(n * s.speed / 5 + Math.floor(Math.max(0, n - 1) / 9) * 17 * Math.min(1, s.speed / 25)));
/* v4.3: thời lượng thật của 1 phiên n nhóm khi acc đã gửi `done` nhóm trong ngày (tính cả "càng đăng nhiều càng chậm" + giãn ngày đăng nhiều) */
const estRun = (n, s, done = 0, cap = 100) => {
  let t = 0;
  for (let i = 0; i < n; i++) { const g = gapPlan(s, done + i, cap); t += Math.max(g.mean, s.busyOn && done + i >= s.busyN ? 5.5 * 60e3 : 0) / 60e3; }
  return Math.max(5, Math.round(t + Math.floor(Math.max(0, n - 1) / 9) * 17 * Math.min(1, s.speed / 25)));
};
const PLAN_DAYS = 3;   // xếp trước hôm nay + 2 ngày tới để Long duyệt trên lịch
/* số "ngẫu nhiên cố định" theo chuỗi (cùng món + nhóm + lần đăng → cùng khoảng chờ, không nhảy mỗi lần tính lại) */
const hrand = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; };
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = normalizedCaption;

/* ---------- Spintax: {a|b|{c|d}} – lồng nhau được; \| là dấu | thật ---------- */
function spin(text, random = Math.random) {
  let s = String(text || '').replace(/\\\|/g, '\u0001');
  for (let i = 0; i < 4000; i++) {
    const m = s.match(/\{([^{}]*)\}/); if (!m) break;
    const opts = m[1].split('|'); s = s.slice(0, m.index) + opts[Math.floor(random(opts.length) * opts.length)] + s.slice(m.index + m[0].length);
  }
  return s.replace(/\u0001/g, '|');
}
function spinCount(text) {
  const s = String(text || '').replace(/\\\|/g, '');
  const walk = str => { let total = 1, i = 0;
    while (i < str.length) { if (str[i] === '{') { let d = 1, j = i + 1; while (j < str.length && d) { if (str[j] === '{') d++; else if (str[j] === '}') d--; j++; }
      const inner = str.slice(i + 1, j - 1); const parts = []; let dep = 0, last = 0;
      for (let k = 0; k < inner.length; k++) { if (inner[k] === '{') dep++; else if (inner[k] === '}') dep--; else if (inner[k] === '|' && !dep) { parts.push(inner.slice(last, k)); last = k + 1; } }
      parts.push(inner.slice(last)); total *= parts.reduce((a, p) => a + walk(p), 0); i = j; } else i++; }
    return total; };
  try { return Math.min(walk(s), 1e9); } catch { return 1; }
}
function capIssues(text, banned) {
  const out = []; const t = String(text || ''); if (!t.trim()) return out;
  const st = C.strip(t);
  for (const w of banned || []) if (w && new RegExp('(?<![a-z0-9])' + C.strip(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'i').test(st)) out.push(`có chữ cấm "${w}"`);
  let d = 0, bad = false; for (const ch of t.replace(/\\\|/g, '')) { if (ch === '{') d++; else if (ch === '}') { d--; if (d < 0) { bad = true; break; } } }
  if (bad || d) out.push('ngoặc { } bị thiếu hoặc dư');
  if (/https?:\/\/|www\.|\.(com|vn|net)\b/i.test(t)) out.push('có link – nhiều nhóm tự từ chối bài có link');
  return out;
}
const bannedIn = (text, words) => capIssues(text, words).filter(x => x.startsWith('có chữ cấm')).map(x => x.match(/"(.+)"/)[1]);
const commentKey = text => C.lower(text).replace(/[\s\p{P}\uFE0F]+/gu, '');
const priceSlot = /\{\s*gi[aá]\s*(?:mx)?\s*\}/iu;

function chooseComment(templates, { price, context, banned, history, samePost, random = Math.random }) {
  const recent = new Map();
  history.forEach((text, i) => { const key = commentKey(text); if (!recent.has(key)) recent.set(key, i); });
  const used = new Set(samePost.map(commentKey));
  const pool = templates.filter(t => (price || !priceSlot.test(t)) &&
    !capIssues(t, banned).some(issue => /^(có chữ cấm|ngoặc)/.test(issue)));
  let best = '', bestRank = -1;
  function consider(t, draw) {
    const amount = require('../public/sale-input').priceVnd(price);
    const value=context || {main:amount};
    const result=PriceSync.fillPrices(t,value);
    if(result.missing && (context||amount||!price))return;
    const filled=result.missing?t.replace(/\{gi[aá]\}/gi,price):result.text;
    const text = spin(filled, draw).trim();
    const key = commentKey(text);
    if (!key || used.has(key) || bannedIn(text, banned).length) return;
    const rank = recent.get(key) ?? Infinity;
    if (rank > bestRank) { best = text; bestRank = rank; }
  }
  // Lấy mẫu ngẫu nhiên trước. Khi gặp trùng, dò thêm các lựa chọn hữu hạn để mẫu ít nhánh không bị bỏ sót.
  for (let n = 0; n < 24 && bestRank !== Infinity && pool.length; n++) consider(pool[Math.floor(random() * pool.length)], random);
  for (const t of pool) {
    if (bestRank === Infinity) break;
    for (let index = 0, more = true; index < 64 && more && bestRank !== Infinity; index++) {
      let remaining = index, combinations = 1;
      consider(t, count => {
        const option = remaining % count;
        remaining = Math.floor(remaining / count);
        combinations *= count;
        return (option + 0.5) / count;
      });
      more = index + 1 < Math.max(2, combinations);
    }
  }
  return best;
}

/* v4.3.1: khoảng số nguyên [a, b] hợp lệ trong [lo, hi] */
function rangeOf(value, lo, hi, fallback) {
  if (!Array.isArray(value) || value.length !== 2 || value.some(n => !Number.isInteger(n) || n < lo || n > hi) || value[0] > value[1]) return fallback;
  return value;
}
/* món chưa có giá: câu dự phòng để bình luận đầu / up không lặp đúng 1 câu */
const NO_PRICE_FIRST = ['còn nha ae, {ib|inbox} e {báo giá|gửi giá}', 'giá ib {ạ|nha}', '{ai|ae nào} cần ib e nha, giá {mềm|dễ thương}', 'còn {nha|ạ}, {ib|nhắn} e {hỏi thêm|coi thêm} nha']
function upEnabled(s) {
  return s.upOn && s.upPerDay > 0;
}
function firstDelay(value, fallback = [15, 60]) {
  if (!Array.isArray(value) || value.length !== 2 || value.some(n => !Number.isInteger(n) || n < 5 || n > 120) || value[0] >= value[1]) return fallback;
  return value;
}

/* ---------- Bộ chọn phần tử Facebook (VN + EN) ---------- */
const RE_COMPOSER = /^(Bạn viết gì đi|Viết gì đó|Bạn đang nghĩ gì|Viết bài|Bắt đầu thảo luận|Tạo bài viết công khai|Write something|What's on your mind|Start discussion|Create a public post)/i;
const RE_POST_BTN = /^(Đăng|Post)$/i;
const PENDING_TEXT = /(gửi để phê duyệt|chờ phê duyệt|chờ duyệt|quản trị viên sẽ xem xét|gửi (đến|cho) quản trị viên|chờ quản trị viên|submitted for approval|sent for approval|pending approval|is pending)/i;
const PENDING_LIMIT = /(đạt giới hạn nội dung đang chờ|giới hạn bài viết đang chờ|limit for pending content|reached the pending content limit)/i;
const UNAVAILABLE = /(nội dung này hiện không hiển thị|bạn hiện không xem được nội dung này|this content isn't available|this content isn.t available right now)/i;
const NOT_MEMBER = /^(Tham gia nhóm|Join group|Join Group)$/i;
const SELL_ONLY = /^(Bán gì đó|Sell something)/i;
// v4.3.13: mẫu up / bình luận đầu kiểu người thật – ngắn, viết tắt, không đều tay; mỗi dòng là 1 mẫu, dùng được {a|b}
const UP_PRICE_DEFAULT = ['{giá} nha {ae|mn}, ib e', 'còn nha, e để {giá} {có fix|fix nhẹ}', '{giá mx} thôi {ae|bác}, ib e coi kỹ'];
const UP_DEFAULT = ['up', 'up nè', '{up|Up} {nha|nhé} ae', 'còn nha ae', 'vẫn còn {ạ|nha}', 'còn hàng {ae|mn} ơi', 'ae cần ib e nha', 'up giúp e {cái|phát}', 'lên', 'up ⬆️', 'còn nha, ib e', 'chưa bán nha {ae|mn}', 'up lên cho ae {coi|tham khảo}', '{còn|vẫn còn} {fix|có fix} nha', 'ai cần ib {nhé|nha}', 'đẩy bài {ae|mn} ơi', 'up {tí|lần} nữa', 'còn {ae|mn} nha, cod toàn quốc', '{hcm|sg} gdtt đc nha ae', 'ib e {nha|nhé}, còn {ạ|nè}']
/* v3.6: bình luận đầu dưới bài của mình (15–60 phút sau khi đăng). {giá} = giá món trong Notion, viết kiểu Long (1m8, 2m5, 950k) */
// mẫu cũ (bản ≤ 4.3.12) – cài đặt còn y nguyên mẫu cũ thì coi như chưa sửa → dùng mẫu mới
const OLD_FIRST = JSON.stringify(['Giá {giá} có fix nhẹ, ib em nha', '{giá} ạ, ib em gửi thêm ảnh thật', 'Còn hàng nha, {giá} – inbox em', 'Cây đẹp, {giá} có thương lượng, ib em', 'Ai cần ib em nha, giá mềm']);
const OLD_UP = JSON.stringify(['up', 'Up', 'up ạ', 'up nha', '⬆️', 'up up', 'Up ạ', 'còn nha', 'Còn hàng nha', 'up 🔝']);
// mẫu của bản 4.3.13–4.3.17 – còn y nguyên thì cũng coi như chưa sửa
const OLD13_FIRST = JSON.stringify(['{giá} nha {ae|mọi người}, ib em', 'Giá {giá} {có fix nhẹ|fix nhẹ cho ae thiện chí|có bớt chút}, ib em {nha|ạ}', '{Còn|Còn hàng} nha, {giá} {ib|inbox} em', '{giá} {ạ|nha}, ai cần {ib|nhắn} em {coi kỹ|hỏi thêm} nha', 'Cây {đẹp|ngon} nha ae, {giá} {có thương lượng|thương lượng nhẹ}', '{Ae|Ai} cần cứ ib em, {giá} {có fix|fix được}', 'Để lại {giá} nha, {ib|inbox} em', '{giá} cho ae nào cần, ib em {nha|nhé}', 'em để {giá}, {ib|inbox} em nha', '{Còn hàng|Cây còn} nha {ae|mọi người}, ib em']);
const OLD13_UP = JSON.stringify(['{up|Up}', 'up {nè|nha|ạ}', '{còn|Còn} {nha|nha ae|ạ}', 'vẫn còn {nha|ạ|nha ae}', '{Còn hàng|cây còn} nha {ae|mọi người}', '{ae|ai} cần ib em {nha|ạ}', 'up {giúp|cho} em {cái|phát}', 'lên', 'up ⬆️', 'còn nha, ib em', 'chưa bán nha {ae|mn}']);
// v4.3.18: 20 mẫu bình luận đầu + 20 mẫu up kiểu người thật (viết tắt e/ae/mn/ib/cod/gdtt như bình luận Radar đọc được)
const FIRST_DEFAULT = ['{giá} nha {ae|mn}, ib e', 'giá {giá} {có fix|fix nhẹ} cho ae thiện chí', '{giá} {ạ|nha}, {ib|inbox} e {coi kỹ|hỏi thêm} nhé', 'e để {giá}, ae cần ib e nha', '{giá} thôi ae, ib e {nha|nhé}', 'cây {còn|vẫn còn} nha, {giá} {fix|có fix}', '{ai|ae nào} cần ib e, {giá} {thương lượng|tl} nhẹ', '{giá} {ship cod|có cod} toàn quốc nha ae', '{hcm|sg} - bd {gdtt|coi trực tiếp} đc nha, {giá}', 'tình trạng như trên bài nha, {giá}', '{ib|inbox} e {nha|nhé}, {giá} {có bớt|bớt chút} cho ae {thiện chí|lấy liền}', '{giá} {nhé|nha}, ae lấy liền e bớt', '{giá}, {ae|ai} quan tâm {ib|nhắn} e {nha|ạ}', '{giá} {chốt|fix} nhẹ, {gdtt|coi trực tiếp} hcm - bd', '{giá} {ạ|nè}, ae ở xa e ship cod', '{giá} nha, ib e trao đổi thêm', '{giá} {nha|nhé} ae, {inbox|ib} e {liền|nha}', 'còn nha ae, {ib|inbox} e {báo giá|gửi giá}', 'giá ib {ạ|nha}, {ae|ai} cần nhắn e', '{còn hàng|cây còn} nha {ae|mn}, ib e {nhé|nha}']
const PACE = { nhanh: 15, vua: 25, cham: 40 };   // phút cho 5 nhóm (trung bình) – "tuy" = dùng ô Tốc độ
const PRESENCE_TXT = ['Tắt', 'Ít', 'Vừa', 'Nhiều'];
// mẫu của bản ≤ 5.49 có câu "em inbox rồi ạ" trong khi app không nhắn tin → khách ngồi chờ
const OLD_REPLY = JSON.stringify(['ib em nha', 'Ib em nhé', 'em ib rồi nha', 'check ib nha', 'em inbox rồi ạ', 'ib e nha', 'Em nhắn rồi nha', 'ib mình nha', 'em ib ạ']);
const REPLY_DEFAULT = ['ib em nha', 'Ib em nhé', '{ib|inbox} em {nha|nhé} bạn', 'ib e nha', 'ib mình nha', 'bạn ib em {nha|nhé}', 'ib em {gửi thêm ảnh|coi thêm} nha', '{nhắn|ib} em {nha|nhé}'];
const SOLD_IN_STOCK = 'Kho ghi món đã bán';
const SOLD_ON_DRIVE = 'Ảnh món nằm trong thư mục Đã Bán';

class Blocked extends Error { constructor(m) { super(m); this.blocked = true; } }

/* ---------- đọc file .xlsx (file list của MGP) không cần thư viện ---------- */
function readXlsx(buf) {
  const zlib = require('zlib'); const files = {};
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('Không phải file xlsx');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString(); p += 46 + nl + xl + cl;
    if (!/^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/.test(name)) continue;
    const d0 = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.slice(d0, d0 + csize);
    files[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
  }
  const dec = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const ss = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
  const rows = [];
  for (const r of (files['xl/worksheets/sheet1.xml'] || '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const c of r[1].matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const t = (c[1].match(/t="(\w+)"/) || [])[1], v = ((c[2] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1], is = ((c[2] || '').match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1];
      cells.push(t === 's' ? ss[Number(v)] : t === 'inlineStr' ? dec(is || '') : dec(v || ''));
    }
    rows.push(cells);
  }
  return rows;
}

/* ===================================================================== */
class PostStore {
  constructor(db) {
    this.db = db; this._stmt = Object.create(null); const x = db.db;
    upBlock.table(x);
    accHealth.table(x);
    postProbe.table(x);
    postRefused.table(x);
    postExpire.table(x);
    x.exec(`CREATE TABLE IF NOT EXISTS pupdate_work (acc TEXT, pos INTEGER, kind TEXT, ref TEXT, runId INTEGER, planId INTEGER, payload TEXT NOT NULL, PRIMARY KEY(acc,pos));
      CREATE TABLE IF NOT EXISTS plist (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, note TEXT DEFAULT '', createdAt INTEGER);
      CREATE TABLE IF NOT EXISTS plist_groups (listId INTEGER, gid TEXT, url TEXT, name TEXT DEFAULT '', pos INTEGER DEFAULT 0, PRIMARY KEY (listId, gid));
      CREATE TABLE IF NOT EXISTS pjob (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, itemId TEXT DEFAULT '', acc TEXT, caption TEXT, images TEXT DEFAULT '[]', lists TEXT DEFAULT '[]',
        times TEXT DEFAULT '[]', days TEXT DEFAULT '[]', active INTEGER DEFAULT 1, note TEXT DEFAULT '', color INTEGER DEFAULT 0, createdAt INTEGER, updatedAt INTEGER);
      CREATE TABLE IF NOT EXISTS prun (id INTEGER PRIMARY KEY AUTOINCREMENT, jobId INTEGER, acc TEXT, slot TEXT, kind TEXT DEFAULT 'lich', status TEXT DEFAULT 'cho',
        total INTEGER DEFAULT 0, ok INTEGER DEFAULT 0, pending INTEGER DEFAULT 0, fail INTEGER DEFAULT 0, msg TEXT DEFAULT '', createdAt INTEGER, startedAt INTEGER, endedAt INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS prun_slot ON prun (jobId, slot) WHERE kind = 'lich';
      CREATE TABLE IF NOT EXISTS plog (id INTEGER PRIMARY KEY AUTOINCREMENT, runId INTEGER, jobId INTEGER, acc TEXT, gid TEXT, url TEXT, name TEXT, status TEXT, msg TEXT DEFAULT '', text TEXT DEFAULT '', t INTEGER);
      CREATE INDEX IF NOT EXISTS plog_t ON plog (t); CREATE INDEX IF NOT EXISTS plog_gid ON plog (gid, t);
      CREATE INDEX IF NOT EXISTS plog_job_gid_t ON plog (jobId, gid, t);
      CREATE INDEX IF NOT EXISTS plog_acc_gid_t ON plog (acc, gid, t);
      CREATE TABLE IF NOT EXISTS ppost (id INTEGER PRIMARY KEY AUTOINCREMENT, jobId INTEGER, acc TEXT, gid TEXT, groupName TEXT DEFAULT '', link TEXT DEFAULT '', status TEXT, text TEXT DEFAULT '',
        postedAt INTEGER, hour INTEGER, ups INTEGER DEFAULT 0, upsMax INTEGER DEFAULT 0, nextUpAt INTEGER DEFAULT 0, nextCheckAt INTEGER DEFAULT 0, lastCheckAt INTEGER DEFAULT 0,
        cmts INTEGER DEFAULT 0, buyers INTEGER DEFAULT 0, linkTries INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS ppost_job ON ppost (jobId, gid, postedAt); CREATE INDEX IF NOT EXISTS ppost_acc ON ppost (acc, postedAt);
      CREATE TABLE IF NOT EXISTS pcmt (id INTEGER PRIMARY KEY AUTOINCREMENT, postId INTEGER, author TEXT, authorId TEXT DEFAULT '', text TEXT, kind TEXT, buyer INTEGER DEFAULT 0, seenAt INTEGER,
        replyAt INTEGER DEFAULT 0, replied INTEGER DEFAULT 0, replyText TEXT DEFAULT '', handled INTEGER DEFAULT 0, UNIQUE (postId, author, text));
      CREATE TABLE IF NOT EXISTS pgstate (acc TEXT, gid TEXT, state TEXT, until INTEGER, note TEXT DEFAULT '', t INTEGER, PRIMARY KEY (acc, gid));
      CREATE TABLE IF NOT EXISTS pup (id INTEGER PRIMARY KEY AUTOINCREMENT, postId INTEGER, n INTEGER, at INTEGER, kind TEXT DEFAULT 'up', doneAt INTEGER DEFAULT 0, skipNote TEXT DEFAULT '');
      CREATE INDEX IF NOT EXISTS pup_post ON pup (postId, doneAt, at);
      CREATE TABLE IF NOT EXISTS pplan (id INTEGER PRIMARY KEY AUTOINCREMENT, acc TEXT, day TEXT, at INTEGER, size INTEGER, status TEXT DEFAULT 'cho', done INTEGER DEFAULT 0, msg TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS pact (acc TEXT, kind TEXT, t INTEGER); CREATE INDEX IF NOT EXISTS pact_t ON pact (acc, t);`);
    // v3.1: thêm cột cho món
    for (const [c, d] of [['wm', "TEXT DEFAULT ''"], ['captions', "TEXT DEFAULT '{}'"], ['groupMode', "TEXT DEFAULT 'list'"], ['timeMode', "TEXT DEFAULT 'manual'"], ['status', "TEXT DEFAULT 'dang'"], ['maxGroups', 'INTEGER DEFAULT 0'], ['soldAt', 'INTEGER DEFAULT 0'], ['firstTexts', "TEXT DEFAULT '[]'"], ['upTexts', "TEXT DEFAULT '[]'"], ['kind', "TEXT DEFAULT ''"], ['srcDir', "TEXT DEFAULT ''"], ['price', 'INTEGER DEFAULT 0'], ['priceUp','INTEGER'], ['members', "TEXT DEFAULT '[]'"], ['collage', "TEXT DEFAULT '{}'"]])
      try { x.exec(`ALTER TABLE pjob ADD COLUMN ${c} ${d}`); } catch { }
    // v3.6: cảnh báo trước lượt + bình luận đầu
    try { x.exec(`ALTER TABLE prun ADD COLUMN warn TEXT DEFAULT ''`); } catch { }
    if (!x.prepare("SELECT 1 FROM pragma_table_info('prun') WHERE name = 'uncertain'").get()) {
      x.exec('ALTER TABLE prun ADD COLUMN uncertain INTEGER NOT NULL DEFAULT 0');
    }
    if (!x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = 'itemId'").get()) {
      x.exec('BEGIN IMMEDIATE');
      try {
        x.exec("ALTER TABLE ppost ADD COLUMN itemId TEXT NOT NULL DEFAULT ''");
        x.exec("UPDATE ppost SET itemId = COALESCE((SELECT j.itemId FROM pjob j WHERE j.id = ppost.jobId), '')");
        x.exec('COMMIT');
      } catch (e) {
        try { x.exec('ROLLBACK'); } catch { }
        throw e;
      }
    }
    x.exec('CREATE INDEX IF NOT EXISTS ppost_by_item_time ON ppost(itemId,postedAt)');
    x.exec('CREATE INDEX IF NOT EXISTS ppost_review ON ppost (gid, status, itemId)');
    for (const [c, d] of [['firstAt', 'INTEGER DEFAULT 0'], ['firstDone', 'INTEGER DEFAULT 0'], ['firstText', "TEXT DEFAULT ''"]]) try { x.exec(`ALTER TABLE ppost ADD COLUMN ${c} ${d}`); } catch { }
    // v5.1.0: giá bán lúc đăng (VND) để biết bài nào còn mang giá cũ sau khi em đổi giá trên Notion
    if (!x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name='coverInfo'").get())
      x.exec("ALTER TABLE ppost ADD COLUMN coverInfo TEXT NOT NULL DEFAULT ''");
    try { x.exec('ALTER TABLE ppost ADD COLUMN priceAt INTEGER NOT NULL DEFAULT 0'); } catch { }
    // v3.4: phiên tự xếp chốt trước món → nhóm (Long duyệt trên lịch), khoá / bỏ / dời được
    for (const [c, d] of [['tasks', "TEXT DEFAULT '[]'"], ['locked', 'INTEGER DEFAULT 0'], ['runId', 'INTEGER DEFAULT 0'], ['userDel', 'INTEGER DEFAULT 0']])
      try { x.exec(`ALTER TABLE pplan ADD COLUMN ${c} ${d}`); } catch { }
    try { x.exec('CREATE INDEX IF NOT EXISTS pplan_day ON pplan (acc, day)'); } catch { }
    if (!x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = 'reviewedAt'").get()) {
      x.exec('BEGIN IMMEDIATE');
      try {
        x.exec(`ALTER TABLE ppost ADD COLUMN reviewedAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE ppost ADD COLUMN nextReviewAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE ppost ADD COLUMN confirmedAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE ppost ADD COLUMN publishedAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE ppost ADD COLUMN facebookId TEXT NOT NULL DEFAULT '';
          ALTER TABLE ppost ADD COLUMN reviewNote TEXT NOT NULL DEFAULT '';
          ALTER TABLE ppost ADD COLUMN reason TEXT NOT NULL DEFAULT '';
          ALTER TABLE ppost ADD COLUMN title TEXT NOT NULL DEFAULT '';
          ALTER TABLE plog ADD COLUMN publicationId INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pact ADD COLUMN scheduledAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pact ADD COLUMN confirmedAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE prun ADD COLUMN hiddenAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pplan ADD COLUMN hiddenAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pjob ADD COLUMN archivedAt INTEGER NOT NULL DEFAULT 0;
          CREATE INDEX ppost_review_due ON ppost(acc, status, nextReviewAt, postedAt);
          CREATE INDEX ppost_sent ON ppost(postedAt);
          CREATE INDEX plog_publication ON plog(publicationId) WHERE publicationId > 0;
          UPDATE plog AS l SET publicationId = COALESCE((
            SELECT p.id FROM ppost p WHERE p.jobId = l.jobId AND p.gid = l.gid AND p.acc = l.acc
              AND p.text = l.text AND p.postedAt BETWEEN l.t - 180000 AND l.t + 3000
            ORDER BY p.postedAt DESC LIMIT 1
          ), 0) WHERE l.status IN ('ok','cho_duyet','khong_ro');
          UPDATE ppost AS p SET title = COALESCE((SELECT j.title FROM pjob j WHERE j.id = p.jobId),''),
            reason = COALESCE((SELECT l.msg FROM plog l WHERE l.publicationId = p.id AND l.publicationId > 0 ORDER BY l.id DESC LIMIT 1),''),
            confirmedAt = CASE WHEN p.status = 'ok' AND p.link != '' THEN
              COALESCE((SELECT l.t FROM plog l WHERE l.publicationId = p.id AND l.publicationId > 0 AND l.status = 'ok' ORDER BY l.t LIMIT 1), 0)
              ELSE 0 END;`);
        x.exec('COMMIT');
      } catch (e) {
        x.exec('ROLLBACK');
        throw e;
      }
    }
    // v4.3: Long chốt – mỗi acc 120–150 nhóm/ngày, đăng lại cùng nhóm sau 24–36 giờ, khung giờ 06:00–24:00
    { const cur = db.getSettings();
      if (!cur.postV43) {
        const ramp = {};
        for (const [a, r] of Object.entries(cur.postRamp || {})) ramp[a] = r && Date.now() - (r.lastWarn || 0) > 7 * DAY ? { ...r, cap: Math.max(Number(r.cap) || 0, 120), since: Date.now() } : r;
        db.saveSettings({ postRampStart: Math.max(Number(cur.postRampStart) || 0, 120), postRampMax: Math.max(Number(cur.postRampMax) || 0, 150), postRamp: ramp,
          postRepostMin: 24, postRepostMax: 36, postV43: true,
          postWindow: (w => [toMin(w[0]) < 360 ? w[0] : '06:00', toMin(w[1]) > 1439 ? w[1] : '23:59'])(Array.isArray(cur.postWindow) && cur.postWindow.length === 2 ? cur.postWindow : ['06:00', '23:59']) });
      } }
    // v4.3.1: lần đối soát đầu (8/12 sáng) đếm 2 lần liền nhau → trả các lượt "Không tìm thấy" do đối soát về "cần đối soát" (không đụng lượt em bấm Bỏ qua)
    { const cur = db.getSettings(); if (!cur.postV431 && x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = 'reviewTries'").get()) {
      x.exec(`UPDATE ppost SET status = 'khong_ro', reviewTries = 0, nextReviewAt = 0, reason = 'Trả lại: lần đối soát trước đếm sai' WHERE status = 'khong_thay' AND reason LIKE 'Không tìm thấy bài trên Facebook sau%'`);
      db.saveSettings({ postV431: true }); } }
    const hasPostColumn = x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = ?");
    if (!hasPostColumn.get('upNote')) x.exec("ALTER TABLE ppost ADD COLUMN upNote TEXT NOT NULL DEFAULT ''");
    if (!hasPostColumn.get('rootDiagAt')) x.exec('ALTER TABLE ppost ADD COLUMN rootDiagAt INTEGER NOT NULL DEFAULT 0');
    if (!x.prepare("SELECT 1 FROM pragma_table_info('pact') WHERE name = 'facebookCommentId'").get()) x.exec("ALTER TABLE pact ADD COLUMN facebookCommentId TEXT NOT NULL DEFAULT ''");
    // v4.3: số lần đối soát đọc đủ trang mà không thấy bài → 2 lần (hoặc quá 3 ngày) thì chuyển "Không tìm thấy"
    if (!x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = 'reviewTries'").get()) x.exec('ALTER TABLE ppost ADD COLUMN reviewTries INTEGER NOT NULL DEFAULT 0');
    if (!x.prepare("SELECT 1 FROM pragma_table_info('ppost') WHERE name = 'reviewTriedAt'").get()) x.exec('ALTER TABLE ppost ADD COLUMN reviewTriedAt INTEGER NOT NULL DEFAULT 0');
    // v4.2: bình luận đã lưu mà không có mã bình luận Facebook = không chứng minh được thuộc bài mình (bản cũ đọc nhầm bài khác) → ẩn (không xoá)
    if (!db.getSettings().postCmtV3 && x.prepare("SELECT 1 FROM pragma_table_info('pcmt') WHERE name = 'facebookId'").get()) try {
      const bad = x.prepare("SELECT id, postId FROM pcmt WHERE facebookId = '' AND dismissedAt = 0").all();
      const now = Date.now();
      x.exec('BEGIN IMMEDIATE');
      try {
        x.prepare("UPDATE pcmt SET dismissedAt = ?, replyAt = 0 WHERE facebookId = '' AND dismissedAt = 0").run(now);
        for (const postId of new Set(bad.map(r => r.postId))) x.prepare(`UPDATE ppost SET (cmts, buyers) = (
          SELECT COUNT(*), COALESCE(SUM(buyer = 1), 0) FROM pcmt WHERE postId = ? AND verified = 1 AND dismissedAt = 0) WHERE id = ?`).run(postId, postId);
        x.exec('COMMIT');
      } catch (e) { x.exec('ROLLBACK'); throw e; }
      db.saveSettings({ postCmtV3: true });
      if (bad.length) db.log('info', `Đăng bài: ẩn ${bad.length} bình luận cũ không kiểm chứng được là của bài mình (bản cũ đọc nhầm bài khác)`);
    } catch (e) { db.log('warn', 'Không dọn được bình luận cũ: ' + e.message); }
    if (!x.prepare("SELECT 1 FROM pragma_table_info('pcmt') WHERE name = 'verified'").get()) {
      x.exec('BEGIN IMMEDIATE');
      try {
        x.exec(`ALTER TABLE pcmt ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pcmt ADD COLUMN dismissedAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pcmt ADD COLUMN facebookId TEXT NOT NULL DEFAULT '';
          ALTER TABLE pact ADD COLUMN postId INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE pact ADD COLUMN text TEXT NOT NULL DEFAULT '';
          CREATE UNIQUE INDEX pcmt_facebook ON pcmt(postId, facebookId) WHERE facebookId != '';
          CREATE INDEX pact_post ON pact(postId) WHERE postId > 0;
          UPDATE pcmt SET replyAt = 0 WHERE verified = 0;
          UPDATE ppost SET cmts = 0, buyers = 0;`);
        x.exec('COMMIT');
      } catch (e) {
        x.exec('ROLLBACK');
        throw e;
      }
    }
    if (!x.prepare("SELECT 1 FROM pragma_table_info('pcmt') WHERE name = 'askedAt'").get())
      x.exec('ALTER TABLE pcmt ADD COLUMN askedAt INTEGER NOT NULL DEFAULT 0');
    if (!x.prepare("SELECT 1 FROM pragma_table_info('pcmt') WHERE name = 'replyNote'").get())
      x.exec("ALTER TABLE pcmt ADD COLUMN replyNote TEXT NOT NULL DEFAULT ''");
    if (!db.getSettings().postBuyerV1) {
      for (const postId of buyerReply.relabel(x, Date.now() - 7 * DAY)) this.updateCommentCounts(postId);
      db.saveSettings({ postBuyerV1: true });
    }
    require('./inbox-schema').install(this);
    JP.install(x);
    x.exec("CREATE UNIQUE INDEX IF NOT EXISTS pact_confirmed_comment ON pact(postId,facebookCommentId) WHERE facebookCommentId != ''");
    for (const j of x.prepare(`SELECT id, acc, caption, captions FROM pjob`).all()) {   // caption cũ (1 bản) → bản của acc chính
      let cs = {}; try { cs = JSON.parse(j.captions || '{}'); } catch { }
      if (!Object.keys(cs).length && j.caption) x.prepare('UPDATE pjob SET captions = ? WHERE id = ?').run(JSON.stringify({ [j.acc || 'ba']: j.caption }), j.id);
    }
    if (!db.getSettings().captionPrice512) {
      for(const j of this.jobs()) if(j.active&&j.status!=='daban') JP.rewrite(x,j,this.priceContext(j));
      db.saveSettings({captionPrice512:true});
    }
    if (!db.getSettings().postV31) { db.saveSettings({ postV31: true, postGroupGapHours: 6 }); }   // v3.0 để 20 giờ; v3.1: 6 giờ giữa 2 món khác nhau, cùng món thì 48–72 giờ
    groupPool.table(x);
    if (!db.getSettings().postPool565) this.raiseLimits();
    if (!x.prepare('SELECT COUNT(*) n FROM plist').get().n) {   // lần đầu: nạp 8 list gọn (03/12)
      try { for (const l of JSON.parse(fs.readFileSync(path.join(__dirname, 'post-lists-seed.json'), 'utf8'))) this.saveList(l); db.log('info', 'Đăng bài: nạp sẵn 8 list nhóm (bản gọn 03/12)'); } catch (e) { db.log('warn', 'Không nạp được list mẫu: ' + e.message); }
    }
  }
  get x() { return this.db.db; }
  /* 24/12 Long chốt: 140 lượt mỗi ngày mỗi acc, dùng tối đa 200 nhóm. Acc đang nghỉ hoặc bị cảnh báo trong 14 ngày thì giữ mức đã hạ, tự tăng lại dần. */
  raiseLimits(now = Date.now()) {
    const s = this.db.getSettings(), ramp = { ...s.postRamp }, targets = { ...s.postAccTargets };
    for (const [acc, r] of Object.entries(ramp)) if (Number(s.postPausedUntil?.[acc] || 0) < now && now - (r.lastWarn || 0) > 14 * DAY) ramp[acc] = { ...r, cap: 140 };
    for (const [acc, n] of Object.entries(targets)) if (n > 0) targets[acc] = 140;
    this.db.saveSettings({ postPool565: true, postRampStart: 140, postRampMax: 140, postAutoGroupsMax: 200, postRamp: ramp, postAccTargets: targets });
  }
  statement(name, sql) { return this._stmt[name] ||= this.x.prepare(sql); }
  withPlanContext(work) {
    if (this._planCtx) return work();
    const now = Date.now();
    const latest = (key, sql) => new Map(this.statement(key, sql).all().map(r => [r.owner + '|' + r.gid, r.t || 0]));
    const ctx = {
      settings: this.settings(), jobs: this.jobs(),
      lastPost: latest('planLastPost', `SELECT jobId owner, gid, MAX(t) t FROM plog
        WHERE status IN ('ok','cho_duyet','khong_ro') GROUP BY jobId, gid`),
      lastInGroup: latest('planLastInGroup', `SELECT acc owner, gid, MAX(t) t FROM plog
        WHERE status IN ('ok','cho_duyet','khong_ro') GROUP BY acc, gid`),
      gstate: new Map(this.statement('planGstate', 'SELECT * FROM pgstate WHERE until > ?').all(now).map(r => [r.acc + '|' + r.gid,r])),
      unresolved: new Set(), groups: new Map(), eligibility: new Map(), stock: new Map(), countToday: new Map(),
      items: new Map(this.statement('planItems', 'SELECT id, status, price, priceUp FROM items').all().map(r => [r.id,r]))
    };
    for (const r of this.statement('planUnresolved', `SELECT gid, jobId, itemId FROM ppost WHERE postedAt > ?
      AND (status IN ('gui','cho_duyet','khong_ro') OR (status = 'ok' AND COALESCE(link,'') = ''))`).all(now - 7 * DAY)) {
      ctx.unresolved.add(r.gid + '|' + r.jobId);
      if (r.itemId) ctx.unresolved.add(r.gid + '|item:' + r.itemId);
    }
    // Ảnh chụp chỉ sống trong một lượt đọc / xếp lịch. Bài lưu trữ không có trong jobs.
    ctx.itemsOf = new Map(ctx.jobs.map(j => [j.id, new Set(this.jobItems(j))]));
    ctx.postedDay = new Map();
    ctx.plogDay = new Map();
    ctx.day = new Map();
    const from = new Date(now).setHours(0, 0, 0, 0);
    this.loadPlanDays(ctx, from);
    this._planCtx = ctx;
    try { return work(); } finally { this._planCtx = null; }
  }
  loadPlanDays(ctx, from) {
    // Lịch sử chỉ cần khi người dùng xem ngày cũ. Nạp bù phần chưa có, không tính trùng.
    const until = ctx.from ?? Number.MAX_SAFE_INTEGER;
    for (const r of this.statement('planPostedDay', `SELECT DISTINCT gid,jobId,postedAt FROM ppost
      WHERE postedAt>=? AND postedAt<? AND status IN ('ok','cho_duyet','khong_ro')`).all(from, until)) {
      const key = r.gid + '|' + dayKey(r.postedAt);
      if (!ctx.postedDay.has(key)) ctx.postedDay.set(key, new Set());
      ctx.postedDay.get(key).add(r.jobId);
    }
    for (const r of this.statement('planLogDay', `SELECT acc,gid,date(t/1000,'unixepoch','localtime') d,COUNT(*) n
      FROM plog WHERE t>=? AND t<? AND status IN ('ok','cho_duyet','khong_ro') GROUP BY acc,gid,d`).all(from, until)) {
      // v5.32.1: đếm riêng từng acc (khoá acc|gid|ngày) và tổng mọi acc (gid|ngày)
      ctx.plogDay.set(r.acc + '|' + r.gid + '|' + r.d, r.n);
      ctx.plogDay.set(r.gid + '|' + r.d, (ctx.plogDay.get(r.gid + '|' + r.d) || 0) + r.n);
    }
    ctx.from = from;
  }
  planDayInfo(at) {
    const ctx = this._planCtx;
    const ts = +at;
    if (ctx?.day.has(ts)) return ctx.day.get(ts);
    const d = new Date(ts), key = dayKey(d), from = d.setHours(0,0,0,0);
    const info = { from, key, regular: d.setDate(d.getDate()+1) === from + DAY };
    if (ctx) {
      if (from < ctx.from) this.loadPlanDays(ctx, from);
      ctx.day.set(ts, info);
    }
    return info;
  }
  planValue(cache, key, read) {
    if (!cache) return read();
    if (!cache.has(key)) cache.set(key, read());
    return cache.get(key);
  }
  settings() {
    if (this._planCtx) return this._planCtx.settings;
    const s = this.db.getSettings();
    const accs = Array.isArray(s.postAccounts) && s.postAccounts.length ? s.postAccounts : [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }, { id: 'er', name: 'Eric Ngô' }];
    const win = Array.isArray(s.postWindow) && s.postWindow.length === 2 ? s.postWindow : ['06:00', '23:59'];
    const pace = ['nhanh', 'vua', 'cham', 'tuy'].includes(s.postPace) ? s.postPace : (Number(s.postSpeed) && Number(s.postSpeed) !== 25 ? 'tuy' : 'vua');
    return { on: !!s.postAuto, accs, pace, speed: pace === 'tuy' ? Number(s.postSpeed) || 25 : PACE[pace], speedTuy: Number(s.postSpeed) || 25,
      // v3.6 bảo vệ acc (theo MultiGroupPoster: extra-safe pacing, slow down on busy days, natural presence, randomize order) + bình luận đầu + đổi nhẹ ảnh
      winMode: ['an', 'nho', 'hien'].includes(s.postWinMode) ? s.postWinMode : 'an',   // v3.6.1: cửa sổ Chrome lúc máy đăng: ẩn ra ngoài màn hình / thu nhỏ / hiện
      extraSafe: s.postExtraSafe !== false, busyOn: s.postBusyOn !== false, busyN: Math.max(5, Number(s.postBusyN) || 20), shuffle: s.postShuffle !== false,
      presence: [0, 1, 2, 3].includes(Number(s.postPresence)) ? Number(s.postPresence) : 2, imgVary: s.postImgVary !== false,
      watermark: {...watermark.DEFAULTS,...s.postWatermark},
      firstOn: s.postFirstOn !== false, firstTexts: Array.isArray(s.postFirstTexts) && s.postFirstTexts.length && ![OLD_FIRST, OLD13_FIRST].includes(JSON.stringify(s.postFirstTexts)) ? s.postFirstTexts : FIRST_DEFAULT,
      firstDelay: firstDelay(s.postFirstDelay),
      upDelay: rangeOf(s.postUpDelay, 1, 48, [2, 8]), upCount: rangeOf(s.postUpCount, 0, 5, [1, 2]), upGap: rangeOf(s.postUpGap, 2, 72, [6, 20]), rampStart: Number(s.postRampStart) || 140, rampMax: Number(s.postRampMax) || 140, ramp: s.postRamp || {},
      upPerDay: Math.max(0, Math.min(8, Number.isFinite(Number(s.postUpPerDay)) ? Math.round(Number(s.postUpPerDay)) : 5)), upDays: Math.max(1, Math.min(5, Math.round(Number(s.postUpDays)) || 3)),
      upPricePct: Math.max(0, Math.min(100, Number.isFinite(Number(s.postUpPricePct)) ? Number(s.postUpPricePct) : 20)), upWin: UP.windowOf(s.postUpWindow), upWinTxt: Array.isArray(s.postUpWindow) && s.postUpWindow.length === 2 ? s.postUpWindow : ['07:00', '23:00'],
      upShare: Math.max(0.1, Math.min(1, Number(s.postUpShare) || 0.6)), upChangedAt: Number(s.postUpChangedAt) || 0, upPause: s.postUpPause && typeof s.postUpPause === 'object' ? s.postUpPause : {},
      upPriceTexts: Array.isArray(s.postUpPriceTexts) && s.postUpPriceTexts.length ? s.postUpPriceTexts : UP_PRICE_DEFAULT,
      reviewPerHour: Math.max(1, Math.min(autoReview.MAX_PER_HOUR, Number.isFinite(Number(s.postReviewPerHour)) ? Math.round(Number(s.postReviewPerHour)) : 6)),
      groupDayMax: Math.max(0, Math.min(10, Number.isFinite(Number(s.postGroupDayMax)) ? Math.round(Number(s.postGroupDayMax)) : 3)),   // v5.9.1: tối đa N bài / nhóm / ngày; v5.32.1: tính riêng từng acc (0 = không giới hạn)
      gapHours: Number(s.postGroupGapHours) || 6, repostMin: Number(s.postRepostMin) || 24, repostMax: Math.max(Number(s.postRepostMax) || 36, Number(s.postRepostMin) || 24),
      autoGroups: Number(s.postAutoGroupsMax) || 200, dailyTarget: Number(s.postDailyTarget) || 0,
      accTargets: s.postAccTargets && typeof s.postAccTargets === 'object' ? s.postAccTargets : {},   // v4.3.33: mục tiêu gửi/ngày riêng từng acc
      win: [toMin(win[0]), toMin(win[1])], winTxt: win, lateMin: Number(s.postLateMinutes) || 90,
      skipDead: s.postSkipDead !== false, banned: Array.isArray(s.postBanned) ? s.postBanned : ['hình', 'video'], pausedUntil: s.postPausedUntil || {}, channel: s.browserChannel || 'chrome',
      upOn: s.postUpOn !== false, upTexts: Array.isArray(s.postUpTexts) && s.postUpTexts.length && ![OLD_UP, OLD13_UP].includes(JSON.stringify(s.postUpTexts)) ? s.postUpTexts : UP_DEFAULT,
      replyOn: s.postReplyOn !== false, replyTexts: Array.isArray(s.postReplyTexts) && s.postReplyTexts.length && JSON.stringify(s.postReplyTexts) !== OLD_REPLY ? s.postReplyTexts : REPLY_DEFAULT,
      notify: s.postNotify !== false, ownAuthors: s.ownAuthors || [],
      easeOn: s.postEase !== false,     // acc vừa hết nghỉ thì chạy nhẹ 3 ngày (acc-ease.js)
      probeOn: s.postProbe !== false,   // acc bị hạn chế: mỗi ngày đăng dò một bài
      expireOn: s.postExpireOn === true,   // tự xoá bài quá 1 tháng, em phải tự bật
      peakFocus: s.postPeakFocus !== false,   // v4.3.22: dồn lượt vào giờ đông (Radar) – tắt thì xếp kín từ đầu khung giờ để được nhiều lượt nhất
      consignShare: 8 };
  }
  accName(id, s = this.settings()) { return (s.accs.find(a => a.id === id) || { name: id }).name; }

  /* ---------- list nhóm ---------- */
  lists() {
    if (this._planCtx?.lists) return this._planCtx.lists;
    const score = this.scores();
    const lists = this.statement('planLists', 'SELECT * FROM plist ORDER BY name').all().map(l => {
      const gs = this.statement('planListGroups', 'SELECT * FROM plist_groups WHERE listId = ? ORDER BY pos').all(l.id).map(g => ({ ...g, ...(score.get(g.gid) || { score: null, dead: false }) }));
      return { ...l, groups: gs, n: gs.length, dead: l.key ? 0 : gs.filter(g => g.dead).length };
    });
    if (this._planCtx) this._planCtx.lists = lists;
    return lists;
  }
  scores() {   // 14/12 (Mít): Đăng bài gọi hàm này mỗi lần tải trang (quét 7 nghìn dòng điểm) → nhớ 60 giây, chấm điểm mới hoặc loại nhóm thì tính lại ngay
    let key = '';
    try { key = JSON.stringify(this.x.prepare("SELECT (SELECT MAX(rowid) FROM groupscores) a, (SELECT COUNT(*) FROM groups WHERE COALESCE(removed, '') != '') b").get()); } catch { }
    if (this._sc && this._scKey === key && Date.now() - this._scT < 60e3) return this._sc;
    this._sc = this._scoresRaw(); this._scKey = key; this._scT = Date.now();
    return this._sc;
  }
  _scoresRaw() {   // điểm Radar mới nhất + nhóm đã bị Radar loại
    const m = new Map();
    // v4.3.12: điểm Radar đo "người hỏi mua công khai", không đo "đăng bán có người xem". Nhóm chợ toàn bài BÁN (khách inbox, ít ai đăng cần mua)
    // bị Radar chấm < 1 nhưng vẫn đáng đăng → chỉ coi là "chết" với Đăng bài khi nhóm gần như không có bài mua bán nào (< 3 bài MUA + BÁN).
    let act = new Map();
    try { act = new Map(this.x.prepare('SELECT gid, SUM(mua) + SUM(ban) n FROM groupstats GROUP BY gid').all().map(r => [r.gid, r.n || 0])); } catch { }
    const quiet = gid => !act.has(gid) || act.get(gid) < 3;
    for (const r of this.x.prepare('SELECT gid, score, enough FROM groupscores ORDER BY t').all()) m.set(r.gid, { score: r.score, dead: !!r.enough && r.score < 1 && quiet(r.gid), lowRadar: !!r.enough && r.score < 1 });
    for (const g of this.x.prepare(`SELECT id, removed FROM groups WHERE COALESCE(removed, '') != ''`).all()) m.set(g.id, { ...(m.get(g.id) || { score: 0 }), dead: quiet(g.id), lowRadar: true, removed: g.removed });
    return m;
  }
  saveList({ id, name, note = '', groups }) {
    name = String(name || '').trim(); if (!name) throw new Error('Thiếu tên list');
    if (id) this.x.prepare('UPDATE plist SET name = ?, note = ? WHERE id = ?').run(name, note, id);
    else id = Number(this.x.prepare('INSERT INTO plist (name, note, createdAt) VALUES (?, ?, ?)').run(name, note, Date.now()).lastInsertRowid);
    if (Array.isArray(groups)) {
      this.x.prepare('DELETE FROM plist_groups WHERE listId = ?').run(id);
      const ins = this.x.prepare('INSERT OR IGNORE INTO plist_groups (listId, gid, url, name, pos) VALUES (?, ?, ?, ?, ?)');
      groups.forEach((g, i) => { const gid = gidOf(g.url) || g.gid; if (gid) ins.run(id, gid, 'https://www.facebook.com/groups/' + gid, String(g.name || '').slice(0, 200), i); });
    }
    this._cand = null; return id;
  }
  delList(id) { this.x.prepare('DELETE FROM plist_groups WHERE listId = ?').run(id); this.x.prepare('DELETE FROM plist WHERE id = ?').run(id); this._cand = null; }
  static parseGroups(text) {
    const out = [], seen = new Set(); let name = '';
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      const m = l.match(/https?:\/\/(?:www\.|m\.|web\.)?facebook\.com\/groups\/[^\s,;"]+/i);
      if (m) { const before = l.slice(0, m.index).replace(/[,;\t"]+$/, '').replace(/^"|"$/g, '').trim(); const gid = gidOf(m[0]);
        if (gid && !seen.has(gid)) { seen.add(gid); out.push({ url: m[0], name: before || name }); } name = ''; }
      else if (!/^(group url|tên nhóm|link)/i.test(l)) name = l.replace(/^\d+\s*[:.]\s*/, '');
    }
    return out;
  }

  /* ---------- điểm BÁN của nhóm: khách hỏi mua dưới bài bán + số bài cần mua (30 ngày, Radar) ---------- */
  saleStats() {
    if (this._ss && Date.now() - this._ssT < 30 * 60e3) return this._ss;
    const since = Date.now() - 30 * DAY, m = new Map();
    try {
      for (const r of this.x.prepare(`SELECT groupId gid, SUM(intent = 'BAN') ban, SUM(intent = 'MUA') mua FROM posts WHERE capturedAt > ? AND groupId != '' AND own = 0 AND dupOf IS NULL GROUP BY groupId`).all(since))
        m.set(r.gid, { ban: r.ban || 0, mua: r.mua || 0, cm: 0 });
      for (const r of this.x.prepare(`SELECT p.groupId gid, COUNT(*) n FROM comments c JOIN posts p ON p.id = c.postId WHERE p.intent = 'BAN' AND c.kind = 'MUA' AND c.capturedAt > ? GROUP BY p.groupId`).all(since))
        m.set(r.gid, { ...(m.get(r.gid) || { ban: 0, mua: 0 }), cm: r.n });
      // bài của chính Long đăng bằng app: khách hỏi mua thật
      for (const r of this.x.prepare(`SELECT gid, COUNT(*) n, SUM(buyers) b FROM ppost WHERE postedAt > ? AND status = 'ok' AND link != '' GROUP BY gid`).all(since)) {
        const o = m.get(r.gid) || { ban: 0, mua: 0, cm: 0 }; m.set(r.gid, { ...o, mine: r.n, mineBuy: r.b || 0 });
      }
    } catch { }
    for (const [g, o] of m) {
      const rate = (o.cm + 0.5) / (o.ban + 15) * 100;               // khách hỏi / 100 bài bán (làm mượt)
      const own = o.mine ? (o.mineBuy + 0.3) / (o.mine + 3) * 100 : null;
      o.sale = Math.round((rate * 2 + Math.min(o.mua, 400) / 25 + (own != null ? own : 0)) * 10) / 10;
    }
    this._ss = m; this._ssT = Date.now(); return m;
  }
  /* nhóm ứng viên cho chế độ tự chọn: mọi nhóm trong các list + nhóm Radar đang quét (chưa bị loại) */
  candidates() {
    if (this._cand && Date.now() - this._candT < 10 * 60e3) return this._cand;
    const sorted = groupPool.members(this);
    if (sorted) { this._cand = sorted; this._candT = Date.now(); return sorted; }
    const m = new Map(), sc = this.scores();
    for (const g of this.x.prepare('SELECT gid, url, name FROM plist_groups').all()) if (!m.has(g.gid)) m.set(g.gid, { gid: g.gid, url: g.url, name: g.name, inList: true });
    try { for (const g of this.x.prepare(`SELECT id, name FROM groups WHERE COALESCE(removed, '') = '' AND active = 1`).all()) if (!m.has(g.id)) m.set(g.id, { gid: g.id, url: 'https://www.facebook.com/groups/' + g.id, name: g.name || '', inList: false }); } catch { }
    const names = new Map(); try { for (const g of this.x.prepare('SELECT id, name FROM groups').all()) names.set(g.id, g.name); } catch { }
    const cx = this.db.cdict(), out = [];
    for (const g of m.values()) {
      const name = g.name || names.get(g.gid) || '';
      const st = sc.get(g.gid) || {};
      out.push({ ...g, name, dead: !!st.dead, score: st.score ?? null, brands: C.brandsIn(name, cx), bao: /(?<![\p{L}])bao(?![\p{L}])/iu.test(C.strip(name)) && !/(gay|co)(?![\p{L}])/.test(C.strip(name).replace(/bao co/g, '')),
        lip: /(lip|3c|libre|carom|3 bang|ba bang)/.test(C.strip(name)), pha: /(?<![a-z])(pha|nhay|break|jump)(?![a-z])/.test(C.strip(name)) });
    }
    this._cand = out; this._candT = Date.now(); return out;
  }
  itemProfile(j) {
    const t = (j.title || '') + ' ' + Object.values(j.captions || {}).slice(0, 1).join(' ').slice(0, 200);
    const cx = this.db.cdict();
    const tt = C.strip(j.title || '');
    return { brands: C.brandsIn(j.title || '', cx).length ? C.brandsIn(j.title || '', cx) : C.brandsIn(t, cx), bao: /(?<![\p{L}])bao(?![\p{L}])/iu.test(tt), lip: /(lip|3c|libre|carom)/.test(tt), pha: /(?<![a-z])(pha|nhay|break|jump|bk|air)(?![a-z])/.test(tt) };
  }
  /* app tự chọn nhóm theo món: nhóm cùng hãng + nhóm chung (không ghi hãng) điểm bán cao nhất */
  autoGroups(j, s = this.settings()) {
    const prof = this.itemProfile(j), ss = this.saleStats(), max = Number(j.maxGroups) || (j.timeMode === 'manual' ? SLOT_MAX : s.autoGroups);
    const brands = prof.brands.map(b => groupPool.SAME[b] || b).concat(prof.brands);
    const out = [];
    for (const g of this.candidates()) {
      if (s.skipDead && g.dead) continue;
      if (g.lip && !prof.lip) continue;
      if (g.pha && !prof.pha) continue;                                        // nhóm chuyên cơ phá / nhảy → chỉ món phá / nhảy
      if (prof.bao ? !(g.bao || !g.brands.length) : g.bao) continue;          // bao → nhóm bao + nhóm chung; gậy → bỏ nhóm chỉ bán bao
      const multi = g.brands.length >= 3;                                      // nhóm ghi 3+ hãng = nhóm chung
      const same = !multi && g.brands.length > 0 && brands.some(b => g.brands.includes(b));
      if (g.brands.length && !multi && !same) continue;                        // nhóm hãng khác → bỏ
      const st = ss.get(g.gid) || { ban: 0, mua: 0, cm: 0, sale: 0 };
      const val = (st.sale || 0) + (same ? 6 : 0) + (g.inList ? 1 : 0) + (g.often ? 2 : 0);
      out.push({ ...g, sale: st.sale || 0, ban: st.ban || 0, mua: st.mua || 0, cm: st.cm || 0, same, val });
    }
    return out.sort((a, b) => b.val - a.val).slice(0, max);
  }
  listGroups(j, s = this.settings()) {
    const lists = this.lists().filter(l => (j.lists || []).includes(l.id)); const seen = new Set(), out = [], ss = this.saleStats();
    for (const l of lists) for (const g of l.groups) { if (seen.has(g.gid)) continue; seen.add(g.gid); if (s.skipDead && g.dead && !l.key) continue; const st = ss.get(g.gid) || {}; out.push({ ...g, list: l.name, sale: st.sale || 0, val: (st.sale || 0) + (g.often ? 2 : 0) }); }
    out.sort((a, b) => b.val - a.val);
    return j.timeMode === 'manual' && lists.some(l => l.key) ? out.slice(0, Number(j.maxGroups) || SLOT_MAX) : out;
  }
  groupsOf(j, s = this.settings()) {
    return this.planValue(this._planCtx?.groups, j.id, () => j.groupMode === 'auto' ? this.autoGroups(j, s) : this.listGroups(j, s));
  }

  /* ---------- món ---------- */
  jobs() { return this._planCtx?.jobs || this.statement('jobs', `SELECT * FROM pjob WHERE archivedAt = 0 ORDER BY (status = 'daban'), active DESC, updatedAt DESC`).all().map(j => this.dejob(j)); }
  job(id) { const j = this.x.prepare('SELECT * FROM pjob WHERE id = ? AND archivedAt = 0').get(id); return j ? this.dejob(j) : null; }
  dejob(j) { const P = (k, d = '[]') => { try { return JSON.parse(j[k] || d); } catch { return JSON.parse(d); } };
    return { ...j, extraPrices:P('extraPrices'),ignoredPrices:P('ignoredPrices'),wm: P('wm', '{"mode":"inherit","images":{}}'), images: P('images'), lists: P('lists'), times: P('times'), days: P('days'), captions: P('captions', '{}'), firstTexts: P('firstTexts'), upTexts: P('upTexts'), members: P('members'), collage: P('collage', '{}'), groupMode: j.groupMode || 'list', timeMode: j.timeMode || 'manual', status: j.status || 'dang' }; }
  setWatermark(id, input) {
    const job = this.job(id);
    if (!job) throw Object.assign(Error('Không có bài đăng'),{http:400});
    const wm = watermark.jobConfig(input,job.images);
    this.x.prepare('UPDATE pjob SET wm=?, updatedAt=MAX(COALESCE(updatedAt,0)+1,?) WHERE id=? AND archivedAt=0')
      .run(JSON.stringify(wm),Date.now(),id);
    return wm;
  }
  saveJob(b,report) {
    const old=b.id?this.job(b.id):null;
    const extra=PriceSync.extraPrices(b.extraPrices??old?.extraPrices);
    this.x.exec('SAVEPOINT saveJob');
    try {
      const id=this.saveJobData(b), j=this.job(id);
      if(b.ignoredPrices!==undefined){
        const ignored=Array.isArray(b.ignoredPrices)?b.ignoredPrices.filter(t=>typeof t==='string'&&t.length<=200):[];
        this.x.prepare('UPDATE pjob SET ignoredPrices=? WHERE id=?').run(JSON.stringify(ignored),id);
        j.ignoredPrices=ignored;
      }
      if(b.kind==='tong'&&b.members)this.x.prepare('UPDATE pjob SET members=? WHERE id=?').run(JSON.stringify(b.members),id);
      if(old&&!JP.eq(old.extraPrices,extra)&&old.itemId===j.itemId) JP.rewrite(this.x,j,this.priceContext(j),report);
      JP.write(this.x,j,extra,'app',b._extraRef??j.extraRef);
      const saved=this.job(id);
      JP.rewrite(this.x,saved,this.priceContext(saved),report);
      this.x.exec('RELEASE saveJob');
      return id;
    }catch(e){this.x.exec('ROLLBACK TO saveJob; RELEASE saveJob');throw e;}
  }
  priceContext(j) {
    const item = j.kind !== 'kygui' && this._planCtx?.items.get(j.itemId);
    return JP.context(this.x,j,item);
  }
  saveJobData(b) {
    if (b.kind === 'kygui' && b.id && (b.price != null || b.priceUp != null)) throw Error('Lưu giá ký gửi trong khung Giá');
    const now = Date.now(), J = v => JSON.stringify(v || []);
    const wm = b.wm===undefined ? null : JSON.stringify(watermark.jobConfig(b.wm,b.id?this.job(b.id)?.images||[]:[]));
    const times = (b.times || []).map(t => String(t).trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t)).map(t => t.padStart(5, '0'));
    const days = (b.days || []).map(Number).filter(d => d >= 0 && d <= 6);
    const caps = {}; for (const [k, v] of Object.entries(b.captions || {})) if (String(v || '').trim()) caps[k] = String(v);
    const vals = [String(b.title || ''), String(b.itemId || ''), String(b.acc || ''), caps[b.acc] || Object.values(caps)[0] || '', JSON.stringify(caps), J(b.lists), J(times), J(days),
      b.active === false ? 0 : 1, String(b.note || ''), b.groupMode === 'auto' ? 'auto' : 'list', b.timeMode === 'auto' ? 'auto' : 'manual', Math.max(0, Math.min(200, Number(b.maxGroups) || 0))];
    if (b.id) {
      const result = this.x.prepare(`UPDATE pjob SET title = ?, itemId = ?, acc = ?, caption = ?, captions = ?, lists = ?, times = ?, days = ?, active = ?, note = ?, groupMode = ?, timeMode = ?, maxGroups = ?, wm = COALESCE(?,wm), updatedAt = MAX(COALESCE(updatedAt,0)+1,?) WHERE id = ? AND archivedAt = 0`).run(...vals, wm, now, b.id);
      if (!result.changes) throw new Error('Món đã xóa khỏi danh sách');
      this.saveJobTexts(b.id, b);
      return b.id;
    }
    const newId = Number(this.x.prepare(`INSERT INTO pjob (title, itemId, acc, caption, captions, lists, times, days, active, note, groupMode, timeMode, maxGroups, wm, color, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(...vals, wm || '', Math.floor(Math.random() * 12), now, now).lastInsertRowid);
    this.saveJobTexts(newId, b);
    return newId;
  }
  /* v4.3.13: câu bình luận đầu / up riêng cho món – chỉ ghi khi bên gọi gửi kèm (lưu caption ở chỗ khác không xoá mất); rỗng = dùng mẫu chung */
  saveJobTexts(id, b) {
    const clean = v => (Array.isArray(v) ? v : String(v || '').split('\n')).map(t => String(t).trim().slice(0, 200)).filter(Boolean).slice(0, 40);
    if (b.firstTexts !== undefined) this.x.prepare('UPDATE pjob SET firstTexts = ? WHERE id = ?').run(JSON.stringify(clean(b.firstTexts)), id);
    if (b.upTexts !== undefined) this.x.prepare('UPDATE pjob SET upTexts = ? WHERE id = ?').run(JSON.stringify(clean(b.upTexts)), id);
    // v4.3.15: hàng ký gửi (thư mục SGC) – không gắn Notion, giá nhập trong app
    if (b.kind !== undefined) this.x.prepare('UPDATE pjob SET kind = ? WHERE id = ?').run(b.kind === 'kygui' ? 'kygui' : b.kind === 'tong' ? 'tong' : '', id);
    if (b.srcDir !== undefined) this.x.prepare('UPDATE pjob SET srcDir = ? WHERE id = ?').run(String(b.srcDir || '').slice(0, 300), id);
    if (b.kind === 'kygui' && b.priceUp) this.x.prepare('UPDATE pjob SET priceUp=? WHERE id=?').run(b.priceUp,id);
    if (b.kind === 'kygui' && b.price !== undefined) this.x.prepare('UPDATE pjob SET price = ? WHERE id = ?').run(Math.max(0, Math.round(Number(b.price) || 0)), id);
    this._kg = null;
  }
  consignHistory() {
    if (this._planCtx?.kgHistory) return this._planCtx.kgHistory;
    const stats = consignMix.history(this.x, new Date().setHours(0,0,0,0));
    if (this._planCtx) this._planCtx.kgHistory = stats;
    return stats;
  }
  consignDir(jobId) {
    const ctx = this._planCtx;
    if (!ctx) return this.statement('consignDir',"SELECT srcDir FROM pjob WHERE id=? AND kind='kygui'").get(jobId)?.srcDir;
    ctx.kgDirs ||= new Map(ctx.jobs.filter(j => j.kind==='kygui').map(j=>[j.id,j.srcDir]));
    return ctx.kgDirs.get(jobId);
  }
  setJobActive(id, on, note = '') { this.x.prepare('UPDATE pjob SET active = ?, note = ?, updatedAt = ? WHERE id = ?').run(on ? 1 : 0, note, Date.now(), id); }
  setSold(id, sold) { this.x.prepare(`UPDATE pjob SET status = ?, active = ?, soldAt = ?, note = ?, updatedAt = ? WHERE id = ?`).run(sold ? 'daban' : 'dang', sold ? 0 : 1, sold ? Date.now() : 0, sold ? 'Đã bán' : '', Date.now(), id); }
  delJob(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Mã món không hợp lệ');
    const x = this.x, now = Date.now();
    x.exec('BEGIN IMMEDIATE');
    try {
      const { changes } = x.prepare('UPDATE pjob SET active = 0, archivedAt = ?, updatedAt = ? WHERE id = ? AND archivedAt = 0').run(now, now, id);
      if (changes) {
        x.prepare(`UPDATE prun SET status = 'dung', hiddenAt = ?, endedAt = ?, msg = 'Xóa cấu hình món'
          WHERE jobId = ? AND status = 'cho'`).run(now, now, id);
        const update = x.prepare(`UPDATE pplan SET tasks = ?, size = ?, status = ?, hiddenAt = ? WHERE id = ?`);
        for (const p of x.prepare("SELECT id, tasks FROM pplan WHERE status = 'cho' AND hiddenAt = 0").all()) {
          let tasks; try { tasks = JSON.parse(p.tasks); } catch { continue; }
          if (!Array.isArray(tasks)) continue;
          const remaining = tasks.filter(t => t.jobId !== id);
          if (remaining.length !== tasks.length) update.run(JSON.stringify(remaining), remaining.length, remaining.length ? 'cho' : 'bo', remaining.length ? 0 : now, p.id);
        }
      }
      x.exec('COMMIT');
      return changes;
    } catch (e) { x.exec('ROLLBACK'); throw e; }
  }
  addImages(id, files) {
    const j = this.job(id); if (!j) throw new Error('Không có bài');
    const dir = path.join(MEDIA_DIR, String(j.id)); fs.mkdirSync(dir, { recursive: true });
    const imgs = j.images.slice();
    try {
      for (const f of files || []) {
        if (imgs.length >= MAX_IMAGES) break;
        const ext = (String(f.name || '').match(/\.(jpe?g|png|webp|gif)$/i) || ['.jpg'])[0].toLowerCase();
        const buf = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data || '').replace(/^data:[^,]+,/, ''), 'base64'); if (!buf.length) continue;
        const fn = Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + ext;
        fs.writeFileSync(path.join(dir, fn), buf); imgs.push(fn);
      }
      this.x.prepare('UPDATE pjob SET images = ?, updatedAt = ? WHERE id = ?').run(JSON.stringify(imgs.slice(0, MAX_IMAGES)), Date.now(), j.id);
    } catch (error) {
      for (const name of imgs.slice(j.images.length)) try { fs.unlinkSync(path.join(dir, name)); } catch { }
      throw error;
    }
    return imgs.slice(0, MAX_IMAGES);
  }
  setImages(id, list) { const j = this.job(id); const keep = (list || []).filter(f => j.images.includes(f));
    for (const f of j.images) if (!keep.includes(f)) try { fs.unlinkSync(path.join(MEDIA_DIR, String(id), f)); } catch { }
    const wm = watermark.jobConfig(j.wm,keep,true);
    this.x.prepare('UPDATE pjob SET images=?, wm=?, updatedAt=MAX(COALESCE(updatedAt,0)+1,?) WHERE id=?')
      .run(JSON.stringify(keep), JSON.stringify(wm), Date.now(), id);
    return keep;
  }
  imagePaths(j) { return j.images.map(f => path.join(MEDIA_DIR, String(j.id), f)).filter(p => fs.existsSync(p)); }

  /* ---------- trạng thái nhóm theo acc (chưa vào nhóm / chỉ "Bán gì đó" / đầy bài chờ duyệt…) ---------- */
  gstate(acc, gid) {
    const r = this._planCtx ? this._planCtx.gstate.get(acc + '|' + gid) :
      this.statement('gstate', 'SELECT * FROM pgstate WHERE acc = ? AND gid = ?').get(acc, gid);
    return r && r.until > Date.now() ? r : null;
  }
  setGstate(acc, gid, state, hours, note = '') { this.x.prepare('INSERT OR REPLACE INTO pgstate (acc, gid, state, until, note, t) VALUES (?, ?, ?, ?, ?, ?)').run(acc, gid, state, Date.now() + hours * H, note, Date.now()); }

  /* v5.32.4: nhóm không có ô đăng / không xem được: lần đầu nghỉ 24 giờ; lỗi lại liền (cùng kiểu) thì acc nghỉ nhóm 7 ngày.
     Gọi TRƯỚC khi ghi plog của lượt này. Trả câu báo cho Long khi phải nghỉ 7 ngày. */
  escalateGroup(acc, g, res) {
    const broken = m => /^Không thấy ô "Bạn viết gì đi/.test(m || '') ? 'khong_o' : /^Không xem được nhóm/.test(m || '') ? 'unavailable' : '';
    const kind = res.status === 'loi' && broken(res.msg);
    if (!kind) return '';
    let streak = 1;
    for (const p of this.x.prepare('SELECT status, msg FROM plog WHERE acc = ? AND gid = ? ORDER BY t DESC, rowid DESC LIMIT 5').all(acc, g.gid)) {
      if (p.status === 'loi' && broken(p.msg) === kind) streak++; else break;
    }
    if (streak < 2) { if (!res.group) res.group = { state: kind, hours: 24 }; return ''; }
    res.group = { state: kind, hours: 7 * 24 };
    return `⏸ Nhóm ${g.name || g.gid} lỗi "${kind === 'khong_o' ? 'không có ô đăng bài' : 'không xem được nhóm'}" ${streak} lần liên tiếp → acc nghỉ nhóm này 7 ngày. Em kiểm tra acc còn trong nhóm và nhóm còn cho đăng không.`;
  }
  /* ---------- đếm việc ---------- */
  act(acc, kind) { this.statement('act', 'INSERT INTO pact (acc, kind, t) VALUES (?, ?, ?)').run(acc, kind, Date.now()); }
  countToday(acc, kind) {
    return this.planValue(this._planCtx?.countToday, acc + '|' + kind, () => {
      const d = new Date(); d.setHours(0, 0, 0, 0);
      return this.statement('countToday', 'SELECT COUNT(*) n FROM pact WHERE acc = ? AND kind = ? AND t > ?').get(acc, kind, d.getTime()).n;
    });
  }
  commentBudget(acc, s) {
    return this.commentCap(acc, s) - this.countToday(acc, 'first') - this.countToday(acc, 'up') - this.countToday(acc, 'reply');
  }
  commentCap(acc, s) { return Math.round(this.capFor(acc, s).cap * 0.6); }
  /* Lượt còn lại cho bình luận đầu và up, sau khi chừa phần trả lời khách. */
  openBudget(acc, s) {
    return this.commentBudget(acc, s) - (s.replyOn ? buyerReply.reserve(this.commentCap(acc, s), this.countToday(acc, 'reply')) : 0);
  }
  /* Bài tổng có món vừa bán vẫn trả lời khách, vì các món còn lại vẫn đang bán. */
  replyIssue(j) {
    const issue = this.stockIssue(j);
    return issue && j?.kind === 'tong' && j.active && j.status !== 'daban' && this.soldMembers(j).length < (j.members || []).length ? '' : issue;
  }
  /* Chưa gửi được thì ghi lý do và hẹn lại, để một câu kẹt không chiếm hết lượt mở bài. */
  deferReply(why, postId, id = 0, stop = false) {
    this.x.prepare(`UPDATE pcmt SET replyNote = ?, replyAt = ? WHERE postId = ? AND (id = ? OR ? = 0) AND replied = 0 AND handled = 0 AND replyAt > 0 AND replyAt <= ?`)
      .run(why, stop ? 0 : Date.now() + Math.round(rnd(40, 90)) * 60e3, postId, id, id, Date.now());
  }
  replyText(p, text, j, s, price) {
    const still = !['tong', 'kygui'].includes(j?.kind) && buyerReply.readComment(text).still;
    return (still && this.commentText(p, 'reply', s, price, buyerReply.STILL_TEXTS)) || this.commentText(p, 'reply', s, price);
  }
  dueFirst(acc, now, limit) {
    return this.x.prepare(`SELECT p.* FROM ppost p JOIN pjob j ON j.id = p.jobId
      WHERE p.acc = ? AND p.firstAt > 0 AND p.firstAt <= ? AND p.postedAt >= ? AND p.firstDone = 0
        AND p.link != '' AND p.status = 'ok' AND j.active = 1 AND j.status != 'daban'
        AND p.itemId != '' AND p.itemId = j.itemId
        AND NOT EXISTS (SELECT 1 FROM up_block b WHERE b.acc = p.acc AND b.gid = p.gid AND b.until > ?)
      ORDER BY p.firstAt`).all(acc, now, now - 3 * H, now).filter(p => !upBlock.postStopped(this.x, p.id)).slice(0, limit);
  }
  commentText(p, action, s, price, override = null, random = Math.random, draft = null) {
    const history = this.x.prepare(`SELECT text, t FROM (
      SELECT text, t FROM pact WHERE acc = ? AND kind = ? AND text != '' AND t >= ?
      UNION ALL SELECT firstText, postedAt FROM ppost WHERE acc = ? AND ? = 'first' AND firstText != '' AND postedAt >= ?
    ) ORDER BY t DESC LIMIT 60`).all(p.acc, action, Date.now() - 7 * DAY, p.acc, action, Date.now() - 7 * DAY);
    const samePost = action === 'reply' ? [] : this.x.prepare("SELECT text FROM pact WHERE postId = ? AND kind IN ('first','up')").all(p.id).map(r => r.text);
    if (action !== 'reply' && p.firstText) samePost.push(p.firstText);
    let templates = override || s[action + 'Texts'];
    if (!override && !draft && (action === 'first' || action === 'up')) {   // v4.3.13: món có câu riêng thì dùng câu riêng
      let own = [];
      try { own = JSON.parse(this.x.prepare(`SELECT ${action}Texts v FROM pjob WHERE id = ?`).get(p.jobId)?.v || '[]'); } catch { }
      if (Array.isArray(own) && own.length) templates = own;
    }
    if (!price && !draft?.extraPrices?.length && action === 'first' && templates.filter(t => !priceSlot.test(t)).length < 3) templates = [...templates, ...NO_PRICE_FIRST];   // món chưa có giá
    const job=draft||(p.jobId&&this.job(p.jobId));
    const context=job?this.priceContext(job):null;
    if(context && action==='up')context.main=context.up;
    return chooseComment(templates, { price, context, random, banned: s.banned, history: history.map(r => r.text), samePost });
  }
  reserveComment(p, action, text, targetId) {
    const x = this.x, now = Date.now();
    if (action === 'up' && !upEnabled(this.settings())) return 0;
    x.exec('BEGIN IMMEDIATE');
    try {
      const scheduledAt = action === 'first' ? p.firstAt : action === 'up' ? p.nextUpAt
        : x.prepare('SELECT replyAt FROM pcmt WHERE id = ?').get(targetId)?.replyAt;
      let row;
      if (action === 'first') row = x.prepare('UPDATE ppost SET firstDone = -1, firstText = ? WHERE id = ? AND firstDone = 0').run(text, p.id);
      if (action === 'up') {
        const slot = x.prepare('SELECT id FROM pup WHERE postId = ? AND doneAt = 0 AND at <= ? ORDER BY at LIMIT 1').get(p.id, now);
        if (slot) { row = x.prepare('UPDATE pup SET doneAt = ? WHERE id = ? AND doneAt = 0').run(now, slot.id); if (row.changes) this.syncUp(p.id); }
        else if (x.prepare('SELECT 1 FROM pup WHERE postId = ?').get(p.id)) row = { changes: 0 };
        else row = x.prepare('UPDATE ppost SET ups = ups + 1, nextUpAt = ? WHERE id = ? AND ups < upsMax AND nextUpAt <= ?')
          .run(now + rnd(...this.settings().upGap) * H, p.id, now);
      }
      if (action === 'reply') row = x.prepare('UPDATE pcmt SET replied = -1, replyText = ?, replyAt = 0 WHERE id = ? AND postId = ? AND buyer = 1 AND handled = 0 AND replied = 0 AND verified = 1 AND dismissedAt = 0 AND closedAt = 0')
        .run(text, targetId, p.id);
      const event = row.changes ? x.prepare('INSERT INTO pact (acc, kind, t, postId, text, scheduledAt) VALUES (?, ?, ?, ?, ?, ?)')
        .run(p.acc, action, now, p.id, text, scheduledAt || 0) : null;
      x.exec('COMMIT');
      return event ? Number(event.lastInsertRowid) : 0;
    } catch (e) {
      x.exec('ROLLBACK');
      throw e;
    }
  }
  confirmPublicationComment(postId, eventId, commentId, targetId = 0) {
    if (!/^\d+$/.test(commentId || '')) return false;
    const x = this.x;
    x.exec('BEGIN IMMEDIATE');
    try {
      const event = x.prepare("UPDATE OR IGNORE pact SET facebookCommentId=?,confirmedAt=? WHERE rowid=? AND postId=? AND facebookCommentId='' RETURNING kind")
        .get(commentId, Date.now(), eventId, postId);
      if (event?.kind === 'first') x.prepare('UPDATE ppost SET firstDone = 1 WHERE id = ?').run(postId);
      if (event?.kind === 'reply') x.prepare('UPDATE pcmt SET replied = 1, handled = 1 WHERE id = ? AND postId = ? AND replied = -1').run(targetId, postId);
      x.exec('COMMIT');
      return !!event;
    } catch (e) {
      x.exec('ROLLBACK');
      throw e;
    }
  }
  updateCommentCounts(postId) {
    this.x.prepare(`UPDATE ppost SET (cmts, buyers) = (
      SELECT COUNT(*), COALESCE(SUM(buyer = 1), 0) FROM pcmt WHERE postId = ? AND verified = 1 AND dismissedAt = 0
    ) WHERE id = ?`).run(postId, postId);
    this._ss = null;
  }
  dismissCustomers(id, unverified = false, through = 0) {
    const x = this.x;
    x.exec('BEGIN IMMEDIATE');
    try {
      const at = Date.now();
      const rows = x.prepare(`UPDATE pcmt SET dismissedAt = ?, replyAt = 0 WHERE buyer > 0 AND dismissedAt = 0
        AND ((? = 1 AND verified = 0 AND closedAt = 0) OR id = ? OR (id <= ? AND closedAt = 0)) RETURNING id, postId`).all(at, Number(unverified), id, through);
      for (const postId of new Set(rows.map(row => row.postId))) this.updateCommentCounts(postId);
      x.exec('COMMIT');
      if (rows.length) this.lastBuyerRemoval = { at, ids: rows.map(row => row.id), token: require('node:crypto').randomUUID() };
      return rows.length;
    } catch (e) {
      x.exec('ROLLBACK');
      throw e;
    }
  }
  restoreCustomers(token) {
    const batch = this.lastBuyerRemoval;
    if (!batch || batch.token !== token || Date.now() - batch.at > 30000) {
      throw Object.assign(new Error('Đã hết thời gian hoàn tác. Tải lại danh sách.'), { http: 409 });
    }
    const x = this.x;
    x.exec('BEGIN IMMEDIATE');
    try {
      // Khôi phục vào danh sách, không phát lại lịch trả lời cũ.
      const rows = x.prepare(`UPDATE pcmt SET dismissedAt = 0 WHERE buyer > 0 AND dismissedAt = ?
        AND id IN (SELECT value FROM json_each(?)) RETURNING postId`).all(batch.at, JSON.stringify(batch.ids));
      for (const postId of new Set(rows.map(row => row.postId))) this.updateCommentCounts(postId);
      x.exec('COMMIT');
      this.lastBuyerRemoval = null;
      return rows.length;
    } catch (e) {
      x.exec('ROLLBACK');
      throw e;
    }
  }
  manualReply(id, confirm) {
    // Tranh quyền với reserveComment bằng cùng điều kiện ở thời điểm ghi.
    // Nếu đã bấm gửi tự động, chỉ cho khách xem kết quả và tự xác nhận sau khi kiểm tra.
    const result = this.x.prepare(`UPDATE pcmt SET handled=1, replyAt=0, replyText='', buyer=1,
      replied=CASE WHEN ? THEN 1 ELSE replied END
      WHERE id=? AND buyer>0 AND verified=1 AND dismissedAt=0 AND closedAt=0
        AND (replied=0 OR (? AND replied=-1))`).run(Number(confirm), id, Number(confirm));
    if (!result.changes) throw Object.assign(new Error('Bình luận đã thay đổi. Kiểm tra lại trước khi trả lời.'), { http:409 });
  }
  /* Hoàn tác "Đã trả lời rồi": đưa câu về danh sách chờ em, app vẫn không tự trả lời câu này. */
  reopenReply(id) {
    const result = this.x.prepare(`UPDATE pcmt SET replied=0 WHERE id=? AND replied=1 AND handled=1 AND replyText=''
      AND verified=1 AND dismissedAt=0 AND closedAt=0`).run(id);
    if (!result.changes) throw Object.assign(new Error('Bình luận đã thay đổi. Tải lại danh sách.'), { http:409 });
  }
  /* Câu khách còn chờ mà chưa thấy em trả lời trên trang, để mở phần phản hồi thu gọn dưới đó. */
  waitingComments(p, result, s) {
    const own = commentReplies.ownReplies(result, s), names = new Set([...s.ownAuthors, ...s.accs.map(a => a.name)].map(C.strip));
    const find = this.x.prepare('SELECT buyer, replied, dismissedAt, closedAt, replyAt FROM pcmt WHERE postId = ? AND facebookId = ?');
    const waiting = result.comments.filter(c => {
      if (c.reply || !c.id || names.has(C.strip(c.author)) || commentReplies.answerTo(c, own, result.comments)) return false;
      const row = find.get(p.id, c.id);
      return row ? row.buyer && row.replied !== 1 && !row.dismissedAt && !row.closedAt : buyerReply.readComment(c.text).buyer > 0;
    });
    // Người sắp được app trả lời thì mở trước, để không trả lời trùng câu em đã viết.
    const due = c => find.get(p.id, c.id)?.replyAt || Infinity, at = new Map(waiting.map(c => [c, due(c)]));
    return waiting.sort((a, b) => at.get(a) === at.get(b) ? 0 : at.get(a) - at.get(b));
  }
  observePublicationComments(p, list, s, ownComments = []) {
    const x = this.x, visible = new Map(), ownTexts = new Set([p.firstText, ...x.prepare('SELECT text FROM pact WHERE postId = ?').all(p.id).map(r => r.text)].filter(Boolean).map(commentKey));
    const ownNames = new Set([...s.ownAuthors, ...s.accs.map(a => a.name)].map(C.strip).filter(Boolean));
    const find = x.prepare(`SELECT * FROM pcmt WHERE postId = ? AND ((? != '' AND facebookId = ?) OR (author = ? AND text = ?))
      ORDER BY facebookId = ? DESC LIMIT 1`);
    const newBuyers = [];
    let otherCount = 0;
    for (const c of list) {
      if (ownNames.has(C.strip(c.author)) || ownTexts.has(commentKey(c.text))) continue;
      otherCount++;
      const existing = find.get(p.id, c.id, c.id, c.author, c.text, c.id);
      if (existing?.dismissedAt) {
        if (c.id && !existing.facebookId) x.prepare('UPDATE OR IGNORE pcmt SET facebookId = ? WHERE id = ?').run(c.id, existing.id);
        continue;
      }
      const k = buyerReply.readComment(c.text);
      // Câu em đã nhận trả lời thì giữ là khách, dù app đọc không chắc.
      const buyer = existing?.handled && existing.buyer ? existing.buyer : k.buyer, askedAt = commentReplies.askedAt(c.time, Date.now());
      let id = existing?.id;
      if (existing) {
        x.prepare(`UPDATE OR IGNORE pcmt SET verified = 1, facebookId = CASE WHEN facebookId = '' THEN ? ELSE facebookId END,
          author = ?, authorId = ?, text = ?, kind = ?, buyer = ?,
          replyAt = CASE WHEN ? = 0 THEN 0 ELSE replyAt END, askedAt = CASE WHEN askedAt = 0 THEN ? ELSE askedAt END WHERE id = ?`)
          .run(c.id, c.author, c.authorId, c.text, k.kind, buyer, buyer === 1 ? 1 : 0, askedAt, id);
      } else {
        const now = Date.now();
        const alreadyQueued = x.prepare(`SELECT 1 FROM pcmt WHERE postId = ? AND ((? != '' AND authorId = ?) OR author = ?)
          AND (replied != 0 OR (replyAt > 0 AND verified = 1 AND handled = 0 AND dismissedAt = 0))`).get(p.id, c.authorId, c.authorId, c.author);
        const replyAt = buyer === 1 && s.replyOn && !c.reply && !alreadyQueued ? now + rnd(2, 15) * 60e3 : 0;
        const note = buyer !== 1 || replyAt ? '' : c.reply ? 'Khách hỏi trong nhánh trả lời, app không tự đáp' : alreadyQueued ? 'Khách này đã có câu được trả lời dưới cùng bài' : '';
        id = Number(x.prepare(`INSERT INTO pcmt (postId, author, authorId, text, kind, buyer, seenAt, replyAt, verified, facebookId, askedAt, replyNote)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`).run(p.id, c.author, c.authorId, c.text, k.kind, buyer, now, replyAt, c.id, askedAt, note).lastInsertRowid);
        if (buyer === 1) newBuyers.push(c);
      }
      if (!c.reply) visible.set(id, c);
    }
    // Em đã trả lời tay trên Facebook: ghi nhận, hủy lịch tự trả lời và không báo khách mới nữa.
    commentReplies.markAnswered(x, p.id, { comments: list, ownComments }, s);
    this.updateCommentCounts(p.id);
    const answered = x.prepare("SELECT 1 FROM pcmt WHERE postId = ? AND facebookId = ? AND facebookId != '' AND replied = 1");
    return { newBuyers: newBuyers.filter(c => !answered.get(p.id, c.id || '')), visible, otherCount };
  }
  doneToday(acc) { return this.countToday(acc, 'post'); }
  sentOn(date = new Date()) {
    const start = new Date(date); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    return this.x.prepare("SELECT COUNT(*) n FROM pact WHERE kind = 'post' AND t >= ? AND t < ?").get(start.getTime(), end.getTime()).n;
  }
  sendBudget(acc, s = this.settings()) {
    const account = this.limitFor(acc, s) - this.doneToday(acc);
    const daily = s.dailyTarget ? s.dailyTarget - this.sentOn() : Infinity;
    return Math.max(0, Math.min(account, daily));
  }
  sendLimitReason(acc, s = this.settings()) {
    return s.dailyTarget && this.sentOn() >= s.dailyTarget ? 'Đã đủ mục tiêu gửi chung hôm nay'
      : this.sendBudget(acc, s) <= 0 ? (this.targetOf(acc, s) ? 'Đã đủ mục tiêu gửi của tài khoản hôm nay' : 'Đã đủ giới hạn gửi của tài khoản hôm nay') : '';
  }
  lastPost(jobId, gid) {
    if (this._planCtx) return this._planCtx.lastPost.get(jobId + '|' + gid) || 0;
    return this.statement('lastPost', `SELECT MAX(t) t FROM plog WHERE jobId = ? AND gid = ? AND status IN ('ok', 'cho_duyet', 'khong_ro')`).get(jobId, gid).t || 0;
  }
  lastInGroup(acc, gid) {
    if (this._planCtx) return this._planCtx.lastInGroup.get(acc + '|' + gid) || 0;
    return this.statement('lastInGroup', `SELECT MAX(t) t FROM plog WHERE acc = ? AND gid = ? AND status IN ('ok', 'cho_duyet', 'khong_ro')`).get(acc, gid).t || 0;
  }
  /* v5.9.1: số bài đã gửi vào nhóm này trong ngày (giờ máy) của mốc `at`; sim = bài đã xếp trên lịch chưa chạy.
     v5.32.1: có `acc` thì chỉ đếm bài của acc đó (giới hạn N bài/nhóm/ngày tính riêng từng acc); không có thì cộng mọi acc. */
  groupDayCount(gid, at = Date.now(), sim = null, acc = null) {
    const { from, key, regular } = this.planDayInfo(at), to = from + DAY;
    let n = this._planCtx && regular ? (this._planCtx.plogDay.get((acc ? acc + '|' : '') + gid + '|' + key) || 0)
      : acc ? this.statement('groupDayAcc', `SELECT COUNT(*) n FROM plog WHERE acc = ? AND gid = ? AND t >= ? AND t < ? AND status IN ('ok', 'cho_duyet', 'khong_ro')`).get(acc, gid, from, to).n
      : this.statement('groupDay', `SELECT COUNT(*) n FROM plog WHERE gid = ? AND t >= ? AND t < ? AND status IN ('ok', 'cho_duyet', 'khong_ro')`).get(gid, from, to).n;
    for (const t of (acc ? sim?.g?.get(acc + '|' + gid) : sim?.gd?.get(gid)) || []) if (t >= from && t < to) n++;
    return n;
  }
  lastInGroupAny(gid) { return this.statement('lastInGroupAny', `SELECT MAX(t) t FROM plog WHERE gid = ? AND status IN ('ok', 'cho_duyet', 'khong_ro')`).get(gid).t || 0; }
  /* v3.6: giá món (Notion) viết kiểu Long cho {giá} */
  priceOf(j) { return PriceSync.exactLabel(this.rawPrice(j)); }
  /* v5.1.0: giá bán VND hiện tại của món (Kho Notion → items.price; ký gửi = giá nhập trong app). 0 = chưa có giá. */
  rawPrice(j) {
    if (!j) return 0;
    if (j.kind === 'kygui') return PriceSync.validPrice(j.price);
    if (!j.itemId) return 0;
    const row = this._planCtx ? this._planCtx.items.get(j.itemId)
      : this.statement('itemPrice', 'SELECT price FROM items WHERE id = ?').get(j.itemId);
    return PriceSync.validPrice(row?.price);
  }
  rawUpPrice(j) {
    if (!j) return 0;
    const price = j.kind === 'kygui' ? j.priceUp : j.itemId &&
      (this._planCtx ? this._planCtx.items.get(j.itemId)
        : this.statement('itemPriceUp','SELECT priceUp FROM items WHERE id=?').get(j.itemId))?.priceUp;
    return PriceSync.validPrice(price) || this.rawPrice(j);
  }
  upSnapshot(j) { return { dang:this.rawPrice(j), up:this.rawUpPrice(j) }; }
  upComment(p,s,kind = 'up') {
    const snapshot = this.upSnapshot(this.job(p.jobId));
    const price = PriceSync.exactLabel(snapshot.up);
    const lower=p.priceAt>snapshot.up && snapshot.up>0;
    const text = this.commentText(p,'up',s,price, (kind === 'price'||lower) && price && s.upPriceTexts?.length ? s.upPriceTexts : null);
    const extra=this.job(p.jobId)?.extraPrices;
    if(extra?.length)snapshot.extra=extra;
    return {snapshot,price,text};
  }
  canSendUp(j,snapshot) {
    return !!j && this.rawPrice(j) === snapshot.dang && this.rawUpPrice(j) === snapshot.up;
  }
  priceWarning(j,text,where='Caption') {
    if(!j||!PriceSync.textHasPrice(text))return '';
    const ctx=this.priceContext(j), issue=PriceSync.convertText(text,ctx).unsure[0];
    if(!issue)return '';
    const msg=where+' còn giá gõ tay '+issue.text+' ('+issue.why+'). Vẫn gửi theo cài đặt.';
    // v5.32.4: mỗi chỗ chỉ nhắc 1 lần / 12 giờ cho đỡ đầy nhật ký
    const key=j.id+'|'+where+'|'+issue.text, seen=(this._priceWarned||=new Map());
    if(Date.now()-(seen.get(key)||0)<12*H)return msg;
    seen.set(key,Date.now());
    this.db.log('warn','Bài #'+j.id+' · '+msg);
    return msg;
  }
  /* caption acc này đã điền giá lúc đăng; missing = có {giá} mà món chưa có giá */
  captionFor(j, acc) {
    const raw = j.kind === 'tong' ? this.fillDs(j.captions[acc] || '', j) : (j.captions[acc] || '');
    return PriceSync.fillPrices(raw, this.priceContext(j));
  }
  tongMix(now = Date.now()) {
    const r = this.x.prepare(`SELECT SUM(j.kind = 'tong') tong, SUM(j.kind != 'tong') le FROM ppost p JOIN pjob j ON j.id = p.jobId WHERE p.status = 'ok' AND p.link != '' AND p.postedAt > ?`).get(now - 7 * DAY);
    return { tong: r.tong || 0, le: r.le || 0 };
  }
  /* ---------- v5.10.0: BÀI TỔNG – nhiều món một bài, ảnh ghép, {ds} = danh sách đánh số ---------- */
  memberInfo(m) { const r = this.x.prepare('SELECT name, status, price FROM items WHERE id = ?').get(m.itemId); return r || { name: m.itemId, status: '', price: 0 }; }
  dsLines(j, detail = false, style = 0) {
    return (j.members || []).map(m => tongCaption.line(j.collage?.lineTemplate, m, this.memberInfo(m), detail, style)).join('\n');
  }
  /* Một bài dùng một kiểu viết giá cho mọi dòng, mỗi lượt đăng rút một kiểu. */
  dsSpin(j) {
    const lists = [...new Set(PRICE_STYLES.map((_, i) => this.dsLines(j, false, i)))];
    if (lists.length < 2) return lists[0] || '';
    // Dấu | nằm ngoài ngoặc là chữ của người bán, không phải chỗ rút.
    const plain = s => { let d = 0; return s.replace(/\\\||[{}|]/g, c => c === '{' ? (d++, c) : c === '}' ? (d--, c) : c === '|' && !d ? '\\|' : c); };
    return '{' + lists.map(plain).join('|') + '}';
  }
  /* App vừa mở bài để đọc bình luận, tiện thể xem số thứ tự còn đúng không. Không mở thêm trang nào. */
  noteShown(p, messages) {
    if (!messages?.some(m => normalizedCaption(m))) return;
    const bad = messages.some(m => listText.lostNumber(m, p.text));
    // Bài đang thu gọn thì chưa thấy hết, không được coi là đã sửa xong.
    if (!bad && messages.some(m => /(xem thêm|see more)\s*$/i.test(m))) return;
    if (bad === (p.reviewNote === listText.FIX_NOTE)) return;
    this.x.prepare('UPDATE ppost SET reviewNote = ? WHERE id = ?').run(bad ? listText.FIX_NOTE : '', p.id);
    if (bad) this.db.log('warn', `Bài ở nhóm ${p.groupName || p.gid} bị sai số thứ tự. Xem Báo cáo, lọc Cần sửa chữ.`);
  }
  fillDs(text, j) { return String(text).replace(/\{\s*ds\s+chi\s+tiết\s*\}/giu, () => this.dsLines(j, true)).replace(/\{\s*ds\s*\}/giu, () => this.dsSpin(j)); }
  soldMembers(j) {
    return (j.members || []).filter(m => { const it = this.memberInfo(m); return it.status === 'Đã bán' || this.itemStockIssue(m.itemId); });
  }
  tongIssue(j) {
    if (j.status === 'daban') return 'Món đã bán';
    if (!j.active) return 'Món đang tắt đăng';
    if (!(j.members || []).length) return 'Bài tổng chưa có món';
    const bad = this.soldMembers(j)[0];
    if (!bad) return '';
    const why = this.itemStockIssue(bad.itemId), sold = this.memberInfo(bad).status === 'Đã bán' || /bán/i.test(why || '');
    return `Món ${bad.n} (${this.memberInfo(bad).name}) ${sold ? 'đã bán' : String(why || 'không còn đăng được').toLowerCase()}. Sửa bài tổng trước khi đăng tiếp`;
  }
  /* Bài tổng còn thiếu gì thì không bao giờ lên được nhóm nào. Rỗng = đủ để xếp lịch. */
  tongSetupIssue(j, s = this.settings()) {
    if (j.groupMode !== 'auto' && !(j.lists || []).length) return 'Chưa chọn danh sách nhóm đăng';
    if (!this.groupsOf(j, s).length) return 'Danh sách nhóm đã chọn không còn nhóm nào đăng được';
    const has = id => String(j.captions?.[id] || '').trim(), acc = has(j.acc) ? j.acc : s.accs.map(a => a.id).find(has);
    if (!acc) return 'Chưa có caption';
    const filled = this.captionFor(j, acc);
    const issues = [...capIssues(filled.text, s.banned), ...(filled.missing ? ['có {giá} nhưng món chưa có giá bán'] : [])];
    return issues.length ? 'Caption ' + issues.join('; ') : '';
  }
  /* các món (itemId) mà một bài đăng mang: bài lẻ = 1 món, bài tổng = các món trong members */
  jobItems(j) { return j.kind === 'tong' ? (j.members || []).map(m => m.itemId) : (j.itemId ? [j.itemId] : []); }
  /* bài tổng và bài lẻ của cùng một món không lên cùng nhóm trong cùng ngày */
  tongClash(j, gid, at = Date.now(), sim = null) {
    const ctx = this._planCtx;
    const mine = ctx?.itemsOf.get(j.id) || new Set(this.jobItems(j));
    if (!mine.size) return false;
    const { from, key, regular } = this.planDayInfo(at);
    const k = gid + '|' + key;
    // Ngày đổi giờ mùa hè vẫn dùng cửa sổ đúng 24 giờ như trước.
    const ids = ctx && regular ? ctx.postedDay.get(k) :
      this.statement('tongClash', `SELECT DISTINCT jobId FROM ppost WHERE gid=? AND jobId!=?
        AND postedAt>=? AND postedAt<? AND status IN ('ok','cho_duyet','khong_ro')`)
        .all(gid, j.id, from, from + DAY).map(r => r.jobId);
    for (const source of [ids, sim?.gj?.get(k)]) {
      if (!source) continue;
      for (const id of source) {
        if (id === j.id) continue;
        const items = ctx ? ctx.itemsOf.get(id) : this.jobItems(this.job(id) || {});
        if (items) for (const item of items) if (mine.has(item)) return true;
      }
    }
    return false;
  }
  collageFiles(members, root) {
    const files = [], order = [];
    for (const m of members) for (const rel of m.photos || []) {
      const abs = path.resolve(root, ...String(rel).split('/'));
      if (!abs.startsWith(path.resolve(root) + path.sep)) throw Object.assign(new Error('Ảnh nằm ngoài thư mục Drive'), { http: 400 });
      if (!fs.existsSync(abs)) throw Object.assign(new Error('Không thấy ảnh: ' + rel), { http: 400 });
      files.push(abs); order.push(m.n);
    }
    return { files, order };
  }
  collageSig(files, frames, order, look) {
    const h = require('node:crypto').createHash('sha1'); h.update(String(frames));
    for (const f of files) { let m = 0; try { m = fs.statSync(f).mtimeMs; } catch { } h.update(f + ':' + m); }
    return h.digest('hex').slice(0, 16) + ':' + order.join(',') + (look ? ':' + JSON.stringify(look) : '');
  }
  /* Chỉ lưu bài tổng khi đã có đủ ảnh của đúng danh sách món. */
  async saveTong(b, root, report) {
    if (!root) throw Object.assign(new Error('Chưa chọn thư mục Drive'), { http: 400 });
    const previous = b.id ? this.job(b.id) : null;
    if (b.id && (previous?.kind !== 'tong' || (b.updatedAt != null && b.updatedAt !== previous.updatedAt))) {
      throw Object.assign(new Error('Bài tổng vừa thay đổi. Mở lại bài trước khi lưu.'), { http: 409 });
    }
    const raw = Array.isArray(b.members) ? b.members : [];
    if (!raw.length || raw.length > 24) throw Object.assign(new Error('Bài tổng cần 1–24 món'), { http: 400 });
    const banned = this.settings().banned, issues = text => capIssues(text, banned);
    const lineTemplate = tong.lineTemplate(b.lineTemplate ?? previous?.collage?.lineTemplate, issues);
    const seen = new Set(), members = raw.map((m, i) => {
      const itemId = String(m.itemId || '');
      if (!this.x.prepare('SELECT 1 FROM items WHERE id = ?').get(itemId)) throw Object.assign(new Error('Món không có trong kho: ' + itemId), { http: 400 });
      if (seen.has(itemId)) throw Object.assign(new Error('Một món chỉ được có 1 lần trong bài tổng'), { http: 400 });
      seen.add(itemId);
      const photos = (Array.isArray(m.photos) ? m.photos : []).map(String).filter(Boolean).slice(0, 4);
      if (!photos.length) throw Object.assign(new Error(`Món ${i + 1} chưa chọn ảnh`), { http: 400 });
      const own = String(m.own || '');
      return { itemId, n: i + 1, photos, ...(own && own !== photos[0] && { own }), ...tong.fields(m, i + 1, issues, this.memberInfo({ itemId }).name) };
    });
    const frames = Math.max(1, Math.min(4, Math.round(Number(b.frames)) || 1));
    const look = this.tongLook(b, previous);
    const draft = { ...b, id: previous?.id, members, frames, collage: { lineTemplate }, kind: 'tong', itemId: '', title: String(b.title || '').trim() || `Bài tổng ${members.length} món` };
    // Giao diện gửi active rõ ràng. Không bật đăng một bài chắc chắn không lên được.
    if (b.active === true) {
      const issue = String(b.captions?.[b.acc] || '').trim() ? this.tongSetupIssue(draft) : 'Tài khoản chính chưa có caption';
      if (issue) throw Object.assign(new Error(issue + '. Sửa rồi lưu lại, hoặc lưu nháp.'), { http: 400 });
    }
    const key = previous?.id ?? JSON.stringify(draft);
    return this.buildCollage(previous, { members, root, frames, look, lineTemplate, key }, () => {
      const blocked = members.find(m => this.itemStockIssue(m.itemId));
      if (blocked) {
        throw Object.assign(new Error(`Món ${blocked.n} (${this.memberInfo(blocked).name}) không còn đăng được: ${this.itemStockIssue(blocked.itemId)}. Bỏ món này rồi lưu lại.`), { http: 409 });
      }
      return this.saveJob(draft, report);
    });
  }
  /* Dáng ảnh của bài: kiểu khung, cây chính, có ảnh riêng từng món không, tối đa mấy ảnh một bài.
     null = bài lưu trước khi có hai kiểu này, giữ nguyên dáng cho tới khi Long sửa bài. */
  tongLook(b, previous) {
    const old = previous?.collage || {};
    if (!b.style && previous && !old.style) return null;
    const style = b.style || old.style || 'luoi';
    if (!collageRenderer.isStyle(style)) throw Object.assign(new Error('Kiểu khung không hợp lệ'), { http: 400 });
    const numbers = (b.numbers ?? old.numbers) !== false, tint = b.tint ?? old.tint;
    const edge = Math.max(0, Math.min(48, Math.round(Number(b.edge ?? old.edge ?? 12)) || 0));
    // Chỉ ghi khi khác mặc định, để bài đã lưu không bị coi là đổi dáng.
    return { ...(!numbers && { numbers }), ...(edge !== 12 && { edge }), ...(tint === 'trang' && { tint }), ...((b.tone ?? old.tone) === true && { tone: true }), style, hero: String(b.hero ?? old.hero ?? ''), own: (b.own ?? old.own) !== false, tidy: (b.tidy ?? old.tidy) !== false,
      max: Math.max(1, Math.min(MAX_IMAGES, Math.round(Number(b.max ?? old.max)) || TONG_IMAGES)) };
  }
  async buildCollage(previous, { members, root, frames, look, lineTemplate = previous?.collage?.lineTemplate, key = previous?.id, force = false }, save) {
    const { files, order } = this.collageFiles(members, root);
    const count = Math.min(frames, files.length);
    // Mỗi món một ảnh riêng, theo đúng thứ tự số. Quá mức ảnh một bài thì các món cuối chỉ có trong khung.
    const own = look?.own ? members.slice(0, Math.max(0, look.max - count)).map(m => ({ itemId: m.itemId, n: m.n, file: this.collageFiles([{ n: m.n, photos: [tong.ownPhoto(m)] }], root).files[0] })) : [];
    const extra = own.map(o => o.file).filter(f => !files.includes(f));
    const signature = () => this.collageSig([...files, ...extra], frames, order, look);
    const sig = signature(), prior = previous?.collage;
    const cached = !force && prior?.revision === collageRenderer.REVISION
      && prior.sig === sig && JP.eq(tong.pictures(previous.members), tong.pictures(members))
      && prior.files?.length === count && prior.files.every((f, i) => previous.images[i] === f)
      && previous.images.length === count + own.length
      && previous.images.every(f => watermark.validName(f) && fs.existsSync(path.join(MEDIA_DIR, String(previous.id), f)));

    this._savingTong ||= new Set();
    if (this._savingTong.has(key)) throw Object.assign(new Error('Bài tổng đang được lưu.'), { http: 409 });
    this._savingTong.add(key);
    let stage, id, dir, createdDir;
    const moved = [], images = [], names = [];
    try {
      if (!cached) {
        // Tên mới cho từng lượt ghép để lỗi giữa chừng không ghi đè ảnh bài đang dùng.
        const token = require('node:crypto').randomUUID();
        stage = path.join(MEDIA_DIR, '.tong-' + token);
        const prefix = 'tong-' + token;
        const shots = await collageRenderer.makeCollage(files, { frames, order, outDir: stage, prefix, lossless:true,
          ...collageRenderer.coverOf(look, members) });
        // Chỉ nhận đúng các tệp của lượt này, kể cả khi bộ ghép trả về thiếu hoặc lặp khung.
        if (shots.length !== count) throw new Error('Ghép ảnh chưa đủ số khung');
        for (let i = 0; i < count; i++) {
          const name = `${prefix}-${i + 1}.png`;
          if (shots[i]?.file !== name || !fs.statSync(path.join(stage, name), { throwIfNoEntry: false })?.size) {
            throw new Error('Ghép ảnh chưa đủ số khung');
          }
          names.push(name);
        }
        images.push(...names);
        for (const { file, n } of own) {
          const name = `ct-${token}-${n}.png`;
          await collageRenderer.makeDetail(file, look.numbers === false ? 0 : n, { outFile: path.join(stage, name) });
          images.push(name);
        }
      }

      this.x.exec('BEGIN IMMEDIATE');
      try {
        // So cả updatedAt, danh sách món và các thay đổi xảy ra trong cùng mili giây.
        if (previous && !JP.eq(previous, this.job(previous.id))) {
          throw Object.assign(new Error('Bài tổng vừa thay đổi. Mở lại bài trước khi lưu.'), { http: 409 });
        }
        if (signature() !== sig) throw Object.assign(new Error('Ảnh nguồn vừa thay đổi. Ghép lại để lưu.'), { http: 409 });
        id = save();
        if (cached) this.x.prepare('UPDATE pjob SET collage = ? WHERE id = ?').run(JSON.stringify({ ...prior, lineTemplate }), id);
        else {
          dir = path.join(MEDIA_DIR, String(id));
          createdDir = fs.mkdirSync(dir, { recursive: true });
          for (const name of images) {
            const dest = path.join(dir, name);
            fs.renameSync(path.join(stage, name), dest);
            moved.push(dest);
          }
          const wm = this.job(id).wm, positions = {}, details = images.slice(count);
          const keepPlace = (name, old) => { if (wm.images?.[old]) positions[name] = wm.images[old]; };
          names.forEach((name, i) => keepPlace(name, prior?.files?.[i]));
          details.forEach((name, i) => keepPlace(name, prior?.details?.[previous.members.findIndex(m => m.itemId === own[i].itemId)]));
          const collage = { frames, lineTemplate, files:names, builtAt:Date.now(), sig, revision:collageRenderer.REVISION, ...(look && { ...look, details }) };
          this.x.prepare('UPDATE pjob SET images = ?, wm = ?, collage = ? WHERE id = ?')
            .run(JSON.stringify(images), JSON.stringify({ ...wm, images: positions }), JSON.stringify(collage), id);
        }
        this.x.exec('COMMIT');
      } catch (error) {
        this.x.exec('ROLLBACK');
        for (const file of moved) try { fs.unlinkSync(file); } catch { }
        if (createdDir) try { fs.rmdirSync(dir); } catch { }
        throw error;
      }
      if (!cached && previous) {
        for (const name of previous.images) {
          if (watermark.validName(name) && (prior?.files?.includes(name) || name.startsWith('ct-'))) {
            try { fs.unlinkSync(path.join(dir, name)); } catch { }
          }
        }
      }
      return id;
    } finally {
      this._savingTong.delete(key);
      if (stage) try { fs.rmSync(stage, { recursive: true, force: true }); } catch { }
    }
  }
  // Bài cũ lưu JPEG nhỏ. Ghép lại vào thư mục tạm chỉ khi đúng ảnh Drive
  // mà chủ bài đã chọn, giữ nguyên bản lưu và mốc cập nhật của phiên đang chạy.
  async upgradeCollage(job, tmp) {
    const root = this.db.getSettings().driveRoot?.trim();
    const {frames, files:stored, sig} = job.collage, look = this.tongLook({}, job);
    if (!root || !sig || !stored?.length) return null;
    const {files,order} = this.collageFiles(job.members, root);
    const signature = () => this.collageSig(files, frames, order, look);
    if (signature() !== sig) return null;
    const output = await collageRenderer.makeCollage(files, {frames, order, outDir:tmp, lossless:true, ...collageRenderer.coverOf(look, job.members)});
    if (stored.length !== output.length || signature() !== sig) return null;
    return new Map(stored.map((name,i) => [name,path.join(tmp,output[i].file)]));
  }
  /* nút "Bỏ món đã bán và ghép lại": chỉ chạy khi Long bấm */
  async rebuildTong(id, root) {
    const j = this.job(id); if (!j || j.kind !== 'tong') throw Object.assign(new Error('Không phải bài tổng'), { http: 400 });
    const sold = new Set(this.soldMembers(j).map(m => m.itemId));
    const members = (j.members || []).filter(m => !sold.has(m.itemId)).map((m, i) => ({ ...m, n: i + 1 }));
    if (!members.length) throw Object.assign(new Error('Tất cả món đã bán – xoá bài tổng thay vì ghép lại'), { http: 400 });
    if (!root) throw Object.assign(new Error('Chưa chọn thư mục Drive'), { http: 400 });
    await this.buildCollage(j, { members, root, frames: j.collage?.frames || 1, look: this.tongLook({}, j), force: true }, () => {
      if (!JP.eq([...sold], this.soldMembers(j).map(m => m.itemId))) {
        throw Object.assign(new Error('Danh sách món đã đổi. Mở lại bài tổng để kiểm tra.'), { http: 409 });
      }
      const now = Date.now();
      // up có giá còn lại trên bài cũ: bỏ (tránh báo giá món đã bán)
      this.x.prepare(`UPDATE pup SET doneAt = ?, skipNote = 'món đã bán' WHERE doneAt = 0 AND kind = 'price' AND postId IN (SELECT id FROM ppost WHERE jobId = ?)`).run(now, j.id);
      for (const r of this.x.prepare('SELECT id FROM ppost WHERE jobId = ?').all(j.id)) this.syncUp(r.id);
      this.x.prepare("UPDATE pjob SET members = ?, active = 1, status = 'dang', note = '', updatedAt = MAX(COALESCE(updatedAt,0)+1,?) WHERE id = ?")
        .run(JSON.stringify(members), now, j.id);
      return j.id;
    });
    return { removed: [...sold], left: members.length };
  }
  /* v5.1.0: bài đang trên nhóm còn mang giá cũ (không sửa bài cũ trên Facebook, chỉ cảnh báo) */
  stalePricePosts(j, now = Date.now(), price = this.rawPrice(j)) {
    if ((!price&&!j.extraPrices?.length&&j.kind!=='tong') || j.status === 'daban') return { price, posts: [], change: null };
    const change = j.kind === 'kygui' || !j.itemId ? null
      : this.statement('lastPriceChange', "SELECT oldPrice, newPrice, at FROM item_price_log WHERE itemId = ? AND kind='dang' ORDER BY at DESC, id DESC LIMIT 1").get(j.itemId) || null;
    const rows = this.statement('livePricedPosts', `SELECT id, gid, groupName, postedAt, priceAt, text FROM ppost WHERE jobId = ? AND status = 'ok' AND link != '' AND postedAt >= ?`)
      .all(j.id, now - PriceSync.STALE_DAYS * DAY);
    const changes=this.statement('changedExtras',"SELECT oldPrice,at FROM item_price_log WHERE jobId=? AND kind LIKE 'phu:%' AND oldPrice>0 AND at>=?").all(j.id,now-PriceSync.STALE_DAYS*DAY);
    if(j.kind==='tong'){
      for(const member of j.members||[]){
        const prior=this.statement('bundlePriceChanges',"SELECT oldPrice,at FROM item_price_log WHERE itemId=? AND kind='dang' AND oldPrice>0 AND at>=?").all(member.itemId,now-PriceSync.STALE_DAYS*DAY);
        changes.push(...prior);
      }
    }
    return { price, change, posts: rows.filter(p => PriceSync.postCarriesOldPrice(p, price, change?.at || 0) ||
      changes.some(c=>c.at>p.postedAt && PriceSync.convertText(p.text,c.oldPrice).changed)) };
  }
  /* v5.1.0: đổi giá gõ tay trong caption / câu riêng của món sang {giá} hoặc {giá mx}. Chỗ không chắc giữ nguyên để em xem. */
  priceTextReport(j, s = this.settings(), price = this.rawPrice(j)) {
    const out = { price, changed: 0, unsure: [], fields: [] };
    const ctx=this.priceContext(j);
    const look = (field, label, text) => {
      const r = PriceSync.convertText(text, ctx);
      out.changed += r.changed;
      for (const u of r.unsure) out.unsure.push({ ...u, where: label,field });
      if(PriceSync.fillPrices(text,ctx).missing)out.unsure.push({text:'Thiếu giá cho ô đã đặt',missing:!ctx.main,where:label,field});
      if (r.changed) out.fields.push({ field, label, text: r.text });
    };
    const accName = id => (s.accs.find(a => a.id === id) || {}).name || id;
    for (const [acc, cap] of Object.entries(j.captions || {})) look('cap:' + acc, 'caption ' + accName(acc), cap);
    (j.firstTexts || []).forEach((t, i) => look('first:' + i, 'bình luận đầu', t));
    (j.upTexts || []).forEach((t, i) => look('up:' + i, 'câu up', t));
    return out;
  }
  convertJobPrices(jobId) {
    const j = this.job(jobId);
    if (!j) throw Object.assign(new Error('Món đã xóa khỏi danh sách'), { http: 404 });
    const r = this.priceTextReport(j);
    if (!r.price) throw Object.assign(new Error('Món chưa có giá bán trong Kho Notion'), { http: 409 });
    if (!r.fields.length) return { changed: 0, unsure: r.unsure };
    const caps = { ...j.captions }, first = [...(j.firstTexts || [])], up = [...(j.upTexts || [])];
    for (const f of r.fields) {
      const [kind, key] = f.field.split(':');
      if (kind === 'cap') caps[key] = f.text; else if (kind === 'first') first[Number(key)] = f.text; else up[Number(key)] = f.text;
    }
    this.x.prepare('UPDATE pjob SET captions = ?, caption = ?, firstTexts = ?, upTexts = ?, updatedAt = ? WHERE id = ? AND archivedAt = 0')
      .run(JSON.stringify(caps), caps[j.acc] || Object.values(caps)[0] || '', JSON.stringify(first), JSON.stringify(up), Date.now(), j.id);
    return { changed: r.changed, unsure: r.unsure };
  }
  /* v5.32.4: tự đồng bộ giá trong caption / bình luận đầu / câu up: đổi giá gõ tay chắc chắn là giá món sang {giá}/{giá mx},
     để lần sau đổi giá Kho thì bài tự theo. Bỏ qua món đang có phiên chạy dở để không làm phiên đó dừng. */
  syncCaptionPrices(busyJobs = new Set()) {
    const done = [];
    for (const j of this.jobs()) {
      if (j.kind === 'tong' || busyJobs.has(j.id) || !this.rawPrice(j)) continue;
      const ctx = this.priceContext(j);
      let n = 0;
      const fix = t => { const r = PriceSync.autoSlot(t, ctx); n += r.changed; return r.text; };
      const caps = Object.fromEntries(Object.entries(j.captions || {}).map(([a, c]) => [a, fix(c)]));
      const first = (j.firstTexts || []).map(fix), up = (j.upTexts || []).map(fix);
      if (!n) continue;
      this.x.prepare('UPDATE pjob SET captions = ?, caption = ?, firstTexts = ?, upTexts = ?, updatedAt = ? WHERE id = ? AND archivedAt = 0')
        .run(JSON.stringify(caps), caps[j.acc] || Object.values(caps)[0] || '', JSON.stringify(first), JSON.stringify(up), Date.now(), j.id);
      this.db.log('info', `Đồng bộ giá: bài #${j.id} "${j.title}" đổi ${n} chỗ giá gõ tay sang ô giá, từ nay tự theo giá Kho`);
      done.push({ id: j.id, changed: n });
    }
    return done;
  }
  stockIssue(j, allowUnlinked = false) {
    if (!j) return 'Cấu hình đăng đã bị xóa';
    if (j.status === 'daban') return 'Món đã bán';
    if (!j.active) return 'Món đang tắt đăng';
    if (j.kind === 'tong') return this.tongIssue(j);   // v5.10.0: bài tổng dừng khi có món đã bán / tắt
    if (j.kind === 'kygui') {
      return this.planValue(this._planCtx?.stock, 'kg:'+j.id, () => {
        if (!j.id || !this.statement('hasLedger', "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='kg_item'").get()) return '';
        const item = this.statement('consignState', 'SELECT state FROM kg_item WHERE job=?').get(j.id);
        return item && item.state !== 'open' ? 'Món ký gửi đã bán hoặc trả chủ' : '';
      });
    }
    if (!j.itemId) return allowUnlinked ? '' : 'Gắn món trong kho để chạy tự động';
    return this.planValue(this._planCtx?.stock, j.itemId, () => this.itemStockIssue(j.itemId));
  }
  itemStockIssue(itemId) {
    const leadIssue = this.salesStockIssue?.(itemId);
    if (leadIssue) return leadIssue;
    if (this.dirSold?.(itemId)) return SOLD_ON_DRIVE;
    const item = this._planCtx ? this._planCtx.items.get(itemId) : this.statement('itemStatus', 'SELECT status FROM items WHERE id = ?').get(itemId);
    if (!item) return 'Món liên kết không còn trong kho';
    if (item.status === 'Đã bán') return SOLD_IN_STOCK;
    if (item.status !== 'Còn hàng') return 'Cần xác nhận món còn hàng trong kho';
    return '';
  }
  /* lượt gửi chưa đối soát xong thì chưa đăng lại món đó vào nhóm đó (tránh trùng bài).
     v4.2: chỉ tính lượt trong 7 ngày – quá 7 ngày app thôi đối soát, nhóm không bị khoá mãi */
  unresolved(j, gid) {
    if (this._planCtx) {
      const keys = this._planCtx.unresolved;
      return keys.has(gid + '|' + j.id) || (!!j.itemId && keys.has(gid + '|item:' + j.itemId));
    }
    return Boolean(this.statement('unresolved', `SELECT 1 FROM ppost WHERE gid = ? AND (jobId = ? OR (itemId != '' AND itemId = ?)) AND postedAt > ?
      AND (status IN ('gui', 'cho_duyet', 'khong_ro') OR (status = 'ok' AND COALESCE(link, '') = '')) LIMIT 1`).get(gid, j.id, j.itemId || '', Date.now() - 7 * DAY));
  }
  /* v4.2: bài vừa được xác nhận lên (lúc gửi, đối soát hay em dán link) → hẹn xem bình luận, up, bình luận đầu */
  liveFollowUp(id, { first = true } = {}, s = this.settings()) {   // first = false: bài từng chờ duyệt → không bình luận đầu (Long chốt v3.6)
    const p = this.x.prepare('SELECT * FROM ppost WHERE id = ?').get(id); if (!p || p.status !== 'ok' || !p.link) return;
    const now = Date.now(), fresh = first && now - p.postedAt < 3 * H;
    const scheduleUp = upEnabled(s) && s.upCount[1] > 0;
    this.x.prepare(`UPDATE ppost SET upsMax = CASE WHEN upsMax = 0 AND ? THEN ? ELSE upsMax END,
      nextUpAt = CASE WHEN nextUpAt = 0 THEN ? ELSE nextUpAt END,
      firstAt = CASE WHEN firstAt = 0 AND firstDone = 0 AND ? THEN ? ELSE firstAt END WHERE id = ?`)
      .run(scheduleUp ? 1 : 0, Math.max(1, rint(s.upCount[0], s.upCount[1])),
        scheduleUp ? Math.max(now, p.postedAt + rnd(s.upDelay[0], s.upDelay[1]) * H) : 0,
        s.firstOn && fresh ? 1 : 0, now + rnd(5, 20) * 60e3, id);
    try { this.planUps(id, s, now); } catch (e) { this.db.log?.('warn', 'Lịch up: ' + e.message); }
  }
  /* ---------- v5.9.2: LỊCH UP – mỗi bài N lần/ngày × M ngày, giờ ngẫu nhiên, ≥ 90 phút giữa 2 lần ---------- */
  syncUp(postId) {
    this.x.prepare(`UPDATE ppost SET ups = (SELECT COUNT(*) FROM pup WHERE postId = ? AND doneAt > 0), upsMax = (SELECT COUNT(*) FROM pup WHERE postId = ?),
      nextUpAt = COALESCE((SELECT MIN(at) FROM pup WHERE postId = ? AND doneAt = 0), 0) WHERE id = ?`).run(postId, postId, postId, postId);
  }
  planUps(id, s = this.settings(), now = Date.now(), rng = Math.random) {
    const x = this.x, p = x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
    if (!p || p.status !== 'ok' || !p.link || !upEnabled(s)) return 0;
    if (x.prepare('SELECT 1 FROM pup WHERE postId = ?').get(id)) return 0;
    const posted = p.postedAt || now, endAt = UP.endOf(posted, s.upDays), day0 = UP.startOfDay(now);
    if (now >= endAt) return 0;
    const firstPending = p.firstDone === 0 && p.firstAt > 0;
    const acts = x.prepare("SELECT t FROM pact WHERE postId = ? AND kind IN ('first','up') ORDER BY t").all(id).map(r => r.t);
    let used = acts.filter(t => t >= day0).length + (firstPending && UP.startOfDay(p.firstAt) === day0 ? 1 : 0);
    let lastAt = firstPending ? p.firstAt : (acts.at(-1) || 0);
    const total = s.upPerDay * s.upDays, ps = UP.priceSlots(id, total, s.upPricePct);
    let n = acts.length + (firstPending ? 1 : 0);
    const slots = [];
    for (let guard = 0; guard < total + 5 && n < total; guard++) {
      const t = UP.nextSlot({ now: Math.max(now, lastAt), window: s.upWin, perDay: s.upPerDay, used, lastAt, endAt, rng, minAfter: firstPending && !slots.length ? p.firstAt + 60 * UP.MIN : 0 });
      if (!t) break;
      n++; slots.push({ n, at: t, kind: ps.has(n) ? 'price' : 'up' });
      used = slots.filter(q => UP.startOfDay(q.at) === UP.startOfDay(t)).length + (UP.startOfDay(t) === day0 ? (acts.filter(a => a >= day0).length + (firstPending && UP.startOfDay(p.firstAt) === day0 ? 1 : 0)) : 0);
      lastAt = t; now = t;
    }
    x.exec('BEGIN');
    try { for (const q of slots) x.prepare('INSERT INTO pup (postId, n, at, kind) VALUES (?, ?, ?, ?)').run(id, q.n, q.at, q.kind); this.syncUp(id); x.exec('COMMIT'); }
    catch (e) { x.exec('ROLLBACK'); throw e; }
    return slots.length;
  }
  /* bài còn trong 3 ngày mà chưa có lịch (bản cũ) → lập lịch cho phần thời gian còn lại */
  migrateUps(s = this.settings(), now = Date.now()) {
    if (!upEnabled(s)) return 0;
    let c = 0;
    for (const r of this.x.prepare(`SELECT id FROM ppost WHERE status = 'ok' AND link != '' AND postedAt > ? AND NOT EXISTS (SELECT 1 FROM pup WHERE postId = ppost.id)`).all(UP.endOf(now, 1) - s.upDays * DAY)) c += this.planUps(r.id, s, now) ? 1 : 0;
    return c;
  }
  dueSlot(postId, now = Date.now()) { return this.x.prepare('SELECT * FROM pup WHERE postId = ? AND doneAt = 0 AND at <= ? ORDER BY at LIMIT 1').get(postId, now); }
  skipUp(postId, note, now = Date.now()) {
    const slot = this.dueSlot(postId, now); if (!slot) return false;
    this.x.prepare('UPDATE pup SET doneAt = ?, skipNote = ? WHERE id = ?').run(now, note, slot.id); this.syncUp(postId); return true;
  }
  deferUp(postId, ms, now = Date.now()) {
    const slot = this.dueSlot(postId, now);
    if (!slot) { this.x.prepare('UPDATE ppost SET nextUpAt = ? WHERE id = ? AND nextUpAt > 0 AND nextUpAt <= ?').run(now + ms, postId, now); return; }
    this.x.prepare('UPDATE pup SET at = ? WHERE id = ?').run(now + ms, slot.id); this.syncUp(postId);
  }
  /* Lượt bình luận trong ngày chia cho up và bình luận đầu theo tỷ lệ Long chỉnh trên đầu trang. Tắt một bên thì bên kia dùng hết phần.
     Trả lời khách luôn được giữ chỗ riêng trong openBudget. */
  upBudget(acc, s = this.settings()) { return Math.round(this.commentCap(acc, s) * (s.firstOn ? s.upShare : 1)) - this.countToday(acc, 'up'); }
  firstBudget(acc, s = this.settings()) {
    const cap = this.commentCap(acc, s);
    return cap - (upEnabled(s) ? Math.round(cap * s.upShare) : 0) - this.countToday(acc, 'first');
  }
  /* Bình luận đầu tới hạn mà giờ này được gửi: còn lượt, đã cách câu trước vài phút, acc không trong mấy ngày chạy nhẹ. */
  readyFirst(acc, s, now) {
    if (!s.firstOn || this.openBudget(acc, s) <= 0 || this.firstBudget(acc, s) <= 0 || accEase.ownWait(this.x, acc, now) || accEase.step(this.x, acc, s, now)) return [];
    return this.dueFirst(acc, now, 1);
  }
  upPausedUntil(acc, s = this.settings()) { return Number(s.upPause[acc] || 0); }
  upAllowedNow(acc, s, now) {
    const time = new Date(now), minute = time.getHours() * 60 + time.getMinutes();
    return upEnabled(s) && this.upPausedUntil(acc, s) <= now && !accEase.step(this.x, acc, s, now) && minute >= s.upWin[0] && minute <= s.upWin[1];
  }
  setUpPause(acc, ms, now = Date.now()) { const s = this.settings(); this.db.saveSettings({ postUpPause: { ...s.upPause, [acc]: now + ms } }); }
  /* up tới hạn của 1 acc: chọn những lần được gửi, ghi lý do cho những lần bỏ */
  selectUps(acc, s = this.settings(), now = Date.now(), limit = 2) {
    const x = this.x;
    if (!upEnabled(s) || this.upPausedUntil(acc, s) > now) return [];
    const rows = x.prepare(`SELECT p.*, u.at slotAt, u.kind slotKind FROM ppost p JOIN pjob j ON j.id = p.jobId
      JOIN pup u ON u.id = (SELECT id FROM pup WHERE postId = p.id AND doneAt = 0 AND at <= ? ORDER BY at LIMIT 1)
      WHERE p.acc = ? AND p.link != '' AND p.status = 'ok' AND j.status != 'daban' AND j.active = 1 AND p.postedAt > ?`).all(now, acc, UP.endOf(now, 1) - s.upDays * DAY);
    const due = [];
    for (const p of rows) {
      if (upBlock.skipDue(this, p, now)) continue;
      if (p.slotAt < now - 4 * H) { this.skipUp(p.id, 'lỡ giờ (acc bận, không kịp mở bài)', now); continue; }
      if (x.prepare('SELECT 1 FROM pcmt WHERE postId = ? AND seenAt >= ? LIMIT 1').get(p.id, now - 2 * H)) { this.skipUp(p.id, 'bài đang tự nổi', now); continue; }
      const j = this.job(p.jobId);
      due.push({ ...p, id: p.id, isPrice: p.slotKind === 'price' ? 1 : 0, dayNo: Math.floor((UP.startOfDay(now) - UP.startOfDay(p.postedAt)) / DAY), price: this.priceOf(j) || 0, nextUpAt: p.slotAt });
    }
    const left = Math.min(this.upBudget(acc, s), this.openBudget(acc, s));
    const keep = UP.pickOrder(due).reverse();   // thứ tự giữ lại: bài cũ / giá cao / up thường trước; up có giá bỏ đầu tiên
    const allowed = Math.max(0, left);
    for (const p of keep.slice(allowed)) this.skipUp(p.id, 'hết lượt hôm nay', now);
    return keep.slice(0, Math.min(allowed, limit));
  }
  upToday(acc, now = Date.now()) {
    const d0 = UP.startOfDay(now), x = this.x;
    return {
      done: this.countToday(acc, 'up'),
      full: x.prepare("SELECT COUNT(*) n FROM pup u JOIN ppost p ON p.id = u.postId WHERE p.acc = ? AND u.doneAt >= ? AND u.skipNote = 'hết lượt hôm nay'").get(acc, d0).n,
      hot: x.prepare("SELECT COUNT(*) n FROM pup u JOIN ppost p ON p.id = u.postId WHERE p.acc = ? AND u.doneAt >= ? AND u.skipNote = 'bài đang tự nổi'").get(acc, d0).n
    };
  }
  beginPublication(j, g, acc, text, onSending, coverInfo = '') {
    const now = Date.now();
    this.x.exec('BEGIN IMMEDIATE');
    try {
      if (this.sendBudget(acc) <= 0 || this.unresolved(j, g.gid) ||
          (j.kind==='kygui' && !consignMix.room(this.consignHistory()))) {
        this.x.exec('ROLLBACK');
        return 0;
      }
      const id = Number(this.x.prepare(`INSERT INTO ppost (jobId, itemId, acc, gid, groupName, status, text, postedAt, hour, title, priceAt, coverInfo)
        VALUES (?, ?, ?, ?, ?, 'gui', ?, ?, ?, ?, ?, ?)`).run(j.id, j.itemId, acc, g.gid, g.name || '', text.slice(0, 10000), now, new Date(now).getHours(), j.title || '', this.rawPrice(j),coverInfo).lastInsertRowid);
      this.act(acc, 'post');
      onSending?.(id);
      this.x.exec('COMMIT');
      return id;
    } catch (e) {
      try { this.x.exec('ROLLBACK'); } catch { }
      throw e;
    }
  }
  finishPublication(id, status, link, s, reason = '', facebookId = '') {
    const now = Date.now(), live = status === 'ok';
    const scheduleUp = live && upEnabled(s);
    this.x.prepare(`UPDATE ppost SET status = ?, link = ?, upsMax = ?, nextUpAt = ?, nextCheckAt = ?, firstAt = ?,
      reason = ?, confirmedAt = ?, facebookId = ? WHERE id = ?`)
      .run(status, link, scheduleUp ? rint(s.upCount[0], s.upCount[1]) : 0, scheduleUp ? now + rnd(s.upDelay[0], s.upDelay[1]) * H : 0,
        live ? now + rnd(25, 50) * 60e3 : 0, live && s.firstOn ? now + rnd(...firstDelay(s.firstDelay)) * 60e3 : 0,
        reason, live && link ? now : 0, link ? link.replace(/\/$/, '').split('/').at(-1) : (facebookId || ''), id);
    this._ss = null;
  }
  reviewPublications(limit = 100, focus = 0) {
    return this.x.prepare(`SELECT p.id, p.gid, p.groupName, p.acc, p.status, p.postedAt, p.text, p.reason, p.reviewedAt, p.reviewNote,
      COALESCE(NULLIF(p.title,''),j.title) title, COUNT(*) OVER () total
      FROM ppost p LEFT JOIN pjob j ON j.id = p.jobId
      WHERE p.status IN ('cho_duyet', 'khong_ro') OR (p.status = 'ok' AND COALESCE(p.link, '') = '')
      ORDER BY (p.id = ?) DESC, p.postedAt DESC, p.id DESC LIMIT ?`).all(focus, limit);
  }
  resolvePublication(id, status, value) {
    const row = this.x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
    if (!row || !needsReview(row)) {
      throw Object.assign(new Error('Lượt này đã được xử lý hoặc không còn trong danh sách'), { http: 409 });
    }
    if (!['ok', 'khong_len'].includes(status)) throw new Error('Chọn kết quả đối soát');
    const link = status === 'ok' ? publicationLink(value, row.gid) : '';
    if (status === 'ok' && !link) throw new Error('Dán link bài viết đúng nhóm để xác nhận');
    const facebookId = link ? link.split('/').at(-1) : '';
    if (link && ((row.facebookId && row.facebookId !== facebookId) || this.linkUsed(row, facebookId, link))) {
      throw new Error('Link này đã được ghi nhận cho lượt gửi khác');
    }
    const now = Date.now();
    this.x.prepare(`UPDATE ppost SET status = ?, link = ?, nextCheckAt = ?, confirmedAt = ?, reviewedAt = ?, nextReviewAt = 0,
      facebookId = CASE WHEN ? != '' THEN ? ELSE facebookId END, reason = ?, reviewNote = '' WHERE id = ?`)
      .run(status, link, status === 'ok' ? now : 0, status === 'ok' ? now : 0, now, facebookId, facebookId,
        status === 'ok' ? 'Em xác nhận bằng link bài Facebook' : 'Em xác nhận lượt gửi này không lên bài', id);
    if (status === 'ok') this.liveFollowUp(id, { first: row.status !== 'cho_duyet' });
    this._ss = null;
    return { id, status, link };
  }
  /* v4.3.1: gửi xong chưa có link → nhờ Radar quét riêng nhóm này sau 15–30 phút (lần 2 sau ~1,5 giờ) */
  askRadarCheck(gid, name = '', now = Date.now()) {
    this.x.exec(`CREATE TABLE IF NOT EXISTS scancheck (gid TEXT PRIMARY KEY, name TEXT DEFAULT '', dueAt INTEGER, until INTEGER, tries INTEGER DEFAULT 0)`);
    this.x.prepare(`INSERT INTO scancheck (gid, name, dueAt, until, tries) VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(gid) DO UPDATE SET dueAt = MIN(dueAt, excluded.dueAt), until = MAX(until, excluded.until), tries = 0`).run(gid, name, now + rnd(15, 30) * 60e3, now + 4 * H);
  }
  /* Số up hôm nay của từng acc, cho thẻ tài khoản ở Đăng bài */
  upSummary(now = Date.now()) {
    return { today: Object.fromEntries(['ba', 'gb', 'er'].concat(this.settings().accs.map(a => a.id)).filter((a, i, l) => l.indexOf(a) === i).map(a => [a, this.upToday(a, now)])) };
  }
  /* Ghép bài Radar theo mã đã biết hoặc caption. Chỉ dùng giờ khi thiếu chữ và cả hai phía đều duy nhất. */
  matchRadar(now = Date.now(), s = this.settings()) {
    const x = this.x, minute = 60e3;
    const pair = row => JSON.stringify([row.acc, row.gid ?? row.groupId]);
    const accOf = name => {
      const author = C.strip(name);
      if (!author) return '';
      const exact = s.accs.find(a => C.strip(a.name) === author);
      if (exact) return exact.id;
      const matches = s.accs.filter(a => { const key = C.strip(a.name); return key && author.endsWith(' ' + key); });
      return matches.length === 1 ? matches[0].id : '';
    };
    const rows = x.prepare(`SELECT * FROM ppost WHERE postedAt > ? AND (status IN ('cho_duyet', 'khong_ro', 'khong_thay', 'gui') OR (status = 'ok' AND COALESCE(link, '') = ''))
      ORDER BY postedAt`).all(now - 14 * DAY);
    if (!rows.length) return 0;
    const groups = [...new Set(rows.map(row => row.gid))];
    const captured = x.prepare(`SELECT link, groupId, author, text, capturedAt, postedApprox FROM posts
      WHERE own = 1 AND capturedAt > ? AND groupId IN (${groups.map(() => '?').join(',')}) ORDER BY capturedAt`)
      .all(now - 16 * DAY, ...groups);
    const byPair = new Map();
    for (const row of captured) {
      const acc = accOf(row.author), link = publicationLink(row.link, row.groupId, { allowComment: false });
      if (!acc || !link) continue;
      const key = pair({ ...row, acc }), fid = link.split('/').at(-1);
      if (!byPair.has(key)) byPair.set(key, new Map());
      byPair.get(key).set(fid, { ...row, fid, link, stamp: row.postedApprox || row.capturedAt, caption: normalizedCaption(row.text) });
    }
    const ids = x.prepare("SELECT facebookId, status, link FROM ppost WHERE facebookId != ''").all();
    const known = new Set(ids.map(row => row.facebookId));
    const taken = new Set(ids.filter(row => row.link || ['ok', 'tu_choi', 'da_go'].includes(row.status)).map(row => row.facebookId));
    const sendCount = x.prepare('SELECT COUNT(*) n FROM ppost WHERE acc = ? AND gid = ? AND postedAt BETWEEN ? AND ?');
    const claims = new Map();
    const candidates = rows.map(p => {
      const own = byPair.get(pair(p)) || new Map();
      if (p.facebookId) {
        const match = own.get(p.facebookId);
        const options = match && !taken.has(p.facebookId) ? [{ match, why: 'mã' }] : [];
        return { p, options, ambiguous: false };
      }
      const onset = p.postedAt - 5 * minute, nearEnd = p.postedAt + 20 * minute;
      const near = [...own.values()].filter(o => o.stamp >= onset && o.stamp <= nearEnd);
      const available = o => !known.has(o.fid) && o.capturedAt >= p.postedAt - 2 * minute;
      const caption = normalizedCaption(p.text);
      let options = [...own.values()].filter(o => available(o) && o.stamp >= onset && o.stamp <= p.postedAt + 36 * H &&
        caption && (caption.slice(0, 60) === o.caption.slice(0, 60) || captionMatch(o.text, caption)))
        .map(match => ({ match, why: match.stamp <= nearEnd ? 'giờ + chữ' : 'chữ' }));
      const nearText = options.filter(option => option.match.stamp <= nearEnd);
      if (nearText.length) options = nearText;
      let ambiguous = options.length > 1;
      if (!options.length) {
        const withoutCaption = near.filter(o => available(o) && (!caption || !o.caption));
        if (withoutCaption.length) {
          const alone = near.length === 1 && sendCount.get(p.acc, p.gid, onset, nearEnd).n === 1;
          if (alone) options.push({ match: withoutCaption[0], why: 'giờ' });
          else ambiguous = true;
        }
      }
      return { p, options, ambiguous };
    });
    for (const { options } of candidates) {
      for (const { match } of options) claims.set(match.fid, (claims.get(match.fid) || 0) + 1);
    }
    const note = x.prepare('UPDATE ppost SET reviewNote = ? WHERE id = ? AND reviewNote != ?');
    const update = x.prepare(`UPDATE ppost SET status = 'ok', link = ?, facebookId = ?, confirmedAt = ?, reviewedAt = ?, nextReviewAt = 0, nextCheckAt = ?, reviewNote = '',
      publishedAt = CASE WHEN publishedAt > 0 THEN publishedAt ELSE ? END, reason = ? WHERE id = ?`);
    let n = 0;
    for (const { p, options, ambiguous } of candidates) {
      const option = options[0];
      if (ambiguous || (option && claims.get(option.match.fid) > 1)) {
        const why = 'Radar thấy nhiều bài giống – em kiểm tay';
        note.run(why, p.id, why);
        continue;
      }
      if (!option) continue;
      const { match, why } = option;
      update.run(match.link, match.fid, now, now, now, match.postedApprox || 0, `Radar thấy bài trên nhóm (khớp ${why})`, p.id);
      this.liveFollowUp(p.id, { first: p.status !== 'cho_duyet' }, s);
      n++;
    }
    if (n) this._ss = null;
    return n;
}
  /* v4.3: em bấm "Bỏ qua tất cả" → mọi lượt đang chờ đối soát thành "Không tìm thấy" (mở khoá nhóm, vẫn xem trong Báo cáo) */
  skipReviews() {
    const now = Date.now();
    const n = this.x.prepare(`UPDATE ppost SET status = 'khong_thay', reviewedAt = ?, nextReviewAt = 0, reviewNote = '', reason = 'Em bấm Bỏ qua đối soát'
      WHERE status IN ('cho_duyet', 'khong_ro') OR (status = 'ok' AND COALESCE(link, '') = '')`).run(now).changes;
    this._ss = null;
    return n;
  }
  /* v4.3: lượt quá 14 ngày vẫn chưa rõ → Facebook không còn giữ trong "Nội dung của bạn" đủ lâu để đối soát → Không tìm thấy */
  expireReviews(now = Date.now()) {
    // v5.9.1: thử đủ 3 lần mà sau 72 giờ vẫn chưa rõ, hoặc quá 7 ngày (đối soát nền chỉ kiểm 7 ngày) → hết hạn, thôi tính là cần đối soát
    const open = `(status IN ('cho_duyet', 'khong_ro', 'gui') OR (status = 'ok' AND COALESCE(link, '') = ''))`;
    const n = this.x.prepare(`UPDATE ppost SET status = 'het_han', nextReviewAt = 0, reason = CASE WHEN postedAt < ? THEN 'Không rõ sau 7 ngày chưa xác minh được' ELSE 'Đã đối soát 3 lần trong 72 giờ vẫn chưa rõ' END
      WHERE ${open} AND (postedAt < ? OR (postedAt < ? AND reviewTries >= 3))`).run(now - 7 * DAY, now - 7 * DAY, now - 72 * H).changes;
    if (n) {
      this._ss = null;
      this.db.log('info','Đối soát · Chuyển '+n+' lượt quá hạn sang Không rõ. Giữ lịch sử gửi.');
    }
    return n;
  }
  reviewGroups(days = 14) {
    return this.x.prepare(`SELECT acc, gid, COUNT(*) n FROM ppost WHERE postedAt > ? AND (status IN ('cho_duyet', 'khong_ro') OR (status = 'ok' AND COALESCE(link, '') = ''))
      GROUP BY acc, gid ORDER BY MIN(postedAt)`).all(Date.now() - days * DAY);
  }
  linkUsed(p, facebookId, link = '') {
    return this.x.prepare(`SELECT 1 FROM ppost WHERE id != ? AND (
      (gid = ? AND facebookId != '' AND facebookId = ?) OR (link != '' AND link = ?))`).get(p.id, p.gid, facebookId, link);
  }
  recordPublicationReview(p, result) {
    const current = this.x.prepare('SELECT * FROM ppost WHERE id = ?').get(p.id);
    if (!current || current.status !== p.status || current.reviewedAt !== p.reviewedAt || !needsReview(current)) return false;
    const now = Date.now();
    const linked = result.status === 'ok' ? publicationLink(result.link, p.gid) : '';
    const valid = ['ok', 'cho_duyet', 'tu_choi', 'da_go'].includes(result.status) && /^\d+$/.test(result.facebookId || '') &&
      (result.status !== 'ok' || linked.endsWith('/' + result.facebookId));
    if (!valid || this.linkUsed(p, result.facebookId, linked)) {
      const firstDue = current.postedAt + REVIEW_WAIT, early = now < firstDue;   // mở nhóm sớm vì bài khác: chưa thấy bài mới gửi thì chưa tính
      const missed = result.notFound && !early && (!current.reviewTries || now - (current.reviewTriedAt || 0) >= REVIEW_WAIT);   // 2 lần đếm phải cách nhau ≥ 3 giờ
      const tries = (current.reviewTries || 0) + (missed ? 1 : 0);
      if (result.notFound && this.matchRadar(now) && this.x.prepare("SELECT status FROM ppost WHERE id = ?").get(p.id)?.status === 'ok') return true;
      if (missed && (tries >= 2 || now - current.postedAt > 3 * DAY)) {   // v4.3: Long chốt – 2 lần không thấy hoặc quá 3 ngày
        this.x.prepare(`UPDATE ppost SET status = 'khong_thay', reviewTries = ?, reviewTriedAt = ${now}, reviewedAt = ?, nextReviewAt = 0, reviewNote = '',
          reason = ? WHERE id = ?`).run(tries, now, `Không tìm thấy bài trên Facebook sau ${tries} lần đối soát (Đã đăng / Chờ duyệt / Bị từ chối / Đã gỡ)`, p.id);
        this._ss = null;
        return true;
      }
      this.x.prepare('UPDATE ppost SET reviewedAt = ?, nextReviewAt = ?, reviewNote = ?, reviewTries = ?, reviewTriedAt = CASE WHEN ? THEN ? ELSE reviewTriedAt END WHERE id = ?')
        .run(now, !result.notFound ? now + reviewDelay(p, now) : early ? firstDue : now + REVIEW_WAIT, result.note || 'Link đã được ghi cho một lượt gửi khác', tries, missed ? 1 : 0, now, p.id);
      return false;
    }
    const live = result.status === 'ok';
    this.x.prepare(`UPDATE ppost SET status = ?, link = ?, facebookId = ?, reason = ?, reviewedAt = ?, confirmedAt = ?,
      publishedAt = ?, nextCheckAt = ?, reviewNote = '', nextReviewAt = ? WHERE id = ?`)
      .run(result.status, linked, result.facebookId, result.reason + (result.how ? ` (khớp theo ${result.how})` : ''), now, live ? now : 0,
        result.publishedAt || 0, live ? now : 0, result.status === 'cho_duyet' ? now + reviewDelay(p, now) : 0, p.id);
    if (live) this.liveFollowUp(p.id, { first: current.status !== 'cho_duyet' });
    this._ss = null;
    return true;
  }
  /* v3.6: kiểm tra trước mỗi lượt – CHỈ CẢNH BÁO (Long chọn), vẫn đăng */
  preflight(j, acc, groups, s = this.settings()) {
    const filled = this.captionFor(j, acc), cap = filled.text, w = [], n = spinCount(cap);
    if (filled.missing) w.push('Caption có {giá} nhưng món chưa có giá bán trong Kho Notion – lượt này sẽ không đăng');
    if (cap && n < 5) w.push(`Caption chỉ ra ${n} bản khác nhau – các nhóm dễ thấy chữ giống hệt (thêm {a|b} cho nhiều bản hơn)`);
    if (!j.images.length) w.push('Món chưa có ảnh – bài không ảnh thường ít khách');
    const recent = groups.filter(g => Date.now() - this.lastInGroupAny(g.gid) < 2 * H);
    if (recent.length) w.push(`${recent.length} nhóm vừa có bài của acc mình chưa tới 2 giờ: ${recent.slice(0, 3).map(g => g.name || g.gid).join(', ')}${recent.length > 3 ? '…' : ''}`);
    if (s.speed < 10) w.push(`Nhịp đăng nhanh (~${(s.speed / 5).toFixed(1)} phút/nhóm) – dễ bị Facebook để ý`);
    if (s.firstOn) { const bad = s.firstTexts.filter(t => bannedIn(t, s.banned).length); if (bad.length) w.push(`Câu bình luận đầu có chữ cấm: "${bad[0]}"`); }
    const left = this.limitFor(acc, s) - this.doneToday(acc); if (groups.length > left) w.push(`Chỉ còn đăng được ${Math.max(0, left)}/${groups.length} nhóm vì đã gần đủ mức hôm nay`);
    return w;
  }
  log(r) { this.x.prepare('INSERT INTO plog (runId, jobId, acc, gid, url, name, status, msg, text, t, publicationId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.runId || 0, r.jobId, r.acc, r.gid, r.url || '', r.name || '', r.status, r.msg || '', String(r.text || '').slice(0, 2000), Date.now(), r.publicationId || 0); }
  runLog(runId) {
    return this.x.prepare(`SELECT l.*, p.link, p.confirmedAt, COALESCE(p.status,l.status) publicationStatus,
      COALESCE(NULLIF(p.reason,''),l.msg) reason FROM plog l LEFT JOIN ppost p ON p.id = l.publicationId WHERE l.runId = ? ORDER BY l.id`).all(runId);
  }

  /* ---------- tăng dần số nhóm/ngày cho từng acc ---------- */
  capFor(acc, s = this.settings(), now = Date.now()) {
    const r = { cap: s.rampStart, since: now, lastWarn: 0, ...(s.ramp[acc] || {}) };
    const saveRamp = () => {
      const ramp = { ...this.db.getSettings().postRamp, [acc]: { ...r } };
      this.db.saveSettings({ postRamp: ramp });
      if (this._planCtx) this._planCtx.settings.ramp = ramp;
    };
    if (!s.ramp[acc] && now <= Date.now() + 60e3) saveRamp();   // v4.3: lưu mốc bắt đầu (trước đây không lưu → mức không bao giờ tăng)
    r.cap = Math.min(r.cap, s.rampMax);
    if (now - r.since >= 7 * DAY) {   // 1 tuần không bị cảnh báo → +30%
      const weeks = Math.floor((now - r.since) / (7 * DAY));
      for (let i = 0; i < weeks; i++) r.cap = Math.min(s.rampMax, Math.round(r.cap * 1.3));
      if (now <= Date.now() + 60e3) { r.since = now; saveRamp(); }   // tính trước cho ngày sau thì không lưu
    }
    const d = new Date(now), key = acc + dayKey(now);
    let f = 0.88 + hrand(key) * 0.24;                 // ngày nào cũng lệch ±12%
    if (d.getDay() === 0) f *= 0.8;                   // Chủ nhật nhẹ hơn chút
    else if (hrand('nhe' + key) < 0.12) f *= 0.7;     // thỉnh thoảng 1 ngày nhẹ
    return { cap: Math.min(s.rampMax, Math.max(3, Math.round(r.cap * f))), base: r.cap, since: r.since, lastWarn: r.lastWarn };
  }
  /* v4.3.33: mục tiêu riêng từng acc. Có mục tiêu thì xếp đủ mục tiêu trong mức an toàn tuần (base, đã tăng dần theo tuần),
     bỏ phần lệch ngẫu nhiên / Chủ nhật / ngày nhẹ. Không đặt mục tiêu thì giữ mức cũ (capFor().cap). */
  targetOf(acc, s = this.settings()) { return Math.max(0, Number((s.accTargets || {})[acc]) || 0); }
  limitFor(acc, s = this.settings(), now = Date.now()) {
    const c = this.capFor(acc, s, now), t = this.targetOf(acc, s);
    return Math.min(t ? Math.min(t, c.base) : c.cap, accEase.step(this.x, acc, s, now)?.limit ?? Infinity);
  }
  /* Cho acc nghỉ và hạ mức đăng còn 40%. until: mốc chính xác em ghi theo Facebook; không có thì nghỉ hours giờ và không rút ngắn lần nghỉ đang chạy. */
  onWarn(acc, { kind = 'facebook', text = '', shot = '', hours = rnd(24, 72), until = 0 } = {}) {
    const s = this.settings(), r = { cap: s.rampStart, ...(s.ramp[acc] || {}) }, now = Date.now(), resting = this.paused(acc, s);
    const end = until || Math.max(now + hours * H, Number(s.pausedUntil[acc] || 0));
    // Đang nghỉ mà ghi thêm hoặc sửa ngày thì không hạ mức lần nữa.
    this.db.saveSettings({ postRamp: { ...s.ramp, [acc]: { cap: resting ? r.cap : Math.max(10, Math.round(r.cap * 0.4)), since: end, lastWarn: now } },
      postPausedUntil: { ...s.pausedUntil, [acc]: end } });
    this.x.prepare(`UPDATE pplan SET status = 'bo', msg = ? WHERE acc = ? AND status = 'cho'`).run('Acc đang nghỉ: ' + accHealth.WHY[kind], acc);
    accHealth.record(this.x, acc, { kind, text, shot, until: end }, now);
    return (end - now) / H;
  }
  /* Em bấm Bỏ tạm nghỉ: đếm lại từ đầu để bài cũ không làm acc bị dừng ngay lần nữa. */
  unpause(acc) {
    const until = { ...this.settings().pausedUntil }; delete until[acc];
    this.db.saveSettings({ postPausedUntil: until });
    accHealth.record(this.x, acc, { kind: 'resume', until: Date.now() });
  }
  paused(acc, s = this.settings()) { return Number(s.pausedUntil[acc] || 0) > Date.now(); }
  /* acc thực sự đăng món này: acc chính, hoặc acc khác còn chạy + có caption (acc chính đang bị chặn) */
  accFor(j, s = this.settings()) {
    if (!this.paused(j.acc, s) && String(j.captions[j.acc] || '').trim()) return j.acc;
    const alt = s.accs.map(a => a.id).filter(a => a !== j.acc && !this.paused(a, s) && String(j.captions[a] || '').trim());
    if (!alt.length) return null;
    return alt.sort((a, b) => this.doneToday(a) - this.doneToday(b))[0];
  }
  /* nhóm nào của món này tới hạn đăng (lại) */
  repostGap(j, gid, last, s) { return (s.repostMin + hrand(j.id + gid + last) * (s.repostMax - s.repostMin)) * H; }
  /* sim (khi xếp lịch trước): các (món, nhóm) đã xếp vào phiên khác chưa chạy → coi như đã đăng lúc đó */
  dueGroups(j, acc, s = this.settings(), now = Date.now(), sim = null, onlyGid = null) {
    const out = [];
    if (this.holdText(j)) return out;
    // Chỉ nhớ phần cố định trong lượt xếp. Tính lại giới hạn và các chỗ đã giữ ở từng phiên.
    const cache = this._planCtx?.settings === s ? this._planCtx.eligibility : null;
    const candidates = cache ? this.planValue(cache, j.id + '|' + acc, () => {
      const rows = [];
      for (const g of this.groupsOf(j, s)) {
        if (this.unresolved(j, g.gid)) continue;
        const last = this.lastPost(j.id, g.gid);
        rows.push({ g, last, gap: last && this.repostGap(j, g.gid, last, s), inGroup: this.lastInGroup(acc, g.gid) });
      }
      return rows;
    }) : this.groupsOf(j, s);
    for (const row of candidates) {
      const g = cache ? row.g : row;
      if (onlyGid && g.gid !== onlyGid) continue;
      if (this.gstate(acc, g.gid) || (!cache && this.unresolved(j, g.gid))) continue;
      const last = cache ? row.last : this.lastPost(j.id, g.gid);
      if (last && now - last < (cache ? row.gap : this.repostGap(j, g.gid, last, s))) continue;
      if (now - (cache ? row.inGroup : this.lastInGroup(acc, g.gid)) < s.gapHours * H) continue;
      if (s.groupDayMax && this.groupDayCount(g.gid, now, sim, acc) >= s.groupDayMax) continue;   // acc này đã đủ bài trong nhóm hôm nay
      if (this.tongClash(j, g.gid, now, sim)) continue;   // v5.10.0: bài tổng và bài lẻ cùng món không lên cùng nhóm trong ngày
      if (sim) {
        if (sim.omitted?.has(j.id + '|' + g.gid)) continue;
        if ((sim.jg.get(j.id + '|' + g.gid) || []).some(t => Math.abs(now - t) < s.repostMin * H)) continue;
        if ((sim.g.get(acc + '|' + g.gid) || []).some(t => Math.abs(now - t) < s.gapHours * H)) continue;
      }
      out.push({ ...g, last });
    }
    return out;
  }
  /* Món bị nhiều nhóm từ chối đang chờ Long sửa bài. */
  holdText(j) { return this.planValue(this._planCtx?.stock, 'refused:' + j.id, () => postRefused.holdText(this, j)); }
  /* mọi cặp (món, nhóm) tới hạn cho 1 acc – món tự xếp giờ, kể cả món của acc đang bị chặn chuyển sang */
  /* v4.3.1: tỷ lệ bài lên theo nhóm (14 ngày, lượt gửi đã quá 6 giờ để Radar kịp thấy): nhóm gửi hoài không lên → xếp sau */
  liveRates(now = Date.now()) {
    if (this._lr && now - this._lr.t < 10 * 60e3) return this._lr.m;
    const m = new Map(this.x.prepare(`SELECT gid, COUNT(*) sent, SUM(status = 'ok' AND link != '') live FROM ppost
      WHERE postedAt BETWEEN ? AND ? AND status NOT IN ('loi', 'bo', 'chua_vao', 'dung', 'thu') GROUP BY gid`).all(now - 14 * DAY, now - 6 * H).map(r => [r.gid, { sent: r.sent, live: r.live }]));
    this._lr = { t: now, m };
    return m;
  }
  livePenalty(gid, rates = this.liveRates()) {
    const r = rates.get(gid); if (!r || r.sent < 3) return 0;
    return r.live === 0 ? -15 : Math.min(0, ((r.live + 1) / (r.sent + 2) - 0.6) * 12);   // 0/3+ → −15; tỷ lệ thấp → trừ dần
  }
  /* v5.32.2: món hàng nhà của acc đang tới hạn ở nhóm gid (thay cho lượt ký gửi chưa tới suất 1/8). Ưu tiên cặp lâu chưa đăng nhất. */
  ownSubstitute(acc, gid, taken = new Set(), s = this.settings(), now = Date.now()) {
    let best = null;
    for (const j of this.jobs()) {
      if (j.kind === 'kygui' || j.timeMode !== 'auto' || this.stockIssue(j) || this.accFor(j, s) !== acc || taken.has(j.id + '|' + gid)) continue;
      const g = this.dueGroups(j, acc, s, now, null, gid)[0];
      if (g && (!best || (g.last || 0) < (best.g.last || 0))) best = { j, g };
    }
    return best;
  }
  dueTasks(acc, s = this.settings(), now = Date.now(), sim = null) {
    let tasks = [];
    const rates = this.liveRates(now);
    for (const j of this.jobs()) {
      if (j.timeMode !== 'auto' || this.stockIssue(j)) continue;
      if (this.accFor(j, s) !== acc) continue;
      for (const g of this.dueGroups(j, acc, s, now, sim)) tasks.push({ j, g, pri: (g.val || 0) + (g.last ? Math.min(10, (now - g.last) / DAY) : 12) + this.livePenalty(g.gid, rates) + Math.random() * 3 });
    }
    tasks = groupPool.alternate(this, tasks.sort((a, b) => b.pri - a.pri));
    // Chọn sau khi tính hạn mức, tránh để món ký gửi lấy mất chỗ hàng nhà cùng nhóm.
    if (tasks.some(t=>t.j.kind==='kygui')) {
      return consignMix.mix(tasks,this.consignHistory(),sim?.mix,dayKey(now),dayKey(Date.now()),sim?.budget);
    }
    const seen=new Set();
    return tasks.filter(t=>!seen.has(t.g.gid) && seen.add(t.g.gid));
  }
  /* ---------- cảnh báo lịch (giờ do Long chọn): chỉ trong cùng 1 acc ---------- */
  conflicts(s = this.settings()) {
    const jobs = this.jobs().filter(j => j.active && j.timeMode === 'manual'), out = [];
    const dur = j => Math.round(this.groupsOf(j, s).length * s.speed / 5);
    for (let i = 0; i < jobs.length; i++) for (let k = i + 1; k < jobs.length; k++) {
      const a = jobs[i], b = jobs[k]; if (a.acc !== b.acc) continue;
      for (const d of a.days) if (b.days.includes(d)) for (const ta of a.times) for (const tb of b.times) {
        const x = toMin(ta), y = toMin(tb), da = dur(a), db = dur(b);
        if (x < y + db && y < x + da) out.push({ acc: a.acc, day: d, a: a.id, b: b.id, kind: 'chong', msg: `"${a.title}" ${ta} (~${da} phút) chồng giờ với "${b.title}" ${tb}` });
      }
    }
    return out;
  }

  /* ---------- giờ khách hay hỏi (Radar): trọng số theo giờ ---------- */
  hourWeights() {
    if (this._hw && Date.now() - this._hwT < 6 * H) return this._hw;
    const base = [0, 0, 0, 0, 0, 0, 0.2, 0.6, 0.6, 0.6, 0.7, 0.8, 0.8, 0.8, 0.8, 1.4, 1.6, 1.1, 1.3, 1.0, 1.0, 1.0, 1.5, 1.4];
    let w = base.slice();
    try {
      const rel = s => { const m = String(s || '').match(/^(\d+)\s*(phút|giờ)/); return m ? (m[2] === 'phút' ? 60e3 : H) * +m[1] : null; };
      const ban = Array(24).fill(0), cm = Array(24).fill(0), since = Date.now() - 30 * DAY;
      for (const r of this.x.prepare(`SELECT postedApprox t FROM posts WHERE intent = 'BAN' AND own = 0 AND postedApprox > ?`).all(since)) ban[new Date(r.t).getHours()]++;
      for (const r of this.x.prepare(`SELECT c.cTime, c.capturedAt FROM comments c JOIN posts p ON p.id = c.postId WHERE c.kind = 'MUA' AND p.intent = 'BAN' AND c.capturedAt > ?`).all(since)) { const x = rel(r.cTime); if (x != null) cm[new Date(r.capturedAt - x).getHours()]++; }
      for (const r of this.x.prepare(`SELECT p.hour h, SUM(p.buyers) b, COUNT(*) n FROM ppost p WHERE p.postedAt > ? GROUP BY p.hour`).all(since)) if (r.h != null) cm[r.h] += (r.b || 0) * 3;
      const tot = cm.reduce((a, b) => a + b, 0);
      if (tot >= 150) {
        const rate = cm.map((c, h) => (c + 1) / (ban[h] + 20)); const mean = rate.reduce((a, b) => a + b, 0) / 24;
        w = base.map((b, h) => b ? Math.max(0.3, Math.min(2.2, 0.5 * b + 0.5 * rate[h] / mean)) : 0);
      }
      // v4.3.22: giờ đông người – số bài Radar đọc được theo giờ (mọi bài + riêng bài hỏi mua, 30 ngày). Đông thì xếp nhiều lượt hơn.
      const act = Array(24).fill(0), buy = Array(24).fill(0);
      for (const r of this.x.prepare(`SELECT postedApprox t, intent FROM posts WHERE own = 0 AND postedApprox > ?`).all(since)) { const h = new Date(r.t).getHours(); act[h]++; if (r.intent === 'MUA') buy[h]++; }
      const sa = act.reduce((a, b) => a + b, 0), sb = buy.reduce((a, b) => a + b, 0);
      if (sa >= 500) {
        const ma = sa / 24, mb = Math.max(1, sb / 24);
        w = w.map((x, h) => base[h] ? Math.max(0.1, Math.min(3, 0.15 * x + 0.45 * act[h] / ma + 0.4 * (sb >= 100 ? buy[h] / mb : act[h] / ma))) : 0);
      }
    } catch { }
    this._hw = w; this._hwT = Date.now(); return w;
  }
}

/* ===================================================================== */
class AccountRunner {
  constructor(eng, acc) { this.eng = eng; this.acc = acc; this.ctx = null; this.page = null; this.busy = false; this.stopFlag = false; this.cur = null; this.phase = 'Rảnh'; this.queue = []; this.lastUse = 0; this.nextMaint = Date.now() + rnd(1, 3) * 60e3; this.nextFirstCheck = 0; this.nextReview = 0; this.reviewId = 0; }
  get st() { return this.eng.store; }
  log(level, msg) { this.eng.db.log(level, `[Đăng · ${this.acc.name}] ${msg}`); }
  async launch(show = false) {
    // v5.32.2: Chrome còn mở nhưng tab đăng đã bị đóng / trình duyệt đã chết → lấy lại tab hoặc mở lại Chrome, không để page = null
    if (this.ctx && (!this.page || this.page.isClosed())) {
      try { this.page = this.ctx.pages().find(pg => !pg.isClosed()) || await this.ctx.newPage(); }
      catch { try { await this.ctx.close(); } catch { } this.ctx = null; this.page = null; }
    }
    if (this.ctx) { if (show) await this.placeWindow('hien'); return; }
    const { chromium } = require('playwright-core'); const s = this.st.settings(), mode = show ? 'hien' : s.winMode;
    const dir = process.env.LCR_POST_PROFILE ? process.env.LCR_POST_PROFILE + '-' + this.acc.id : path.join(DATA_DIR, 'profile-post-' + this.acc.id);
    const opts = { headless: !!process.env.LCR_HEADLESS, viewport: null, ignoreDefaultArgs: ['--enable-automation'],
      args: ['--lang=vi-VN', `--window-size=${rint(1150, 1280)},${rint(880, 980)}`, '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
        ...(mode === 'an' ? ['--window-position=-32000,-32000'] : mode === 'nho' ? ['--start-minimized'] : [])] };
    const channels = process.env.LCR_TEST ? [undefined] : [s.channel, 'chrome', 'msedge'].filter((v, i, a) => a.indexOf(v) === i);
    let last; for (const ch of channels) { try { this.ctx = await chromium.launchPersistentContext(dir, { ...opts, channel: ch, ...(process.env.LCR_TEST && process.env.LCR_CHROME ? {executablePath:process.env.LCR_CHROME} : {}) }); break; } catch (e) { last = e; } }
    if (!this.ctx) throw new Error('Không mở được Chrome: ' + (last && last.message));
    this.ctx.on('close', () => { this.ctx = null; this.page = null; });
    this.page = this.ctx.pages()[0] || await this.ctx.newPage();
    this.winShown = mode === 'hien'; await this.placeWindow(mode);
    if (this.eng.onLaunch) await this.eng.onLaunch(this);
  }
  /* v3.6.1: đặt cửa sổ Chrome đăng bài. 'an' = kéo ra ngoài màn hình (vẫn chạy bình thường, không vướng); Windows kẹp lại vào màn hình thì thu nhỏ.
     'nho' = thu nhỏ xuống thanh taskbar. 'hien' = đưa ra giữa màn hình (đăng nhập / muốn xem máy làm gì). Cờ chống ngủ khi bị che đã có sẵn ở launch. */
  async placeWindow(mode) {
    if (!this.ctx || !this.page || process.env.LCR_HEADLESS) return;
    let cdp; try {
      cdp = await this.ctx.newCDPSession(this.page);
      const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
      const set = b => cdp.send('Browser.setWindowBounds', { windowId, bounds: b });
      if (mode === 'nho') { if (bounds.windowState !== 'minimized') await set({ windowState: 'minimized' }); }
      else {
        if (bounds.windowState !== 'normal') await set({ windowState: 'normal' });
        if (mode === 'hien') { await set({ left: 80, top: 40 }); await this.page.bringToFront().catch(() => { }); }
        else { await set({ left: -32000, top: -32000 }); const b2 = (await cdp.send('Browser.getWindowBounds', { windowId })).bounds; if (b2.left > -2000 && b2.top > -2000) await set({ windowState: 'minimized' }); }
      }
      this.winShown = mode === 'hien';
    } catch { } finally { if (cdp) cdp.detach().catch(() => { }); }
  }
  async close() { try { await this.ctx?.close(); } catch { } this.ctx = null; this.page = null; }
  async openForLogin() { await this.launch(true); this.nextMaint = this.nextReview = this.lastUse = Date.now() + 30 * 60e3;   /* đang đăng nhập thì đừng tự chuyển trang */
    await this.page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' }).catch(() => { }); this.phase = 'Đã mở Chrome – em đăng nhập Facebook cho acc này (chỉ cần 1 lần)'; }
  paused() { return this.st.paused(this.acc.id); }
  enqueue(item) {
    if (!this.queue.some(q => q.kind === item.kind && q.id === item.id)) {
      this.eng.recovery?.queued(this.acc.id,item);
      this.queue.push(item);
    }
    this.pump();
  }
  /* phiên theo lịch chạy sát phiên trước vẫn phải nghỉ như giữa hai nhóm (đăng dồn dễ bị Facebook cảnh báo).
     Phiên khôi phục đã có mốc nghỉ riêng. */
  restBefore(q) {
    if (!q || q.resume || !(q.kind === 'plan' || (q.kind === 'run' && this.st.x.prepare('SELECT kind FROM prun WHERE id = ?').get(q.id)?.kind === 'lich'))) return 0;
    const last = this.st.x.prepare("SELECT MAX(t) t FROM pact WHERE acc = ? AND kind = 'post'").get(this.acc.id).t || 0;
    return last ? last + this.eng.recoveryGap(this.acc.id) - Date.now() : 0;
  }
  async pump() {
    if (this.busy || this.eng.updating || this.hold) return;
    if (this.eng.recovery?.gate(this,this.queue[0])) return;
    const rest = this.restBefore(this.queue[0]);
    if (rest > 0) {
      this.phase = `Nghỉ ${Math.ceil(rest / 60e3)} phút trước phiên kế tiếp`;
      clearTimeout(this.restTimer);
      this.restTimer = setTimeout(() => this.pump(), Math.min(rest, 30e3)); this.restTimer.unref?.();
      return;
    }
    const it = this.queue.shift(); if (!it) return;
    this.suspended = false;
    this.savedPoint = null;
    this.busy = true;
    this.work = it;
    try { if (it.kind === 'run') await this.execRun(it.id, it.resume); else if (it.kind === 'plan') await this.execPlan(it.id, it.resume); else if (it.kind === 'probe') await postProbe.run(this); else if (it.kind === 'expire') await postExpire.run(this); else if (it.kind === 'maint') await this.maintenance(it.firstOnly); else if (it.kind === 'review') await this.reviewPublication(it.id); else if (it.kind === 'reviewGroup') await this.reviewGroup(it.id, { manual: true }); }
    catch (e) { if (e.blocked) this.onBlocked(e.message, e); else this.log('warn', 'Lỗi: ' + e.message); }
    finally {
      // DB đang khoá thì chỉ báo: lỗi thoát ra ở đây làm tài khoản bận mãi, không đăng tiếp cho tới khi mở lại app.
      try { if (!this.suspended) this.eng.recovery?.forget(this.acc.id,it); }
      catch (e) { this.log('warn', 'Chưa xoá được điểm tiếp tục của phiên vừa xong: ' + e.message); }
      this.busy = false; this.work = null; this.stopFlag = false; this.cur = null;
      try { if (this.hold && !this.eng.recovery.pending(this)) this.eng.recovery.setHold(this,null); }
      catch { }   // recovery.poll gỡ lại mỗi giây
      this.phase = this.hold ? 'Đã tạm dừng' : 'Rảnh';
      this.lastUse = Date.now(); setTimeout(() => this.pump(), 1000);
    }
  }
  onBlocked(msg, { around = '', shot = '', url = '', login = false } = {}) {
    const h = this.st.onWarn(this.acc.id, { kind: login ? 'login' : 'facebook', text: around || msg, shot });
    this.eng.markReplan();   // xếp lại để các ngày sau khi hết nghỉ và acc khác không bị trống lịch
    this.log('alert', `Facebook cảnh báo "${msg}" → acc nghỉ ${Math.round(h)} giờ, quay lại ~40% số nhóm; bài tự xếp giờ chuyển sang acc khác${around ? `. Câu trên trang: "${around}"` : ''}${url ? `. Trang: ${url}` : ''}${shot ? `. Ảnh chụp: ${shot}` : ''}`);
    toast(login ? 'LC Radar – acc cần đăng nhập lại hoặc xác minh' : 'LC Radar – acc bị Facebook cảnh báo', `${this.acc.name}: "${msg}". Acc nghỉ ${Math.round(h)} giờ.`);
  }

  postingIssue(job, { dry = false, scheduled = false, probe = false } = {}) {
    if (this.stopFlag) return 'Em đã dừng lượt';
    const s = this.st.settings();
    if (scheduled && !s.on) return 'Đã tắt tự chạy';
    if (!probe && this.st.paused(this.acc.id, s)) return 'Tài khoản đang tạm nghỉ';
    if (dry) return job ? '' : 'Cấu hình đăng đã bị xóa';
    const issue = this.st.stockIssue(job, !scheduled);
    if (issue === SOLD_IN_STOCK || issue === SOLD_ON_DRIVE) this.st.setSold(job.id, true);
    return issue || (scheduled ? this.st.holdText(job) : '');
  }

  async prepareImages(j,acc,s,recordCover) {
    const originals=this.st.imagePaths(j), names=originals.map(file=>path.basename(file));
    if(recordCover)void require('./insight-cover').describe(originals).then(recordCover);
    // imagePaths bỏ qua tệp không còn trên máy. Bài bắt buộc không được âm thầm gửi thiếu ảnh.
    if (j.wm?.mode==='custom' && j.wm.required && j.images.some((name,i)=>
        !names.includes(name) && watermark.resolve(s.watermark,j,name,i))) {
      throw Object.assign(Error('Thiếu ảnh gốc để chèn logo bắt buộc, đã dừng lượt'),{required:true});
    }
    const frames=new Set(j.kind==='tong' ? [...j.collage?.files||[], ...j.collage?.details||[]] : []);
    const marked=names.map((name,i)=>!!watermark.resolve(s.watermark,j,name,i));
    const mark=marked.some(Boolean);
    // v5.38.0: ảnh quá 2048 px / quá nặng (vd ảnh ký gửi chụp điện thoại 5712 px) cũng phải xuất lại, không gửi thẳng cho Facebook tự nén
    if (!originals.length || (!frames.size && !mark && !(s.imgVary && this.ctx) && !await watermark.needsFb(originals))) return {imgs:originals,tmp:''};
    const warn=msg=>this.log('warn',msg);
    const required=mark && j.wm?.mode==='custom' && j.wm.required;
    let imgs=originals, tmp='';
    try {
      const root=path.join(DATA_DIR,'post-tmp');
      await fs.promises.mkdir(root,{recursive:true});
      tmp=await fs.promises.mkdtemp(path.join(root,String(acc).replace(/[^\w-]/g,'_')+'-'));
      if (frames.size && j.collage.revision !== collageRenderer.REVISION) {
        const hd=await this.st.upgradeCollage(j,tmp).catch(()=>null);
        if (hd) imgs=originals.map((file,i)=>hd.get(names[i])||file);
        else warn('Không đối chiếu được ảnh Drive để ghép nét hơn, dùng khung đã lưu của bài #'+j.id);
      }
      // Không cắt viền, số món hoặc thêm nhiễu lên khung đã ghép.
      const vary=names.map(name=>!frames.has(name));
      if (s.imgVary && this.ctx && vary.some(Boolean)) {
        try { imgs=await varyImages(this.ctx,imgs,tmp,{vary,marked}); }
        catch { warn('Không đổi nhẹ được ảnh, dùng ảnh gốc để xử lý tiếp.'); }
      }
      // Tên tệp sau khi cắt khác tên media. Tra ghi đè bằng tên gốc theo đúng thứ tự tải lên.
      if (mark || frames.size) imgs=await watermark.apply(imgs,j,s.watermark,tmp,{names,warn,frames});
      imgs=await watermark.fbReady(imgs,tmp);
      return {imgs,tmp};
    } catch (e) {
      if (tmp) await fs.promises.rm(tmp,{recursive:true,force:true}).catch(()=>{});
      if (required) throw Object.assign(Error(e.required?e.message:'Không chuẩn bị được logo bắt buộc, đã dừng lượt'),{required:true});
      warn('Không chuẩn bị được bản sao ảnh, dùng ảnh gốc');
      return {imgs:originals,tmp:''};
    }
  }

  /* đăng 1 nhóm (dùng chung cho lượt theo giờ Long chọn + phiên tự xếp) */
  async postOne(j, g, { runId = 0, dry = false, scheduled = false, probe = false } = {}) {
    const st = this.st, s = st.settings(), acc = this.acc.id;
    const base = { runId, jobId: j.id, acc, gid: g.gid, url: g.url, name: g.name };
    if (!dry) await this.eng.freshItems?.(st.jobItems(st.job(j.id) || j));
    const issue = this.postingIssue(st.job(j.id), { dry, scheduled, probe });
    if (issue) { st.log({ ...base, status: 'dung', msg: issue }); return { status: 'dung', msg: issue }; }
    const filled = st.captionFor(j, acc), caption = filled.text, priceUsed = st.rawPrice(j);   // v5.1.0: {giá} điền lúc đăng theo Kho Notion
    if (!caption.trim()) { st.log({ ...base, status: 'loi', msg: `Món chưa có caption cho acc ${this.acc.name}` }); return { status: 'loi' }; }
    if (filled.missing) { const msg = 'Caption có {giá} nhưng món chưa có giá bán trong Kho Notion'; st.log({ ...base, status: 'loi', msg }); return { status: 'loi', msg }; }
    const bad = capIssues(caption, s.banned);
    if (bad.length) { st.log({ ...base, status: 'loi', msg: `Caption acc ${this.acc.name} ${bad.join('; ')} – sửa rồi đăng` }); return { status: 'loi', msg: bad.join('; ') }; }
    const text = spin(caption);
    const ctxBefore=JSON.stringify(st.priceContext(j));
    let imgs, tmp;
    // Không đợi đọc ảnh thống kê. Thiếu dữ liệu khi bắt đầu gửi thì để trống.
    let coverInfo='';
    try { ({imgs,tmp} = await this.prepareImages(j,acc,s,dry?null:info=>{coverInfo=info;})); }
    catch (e) {
      if (!e.required) throw e;
      st.log({...base,status:'dung',msg:e.message});
      this.log('warn',e.message);
      return {status:'dung',msg:e.message};
    }
    let res, publicationId = 0;
    const beforeSubmit = () => {
      const current = st.job(j.id);
      const stop = this.postingIssue(current, { scheduled, probe });
      if (stop) return { status: 'dung', msg: stop };
      if (this.eng.recovery?.gate(this,this.work)) return {status:'giu'};
      st.priceWarning(current,text);
      if ((filled.used||current.kind==='tong')&&JSON.stringify(st.priceContext(current))!==ctxBefore)
        return {status:'dung',msg:'Giá món vừa đổi, lượt sau dùng giá mới'};
      if (current.updatedAt !== j.updatedAt) return { status: 'dung', msg: 'Cấu hình món vừa đổi, em kiểm tra lại trước khi đăng' };
      if (imgs.length && JSON.stringify(st.settings().watermark)!==JSON.stringify(s.watermark))
        return {status:'dung',msg:'Cài đặt logo vừa đổi, hãy kiểm tra ảnh trước khi đăng'};
      if (filled.used && st.rawPrice(current) !== priceUsed) return { status: 'dung', msg: 'Giá món vừa đổi trên Notion, lượt sau đăng giá mới' };
      const limit = st.sendLimitReason(acc);
      if (limit) return { status: 'dung', msg: limit };
      if (st.gstate(acc, g.gid)) return { status: 'bo', msg: 'Nhóm đang tạm nghỉ' };
      if (s.groupDayMax && st.groupDayCount(g.gid, Date.now(), null, acc) >= s.groupDayMax) return { status: 'bo', msg: `Tài khoản đã đăng đủ ${s.groupDayMax} bài vào nhóm này hôm nay` };
      if (st.tongClash(j, g.gid, Date.now())) return { status: 'bo', msg: 'Cùng món đã lên nhóm này hôm nay (bài tổng / bài lẻ)' };
      if (current.kind==='kygui' && !consignMix.room(st.consignHistory()))
        return { status:'bo', msg:'Đã đủ tỷ lệ ký gửi 1/8 trên tất cả tài khoản' };
      publicationId = this.eng.recovery
        ? durable(st.x,()=>st.beginPublication(current,g,acc,text,id=>this.eng.recovery.sending(this,id),coverInfo))
        : st.beginPublication(current,g,acc,text,undefined,coverInfo);
      if (publicationId) return null;
      const changedLimit = st.sendLimitReason(acc);
      return changedLimit ? { status: 'dung', msg: changedLimit } : { status: 'bo', msg: 'Còn lượt gửi của món này trong nhóm cần đối soát' };
    };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (this.hold && !this.stopFlag) return {status:'giu'};
        const stop = this.postingIssue(st.job(j.id), { dry, scheduled, probe });
        if (stop) { res = { status: 'dung', msg: stop }; break; }
        try {
          await this.launch();   // v5.32.2: Chrome bị đóng giữa phiên thì mở lại trước nhóm kế tiếp
          res = await postToGroup(this.page, g.url, text, imgs, { dry, gid: g.gid, presence: s.presence, beforeSubmit });
          break;
        } catch (e) {
          if (e.blocked) {
            if (publicationId) st.finishPublication(publicationId, 'khong_ro', '', s, e.message);
            e.publicationUncertain = Boolean(publicationId);
            st.log({ ...base, status: publicationId ? 'khong_ro' : 'chan', msg: e.message, text, publicationId });
            // Nhóm vừa có cảnh báo thì không acc nào vào lại ngay, kẻo hết nghỉ lại dính đúng nhóm đó.
            if (!e.login) for (const a of s.accs) st.setGstate(a.id, g.gid, 'canh_bao', 7 * 24, `Facebook cảnh báo ở nhóm này: ${e.message}`);
            throw e;
          }
          if (publicationId) { res = { status: 'khong_ro', msg: 'Mất xác nhận sau khi gửi, mở nhóm để đối soát' }; break; }
          res = { status: 'loi', msg: String(e.message || e).split('\n')[0].slice(0, 200) };
          if (attempt === 0 && !this.stopFlag) {
            this.phase = `Lỗi tải nhóm ${g.name || g.gid} – đang chờ thử lại`;
            await closeComposer(this.page);
            const until = Date.now() + rnd(30, 90) * 1000;
            while (!this.hold && !this.postingIssue(st.job(j.id), { dry, scheduled, probe }) && Date.now() < until) {
              await sleep(Math.min(1000, until - Date.now()));
            }
          }
        }
      }
    } finally {
      if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
    }
    if (publicationId) {
      const link = publicationLink(res.link, g.gid);
      if (res.status === 'ok' && (!link || st.x.prepare('SELECT 1 FROM ppost WHERE link = ? AND id != ?').get(link, publicationId))) {
        res = { ...res, status: 'khong_ro', link: '', msg: 'Không có link: mã bài tìm được trùng với một lượt gửi trước, cần đối soát' };
      }
      let fid = res.status === 'ok' ? link.split('/').at(-1) : /^\d+$/.test(res.facebookId || '') ? res.facebookId : '';
      if (fid && res.status !== 'ok' && st.linkUsed({ id: publicationId, gid: g.gid }, fid)) fid = '';
      if (res.status === 'khong_ro' && this.page) {   // v4.2: không có link → lưu ảnh màn hình + dữ liệu chẩn đoán để biết vì sao
        try {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          const f = `${acc}-${g.gid}-${Date.now()}`;
          await this.page.screenshot({ path: path.join(SHOT_DIR, f + '.png') }).catch(() => { });
          fs.writeFileSync(path.join(SHOT_DIR, f + '.json'), JSON.stringify({ at: new Date().toISOString(), acc, gid: g.gid, status: res.status, msg: res.msg, facebookId: fid, url: this.page.url(), ...(res.diag || {}) }, null, 1));
          res.msg += ` · ảnh: ${f}.png`;
        } catch { }
      }
      st.finishPublication(publicationId, res.status === 'bo' ? 'khong_len' : res.status, res.status === 'ok' ? link : '', s, res.msg, fid);
      if (['khong_ro', 'cho_duyet'].includes(res.status) || (res.status === 'ok' && !link)) st.askRadarCheck(g.gid, g.name || '');   // v4.3.1: nhờ Radar ghé nhóm kiểm
    }
    if (res.status==='giu') return res;
    delete res.diag;
    if (res.status === 'loi' && this.page) {   // chụp màn hình để biết vì sao
      try { fs.mkdirSync(SHOT_DIR, { recursive: true }); const f = `${acc}-${g.gid}-${Date.now()}.png`; await this.page.screenshot({ path: path.join(SHOT_DIR, f) }); res.msg += ` · ảnh: ${f}`; } catch { }
      await closeComposer(this.page);
    }
    if (!dry) { const warn = st.escalateGroup(acc, g, res); if (warn) this.log('alert', warn); }
    if (res.group) st.setGstate(acc, g.gid, res.group.state, res.group.hours, res.msg);
    st.log({ ...base, ...res, text, publicationId });
    if (!dry && res.status !== 'ok') { const refused = accHealth.refusedText(st.x, acc); if (refused) this.eng.stopAcc(acc, 'refused', refused); }
    return res;
  }
  async gapBetween(i, total, label, halted = () => this.stopFlag, snapshot) {
    const s = this.st.settings(), acc = this.acc.id;
    const g = gapPlan(s, this.st.doneToday(acc), this.st.limitFor(acc, s));
    let wait = g.mean * Math.exp((Math.random() - 0.5) * 0.9);        // phân phối lệch, không bao giờ 2 khoảng giống nhau
    if (!this._brk) this._brk = rint(6, 12);
    if (--this._brk <= 0) { wait += rnd(10, 25) * 60e3 * Math.min(1, s.speed / 25); this._brk = rint(6, 12); }
    if (g.minGap) wait = Math.max(wait, g.minGap);                     // ngày đăng nhiều: luôn cách ≥ 3–8 phút
    const until = Date.now() + Math.ceil(wait), why = g.mult > 1.05 ? ` · giãn ×${g.mult.toFixed(1)} vì hôm nay đã đăng nhiều` : '';
    if (snapshot) this.eng.recovery?.point(this,snapshot(i+1,until));
    // lướt tự nhiên giữa 2 nhóm (mức Vừa / Nhiều): dành 1 phần thời gian chờ để lướt bảng tin như người thật
    if (s.presence >= 2 && wait > 100e3 && this.page && !halted() && !this.eng.updating && !this.hold) {
      const ms = Math.min(wait * (s.presence === 3 ? 0.5 : 0.3), s.presence === 3 ? 180e3 : 75e3);
      this.phase = `Lướt bảng tin trước nhóm ${i + 2}/${total} (${label})`;
      await browseFeed(this.page, ms, () => this.hold || this.eng.updating || halted()).catch(e => { if (e.blocked) throw e; });
    }
    return this.waitGap(until, i + 1, total, label, halted, snapshot, why);
  }
  async waitGap(until, next, total, label, halted, snapshot, why = '') {
    this.restUntil = until;
    try {
      while (Date.now() < until && !halted()) {
        if (this.hold) return;
        if (this.eng.updating && snapshot) {
          await handoff.park(this, () => snapshot(next, until));
          continue;
        }
        this.phase = `Nghỉ ${Math.ceil((until - Date.now()) / 60e3)} phút trước nhóm ${next + 1}/${total} (${label})${why}`;
        await sleep(Math.min(2000, Math.max(50, until - Date.now())));
      }
    } finally { this.restUntil = 0; }
  }

  /* lượt theo giờ Long chọn / Đăng ngay / Chạy thử */
  async execRun(runId, resume) {
    const st = this.st, x = st.x, s = st.settings();
    const run = x.prepare('SELECT * FROM prun WHERE id = ?').get(runId);
    if (!run || run.acc !== this.acc.id || run.hiddenAt || run.status !== (resume ? 'dang' : 'cho')) return;
    const j = st.job(run.jobId); const upd = o => { const k = Object.keys(o); x.prepare(`UPDATE prun SET ${k.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...k.map(c => o[c]), runId); };
    const dry = run.kind === 'thu';
    const scheduled = run.kind === 'lich';
    const options = { runId, dry, scheduled };
    const initialIssue = this.postingIssue(j, options);
    if (initialIssue) return upd({ status: 'bo', msg: initialIssue, endedAt: Date.now() });
    const start = resume?.next || 0;
    let groups;
    if (resume) {
      if (resume.tasks.some(t => t.jobId !== j.id || t.updatedAt !== j.updatedAt))
        return upd({status:'dung', msg:'Cấu hình món đã đổi trong lúc cập nhật, cần kiểm tra lại', endedAt:Date.now()});
      groups = resume.tasks;
      this._brk = resume.brk;
    } else {
      groups = dry ? st.groupsOf(j, s).filter(g => !st.gstate(this.acc.id, g.gid)).slice(0, 1) : st.dueGroups(j, this.acc.id, s);
      if (!dry && s.shuffle) groups = shuffle(groups);
      const warn = st.preflight(j, this.acc.id, groups, s); if (warn.length) { upd({ warn: JSON.stringify(warn) }); this.log('warn', `Kiểm tra trước "${j.title}": ` + warn.join(' · ')); }
      if (!dry) groups = groups.slice(0, st.sendBudget(this.acc.id, s));
    }
    this.cur = { runId, jobId: j.id, title: j.title, i: start, n: groups.length, dry };
    let { ok, pending:pend, uncertain, fail } = run;
    let streak = resume?.streak || 0;
    const snapshot = (next, until = 0) => ({ runId, next, until, streak, brk:this._brk,
      tasks: groups.map(g => ({ jobId:j.id, updatedAt:j.updatedAt, gid:g.gid })) });
    const stopped = () => !!this.postingIssue(st.job(j.id), options);
    durable(x,()=>handoff.atomic(x,()=>{
      if (!resume) upd({ status: 'dang', total: groups.length, startedAt: Date.now(), msg: groups.length ? '' : 'Không có nhóm nào tới hạn (cùng món cùng nhóm cách 48–72 giờ) hoặc đã đủ số nhóm hôm nay' });
      if (groups.length) this.eng.recovery?.point(this,snapshot(start,resume?.until||0));
    }));
    if (resume?.until) await this.waitGap(resume.until, start, groups.length, j.title, stopped, snapshot);
    let halted = '';
    let launched = false;
    for (let i = start; i < groups.length; i++) {
      if (this.hold && this.eng.recovery.suspend(this,snapshot(i,this.savedPoint?.until||0))) return;
      if (this.eng.updating) await handoff.park(this, () => snapshot(i));
      if (!launched && !stopped()) {
        try { await this.launch(); launched = true; } catch (e) { return upd({ status: 'loi', msg: e.message, endedAt: Date.now() }); }
      }
      if (this.eng.updating) await handoff.park(this, () => snapshot(i));
      if (this.eng.recovery?.gate(this,this.work) && this.eng.recovery.suspend(this,snapshot(i))) return;
      const current = st.job(j.id);
      halted = this.postingIssue(current, options);
      if (halted) break;
      if (current.updatedAt !== j.updatedAt) { halted = 'Cấu hình món vừa đổi, em kiểm tra lại trước khi đăng'; break; }
      if (this.savedPoint?.next !== i) this.eng.recovery?.point(this,snapshot(i));
      const g = resume ? (dry ? st.groupsOf(current).find(g => g.gid === groups[i].gid)
        : st.dueGroups(current, this.acc.id, st.settings(), Date.now(), null, groups[i].gid)[0]) : groups[i];
      if (!g || (resume && st.x.prepare('SELECT 1 FROM plog WHERE runId=? AND jobId=? AND gid=?').get(runId, j.id, g.gid))) {
        st.log({runId,jobId:j.id,acc:this.acc.id,gid:groups[i].gid,status:'bo',msg:'Nhóm không còn đủ điều kiện hoặc lượt đã có nhật ký'});
        upd({fail:++fail});
        continue;
      }
      this.cur.i = i + 1; this.cur.group = g.name || g.gid;
      this.phase = `${dry ? 'Chạy thử' : 'Đăng'} "${j.title}" – nhóm ${i + 1}/${groups.length}: ${g.name || g.gid}`;
      let res;
      try { res = await this.postOne(current, g, options); }
      catch (e) {
        upd({ status: e.blocked ? 'chan' : 'loi', uncertain: uncertain + Number(!!e.publicationUncertain), msg: e.message, endedAt: Date.now() });
        throw e;
      }
      if (res.status==='giu' && this.eng.recovery.suspend(this,snapshot(i))) return;
      if (res.status === 'dung' || res.status==='giu') { halted = res.msg || 'Em đã dừng lượt'; break; }
      if (res.status === 'ok' || res.status === 'thu') ok++;
      else if (res.status === 'cho_duyet') pend++;
      else if (res.status === 'khong_ro') uncertain++;
      else fail++;
      streak = res.status === 'loi' ? streak + 1 : 0;
      upd({ ok, pending: pend, uncertain, fail });
      if (streak >= 3) { halted = 'Hỏng 3 nhóm liên tiếp, xem ảnh chụp lỗi'; break; }
      if (i < groups.length - 1 && !dry) {
        try { await this.gapBetween(i, groups.length, `"${j.title}"`, stopped, snapshot); }
        catch (e) { upd({ status: e.blocked ? 'chan' : 'loi', msg: e.message, endedAt: Date.now() }); throw e; }
      }
    }
    if (halted) upd({ status: 'dung', msg: halted, endedAt: Date.now() });
    else upd({ status: 'xong', endedAt: Date.now() });
    this.log('info', `${dry ? 'Chạy thử' : 'Đăng'} "${j.title}": ${ok} ${dry ? 'thử xong' : 'đã xác nhận'} · ${pend} chờ duyệt · ${uncertain} cần đối soát · ${fail} lỗi/bỏ qua`);
  }

  /* phiên tự xếp: tới giờ thì lấy các (món, nhóm) tới hạn, ưu tiên nhóm ra khách, đăng tối đa `size` nhóm */
  async execPlan(planId, resume) {
    const st = this.st, x = st.x, s = st.settings(), acc = this.acc.id;
    const pl = x.prepare('SELECT * FROM pplan WHERE id = ?').get(planId);
    if (!pl || pl.acc !== acc || pl.status !== (resume ? 'dang' : 'cho') || pl.userDel || pl.hiddenAt) return;
    const prior = resume && x.prepare("SELECT * FROM prun WHERE id=? AND acc=? AND status='dang'").get(pl.runId, acc);
    if (resume && (!prior || prior.id !== resume.runId)) return;
    const upd = o => { const k = Object.keys(o); x.prepare(`UPDATE pplan SET ${k.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...k.map(c => o[c]), planId); };
    if (!s.on || this.stopFlag || this.paused()) {
      const msg = !s.on ? 'Đã tắt tự chạy' : this.stopFlag ? 'Em đã dừng lượt' : 'Tài khoản đang tạm nghỉ';
      if (prior) x.prepare("UPDATE prun SET status='dung', msg=?, endedAt=? WHERE id=?").run(msg,Date.now(),prior.id);
      return upd({ status: 'bo', msg });
    }
    const start0 = new Date();   // phiên chờ lâu trong hàng đợi có thể đã qua khung giờ hoặc sang ngày khác
    if (!resume && (pl.day !== dayKey(start0) || start0.getHours() * 60 + start0.getMinutes() > s.win[1])) return upd({ status: 'bo', msg: 'Quá giờ' });
    const left = st.sendBudget(acc, s);
    let planned = []; try { planned = JSON.parse(pl.tasks || '[]'); } catch { }
    let tasks, skipped = resume?.skipped || 0;
    if (resume) {
      this._brk = resume.brk;
      tasks = resume.tasks.map(t => ({ j:{ id:t.jobId, updatedAt:t.updatedAt, kind:t.kind }, g:{gid:t.gid} }));
    } else if (planned.length) {   // v3.4: đăng đúng món → nhóm đã chốt trên lịch, kiểm lại lần cuối
      tasks = [];
      for (const t of planned) {
        const j = st.job(t.jobId);
        if (st.stockIssue(j) || st.accFor(j, s) !== acc) { skipped++; continue; }
        const g = st.dueGroups(j, acc, s).find(z => z.gid === t.gid);
        if (!g) { skipped++; continue; }
        tasks.push({ j, g });
      }
      tasks = tasks.slice(0, Math.max(0, left));
    } else tasks = st.dueTasks(acc, s).slice(0, Math.max(0, Math.min(pl.size, left)));
    if (!tasks.length) return upd({ status: 'xong', msg: left <= 0 ? st.sendLimitReason(acc) : skipped ? `${skipped} nhóm không còn hợp lệ (món tắt / đổi list / vừa đăng)` : 'Không có nhóm nào tới hạn' });
    if (!resume && s.shuffle) {
      const own=shuffle(tasks.filter(t=>t.j.kind!=='kygui'));
      tasks=tasks.map(t=>t.j.kind==='kygui'?t:own.pop());
    }
    let runId;
    const start = resume?.next || 0;
    let done = prior ? pl.done : 0, ok = prior?.ok || 0, pend = prior?.pending || 0;
    let uncertain = prior?.uncertain || 0, fail = prior?.fail || 0, streak = resume?.streak || 0;
    const snapshot = (next, until = 0) => ({ runId, next, until, streak, skipped, brk:this._brk,
      tasks: tasks.map(({j,g}) => ({ jobId:j.id, kind:j.kind, updatedAt:j.updatedAt, gid:g.gid })) });
    const stopped = () => this.stopFlag || !st.settings().on || this.paused();
    durable(x,()=>handoff.atomic(x,()=>{
      if (!resume) upd({ status: 'dang', msg: skipped ? `Bỏ ${skipped} nhóm không còn hợp lệ` : '' });
      runId = prior?.id || Number(x.prepare(`INSERT INTO prun (jobId, acc, slot, kind, status, total, createdAt, startedAt) VALUES (0, ?, ?, 'tu', 'dang', ?, ?, ?)`).run(acc, 'phiên ' + hm(new Date(pl.at).getHours() * 60 + new Date(pl.at).getMinutes()), tasks.length, Date.now(), Date.now()).lastInsertRowid);
      upd({ runId });
      this.eng.recovery?.point(this,snapshot(start,resume?.until||0));
    }));
    this.cur = { runId, planId, title: 'Phiên tự xếp', i: start, n: tasks.length };
    const ur = o => { const k = Object.keys(o); x.prepare(`UPDATE prun SET ${k.map(c => c + ' = ?').join(', ')} WHERE id = ?`).run(...k.map(c => o[c]), runId); };
    if (!resume) { const w = []; for (const jid of [...new Set(tasks.map(t => t.j.id))]) { const jj = tasks.find(t => t.j.id === jid).j; w.push(...st.preflight(jj, acc, tasks.filter(t => t.j.id === jid).map(t => t.g), s).map(m => `"${jj.title}": ${m}`)); }
      if (w.length) { ur({ warn: JSON.stringify(w) }); this.log('warn', 'Kiểm tra trước phiên tự xếp: ' + w.join(' · ')); } }
    if (resume?.until) await this.waitGap(resume.until, start, tasks.length, 'phiên tự xếp', stopped, snapshot);
    let halted = '', launched = false;
    for (let i = start; i < tasks.length; i++) {
      if (this.hold && this.eng.recovery.suspend(this,snapshot(i,this.savedPoint?.until||0))) return;
      if (this.eng.updating) await handoff.park(this, () => snapshot(i));
      if (!launched && !stopped()) {
        try { await this.launch(); launched = true; }
        catch (e) {
          ur({ status:'loi', msg:e.message, endedAt:Date.now() });
          return upd({ status:'loi', msg:e.message });
        }
      }
      if (this.eng.updating) await handoff.park(this, () => snapshot(i));
      if (this.eng.recovery?.gate(this,this.work) && this.eng.recovery.suspend(this,snapshot(i))) return;
      if (this.paused()) { halted = 'Tài khoản đang tạm nghỉ'; break; }
      if (this.stopFlag || !st.settings().on) { halted = this.stopFlag ? 'Em đã dừng lượt' : 'Đã tắt tự chạy'; break; }
      // Tài khoản khác có thể đang gửi chậm hơn lịch. Dùng lượt hàng nhà
      // đã chốt trong cùng phiên trước khi kiểm tra lại suất ký gửi.
      if (this.savedPoint?.next !== i) this.eng.recovery?.point(this,snapshot(i));
      if(tasks[i].j.kind==='kygui' && !consignMix.room(st.consignHistory())){
        const next=tasks.findIndex((t,k)=>k>i && t.j.kind!=='kygui');
        if(next>i) {
          [tasks[i],tasks[next]]=[tasks[next],tasks[i]];
          this.eng.recovery?.point(this,snapshot(i));
        }
        else {
          // v5.32.2: chưa tới suất ký gửi thì đăng món hàng nhà tới hạn vào đúng nhóm đó, không bỏ trống lượt
          const own = st.ownSubstitute(acc, tasks[i].g.gid, new Set(tasks.slice(i + 1).map(t => t.j.id + '|' + t.g.gid)));
          if (own) {
            this.log('info', `Chưa tới suất ký gửi 1/8: đổi "${tasks[i].j.title}" sang "${own.j.title}" ở nhóm ${own.g.name || own.g.gid}`);
            tasks[i] = own;
            this.eng.recovery?.point(this,snapshot(i));
          } else {
            st.log({runId,jobId:tasks[i].j.id,acc,...tasks[i].g,status:'bo',msg:'Chưa đủ lượt hàng nhà cho tỷ lệ ký gửi 1/8'});
            skipped++;
            continue;
          }
        }
      }
      const { j } = tasks[i];
      let { g } = tasks[i];
      await this.eng.freshItems?.(st.jobItems(st.job(j.id) || j));   // v5.32.8: hỏi Kho Notion đúng món này ngay trước khi đăng
      const jj = st.job(j.id);
      const issue = st.stockIssue(jj) || st.holdText(jj);
      if (issue || jj.updatedAt !== j.updatedAt) {
        st.log({ runId, jobId: j.id, acc, ...g, status: 'bo', msg: issue || 'Cấu hình món vừa đổi' });
        skipped++;
        continue;
      }
      if (resume) {
        const eligible = st.accFor(jj) === acc && st.dueGroups(jj, acc, st.settings(), Date.now(), null, g.gid)[0];
        if (!eligible || x.prepare('SELECT 1 FROM plog WHERE runId=? AND jobId=? AND gid=?').get(runId, j.id, g.gid)) {
          st.log({runId,jobId:j.id,acc,gid:g.gid,status:'bo',msg:'Nhóm không còn đủ điều kiện hoặc lượt đã có nhật ký'});
          skipped++;
          continue;
        }
        g = eligible;
      }
      this.cur.i = i + 1; this.cur.title = jj.title; this.cur.group = g.name || g.gid; this.phase = `Phiên tự xếp – "${jj.title}" → ${g.name || g.gid} (${i + 1}/${tasks.length})`;
      try {
        const res = await this.postOne(jj, g, { runId, scheduled: true });
        if (res.status==='giu' && this.eng.recovery.suspend(this,snapshot(i))) return;
        // Món vừa bán, vừa sửa hoặc vừa bị nhiều nhóm từ chối thì chỉ bỏ món đó, các món còn lại đăng tiếp.
        if (res.status === 'dung' && !stopped() && !st.sendLimitReason(acc)) {
          skipped++;
          if (i < tasks.length - 1) await this.gapBetween(i, tasks.length, 'phiên tự xếp', stopped, snapshot);
          continue;
        }
        if (res.status === 'dung' || res.status==='giu') { halted = res.msg || 'Em đã dừng lượt'; break; }
        done++;
        if (res.status === 'ok') ok++;
        else if (res.status === 'cho_duyet') pend++;
        else if (res.status === 'khong_ro') uncertain++;
        else fail++;
        streak = res.status === 'loi' ? streak + 1 : 0;
        upd({ done });
        ur({ ok, pending: pend, uncertain, fail });
        if (streak >= 3) { halted = 'Hỏng 3 nhóm liên tiếp, xem ảnh chụp lỗi'; break; }
        if (i < tasks.length - 1) await this.gapBetween(i, tasks.length, 'phiên tự xếp', stopped, snapshot);
      } catch (e) {
        upd({ status: 'bo', done, msg: e.message });
        ur({ status: e.blocked ? 'chan' : 'loi', uncertain: uncertain + Number(!!e.publicationUncertain), endedAt: Date.now(), msg: e.message });
        throw e;
      }
    }
    upd({ status: halted ? 'bo' : 'xong', done, msg: halted || (skipped ? `Bỏ ${skipped} nhóm không còn hợp lệ` : '') });
    ur({ status: halted ? 'dung' : 'xong', msg: halted, endedAt: Date.now() });
  }

  commentAllowed(p, action, commentId) {
    const st = this.st, s = st.settings();
    if (this.stopFlag || !s.on || !s[action + 'On'] || this.paused()) return false;
    const now = new Date(), minute = now.getHours() * 60 + now.getMinutes();
    if (minute < s.win[0] || minute > s.win[1]) return false;
    if (action === 'up' && !st.upAllowedNow(this.acc.id, s, now.getTime())) return false;
    const current = st.x.prepare('SELECT status, link, itemId FROM ppost WHERE id = ?').get(p.id);
    const j = st.job(p.jobId);
    if (current?.status !== 'ok' || current.link !== p.link || (action === 'reply' ? st.replyIssue(j) : st.stockIssue(j)) || current.itemId !== j.itemId) return false;
    const link = publicationLink(p.link, p.gid);
    if (!link || publicationLink(this.page.url(), p.gid) !== link) return false;
    if (!commentId) return true;
    return !!st.x.prepare('SELECT 1 FROM pcmt WHERE id = ? AND postId = ? AND buyer = 1 AND verified = 1 AND dismissedAt = 0 AND closedAt = 0 AND handled = 0 AND replied = 0')
      .get(commentId, p.id);
  }

  async openPublication(p) {
    try { await this.launch(); } catch { return false; }
    const page = this.page;
    const link = publicationLink(p.link, p.gid);
    if (!link) return false;
    try {
      const res = await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(rnd(3000, 6000));
      await checkWarn(page);
      if (!res?.ok() || publicationLink(page.url(), p.gid) !== link) return false;
      if (await isGone(page)) {
        const st = this.st;
        st.x.prepare("UPDATE ppost SET status = 'mat', reason = 'Facebook báo nội dung hiện không hiển thị' WHERE id = ?").run(p.id);
        st._ss = null;
        return false;
      }
      return true;
    } catch (e) {
      if (!e.blocked) return false;
      // Acc nghỉ tối đa 72 giờ. Hẹn bài này sau đó nữa, kẻo hết nghỉ lại mở đúng trang vừa có cảnh báo.
      const later = Date.now() + 96 * H;
      if (!e.login) {
        this.st.x.prepare(`UPDATE ppost SET lastCheckAt = ?, nextCheckAt = ?, firstAt = CASE WHEN firstDone = 0 THEN ? ELSE firstAt END WHERE id = ?`).run(Date.now(), later, later, p.id);
        this.st.x.prepare('UPDATE pcmt SET replyAt = ? WHERE postId = ? AND replied = 0 AND replyAt > 0 AND replyAt < ?').run(later, p.id, later);
        this.st.deferUp(p.id, 96 * H);
      }
      throw e;
    }
  }

  async saveRootDiagnostics(p, diagnostics) {
    const now = Date.now(), midnight = new Date(now);
    midnight.setHours(0, 0, 0, 0);
    const row = this.st.x.prepare('UPDATE ppost SET rootDiagAt = ? WHERE id = ? AND rootDiagAt < ?').run(now, p.id, midnight.getTime());
    if (!row.changes) return;
    const safe = value => String(value).replace(/[^\w.-]/g, '_');
    const file = path.join(SHOT_DIR, `${safe(p.acc)}-${safe(p.gid)}-${now}-root`);
    try {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      fs.writeFileSync(file + '.json', JSON.stringify(diagnostics || { url: this.page.url(), dialog: null, articles: null, candidates: [], error: 'Chưa đọc được DOM của trang' }, null, 2));
      await this.page.screenshot({ path: file + '.png', timeout: 5000 });
    } catch (err) { this.log('warn', 'Lưu chẩn đoán khung bài: ' + err.message); }
  }

  async sendPublicationComment(p, action, text, price, target = null, snapshot = null) {
    const st = this.st;
    const before = await this.page.evaluate(inPageComments, p.link).catch(() => null);
    // v5.38.0: lượt trả lời khách không gửi được thì ghi rõ vì sao + ảnh chụp, để sửa đúng chỗ
    const skip = async (why, stop = false) => {
      if (target) {
        this.log('warn', `Trả lời khách chưa gửi (${p.groupName || p.gid}): ${why}`);
        try { const f = path.join(SHOT_DIR, `${p.acc}-${p.gid}-${Date.now()}-reply`); fs.mkdirSync(SHOT_DIR, { recursive: true });
          await this.page.screenshot({ path: f + '.png' }).catch(() => { });
          const boxes = await replyBox.describeBoxes(this.page, target.target, target.author).catch(() => []);   // cấu trúc các ô nhập, không lấy chữ
          fs.writeFileSync(f + '.json', JSON.stringify({ at: new Date().toISOString(), why, url: this.page.url(), target: { id: target.id, author: target.author, text: String(target.text || '').slice(0, 80), target: target.target }, boxes }, null, 1));
        } catch { }
      }
      return { attempted: false, confirmed: false, why, stop };
    };
    if (!before?.confirmed) return skip('chưa nhận ra đúng khung bài trên trang');
    if (target && !/^\d+$/.test(target.id)) return skip('bình luận của khách chưa có mã');
    const reply = target && before.comments.find(c => !c.reply && c.id === target.id && c.authorId === target.authorId && c.text === target.text);
    if (target && !reply) return skip('không còn thấy bình luận của khách (đã xoá / sửa / bị ẩn)');
    if (target && commentReplies.answerTo(reply, before.ownComments, before.comments)) {
      st.x.prepare(`UPDATE pcmt SET replied=1, handled=1, replyAt=0
        WHERE id=? AND postId=? AND facebookId=? AND dismissedAt=0 AND closedAt=0 AND replied=0`).run(target.rowId, p.id, target.id);
      return { attempted: false, confirmed: true };
    }
    if (target && commentReplies.ownReplies(before, st.settings()).some(c => c.parentId === target.id)) {
      // Có câu của em trong nhánh này nhưng chưa chắc trả lời đúng khách này. Giữ lại cho người dùng xem, tránh phản hồi hai lần.
      return skip('đã có câu của em trong nhánh bình luận này (có thể em đã trả lời tay)', true);
    }
    const allowed = () => (!snapshot?.extra || JP.eq(snapshot.extra,st.job(p.jobId)?.extraPrices)) &&
      this.commentAllowed(p, action, target?.rowId) &&
      (action === 'up' ? st.canSendUp(st.job(p.jobId),snapshot) : st.priceOf(st.job(p.jobId)) === price);
    let eventId = 0;
    const note = {};   // lý do của riêng lượt này, nhiều acc chạy song song không lẫn nhau
    await commentOnPost(this.page, text, reply, allowed, () => {
      if (st[action === 'reply' ? 'commentBudget' : 'openBudget'](p.acc, st.settings()) <= 0) return false;
      if(action==='first'||action==='up')st.priceWarning(st.job(p.jobId),text,action==='first'?'Bình luận đầu':'Câu up');
      eventId = st.reserveComment(p, action, text, target?.rowId);
      return !!eventId;
    }, p.link, note).catch(e => { if (e.blocked) throw e; note.why = e.message; return false; });
    if (note.code === upBlock.NO_BOX) {
      const { until, stopped } = upBlock.miss(st.x, p), end = new Date(until);
      if (stopped && !until) this.log('info', `⏸ ${p.groupName || p.gid}: bài "${p.title || p.id}" không có ô bình luận → thôi up riêng bài này, vẫn trả lời khách`);
      if (until) this.log('info', `⏸ ${p.groupName || p.gid}: không có ô bình luận → ngưng up ở nhóm này đến ${end.getDate()}/${end.getMonth() + 1}, vẫn trả lời khách`);
    }
    if (!eventId) return target ? skip(note.why || (!this.commentAllowed(p, action, target.rowId) ? 'ngoài giờ / hết lượt / bài hoặc món đã đổi' : 'chưa gửi')) : { attempted: false, confirmed: false, why: note.why || '', code: note.code || '' };
    if (!target) upBlock.clear(st.x, p);   // đã gõ được vào ô bình luận của bài
    // v4.3.9: bình luận vừa gửi chưa có link giờ (Facebook chỉ gắn href khi rê chuột) → chờ, rê chuột lên mốc giờ rồi đọc lại, tối đa 4 lần
    const existing = new Set([...before.ownComments, ...before.comments].map(c => c.id).filter(Boolean));
    let matches = [], after = null;
    for (let i = 0; i < 4 && matches.length !== 1; i++) {
      await this.page.waitForTimeout(1500 + i * 1000);
      const times = this.page.locator('[role="article"] a').filter({ hasText: /^(vừa xong|\d+\s?(giây|phút|g|p|s|m)( trước)?|just now|\d+\s?(sec|min)s?)$/i });
      const n = Math.min(await times.count().catch(() => 0), 6);
      for (let k = 0; k < n; k++) await times.nth(k).hover({ timeout: 1200 }).catch(() => { });
      after = await this.page.evaluate(inPageComments, p.link).catch(() => null);
      if (!after?.confirmed || publicationLink(this.page.url(), p.gid) !== publicationLink(p.link, p.gid)) return { attempted: true, confirmed: false };
      // v4.3.10: FB thật – không đọc được người đăng bài trong hộp thoại nên bình luận của mình bị xếp vào "comments"; nhận lại theo tên acc
      const cfg = st.settings(), names = new Set([this.acc.name, ...(cfg.ownAuthors || []), ...(cfg.accs || []).map(a => a.name)].filter(Boolean).map(C.strip));
      const mine = [...after.ownComments, ...after.comments.filter(c => names.has(C.strip(c.author)))];
      const matchesText = c => commentKey(c.text) === commentKey(text) ||
        (target && commentKey(c.text) === commentKey(target.author + ' ' + text));
      matches = mine.filter(c => c.id && !existing.has(c.id) && matchesText(c) &&
        (target ? c.parentId === target.id : !c.reply));
    }
    const confirmed = matches.length === 1 && st.confirmPublicationComment(p.id, eventId, matches[0].id, target?.rowId);
    if (confirmed && target) upBlock.clear(st.x, p);
    if (!confirmed) {   // ghi chẩn đoán để sửa tiếp: bài, số bình luận của mình đọc được, có bình luận chưa đọc được không
      try { const f = path.join(SHOT_DIR, `${p.acc}-${p.gid}-${Date.now()}-readback`); fs.mkdirSync(SHOT_DIR, { recursive: true });
        await this.page.screenshot({ path: f + '.png' }).catch(() => { });
        fs.writeFileSync(f + '.json', JSON.stringify({ at: new Date().toISOString(), action, text, url: this.page.url(), confirmed: !!after?.confirmed, unread: !!after?.unread,
          own: (after?.ownComments || []).map(c => ({ id: c.id, reply: c.reply, text: c.text.slice(0, 60) })), comments: (after?.comments || []).length }, null, 1));
      } catch { }
    }
    return { attempted: true, confirmed };
  }

  async reviewPublication(id) {
    const p = this.st.x.prepare('SELECT gid FROM ppost WHERE id = ? AND acc = ?').get(id, this.acc.id);
    if (p) await this.reviewGroup(p.gid);
  }
  /* v4.3: đối soát MỌI lượt chưa rõ của acc này trong 1 nhóm – mở trang Nội dung của bạn 1 lần mỗi mục */
  async reviewGroup(gid, { manual = false } = {}) {
    const st = this.st, x = st.x, acc = this.acc.id, now = Date.now();
    const done = r => this.eng.bulkStep(acc, gid, r);
    if (this.stopFlag || (this.paused() && !postProbe.waiting(x, acc, gid))) return done({ skipped: true });
    try { if (st.matchRadar()) this.eng.markReplan(undefined, { radar: true }); } catch { }   // Radar đã thấy thì khỏi mở Facebook
    const posts = x.prepare(`SELECT * FROM ppost WHERE acc = ? AND gid = ? AND postedAt > ?
      AND (status IN ('cho_duyet', 'khong_ro') OR (status = 'ok' AND COALESCE(link, '') = '')) ORDER BY postedAt`).all(acc, gid, now - (manual ? 14 : 7) * DAY);
    if (!posts.length) return done({});
    const name = posts[0].groupName || gid;
    this.phase = `Đối soát ${posts.length} lượt trong nhóm ${name}`;
    this.reviewId = posts[0].id; this.reviewIds = new Set(posts.map(p => p.id));
    const mine = new Set(posts.map(p => p.id));
    const taken = new Set();
    for (const row of x.prepare("SELECT id, link, facebookId FROM ppost WHERE gid = ? AND (link != '' OR facebookId != '')").all(gid)) {
      if (mine.has(row.id)) continue;
      const known = publicationLink(row.link, gid);
      if (row.facebookId) taken.add(row.facebookId);
      if (known) taken.add(known.split('/').at(-1));
    }
    let found = 0, missing = 0, changed = false;
    try {
      await this.launch();
      st.act(acc, 'review');   // mức mỗi giờ tính theo nhóm đã mở
      const { results } = await readGroupStatuses(this.page, gid, posts, taken, checkWarn, () => this.stopFlag);
      if (this.stopFlag) return done({ skipped: true });
      for (const p of posts) {
        const r = results.get(p.id) || { note: 'Đã dừng kiểm tra' };
        const moved = st.recordPublicationReview(p, r);
        if (r.status) found++; else if (r.notFound) missing++;
        if (moved) changed = true;
      }
      this.log('info', `Đối soát nhóm ${name}: ${posts.length} lượt → ${found} tìm thấy, ${missing} chưa thấy`);
    } catch (e) {
      for (const p of posts) st.recordPublicationReview(p, { note: e.blocked ? String(e.message).slice(0, 160) : 'Không mở được trang Nội dung của bạn. App sẽ kiểm tra lại sau.' });
      if (e.blocked) { done({ error: e.message }); throw e; }
    } finally {
      this.reviewId = 0; this.reviewIds = null;
      this.nextReview = Date.now() + rnd(...autoReview.GAP);
      if (changed) this.eng.markReplan();
    }
    return done({ found, missing, total: posts.length });
  }

  /* đọc bình luận dưới bài đã xác nhận và kiểm lại quyền gửi ở thời điểm thao tác */
  async maintenance(firstOnly = false) {
    const st = this.st, x = st.x, s = st.settings(), acc = this.acc.id, now = Date.now();
    if (!s.on || this.stopFlag || this.paused()) return;
    const inWin = (() => { const m = new Date().getHours() * 60 + new Date().getMinutes(); return m >= s.win[0] && m <= s.win[1]; })();
    const budget = st.commentBudget(acc, s), open = st.openBudget(acc, s);
    // Mỗi vòng chỉ tự bình luận một câu, và cách câu trước vài phút. Trước đây một vòng gửi tới 3 bình luận đầu và 2 lượt up liền nhau.
    const mayComment = inWin && open > 0 && !accEase.ownWait(x, acc, now);
    const firsts = inWin ? st.readyFirst(acc, s, now) : [];
    const check = firstOnly ? [] : buyerReply.dueChecks(x, acc, now, rint(2, 4));
    // 3) trả lời tới hạn
    const replies = s.replyOn && inWin && budget > 0 && (!firstOnly || budget === 1) ? x.prepare(`SELECT p.* FROM ppost p JOIN pjob j ON j.id = p.jobId
      WHERE p.acc = ? AND p.status = 'ok' AND p.link != '' AND j.active = 1 AND j.status != 'daban'
        AND (j.itemId != '' OR j.kind IN ('tong','kygui')) AND p.itemId=j.itemId
        AND p.postedAt > ? AND EXISTS (SELECT 1 FROM pcmt c WHERE c.postId = p.id AND c.buyer = 1 AND c.verified = 1 AND c.dismissedAt = 0 AND c.closedAt = 0 AND c.handled = 0
          AND c.replied = 0 AND c.facebookId != '' AND c.replyAt > 0 AND c.replyAt <= ?)
        ORDER BY p.lastCheckAt, p.id LIMIT 3`).all(acc, now - 4 * DAY, now) : [];
    if (firstOnly && replies.length) return; // Để lượt cuối cho khách trong vòng kiểm tra định kỳ.
    // 4) up tới hạn (chỉ bài chưa ai bình luận)
    const allowUp = !firstOnly && mayComment && !firsts.length && st.upAllowedNow(acc, s, now);
    const ups = allowUp ? st.selectUps(acc, s, now, 1) : [];
    if (allowUp && !ups.length) {
      const legacy = x.prepare(`SELECT p.* FROM ppost p JOIN pjob j ON j.id = p.jobId
        WHERE p.acc = ? AND p.link != '' AND p.status = 'ok' AND p.ups < p.upsMax AND p.nextUpAt <= ?
          AND p.cmts = 0 AND j.status != 'daban' AND j.active = 1 AND p.postedAt > ?
          AND NOT EXISTS (SELECT 1 FROM pup WHERE postId = p.id)
        ORDER BY p.nextUpAt LIMIT 1`).all(acc, now, now - 3 * DAY);
      ups.push(...legacy.filter(p => !upBlock.skipDue(st, p, now)));
    }
    if (!check.length && !replies.length && !ups.length && !firsts.length) return;
    await this.launch(); const page = this.page;
    // Giữ lượt cuối trong hạn mức hiện có cho khách đang đợi.
    for (const p of firsts.slice(0, Math.max(0, Math.min(open, budget - replies.length)))) {
      if (this.eng.updating || this.stopFlag || st.openBudget(acc, st.settings()) <= 0) break;
      if (upBlock.blocked(x, p)) continue;
      const j = st.job(p.jobId);
      const defer = (ms = 5 * 60e3) => x.prepare('UPDATE ppost SET firstAt = ? WHERE id = ? AND firstDone = 0').run(Date.now() + ms, p.id);
      if (st.stockIssue(j)) { defer(); continue; }
      const price = st.priceOf(j);
      const txt = st.commentText(p, 'first', s, price);
      if (!txt) { x.prepare('UPDATE ppost SET firstDone = -2 WHERE id = ?').run(p.id); continue; }
      this.phase = 'Bình luận đầu dưới bài: ' + (p.groupName || p.gid);
      if (!await this.openPublication(p)) { defer(); continue; }
      const { confirmed, diagnostics } = await readComments(page, { expand: 0, wait: 5000, publication: p.link });
      if (!confirmed) { await this.saveRootDiagnostics(p, diagnostics); defer(); continue; }
      const { code } = await this.sendPublicationComment(p, 'first', txt, price,null,{extra:j.extraPrices});
      defer(code === upBlock.NO_BOX ? upBlock.GAP : undefined);
      await sleep(rnd(5, 12) * 1000);
    }
    const posts = new Map(), forBuyers = new Set([...replies, ...check].map(p => p.id));
    for (const p of [...replies, ...check, ...ups]) posts.set(p.id, p);
    for (const p of posts.values()) {
      if (this.eng.updating || this.stopFlag) break;
      if (!forBuyers.has(p.id) && upBlock.skipDue(st, p)) continue;   // vừa bị ngưng trong vòng này: không mở bài chỉ để up
      this.phase = 'Xem bài: ' + (p.groupName || p.gid);
      if (!await this.openPublication(p)) {
        x.prepare("UPDATE ppost SET nextCheckAt = ? WHERE id = ? AND status = 'ok'").run(now + 30 * 60e3, p.id);
        st.deferReply('chưa mở được bài', p.id);
        continue;
      }
      // đọc bình luận
      const { comments, confirmed, unread, diagnostics, messages, ownComments } = await readComments(page, { expand: 2, wait: 5000, publication: p.link,
        waiting: result => st.waitingComments(p, result, s) });
      if (publicationLink(page.url(), p.gid) !== publicationLink(p.link, p.gid)) continue;
      const age = Date.now() - p.postedAt, next = age < 6 * H ? rnd(25, 50) * 60e3 : age < DAY ? rnd(1, 2.5) * H : rnd(3, 6) * H;
      x.prepare('UPDATE ppost SET lastCheckAt = ?, nextCheckAt = ? WHERE id = ?').run(Date.now(), Date.now() + next, p.id);
      if (!confirmed) {
        await this.saveRootDiagnostics(p, diagnostics);
        st.deferReply('chưa nhận ra đúng khung bài trên trang', p.id);
        if (allowUp && p.ups < p.upsMax && p.nextUpAt > 0 && p.nextUpAt <= Date.now()) {
          const why = 'Mở bài nhưng chưa nhận ra đúng khung bài trên trang – thử lại sau';
          x.prepare('UPDATE ppost SET upNote = ? WHERE id = ?').run(why, p.id); st.deferUp(p.id, rnd(40, 90) * 60e3);
          if (p.upNote !== why) this.log('info', `Up bỏ qua (${p.groupName || p.gid}): ${why}`);
        }
        continue;
      }
      const pp = x.prepare('SELECT * FROM ppost WHERE id = ?').get(p.id);
      st.noteShown(pp, messages);
      const { newBuyers, visible, otherCount } = st.observePublicationComments(pp, comments, s, ownComments);
      const j = st.job(p.jobId);
      const news = commentReplies.newBuyersText(newBuyers, j?.title, p.groupName || p.gid);
      if (news) { this.log('alert', news.log); if (s.notify) toast(news.title, news.body); }
      if (!inWin || st.replyIssue(j)) continue;
      const price = st.priceOf(j);
      // trả lời khách tới hạn trên bài này
      for (const r of x.prepare(`SELECT id, facebookId, text FROM pcmt WHERE postId = ? AND buyer = 1 AND verified = 1 AND dismissedAt = 0 AND closedAt = 0
        AND handled = 0 AND replied = 0 AND replyAt > 0 AND replyAt <= ?`).all(p.id, Date.now())) {
        if (this.eng.updating || !s.replyOn || st.commentBudget(acc, st.settings()) <= 0) break;
        const target = visible.get(r.id);
        if (!target || !target.id || target.id !== r.facebookId) { st.deferReply('mở bài mà không thấy bình luận này', p.id, r.id); continue; }
        const txt = st.replyText(pp, r.text, j, s, price);
        if (!txt) { st.deferReply('không có mẫu trả lời dùng được', p.id, r.id); continue; }
        const result = await this.sendPublicationComment(pp, 'reply', txt, price, { ...target, rowId: r.id });
        if (!result.confirmed) {
          if (result.why) st.deferReply(result.why, p.id, r.id, result.stop);
          if (result.attempted) this.log('info', 'Trả lời khách chưa xác nhận. Kiểm tra trong Khách hỏi.');   // chưa gửi: skip() đã ghi lý do
        }
      }
      // up bài theo lịch (v5.9.2): bình luận của người khác chỉ làm bỏ lần up nếu mới trong 2 giờ
      if (this.eng.updating) break;
      if (st.stockIssue(j)) continue;
      if (allowUp && !accEase.ownWait(x, acc) && pp.ups < pp.upsMax && pp.nextUpAt > 0 && pp.nextUpAt <= Date.now() && !upBlock.skipDue(st, pp)) {
        const slot = st.dueSlot(pp.id), planned = !!x.prepare('SELECT 1 FROM pup WHERE postId = ? LIMIT 1').get(pp.id);
        const left = Math.min(planned ? st.upBudget(acc, st.settings()) : 1, st.openBudget(acc, st.settings()));
        const why = !planned && (otherCount || pp.cmts) ? 'Đã có người khác bình luận → không cần up' : unread ? 'Chưa đọc chắc được bình luận dưới bài – thử lại sau'
          : left <= 0 ? 'Hết lượt bình luận / up hôm nay của acc' : planned && st.upPausedUntil(acc, st.settings()) > Date.now() ? 'Up của acc đang tạm nghỉ' : '';
        if (why) {
          if (!planned && (otherCount || pp.cmts)) x.prepare('UPDATE ppost SET upsMax = ups, upNote = ? WHERE id = ?').run(why, pp.id);
          else if (planned && left <= 0) { st.skipUp(pp.id, 'hết lượt hôm nay'); x.prepare('UPDATE ppost SET upNote = ? WHERE id = ?').run(why, pp.id); }
          else { x.prepare('UPDATE ppost SET upNote = ? WHERE id = ?').run(why, pp.id); st.deferUp(pp.id, rnd(40, 90) * 60e3); }
          if (pp.upNote !== why) this.log('info', `Up bỏ qua "${pp.title || p.groupName || ''}" (${p.groupName || p.gid}): ${why}`);
        } else if (planned && x.prepare(`SELECT 1 FROM pact a JOIN ppost q ON q.id = a.postId WHERE a.kind = 'up' AND q.gid = ? AND q.id != ? AND a.t > ? LIMIT 1`).get(pp.gid, pp.id, Date.now() - 10 * 60e3)) {
          st.deferUp(pp.id, rnd(12, 25) * 60e3);   // không có 2 lần up trong cùng nhóm trong 10 phút
        } else {
          const {snapshot,price:upPrice,text:txt} = st.upComment(pp, s, slot?.kind);
          if (txt) {
            // như người thật: lướt bài 2–6 giây rồi mới bình luận
            await this.page.mouse.wheel(0, Math.round(rnd(150, 500))).catch(() => { });
            await sleep(rnd(2, 6) * 1000);
            let sent;
            try { sent = await this.sendPublicationComment(pp, 'up', txt, upPrice, null, snapshot); }
            catch (e) {
              if (e.blocked) { st.setUpPause(acc, 24 * H); this.log('alert', `⏸ Facebook chặn bình luận (${e.message.slice(0, 80)}) → ngưng up của acc 24 giờ`); if (s.notify) toast('⏸ Up tạm dừng 24 giờ', 'Facebook báo bình luận quá nhanh / bị chặn. App ngưng up acc này, vẫn đăng bài bình thường.'); }
              throw e;
            }
            const note = !sent.attempted && !st.canSendUp(st.job(pp.jobId),snapshot)
              ? 'Giá vừa đổi hoặc không hợp lệ, kiểm tra lại ở lượt sau'
              : sent.confirmed ? '' : sent.attempted ? 'Đã thử up, chưa đọc lại được mã bình luận' : sent.code === upBlock.NO_BOX ? 'Bài không có ô bình luận' : 'Chưa mở được ô bình luận đúng bài – thử lại sau';
            // v5.38.0: chỉ tính lần đã bấm gửi mà không xác nhận được; chưa mở được ô bình luận không phải bị Facebook chặn
            if (sent.confirmed) this.upFails = 0; else if (sent.attempted) this.upFails = (this.upFails || 0) + 1;
            if (this.upFails >= 3) { this.upFails = 0; const hours = accHealth.upRest(x, acc); st.setUpPause(acc, hours * H); this.log('alert', `⏸ Up thất bại 3 lần liên tiếp → acc nghỉ up ${hours} giờ`); }
            x.prepare('UPDATE ppost SET upNote = ? WHERE id = ?').run(note, pp.id);
            if (!sent.attempted && !upBlock.skipDue(st, pp)) st.deferUp(pp.id, rnd(40, 90) * 60e3);
          }
          else x.prepare('UPDATE ppost SET upNote = ? WHERE id = ?').run('Không có câu up dùng được (kiểm tra câu up / chữ cấm)', pp.id);
        }
      }
      await sleep(rnd(5, 12) * 1000);
    }
  }
}

/* ---------- thao tác Facebook ---------- */
async function bodyText(page) { return (await page.evaluate(() => document.body ? document.body.innerText.slice(0, 30000) : '').catch(() => '')); }
async function pendingEvidence(page) {
  return page.evaluate(() => {
    const newSubmission = /^(?:bài viết của bạn đã được gửi|đã gửi bài viết(?: của bạn)?|your post (?:was|has been) submitted|post submitted)\b/i;
    const review = /phê duyệt|chờ duyệt|chờ quản trị viên|approval|pending/i;
    const lines = (document.body?.innerText || '').slice(0, 25000).split('\n').map(s => s.trim());
    const count = lines.map(s => s.match(/^(?:đang chờ quản trị viên phê duyệt\s+(\d+)\s+bài viết|(\d+)\s+posts?\s+(?:pending|awaiting)\s+(?:admin\s+)?approval)/i)).find(Boolean);
    const alerts = [...document.querySelectorAll('[role="alert"],[role="status"],[aria-live]')]
      .filter(e => e.getClientRects().length).map(e => (e.innerText || '').trim()).filter(s => s.length < 300);
    return { count: Number(count?.[1] || count?.[2] || 0), messages: [...new Set([...lines.filter(s => newSubmission.test(s)), ...alerts].filter(s => review.test(s)))] };
  }).catch(() => ({ count: 0, messages: [] }));
}
async function checkWarn(page, sent) {
  const found = await findWarning(page, sent), locked = /facebook\.com\/(login(?!\/save-device)|checkpoint|two_step_verification)(\.php)?([/?#]|$)/.test(page.url());
  if (!found && !locked) return;
  const e = new Blocked(found ? found.word : 'Facebook yêu cầu đăng nhập / xác minh');
  e.around = found?.around || ''; e.login = !found; e.url = page.url().split('?')[0];
  // Chụp lại để em tự xem app báo đúng hay nhầm. Không chụp được thì vẫn phải dừng.
  try {
    const shot = path.join(SHOT_DIR, `canh-bao-${Date.now()}.png`);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: shot, timeout: 5000 });
    e.shot = shot;
  } catch { }
  throw e;
}
async function closeComposer(page) {
  try { await page.keyboard.press('Escape'); await page.waitForTimeout(1200);
    const d = page.getByRole('button', { name: /^(Bỏ|Bỏ bài viết|Thoát|Rời khỏi|Discard|Leave|Exit)$/i }).first(); if (await d.isVisible().catch(() => false)) await d.click(); } catch { }
}
async function humanType(page, text) {   // gõ từng cụm 3–25 ký tự, nghỉ ngắn ngẫu nhiên; Enter = xuống dòng trong khung đăng
  const lines = text.split(/\r?\n/).map(line => line.trimEnd());   // dòng chỉ có "- " cũng bị Facebook đổi thành danh sách
  for (let i = 0; i < lines.length; i++) {
    for (const part of listText.chunks(lines[i], () => rint(3, 25))) { await page.keyboard.insertText(part); await page.waitForTimeout(rint(40, 260)); }
    if (i < lines.length - 1) { await page.keyboard.press('Enter'); await page.waitForTimeout(rint(80, 400)); }
    if (Math.random() < 0.08) await page.waitForTimeout(rint(600, 1800));   // thỉnh thoảng dừng như đang nghĩ
  }
}
/* lướt nhóm trước khi đăng – v3.6 theo mức "lướt tự nhiên": 0 Tắt · 1 Ít (vài giây) · 2 Vừa (20–40 giây) · 3 Nhiều (40–75 giây). KHÔNG bấm thích / bình luận gì */
async function browseALittle(page, level = 1) {
  if (!level) return;
  try {
    await page.mouse.move(rint(300, 900), rint(200, 600), { steps: rint(5, 15) });
    if (level === 1) { for (let k = rint(1, 3); k > 0; k--) { await page.mouse.wheel(0, rint(250, 900)); await page.waitForTimeout(rint(700, 2200)); } }
    else {
      const until = Date.now() + (level === 2 ? rnd(20, 40) : rnd(40, 75)) * 1000;
      while (Date.now() < until) {
        await page.mouse.wheel(0, rint(180, 700)); await page.waitForTimeout(rint(1200, 4200));
        if (Math.random() < 0.35) { await page.mouse.move(rint(250, 1000), rint(150, 700), { steps: rint(6, 20) }); await page.waitForTimeout(rint(800, 3500)); }   // dừng lại "đọc"
        if (Math.random() < 0.15) { await page.mouse.wheel(0, -rint(200, 600)); await page.waitForTimeout(rint(600, 1600)); }   // kéo ngược lên xem lại
      }
    }
    await page.mouse.wheel(0, -6000); await page.waitForTimeout(rint(600, 1400));
  } catch { }
}
/* lướt bảng tin trang chủ trong lúc chờ giữa 2 nhóm (mức Vừa / Nhiều) */
async function browseFeed(page, ms, stopped = () => false) {
  await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => { });
  await page.waitForTimeout(rnd(2500, 5000)); await checkWarn(page);
  const until = Date.now() + ms;
  while (Date.now() < until && !stopped()) {
    await page.mouse.wheel(0, rint(200, 800)).catch(() => { }); await page.waitForTimeout(rint(1500, 6000));
    if (Math.random() < 0.3) { await page.mouse.move(rint(250, 1000), rint(150, 700), { steps: rint(6, 20) }).catch(() => { }); await page.waitForTimeout(rint(1500, 5000)); }
  }
}
/* v3.6: nhịp giữa 2 nhóm. extraSafe: đăng được hơn 30% mức ngày thì bắt đầu giãn, tới mức ngày thì giãn 6× (như "Extra-safe pacing" của MGP).
   busy: qua N nhóm trong ngày thì giữa 2 nhóm luôn cách ≥ 3–8 phút (như "Slow down on busy days"). */
function gapPlan(s, done, cap) {
  const r = done / Math.max(1, cap);
  const mult = s.extraSafe ? 1 + 5 * Math.pow(Math.min(1, Math.max(0, (r - 0.3) / 0.7)), 2) : 1;
  return { mean: s.speed / 5 * 60e3 * mult, mult, minGap: s.busyOn && done >= s.busyN ? rnd(3, 8) * 60e3 : 0 };
}
/* v3.6: đổi nhẹ ảnh cho từng nhóm bằng canvas của chính Chrome đang mở (không cần cài thêm gì):
   cắt mép 0,5–2,5% mỗi cạnh, sáng / tương phản / bão hoà lệch ≤ 4%, nhiễu nhỏ, lưu lại JPEG 88–94% → mất hết thông tin máy chụp. KHÔNG lật gương. */
async function varyImages(ctx, files, dir, {vary,marked}={}) {
  fs.mkdirSync(dir, { recursive: true });
  const pg = await ctx.newPage(); const out = [];
  try {
    await pg.setContent('<!doctype html><html><body></body></html>');
    for (let i = 0; i < files.length; i++) {
      if (vary && !vary[i]) { out.push(files[i]); continue; }
      const f = files[i], ext = path.extname(f).toLowerCase(), mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
      const p = { cl: rnd(0.005, 0.025), cr: rnd(0.005, 0.025), ct: rnd(0.005, 0.025), cb: rnd(0.005, 0.025), br: rnd(-0.04, 0.04), co: rnd(-0.04, 0.04), sa: rnd(-0.04, 0.04), noise: rnd(1.5, 4), q: rnd(0.88, 0.94), seed: rint(1, 1e9) };
      const data = await pg.evaluate(async ({ src, p, lossless }) => {
        const im = new Image(); im.src = src; await im.decode();
        const W = im.naturalWidth, Hh = im.naturalHeight, sx = Math.round(W * p.cl), sy = Math.round(Hh * p.ct);
        const sw = Math.max(1, W - sx - Math.round(W * p.cr)), sh = Math.max(1, Hh - sy - Math.round(Hh * p.cb));
        const c = document.createElement('canvas'); c.width = sw; c.height = sh; const g = c.getContext('2d');
        g.filter = `brightness(${1 + p.br}) contrast(${1 + p.co}) saturate(${1 + p.sa})`; g.drawImage(im, sx, sy, sw, sh, 0, 0, sw, sh); g.filter = 'none';
        const id = g.getImageData(0, 0, sw, sh), d = id.data; let x = p.seed >>> 0;
        for (let k = 0; k < d.length; k += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; const n = ((x >>> 0) % 1000 / 1000 - 0.5) * 2 * p.noise; d[k] += n; d[k + 1] += n; d[k + 2] += n; }
        g.putImageData(id, 0, 0);
        return lossless ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', p.q);
      }, { src: `data:${mime};base64,${await fs.promises.readFile(f,'base64')}`, p, lossless:marked?.[i] });
      const extension = data.startsWith('data:image/png;') ? 'png' : 'jpg';
      const fn = path.join(dir, `${i + 1}-${Date.now().toString(36)}.${extension}`);
      await fs.promises.writeFile(fn, Buffer.from(data.split(',')[1], 'base64'));
      out.push(fn);
    }
  } finally { await pg.close().catch(() => { }); }
  return out;
}
/* Facebook báo không xem được chính trang này, không tính chữ nằm trong một bài viết trên trang. */
const isGone = page => page.evaluate(source => {
  const re = new RegExp(source, 'i'), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (re.test(walk.currentNode.data) && el?.getClientRects().length && !el.closest('[role="article"], [role="feed"]')) return true;
  }
  return false;
}, UNAVAILABLE.source).catch(() => false);
async function postToGroup(page, url, text, images, { dry = false, gid = gidOf(url), presence = 1, beforeSubmit } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(rnd(3500, 7000));
  await checkWarn(page);
  const body0 = await bodyText(page);
  const oldIds = dry ? [] : (await scanFeed(page, gid, text)).ids;   // bài cũ trùng chữ (đăng lần trước) – không nhận nhầm
  await browseALittle(page, presence);
  let opener = page.getByRole('button', { name: RE_COMPOSER }).first();
  if (!(await opener.isVisible().catch(() => false))) opener = page.locator('div[role="button"]').filter({ hasText: RE_COMPOSER }).first();
  if (!(await opener.isVisible().catch(() => false))) opener = page.locator('span').filter({ hasText: RE_COMPOSER }).first();
  if (!(await opener.isVisible().catch(() => false))) {
    if (await page.getByRole('button', { name: NOT_MEMBER }).first().isVisible().catch(() => false)) return { status: 'chua_vao', msg: 'Acc chưa tham gia nhóm', group: { state: 'chua_vao', hours: 72 } };
    if (PENDING_LIMIT.test(body0)) return { status: 'bo', msg: 'Nhóm đang giữ quá nhiều bài chờ duyệt của acc – thử lại sau 24 giờ', group: { state: 'pending_limit', hours: 24 } };
    if (await page.locator('div[role="button"], span').filter({ hasText: SELL_ONLY }).first().isVisible().catch(() => false)) return { status: 'bo', msg: 'Nhóm chỉ cho đăng tin "Bán gì đó" – bỏ qua 30 ngày', group: { state: 'sell_only', hours: 30 * 24 } };
    // Chỉ xét khi không có ô viết bài: chữ này cũng hiện ở bài chia sẻ đã xoá trong nhóm vẫn bình thường.
    if (await isGone(page)) return { status: 'loi', msg: 'Không xem được nhóm (có thể bị chặn khỏi nhóm / nhóm đã xoá)', group: { state: 'unavailable', hours: 24 } };
    return { status: 'loi', msg: 'Không thấy ô "Bạn viết gì đi…" (nhóm khoá đăng / giao diện khác)' };
  }
  await opener.scrollIntoViewIfNeeded().catch(() => { });
  await page.waitForTimeout(rint(400, 1200));
  await opener.click(); await page.waitForTimeout(rnd(1500, 3000));
  // khung đăng = dialog có ô soạn (Facebook có thể chèn thêm 1 dialog phụ "Tạo bài viết" nhỏ)
  const dlg = page.locator('div[role="dialog"]').filter({ has: page.locator('div[role="textbox"][contenteditable="true"]') }).last();
  await dlg.waitFor({ state: 'visible', timeout: 15000 });
  const box = dlg.locator('div[role="textbox"][contenteditable="true"]').last();
  await box.click(); await page.waitForTimeout(rnd(400, 900));
  await humanType(page, text);
  await page.waitForTimeout(rnd(1000, 2200));
  // kiểm 1: chữ còn nguyên, số thứ tự không bị Facebook đổi thành danh sách
  const typed = await box.innerText().catch(() => '');
  if (await box.locator('li').count() || listText.lostNumber(typed, text)) { await closeComposer(page); return { status: 'loi', msg: 'Facebook đổi các dòng đánh số thành danh sách – không đăng' }; }
  const a = norm(typed), b = norm(text);
  if (b.length && (a.length < b.length * 0.9 || !a.includes(b.slice(0, Math.min(30, b.length))))) { await closeComposer(page); return { status: 'loi', msg: 'Gõ chữ không đủ / sai – không đăng' }; }
  // kiểm 2: ảnh
  if (images.length) {
    let fi = dlg.locator('input[type="file"]').first();
    if (!(await fi.count())) { const pv = dlg.getByRole('button', { name: /^(Ảnh\/video|Photo\/video)$/i }).first(); if (await pv.isVisible().catch(() => false)) { await pv.click(); await page.waitForTimeout(1400); } fi = dlg.locator('input[type="file"]').first(); }
    if (!(await fi.count())) { await closeComposer(page); return { status: 'loi', msg: 'Không tìm thấy chỗ gắn ảnh' }; }
    await fi.setInputFiles(images);
    await page.waitForTimeout(2500 + images.length * rnd(700, 1300));
    // Đường truyền chậm mà bài nhiều ảnh thì chờ lâu hơn. Trước đây luôn dừng chờ sau 90 giây.
    for (let k = 0; k < Math.max(90, images.length * 15) && await dlg.locator('[role="progressbar"]').count(); k++) await page.waitForTimeout(1000);
    const prev = await dlg.locator('img[src^="blob:"], img[src*="scontent"]').count().catch(() => 0);
    if (!prev && !(await dlg.locator('[aria-label*="đính kèm"], [aria-label*="Chỉnh sửa tất cả"], [aria-label*="attachment"], [aria-label*="Edit all"]').count().catch(() => 0))) {
      await closeComposer(page); return { status: 'loi', msg: 'Ảnh chưa hiện trong khung đăng – không đăng bài thiếu ảnh' };
    }
  }
  // kiểm 3: nút Đăng sáng
  const btn = dlg.getByRole('button', { name: RE_POST_BTN }).last();
  await btn.waitFor({ state: 'visible', timeout: 20000 });
  for (let k = 0; k < 40 && (await btn.getAttribute('aria-disabled')) === 'true'; k++) await page.waitForTimeout(1000);
  if ((await btn.getAttribute('aria-disabled')) === 'true') { await closeComposer(page); return { status: 'loi', msg: 'Nút Đăng không sáng' }; }
  if (dry) { await page.waitForTimeout(4000); await closeComposer(page); return { status: 'thu', msg: 'Chạy thử: đã mở khung, gõ chữ' + (images.length ? ', gắn ' + images.length + ' ảnh' : '') + ' – KHÔNG bấm Đăng' }; }
  await page.waitForTimeout(rnd(1200, 3000));
  await btn.click({ trial: true, timeout: 10000 });
  await checkWarn(page);
  const currentUrl = new URL(page.url());
  if (currentUrl.protocol !== 'https:' || !/^(?:(?:www|m|web)\.)?facebook\.com$/i.test(currentUrl.hostname) || gidOf(currentUrl.pathname) !== gid) {
    await closeComposer(page);
    return { status: 'loi', msg: 'Trang đang mở không còn khớp nhóm đã chọn' };
  }
  const prior = await pendingEvidence(page);
  const pendingReason = async () => {
    const changed = await pendingEvidence(page);
    if (changed.count > prior.count) return 'Facebook tăng số bài đang chờ quản trị viên duyệt';
    return changed.messages.find(s => !prior.messages.includes(s) && PENDING_TEXT.test(s))?.slice(0, 240) || '';
  };
  const stop = beforeSubmit?.();
  if (stop) { await closeComposer(page); return stop; }
  const before = { before: await pageText(page), mine: text };
  const net = watchSubmit(page);   // v4.2: nghe phản hồi của Facebook lúc gửi – thường có sẵn mã bài
  try {
    await btn.click({ timeout: 10000 });
    for (let k = 0; k < 75; k++) {
      await page.waitForTimeout(1000);
      const body = await bodyText(page);
      await checkWarn(page, before);
      if (PENDING_LIMIT.test(body) && !PENDING_LIMIT.test(body0)) return { status: 'bo', msg: 'Nhóm đầy bài chờ duyệt của acc', group: { state: 'pending_limit', hours: 24 } };
      const pending = await pendingReason();
      if (pending) return { status: 'cho_duyet', msg: pending, facebookId: submitResult(net, gid).id || '', diag: { net: netSummary(net, gid) } };
      if (!(await dlg.isVisible().catch(() => false))) {
        await page.waitForTimeout(rnd(1500, 3000));
        await checkWarn(page, before);
        return await confirmPost(page, gid, text, { oldIds, net, pendingReason });
      }
    }
    const sent = submitResult(net, gid);
    return { status: 'khong_ro', facebookId: sent.id || '', diag: { net: netSummary(net, gid) },
      msg: 'Không có link: bấm Đăng rồi nhưng khung đăng chưa đóng sau 75 giây' + (sent.error ? ` (Facebook báo: ${sent.error})` : '') + ' – KHÔNG tự đăng lại để tránh trùng, em mở nhóm kiểm tra' };
  } finally { net.stop(); }
}

/* ---------- v4.2: xác nhận bài vừa đăng + lấy link ----------
   Thứ tự: (1) mã bài trong phản hồi Facebook lúc gửi, (2) bài trên đầu nhóm có chữ khớp caption → mã từ link ảnh set=pcb./gm.,
   link bài, hoặc rê chuột vào mốc giờ, (3) tải lại nhóm (mới nhất trước) rồi tìm lại, (4) mở thẳng link theo mã để xem bài đã hiện chưa.
   Không ra link thì trả LÝ DO cụ thể + dữ liệu chẩn đoán (postOne chụp màn hình + lưu file). */
const FEED_UNIT = '[role="article"], div[aria-posinset]';
async function feedArticles(page, limit = 15) {
  return page.locator(FEED_UNIT).evaluateAll((els, { sel, limit }) => {
    document.querySelectorAll('[data-lcr-feed]').forEach(e => e.removeAttribute('data-lcr-feed'));
    return els.filter(el => !el.parentElement?.closest(sel)).slice(0, limit).map((el, i) => {
      el.setAttribute('data-lcr-feed', String(i));
      const own = n => n.closest(sel) === el;
      const anchors = [...el.querySelectorAll('a')].filter(own);
      anchors.forEach((a, k) => a.setAttribute('data-lcr-a', String(k)));
      return {
        i,
        messages: [...el.querySelectorAll('[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]')].filter(own).map(n => n.innerText || ''),
        blocks: [...el.children].filter(n => n.matches('div, p, span')).map(n => n.innerText || ''),
        full: (el.innerText || '').slice(0, 6000),
        hrefs: anchors.filter(a => a.getAttribute('href')).map(a => a.href),
        bare: anchors.filter(a => !a.getAttribute('href')).map(a => a.getAttribute('data-lcr-a'))
      };
    });
  }, { sel: FEED_UNIT, limit }).catch(() => []);
}
function captionHit(article, text) {
  const expected = norm(text); if (!expected) return '';
  for (const b of (article.messages.length ? article.messages : article.blocks)) { const m = captionMatch(b, expected); if (m) return m; }
  return expected.length >= 20 && norm(article.full).includes(expected) ? 'contains' : '';
}
const idsOf = (article, gid) => [...new Set(article.hrefs.map(h => postIdFromHref(h, gid)).filter(Boolean))];
/* tìm bài có chữ khớp caption trên trang đang mở; hover = rê chuột vào mốc giờ khi chưa có mã */
async function scanFeed(page, gid, text, { exclude = [], hover = false } = {}) {
  const arts = await feedArticles(page);
  const hits = arts.filter(a => captionHit(a, text));
  const out = { ids: [], seen: arts.length, matched: hits.length, noId: 0, top: arts.slice(0, 3).map(a => norm(a.full).slice(0, 60)) };
  for (const a of hits) {
    let ids = idsOf(a, gid);
    if (!ids.length && hover) {
      for (const k of a.bare.slice(0, 8)) {
        const el = page.locator(`[data-lcr-feed="${a.i}"] a[data-lcr-a="${k}"]`).first();
        await el.hover({ timeout: 2000, force: true }).catch(() => { });
        await page.waitForTimeout(rint(250, 600));
        const href = await el.evaluate(e => e.getAttribute('href') ? e.href : '').catch(() => '');
        const id = href ? postIdFromHref(href, gid) : '';
        if (id) { ids = [id]; break; }
      }
      await page.mouse.move(rint(5, 60), rint(5, 60)).catch(() => { });
    }
    ids = ids.filter(id => !exclude.includes(id));
    if (!ids.length) out.noId++;
    out.ids.push(...ids);
  }
  out.ids = [...new Set(out.ids)];
  return out;
}
function feedReason(f) {
  if (!f.seen) return 'trang nhóm chưa hiện bài nào (mạng chậm / nhóm sắp xếp lạ)';
  if (!f.matched) return `không thấy bài có chữ giống caption trong ${f.seen} bài đầu nhóm (có thể đang chờ duyệt hoặc bị lọc)`;
  if (f.ids.length > 1) return `thấy ${f.ids.length} bài trùng chữ, không chắc bài nào mới`;
  return 'thấy bài nhưng Facebook chưa gắn mã bài (ảnh / mốc giờ không có link)';
}
/* nghe phản hồi GraphQL lúc bấm Đăng */
function watchSubmit(page) {
  const w = { names: [], hits: [] };
  const h = async res => {
    try {
      if (!/\/api\/graphql\/?/.test(res.url())) return;
      const body = res.request().postData() || '';
      const name = decodeURIComponent((body.match(/(?:^|&)fb_api_req_friendly_name=([^&]+)/) || [])[1] || '');
      if (name) w.names.push(name);
      if (!/(Composer|StoryCreate|CreatePost|PostCreate)/i.test(name) || /(Typeahead|Draft|Mention|Preview|Suggest|Upload|Query$)/i.test(name)) return;
      w.hits.push({ name, status: res.status(), text: (await res.text().catch(() => '')).slice(0, 500000) });
    } catch { }
  };
  page.on('response', h);
  w.stop = () => page.off('response', h);
  return w;
}
function submitResult(w, gid) {
  for (const h of w.hits) {
    const t = h.text.replace(/\\\//g, '/');
    const url = t.match(/facebook\.com\/groups\/([^/"\\]+)\/(?:posts|permalink)\/(\d+)/);
    const id = (url && (url[1].toLowerCase() === String(gid).toLowerCase() || !/^\d+$/.test(url[1])) ? url[2] : '') || (t.match(/"post_id":"(\d+)"/) || [])[1] || '';
    if (id) return { id, name: h.name };
    const err = (t.match(/"(?:description|summary|message)":"([^"]{4,240})"/) || [])[1];
    if (err) { let e = err; try { e = JSON.parse('"' + err + '"'); } catch { } return { error: e, name: h.name }; }
  }
  return {};
}
const netSummary = (w, gid) => ({ calls: [...new Set(w.names)].slice(0, 30), composer: w.hits.map(h => ({ name: h.name, status: h.status, head: h.text.slice(0, 1500) })), result: submitResult(w, gid) });
async function confirmPost(page, gid, text, { oldIds = [], net, pendingReason }) {
  const sent = submitResult(net, gid);
  let f = await scanFeed(page, gid, text, { exclude: oldIds, hover: true });
  const tries = [{ where: 'trang nhóm sau khi đăng', ...f }];
  if (f.ids.length !== 1 || (sent.id && !f.ids.includes(sent.id))) {
    await page.waitForTimeout(rnd(3000, 6000));
    await page.goto(`https://www.facebook.com/groups/${gid}/?sorting_setting=CHRONOLOGICAL`, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => { });
    await page.waitForTimeout(rnd(4000, 7000));
    await checkWarn(page);
    const pend = await pendingReason();
    if (pend) return { status: 'cho_duyet', msg: pend, facebookId: sent.id || '', diag: { net: netSummary(net, gid), tries } };
    f = await scanFeed(page, gid, text, { exclude: oldIds, hover: true });
    tries.push({ where: 'tải lại nhóm (mới nhất trước)', ...f });
  }
  // có mã Facebook trả về thì chỉ tin mã đó (bài trên đầu nhóm mang mã khác = bài cũ / bài người khác); không có mới dùng bài khớp chữ duy nhất
  const pickId = sent.id ? (f.ids.includes(sent.id) ? sent.id : '') : f.ids.length === 1 ? f.ids[0] : '';
  if (pickId) return { status: 'ok', msg: 'Đã xác nhận link bài đăng' + (sent.id === pickId ? ' (khớp mã Facebook trả về)' : ''), link: postLink(gid, pickId), facebookId: pickId };
  if (sent.id && !oldIds.includes(sent.id)) {   // Facebook đã trả mã nhưng chưa thấy trên đầu nhóm → mở thẳng bài để xem
    const v = await openOwnPost(page, gid, sent.id, text);
    tries.push({ where: 'mở thẳng link theo mã Facebook trả về', state: v });
    if (v === 'live') return { status: 'ok', msg: 'Đã xác nhận link bài đăng (mở thẳng theo mã Facebook trả về)', link: postLink(gid, sent.id), facebookId: sent.id };
    if (v === 'pending') return { status: 'cho_duyet', msg: 'Bài đang chờ quản trị viên duyệt (mở thẳng link thấy báo chờ duyệt)', facebookId: sent.id, diag: { net: netSummary(net, gid), tries } };
  }
  const why = sent.id ? `Facebook đã nhận bài (mã ${sent.id}) nhưng chưa thấy bài trong nhóm – có thể đang chờ duyệt / bị lọc`
    : sent.error ? `Facebook báo khi gửi: ${sent.error}` : feedReason(f) + (net.hits.length ? '' : '; không bắt được phản hồi gửi bài của Facebook');
  return { status: 'khong_ro', facebookId: sent.id || '', msg: 'Không có link: ' + why, diag: { net: netSummary(net, gid), tries } };
}
async function openOwnPost(page, gid, id, text) {
  const link = postLink(gid, id); if (!link) return 'none';
  try {
    const res = await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(rnd(3000, 5000));
    await checkWarn(page);
    const body = await bodyText(page);
    if (!res?.ok() || await isGone(page)) return 'hidden';
    if (PENDING_TEXT.test(body) && !(await feedArticles(page, 3)).some(a => captionHit(a, text) && !PENDING_TEXT.test(a.full))) return 'pending';
    return (await feedArticles(page, 3)).some(a => captionHit(a, text)) ? 'live' : 'unknown';
  } catch (e) { if (e.blocked) throw e; return 'error'; }
}
async function findPostLink(page, gid, text, { reload = true, exclude = [] } = {}) {   // giữ cho mã cũ / test
  if (reload) {
    await page.goto(`https://www.facebook.com/groups/${gid}/?sorting_setting=CHRONOLOGICAL`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(rnd(4000, 7000));
  }
  const ex = exclude.map(l => String(l).replace(/\/$/, '').split('/').at(-1));
  const f = await scanFeed(page, gid, text, { exclude: ex, hover: true });
  return f.ids.length === 1 ? postLink(gid, f.ids[0]) : '';
}
/* bình luận vào bài đang mở; có `author` thì bấm "Phản hồi" dưới bình luận của người đó */
async function commentOnPost(page, text, target = null, beforeSend = () => true, reserve = () => true, publication = '', note = {}) {   // note: nhận lý do chưa gửi { why, code }
  const no = (why, code = '') => { note.why = why; note.code = code; return false; };
  await checkWarn(page);
  if (!beforeSend()) return null;
  let box = null, sameComment, found = false;
  const EDIT = 'div[role="textbox"][contenteditable="true"]';
  if (target) {
    if (/[\r\n]/.test(text)) return no('câu trả lời có xuống dòng');
    const selector = target.target === undefined ? '[role="article"]:not(:has([role="article"]))' : `[role="article"][data-lcr-comment="${target.target}"]`;
    // Khi đã đọc được mã, dùng đúng link bình luận. Tên và nội dung có thể nằm ở nhiều span.
    const art = target.id && target.target !== undefined
      ? page.locator(selector)
      : page.locator(selector).filter({ has: page.getByText(target.author, { exact: true }) })
          .filter({ has: page.getByText(target.text, { exact: true }) });
    if (await art.count() !== 1) return no('không tìm thấy đúng 1 khung bình luận của khách (thấy ' + await art.count().catch(() => '?') + ')');
    if (target.id) {
      sameComment = () => art.evaluate((el, id) => [...el.querySelectorAll('a[href]')].some(a => {
        if (a.closest('[role="article"]') !== el) return false;
        const params = new URL(a.href).searchParams;
        return params.get('comment_id') === id && !params.has('reply_comment_id');
      }), target.id, {timeout:1500});
      if (!await sameComment()) return no('khung tìm được không mang đúng mã bình luận của khách');
    }
    const own = art.locator(`:scope :not(${selector} [role="article"] *)`);
    const rep = art.getByRole('button', { name: /^(Phản hồi|Trả lời|Reply)$/i }).and(own).filter({ visible:true });
    if (await rep.count() !== 1) return no('không thấy nút Phản hồi dưới bình luận (thấy ' + await rep.count().catch(() => '?') + ')');
    await replyBox.markBoxes(page);
    await rep.click(); await page.waitForTimeout(rnd(900, 1800));
    box = art.locator(EDIT).and(own).filter({ visible: true });
    // Có bố cục đặt ô ở cạnh bình luận. Chỉ theo liên kết aria-controls của đúng nút vừa bấm.
    if (!await box.count()) {
      const control = await rep.getAttribute('aria-controls', {timeout:1000}).catch(() => '');
      if (/^[\w:-]+$/.test(control || '')) {
        const linked = `[id="${control}"]`;
        box = page.locator(`${EDIT}${linked}, ${linked} ${EDIT}`).filter({ visible:true });
        if (await box.count() !== 1 || !await box.evaluate((el, selector) => {
          const owner = document.querySelector(selector), scope = '[role="dialog"], main, [role="main"]';
          return owner && !el.hasAttribute('data-lcr-comment-box') &&
            el.closest(scope) === owner.closest(scope) && /^(trả lời|phản hồi|reply)/i.test(el.getAttribute('aria-label') || '');
        }, selector)) return no('ô trả lời mở ra không thuộc bình luận của khách');
      } else {
        // Facebook đặt ô ngay dưới bình luận nhưng ngoài khung của nó (v5.72.0).
        box = await replyBox.findReplyBox(page, art, target.author);
        if (!box) return no('bấm Phản hồi nhưng không mở ra ô trả lời');
        found = true;
      }
    }
  } else if (publication) {
    if (!(await page.evaluate(inPageComments, publication)).confirmed) return no('chưa nhận ra đúng khung bài trên trang');
    box = page.locator(`${EDIT}[data-lcr-comment-box]`).filter({ visible: true });
    if (!(await box.count())) {
      const open = page.locator('[data-lcr-open-comment]');
      if (await open.count() !== 1) {
        const missing = await upBlock.surelyNoBox(page, publication);
        await checkWarn(page);
        if (!beforeSend()) return null;
        return missing ? no('bài không có ô bình luận', upBlock.NO_BOX) : no('chưa thấy ô bình luận dưới bài');
      }
      await open.click();
      await page.waitForTimeout(1200);
      if (!(await page.evaluate(inPageComments, publication)).confirmed) return no('bấm bình luận xong thì khung bài đổi');
    }
  } else {
    box = page.locator(`${EDIT}[aria-label^="Viết bình luận"], ${EDIT}[aria-label^="Bình luận"], ${EDIT}[aria-label^="Write a comment"], ${EDIT}[aria-label^="Comment"]`).filter({ visible: true });
  }
  if (await box.count() !== 1) return no('không thấy đúng 1 ô nhập bình luận');
  await box.scrollIntoViewIfNeeded();
  const normalize = value => C.lower(value).replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const prefix = normalize(await box.innerText());
  // Facebook có thể chèn sẵn thẻ tên khách. Giữ nguyên thẻ, tuyệt đối không ghi đè một bản nháp.
  // Ô do lần bấm này mở ra mà chỉ có đúng tên khách thì đó là thẻ tên, dù không mang dấu hiệu của thẻ.
  if (prefix && (!target || prefix !== normalize(target.author) ||
      !(found || await replyBox.isFresh(box) || await box.locator('[contenteditable="false"],a[href]').count()))) return no('ô nhập đang có sẵn chữ khác (bản nháp) – không ghi đè');
  if (prefix) {
    await box.focus();
    await box.press('End');
    // Tên đang bị bôi chọn mà gõ tiếp là mất tên.
    if (!await box.evaluate(() => getSelection().isCollapsed)) return no('không bỏ chọn được thẻ tên khách');
  } else await box.click();
  await page.waitForTimeout(rnd(500, 1200));
  if (target && !await box.evaluate(el => el === document.activeElement || el.contains(document.activeElement))) return no('không đặt được con trỏ vào ô trả lời');
  await humanType(page, prefix ? ' ' + text : text);
  await page.waitForTimeout(rnd(600, 1500));
  if (normalize(await box.innerText()) !== normalize(prefix + ' ' + text)) return no('gõ chữ không khớp');
  if (sameComment && !await sameComment()) return no('trang đổi trong lúc gõ, bình luận của khách không còn đúng chỗ');
  const before = { before: await pageText(page), mine: text };
  if (!beforeSend() || !reserve()) {
    if (!prefix) await box.fill('').catch(() => { });
    return null;
  }
  await box.press('Enter', { timeout: 10000 });
  await page.waitForTimeout(rnd(4000, 8000));
  await checkWarn(page, before);
  return !(await box.count()) || !(await box.innerText({ timeout: 3000 })).trim();
}

/* ===================================================================== */
class PostEngine {
  constructor(db, { recover = true } = {}) {
    this.db = db; this.store = new PostStore(db); this.runners = {};
    this.recovery=new Recovery(this);
    this.timer = setInterval(() => timedJob(db, 'poster.tick', () => this.tick()).catch(e => db.log('warn', 'Lịch đăng: ' + e.message)), 30000); this.timer.unref?.();
    if (recover) this.recoverInterrupted();
  }
  recoverInterrupted() {
    if (this._recovered) return;
    handoff.restore(this);
    this._recovered = true;
  }
  recoveryGap(acc) {
    const s=this.store.settings(), g=gapPlan(s,this.store.doneToday(acc),this.store.limitFor(acc,s));
    return Math.ceil(Math.max(g.mean,g.minGap||0));
  }
  runner(accId) { const acc = this.store.settings().accs.find(a => a.id === accId); if (!acc) throw new Error('Không có acc ' + accId); return (this.runners[accId] ||= new AccountRunner(this, acc)); }

  /* các (món, nhóm) đã xếp trong phiên chưa chạy (mọi acc) → để xếp phiên sau không trùng */
  simFrom(skipIds = []) {
    const sim = { jg: new Map(), g: new Map() };
    for (const p of this.store.x.prepare(`SELECT id, acc, at, tasks, done FROM pplan WHERE status IN ('cho', 'dang') AND userDel = 0 AND hiddenAt = 0`).all()) {
      if (skipIds.includes(p.id)) continue;
      let ts = []; try { ts = JSON.parse(p.tasks || '[]'); } catch { }
      for (let i=0;i<ts.length;i++) this.reservePlanSlot(sim, p.acc, ts[i], p.at, i<(p.done||0));
    }
    return sim;
  }
  reservePlanSlot(sim, acc, task, at, counted=false) {
    sim.gd ||= new Map(); sim.gj ||= new Map();
    { const k = task.gid + '|' + dayKey(at); if (!sim.gj.has(k)) sim.gj.set(k, []); sim.gj.get(k).push(task.jobId); }
    for (const [map, key] of [[sim.jg, task.jobId + '|' + task.gid], [sim.g, acc + '|' + task.gid], [sim.gd, task.gid]]) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(at);
    }
    if (!counted) consignMix.reserve(sim,dayKey(at),at,task.jobId,this.store.consignDir(task.jobId));
  }
  *manualSlots(date, s, now, jobs, occupied) {
    const st = this.store, day = dayKey(date);
    for (const j of jobs) {
      if (j.timeMode !== 'manual' || !j.days.includes(date.getDay()) || st.stockIssue(j)) continue;
      const acc = st.accFor(j, s);
      if (!acc) continue;
      for (const time of j.times) {
        const at = new Date(date).setHours(0, toMin(time), 0, 0);
        if (at < now - s.lateMin * 60e3 || occupied.has(j.id + '|' + day + ' ' + time)) continue;
        yield { job: j, acc, at };
      }
    }
  }
  manualDemand(date, s, now = Date.now()) {
    const st = this.store, demand = new Map();
    const rows = st.x.prepare("SELECT jobId, slot FROM prun WHERE kind = 'lich' AND slot LIKE ?").all(dayKey(date) + ' %');
    const occupied = new Set(rows.map(r => r.jobId + '|' + r.slot));
    for (const { job, acc, at } of this.manualSlots(date, s, now, st.jobs(), occupied)) {
      demand.set(acc, (demand.get(acc) || 0) + st.dueGroups(job, acc, s, at).length);
    }
    return demand;
  }
  plannedSends(day) {
    return this.store.x.prepare(`SELECT acc, SUM(CASE WHEN status = 'dang' THEN MAX(0, size - done) ELSE size END) n
      FROM pplan WHERE day = ? AND hiddenAt = 0 AND userDel = 0 AND status IN ('cho', 'dang') GROUP BY acc`).all(day);
  }
  dailyPlan(date = new Date()) {
    const st = this.store, s = st.settings(), now = date.getTime(), day = dayKey(date);
    const start = new Date(date); start.setHours(0, 0, 0, 0);
    const tomorrow = new Date(start); tomorrow.setDate(start.getDate() + 1);
    const horizon = new Date(start); horizon.setDate(start.getDate() + 8);
    const graceFrom = now - s.lateMin * 60e3;
    const accounts = new Map(s.accs.map(a => [a.id, { sent: 0, auto: 0, manual: 0, nextAt: 0, target: st.targetOf(a.id, s), limit: st.limitFor(a.id, s, start.getTime() + 12 * H) }]));
    const totals = { sent: 0, auto: 0, manual: 0 };
    let refreshAt = 0;
    const refreshAfter = t => { if (t > now && (!refreshAt || t < refreshAt)) refreshAt = t; };
    const count = (acc, field, n) => {
      totals[field] += n;
      const row = accounts.get(acc);
      if (row) row[field] += n;
    };
    const next = (acc, at) => {
      const row = accounts.get(acc);
      if (row && (!row.nextAt || at < row.nextAt)) row.nextAt = at;
    };
    for (const r of st.statement('calendarSent', `SELECT acc, COUNT(*) n FROM pact
      WHERE kind = 'post' AND t >= ? AND t < ? GROUP BY acc`).all(start.getTime(), tomorrow.getTime())) {
      count(r.acc, 'sent', r.n);
    }
    const findPlans = st.statement('calendarPlans', `SELECT p.id, p.at, p.day, p.status, p.size, p.done, r.total
      FROM pplan p LEFT JOIN prun r ON r.id = p.runId
      WHERE p.acc = ? AND p.day >= ? AND p.hiddenAt = 0 AND p.userDel = 0 AND p.status IN ('cho', 'dang')
      ORDER BY p.at`);
    for (const a of s.accs) {
      refreshAfter(Number(s.pausedUntil[a.id]));
      const queued = new Set((this.runners[a.id]?.queue || []).filter(q => q.kind === 'plan').map(q => q.id));
      for (const p of findPlans.all(a.id, day)) {
        const waiting = p.status === 'cho' && (p.at >= graceFrom || queued.has(p.id));
        if (p.day === day) {
          const n = p.status === 'dang' ? Math.max(0, (p.total ?? p.size) - p.done) : waiting ? p.size : 0;
          count(a.id, 'auto', n);
        }
        if (waiting && p.size > 0) {
          next(a.id, p.at);
          if (p.day === day && !queued.has(p.id)) refreshAfter(p.at + s.lateMin * 60e3 + 1);
        }
      }
    }
    const jobs = st.jobs().filter(j => !st.stockIssue(j));
    const manualJobs = jobs.filter(j => j.timeMode === 'manual');
    if (manualJobs.length) {
      const runs = st.statement('calendarManualRuns', `SELECT jobId, slot, acc, status, hiddenAt, total, ok, pending, uncertain, fail
        FROM prun WHERE kind = 'lich' AND slot >= ? AND slot < ?`).all(day + ' ', dayKey(horizon) + ' ');
      const occupied = new Set(runs.map(r => r.jobId + '|' + r.slot));
      const byId = new Map(manualJobs.map(j => [j.id, j]));
      for (const r of runs) {
        if (r.hiddenAt || !['cho', 'dang'].includes(r.status) || !r.slot.startsWith(day + ' ')) continue;
        const at = new Date(r.slot.replace(' ', 'T')).getTime();
        const job = byId.get(r.jobId);
        const n = r.status === 'dang' ? Math.max(0, r.total - r.ok - r.pending - r.uncertain - r.fail)
          : job ? st.dueGroups(job, r.acc, s, now).length : 0;
        count(r.acc, 'manual', n);
        if (r.status === 'cho' && n > 0) next(r.acc, at);
      }
      for (const d = new Date(start); d < horizon; d.setDate(d.getDate() + 1)) {
        if (d >= tomorrow && [...accounts.values()].every(row => row.nextAt && row.nextAt < d.getTime())) break;
        for (const { job, acc, at } of this.manualSlots(d, s, now, manualJobs, occupied)) {
          const row = accounts.get(acc), today = d < tomorrow;
          if (!row || (!today && row.nextAt && row.nextAt <= at)) continue;
          const n = st.dueGroups(job, acc, s, at).length;
          if (today) {
            count(acc, 'manual', n);
            if (n > 0) refreshAfter(at + s.lateMin * 60e3 + 1);
          }
          if (n > 0) next(acc, at);
        }
      }
    }
    const assigned = new Set(jobs.map(j => st.accFor(j, s)));
    const assignedCapacity = s.accs.filter(a => assigned.has(a.id)).reduce((n, a) => n + st.limitFor(a.id, s), 0);
    return { day, target: s.dailyTarget, ...totals, assignedCapacity, refreshAt, byAcc: Object.fromEntries(accounts) };
  }
  /* v5.32.1: vì sao từng acc chưa đủ mục tiêu hôm nay – lượt bị bỏ vì app không chạy lúc tới giờ + lý do của planReport.
     Lưu tạm 10 phút / tới lần xếp lại kế tiếp để không làm chậm màn Lịch. */
  shortNotes(date = new Date()) {
    const day = dayKey(date), key = day + '|' + (this._lastReplan || 0) + '|' + Math.floor(Date.now() / 600e3);
    if (this._notes?.key === key) return this._notes.value;
    const missed = new Map(this.store.x.prepare(`SELECT acc, SUM(size) n FROM pplan WHERE day = ? AND status = 'bo' AND msg = 'Quá giờ' GROUP BY acc`).all(day).map(r => [r.acc, r.n]));
    let report = { accs: [] };
    try { report = this.store.withPlanContext(() => this.planReport(date)); } catch (e) { this.db.log('warn', 'Lịch: không tính được lý do thiếu lượt: ' + e.message); }
    const value = {};
    for (const a of report.accs) value[a.acc] = { missed: missed.get(a.acc) || 0, why: a.why, dueLeft: a.dueLeft };
    for (const [acc, n] of missed) value[acc] ||= { missed: n, why: '', dueLeft: 0 };
    this._notes = { key, value };
    return value;
  }
  /* giờ bận của acc trong 1 ngày: lượt giờ em chọn + phiên đã khoá / đang chạy (phút trong ngày) */
  busyOf(acc, date, s, keep = []) {
    const st = this.store, dow = date.getDay(), out = [], dk = dayKey(date);
    const omitted = this.hiddenSlots(dk);
    for (const j of st.jobs()) {
      if (!j.active || j.status === 'daban' || j.timeMode !== 'manual' || !j.days.includes(dow) || (st.accFor(j, s) || j.acc) !== acc) continue;
      const n = st.groupsOf(j, s).length;
      for (const t of j.times) if (!omitted.has(j.id + '|' + dk + ' ' + t)) out.push([toMin(t), toMin(t) + estMin(n, s)]);
    }
    for (const p of keep) { const d = new Date(p.at), m = d.getHours() * 60 + d.getMinutes(); out.push([m, m + estMin(p.size, s)]); }
    return out;
  }
  /* xếp các phiên tự xếp cho 1 acc trong 1 ngày (hôm nay hoặc ngày tới):
     số nhóm = mức tối đa ngày đó − đã đăng − phiên giữ lại; giờ bắt đầu bốc theo giờ khách hay hỏi, né giờ bận;
     mỗi phiên CHỐT LUÔN món → nhóm (tính trước các phiên khác chưa chạy) để Long xem / bỏ / dời trên lịch */
  planDay(acc, date = new Date(), limit = Infinity, opts = {}) {
    return this.planning(() => this.makePlanDay(acc, date, limit, opts), false);
  }
  makePlanDay(acc, date, limit, { fresh = false, prev = null } = {}) {
    const st = this.store, s = st.settings(), x = st.x, day = dayKey(date), now = new Date();
    const isToday = day === dayKey(now); if (!isToday && date < now) return [];
    // v4.3: giữ giờ các phiên cũ (chỉ em bấm "Xếp lại" mới bốc giờ mới)
    const oldRows = fresh ? [] : (prev || x.prepare(`SELECT at, size FROM pplan WHERE acc = ? AND day = ? AND status = 'cho' AND locked = 0 AND userDel = 0 AND at > ?`).all(acc, day, now.getTime())).slice().sort((a, b) => a.at - b.at);
    const oldAt = oldRows.map(r => r.at);
    const d0 = new Date(date); d0.setHours(0, 0, 0, 0);
    const minNow = isToday ? now.getHours() * 60 + now.getMinutes() : 0;
    const from = Math.max(s.win[0], isToday ? minNow + 2 : 0), to = s.win[1] - 20;
    x.prepare(`DELETE FROM pplan WHERE acc = ? AND day = ? AND status = 'cho' AND locked = 0 AND userDel = 0 AND at > ?`).run(acc, day, now.getTime());
    const pu = Number(s.pausedUntil[acc] || 0);
    if (pu > d0.getTime() + to * 60e3) return [];
    let fromP = from; if (pu > d0.getTime()) fromP = Math.max(from, Math.ceil((pu - d0.getTime()) / 60e3) + 5);   // acc đang nghỉ → xếp sau giờ hết nghỉ
    if (to - fromP < 20) return [];
    const keep = x.prepare(`SELECT * FROM pplan WHERE acc = ? AND day = ? AND (status IN ('cho', 'dang') OR userDel = 1)`).all(acc, day);
    // lượt "giờ em chọn" còn lại trong ngày cũng ăn vào mức tối đa/ngày → phiên tự xếp chỉ lấy phần còn lại
    const manual = this.manualDemand(d0, s, now.getTime());
    const used = (isToday ? st.doneToday(acc) : 0) + keep.reduce((a, p) => a + Math.max(0, p.size - (p.done || 0)), 0) + (manual.get(acc) || 0);
    const reserved = s.dailyTarget ? this.plannedSends(day).reduce((n, p) => n + p.n, 0) +
      [...manual.values()].reduce((n, v) => n + v, 0) + (isToday ? st.sentOn(d0) : 0) : 0;
    const cap = st.limitFor(acc, s, d0.getTime() + 12 * H);
    let N = Math.min(cap - used, s.dailyTarget ? s.dailyTarget - reserved : Infinity, limit);
    if (N <= 0) return [];
    // Tài khoản ít hàng nhà dễ dùng hết nhóm ngay buổi sáng. Rải các
    // phiên còn xếp được ra cả ngày để chia chỗ ký gửi cùng tài khoản khác.
    const assigned=st.jobs().filter(j=>j.timeMode==='auto' && !st.stockIssue(j) && st.accFor(j,s)===acc);
    let spreadConsign=false;
    if(assigned.some(j=>j.kind==='kygui')) {
      const known=this.simFrom();
      const own=assigned.filter(j=>j.kind!=='kygui').reduce((n,j)=>n+st.dueGroups(j,acc,s,+d0+to*60000,known).length,0);
      if(own>0 && own*8/7<N) {
        N=Math.ceil(own*8/7);
        spreadConsign=true;
      }
    }
    // bỏ những phút bận (giờ em chọn + phiên giữ lại) khỏi chỗ được bốc
    const busy = this.busyOf(acc, d0, s, keep.filter(p => !p.userDel));
    const sizes = []; for (const r of oldRows) { if (N <= 0) break; const k = Math.min(N, r.size || rint(6, 10)); sizes.push(k); N -= k; }   // giữ cỡ phiên cũ
    while (N > 0) { const k = Math.min(N, rint(6, 10)); sizes.push(k); N -= k; }
    const w = st.hourWeights(); const mins = [];
    // v4.3.22: bỏ các giờ vắng ở đầu khung (trọng số < 45% giờ đông nhất, vd 6–7h sáng) – không dồn lượt vào lúc ít người lướt
    const wmax = Math.max(...w.slice(Math.floor(fromP / 60), Math.floor(to / 60) + 1), 0);
    let fromW = fromP; while (s.peakFocus && fromW < to - 180 && wmax && (w[Math.floor(fromW / 60)] || 0) < 0.45 * wmax) fromW = (Math.floor(fromW / 60) + 1) * 60;
    for (let m = fromW; m <= to; m++) if (!busy.some(([a, b]) => m >= a - 10 && m < b + 10)) mins.push(m);
    if (!mins.length) return [];
    // v4.3: cần bao nhiêu phút cho cả ngày (có tính chậm dần) – gần kín khung giờ thì xếp KHÍT nối tiếp nhau
    let doneAt = used; const need = sizes.reduce((n, k) => { const m = estRun(k, s, doneAt, cap) + 18; doneAt += k; return n + m; }, 0);
    const tight = need > mins.length * 0.6;
    const wt = mins.map(m => (w[Math.floor(m / 60) % 24] || 0) + 1e-6); const tot = wt.reduce((a, b) => a + b, 0);
    const draw = () => { let r = Math.random() * tot; for (let i = 0; i < mins.length; i++) { r -= wt[i]; if (r <= 0) return mins[i]; } return mins[mins.length - 1]; };
    const oldMin = oldAt.map(t => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); }).filter(m => m >= fromP && m <= to);
    // v4.3.22: rải phiên theo giờ đông (phân vị của trọng số giờ) thay vì dồn từ đầu khung giờ / bốc ngẫu nhiên.
    // Phiên thứ i đặt ở chỗ cộng dồn trọng số đạt (i+0.5)/n → giờ đông nhận nhiều phiên hơn. Thiếu chỗ thì vòng dưới tự kéo sớm lại cho đủ.
    const cum = []; { let c = 0; for (const x of wt) { c += x; cum.push(c); } }
    const quant = f => { const goal = f * tot; let lo = 0, hi = cum.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < goal) lo = mid + 1; else hi = mid; } return mins[lo]; };
    const spread = sizes.map((_, i) => Math.round(quant((i + 0.5) / sizes.length) + rint(-12, 12)));
    const starts = (!s.peakFocus ? (tight ? sizes.map(() => fromP) : sizes.map(() => draw())) : spread).map((m, i) => i < oldMin.length ? oldMin[i] : Math.max(mins[0] ?? fromP, Math.min(to, m))).sort((a, b) => a - b);
    if(spreadConsign && starts.length>1) {
      const end=to-Math.ceil(estRun(sizes.at(-1),s,used,cap));
      for(let i=0;i<starts.length;i++) starts[i]=Math.round(fromP+(end-fromP)*i/(starts.length-1));
    }
    const oldExact = new Map(oldAt.map(t => { const d = new Date(t); return [d.getHours() * 60 + d.getMinutes(), t]; }));
    // Chọn một lần để dự trù đúng khoảng nghỉ thực tế, kể cả khi giờ bắt đầu
    // rơi sát cuối ngày. Tính từ cuối lên để không duyệt lại cả đuôi cho từng phiên.
    const rests = sizes.map((_, i) => {
      if (i === sizes.length - 1) return 0;
      if (oldExact.has(starts[i + 1])) return 8;
      return tight ? rint(8, 18) : rint(12, 30);
    });
    const minutesLeft = [];
    let before = used + sizes.reduce((total, size) => total + size, 0);
    for (let i = sizes.length - 1; i >= 0; i--) {
      before -= sizes[i];
      const duration = Math.ceil(estRun(sizes[i], s, before, cap) * 1.1);
      minutesLeft[i] = duration + rests[i] + (minutesLeft[i + 1] || 0);
    }
    let doneSoFar = used;
    const sim = this.simFrom();
    sim.budget = sizes.reduce((a,b)=>a+b,0);
    sim.omitted = new Set();
    for (const p of keep.filter(p => p.userDel)) {
      let tasks = []; try { tasks = JSON.parse(p.tasks || '[]'); } catch { }
      for (const t of tasks) sim.omitted.add(t.jobId + '|' + t.gid);
    }
    const ins = x.prepare(`INSERT INTO pplan (acc, day, at, size, tasks) VALUES (?, ?, ?, ?, ?)`);
    const plan = []; let free = mins[0] ?? fromP, carry = 0;
    for (let i = 0; i < sizes.length; i++) {
      const earliest = s.peakFocus ? Math.max(free, starts[i] - 90) : free;
      let at = Math.max(earliest, Math.min(starts[i], to - minutesLeft[i]));
      const queued = sizes[i] + carry;
      const length = estRun(sizes[i], s, doneSoFar, cap);
      const overlapsAt = start => busy.filter(([a, b]) => start + length >= a - 10 && start < b + 10);
      let overlaps = overlapsAt(at);
      // Thử lùi vừa đủ trước giờ bận để tránh đẩy mất phiên sau. Chừa cả phút
      // chạm mốc đệm vì giờ bắt đầu còn được cộng thêm 0–59 giây.
      let earlier = at;
      while (overlaps.length && earlier >= earliest) {
        earlier = Math.min(...overlaps.map(([a]) => a - 10 - length - 1));
        overlaps = overlapsAt(earlier);
      }
      if (earlier >= earliest) at = earlier;
      else overlaps = overlapsAt(at);
      while (overlaps.length) {
        at = Math.max(...overlaps.map(([, b]) => b + 10));
        overlaps = overlapsAt(at);
      }
      if (at > to) break;
      const t = oldExact.has(at) ? new Date(oldExact.get(at)) : new Date(d0); if (!oldExact.has(at)) t.setHours(Math.floor(at / 60), at % 60, rint(0, 59), 0);
      const want = Math.min(queued, sizes[i] + Math.min(2, carry));
      const tasks = st.dueTasks(acc, s, t.getTime(), sim).slice(0, want).map(({ j, g }) => ({ jobId: j.id, title: j.title, gid: g.gid, url: g.url, name: g.name || '' }));
      while (tasks.length && (at + estRun(tasks.length, s, doneSoFar, cap) >= s.win[1] || busy.some(([a, b]) => at + estRun(tasks.length, s, doneSoFar, cap) >= a - 10 && at < b + 10))) tasks.pop();
      sim.budget -= tasks.length;
      carry = queued - tasks.length;
      if (!tasks.length) continue;
      for (const tk of tasks) this.reservePlanSlot(sim, acc, tk, t.getTime());
      ins.run(acc, day, t.getTime(), tasks.length, JSON.stringify(tasks)); plan.push({ at, size: tasks.length });
      free = at + Math.round(estRun(tasks.length, s, doneSoFar, cap) * 1.1) + rests[i];
      doneSoFar += tasks.length;
    }
    return plan;
  }
  /* xếp lại hôm nay + 2 ngày tới (phiên Long đã khoá / dời / bỏ thì giữ nguyên) */
  planning(work, replan = true) {
    if (this._planning) return work();
    const x = this.store.x, start = performance.now();
    x.exec('SAVEPOINT post_planning');
    this._planning = true;
    try {
      const result = this.store.withPlanContext(work);
      x.exec('RELEASE post_planning');
      if (replan) this._lastReplan = Date.now();
      return result;
    } catch (error) {
      x.exec('ROLLBACK TO post_planning; RELEASE post_planning');
      throw error;
    } finally {
      this._planning = false;
      const ms = Math.round(performance.now() - start);
      if (ms > 300) this.db.log('warn', `Lịch: xếp lại mất ${ms} ms`);
    }
  }
  planAhead(acc, opts = {}) {
    return this.planning(() => {
      const d = new Date();
      for (let k = 0; k < PLAN_DAYS; k++) {
        const t = new Date(d); t.setDate(d.getDate() + k);
        if (k) t.setHours(0, 0, 0, 0);
        this.planDay(acc, k ? t : d, Infinity, opts);
      }
    });
  }
  /* fresh = true: Long bấm Xếp lại hoặc lưu mục tiêu để bốc giờ mới. */
  replan(acc, { fresh = false, preserveVolume = false } = {}) {
    const result = this.planning(() => {
      if (acc) return this.planAhead(acc, { fresh });
      const st = this.store, s = st.settings(), now = new Date(), last = new Date(now);
      last.setDate(last.getDate() + PLAN_DAYS - 1);
      const prevAt = new Map();
      for (const r of st.x.prepare(`SELECT acc, day, at, size FROM pplan WHERE day BETWEEN ? AND ? AND status = 'cho' AND locked = 0 AND userDel = 0 AND at > ?`).all(dayKey(now), dayKey(last), now.getTime()))
        prevAt.set(r.acc + '|' + r.day, [...(prevAt.get(r.acc + '|' + r.day) || []), r]);
      this._prev = fresh ? null : prevAt;
      try {
        st.x.prepare(`DELETE FROM pplan WHERE day BETWEEN ? AND ? AND status = 'cho' AND locked = 0 AND userDel = 0 AND at > ?`)
          .run(dayKey(now), dayKey(last), now.getTime());
        for (let k = 0; k < PLAN_DAYS; k++) {
          const date = new Date(now); date.setDate(date.getDate() + k); date.setHours(0, 0, 0, 0);
          // Nâng cấp chỉ chia lại số lượt chưa chạy. Không cộng lượt ký gửi lên lịch có sẵn.
          const previous=s.accs.flatMap(a=>prevAt.get(a.id+'|'+dayKey(date))||[]);
          const maxNew=preserveVolume && previous.length ? previous.reduce((n,p)=>n+p.size,0) : Infinity;
          this.planAccounts(date, s, maxNew);
        }
        return this.planReport(now);
      } finally { this._prev = null; }
    });
    if (!acc) this._pendingReplan = null;
    else if (this._pendingReplan?.accounts.delete(acc) && !this._pendingReplan.accounts.size) this._pendingReplan = null;
    return result;
  }
  /* v4.3: chia mục tiêu chung cho các acc theo việc tới hạn: acc ít việc xếp trước, phần dư chảy sang acc nhiều việc */
  planAccounts(date, s = this.store.settings(), maxNew=Infinity) {
    this.allocateAccounts(date,s,maxNew);
    consignMix.balance(this,dayKey(date),dayKey(Date.now()),s);
  }
  allocateAccounts(date,s,maxNew) {
    const st = this.store, mid = new Date(date); mid.setHours(12, 0, 0, 0);
    const live = s.accs.filter(a => !st.paused(a.id, s) || Number(s.pausedUntil[a.id]) < mid.getTime() + 12 * H);
    const sim = this.simFrom();
    const due = new Map(live.map(a => [a.id, st.dueTasks(a.id, s, mid.getTime(), sim).length]));
    // Giữ chỗ cho tài khoản có ký gửi trước khi các nhóm chung đạt trần.
    const eligible=st.jobs().filter(j=>j.timeMode==='auto' && !st.stockIssue(j));
    const kg = new Set(eligible.filter(j=>j.kind==='kygui').map(j=>st.accFor(j,s)));
    const own = new Set(eligible.filter(j=>j.kind!=='kygui').map(j=>st.accFor(j,s)));
    // Tài khoản chỉ có hàng ký gửi cần đợi có ngân sách từ lượt hàng nhà.
    const rank = a=>kg.has(a.id) ? (own.has(a.id)?-1:1) : 0;
    const order = live.slice().sort((a,b)=>rank(a)-rank(b) || due.get(a.id)-due.get(b.id));
    const po = a => ({ fresh: !this._prev, prev: this._prev ? this._prev.get(a + '|' + dayKey(date)) || [] : null });
    const allocate=(a,limit)=>{
      const plan=this.planDay(a,date,Math.min(limit,maxNew),po(a));
      if(Number.isFinite(maxNew))maxNew-=plan.reduce((n,p)=>n+p.size,0);
    };
    if (!s.dailyTarget) { for (const a of order) allocate(a.id,Infinity); return; }
    const day = dayKey(date), isToday = day === dayKey(new Date()), manual = this.manualDemand(date, s);
    const load = acc => (this.plannedSends(day).find(p => p.acc === acc)?.n || 0) + (manual.get(acc) || 0) + (isToday ? st.doneToday(acc) : 0);
    for (let i = 0; i < order.length; i++) {
      // phần chia đều tính cả việc acc đã có (phiên khoá, giờ em chọn, đã gửi) → acc đã nhiều việc nhận ít hơn
      const rest = order.slice(i), pool = Math.max(0, s.dailyTarget - this.dayTotal(date)) + rest.reduce((n, a) => n + load(a.id), 0);
      const share = Math.max(0, Math.ceil(pool / rest.length) - load(order[i].id));
      allocate(order[i].id,share);
    }
  }
  dayTotal(date) {
    const day = dayKey(date), isToday = day === dayKey(new Date());
    return this.plannedSends(day).reduce((n, p) => n + p.n, 0) + [...this.manualDemand(date, this.store.settings()).values()].reduce((n, v) => n + v, 0)
      + (isToday ? this.store.sentOn(date) : 0);
  }
  /* "mục tiêu X → xếp được Y, thiếu Z vì …" cho hôm nay */
  planReport(date = new Date()) {
    const st = this.store, s = st.settings(), day = dayKey(date), total = this.dayTotal(date), out = { target: s.dailyTarget, planned: total, short: 0, reasons: [], accs: [] };
    const sim = this.simFrom();
    const manual = this.manualDemand(date, s);
    const planned = new Map(this.plannedSends(day).map(row => [row.acc, row.n]));
    const today = day === dayKey(new Date());
    const noon = new Date(date).setHours(12, 0, 0, 0);
    const end = new Date(date).setHours(0, s.win[1] - 1, 0, 0);
    for (const a of s.accs) {
      const n = (planned.get(a.id) || 0) + (manual.get(a.id) || 0) + (today ? st.doneToday(a.id) : 0);
      const cap = st.limitFor(a.id, s, noon), target = st.targetOf(a.id, s);
      const left = st.dueTasks(a.id, s, end, sim).length;
      const why = s.pausedUntil[a.id] >= end ? 'đang tạm nghỉ' : n >= cap && accEase.step(st.x, a.id, s, noon)?.limit === cap ? `vừa hết nghỉ nên chạy nhẹ, tối đa ${cap} nhóm` : n >= cap ? (target && cap >= target ? `đủ mục tiêu ${target} nhóm/ngày` : `đủ mức an toàn ${cap} nhóm/ngày`) : !left ? 'hết nhóm tới hạn (món + nhóm vừa đăng chưa đủ 24–36 giờ, hoặc acc không có món)' : 'hết chỗ trong khung giờ còn lại';
      out.accs.push({ acc: a.id, name: a.name, planned: n, cap, target, dueLeft: left, why });
    }
    if (s.dailyTarget && total < s.dailyTarget) {
      out.short = s.dailyTarget - total;
      out.reasons = out.accs.map(a => `${a.name}: ${a.planned} – ${a.why}`);
    }
    return out;
  }

  /* món đang có phiên chạy / chờ chạy: không đổi caption giữa chừng */
  busyJobIds() {
    const ids = new Set(), x = this.store.x;
    for (const r of x.prepare("SELECT jobId FROM prun WHERE status IN ('cho','dang')").all()) ids.add(r.jobId);
    for (const p of x.prepare("SELECT tasks FROM pplan WHERE status = 'dang'").all()) { try { for (const t of JSON.parse(p.tasks || '[]')) ids.add(t.jobId); } catch { } }
    for (const r of Object.values(this.runners)) { if (r.cur?.jobId) ids.add(r.cur.jobId); for (const q of r.queue || []) if (q.jobId) ids.add(q.jobId); }
    return ids;
  }
  async tick(now = new Date()) {
    if (this.draining) return; // Giữ các phiên đã nhận, không lấy thêm việc trước khi thoát.
    const st = this.store, s = st.settings(), x = st.x;
    if (Date.now() > (this._expireAt || 0)) {
      this._expireAt = Date.now() + 30 * 60e3;
      if (st.expireReviews() && s.on) this.markReplan();
    }
    if (Date.now() > (this._priceSyncAt || 0)) {   // v5.32.4: giá Kho đổi → caption tự theo (10 phút / lần)
      this._priceSyncAt = Date.now() + 10 * 60e3;
      try { st.syncCaptionPrices(this.busyJobIds()); } catch (e) { this.db.log('warn', 'Đồng bộ giá caption: ' + e.message); }
    }
    if (Date.now() > (this._poolAt || 0)) {
      this._poolAt = Date.now() + 6 * H;
      groupPool.refresh(st, this.askAI || (() => Promise.reject(new Error('Chưa có AI')))).then(changed => { if (changed) this.markReplan(); })
        .catch(e => this.db.log('warn', 'Xếp nhóm đăng bài: ' + e.message));
    }
    if (!s.on) return;
    const day = dayKey(now), m = now.getHours() * 60 + now.getMinutes();
    // 1) giờ Long chọn
    for (const j of st.jobs()) {
      if (j.timeMode !== 'manual' || st.stockIssue(j)) continue;
      const acc = st.accFor(j, s); if (!acc) continue;
      if (this.runners[acc]?.hold) continue;
      for (const t of j.times) {
        const [h, mi] = t.split(':').map(Number); const at = new Date(now); at.setHours(h, mi, 0, 0);
        if (!j.days.includes(at.getDay())) continue;
        const late = now - at; if (late < 0) continue;
        const slot = dayKey(at) + ' ' + t;
        if (x.prepare(`SELECT id FROM prun WHERE jobId = ? AND slot = ? AND kind = 'lich'`).get(j.id, slot)) continue;
        if (late > s.lateMin * 60e3) { if (late < 6 * H) x.prepare(`INSERT OR IGNORE INTO prun (jobId, acc, slot, kind, status, msg, createdAt) VALUES (?, ?, ?, 'lich', 'lo', 'Máy tắt / app không chạy lúc tới giờ', ?)`).run(j.id, acc, slot, Date.now()); continue; }
        this.enqueueRun(j, acc, 'lich', slot);
      }
    }
    // 2) giờ tự xếp: mỗi acc có kế hoạch cho hôm nay
    this.flushReplan(Date.now(), s);
    if(st.jobs().some(j=>j.kind==='kygui' && j.active && j.timeMode==='auto')){
      for(let k=0;k<PLAN_DAYS;k++){
        const date=new Date(now);
        date.setDate(date.getDate()+k);
        date.setHours(0,0,0,0);
        if(!x.prepare('SELECT 1 FROM pplan WHERE day=? LIMIT 1').get(dayKey(date)))
          this.planning(()=>this.planAccounts(date,s),false);
      }
    }
    this.checkHealth(s);
    // phiên ngày trước chưa chạy: đóng lại, không để giữ chỗ nhóm của hôm nay
    x.prepare(`UPDATE pplan SET status = 'bo', msg = 'Quá giờ' WHERE status = 'cho' AND day < ?
      AND NOT EXISTS (SELECT 1 FROM preshift w WHERE w.kind = 'plan' AND w.ref = pplan.id)`).run(day);
    for (const a of s.accs) {
      let missed = 0, lost = 0;
      // acc vừa hết nghỉ (Facebook cảnh báo): xếp lại, vì lúc đang nghỉ món đã chuyển sang acc khác
      if (st.paused(a.id, s)) (this._resting ||= new Set()).add(a.id);
      else if (this._resting?.delete(a.id)) this.markReplan();
      for (let k = 0; k < PLAN_DAYS; k++) {   // ngày nào chưa xếp thì xếp (sang ngày mới tự có thêm ngày thứ 3)
        const t = new Date(now); t.setDate(now.getDate() + k); if (k) t.setHours(0, 0, 0, 0);
        if (!x.prepare(`SELECT COUNT(*) n FROM pplan WHERE acc = ? AND day = ?`).get(a.id, dayKey(t)).n) this.planDay(a.id, k ? t : now);
      }
      if (this.runners[a.id]?.hold || m < s.win[0] - 30) continue;
      for (const p of x.prepare(`SELECT * FROM pplan WHERE acc = ? AND day = ? AND status = 'cho' AND userDel = 0 AND hiddenAt = 0 AND at <= ?`).all(a.id, day, now.getTime())) {
        if (this.runners[a.id]?.queue.some(q => q.kind === 'plan' && q.id === p.id)) continue;
        if (now - p.at > s.lateMin * 60e3) { x.prepare(`UPDATE pplan SET status = 'bo', msg = 'Quá giờ' WHERE id = ?`).run(p.id); missed++; lost += p.size; continue; }
        this.runner(a.id).enqueue({ kind: 'plan', id: p.id });
      }
      if (missed) {
        this.db.log('warn', `Đăng bài · ${a.name}: bỏ ${missed} phiên (${lost} nhóm) vì trễ quá ${s.lateMin} phút (app tắt, máy ngủ hoặc tài khoản tạm dừng). Đang xếp lại phần còn lại của hôm nay trong mức an toàn.`);
        this.markReplan();
      }
    }
    // 3) lúc rảnh: ưu tiên giờ riêng của bình luận đầu, các lượt đọc vẫn theo nhịp bảo trì.
    if (Date.now() > (this._radarAt || 0)) {   // v4.3: bài Radar quét được → xác nhận lượt gửi
      this._radarAt = Date.now() + 3 * 60e3;
      try { const n = st.matchRadar(); if (n) { this.db.log('info', `Đăng bài: Radar xác nhận ${n} lượt gửi đã lên (có link)`); this.markReplan(undefined, { radar: true }); } } catch (e) { this.db.log('warn', 'Khớp bài Radar lỗi: ' + e.message); }
    }
    for (const a of s.accs) {
      if (this.draining) return; // Có thể đã nhận lệnh tắt trong lúc chờ r.close().
      const r = this.runner(a.id);
      if (r.hold) continue;
      const time = Date.now();
      const freed = postProbe.tick(this, r, s, time);
      if (freed) toast(`LC Radar – ${a.name} chạy lại`, freed);
      if (!r.busy && !r.queue.length && time >= r.nextMaint) {
        r.nextMaint = time + rnd(12, 30) * 60e3;
        r.enqueue({ kind: 'maint', id: 0 });
      } else if (!r.busy && !r.queue.length && s.firstOn && time >= r.nextFirstCheck && m >= s.win[0] && m <= s.win[1]
        && !r.paused() && st.readyFirst(a.id, s, time).length) {
        r.nextFirstCheck = time + 60e3;
        r.enqueue({ kind: 'maint', id: 0, firstOnly: true });
      }
      if (!r.busy && !r.queue.length && m >= s.win[0] && m <= s.win[1] && !r.paused()) {
        const due = autoReview.nextVisit(st, a.id, s, time, r);
        if (due && due.at <= time) r.enqueue({ kind: 'review', id: due.id });
      }
      postExpire.tick(this, r, s, time);
      // Chrome rảnh lâu → đóng cho nhẹ máy
      if (r.ctx && !r.busy && !r.queue.length && Date.now() - r.lastUse > (s.winMode === 'hien' || r.winShown ? 15 : 60) * 60e3) await r.close();   // cửa sổ ẩn thì giữ lâu hơn → ít lần mở lại (mỗi lần mở Chrome có thể giành con trỏ 1 chút)
    }
  }
  /* ======== v3.4: LỊCH TUẦN (giờ em chọn + phiên tự xếp + lượt đăng ngay / chạy thử) ======== */
  calendar(from, days = 7) {
    const st = this.store, s = st.settings(), x = st.x, to = from + days * DAY, now = Date.now();
    const jobs = st.jobs(), jobById = new Map(jobs.map(j => [j.id, j])), nG = new Map();
    const groupsN = j => { if (!nG.has(j.id)) nG.set(j.id, st.groupsOf(j, s).length); return nG.get(j.id); };
    // Một phiên có thể gửi một bài tới nhiều nhóm, hoặc một món vừa có bài lẻ vừa nằm trong bài tổng.
    const summarize = tasks => {
      const kinds = new Set(), items = new Set(), seen = new Set();
      for (const task of tasks) {
        const id = Number(task.jobId);
        if (id && seen.has(id)) continue;
        seen.add(id);
        if (id && !jobById.has(id)) {
          const archived = st.statement('calendarJob', 'SELECT id, title, itemId, kind, members FROM pjob WHERE id = ?').get(id);
          jobById.set(id, archived ? st.dejob(archived) : null);
        }
        const job = jobById.get(id) || task;
        const kind = job.kind === 'tong' || job.kind === 'kygui' ? job.kind : 'le';
        kinds.add(kind);
        const ids = st.jobItems(job).filter(Boolean);
        if (ids.length) {
          for (const item of ids) items.add((kind === 'kygui' ? 'kg:' : 'kho:') + item);
        } else {
          items.add('job:' + (id || task.title || ''));
        }
      }
      return { itemCount: items.size, postKinds: [...kinds] };
    };
    const runs = x.prepare(`SELECT * FROM prun WHERE (COALESCE(startedAt, createdAt) >= ? AND COALESCE(startedAt, createdAt) < ?)
      OR (kind = 'lich' AND slot >= ? AND slot < ?)`).all(from - DAY, to + DAY, dayKey(from) + ' ', dayKey(to) + ' ');
    const bySlot = new Map(runs.filter(r => r.kind === 'lich').map(r => [r.jobId + '|' + r.slot, r]));
    const used = new Set(), ev = [], LS = st.lists();
    const runInfo = r => { if (!r) return null; let warn = []; try { warn = JSON.parse(r.warn || '[]'); } catch { }
      return { id: r.id, status: r.status, total: r.total, ok: r.ok, pending: r.pending, uncertain: r.uncertain, fail: r.fail, msg: r.msg, startedAt: r.startedAt, endedAt: r.endedAt, warn }; };
    // 1) giờ em chọn
    for (let k = 0; k < days; k++) {
      const d = new Date(from + k * DAY + 2 * H); d.setHours(0, 0, 0, 0); const dk = dayKey(d);
      for (const j of jobs) {
        if (j.timeMode !== 'manual' || !j.days.includes(d.getDay())) continue;
        for (const t of j.times) {
          const at = new Date(d); at.setHours(Math.floor(toMin(t) / 60), toMin(t) % 60, 0, 0); const slot = dk + ' ' + t;
          const r = bySlot.get(j.id + '|' + slot); if (r) used.add(r.id);
          if (r?.hiddenAt) continue;
          if (!r && (!j.active || j.status === 'daban' || at.getTime() < (j.createdAt || 0) - 5 * 60e3)) continue;
          const lo = !r && at.getTime() + s.lateMin * 60e3 < now;   // đã qua giờ mà không có lượt nào (máy tắt / app không chạy)
          const n = r && r.total ? r.total : groupsN(j), start = r && r.startedAt ? r.startedAt : at.getTime();
          ev.push({ type: 'lich', ...summarize([{ jobId: j.id }]), key: 'l' + j.id + '|' + slot, jobId: j.id, title: j.title, acc: r ? r.acc : (st.accFor(j, s) || j.acc), mainAcc: j.acc, slot, time: t,
            start, plannedAt: at.getTime(), end: r && r.endedAt ? r.endedAt : start + estMin(n, s) * 60e3, n, lists: j.groupMode === 'auto' ? ['App tự chọn'] : LS.filter(l => j.lists.includes(l.id)).map(l => l.name),
            run: runInfo(r) || (lo ? { status: 'lo', total: 0, ok: 0, pending: 0, fail: 0, msg: 'Không có lượt nào lúc này (máy tắt / app không mở / tự chạy đang tắt)' } : null), active: !!j.active, sold: j.status === 'daban' });
        }
      }
    }
    // 2) phiên tự xếp
    for (const p of x.prepare(`SELECT * FROM pplan WHERE at >= ? AND at < ? AND hiddenAt = 0`).all(from, to)) {
      let tasks = []; try { tasks = JSON.parse(p.tasks || '[]'); } catch { }
      const r = p.runId ? runs.find(z => z.id === p.runId) || x.prepare('SELECT * FROM prun WHERE id = ?').get(p.runId) : null; if (r) used.add(r.id);
      const start = r && r.startedAt ? r.startedAt : p.at;
      const summary = summarize(tasks);
      const titles = [...new Set(tasks.map(t => (jobById.get(Number(t.jobId)) || t).title).filter(Boolean))];
      ev.push({ type: 'phien', ...summary, key: 'p' + p.id, planId: p.id, acc: p.acc, title: titles.length === 1 ? titles[0] : summary.itemCount ? `${summary.itemCount} món` : 'Phiên tự xếp', titles,
        start, plannedAt: p.at, end: r && r.endedAt ? r.endedAt : start + estMin(p.size || tasks.length || 1, s) * 60e3, n: p.size, done: p.done, status: p.userDel ? 'xoa' : p.status, msg: p.msg,
        locked: !!p.locked, tasks: tasks.map(t => ({ ...t, title: (jobById.get(Number(t.jobId)) || t).title })), run: runInfo(r) });
    }
    // 3) đăng ngay / chạy thử / lượt giờ em chọn đã đổi giờ sau đó
    for (const r of runs) {
      if (r.hiddenAt || used.has(r.id) || r.kind === 'tu') continue; const start = r.startedAt || r.createdAt; if (start < from || start >= to) continue;
      const summary = summarize([r]);
      const j = jobById.get(r.jobId);
      ev.push({ ...summary, type: r.kind === 'lich' ? 'lich' : r.kind, key: 'r' + r.id, jobId: r.jobId, title: j ? j.title : '(món đã xoá)', acc: r.acc, start, plannedAt: start,
        end: r.endedAt || (r.status === 'dang' ? Math.max(now, start + estMin(r.total || 1, s) * 60e3) : start + estMin(Math.max(1, r.total), s) * 60e3), n: r.total, run: runInfo(r), slot: r.slot, old: r.kind === 'lich' });
    }
    // đang chạy: món / nhóm / tiến độ từng acc
    const live = {};
    for (const a of s.accs) { const rr = this.runners[a.id]; live[a.id] = { busy: !!(rr && rr.busy), phase: rr ? rr.phase : 'Rảnh', restUntil: rr?.restUntil || undefined, cur: rr && rr.cur ? { ...rr.cur } : null, queue: rr ? rr.queue.filter(q => q.kind !== 'maint').length : 0 }; }
    // mức tối đa / ngày từng acc (cho ô "còn trống")
    const caps = {};
    for (const a of s.accs) caps[a.id] = Array.from({ length: days }, (_, k) => { const t = from + k * DAY + 12 * H; return t < now - DAY ? null : st.limitFor(a.id, s, t); });
    return { from, days, now, speed: s.speed, win: s.winTxt, daily: { ...this.dailyPlan(new Date(now)), notes: this.shortNotes(new Date(now)) }, events: ev.sort((a, b) => a.start - b.start), live, caps,
      done: Object.fromEntries(s.accs.map(a => [a.id, st.doneToday(a.id)])), paused: Object.fromEntries(s.accs.map(a => [a.id, Number(s.pausedUntil[a.id] || 0)])),
      warns: this.calWarns(jobs, s), on: s.on };
  }
  /* cảnh báo lịch: chồng giờ, list đăng dày (< 6 giờ, mọi acc), vượt mức tối đa/ngày, caption lỗi / thiếu */
  calWarns(jobs, s) {
    const st = this.store, out = [], DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
    for (const c of st.conflicts(s)) out.push({ acc: c.acc, kind: 'chong', text: `${DN[c.day]}: ${c.msg}`, jobs: [c.a, c.b] });
    const man = jobs.filter(j => j.active && j.status !== 'daban' && j.timeMode === 'manual' && j.groupMode === 'list');
    const seen = new Set(), LS = st.lists();
    for (let i = 0; i < man.length; i++) for (let k = i + 1; k < man.length; k++) {
      const a = man[i], b = man[k], ls = a.lists.filter(l => b.lists.includes(l)); if (!ls.length) continue;
      let best = null;
      for (const da of a.days) for (const ta of a.times) for (const db of b.days) for (const tb of b.times) {
        let g = Math.abs((db * 1440 + toMin(tb)) - (da * 1440 + toMin(ta))) % 10080; g = Math.min(g, 10080 - g);
        if (g < 360 && (!best || g < best.g)) best = { g, d: da, ta, tb };
      }
      if (!best) continue; const key = a.id + '|' + b.id; if (seen.has(key)) continue; seen.add(key);
      const names = LS.filter(l => ls.includes(l.id)).map(l => l.name).join(', ');
      out.push({ acc: a.acc, acc2: b.acc, kind: 'day', text: `List ${names} đăng dày: "${a.title}" ${best.ta} và "${b.title}" ${best.tb} chỉ cách ${Math.floor(best.g / 60)}h${pad(best.g % 60)} (nên ≥ 6 tiếng)`, jobs: [a.id, b.id] });
    }
    for (const j of jobs) {
      if (!j.active || j.status === 'daban') continue;
      const cap = j.captions[j.acc] || '';
      if (!cap.trim()) out.push({ acc: j.acc, kind: 'cap', text: `"${j.title}" chưa có caption cho acc chính – app sẽ không đăng món này bằng acc đó`, jobs: [j.id] });
      else { const bad = capIssues(cap, s.banned); if (bad.length) out.push({ acc: j.acc, kind: 'cap', text: `"${j.title}": ${bad.join('; ')}`, jobs: [j.id] }); }
      if (j.groupMode === 'list' && !j.lists.length) out.push({ acc: j.acc, kind: 'list', text: `"${j.title}" chưa chọn list nhóm nào`, jobs: [j.id] });
      if (j.timeMode === 'manual' && (!j.times.length || !j.days.length)) out.push({ acc: j.acc, kind: 'gio', text: `"${j.title}" chọn "em chọn giờ" nhưng chưa có giờ / ngày`, jobs: [j.id] });
      // v5.1.0: giá Kho Notion
      try {
        const L = require('./match').priceLong, price = st.rawPrice(j);   // đọc giá 1 lần cho cả 3 kiểm tra
        if (!price && Object.values(j.captions || {}).some(c => PriceSync.hasPriceSlot(c)))
          out.push({ acc: j.acc, kind: 'cap', text: `"${j.title}": caption có {giá} nhưng món chưa có giá bán trong Kho Notion – app sẽ không đăng`, jobs: [j.id] });
        const stale = st.stalePricePosts(j, Date.now(), price);
        if (stale.posts.length) {
          const from = !stale.price ? 'trong bài' : stale.change ? `${L(stale.change.oldPrice) || 'chưa có giá'} → ${L(stale.change.newPrice)} (${new Date(stale.change.at).toLocaleDateString('vi-VN')})` : `giá mới ${L(stale.price)}`;
          out.push({ acc: j.acc, kind: 'gia', text: `"${j.title}" đổi giá ${from}: ${stale.posts.length} bài đang trên nhóm còn ghi giá cũ. Radar không sửa bài cũ; lượt đăng, bình luận đầu và up sau dùng giá mới`, jobs: [j.id] });
        }
        const rep = st.priceTextReport(j, s, price);
        if (rep.changed) out.push({ acc: j.acc, kind: 'giatay', text: `"${j.title}": còn ${rep.changed} chỗ gõ giá tay đúng giá Kho ${L(rep.price)}. Bấm để đổi sang {giá}, sau này em sửa Notion là caption tự theo`, jobs: [j.id], convert: j.id });
        if (rep.unsure.length) out.push({ acc: j.acc, kind: 'giaxem', text: `"${j.title}": ${rep.unsure.slice(0, 3).map(u => `"${u.text}" ở ${u.where}`).join(', ')}${rep.unsure.length > 3 ? '…' : ''} khác giá Kho ${L(rep.price)}. Em xem lại rồi sửa tay hoặc thay bằng {giá}`, jobs: [j.id] });
      } catch (e) { this.store.db.log?.('warn', 'Kiểm tra giá món lỗi: ' + e.message); }
    }
    for (const a of s.accs) if (Number(s.pausedUntil[a.id] || 0) > Date.now()) out.push({ acc: a.id, kind: 'nghi', text: `${a.name} đang nghỉ tới ${new Date(s.pausedUntil[a.id]).toLocaleString('vi-VN')} (${accHealth.pauseWhy(st.x, a.id)})` });
    return out;
  }
  /* App tự dừng acc khi thấy dấu hiệu bị chặn dù Facebook không hiện chữ cảnh báo. */
  stopAcc(acc, kind, text) {
    const st = this.store;
    if (st.paused(acc)) return;
    const hours = Math.round(st.onWarn(acc, { kind, text, hours: accHealth.REST })), name = st.accName(acc);
    this.markReplan();
    this.db.log('alert', `[Đăng · ${name}] ⏸ App tự dừng acc ${hours} giờ: ${text}`);
    toast(`LC Radar – tự dừng ${name} ${hours} giờ`, text + ' Em mở Facebook xem Trạng thái tài khoản.');
  }
  checkHealth(s, now = Date.now()) {
    if (now < (this._healthAt || 0)) return;
    this._healthAt = now + 10 * 60e3;
    for (const a of s.accs) {
      if (this.store.paused(a.id, s)) continue;
      try { const h = accHealth.judge(this.store.x, a.id, now); if (h.level === 'stop') this.stopAcc(a.id, 'low', h.text); }
      catch (e) { this.db.log('warn', 'Kiểm tra sức khoẻ acc lỗi: ' + e.message); }
    }
    for (const j of postRefused.check(this.store, now)) {
      this.markReplan();
      this.db.log('alert', `[Đăng · ${this.store.accName(j.acc)}] ⏸ Dừng riêng "${j.title}": ${j.groups} nhóm từ chối bài này. Các món khác vẫn đăng. Mở Trang chủ, mục Cần xử lý để xem chỗ cần sửa.`);
      toast('LC Radar – một bài bị nhiều nhóm từ chối', `"${j.title}": ${j.groups} nhóm từ chối. Radar dừng riêng món này, em xem bản sửa gợi ý.`);
    }
  }
  /* sửa phiên tự xếp trên lịch – phiên đã sửa thì khoá lại, xếp lại không đụng tới */
  planEdit(b) {
    const x = this.store.x, p = x.prepare('SELECT * FROM pplan WHERE id = ?').get(b.id); if (!p) throw new Error('Không có phiên này');
    const canRestore = b.op === 'undel' && p.userDel && p.status === 'bo' && p.at > Date.now();
    if (p.hiddenAt || (!canRestore && p.status !== 'cho')) throw new Error('Phiên này không còn chờ chạy');
    if (b.op === 'move') { const at = Number(b.at); if (!(at > Date.now() - 60e3)) throw new Error('Không dời về quá khứ được');
      x.prepare('UPDATE pplan SET at = ?, day = ?, locked = 1 WHERE id = ?').run(at, dayKey(at), p.id); }
    else if (b.op === 'lock') x.prepare('UPDATE pplan SET locked = ? WHERE id = ?').run(b.on ? 1 : 0, p.id);
    else if (b.op === 'del') x.prepare(`UPDATE pplan SET status = 'bo', userDel = 1, msg = 'Em bỏ phiên này' WHERE id = ?`).run(p.id);
    else if (b.op === 'undel') x.prepare(`UPDATE pplan SET status = 'cho', userDel = 0, msg = '' WHERE id = ?`).run(p.id);
    else if (b.op === 'taskRm') { let ts = []; try { ts = JSON.parse(p.tasks || '[]'); } catch { }
      ts = ts.filter(t => !(t.jobId === Number(b.jobId) && t.gid === String(b.gid)));
      x.prepare('UPDATE pplan SET tasks = ?, size = ?, locked = 1 WHERE id = ?').run(JSON.stringify(ts), ts.length, p.id); }
    else throw new Error('Thao tác lạ');
    return x.prepare('SELECT * FROM pplan WHERE id = ?').get(p.id);
  }
  hiddenSlots(day) {
    const rows = this.store.x.prepare("SELECT jobId, slot FROM prun WHERE kind = 'lich' AND hiddenAt > 0 AND slot LIKE ?").all(day + ' %');
    return new Set(rows.map(r => r.jobId + '|' + r.slot));
  }
  removeCalendar(b) {
    const st = this.store, x = st.x, now = Date.now();
    if (!Number.isSafeInteger(b.id) || b.id < 1) throw new Error('Mục lịch không hợp lệ');
    if (b.kind === 'plan') {
      const plan = x.prepare('SELECT * FROM pplan WHERE id = ?').get(b.id);
      if (!plan) throw new Error('Không tìm thấy phiên');
      if (plan.status === 'dang') throw Object.assign(new Error('Dừng phiên đang đăng rồi xóa khỏi lịch.'), { http: 409 });
      x.prepare(`UPDATE pplan SET hiddenAt = ?, locked = 1, userDel = CASE WHEN status = 'cho' THEN 1 ELSE userDel END,
        msg = CASE WHEN status = 'cho' THEN 'Xóa khỏi lịch' ELSE msg END, status = CASE WHEN status = 'cho' THEN 'bo' ELSE status END
        WHERE id = ? AND hiddenAt = 0`).run(now, plan.id);
      this.dropQueue('plan', plan.id);
      return;
    }
    let run;
    if (b.kind === 'run') run = x.prepare('SELECT * FROM prun WHERE id = ?').get(b.id);
    else if (b.kind === 'slot') {
      const job = st.job(b.id), slot = String(b.slot || '');
      if (!/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d$/.test(slot)) throw new Error('Giờ lịch không hợp lệ');
      run = x.prepare("SELECT * FROM prun WHERE jobId = ? AND slot = ? AND kind = 'lich'").get(b.id, slot);
      if (!run) {
        const date = new Date(slot.replace(' ', 'T'));
        if (job?.timeMode !== 'manual' || !job.days.includes(date.getDay()) || !job.times.includes(slot.slice(11)) || dayKey(date) !== slot.slice(0, 10)) {
          throw new Error('Mục này không còn trong lịch của món');
        }
        x.prepare(`INSERT INTO prun (jobId, acc, slot, kind, status, msg, createdAt, endedAt, hiddenAt)
          VALUES (?, ?, ?, 'lich', 'dung', 'Xóa khỏi lịch', ?, ?, ?)`).run(job.id, job.acc, slot, now, now, now);
        return;
      }
    }
    if (!run) throw new Error('Không tìm thấy lượt');
    if (run.status === 'dang') throw Object.assign(new Error('Dừng lượt đang đăng rồi xóa khỏi lịch.'), { http: 409 });
    x.prepare(`UPDATE prun SET hiddenAt = ?, endedAt = CASE WHEN status = 'cho' THEN ? ELSE endedAt END,
      msg = CASE WHEN status = 'cho' THEN 'Xóa khỏi lịch' ELSE msg END, status = CASE WHEN status = 'cho' THEN 'dung' ELSE status END
      WHERE id = ? AND hiddenAt = 0`).run(now, now, run.id);
    this.dropQueue('run', run.id);
  }
  dropQueue(kind, id) {
    for (const r of Object.values(this.runners)) {
      r.queue = r.queue.filter(q => q.kind !== kind || q.id !== id);
      this.recovery.forget(r.acc.id,{kind,id});
    }
  }
  /* v4.3: nút "Đối soát hết ngay" – mỗi acc đi lần lượt các nhóm có lượt chưa rõ (14 ngày), mỗi nhóm 1 lần */
  reviewAll() {
    if (this.bulk?.left.size) return this.bulkStatus();
    const st = this.store, s = st.settings();
    const viaRadar = (() => { try { return st.matchRadar(); } catch { return 0; } })();
    const groups = st.reviewGroups(14);
    const queued = groups.filter(g => s.accs.some(a => a.id === g.acc) && !st.paused(g.acc));
    this.bulk = { viaRadar, startedAt: Date.now(), total: queued.length, posts: queued.reduce((n, g) => n + g.n, 0), done: 0, found: 0, missing: 0, skipped: groups.length - queued.length, left: new Set(queued.map(g => g.acc + '|' + g.gid)), endedAt: 0 };
    for (const g of queued) this.runner(g.acc).enqueue({ kind: 'reviewGroup', id: g.gid });
    if (!queued.length) this.bulk.endedAt = Date.now();
    return this.bulkStatus();
  }
  bulkStep(acc, gid, r = {}) {
    const b = this.bulk; if (!b || !b.left.delete(acc + '|' + gid)) return;
    b.done++; b.found += r.found || 0; b.missing += r.missing || 0;
    if (!b.left.size) { b.endedAt = Date.now(); this.store.db.log('info', `Đối soát hết: ${b.done} nhóm · ${b.found} lượt tìm thấy · ${b.missing} lượt chưa thấy`); }
  }
  bulkStatus() {
    const b = this.bulk; if (!b) return null;
    return { viaRadar: b.viaRadar || 0, startedAt: b.startedAt, endedAt: b.endedAt, total: b.total, done: b.done, found: b.found, missing: b.missing, posts: b.posts, skipped: b.skipped,
      running: !b.endedAt, current: Object.values(this.runners).filter(r => r.reviewIds).map(r => r.phase) };
  }
  checkPublication(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Mã lượt gửi không hợp lệ');
    const row = this.store.x.prepare('SELECT id, acc, gid, status, link FROM ppost WHERE id = ?').get(id);
    if (!row || !needsReview(row)) throw Object.assign(new Error('Lượt này đã có kết quả đối soát.'), { http: 409 });
    const r = this.runner(row.acc);
    if (r.paused()) throw Object.assign(new Error('Tài khoản đang tạm nghỉ. Có thể đối soát bằng link bài Facebook.'), { http: 409 });
    if (!r.reviewIds?.has(id)) r.enqueue({ kind: 'reviewGroup', id: row.gid });   // v4.3: kiểm cả nhóm 1 lần
  }
  checkingPublication(id) {
    const row = this.store.x.prepare('SELECT acc, gid FROM ppost WHERE id = ?').get(id); if (!row) return false;
    return Object.values(this.runners).some(r => r.reviewIds?.has(id) || (r.acc.id === row.acc && r.queue.some(q => (q.kind === 'reviewGroup' && q.id === row.gid) || (q.kind === 'review' && q.id === id))));
  }
  /* kéo khối "giờ em chọn": đổi giờ (mọi ngày lặp) và / hoặc dời ngày */
  jobMove(b) {
    const st = this.store, j = st.job(b.id); if (!j) throw new Error('Không có món');
    const from = String(b.time || ''), to = String(b.toTime || from).padStart(5, '0'), dd = Number(b.dayDelta) || 0;
    if (!/^\d{2}:\d{2}$/.test(to)) throw new Error('Giờ không hợp lệ');
    const times = [...new Set(j.times.map(t => t === from ? to : t))].sort();
    const days = dd ? [...new Set(j.days.map(d => ((d + dd) % 7 + 7) % 7))] : j.days;
    st.x.prepare('UPDATE pjob SET times = ?, days = ?, timeMode = ?, updatedAt = ? WHERE id = ?').run(JSON.stringify(times), JSON.stringify(days), 'manual', Date.now(), j.id);
    this.markReplan(); return st.job(j.id);
  }
  markReplan(acc, { radar = false, preserveVolume = false } = {}) {
    const now = Date.now();
    const dueSoon = radar && this.store.statement('planDueSoon', `SELECT 1 FROM pplan
      WHERE status = 'cho' AND hiddenAt = 0 AND userDel = 0 AND at BETWEEN ? AND ? LIMIT 1`).get(now, now + 15 * 60e3);
    const readyAt = now + (radar && !dueSoon ? 120e3 : 0);
    const pending = this._pendingReplan ||= { readyAt, accounts: new Set() };
    if (preserveVolume) pending.preserveVolume=true;
    pending.readyAt = Math.min(readyAt, pending.readyAt);
    for (const id of acc ? [acc] : this.store.settings().accs.map(a => a.id)) pending.accounts.add(id);
  }
  flushReplan(now = Date.now(), s = this.store.settings()) {
    const pending = this._pendingReplan;
    if (!pending || now < Math.max(pending.readyAt, (this._lastReplan || 0) + 120e3)) return false;
    if (s.dailyTarget || this.store.jobs().some(j=>j.active && j.kind==='kygui')) this.replan(undefined,{preserveVolume:pending.preserveVolume});
    else {
      this.planning(() => {
        for (const a of s.accs) if (pending.accounts.has(a.id)) this.planAhead(a.id);
      });
      this._pendingReplan = null;
    }
    return true;
  }
  enqueueRun(j, acc, kind = 'lich', slot = '') {
    const x=this.store.x, r=this.runner(acc);
    const id=durable(x,()=>handoff.atomic(x,()=>{
      const inserted = this.store.x.prepare(`INSERT OR IGNORE INTO prun (jobId, acc, slot, kind, status, createdAt) VALUES (?, ?, ?, ?, 'cho', ?)`)
        .run(j.id, acc, slot || new Date().toISOString(), kind, Date.now());
      const id = inserted.changes ? Number(inserted.lastInsertRowid) : 0;
      if (id) this.recovery.queued(acc,{kind:"run",id,dry:kind==="thu"});
      return id;
    }));
    if (id) { r.queue.push({kind:"run",id,dry:kind==="thu"}); r.pump(); }
    return id;
  }
  stop(accId) {
    const x = this.store.x, now = Date.now();
    const stopRun = x.prepare("UPDATE prun SET status = 'dung', msg = 'Em đã hủy lượt đang chờ', endedAt = ? WHERE id = ? AND status = 'cho'");
    const stopPlan = x.prepare("UPDATE pplan SET status = 'bo', msg = 'Em đã hủy phiên đang chờ', locked = 1 WHERE id = ? AND status = 'cho'");
    for (const r of Object.values(this.runners)) {
      if (accId && r.acc.id !== accId) continue;
      durable(x,()=>handoff.atomic(x,()=>{
        x.prepare('DELETE FROM preshift WHERE acc=?').run(r.acc.id);
        this.recovery.setHold(r,null);
        for (const q of r.queue) {
          if (!q.resume) continue;
          x.prepare("UPDATE prun SET status='dung',endedAt=?,msg='Em đã huỷ phiên tạm dừng' WHERE id=? AND status='dang'").run(now,q.resume.runId);
          if (q.kind==='plan') x.prepare("UPDATE pplan SET status='bo',locked=1,msg='Em đã huỷ phiên tạm dừng' WHERE id=?").run(q.id);
        }
        for (const q of r.queue) {
          if (q.kind==='run') stopRun.run(now,q.id);
          if (q.kind==='plan') stopPlan.run(q.id);
        }
      }));
      r.queue = [];
      if (r.busy) { r.stopFlag = true; r.updatePoint?.release(); r.phase = 'Đang dừng lượt'; } else r.phase = 'Rảnh';
    }
  }
  activity() {
    const s = this.store.settings(), now = Date.now();
    const isPost = work => !!work && ['run', 'plan', 'probe'].includes(work.kind) && !work.dry;
    const counts = { active: 0, stopping: 0, dry: 0, queued: 0, paused: 0 };
    for (const a of s.accs) {
      const r = this.runners[a.id];
      if (Number(s.pausedUntil[a.id]) > now) counts.paused++;
      if (!r) continue;
      if (isPost(r.work)) {
        counts.active++;
        if (r.stopFlag) counts.stopping++;
      } else if (r.work?.dry) counts.dry++;
      counts.queued += r.queue.filter(isPost).length;
    }
    return { on: s.on, accounts: s.accs.length, ...counts };
  }
  status() {
    const st = this.store, s = st.settings(), day = dayKey(Date.now());
    return { on: s.on, level: postLevels.current(s), levels: postLevels.list(), accs: s.accs.map(a => { const r = this.runners[a.id]; const c = st.capFor(a.id, s);
      return { ...a, browser: !!(r && r.ctx), shown: !!(r && r.ctx && r.winShown), busy: !!(r && r.busy), phase: r ? r.phase : 'Rảnh', restUntil: r?.restUntil || undefined, cur: r && r.cur, queue: r ? r.queue.filter(q => q.kind !== 'maint').length : 0,
        today: st.doneToday(a.id), ups: st.countToday(a.id, 'up'), upPausedUntil: st.upPausedUntil(a.id, s), firsts: st.countToday(a.id, 'first'), replies: st.countToday(a.id, 'reply'), cap: st.limitFor(a.id, s), ease: accEase.step(st.x, a.id, s), target: st.targetOf(a.id, s), capBase: c.base, pausedUntil: Number(s.pausedUntil[a.id] || 0), pauseWhy: st.paused(a.id, s) ? accHealth.pauseWhy(st.x, a.id) : '',
        plan: st.x.prepare(`SELECT id, at, size, status, done, msg FROM pplan WHERE acc = ? AND day = ? AND hiddenAt = 0 ORDER BY at`).all(a.id, day) }; }) };
  }
}

module.exports = { AccountRunner, gapPlan, varyImages, FIRST_DEFAULT, PRESENCE_TXT, dayKey, PostEngine, PostStore, readXlsx, spin, spinCount, capIssues, bannedIn, chooseComment, firstDelay, postToGroup, commentOnPost, findPostLink, gidOf, checkWarn, isGone, MEDIA_DIR, SHOT_DIR };
