'use strict';
const { timedJob } = require('./perf');
/* LC Radar – bộ quét Facebook bằng Playwright.
   - Mở Chrome với profile RIÊNG (thư mục data/profile) → đăng nhập tài khoản phụ 1 lần, lần sau tự nhớ.
   - Tự cuộn, tự bấm "Xem thêm".
   - Lấy link (v1.3), theo thứ tự:
       1. link trong ảnh của bài (set=gm.…)
       2. ĐỌC LẠI gói dữ liệu Facebook đã gửi cho trình duyệt (GraphQL) → post_id, người đăng, giờ đăng. Không gửi thêm yêu cầu nào.
       3. dữ liệu React gắn trên bài viết trong trang
       4. rê chuột GIẢ LẬP vào mốc giờ (chuột thật của em không bị đụng)
   - Gặp checkpoint / bị chặn / captcha / bị đăng xuất → DỪNG HẲN và báo trong app. Không né, không vượt. */
const path = require('path');
const C = require('./core');
const { DATA_DIR } = require('./db');
const R = require('./scan-recovery');

const SPEED = { // giây chờ giữa 2 lần cuộn [min, max]
  1: [8, 14], 2: [5, 9], 3: [3, 6], 4: [2, 4], 5: [1.2, 2.5]
};
const BLOCK_WORDS = ['tạm thời bị chặn', 'temporarily blocked', 'bạn đã bị hạn chế', "you're restricted", 'xác nhận danh tính',
  'confirm your identity', 'checkpoint', 'captcha', 'security check', 'kiểm tra bảo mật', 'tài khoản của bạn đã bị khóa',
  'your account has been locked', 'we suspended your account', 'đình chỉ tài khoản'];

const LOGIN_URL = /facebook\.com\/(login\.php|login\/|login\?|checkpoint|two_step_verification)/;
const NEED_LOGIN = 'Chưa đăng nhập Facebook (hoặc bị yêu cầu xác minh) ở tài khoản này';
const HANG_MS = 60e3, CLOSE_MS = 10e3;

const rnd = (a, b) => a + Math.random() * (b - a);
/* v5.11.0 – CHẾ ĐỘ QUÉT (Điều khiển). Đè lên cài đặt chung và cài riêng từng acc.
   cham (Chấm điểm): mọi acc vào từng nhóm, mỗi acc giữ một phần danh sách CỐ ĐỊNH, đi lần lượt nhóm lâu chưa vào nhất, không làn nóng → số liệu từng nhóm so được với nhau. Tốc độ 5.
   san (Săn khách): mọi acc vào từng nhóm, chỉ vào nhóm đến hạn, ưu tiên nhóm dự kiến nhiều bài mới nhất, làn nhóm nóng, gặp 5 bài cũ liên tiếp là rời nhóm → tỉ lệ bài mới / lượt đọc cao nhất. Tốc độ 5. */
const PRESETS = {
  cham: { mode: 'groups', speed: 5, groupOrder: 'fixed', hotOn: false, knownLimit: 10, maxPostsPerSource: 70, maxMinutesPerSource: 4, restMinMinutes: 0.5, restMaxMinutes: 1, repeatEveryMinutes: 1, groupsPerRound: 1000 },
  san: { mode: 'groups', speed: 5, groupOrder: 'yield', hotOn: true, knownLimit: 5, maxPostsPerSource: 70, maxMinutesPerSource: 3, restMinMinutes: 0.3, restMaxMinutes: 0.8, repeatEveryMinutes: 1, groupsPerRound: 1000 }
};
function applyPreset(s) { const p = PRESETS[s.scanPreset]; return p ? { ...s, ...p, preset: s.scanPreset } : s; }
/* chia nhóm cố định cho từng acc theo mã nhóm (không đổi giữa các lần chạy) */
function shareOf(gid, total) { let h = 0; for (const ch of String(gid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return total > 1 ? h % total : 0; }

/* ====== Các hàm chạy BÊN TRONG trang Facebook ====== */
const MSG_SEL = '[data-ad-rendering-role="story_message"], [data-ad-preview="message"], [data-ad-comet-preview="message"]';

function inPageCollect(arg) {
  const out = [];
  let next = arg.next;
  for (const msg of document.querySelectorAll(arg.MSG_SEL)) {
    if (msg.closest('[role="dialog"]')) continue;
    const box = msg.closest('[aria-posinset]') || msg.closest('[role="feed"] > div') ||
      msg.closest('[data-pagelet^="FeedUnit"]') || msg.closest('[role="article"]');
    if (!box || box.dataset.lcr) continue;
    if (box.parentElement && box.parentElement.closest('[data-lcr]')) continue; // bài lồng trong bài đã lấy
    box.dataset.lcr = String(next++);
    // đánh dấu nút "Xem thêm" nằm trong phần nội dung
    const msgNode = box.querySelector(arg.MSG_SEL);
    const more = [...(msgNode || box).querySelectorAll('[role="button"]')]
      .find(b => /^(xem thêm|see more)$/i.test((b.innerText || '').trim()));
    if (more) more.setAttribute('data-lcr-more', '1');
    out.push({ lid: box.dataset.lcr, more: !!more });
  }
  return { items: out, next };
}

function inPageRead(arg) {
  const res = [];
  for (const lid of arg.lids) {
    const box = document.querySelector(`[data-lcr="${lid}"]`);
    if (!box) continue;
    const msg = box.querySelector(arg.MSG_SEL);
    if (!msg) continue;
    const isComment = el => { const a = el.closest('[role="article"]'); return a && a !== box && box.contains(a); };
    const before = el => !!(el.compareDocumentPosition(msg) & Node.DOCUMENT_POSITION_FOLLOWING);
    const anchors = [...box.querySelectorAll('a[href]')].filter(a => !isComment(a)).slice(0, 250);
    const hrefs = anchors.map(a => a.href);
    // link nhóm ở đầu bài (chế độ bảng tin nhóm)
    const isGroupRoot = h => /\/groups\/[^/?#]+\/?(\?|$)/.test(h) && !/\/user\/|\/posts\/|\/permalink\//.test(h) && !/\/groups\/feed\b/.test(h);
    const gA = anchors.find(a => before(a) && isGroupRoot(a.href));
    // tác giả: ưu tiên link người dùng (/user/<id>, profile.php, /people/), KHÔNG lấy link nhóm
    // (bảng tin nhóm hiển thị "Tên nhóm ▶ Tác giả" → bản v1 lấy nhầm tên nhóm)
    const isUser = h => /\/user\/\d+|profile\.php\?id=\d+|\/people\/|facebook\.com\/(?!groups\/|photo|watch|reel|share|hashtag|events|pages\/|story\.php|permalink\.php)[A-Za-z0-9.]{3,}\/?(\?|$)/.test(h);
    // chữ giả do Facebook chèn cho người đọc màn hình (avatar, chấm xanh online…) – không phải tên
    const FAKE_NAME = /^(chỉ báo trạng thái online|online status indicator|đang hoạt động|active now|ảnh đại diện|profile picture|xem tin|.*, xem tin|có thể là hình ảnh.*)$/i;
    const nameOf = a => (a.innerText || '').split('\n').map(x => x.trim()).find(x => x && !FAKE_NAME.test(x)) || '';
    const headAnchors = anchors.filter(a => before(a) && nameOf(a) && !a.querySelector('img, svg image'));
    const uA = headAnchors.find(a => isUser(a.href) && !isGroupRoot(a.href))
      || anchors.find(a => before(a) && isUser(a.href) && !isGroupRoot(a.href)); // dự phòng: link avatar (chỉ lấy mã người dùng)
    let author = uA ? nameOf(uA) : '';
    if (!author) {
      const hdr = box.querySelector('[data-ad-rendering-role="profile_name"]') || box.querySelector('h2, h3, h4');
      if (hdr) { const a1 = [...hdr.querySelectorAll('a')].find(a => (a.innerText || '').trim() && !isGroupRoot(a.href)); author = a1 ? a1.innerText : ''; }
    }
    if (!author) { const s = [...box.querySelectorAll('strong')].find(x => (x.innerText || '').trim() && !FAKE_NAME.test(x.innerText.trim())); if (s && !(gA && gA.innerText === s.innerText)) author = s.innerText; }
    if (FAKE_NAME.test(author.trim())) author = '';
    author = (author || '').split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 80);
    let authorId = '';
    if (uA) {
      const h = uA.href, m1 = h.match(/\/user\/(\d+)/), m2 = h.match(/profile\.php\?id=(\d+)/), m3 = h.match(/facebook\.com\/(?!groups\/)([A-Za-z0-9.]{3,})\/?(\?|$)/);
      authorId = (m1 && m1[1]) || (m2 && m2[1]) || (m3 && m3[1]) || '';
    }
    // mốc giờ: thẻ <a> nằm trước nội dung; Facebook thường KHÔNG gắn href (hoặc để "#") cho tới khi rê chuột
    let tA = box.querySelector('[data-lcr-time]');
    if (!tA) {
      const allA = [...box.querySelectorAll('a')].filter(a => !isComment(a) && before(a));
      tA = allA.find(a => {
        const h = a.getAttribute('href');
        const al = a.getAttribute('aria-label') || '';
        // bỏ: link avatar/tin (", xem tin"), link ảnh ("Có thể là hình ảnh…"), link có ảnh/svg bên trong
        if (/xem tin|view story|có thể là hình ảnh|may be an image|ảnh đại diện/i.test(al + ' ' + (a.innerText || ''))) return false;
        if (a.querySelector('img, image, svg')) return false;
        if (a === gA || a === uA || (h && isUser(a.href) && !/\/posts\/|\/permalink\//.test(a.href))) return false;
        if (h && h !== '#' && !/\/posts\/|\/permalink\/|story_fbid|multi_permalinks|__cft__/.test(a.href)) return false;
        const t = (a.innerText || '').trim();
        return (t.length > 0 && t.length < 40) || !!a.getAttribute('aria-label') || !!a.querySelector('[aria-labelledby], span');
      });
      if (tA) tA.setAttribute('data-lcr-time', '1');
    }
    let timeText = tA ? (tA.getAttribute('aria-label') || tA.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    // v1.6: chỉ nhận chữ trông giống thời gian ("2 giờ", "Hôm qua lúc…") – trước đây hay lấy nhầm tên nhóm
    if (!/(vừa xong|giây|phút|giờ|ngày|tuần|tháng|năm|hôm qua|lúc|just now|yesterday|\d+\s*(m|h|d|w|y|ph|g)$)/i.test(timeText)) timeText = '';
    // ảnh trong bài (không tính avatar, emoji, ảnh trong bình luận)
    const imgs = [...box.querySelectorAll('img')].filter(i => !isComment(i) && /scontent|fbcdn/.test(i.src || '') &&
      (i.naturalWidth >= 150 || i.getBoundingClientRect().width >= 120));
    const cut = !!msg.querySelector('[data-lcr-more]') && !!(msg.querySelector('[data-lcr-more]').offsetParent);
    // v1.9.1: số bình luận Facebook hiện dưới bài (nút "Bình luận về bài viết của X, 6 bình luận"); không có số = 0; không thấy nút = -1 (chưa biết)
    let cmts = -1;
    for (const el of box.querySelectorAll('[aria-label]')) {
      if (isComment(el)) continue;
      const al = el.getAttribute('aria-label') || '';
      const m = al.match(/,\s*([\d.,]+)\s*([KkN]?)\s*(bình luận|comments?)\s*$/i);
      if (m) { const v = parseFloat(m[1].replace(/\./g, '').replace(',', '.')); cmts = Math.round(v * (/k|n/i.test(m[2]) ? 1000 : 1)); break; }
      if (/^(bình luận về bài viết|viết bình luận|leave a comment|comment on)/i.test(al) || /^(bình luận|comment)$/i.test(al.trim())) cmts = Math.max(cmts, 0);
    }
    if (cmts < 0) { const sp = [...box.querySelectorAll('span, div[role="button"]')].find(x => !isComment(x) && /^\s*[\d.,]+\s*[KN]?\s*(bình luận|comments?)\s*$/i.test(x.innerText || '')); if (sp) cmts = parseInt((sp.innerText.match(/\d+/) || ['0'])[0], 10); }
    // dữ liệu React của Facebook gắn trên phần tử bài viết: thường có post_id (chỉ đọc)
    let fiber = null;
    try {
      const fk = Object.keys(msg).find(x => x.startsWith('__reactFiber$'));
      let f = fk ? msg[fk] : null, n = 0;
      while (f && n++ < 150 && !fiber) {
        const pr = f.memoizedProps;
        if (pr && typeof pr === 'object') for (const key of ['story', 'feedback', 'post', 'node', 'data', 'renderLocation']) {
          const v = pr[key]; if (!v || typeof v !== 'object') continue;
          const st = v.post_id ? v : (v.story && v.story.post_id ? v.story : null);
          if (st && /^\d{6,}$/.test(String(st.post_id))) {
            const a = (Array.isArray(st.actors) && st.actors[0]) || null;
            fiber = { postId: String(st.post_id), url: typeof st.url === 'string' ? st.url : '', actor: a && a.name || '', actorId: a && /^\d+$/.test(a.id || '') ? a.id : '' };
            break;
          }
        }
        f = f.return;
      }
    } catch (e) { }
    res.push({
      lid, author, authorId, text: (msg.innerText || '').replace(/\n?\s*(Xem thêm|See more|Ẩn bớt|See less)\s*$/i, '').trim().slice(0, 6000),
      hrefs, groupHref: gA ? gA.href : '', timeHref: tA ? tA.href : '', timeText,
      images: imgs.length, thumb: imgs[0] ? imgs[0].src : '', cut, cmts, fiber
    });
  }
  return res;
}

function inPageBlocked(arg) {
  const url = location.href;
  if (/\/checkpoint\/|\/login|two_step|\/recover\//.test(url)) return 'Facebook chuyển sang trang ' + url.split('?')[0];
  if (document.querySelector('input[name="email"]') && document.querySelector('input[name="pass"]')) return 'Tài khoản đang bị đăng xuất';
  const texts = [document.title, ...[...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map(d => d.innerText || '')].join(' ').toLowerCase();
  const hit = arg.words.find(w => texts.includes(w));
  return hit ? 'Facebook hiện cảnh báo: "' + hit + '"' : '';
}

/* ====== Bộ quét ====== */
/* v4.0: nhiều acc quét nhóm cùng lúc – nhớ acc nào vừa vào nhóm nào để acc khác không vào trùng (chung 1 tiến trình nên dùng chung bảng này) */
const VISIT = new Map();   // groupId → { acc, t }
const inHours = (h, a, b) => { a = Number(a); b = Number(b); if (!(a >= 0) || !(b >= 0) || a === b) return false; return a < b ? h >= a && h < b : h >= a || h < b; };
const takenByOther = (gid, accId, ms = 30 * 60e3) => { const v = VISIT.get(gid); return !!(v && v.acc !== accId && Date.now() - v.t < ms); };

/* v5.37.0: nhóm mà TỪNG acc vào không đọc được bài nào (thường do acc chưa vào nhóm / chờ duyệt).
   3 lần liền đọc 0 bài → acc đó bỏ qua nhóm 7 ngày; acc khác vẫn quét bình thường. Đọc được bài là xoá. */
const SKIP_AFTER = 3, SKIP_DAYS = 7;
function skipTable(x) { x.exec(`CREATE TABLE IF NOT EXISTS scan_skip (acc TEXT, gid TEXT, name TEXT DEFAULT '', zeros INTEGER DEFAULT 0, until INTEGER DEFAULT 0, PRIMARY KEY (acc, gid))`); }
function skippedGroups(db, acc, now = Date.now()) {
  try { skipTable(db.db); return new Set(db.db.prepare('SELECT gid FROM scan_skip WHERE acc = ? AND until > ?').all(acc, now).map(r => r.gid)); }
  catch { return new Set(); }
}
/* trả về true nếu vừa chuyển sang bỏ qua */
function noteRead(db, acc, gid, name, read, now = Date.now()) {
  const x = db.db; skipTable(x);
  if (read > 0) { x.prepare('DELETE FROM scan_skip WHERE acc = ? AND gid = ?').run(acc, gid); return false; }
  const row = x.prepare('SELECT zeros, until FROM scan_skip WHERE acc = ? AND gid = ?').get(acc, gid);
  const zeros = (row && row.until <= now && row.until ? 0 : (row ? row.zeros : 0)) + 1;
  const until = zeros >= SKIP_AFTER ? now + SKIP_DAYS * 86400e3 : 0;
  x.prepare('INSERT INTO scan_skip (acc, gid, name, zeros, until) VALUES (?, ?, ?, ?, ?) ON CONFLICT(acc, gid) DO UPDATE SET name = excluded.name, zeros = excluded.zeros, until = excluded.until').run(acc, gid, name || '', until ? 0 : zeros, until);
  return !!until;
}

class Scanner {
  constructor(db, acc) {
    this.db = db;
    this.acc = acc || { id: 'a1', name: 'Acc 1', profile: 'profile' }; // v1.7: mỗi tài khoản Facebook = 1 Scanner riêng
    this.accIdx = 0; this.accTotal = 1; this.tag = '';
    this.ctx = null; this.page = null;
    this.stopFlag = false;
    this.lost = ''; this.reopens = []; this.closing = null; this.hangMs = HANG_MS;   // xem src/scan-recovery.js
    this.status = { running: false, browserOpen: false, phase: 'Đang nghỉ', source: '', sourceIdx: 0, sourcesTotal: 0,
      session: { new: 0, dup: 0, known: 0, skip: 0, off: 0, black: 0, noLink: 0, read: 0, gql: 0 }, startedAt: null, alert: '', alertChrome: false, nextRoundAt: null };
    this.nextLid = 1;
    this.gql = new C.StoryIndex(4000);   // bài đọc được từ gói dữ liệu Facebook
    this.gqlSamples = [];                // vài gói mẫu để chị sửa bộ đọc khi Facebook đổi
    this.pending = [];                   // bài chưa có link → ghép lại khi gói dữ liệu tới sau
  }
  onResponse(r) {
    try {
      const url = r.url();
      const isGql = /facebook\.com\/api\/graphql\/?/.test(url);
      const isDoc = r.request().resourceType() === 'document' && /facebook\.com\/(groups|$|\?)/.test(url);
      if (!isGql && !isDoc) return;
      r.text().then(t => {
        if (!t || !t.includes('post_id')) return;
        const st = C.parseFbPayload(t);
        if (!st.length) return;
        this.gql.add(st);
        this.status.session.gql = (this.status.session.gql || 0) + st.length;
        if (st.filter(x => x.text).length >= 2) { this.gqlSamples.push(t.slice(0, 2e6)); if (this.gqlSamples.length > 3) this.gqlSamples.shift(); } // giữ 3 gói MỚI NHẤT có bài
      }).catch(() => { });
    } catch (e) { }
  }
  log(level, msg) { this.db.log(level, (this.tag || '') + msg); }
  /* Cài đặt chung + phần riêng của tài khoản này (chế độ, tốc độ… để trống = theo cài đặt chung) */
  cfg() {
    const s = this.db.getSettings(), a = this.acc || {};
    for (const k of ['mode', 'speed', 'groupsPerRound', 'maxPostsPerSource', 'maxMinutesPerSource', 'repeatEveryMinutes', 'homeMinutes', 'restMinMinutes', 'restMaxMinutes', 'daysBack'])
      if (a[k] !== undefined && a[k] !== null && a[k] !== '') s[k] = a[k];
    // v5.37.0: chế độ quét (Săn khách / Chấm điểm) chỉ áp cho acc quét nhóm; acc đặt riêng Trang cá nhân giữ nguyên
    if (a.mode === 'home') return s;
    return applyPreset(s);
  }

  async launch() {
    if (this.ctx && this.lost) await this.closeBrowser();   // tab cũ đã hỏng
    if (this.ctx) return;
    await this.closing;   // Chrome cũ còn đang đóng thì giữ thư mục đăng nhập
    const { chromium } = require('playwright-core');
    const s = this.cfg();
    const opts = {
      headless: !!s.hideWindow || !!(process.env.LCR_TEST && process.env.LCR_HEADLESS), viewport: null,
      args: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding', '--window-size=1280,900', '--lang=vi-VN', `--window-position=${30 + this.accIdx * 60},${30 + this.accIdx * 60}`]
    };
    const channels = process.env.LCR_TEST ? [undefined] : [s.browserChannel || 'chrome', 'chrome', 'msedge'].filter((v, i, a) => a.indexOf(v) === i);
    // acc 1 giữ thư mục đăng nhập cũ (data/profile) để khỏi phải đăng nhập lại; acc khác có thư mục riêng
    const prof = (this.acc && this.acc.profile) || 'profile';
    const dir = process.env.LCR_PROFILE ? (prof === 'profile' ? process.env.LCR_PROFILE : process.env.LCR_PROFILE + '-' + prof) : path.join(DATA_DIR, prof);
    let lastErr;
    for (const ch of channels) {
      try { this.ctx = await chromium.launchPersistentContext(dir, { ...opts, channel: ch, ...(process.env.LCR_TEST && process.env.LCR_CHROME ? {executablePath:process.env.LCR_CHROME} : {}) }); this.log('info', 'Đã mở trình duyệt (' + (ch || 'chromium') + ')'); break; }
      catch (e) { lastErr = e; }
    }
    if (!this.ctx) throw new Error('Không mở được Chrome/Edge: ' + (lastErr && lastErr.message || lastErr));
    this.lost = '';
    R.watchContext(this, this.ctx);
    this.page = this.ctx.pages()[0] || await this.ctx.newPage();
    R.watchPage(this, this.page);
    this.pageBorn = Date.now();
    this.status.browserOpen = true;
  }
  async openForLogin() {
    await this.launch();
    await this.page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' }).catch(() => { });
    this.status.phase = 'Trình duyệt đã mở – em đăng nhập Facebook cho tài khoản này rồi bấm "Bắt đầu quét"';
  }
  /* v1.8: Facebook giữ RAM rất lâu trong 1 tab → cứ browserRefreshMinutes phút thì mở tab mới, đóng tab cũ (giữ đăng nhập) */
  async freshPage(s) {
    const m = Number(s && s.browserRefreshMinutes) || 0;
    if (!m || !this.ctx || !this.page || Date.now() - (this.pageBorn || 0) < m * 60e3) return;
    try {
      const old = this.page;
      const p = await this.limit(() => this.ctx.newPage());
      this.page = p; this.pageBorn = Date.now();
      R.watchPage(this, p);
      await R.limit(() => old.close(), CLOSE_MS, () => this.stopFlag).catch(() => { });
    } catch (e) { if (!e.stopped) this.log('warn', 'Không làm mới được tab: ' + e.message); }
  }
  async closeBrowser() {
    const ctx = this.ctx;
    this.ctx = null; this.page = null; this.status.browserOpen = false;
    if (ctx) {
      const work = ctx.close().catch(() => { }).finally(() => { if (this.closing === work) this.closing = null; });
      this.closing = work;
    }
    // Chrome đơ hẳn thì Playwright tự tắt cưỡng bức sau 30 giây; không bắt nút Dừng chờ lâu như vậy
    if (this.closing) await R.limit(() => this.closing, CLOSE_MS).catch(() => { });
  }

  /* Lệnh trình duyệt có giới hạn giờ; bấm Dừng hoặc Chrome mất thì thôi chờ ngay */
  async limit(work, ms = this.hangMs) {
    try { return await R.limit(work, ms, () => this.stopFlag || this.lost); }
    catch (e) { if (e.hang) this.lost ||= 'treo'; throw e; }
  }
  async ask(work, fallback) {
    if (this.stopFlag || this.lost) return fallback;
    return this.limit(work).catch(() => fallback);
  }

  /* Nghỉ đủ giờ như cũ; Chrome mất trước hoặc trong lúc nghỉ thì xử lý luôn */
  async rest(sec) {
    const end = Date.now() + sec * 1000;
    while (!this.stopFlag) {
      if (this.lost) { const phase = this.status.phase; await this.recover(); if (!this.stopFlag) this.status.phase = phase; }
      else if (Date.now() >= end) return;
      else await this.sleep(Math.min(0.3, (end - Date.now()) / 1000));
    }
  }
  /* Mở lại Chrome sau sự cố, có nghỉ và có giới hạn. Long tự đóng cửa sổ (hoặc không chắc) thì dừng, không mở lại. */
  async recover() {
    await this.sleep(0.3);   // chờ biết chắc là sập hay đóng tay
    if (this.stopFlag) return;
    if (R.STOP[this.lost]) return this.halt(R.STOP[this.lost]);
    let why = R.WHY[this.lost] || R.WHY.sap;
    while (!this.stopFlag) {
      const plan = R.nextReopen(this.reopens, Date.now());
      if (!plan.ok) return this.halt(R.GAVE_UP);
      this.reopens = [...plan.recent, Date.now()];
      const min = Math.round(plan.restSec / 60);
      this.log('warn', `${why}, tự mở lại sau ${min} phút (lần ${this.reopens.length}/${R.MAX_REOPEN} trong 1 giờ)`);
      this.status.phase = `${why}, mở lại sau ${min} phút`;
      await this.closeBrowser();
      await this.sleep(plan.restSec);
      if (this.stopFlag) return;
      this.status.phase = 'Đang mở lại Chrome';
      try { return await this.launch(); }
      catch (e) { why = 'Chưa mở lại được Chrome'; this.log('warn', e && e.message || e); }
    }
  }
  async halt(msg) {
    this.stopFlag = true;
    this.status.alert = msg; this.status.alertChrome = true;
    this.log('alert', 'DỪNG QUÉT: ' + msg);
    await this.closeBrowser();
  }

  async sleep(sec) { const end = Date.now() + sec * 1000; while (Date.now() < end && !this.stopFlag) await new Promise(r => setTimeout(r, 300)); }

  /* v4.0: chọn NHÓM NÓNG đã đến hạn – nhóm lâu chưa vào nhất và nhiều bài MUA HCM hơn thì được ưu tiên. Không có nhóm đến hạn → null */
  pickHot(s) {
    if (!s || s.hotOn === false || s.mode !== 'groups') return null;
    let hot = []; try { hot = this.db.hotGroups(Number(s.hotDays) || 14, Number(s.hotN) || 20); } catch { return null; }
    if (!hot.length) return null;
    const h = new Date().getHours();
    const x = inHours(h, s.quietFrom, s.quietTo) ? 4 : inHours(h, s.peakFrom, s.peakTo) ? 1 : 1.5;
    const every = Math.max(5, Number(s.hotEveryMinutes) || 20) * x * 60e3, now = Date.now(), top = hot[0].n || 1, me = this.acc && this.acc.id;
    let best = null, bestW = 0;
    const skip = skippedGroups(this.db, me);
    for (const g of hot) {
      if (takenByOther(g.id, me, 20 * 60e3) || skip.has(g.id)) continue;
      const v = VISIT.get(g.id), last = Math.max(g.lastScanned || 0, v ? v.t : 0), late = (now - last) / every;
      if (late < 1) continue;
      const w = Math.min(late, 1e6) * (1 + g.n / top);
      if (w > bestW) { bestW = w; best = g; }
    }
    return best ? { url: String(best.url).replace(/[/]$/, '') + '/?sorting_setting=CHRONOLOGICAL', groupId: best.id, name: best.name, hot: true } : null;
  }
  /* v4.3.1: nhóm Đăng bài vừa gửi mà chưa có link → ghé quét nhóm đó (bảng scancheck do Đăng bài ghi), để Radar xác nhận bài */
  pickCheck(s) {
    if (!s || s.mode !== 'groups') return null;
    const x = this.db.db, now = Date.now();
    try {
      x.exec(`CREATE TABLE IF NOT EXISTS scancheck (gid TEXT PRIMARY KEY, name TEXT DEFAULT '', dueAt INTEGER, until INTEGER, tries INTEGER DEFAULT 0)`);
      x.prepare('DELETE FROM scancheck WHERE until < ? OR tries >= 2').run(now);
      const me = this.acc && this.acc.id;
      const skip = skippedGroups(this.db, me);
      const row = x.prepare('SELECT * FROM scancheck WHERE dueAt <= ? ORDER BY dueAt').all(now).find(r => !takenByOther(r.gid, me, 10 * 60e3) && !skip.has(r.gid));
      if (!row) return null;
      x.prepare('UPDATE scancheck SET tries = tries + 1, dueAt = ? WHERE gid = ?').run(now + 90 * 60e3, row.gid);   // chưa thấy thì 1,5 giờ sau ghé lần 2
      const g = this.db.listGroups().find(z => z.id === row.gid);
      return { url: (g ? String(g.url).replace(/[/]$/, '') : 'https://www.facebook.com/groups/' + row.gid) + '/?sorting_setting=CHRONOLOGICAL', groupId: row.gid, name: (g && g.name) || row.name || row.gid, hot: true, check: true };
    } catch { return null; }
  }
  stop() { this.stopFlag = true; this.status.phase = 'Đang dừng…'; }

  /* Chụp mẫu HTML trang đang mở (6 bài đầu) để chị sửa bộ đọc khi Facebook đổi giao diện */
  async snapshot() {
    if (!this.page) throw new Error('Trình duyệt chưa mở. Bấm "Mở trình duyệt", vào 1 nhóm rồi chụp lại.');
    const r = await this.page.evaluate(MSG => {
      const feed = document.querySelector('[role="feed"]');
      // v1.6: chỉ lấy khung có nội dung bài, tối đa 15 bài
      const boxes = (feed ? [...feed.children] : [...document.querySelectorAll('[aria-posinset]')]).filter(e => e.querySelector(MSG)).slice(0, 15);
      return {
        url: location.href.split('?')[0],
        counts: { feed: !!feed, feedChildren: boxes.length, message: document.querySelectorAll(MSG).length,
          posinset: document.querySelectorAll('[aria-posinset]').length, article: document.querySelectorAll('[role="article"]').length },
        html: boxes.map(e => e.outerHTML.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/ data-lcr(-[a-z]+)?="[^"]*"/g, '')).join('\n<!-- ===== BÀI TIẾP ===== -->\n')
      };
    }, MSG_SEL);
    const fs = require('fs');
    const file = path.join(DATA_DIR, 'mau-facebook-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.html');
    fs.writeFileSync(file, `<!-- ${r.url}\n${JSON.stringify(r.counts)} gql=${this.gql.size} -->\n` + r.html);
    this.gqlSamples.forEach((t, i) => fs.writeFileSync(file.replace(/\.html$/, `-graphql-${i + 1}.txt`), t));
    // v1.6: kèm bảng "app đọc được gì" của các bài vừa lưu gần nhất, để soát lỗi nhanh
    const recent = this.db.db.prepare(`SELECT author, anon, linkHow, link != '' hasLink, postedApprox, timeText, intent, product, substr(text, 1, 80) text FROM posts ORDER BY capturedAt DESC LIMIT 30`).all();
    fs.writeFileSync(file.replace(/\.html$/, '-app-doc-duoc.json'), JSON.stringify({ gqlStories: this.gql.size, recent }, null, 1));
    this.log('info', 'Đã chụp mẫu: ' + file + ' ' + JSON.stringify(r.counts));
    return { file, counts: r.counts };
  }

  async start() {
    if (this.status.running) return;
    this.stopFlag = false;
    this.status.alert = ''; this.status.alertChrome = false;
    this.reopens = [];
    this.status.running = true;
    this.status.startedAt = Date.now();
    this.rounds = 0;
    this.status.session = { new: 0, dup: 0, known: 0, skip: 0, off: 0, black: 0, noLink: 0, read: 0, gql: 0, linkAnh: 0, linkGql: 0, linkFiber: 0, linkHover: 0, lateLink: 0 };
    this.run().catch(e => { this.log('error', 'Lỗi: ' + (e && e.message || e)); this.status.alert = 'Lỗi: ' + (e && e.message || e); })
      .finally(() => { this.status.running = false; this.status.phase = this.status.alert ? 'Đã dừng vì cảnh báo' : 'Đang nghỉ'; this.status.nextRoundAt = null; });
  }

  async run() {
    await this.launch();
    if (this.cfg().mode === 'home') return this.runHome();
    do {
      const s = this.cfg();
      let sources, skip = null;   // v5.38.1: khai báo ngoài khối chế độ nhóm (5.37.0 khai báo trong khối → lỗi "skip is not defined")
      if (s.mode === 'groups') {
        skip = skippedGroups(this.db, this.acc && this.acc.id);
        let list = this.db.listGroups().filter(g => g.active && !g.removed && !skip.has(g.id));
        if (s.groupOrder === 'fixed') {
          // v5.11.0 Chấm điểm: phần nhóm cố định của acc này, nhóm lâu chưa vào nhất đi trước
          list = list.filter(g => shareOf(g.id, this.accTotal) === (this.onIdx ?? this.accIdx)).sort((a, b) => (a.lastScanned || 0) - (b.lastScanned || 0));
        } else if (s.groupOrder === 'yield') {
          // v5.11.0 Săn khách: chỉ nhóm đến hạn, xếp theo số bài mới dự kiến (thời gian từ lần trước / nhịp đăng bài của nhóm)
          const ev = new Map(); try { for (const g of this.db.groupScores()) ev.set(g.id, g.every); } catch { }
          const now = Date.now(), ratio = g => (now - (g.lastScanned || 0)) / Math.max(1, (ev.get(g.id) || 45) * 60e3);
          const ranked = list.map(g => [g, ratio(g)]).sort((a, b) => b[1] - a[1]);
          const ready = ranked.filter(x => x[1] >= 1);
          list = (ready.length ? ready : ranked.slice(0, 3)).map(x => x[0]);
        } else if ((s.groupOrder || 'random') === 'random') {
          // v2.0: thứ tự NGẪU NHIÊN mỗi vòng; nhóm vừa được acc nào quét trong 30 phút thì để cuối (đỡ 2 acc vào cùng 1 nhóm)
          for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
          // v2.0.2: chỉ vào nhóm ĐẾN HẠN – nhóm sôi động vào lại sau ~45 phút, nhóm vắng thì thưa dần (tới 1 ngày); trước đây 36% lượt vào không có bài mới
          const ev = new Map(); try { for (const g of this.db.groupScores()) ev.set(g.id, g.every); } catch { }
          const now = Date.now(), due = g => now - (g.lastScanned || 0) >= (ev.get(g.id) || 0) * 60e3;
          const ready = list.filter(due);
          list = ready.length ? ready : list.map(g => [g, (now - (g.lastScanned || 0)) / Math.max(1, (ev.get(g.id) || 1) * 60e3)]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
        } else {
          // v1.7: nhiều tài khoản → mỗi tài khoản bắt đầu ở một chỗ khác nhau trong danh sách, đỡ quét trùng cùng lúc
          const shift = list.length && this.accTotal > 1 ? Math.floor(list.length * this.accIdx / this.accTotal) : 0;
          list = list.slice(shift).concat(list.slice(0, shift));
        }
        sources = list.slice(0, s.groupsPerRound)
          .map(g => ({ url: g.url.replace(/\/$/, '') + '/?sorting_setting=CHRONOLOGICAL', groupId: g.id, name: g.name }));
      } else sources = [{ url: 'https://www.facebook.com/groups/feed/', groupId: null, name: 'Bảng tin nhóm' }];
      this.status.sourcesTotal = sources.length;
      // v5.37.0: chỉ ghi nhật ký vòng đầu (chế độ Săn khách lặp mỗi phút → trước đây ~6.000 dòng/tuần)
      const firstRound = !this.rounds; this.rounds = (this.rounds || 0) + 1;
      if (firstRound) this.log('info', `Bắt đầu vòng quét: ${sources.length} nguồn, tốc độ ${s.speed}` + (skip && skip.size ? ` · bỏ qua ${skip.size} nhóm acc này chưa đọc được` : ''));
      // v4.0: làn NHÓM NÓNG chen vào giữa các nhóm thường; nhóm acc khác vừa vào thì bỏ qua (không tốn lượt, không vào trùng)
      const hotIds = new Set();
      if (s.mode === 'groups' && s.hotOn !== false) { try { for (const g of this.db.hotGroups(Number(s.hotDays) || 14, Number(s.hotN) || 20)) hotIds.add(g.id); } catch { } }
      if (hotIds.size && firstRound) this.log('info', `Làn nhóm nóng: ${hotIds.size} nhóm nhiều bài cần mua HCM, vào lại mỗi ~${Number(s.hotEveryMinutes) || 20} phút lúc cao điểm`);
      let hotRun = 0;
      for (let i = 0; i < sources.length && !this.stopFlag; i++) {
        let src = sources[i];
        const hot = this.pickCheck(s) || (hotRun < (Number(s.hotStreak) || 2) ? this.pickHot(s) : null);
        if (hot) { hotRun++; i--; src = hot; }
        else {
          hotRun = 0;
          if (src.groupId && (hotIds.has(src.groupId) || takenByOther(src.groupId, this.acc && this.acc.id))) continue;
        }
        if (src.groupId) VISIT.set(src.groupId, { acc: this.acc && this.acc.id, t: Date.now() });
        this.status.sourceIdx = Math.max(1, i + 1); this.status.source = (src.check ? '🔎 Kiểm bài vừa đăng · ' : src.hot ? '🔥 ' : '') + src.name;
        const blocked = await this.scanSource(src, s);
        if (blocked) { this.status.alert = blocked; this.log('alert', 'DỪNG HẲN: ' + blocked); this.stopFlag = true; break; }
        if (i < sources.length - 1 && !this.stopFlag) {
          const rest = rnd(s.restMinMinutes, s.restMaxMinutes) * 60 * (s.mode === 'groups' && inHours(new Date().getHours(), s.quietFrom, s.quietTo) ? Math.max(1, Number(s.quietRestX) || 1) : 1);   // v4.0: giờ vắng nghỉ lâu hơn
          this.status.phase = `Nghỉ ${Math.round(rest / 60 * 10) / 10} phút trước nhóm tiếp theo`;
          await this.rest(rest);
        }
      }
      if (this.stopFlag || !s.repeatEveryMinutes) break;
      this.status.nextRoundAt = Date.now() + s.repeatEveryMinutes * 60e3;
      this.status.phase = 'Chờ tới vòng sau';
      await this.rest(s.repeatEveryMinutes * 60);
      this.status.nextRoundAt = null;
    } while (!this.stopFlag);
    this.log('info', `Kết thúc: ${this.status.session.new} bài mới, ${this.status.session.dup} bài gộp trùng, ${this.status.session.noLink} bài thiếu link`);
    if (!this.status.alert) await this.closeBrowser(); // có cảnh báo thì để mở cho em xem
  }

  /* Chế độ TRANG CÁ NHÂN (v1.4): mở trang chủ Facebook của tài khoản quét (bảng tin của Eric Ngô),
     lướt khoảng homeMinutes phút → F5 tải lại để lấy bài mới → lặp tới khi em bấm Dừng. */
  async runHome() {
    let round = 0;
    while (!this.stopFlag) {
      const s = this.cfg();
      round++;
      this.status.sourcesTotal = 0; this.status.sourceIdx = round;
      const src = { url: 'https://www.facebook.com/', groupId: null, name: 'Trang cá nhân (lượt ' + round + ')', home: true };
      this.status.source = src.name;
      const blocked = await this.scanSource(src, { ...s, maxMinutesPerSource: Math.max(0.5, Number(s.homeMinutes) || 2), maxPostsPerSource: 100000 });
      if (blocked) { this.status.alert = blocked; this.log('alert', 'DỪNG HẲN: ' + blocked); this.stopFlag = true; break; }
      if (this.stopFlag) break;
      this.status.phase = 'F5 tải lại trang…';
      await this.rest(rnd(3, 6));
    }
    this.log('info', `Kết thúc: ${this.status.session.new} bài mới, ${this.status.session.dup} bài gộp trùng, ${this.status.session.noLink} bài thiếu link`);
    if (!this.status.alert) await this.closeBrowser();
  }

  /* Gói dữ liệu đôi khi tới SAU khi bài đã hiện → ghép link lại cho bài đã lưu mà còn thiếu link */
  fillPending() {
    if (!this.pending.length) return;
    const keep = [];
    for (const x of this.pending) {
      const g = this.gql.match(x.text);
      const link = g ? (g.url || C.buildLink(x.gid || g.groupId, g.postId)) : '';
      if (link) { this.db.fillLink(x.id, link, 'gql', g); this.status.session.lateLink = (this.status.session.lateLink || 0) + 1; this.status.session.noLink = Math.max(0, this.status.session.noLink - 1); }
      else keep.push(x);
    }
    this.pending = keep;
  }

  /* Chrome hỏng khi đang ở trang đăng nhập / xác minh thì vẫn là cảnh báo Facebook → dừng hẳn, không mở lại */
  lostAt(page) { return !this.stopFlag && LOGIN_URL.test(page.url()) ? NEED_LOGIN : ''; }

  /* Quét 1 nguồn. Trả về chuỗi cảnh báo nếu bị chặn, ngược lại '' */
  async scanSource(src, s) {
    if (!this.lost) await this.freshPage(s);
    const page = this.page;
    if (!page) this.lost ||= 'sap';
    if (this.lost) { if (src.groupId) VISIT.delete(src.groupId); return ''; }   // chưa vào nhóm; vòng quét lo mở lại (rest → recover)
    this.status.phase = 'Mở ' + src.name;
    // v5.37.0: mở lỗi thì bỏ qua nhóm – trước đây vẫn đọc trang của nhóm TRƯỚC rồi ghi bài vào nhóm này (sai link)
    const opened = await this.limit(() => page.goto(src.url, { waitUntil: 'domcontentloaded', timeout: 60000 }), 65e3).then(() => true, async e => {
      if (e.name === 'TimeoutError') await this.ask(() => page.evaluate(() => 1));   // mạng chậm thì trang vẫn trả lời, trang treo thì không
      if (!this.stopFlag) this.log('warn', 'Không mở được ' + src.name + ', bỏ qua lượt này: ' + (this.lost ? 'Chrome gặp sự cố' : e.message));
      return false;
    });
    if (!opened) {
      if (this.lost) return this.lostAt(page);   // giữ dấu vừa vào nhóm này để không quay lại ngay
      if (src.groupId) VISIT.delete(src.groupId);
      return '';
    }
    await this.sleep(rnd(3, 5));
    if (LOGIN_URL.test(page.url())) return NEED_LOGIN;
    let blocked = await this.ask(() => page.evaluate(inPageBlocked, { words: BLOCK_WORDS }), '');
    if (blocked) return blocked;
    await this.ask(() => page.mouse.move(640, 450));

    const t0 = Date.now();
    let read = 0, known = 0, old = 0, idle = 0, found = 0, lastHeight = 0, why = '';
    const maxMs = s.maxMinutesPerSource * 60e3;
    const cutoff = Date.now() - s.daysBack * 86400e3;
    const knownLimit = src.home ? Infinity : s.mode === 'groups' ? (Number(s.knownLimit) || 10) : 30; // trang cá nhân: lướt đủ thời gian rồi F5
    this.status.phase = 'Đang quét ' + src.name;

    while (!this.stopFlag && !this.lost) {
      const { items, next } = await this.ask(() => page.evaluate(inPageCollect, { next: this.nextLid, MSG_SEL }), { items: [], next: this.nextLid });
      this.nextLid = next;
      // bấm "Xem thêm"
      if (s.expandSeeMore) {
        for (const it of items.filter(x => x.more)) {
          const url0 = page.url();
          await this.ask(() => page.locator(`[data-lcr="${it.lid}"] [data-lcr-more]`).first().click({ timeout: 2500 }));
          await this.ask(() => page.waitForTimeout(rnd(250, 600)));
          if (page.url() !== url0) { await this.ask(() => page.goBack()); await this.ask(() => page.waitForTimeout(1500)); }
          if (await this.ask(() => page.locator('[role="dialog"]').count(), 0)) await this.ask(() => page.keyboard.press('Escape'));
        }
      }
      const posts = items.length ? await this.ask(() => page.evaluate(inPageRead, { lids: items.map(x => x.lid), MSG_SEL }), []) : [];
      await timedJob(this.db, 'scanner.page', async () => {
        for (const p of posts) {
          if (this.stopFlag) break;
          if (!p.text || p.text.trim().length < (p.images ? 3 : 8)) continue;   // v5.11.0: bài chủ yếu là ảnh ("pass", "còn") vẫn lấy
          // lấy link
          let pid = null, gid = src.groupId, how = '', url = '';
          for (const h of p.hrefs) { const r = C.postIdFromHref(h); if (r && (!pid || r.how === 'link')) { pid = r.postId; how = r.how; url = r.url || ''; if (r.groupId) gid = gid || r.groupId; if (r.how === 'link') break; } }
          if (!gid) gid = C.groupIdFromHref(p.groupHref);
          // gói dữ liệu Facebook: link + người đăng + giờ đăng chính xác (cả bài ẩn danh, bài không có ảnh)
          const g = this.gql.match(p.text);
          if (g && g.ad) continue; // bài quảng cáo (được tài trợ) → bỏ
          if (g) {
            if (!pid) { pid = g.postId; how = 'gql'; url = g.url || ''; }
            if (!gid && g.groupId) gid = g.groupId;
            if (g.authorId && !p.authorId) p.authorId = g.authorId;
            if (g.author && (!p.author || g.anon || C.isAnonName(p.author) || C.cleanAuthor(p.author, p.text) === '')) p.author = g.author;
            if (g.anon) p.anon = true;
          }
          if (!pid && p.fiber) { pid = p.fiber.postId; how = 'react'; const r2 = C.postIdFromHref(p.fiber.url); if (r2 && r2.groupId) gid = gid || r2.groupId; if (r2 && r2.url) url = r2.url;
            if (!p.author && p.fiber.actor) p.author = p.fiber.actor; if (!p.authorId && p.fiber.actorId) p.authorId = p.fiber.actorId; }
          if (!pid && this.gql.size === 0) { // dự phòng cuối (khi chưa đọc được gói dữ liệu nào): rê chuột GIẢ LẬP vào mốc giờ
            const loc = page.locator(`[data-lcr="${p.lid}"] [data-lcr-time]`).first();
            if (await this.ask(() => loc.count(), 0)) {
              await this.ask(() => loc.scrollIntoViewIfNeeded({ timeout: 2000 }));
              await this.ask(() => loc.focus({ timeout: 1500 }));
              await this.ask(() => loc.hover({ timeout: 2500, force: true }));
              await this.ask(() => page.waitForTimeout(rnd(400, 800)));
              let href = await this.ask(() => loc.getAttribute('href'), '') || '';
              if (!href || href === '#') { await this.ask(() => page.waitForTimeout(600)); href = await this.ask(() => loc.getAttribute('href'), '') || ''; }
              const abs = href.startsWith('/') ? 'https://www.facebook.com' + href : href;
              const r = C.postIdFromHref(abs);
              if (r) { pid = r.postId; how = 'hover'; if (r.groupId) gid = gid || r.groupId; }
              await this.ask(() => page.mouse.move(rnd(300, 900), rnd(200, 700)));
            }
          }
          const link = C.buildLink(gid, pid) || url; // bài trang cá nhân: không có nhóm → dùng link gốc
          const id = pid ? `${gid || 'x'}_${pid}` : 'h_' + C.hash(p.author + '|' + C.strip(p.text).slice(0, 300));
          const postedApprox = (g && g.createdAt) || C.parseRelTime(p.timeText);
          read++; this.status.session.read++;
          if (postedApprox && postedApprox < cutoff) { old++; if (s.mode === 'groups' && old >= 5) break; continue; } else old = 0;
          const r = this.db.savePost({
            id, link, linkHow: how, groupId: gid || '', groupName: src.groupId ? src.name : '', author: p.author, authorId: p.authorId, anon: !!p.anon, text: p.text,
            images: p.images, thumb: p.thumb, capturedAt: Date.now(), postedApprox, timeText: p.timeText, cut: p.cut, cmts: p.cmts, origin: src.home ? 'canhan' : 'nhom'
          }, s);
          this.status.session[r] = (this.status.session[r] || 0) + 1;
          try { this.db.accStat(this.acc && this.acc.id, r, this.db._lastIntent); } catch { }
          if (link) { const k = { anh: 'linkAnh', link: 'linkAnh', gql: 'linkGql', react: 'linkFiber', hover: 'linkHover' }[how]; if (k) this.status.session[k] = (this.status.session[k] || 0) + 1; }
          else if (r === 'new' || r === 'dup') { this.pending.push({ id, text: p.text, gid }); if (this.pending.length > 300) this.pending.shift(); }
          if (!link) { this.status.session.noLink++; if (!(await this.ask(() => page.locator(`[data-lcr="${p.lid}"] [data-lcr-time]`).count(), 0))) this.status.session.noTime = (this.status.session.noTime || 0) + 1; }
          if (r === 'known') known++; else { known = 0; found++; }
        }
        this.fillPending();
      });
      if (s.mode === 'groups' && old >= 5) { why = `tới bài cũ hơn ${s.daysBack} ngày`; break; }
      if (known >= knownLimit) { why = `gặp ${known} bài đã có liên tiếp`; break; }
      if (read >= s.maxPostsPerSource) { why = `đủ ${s.maxPostsPerSource} bài`; break; }
      if (Date.now() - t0 > maxMs) { why = `hết ${s.maxMinutesPerSource} phút`; break; }

      blocked = await this.ask(() => page.evaluate(inPageBlocked, { words: BLOCK_WORDS }), '');
      if (blocked) return blocked;

      // cuộn
      await this.ask(() => page.mouse.wheel(0, rnd(550, 950)));
      const [a, b] = SPEED[s.speed] || SPEED[2];
      await this.sleep(rnd(a, b));
      const h = await this.ask(() => page.evaluate(() => document.body.scrollHeight), 0);
      if (!items.length && h === lastHeight) { if (++idle >= 6) { why = 'không tải thêm bài'; break; } } else idle = 0;
      lastHeight = h;
    }
    this.fillPending();
    if (this.lost && !this.stopFlag) {   // đọc dở vì Chrome: không tính là nhóm không đọc được, không tính là nhóm vắng
      if (src.groupId && read) this.db.touchGroup(src.groupId, found);
      this.log('warn', `${src.name}: đang đọc thì Chrome gặp sự cố, đã lưu ${read} bài đọc được`);
      return this.lostAt(page);
    }
    if (src.groupId) this.db.touchGroup(src.groupId, found);
    // v5.37.0: 1 dòng mỗi lượt vào nhóm (gộp lý do dừng); lượt không có gì mới thì không ghi
    if (found || !read || src.home) this.log('info', `${src.name}: đọc ${read} bài, ${found} bài mới/gộp` + (why ? ` · dừng: ${why}` : ''));
    if (src.groupId && !src.home && !this.stopFlag) {
      const me = this.acc && this.acc.id;
      try {
        if (!read) VISIT.delete(src.groupId);   // acc này không đọc được → acc khác vào được ngay, không phải chờ 30 phút
        if (noteRead(this.db, me, src.groupId, src.name, read)) this.log('warn', `${src.name}: ${SKIP_AFTER} lần liền không đọc được bài nào (có thể acc chưa vào nhóm hoặc đang chờ duyệt) → acc này bỏ qua nhóm ${SKIP_DAYS} ngày, acc khác vẫn quét`);
      } catch { }
    }
    return '';
  }
}
module.exports = { noteRead, skippedGroups, SKIP_AFTER, PRESETS, applyPreset, shareOf, Scanner, inPageCollect, inPageRead, inPageBlocked, MSG_SEL, VISIT, inHours };
