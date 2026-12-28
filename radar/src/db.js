'use strict';
/* Kho dữ liệu cục bộ: SQLite có sẵn trong Node (node:sqlite), không cần cài thêm. File: data/radar.db
   v1.2 (05/11): Dealer, black/white list người đăng, nhãn OFF (không liên quan), Kho tiềm năng (status), Thị trường theo hãng
   v1.3 (06/11): cây sản phẩm Hãng → Loại → Model (data/taxonomy.json), khu vực HCM/Khác, tên ẩn danh, link từ gói dữ liệu Facebook,
                 "Cần xem lại" (độ chắc < 0.6), dashboard xu hướng */
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const C = require('./core');
const M = require('./match');
const { StockIndex } = require('./radar-stock');
const Refresh = require('./post-refresh');
const Topic = require('./group-topic');

const DATA_DIR = require('./data-dir').resolveDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });

const DEFAULT_SETTINGS = {
  mode: 'feed',            // feed = bảng tin nhóm, groups = từng nhóm trong danh sách, home = trang cá nhân (lướt rồi F5)
  homeMinutes: 2,          // trang cá nhân: lướt bao nhiêu phút thì F5 một lần
  mktMinBan: 10,           // Thị trường: ẩn dòng có ít hơn N bài ĐANG BÁN (0 = hiện hết)
  mktResetAt: 0,           // Thị trường: chỉ đếm bài từ lúc này (bấm "Đặt lại về 0")
  speed: 2,                // 1 chậm nhất … 5 nhanh nhất
  driveBackupOn:false, driveBackupDir:'', driveBackupState:null,
  maxPostsPerSource: 150,
  maxMinutesPerSource: 8,
  groupsPerRound: 10,
  restMinMinutes: 2, restMaxMinutes: 4,
  repeatEveryMinutes: 0,   // 0 = chạy 1 vòng rồi dừng
  daysBack: 3,
  dupThreshold: 0.5,
  expandSeeMore: true,
  ownAuthors: ['Bá Long', 'Gia Bảo', 'Ngô Gia Bảo', 'Eric Ngô', 'LC Cues'],
  dealerMin: 8,            // Dealer = người đăng ≥ dealerMin bài KHÁC NHAU trong dealerDays ngày
  dealerDays: 7,
  cleanDays: 7,            // dọn kho: bài trùng / bài ẩn cũ hơn N ngày thì xoá (0 = không dọn)
  readRules: 0,            // đã đọc lại bài cũ theo bộ luật số mấy (src/post-refresh.js)
  browserRefreshMinutes: 30, // v1.8: mỗi N phút mở tab mới, đóng tab cũ để Facebook nhả RAM (0 = tắt)
  geminiKey: '', geminiModel: 'gemini-2.5-flash', aiMinConfidence: 0.8, aiDelaySeconds: 5,
  groqKey: '', groqModel: 'llama-3.3-70b-versatile', openrouterKey: '', openrouterModel: 'meta-llama/llama-3.3-70b-instruct:free',
  reviewBelow: 0.6,        // MUA/BÁN độ chắc dưới mức này → "Cần xem lại", chưa tính vào Thị trường
  schema: 0,
  accounts: null,          // v1.7: danh sách tài khoản quét (null = dùng mặc định, xem src/pool.js)
  scanPreset: '',          // v5.11.0: chế độ quét – '' tuỳ chỉnh · 'cham' Chấm điểm · 'san' Săn khách
  groupOrder: 'random',    // v2.0: thứ tự quét nhóm: random (ngẫu nhiên) / rotate (lần lượt)
  // v4.0: LÀN NHÓM NÓNG – ~20 nhóm có nhiều bài CẦN MUA ở HCM nhất được vào lại thường xuyên, xen kẽ với nhóm thường (không bỏ nhóm nào)
  hotOn: true, hotN: 20, hotDays: 14,
  hotEveryMinutes: 20,     // nhóm nóng vào lại sau ~20 phút giờ cao điểm (giờ thường x1.5, giờ vắng x4)
  hotStreak: 2,            // tối đa 2 nhóm nóng liên tiếp rồi phải xen 1 nhóm thường
  peakFrom: 14, peakTo: 24, quietFrom: 3, quietTo: 7,   // giờ cao điểm / giờ vắng (giờ máy, đo từ bài MUA 14 ngày)
  quietRestX: 3,           // giờ vắng: acc quét nhóm nghỉ giữa 2 nhóm lâu gấp 3 → đỡ bị Facebook để ý
  scoreEveryMinutes: 360,  // v2.0: quét đủ bấy nhiêu phút thì chấm điểm nhóm lại
  scoreScanMin: 0, lastScoreAt: 0, scoreRounds: 0,
  autoRemoveGroups: true,  // v2.0.2: mỗi vòng chấm tự loại nhóm chết / dưới 1 điểm
  notionToken: '',         // v2.2: khoá tích hợp Notion (đọc kho hàng)
  postAuto: false,         // v3.0 Đăng bài: bật lịch tự đăng
  postRecoveryAuto: true, postRecoverySeconds: 30, postRecoveryHours: 2,
  postAccounts: [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }, { id: 'er', name: 'Eric Ngô' }],
  postSpeed: 25,           // phút cho mỗi 5 nhóm (trung bình, giãn ngẫu nhiên ±35%)
  postDailyCap: 60,        // tối đa bài/ngày/acc
  postRampStart: 140,       // v3.1: số nhóm/ngày/acc lúc bắt đầu, mỗi tuần không bị cảnh báo +30%
  postRampMax: 140,        // trần số nhóm/ngày/acc
  postRamp: {},            // acc → { cap, since, lastWarn }
  postRepostMin: 24,       // cùng món, cùng nhóm: đăng lại sau 48–72 giờ (ngẫu nhiên)
  postRepostMax: 36,
  postAutoGroupsMax: 200,  // số nhóm dùng để đăng bài, xem src/group-pool.js
  postPool565: false,      // đã đổi sang mức 140 lượt, 200 nhóm (chỉ đổi một lần)
  postDailyTarget: 0,
  postAccTargets: {},      // v4.3.33: mục tiêu gửi/ngày riêng từng acc { ba: 150, ... }
  postWindow: ['06:00', '23:59'],   // khung giờ được đăng / up / trả lời
  postUpOn: true, postUpTexts: [], postUpPerDay: 5, postUpDays: 3, postUpPricePct: 20, postUpWindow: ['07:00', '23:00'], postUpShare: 0.6, postUpPriceTexts: [], postUpPause: {},
  postUpChangedAt: 0,      // lần gần nhất đổi số lần up; gợi ý ở thẻ Tỷ lệ up chỉ đọc số liệu sau mốc này
  postReplyOn: true, postReplyTexts: [],
  postNotify: true,
  // v3.6 bảo vệ acc + bình luận đầu + đổi nhẹ ảnh
  postPace: '',            // 'nhanh' | 'vua' | 'cham' | 'tuy' ('' = tự suy từ postSpeed)
  postExtraSafe: true, postBusyOn: true, postBusyN: 20, postShuffle: true, postPresence: 2, postImgVary: true, postWatermark: require('./watermark').DEFAULTS, postTong: { captions: {}, look: {} },
  postFirstOn: true, postFirstTexts: [], postFirstDelay: [15, 60], postUpDelay: [2, 8], postUpCount: [1, 2], postUpGap: [6, 20], postWinMode: 'an',
  postBuyerV1: false, postCmtV3: false, postV43: false, postV431: false,
  postWaitDays: 5, postDeadGroups: 80, postWaitHide: [], postWaitLater: null, postGroupDayMax: 3, postReviewPerHour: 6, postProbe: true, postEase: true, postExpireOn: false,   // v3.7: Chờ lên bài – lâu chưa đăng (ngày) / đăng N nhóm chưa ra khách / món em ẩn
  driveRoot: 'G:\\My Drive\\Long\\03_Gay-co', driveScanAt: 0,   // v3.7: thư mục ảnh gậy (Google Drive trên máy) – Kho / Đã Bán
  driveSnapshotRoot: null, // Gốc của lần quét thành công, có thể khác thư mục vừa chọn.
  postV31: false,
  postGroupGapHours: 6,    // 1 acc không đăng 2 bài (2 món khác nhau) vào cùng 1 nhóm trong N giờ
  postLateMinutes: 90,     // máy mở trễ bao lâu vẫn đăng bù
  postSkipDead: true,      // bỏ nhóm Radar chấm chết
  postBanned: ['hình', 'video'],
  postPausedUntil: {},     // acc → thời điểm hết tạm dừng (do FB cảnh báo)
  notionDb: '55b60619a61d4b0d881bc6dc157c05a2',   // v2.2: database "Kho gậy billiards của Long"
  notionSource: '', notionSyncedKey: '', notionSyncedSource: '', notionIncomplete: 0,
  notionCustomerSource: '', notionCustomerDb: '', saleCheckBaselineAt: 0, driveAutoCreate: true, kgNotion: true, driveAutoInit: 0, postPeakFocus: true, captionCleanV1: 0, captionCleanBackup: {},
  skipModels: [],          // v2.4: Hàng không bán – [{ brand, model, label }] (model '' = cả hãng)
  skipBudgetOn: false, skipBudgetMax: 1500000, skipCats: [], skipWords: [],   // v2.6: từ khoá né [{ kw }] (Radar → K)
    // v2.5: nhóm nhu cầu không bán (id trong core SKIP_CATS)   // v2.4: bỏ bài cần mua có ngân sách dưới mức này / ghi hssv, sinh viên
  notionSyncAt: 0,            // v2.2: khớp hàng với bài / bình luận trong N ngày
  junkDays: 3,             // v1.9.1: bài rác / không liên quan chỉ giữ 3 ngày
  commentBg: false,        // v1.9: tự mở bài đã lọc (BÁN, HCM) để đọc bình luận → tìm khách hỏi mua
  commentAcc: 'a3',        // v1.9: tài khoản quét nào làm việc đọc bình luận
  commentPerHour: 20,      // v1.9: tối đa bao nhiêu bài mỗi giờ
  commentBatch: 4,         // v1.9: mỗi lần rảnh (giữa 2 nhóm) đọc tối đa bấy nhiêu bài
  commentDays: 3,          // v1.9: chỉ đọc bài đăng trong N ngày gần đây
  browserChannel: 'chrome', hideWindow: false
};
const HIDDEN = ['OFF', 'SKIP'];            // nhãn không hiện, không đếm
// nhãn ẩn danh chung của Facebook → mỗi bài là một người khác nhau, không gộp thành 1 "Dealer"
const GENERIC_ANON = ['Người tham gia ẩn danh', 'Thành viên ẩn danh', 'Anonymous participant', 'Anonymous member'];
// v1.7.2: tên ẩn danh chung ("Người tham gia ẩn danh") luôn là anon – mã của bài ẩn danh đổi theo từng bài, không dùng để nhận diện người
/* v1.8.1: "mã người đăng" (akey) lưu hẳn vào cột posts.akey
   - "Người tham gia ẩn danh": không biết là ai → mỗi bài 1 mã riêng (anon:…), không đánh Dealer được
   - Biệt danh ẩn danh của Facebook (VibrantPhoenix3041, CapablePanda7955…): Facebook đổi MÃ SỐ theo từng bài nhưng
     GIỮ NGUYÊN biệt danh → nhận diện theo biệt danh (alias:…). Trước đây theo mã số nên đánh Dealer xong bài sau vẫn hiện.
   - Còn lại: mã Facebook (authorId), không có thì theo tên */
const GENERIC_RE = /^(thành viên ẩn danh|người tham gia ẩn danh|anonymous member|anonymous participant)/i;
const ALIAS_RE = /^(?:[A-Z][a-z]+){2,4}\d{2,5}$|^[\p{L}_]+_\p{L}+\d{3,5}$/u;
const akeyOf = p => {
  const a = String(p.author || '').trim();
  if (GENERIC_ANON.includes(a) || GENERIC_RE.test(a)) return 'anon:' + (p.id || '');
  if (ALIAS_RE.test(a)) return 'alias:' + a;
  return p.authorId ? String(p.authorId) : 'name:' + a;
};
const AKEY = 'akey';
// v4.3.26: gộp trùng theo từ
const realAkey = a => !!a && !String(a).startsWith('anon:') && a !== 'name:';
const DUP_STOP = new Set(['a', 'ae', 'anh', 'em', 'e', 'minh', 'mk', 'ib', 'inb', 'nha', 'nhe', 'nhé', 'ơi', 'oi', 'nhe', 'the', 'va', 'vs', 'co', 'khong', 'ko', 'k', 'can', 'cho', 'la', 'thi', 'nao', 'ai', 'gi', 'nhe']);
// từ cùng nghĩa hay đổi qua lại khi đăng lại: tìm/kiếm, bán/bay/pass/thanh lý
const DUP_SYN = { kiem: 'tim', kim: 'tim', bay: 'ban', pass: 'ban', pas: 'ban', tly: 'ban', ly: 'ban', thanh: 'ban', gl: 'gl', giaoluu: 'gl', gdtt: 'gdtt', hnoi: 'hn', hanoi: 'hn', sg: 'hcm', tphcm: 'hcm' };
function dupWordSet(t) { return new Set(C.strip(t).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w && !DUP_STOP.has(w)).map(w => DUP_SYN[w] || w)); }
function dupWordSim(A, B) { let i = 0; for (const w of A) if (B.has(w)) i++; const min = Math.min(A.size, B.size); return { j: i / Math.max(1, A.size + B.size - i), c: i / Math.max(1, min), min }; }
const DUP_PRICE = /^\d+([.,]\d+)?(m|tr|k|x|mx|d|đ|c|cay|trieu|xx|xxx|xm)?[a-z0-9]{0,2}$/;
// từ "riêng" (tên món / mã: phin, magic, c8, bk2…) có ở bài này mà bài kia không có; giá, số lượng, từ phổ biến không tính
const DUP_PLACE = /^(q|p|kv|kvuc)\d{1,2}$/;   // q7, p12 – quận / phường
// từ "riêng" = mã có chữ + số (c8, rd06, 12mm) hoặc từ ≥ 4 chữ cái, ít người dùng; giá, quận, từ ngắn, từ phổ biến không tính
function dupOwnWords(A, B, df, N) { let n = 0; for (const w of A) if (!B.has(w) && !DUP_PRICE.test(w) && !DUP_PLACE.test(w) && ((/\d/.test(w) && /\p{L}/u.test(w)) || w.length >= 4) && (df.get(w) || 0) < Math.max(3, N * 0.01)) n++; return n; }
function dupOwnAny(A, B) { let n = 0; for (const w of A) if (!B.has(w) && w.length >= 2 && !DUP_PRICE.test(w) && !DUP_PLACE.test(w)) n++; return n; }
// 2 bài khác món: 1 bên có tên/mã riêng, bên kia cũng có chữ riêng của nó (không chỉ thêm giá / quận / từ đệm)
function dupTwoItems(A, B, df, N) { const a = dupOwnWords(A, B, df, N), b = dupOwnWords(B, A, df, N); return (a > 0 && dupOwnAny(B, A) > 0) || (b > 0 && dupOwnAny(A, B) > 0); }
function dupConflict(a, b) { const d = (u, v) => !!u && !!v && C.strip(u) !== C.strip(v); return d(a.brand, b.brand) || d(a.model, b.model) || d(a.ptype, b.ptype); }
const REL_MIN = 0.15;   // v5.11.0: dưới 15% bài mua bán gậy = nhóm không liên quan
const GS_COLS = ['visits', 'read', 'uniq', 'dup', 'mua', 'ban', 'dealer', 'rac', 'spam', 'giai', 'si', 'c3'];
const C3_RE = /(?<![\p{L}\p{N}])(3\s?c|libre)(?![\p{L}\p{N}])|3 băng|ba băng|carom|cơ 3 c/iu;   // cơ 3 băng / carom / libre – không phải hàng em buôn
const SCHEMA = 14;
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const UNK = { type: '(chưa rõ loại)', model: '(chưa rõ model)', ngon: 'Ngọn (chưa rõ chất liệu)' };

function dealerLimit(value, min) {
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isSafeInteger(n) && n >= min ? n : null;
}

function validateTaxonomy(tx) {
  const named = value => typeof value === 'string' && value.trim() !== '';
  function words(list, field) {
    if (!Array.isArray(list) || !list.every(named)) throw Error(field + ' phải là danh sách chữ.');
  }
  if (!Array.isArray(tx?.types) || !Array.isArray(tx.brands)) throw Error('Thiếu "brands" hoặc "types"');
  for (const type of tx.types) {
    if (!named(type?.name)) throw Error('Có loại hàng chưa đặt tên.');
    words(type.words, 'Từ khóa của ' + type.name);
  }
  if (tx.materials != null && (typeof tx.materials !== 'object' || Array.isArray(tx.materials)))
    throw Error('Chất liệu phải được nhóm theo tên.');
  for (const [material, list] of Object.entries(tx.materials || {})) words(list, 'Từ khóa của ' + material);
  for (const brand of tx.brands) {
    if (!named(brand?.name)) throw Error('Có hãng chưa đặt tên.');
    words(brand.aliases ?? [], 'Tên khác của ' + brand.name);
    if (brand.defaultType && !C.CATS.includes(brand.defaultType)) throw Error('Loại mặc định không hợp lệ ở ' + brand.name);
    if (!Array.isArray(brand.models ?? [])) throw Error('Cần danh sách model cho ' + brand.name);
    for (const model of brand.models || []) {
      if (!named(model?.name)) throw Error('Hãng ' + brand.name + ' có model chưa đặt tên.');
      if (model.type && !C.CATS.includes(model.type)) throw Error('Loại không hợp lệ của ' + model.name);
      words(model.aliases ?? [], 'Tên khác của ' + model.name);
    }
  }
}

class DB {
  constructor(file = path.join(DATA_DIR, 'radar.db')) {
    this.db = new DatabaseSync(file);
    // Lần mở thứ hai có thể gặp khoá ghi ngắn của tiến trình đầu trong lúc khởi tạo.
    const previousTimeout = this.db.prepare('PRAGMA busy_timeout').get().timeout;
    this.db.exec(`
      PRAGMA busy_timeout = 750;
      PRAGMA journal_mode = WAL;
      PRAGMA journal_size_limit = 67108864;
      -- 14/12 (Mít): WAL + NORMAL vẫn an toàn (mất điện chỉ mất vài giây ghi cuối, không hỏng file) nhưng bớt fsync mỗi lần quét ghi bài trên Windows;
      -- cache 32 MB thay cho 2 MB mặc định để Kho gốc/Radar đọc lại không phải ra ổ đĩa
      PRAGMA synchronous = NORMAL;
      PRAGMA cache_size = -32000;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY, link TEXT, linkHow TEXT, groupId TEXT, groupName TEXT, author TEXT,
        text TEXT, images INTEGER, thumb TEXT, capturedAt INTEGER, postedApprox INTEGER, timeText TEXT,
        intent TEXT, confidence REAL, source TEXT, evidence TEXT, sold INTEGER,
        product TEXT, ptype TEXT, brand TEXT, model TEXT, price INTEGER, priceRaw TEXT,
        own INTEGER, dupOf TEXT, seen INTEGER DEFAULT 1, groupsSeen TEXT, aiTried INTEGER DEFAULT 0, cut INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS ix_posts_cap ON posts(capturedAt);
      CREATE INDEX IF NOT EXISTS ix_posts_author ON posts(author, capturedAt);
      CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT, url TEXT, lastScanned INTEGER DEFAULT 0, found INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
      CREATE TABLE IF NOT EXISTS logs (t INTEGER, level TEXT, msg TEXT);
      CREATE TABLE IF NOT EXISTS authors (akey TEXT PRIMARY KEY, name TEXT, list TEXT, reason TEXT, addedAt INTEGER);
    `);
    // nâng cấp kho cũ: thêm cột còn thiếu (v1 → v1.1 → v1.2)
    const cols = this.db.prepare('PRAGMA table_info(posts)').all().map(c => c.name);
    const add = (c, def) => { if (!cols.includes(c)) this.db.exec(`ALTER TABLE posts ADD COLUMN ${c} ${def}`); };
    add('authorId', "TEXT DEFAULT ''");
    add('off', "TEXT DEFAULT ''");          // lý do không liên quan: giai / ban / clb / phukien / spam / blacklist
    add('status', "TEXT DEFAULT ''");       // '' mới · 'tiemnang' kho tiềm năng · 'xoa' thùng rác · 'xong' đã liên hệ
    add('statusAt', 'INTEGER');
    add('note', "TEXT DEFAULT ''");
    add('region', "TEXT DEFAULT ''");       // v1.3: HCM / KHAC / '' (bài không ghi)
    add('anon', 'INTEGER DEFAULT 0');
    add('hn', 'INTEGER DEFAULT 0');         // v2.5: bài ở Hà Nội (Radar: tick "Ẩn bài HN")       // v1.3: người đăng ẩn danh
    add('firstPosted', 'INTEGER DEFAULT 0');   // bài được đăng lại: ngày của lần đầu, postedApprox là lần mới nhất
    add('origin', "TEXT DEFAULT 'nhom'");   // v1.4: nhom = quét nhóm / bảng tin nhóm · canhan = trang cá nhân
    add('aiBy', "TEXT DEFAULT ''");          // v1.5: bên AI nào gán nhãn (+ chốt chặn nếu có sửa)
    add('akey', "TEXT DEFAULT ''");          // v1.8.1: mã người đăng (xem akeyOf)
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_posts_akey ON posts(akey, capturedAt)');
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_posts_aid ON posts(authorId, capturedAt)');
    this.db.exec(`CREATE INDEX IF NOT EXISTS ix_posts_status ON posts(status);
      CREATE INDEX IF NOT EXISTS ix_posts_radar_time ON posts(COALESCE(postedApprox,capturedAt))
        WHERE own = 0 AND dupOf IS NULL AND COALESCE(status,'') = '' AND COALESCE(link,'') != '' AND intent NOT IN ('OFF','SKIP');
      CREATE INDEX IF NOT EXISTS ix_posts_dealer_cover ON posts(akey, capturedAt, author)
        WHERE own = 0 AND dupOf IS NULL AND intent NOT IN ('OFF','SKIP');
      CREATE INDEX IF NOT EXISTS ix_posts_twin_cover ON posts(authorId, author, capturedAt)
        WHERE authorId != '' AND COALESCE(anon,0) = 0;
      CREATE INDEX IF NOT EXISTS ix_posts_sale_group ON posts(groupId, capturedAt, intent)
        WHERE groupId != '' AND own = 0 AND dupOf IS NULL;
      CREATE INDEX IF NOT EXISTS ix_posts_score_author ON posts(groupId,akey)
        WHERE dupOf IS NULL AND intent IN ('MUA','BAN') AND groupId != '';
      CREATE INDEX IF NOT EXISTS ix_posts_sell_time ON posts(postedApprox) WHERE intent = 'BAN' AND own = 0;`);
    // v1.8: so trùng nhanh hơn (tìm bài cùng sản phẩm trong 3 ngày) + thống kê từng tài khoản quét theo ngày
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_posts_prod ON posts(product, capturedAt)');
    // 14/12: Radar/Kho gốc lọc theo ngày bằng COALESCE(postedApprox, capturedAt) và /api/status đọc 40 dòng log mới nhất (2,5 giây/lần) → cần index để khỏi quét cả bảng
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_posts_seen ON posts(COALESCE(postedApprox, capturedAt)); CREATE INDEX IF NOT EXISTS ix_logs_t ON logs(t)');
    this.db.exec(`CREATE TABLE IF NOT EXISTS accstats (day TEXT, acc TEXT, read INTEGER DEFAULT 0, new INTEGER DEFAULT 0, mua INTEGER DEFAULT 0, ban INTEGER DEFAULT 0,
      dup INTEGER DEFAULT 0, known INTEGER DEFAULT 0, off INTEGER DEFAULT 0, min INTEGER DEFAULT 0, PRIMARY KEY(day, acc))`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS cleanlog (t INTEGER, n INTEGER, why TEXT)`);
    // v1.9: bình luận dưới bài (khách hỏi mua / thợ chào hàng)
    this.db.exec(`CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, postId TEXT, cAuthor TEXT, cAuthorId TEXT, akey TEXT, text TEXT, cTime TEXT, kind TEXT, why TEXT,
      capturedAt INTEGER, status TEXT DEFAULT '', note TEXT DEFAULT '')`);
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_cm_post ON comments(postId); CREATE INDEX IF NOT EXISTS ix_cm_at ON comments(capturedAt)');
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_cm_kind ON comments(kind, capturedAt)');
    add('cmtAt', 'INTEGER DEFAULT 0');       // v1.9: lần cuối đọc bình luận của bài
    add('cmtN', 'INTEGER DEFAULT 0');        // v1.9: số bình luận đã lấy được
    add('cmtCnt', 'INTEGER DEFAULT -1');
    add('copyOf', "TEXT DEFAULT ''");      // v5.11.0: người KHÁC đăng y chữ bài này (chép caption) – không gộp, chỉ ghi lại bài gốc     // v1.9.1: số bình luận Facebook hiện ở bảng tin (-1 = chưa biết)
    try { this.db.exec(`ALTER TABLE comments ADD COLUMN lab TEXT DEFAULT ''`); } catch { }
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_posts_cmt ON posts(cmtAt)');
    // v2.0: chấm điểm nhóm – số đếm mỗi nhóm theo NGÀY ĐĂNG bài (không bao giờ bị dọn), lịch sử điểm, nhóm đã loại
    this.db.exec(`CREATE TABLE IF NOT EXISTS groupstats (day TEXT, gid TEXT, visits INTEGER DEFAULT 0, read INTEGER DEFAULT 0, uniq INTEGER DEFAULT 0, dup INTEGER DEFAULT 0,
      mua INTEGER DEFAULT 0, ban INTEGER DEFAULT 0, dealer INTEGER DEFAULT 0, rac INTEGER DEFAULT 0, spam INTEGER DEFAULT 0, giai INTEGER DEFAULT 0, si INTEGER DEFAULT 0, c3 INTEGER DEFAULT 0,
      PRIMARY KEY(day, gid))`);
    // v2.2: KHO HÀNG (đồng bộ từ Notion) + KHỚP HÀNG
    this.db.exec(`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, name TEXT, status TEXT, cost REAL, price REAL, url TEXT, keys TEXT, keysMine INTEGER DEFAULT 0, updatedAt INTEGER)`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS item_sold_local (itemId TEXT PRIMARY KEY, soldAt INTEGER NOT NULL, saleDate TEXT NOT NULL, price INTEGER NOT NULL DEFAULT 0)`);
    // v5.1.0: lịch sử đổi giá bán (Kho Notion → items.price) để biết bài nào đang mang giá cũ. Chỉ giá bán, không bao giờ giá thu.
    this.db.exec(`CREATE TABLE IF NOT EXISTS item_price_log (id INTEGER PRIMARY KEY AUTOINCREMENT, itemId TEXT NOT NULL, oldPrice INTEGER NOT NULL DEFAULT 0, newPrice INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS item_price_log_item ON item_price_log (itemId, at)`);
    this.db.exec('CREATE TABLE IF NOT EXISTS stock_shared (dir TEXT PRIMARY KEY, members TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS item_entry(ref TEXT PRIMARY KEY, entered TEXT NOT NULL)');
    const logColumns = new Set(this.db.prepare('PRAGMA table_info(item_price_log)').all().map(c => c.name));
    if (!logColumns.has('kind')) this.db.exec("ALTER TABLE item_price_log ADD COLUMN kind TEXT NOT NULL DEFAULT 'dang'");
    if (!logColumns.has('by')) this.db.exec("ALTER TABLE item_price_log ADD COLUMN [by] TEXT NOT NULL DEFAULT 'notion'");
    const itemColumns = new Set(this.db.prepare('PRAGMA table_info(items)').all().map(c => c.name));
    for (const [name, type] of [['priceUp','INTEGER'], ['priceWeb','INTEGER'], ['notionSaleStatus',"TEXT NOT NULL DEFAULT ''"], ['soldPrice','REAL'], ['saleDate',"TEXT NOT NULL DEFAULT ''"],
      ['customerIds',"TEXT NOT NULL DEFAULT '[]'"], ['customerPending','INTEGER NOT NULL DEFAULT 0'], ['stt','INTEGER NOT NULL DEFAULT 0'], ['webSpec',"TEXT NOT NULL DEFAULT '{}'"], ['qty','INTEGER NOT NULL DEFAULT 1']]) {
      if (!itemColumns.has(name)) this.db.exec(`ALTER TABLE items ADD COLUMN ${name} ${type}`);
    }
    const saleColumns = new Set(this.db.prepare('PRAGMA table_info(item_sold_local)').all().map(c => c.name));
    for (const name of ['facebookLink','customerName','saleNote','notionCustomerId']) {
      if (!saleColumns.has(name)) this.db.exec(`ALTER TABLE item_sold_local ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`);
    }
    if (!saleColumns.has('orderId')) this.db.exec("ALTER TABLE item_sold_local ADD COLUMN orderId INTEGER NOT NULL DEFAULT 0");
    if (!saleColumns.has('previousPrice')) this.db.exec("ALTER TABLE item_sold_local ADD COLUMN previousPrice REAL");
    if (!saleColumns.has('channel')) this.db.exec("ALTER TABLE item_sold_local ADD COLUMN channel TEXT NOT NULL DEFAULT 'facebook'");
    this.db.exec(`CREATE TABLE IF NOT EXISTS matchstate (src TEXT PRIMARY KEY, status TEXT, t INTEGER); CREATE TABLE IF NOT EXISTS radar_contact(postId TEXT PRIMARY KEY, t INTEGER)`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS groupscores (t INTEGER, gid TEXT, score REAL, enough INTEGER, parts TEXT)`);
    this.db.exec('CREATE INDEX IF NOT EXISTS ix_gscore ON groupscores(t)');
    for (const [c, d] of [['removed', "TEXT DEFAULT ''"], ['removedAt', 'INTEGER DEFAULT 0'], ['addedAt', 'INTEGER DEFAULT 0']]) { try { this.db.exec(`ALTER TABLE groups ADD COLUMN ${c} ${d}`); } catch { } }
    this.ensureGroups();
    // dọn tên tác giả sai của bản cũ: chữ ẩn của avatar, hoặc tên nhóm bị lấy nhầm làm tác giả
    this.db.exec(`UPDATE posts SET author = '' WHERE author IN ('Chỉ báo trạng thái online', 'Online status indicator', 'Đang hoạt động')`);
    this.db.exec(`UPDATE posts SET author = '' WHERE COALESCE(authorId, '') = '' AND author IN (SELECT name FROM groups)`);
    // v1.3: lần đầu mở bản mới → chạy lại luật + cây sản phẩm + khu vực cho toàn kho (em khỏi phải bấm)
    const sch = this.getSettings().schema;
    if (sch < 13) {
      const n = this.reclassifyAll();
      this.saveSettings({ schema: 13 });
      this.log('info', `Nâng cấp v1.3: đã phân tích lại ${n} bài (cây sản phẩm, khu vực, luật mới)`);
    }
    if (this.getSettings().schema < 14) this.upgrade14();
    if (this.getSettings().schema < 15) this.upgrade15();
    if (this.getSettings().schema < 16) this.upgrade16();
    if (this.getSettings().schema < 17) this.upgrade17();
    if (this.getSettings().schema < 18) this.upgrade18();
    if (this.getSettings().schema < 19) this.upgrade19();
    if (this.getSettings().schema < 20) this.upgrade20();
    if (this.getSettings().schema < 21) this.upgrade21();
    if (this.getSettings().schema < 22) this.upgrade22();
    if (this.getSettings().schema < 23) { this.upgrade22(); this.saveSettings({ schema: 23 }); }   // v2.0.2: loại thêm nhóm mới chết / dưới 1 điểm
    if (this.getSettings().schema < 24) { try { this.upsertItems(JSON.parse(fs.readFileSync(path.join(__dirname, 'kho-notion-2311.json'), 'utf8'))); } catch (e) { this.log('warn', 'Không nạp được kho mẫu: ' + e.message); } }
    if (this.getSettings().schema < 24) this.saveSettings({ schema: 24 });   // v2.2: nạp kho Notion mẫu (23/11)
    if (this.getSettings().schema < 26) {   // v2.5: đánh dấu bài Hà Nội cho 60 ngày gần đây
      const rows = this.db.prepare('SELECT id, text, groupName FROM posts WHERE capturedAt > ?').all(Date.now() - 60 * 86400e3);
      const up = this.db.prepare('UPDATE posts SET hn = 1 WHERE id = ?'); let n = 0;
      this.db.exec('BEGIN'); for (const r of rows) if (C.isHN(r.text, r.groupName)) { up.run(r.id); n++; } this.db.exec('COMMIT');
      this.log('info', `v2.5: đánh dấu ${n} bài ở Hà Nội (Radar → tick "Ẩn bài HN")`);
    }
    if (this.getSettings().schema < 25) {   // v2.3: từ khoá khớp đa dạng hơn – tính lại cho món em chưa tự sửa
      const up = this.db.prepare('UPDATE items SET keys = ? WHERE id = ?');
      for (const r of this.db.prepare('SELECT id, name FROM items WHERE COALESCE(keysMine, 0) = 0').all()) up.run(JSON.stringify(M.autoKeys(r.name)), r.id);
      try {   // v2.3: chạy lại luật mới chỉ cho bài 14 ngày gần đây do luật gán (nhanh, không đụng nhãn em sửa / AI)
        const rows = this.db.prepare(`SELECT id, text, images, intent FROM posts WHERE capturedAt > ? AND source = 'rule' AND dupOf IS NULL AND intent IN ('BAN', 'KHAC', 'HOI_DAP')`).all(Date.now() - 14 * 86400e3);
        const up = this.db.prepare(`UPDATE posts SET intent = 'MUA', confidence = ?, evidence = ?, off = '' WHERE id = ?`); let n = 0;
        this.db.exec('BEGIN'); for (const r of rows) { const c = C.classify(r.text, Number(r.images) || 0, C.extractProduct(r.text, this.cdict()));
          if (c.intent === 'MUA') { up.run(c.confidence, JSON.stringify(c.evidence || []), r.id); n++; } } this.db.exec('COMMIT');
        this.log('info', `v2.3: luật mới nhận thêm ${n} bài CẦN MUA trong 14 ngày ("mình kiếm…", "5đ có … nào k")`);
      } catch (e) { try { this.db.exec('ROLLBACK'); } catch {} this.log('warn', 'Chạy lại luật lỗi: ' + e.message); }
      this.saveSettings({ schema: 25 }); this._mi = null;
    }
    if (this.getSettings().schema < 26) this.saveSettings({ schema: 26 });
    if (this.getSettings().schema < 27) {   // v2.7: gọn trạng thái – chỉ còn "Bỏ" (xoa) và "Đã nhắn" (xong); bỏ Kho tiềm năng, "Đặt lại về 0"
      const a = this.db.prepare(`UPDATE posts SET status = 'xong' WHERE status = 'tiemnang'`).run().changes, b = this.db.prepare(`UPDATE comments SET status = 'xong' WHERE status = 'tiemnang'`).run().changes;
      this.saveSettings({ schema: 27, mktResetAt: 0 }); this.log('info', `v2.7: Kho tiềm năng → Đã nhắn (${a} bài, ${b} bình luận)`);
    }
    if (this.getSettings().schema < 28) {   // v4.3.26: gộp trùng theo từ + gộp lại 7 ngày gần đây (bài em chưa đụng tới)
      const t0 = Date.now(), th = Number(this.getSettings().dupThreshold);
      if (th > 0.8) this.saveSettings({ dupThreshold: 0.6 });
      this._di = null; let merged = 0;
      try { merged = this.redupe(7); } catch (e) { try { this.db.exec('ROLLBACK'); } catch { } this.log('warn', 'v4.3.26: gộp lại bài trùng lỗi – ' + e.message); }
      this.saveSettings({ schema: 28 });
      this.log('info', `v4.3.26: gộp lại ${merged} bài trùng trong 7 ngày (${Math.round((Date.now() - t0) / 1000)} giây)${th > 0.8 ? ` · ngưỡng "cùng người" ${Math.round(th * 100)}% → 60%` : ''}`);
    }
    if (this.getSettings().schema < 29) {
      const count=this.reclassifyComments(14);
      this.saveSettings({schema:29});
      this.log('info','v5.8.0 · đã cập nhật phân loại '+count+' bình luận trong 14 ngày');
    }
    if (this.getSettings().schema < 30) {   // v5.11.0: điểm cũ chỉ tính bài CẦN MUA nên loại oan nhóm bán gậy → đưa lại nhóm còn liên quan
      const back = this.restoreRelevantGroups();
      // bài trùng cũ do NGƯỜI KHÁC đăng y chữ → tách ra thành bài riêng, ghi copyOf
      const split = this.db.prepare(`UPDATE posts SET copyOf = dupOf, dupOf = NULL WHERE dupOf IS NOT NULL AND own = 0
        AND COALESCE(akey, '') NOT IN ('', 'name:') AND akey NOT LIKE 'anon:%' AND EXISTS (SELECT 1 FROM posts o WHERE o.id = posts.dupOf AND o.own = 0
          AND COALESCE(o.akey, '') NOT IN ('', 'name:') AND o.akey NOT LIKE 'anon:%' AND o.akey != posts.akey)`).run().changes;
      if (split) { this._di = null; this.log('info', `v5.11.0 · tách ${split} bài trước đây bị gộp nhầm (người khác chép caption)`); }
      this.saveSettings({ schema: 30, scanPreset: this.getSettings().scanPreset || '' });
      this.log('info', `v5.11.0 · đưa lại ${back} nhóm bị loại oan (vẫn có ≥ ${Math.round(REL_MIN * 100)}% bài mua bán gậy)`);
    }
    if (this.getSettings().schema < 31) { Topic.sweep(this); this.saveSettings({ schema: 31 }); }   // v5.71.0: loại nhóm lạc đề app từng tự thêm
    this.db.exec('PRAGMA busy_timeout = ' + previousTimeout);
  }
  /* v5.11.0: tỉ lệ hữu ích hôm nay = bài mới (lần đầu thấy, liên quan) / lượt đọc, cả acc và từng acc */
  scanYield(day = dayKey(Date.now())) {
    const rows = this.db.prepare('SELECT acc, read, new, dup, known FROM accstats WHERE day = ?').all(day);
    const sum = rows.reduce((a, r) => ({ read: a.read + r.read, new: a.new + r.new }), { read: 0, new: 0 });
    const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
    return { day, read: sum.read, new: sum.new, pct: pct(sum.new, sum.read), accs: rows.map(r => ({ acc: r.acc, read: r.read, new: r.new, pct: pct(r.new, r.read) })) };
  }
  /* v5.11.0: mức liên quan của nhóm = bài mua bán gậy (cả Dealer) / bài khác nhau app đọc ở nhóm.
     Không liên quan = đủ dữ liệu (≥ 40 bài khác nhau) mà dưới REL_MIN. Chết = vào ≥ 3 lần không có bài nào. */
  groupRelevance() {
    const rows = this.db.prepare(`SELECT gid, SUM(visits) visits, SUM(uniq) uniq, SUM(mua) + SUM(ban) + SUM(dealer) cue FROM groupstats GROUP BY gid`).all();
    return new Map(rows.map(r => [r.gid, { visits: r.visits || 0, uniq: r.uniq || 0, cue: r.cue || 0, rel: r.uniq ? (r.cue || 0) / r.uniq : null,
      dead: !r.uniq && (r.visits || 0) >= 3, irrelevant: (r.uniq || 0) >= 40 && (r.cue || 0) / r.uniq < REL_MIN }]));
  }
  restoreRelevantGroups() {
    const rel = this.groupRelevance(); let n = 0;
    const up = this.db.prepare(`UPDATE groups SET active = 1, removed = '', removedAt = 0 WHERE id = ?`);
    this.db.exec('BEGIN');
    for (const g of this.db.prepare(`SELECT id, removed FROM groups WHERE COALESCE(removed, '') != ''`).all()) {
      const r = rel.get(g.id);
      if (!/^Tự loại|Mít loại|Điểm dưới 1/.test(g.removed)) continue;   // nhóm em tự loại thì giữ nguyên
      if (!r || r.dead || r.irrelevant || !r.uniq) continue;
      up.run(g.id); n++;
    }
    this.db.exec('COMMIT'); this._gn = null; this._hot = null;
    return n;
  }
  /* nhóm Acc lướt Trang chủ thấy có bài mua bán gậy mà chưa có trong danh sách → tự thêm để quét (không tham gia nhóm hộ em) */
  autoAddGroups(days = 7, minPosts = 3) {
    const rows = Topic.candidates(this, days, minPosts);
    if (!rows.length) return 0;
    const n = this.importGroups(rows.map(r => ({ id: r.id, name: r.name || ('Nhóm ' + r.id) })));
    this.log('info', `Tự thêm ${n} nhóm mới từ Trang chủ (mỗi nhóm ≥ ${minPosts} bài mua bán nhắc tới gậy trong ${days} ngày)`);
    return n;
  }
  reclassifyComments(days=14,now=Date.now()) {
    const batch=this.db.prepare(`SELECT c.id,c.text,c.akey,c.kind,p.intent FROM comments c
       JOIN posts p ON p.id=c.postId WHERE c.capturedAt>=?`).all(now-days*86400e3);
    if (!batch.length) return 0;
    const dealers=require('./comment-view').dealerKeys(this);
    const update=this.db.prepare('UPDATE comments SET kind=?,why=? WHERE id=?');
    let count=0;
    this.db.exec('BEGIN');
    try {
      for(const r of batch) {
        const cl=C.classifyComment(r.text,{tho:dealers.has(r.akey),postIntent:r.intent});
        if (cl.kind!==r.kind) count+=update.run(cl.kind,cl.why,r.id).changes;
      }
      this.db.exec('COMMIT');
    } catch(e) { this.db.exec('ROLLBACK');throw e; }
    return count;
  }
  /* v1.8.1 (15/11): sửa 2 lỗi Long báo – bài trùng lặp lại, Dealer đánh dấu rồi vẫn hiện
     1. Ghi mã người đăng (akey) cho mọi bài, biệt danh ẩn danh theo biệt danh; chuyển Dealer / Black / White list sang mã mới.
     2. Ngưỡng gộp trùng 1 (= phải giống 100%) làm gần như không gộp được → đưa về 0.6.
     3. Gộp trùng lại 7 ngày gần nhất theo cách mới (chỉ bài chưa duyệt). */
  /* v1.9 (18/11): bài loạn – bài từ TRANG CÁ NHÂN lọt vào Radar vì đoán được "loại sản phẩm" (Bao ← "bao gồm", Phá ← "bứt phá"…).
     Chấm điểm lại 14 ngày gần đây (cách mới), bài rác → OFF "ngoai" (xem lại ở Kho gốc → "bài không liên quan"); tính lại khu vực (thêm Biên Hòa…). Không đụng bài em đã tự sửa / đã duyệt. */
  /* v1.9.1: sửa bình luận đã lấy: tên dính chữ "dưới tên", nội dung lấy nhầm nút "Theo dõi" / tên người ẩn danh → xoá dòng hỏng, đọc lại bài đó; phân loại lại theo bài gốc */
  /* v1.9.2: phân loại lại bình luận theo nội dung trước (Dealer hỏi giá vẫn là người mua; Dealer chỉ còn là nhãn) – giữ những người em tự đánh dấu thợ */
  /* v2.0: nhập 301 nhóm Long gửi (21/11), dựng bảng số đếm nhóm từ dữ liệu đang có, chấm điểm lần đầu */
  /* v2.0.1 (21/11, Long giao toàn quyền): loại nhóm đủ dữ liệu mà dưới 1 điểm (gần như 0 bài CẦN MUA – chủ yếu nhóm giải đấu / tìm bạn chơi) + nhóm chết */
  upgrade22() {
    const sc = this.groupScores().filter(g => g.enough && !g.removed && g.score < 1);
    if (sc.length) this.removeGroups(sc.map(g => g.id), 'Điểm dưới 1 / nhóm chết (Mít loại 21/11)');
    this.saveSettings({ schema: 22 });
    this.log('info', `Nâng cấp v2.0.1: loại ${sc.length} nhóm dưới 1 điểm (${sc.filter(g => g.dead).length} nhóm chết), còn ${this.listGroups().filter(g => g.active && !g.removed).length} nhóm đang quét`);
  }
  upgrade21() {
    let n = 0;
    try { n = this.importGroups(JSON.parse(fs.readFileSync(path.join(__dirname, 'groups-long-2111.json'), 'utf8'))); } catch (e) { this.log('warn', 'Không nhập được danh sách nhóm: ' + e.message); }
    const ds = this.dealerSet(); const acc = new Map();
    for (const r of this.db.prepare(`SELECT groupId, postedApprox, capturedAt, dupOf, intent, off, text, ${AKEY} akey FROM posts WHERE groupId != '' AND COALESCE(origin, 'nhom') = 'nhom'`).iterate()) {
      const k = dayKey(r.postedApprox || r.capturedAt) + '|' + r.groupId; const o = this.gstatRow(r, ds);
      const a = acc.get(k) || {}; for (const [c, v] of Object.entries(o)) a[c] = (a[c] || 0) + v; acc.set(k, a);
    }
    // số lần vào nhóm (ước tính cho dữ liệu cũ): số ngày app có lấy bài ở nhóm
    for (const r of this.db.prepare(`SELECT groupId, COUNT(DISTINCT date(capturedAt / 1000, 'unixepoch', '+7 hours')) d FROM posts WHERE groupId != '' AND COALESCE(origin, 'nhom') = 'nhom' GROUP BY groupId`).all()) {
      const k = dayKey(Date.now()) + '|' + r.groupId; const a = acc.get(k) || {}; a.visits = (a.visits || 0) + r.d; acc.set(k, a);
    }
    this.db.exec('BEGIN');
    for (const [k, inc] of acc) { const [day, gid] = k.split('|'); const cols = Object.keys(inc);
      this.db.prepare(`INSERT INTO groupstats(day, gid, ${cols.join(', ')}) VALUES(?, ?, ${cols.map(() => '?').join(', ')}) ON CONFLICT(day, gid) DO UPDATE SET ${cols.map(c => `${c} = ${c} + excluded.${c}`).join(', ')}`).run(day, gid, ...cols.map(c => inc[c])); }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 21, groupOrder: 'random' });
    this.log('info', `Nâng cấp v2.0: nhập ${n} nhóm từ danh sách mới, dựng số đếm cho ${new Set([...acc.keys()].map(k => k.split('|')[1])).size} nhóm từ dữ liệu cũ`);
    this.scoreSnapshot('lần đầu, từ dữ liệu cũ');
  }
  upgrade20() {
    const rows = this.db.prepare(`SELECT c.id, c.akey, c.text, c.why, p.intent FROM comments c LEFT JOIN posts p ON p.id = c.postId`).all();
    const dealers = this.dealerSet(), listed = this.authorList('dealer'), black = this.authorList('black');
    const up = this.db.prepare('UPDATE comments SET kind = ?, why = ? WHERE id = ?');
    const cnt = {};
    this.db.exec('BEGIN');
    for (const r of rows) {
      if (r.why === 'em đánh dấu thợ') continue;
      const cl = C.classifyComment(r.text, { tho: dealers.has(r.akey) || listed.has(r.akey) || black.has(r.akey), postIntent: r.intent });
      up.run(cl.kind, cl.why, r.id); cnt[cl.kind] = (cnt[cl.kind] || 0) + 1;
    }
    this.db.exec('COMMIT');
    // kho gọn hơn: bỏ link ảnh thu nhỏ (không dùng, 29 MB), bài rác chỉ giữ 600 chữ đầu
    const sl = this.db.prepare(`UPDATE posts SET thumb = '' WHERE thumb != ''`).run().changes;
    this.db.prepare(`UPDATE posts SET text = substr(text, 1, 600) WHERE intent IN ('OFF','SKIP') AND source != 'em_sua' AND length(text) > 600`).run();
    this.saveSettings({ schema: 20 });
    if (sl) { try { this.db.exec('VACUUM'); this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { } }
    if (rows.length) this.log('info', 'Nâng cấp v1.9.2: phân loại lại ' + rows.length + ' bình luận → ' + Object.entries(cnt).map(([k, n]) => k + ' ' + n).join(', '));
  }
  upgrade19() {
    const rows = this.db.prepare(`SELECT c.id, c.postId, c.cAuthor, c.cAuthorId, c.text, c.status, p.intent FROM comments c LEFT JOIN posts p ON p.id = c.postId`).all();
    const dealers = this.dealerSet(), listed = this.authorList('dealer'), black = this.authorList('black');
    const del = this.db.prepare('DELETE FROM comments WHERE id = ?'), up = this.db.prepare('UPDATE comments SET cAuthor = ?, akey = ?, kind = ?, why = ? WHERE id = ?');
    const reread = new Set(); let d = 0, u = 0;
    this.db.exec('BEGIN');
    for (const r of rows) {
      const name = String(r.cAuthor || '').replace(/^.*dưới tên\s+/i, '').trim();
      const bad = /^(theo dõi|follow)$/i.test(r.text.trim()) || r.text.trim() === name || r.text.trim().startsWith(name + ' ') && /ẩn danh/i.test(name);
      if (bad && !r.status) { del.run(r.id); reread.add(r.postId); d++; continue; }
      const ak = akeyOf({ author: name, authorId: r.cAuthorId, id: r.postId + ':' + name });
      const cl = C.classifyComment(r.text, { tho: dealers.has(ak) || listed.has(ak) || black.has(ak), postIntent: r.intent });
      up.run(name, ak, cl.kind, cl.why, r.id); u++;
    }
    for (const id of reread) this.db.prepare('UPDATE posts SET cmtAt = 0 WHERE id = ?').run(id);
    // bài của nhóm KHÔNG có trong danh sách (bảng tin nhóm: ăn uống, ký túc xá…) mà không nói về gậy → ẩn như bài trang cá nhân
    const gids = new Set(this.listGroups().map(g => g.id)); let g = 0;
    const off = this.db.prepare(`UPDATE posts SET intent = 'OFF', off = 'ngoai', confidence = 0.8, evidence = ? WHERE id = ?`);
    for (const r of this.db.prepare(`SELECT id, groupId, text, brand, model, ptype FROM posts WHERE capturedAt > ? AND intent NOT IN ('OFF','SKIP') AND source != 'em_sua' AND COALESCE(status, '') = ''`).all(Date.now() - 14 * 86400e3))
      if (!(r.groupId && (gids.has(r.groupId) || this.groupName(r.groupId))) && !C.cueRelevant(r.text, { brand: r.brand, model: r.model, type: r.ptype })) { off.run(JSON.stringify(['không nói về gậy bi-a (chấm điểm v1.9.1)']), r.id); g++; }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 19 });
    this.log('info', `Nâng cấp v1.9.1: sửa ${u} bình luận, xoá ${d} bình luận đọc sai (sẽ đọc lại ${reread.size} bài); ẩn thêm ${g} bài rác (trang cá nhân + nhóm ngoài danh sách)`);
  }
  upgrade18() {
    const t0 = Date.now(), since = t0 - 14 * 86400e3;
    const gids = new Set(this.listGroups().map(g => g.id));
    const rows = this.db.prepare(`SELECT id, text, brand, model, ptype, groupId, groupName, region, intent, source, status FROM posts WHERE capturedAt > ? AND origin = 'canhan' AND intent NOT IN ('OFF','SKIP')`).all(since);
    const off = this.db.prepare(`UPDATE posts SET intent = 'OFF', off = 'ngoai', confidence = 0.8, evidence = ? WHERE id = ?`);
    const reg = this.db.prepare('UPDATE posts SET region = ? WHERE id = ?');
    let n = 0, r2 = 0;
    this.db.exec('BEGIN');
    for (const r of rows) {
      if (r.source !== 'em_sua' && !(r.status || '') && !(r.groupId && gids.has(r.groupId)) && !C.cueRelevant(r.text, { brand: r.brand, model: r.model, type: r.ptype })) { off.run(JSON.stringify(['trang cá nhân: không nói về gậy bi-a (chấm điểm v1.9)']), r.id); n++; }
    }
    for (const r of this.db.prepare('SELECT id, text, groupName, region FROM posts WHERE capturedAt > ?').all(since)) {
      const g = C.extractRegion(r.text, r.groupName); if (g !== (r.region || '')) { reg.run(g, r.id); r2++; }
    }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 18 });
    this.log('info', `Nâng cấp v1.9 (${Math.round((Date.now() - t0) / 1000)} giây): ẩn ${n} bài rác ở Trang cá nhân (14 ngày), tính lại khu vực ${r2} bài`);
  }
  upgrade17() {
    const t0 = Date.now();
    const rows = this.db.prepare('SELECT id, author, authorId FROM posts').all();
    const up = this.db.prepare('UPDATE posts SET akey = ? WHERE id = ?');
    this.db.exec('BEGIN'); for (const r of rows) up.run(akeyOf(r), r.id); this.db.exec('COMMIT');
    // danh sách người đăng: biệt danh → alias:, "Người tham gia ẩn danh" → bỏ (không nhận diện được)
    let moved = 0, dropped = 0;
    this.db.exec('BEGIN');
    for (const a of this.db.prepare('SELECT * FROM authors').all()) {
      const n = String(a.name || '').trim();
      if (GENERIC_ANON.includes(n) || GENERIC_RE.test(n)) { this.db.prepare('DELETE FROM authors WHERE akey = ?').run(a.akey); dropped++; continue; }
      if (ALIAS_RE.test(n) && a.akey !== 'alias:' + n) {
        this.db.prepare('DELETE FROM authors WHERE akey = ?').run(a.akey);
        this.db.prepare('INSERT INTO authors(akey, name, list, reason, addedAt) VALUES(?,?,?,?,?) ON CONFLICT(akey) DO NOTHING').run('alias:' + n, n, a.list, a.reason, a.addedAt);
        moved++;
      }
    }
    this.db.exec('COMMIT');
    if (Number(this.getSettings().dupThreshold) >= 0.9) this.saveSettings({ dupThreshold: 0.6 });
    this._ds = null; this._di = null;
    const merged = this.redupe(7);
    this.saveSettings({ schema: 17 });
    this.log('info', `Nâng cấp v1.8.1 (${Math.round((Date.now() - t0) / 1000)} giây): biệt danh ẩn danh nhận diện theo biệt danh (chuyển ${moved} người trong danh sách, bỏ ${dropped} mục "ẩn danh"); gộp lại ${merged} bài trùng trong 7 ngày`);
  }
  /* ===== v1.8.1: GỘP TRÙNG KIỂU MỚI =====
     Vì sao trước đây bài trùng vẫn lặp lại (đo trên kho 15/11):
     - Ngưỡng 1 → cùng người đăng phải giống 100% mới gộp.
     - Chỉ so với bài CÙNG TÊN SẢN PHẨM: AI sửa tên sản phẩm bài cũ ("Ngọn Vintage") nên bài đăng lại y hệt ("Gậy Vintage") không được so.
     - Chỉ so trong 3 ngày; bài bị cắt "Xem thêm" ngắn hơn → giống < 85%; biệt danh ẩn danh đổi mã mỗi bài.
     Cách mới: chỉ mục cụm chữ của bài 7 ngày gần nhất, KHÔNG cần cùng sản phẩm:
     - giống ≥ 80% (Jaccard) → trùng, ai đăng cũng vậy
     - bài ngắn nằm gần trọn trong bài dài (≥ 90% cụm chữ, bài ngắn ≥ 8 cụm) → trùng (bài bị cắt / thêm vài chữ đầu)
     - cùng người đăng trong 14 ngày, giống ≥ ngưỡng (mặc định 0.6), sản phẩm không khác nhau → trùng */
  dupIndex() {
    if (this._di && Date.now() - this._di.t < 6 * 3600e3) return this._di;
    const di = { t: Date.now(), inv: new Map(), born: new Map(), meta: new Map(), byA: new Map() };
    const rows = this.db.prepare(`SELECT id, text, capturedAt, akey, product, brand, model, ptype, own FROM posts WHERE dupOf IS NULL AND capturedAt > ? AND intent NOT IN ('OFF','SKIP') ORDER BY capturedAt`).all(Date.now() - 7 * 86400e3);
    this._di = di;
    for (const r of rows) this.dupAdd(r.id, r.text, r.capturedAt, r.akey, r.product, r);
    return di;
  }
  dupAdd(id, text, at, akey = '', product = '', x = {}) {
    const di = this._di; if (!di) return;
    const S = this.sh(id, text);
    for (const g of S) { let s = di.inv.get(g); if (!s) di.inv.set(g, s = new Set()); s.add(id); }
    di.born.set(id, at || Date.now());
    di.meta.set(id, { n: S.size, akey, product: product || '', text, brand: x.brand || '', model: x.model || '', ptype: x.ptype || x.type || '', own: x.own ? 1 : 0 });
    // độ phổ biến của từ = số NGƯỜI đăng khác nhau có dùng (shop đăng lại 30 lần không làm tên món thành từ phổ biến)
    if (!di.df) { di.df = new Map(); di.N = 0; di.aw = new Set(); di.as = new Set(); }
    const ak = akey || ('id:' + id); if (!di.as.has(ak)) { di.as.add(ak); di.N++; }
    for (const w of this.dupWords(id, text)) { const k = ak + '|' + w; if (!di.aw.has(k)) { di.aw.add(k); di.df.set(w, (di.df.get(w) || 0) + 1); } }
    if (realAkey(akey)) { if (!di.byA) di.byA = new Map(); let l = di.byA.get(akey); if (!l) di.byA.set(akey, l = []); l.push(id); }
  }
  /* v4.3.26 (12/12): gộp mạnh hơn – Long báo sáng 12/12 còn nhiều bài trùng.
     Đo kho 4 ngày (7.625 bài chưa gộp): ~500 cặp cùng người đăng lại sửa vài chữ / đảo câu ("kiếm"↔"tìm", thêm "kv hcm", đổi giá 3mx↔.3mx)
     không bị gộp vì (1) ngưỡng "cùng người" đang để 90%, (2) so cụm 3 chữ – sửa 1 chữ là vỡ 3 cụm.
     Thêm so theo TỪ (không cần đúng thứ tự):
     - cùng người đăng (không phải ẩn danh), 14 ngày, không khác hãng/model/loại: giống cụm ≥ 50%, hoặc giống từ ≥ 70% (≥ 4 từ), hoặc bài ngắn nằm gần trọn trong bài dài (≥ 90% từ, ≥ 5 từ)
     - khác người / ẩn danh đổi mã, 3 ngày, không khác hãng/model/loại: giống từ ≥ 75% + giống cụm ≥ 50% (≥ 8 từ; ẩn danh ≥ 6 từ và giống từ ≥ 80%) */
  dupWords(id, text) {
    if (!this._dw) this._dw = new Map();
    let v = this._dw.get(id);
    if (!v) { v = dupWordSet(text); this._dw.set(id, v); if (this._dw.size > 40000) this._dw.delete(this._dw.keys().next().value); }
    return v;
  }
  findDup(p, akey, prodName, settings, opt = {}) {
    // Bài chỉ có ảnh hoặc emoji cũng phải bỏ dấu chép caption của bài trước.
    this._copyOf = '';
    const mine = opt.sh || C.shingles(p.text);
    if (!mine.size) return null;
    const di = opt.di || this.dupIndex();
    const pr = opt.prod || { brand: p.brand, model: p.model, type: p.ptype };
    const me = { brand: pr.brand || '', model: pr.model || '', ptype: pr.type || pr.ptype || '' };
    const W = dupWordSet(p.text);
    const anonMe = !realAkey(akey);
    const sameMin = Math.min(Math.max(Number(settings.dupThreshold) || 0.6, 0.1), 0.8);   // v2.0.2: em chỉnh; v4.3.26: tối đa 80%
    const born = opt.now || Date.now();
    const hits = new Map();
    for (const g of mine) { const s = di.inv.get(g); if (!s || s.size > 400) continue; for (const id of s) if (id !== p.id) hits.set(id, (hits.get(id) || 0) + 1); }
    if (realAkey(akey) && di.byA) for (const id of di.byA.get(akey) || []) if (id !== p.id && !hits.has(id)) hits.set(id, 0);
    let best = null, bestS = 0, copy = null, copyS = 0;
    const need = Math.min(3, mine.size);
    for (const [id, h] of hits) {
      const c = di.meta.get(id); if (!c) continue;
      if (opt.before && (di.born.get(id) || 0) > opt.before) continue;
      const sameA = realAkey(akey) && c.akey === akey;
      if (!sameA && h < need) continue;
      const maxInter = Math.min(mine.size, c.n);
      if (!sameA && h < 0.45 * maxInter) continue;
      const B = this.sh(id, c.text);
      let inter = 0; for (const x of mine) if (B.has(x)) inter++;
      const jac = inter / (mine.size + B.size - inter), cont = inter / Math.max(1, Math.min(mine.size, B.size));
      const Wc = this.dupWords(id, c.text), df = di.df || new Map(), N = di.N || 0;
      // 2 bài đều có tên món / mã riêng mà bài kia không có (vd "Phin magic … xả siêu rẻ" vs "Bóng cô gái … xả siêu rẻ", "rd06" vs "rd08") → 2 món khác nhau, chung câu mẫu
      const twoItems = jac < 0.95 && dupTwoItems(W, Wc, df, N);
      if (twoItems) continue;
      let ok = jac >= 0.8 || (Math.min(mine.size, B.size) >= 8 && cont >= 0.9);
      if (!ok && sameA && (opt.own || c.own)) ok = (!prodName || !c.product || C.strip(prodName) === C.strip(c.product)) && jac >= sameMin;   // bài của em: giữ luật cũ
      if (!ok && !opt.own && !c.own && !dupConflict(me, c)) {
        const w = dupWordSim(W, Wc);
        {
        if (sameA) {
          const same = !prodName || !c.product || C.strip(prodName) === C.strip(c.product);
          // shop đăng nhiều món theo 1 mẫu ("Tình trạng / Giá / Hotline") → chỉ gộp khi gần y hệt
          const shop = ((di.byA && di.byA.get(akey)) || []).length >= 15;
          ok = (same && jac >= sameMin) || (shop ? jac >= 0.6 || (w.j >= 0.85 && w.min >= 6)
            : jac >= 0.5 || (w.j >= 0.7 && w.min >= 4) || (w.c >= 0.9 && w.min >= 5 && (jac >= 0.25 || w.j >= 0.6)));
        } else if (Math.abs(born - (di.born.get(id) || 0)) < 3 * 86400e3) {
          const anon = anonMe || !realAkey(c.akey);
          ok = jac >= 0.5 && ((w.j >= 0.75 && w.min >= 8) || (anon && w.j >= 0.8 && w.min >= 6));
        }
        }
      }
      const sc = jac + cont + dupWordSim(W, Wc).j + 0.001;   // v4.3.26: cộng điểm giống từ – bài đảo câu có cụm = 0 vẫn chọn được
      // v5.11.0 (Long chốt 17/12): hai NGƯỜI THẬT khác nhau đăng cùng chữ = chép caption, là 2 cây khác nhau → không gộp, chỉ ghi copyOf.
      // Bài ẩn danh vẫn gộp được (có thể chính người đó đăng ẩn danh); bài của em giữ luật cũ.
      const otherPerson = realAkey(akey) && realAkey(c.akey) && c.akey !== akey && !opt.own && !c.own;
      if (ok && otherPerson) { if (sc > copyS) { copyS = sc; copy = id; } continue; }
      if (ok && sc > bestS) { bestS = sc; best = id; }
    }
    if (!best && copy) this._copyOf = copy;
    if (best) return best;
    if (opt.own) return null;
    // cùng người đăng, bài cũ hơn 7 ngày (tới 14 ngày) – ngoài chỉ mục
    if (realAkey(akey)) {
      const cands = this.db.prepare(`SELECT id, text, product, brand, model, ptype FROM posts WHERE akey = ? AND capturedAt > ? AND capturedAt < ? AND dupOf IS NULL AND id != ? AND intent NOT IN ('OFF','SKIP') ORDER BY capturedAt DESC LIMIT 100`)
        .all(akey, born - 14 * 86400e3, opt.before || born - 7 * 86400e3, p.id || '');
      for (const c of cands) {
        if (dupConflict(me, c)) continue;
        const Wc = this.dupWords(c.id, c.text);
        if (dupTwoItems(W, Wc, di.df || new Map(), di.N || 0)) continue;
        const same = !prodName || !c.product || C.strip(prodName) === C.strip(c.product);
        const jac = C.similarity(mine, this.sh(c.id, c.text)), w = dupWordSim(W, this.dupWords(c.id, c.text));
        if ((same && jac >= sameMin) || jac >= 0.5 || (w.j >= 0.7 && w.min >= 4) || (w.c >= 0.9 && w.min >= 5)) return c.id;
      }
    }
    return null;
  }
  /* gộp lại bài trùng trong N ngày gần nhất (chỉ đổi bài chưa duyệt, không đụng bài em đã lưu / xoá / sửa nhãn) */
  redupe(days = 7) {
    const s = this.getSettings();
    const rows = this.db.prepare(`SELECT id, text, akey, product, brand, model, ptype, own, capturedAt, status, source, groupsSeen, intent FROM posts WHERE dupOf IS NULL AND capturedAt > ? AND intent NOT IN ('OFF','SKIP') ORDER BY capturedAt`).all(Date.now() - days * 86400e3);
    const di = { t: Date.now(), inv: new Map(), born: new Map(), meta: new Map(), byA: new Map() };
    const prev = this._di; this._di = di;
    const setDup = this.db.prepare('UPDATE posts SET dupOf = ? WHERE id = ?');
    const getO = this.db.prepare('SELECT groupsSeen FROM posts WHERE id = ?');
    const upO = this.db.prepare('UPDATE posts SET seen = seen + 1, groupsSeen = ? WHERE id = ?');
    let n = 0;
    this.db.exec('BEGIN');
    for (const r of rows) {
      const canMerge = !r.status && r.source !== 'em_sua';
      const d = canMerge ? this.findDup(r, r.akey, r.product, s, { di, before: r.capturedAt, now: r.capturedAt, own: !!r.own }) : null;
      if (d) {
        setDup.run(d, r.id);
        const gs = new Set([...JSON.parse((getO.get(d) || {}).groupsSeen || '[]'), ...JSON.parse(r.groupsSeen || '[]')]);
        upO.run(JSON.stringify([...gs]), d); n++;
      } else this.dupAdd(r.id, r.text, r.capturedAt, r.akey, r.product, r);
    }
    this.db.exec('COMMIT');
    this._di = di; di.t = Date.now();
    if (prev && prev !== di) { /* bỏ chỉ mục cũ */ }
    return n;
  }
  /* v1.7.2 (13/11): đọc lại hãng/model ("ngọn jf24 tẩy how" → Jflowers, không phải How); lọc lại bài trang cá nhân theo luật mới */
  upgrade16() {
    const rows = this.db.prepare('SELECT id, text, product, brand, model, ptype FROM posts').all();
    const up = this.db.prepare('UPDATE posts SET product = ?, ptype = ?, brand = ?, model = ? WHERE id = ?');
    let n = 0;
    this._cdict = null;
    this.db.exec('BEGIN');
    for (const r of rows) { const p = C.extractProduct(r.text, this.cdict()); if (p.brand !== (r.brand || '') || p.model !== (r.model || '') || p.type !== (r.ptype || '')) { up.run(p.name, p.type, p.brand, p.model, r.id); n++; } }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 15 }); this.upgrade15(); // chạy lại bộ lọc trang cá nhân với luật mới
    this.saveSettings({ schema: 16 });
    this.log('info', `Nâng cấp v1.7.2: sửa hãng/model ${n} bài; Dealer đã vào là ở luôn; ghép 2 mã của cùng một người`);
  }
  /* v1.7.1 (13/11): ẩn bài trang cá nhân không liên quan gậy bi-a đã lỡ lưu (GPU, phòng trọ, giày, quảng cáo…) */
  upgrade15() {
    const rows = this.db.prepare(`SELECT id, text, groupId, brand, model, ptype FROM posts WHERE origin = 'canhan' AND intent NOT IN ('OFF','SKIP') AND source != 'em_sua'`).all();
    const ids = new Set(this.db.prepare('SELECT id FROM groups').all().map(r => r.id));
    const up = this.db.prepare(`UPDATE posts SET intent = 'OFF', off = 'ngoai', confidence = 0.8, evidence = ? WHERE id = ?`);
    let n = 0;
    this.db.exec('BEGIN');
    for (const r of rows) if (!(r.groupId && ids.has(r.groupId)) && !C.cueRelevant(r.text, { brand: r.brand, model: r.model, type: r.ptype })) { up.run(JSON.stringify(['trang cá nhân: không nói về gậy bi-a']), r.id); n++; }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 15 });
    this.log('info', `Nâng cấp v1.7.1: ẩn ${n} bài trang cá nhân không liên quan gậy bi-a`);
  }
  /* v1.5 (09/11): thêm model Long cung cấp, Dealer 15 bài/tuần, chạy lại luật cho bài luật, kiểm lại nhãn AI cũ bằng chốt chặn */
  upgrade14() {
    const tx = this.getDict();
    const brand = (name, aliases, def) => { let b = tx.brands.find(x => x.name === name); if (!b) { b = { name, aliases, models: [] }; if (def) b.defaultType = def; tx.brands.push(b); } return b; };
    const model = (b, m) => { if (!b.models.some(x => x.name === m.name)) b.models.push(m); };
    model(brand('Little Monster', ['little monster', 'littlemonster']), { name: 'CP01', type: 'Phá nhảy', aliases: ['cp01', 'cp-01', 'cp 01', 'cb01'] });
    model(brand('DVLM', ['dvlm']), { name: 'Phantom 1', type: '', aliases: ['phantom 1', 'phantom1', 'pt1', 'pt 1', 'pt-1'] });
    const peri = tx.brands.find(x => x.name === 'Peri'); const vk = peri && peri.models.find(m => m.name === 'VK');
    if (vk) for (const a of ['vk01', 'vk 01', 'vk-02', 'vk 02', 'vk-03', 'vk 03']) if (!vk.aliases.includes(a)) vk.aliases.push(a);
    this.saveDict(tx);
    this.saveSettings({ dealerMin: 15 });
    const n = this.reclassifyAll({ keepAI: true });
    let fixed = 0;
    const ai = this.db.prepare(`SELECT id, text, images, intent, brand, ptype, model FROM posts WHERE source = 'ai' AND intent IN ('MUA','BAN')`).all();
    const up = this.db.prepare(`UPDATE posts SET intent = ?, off = ?, confidence = 0.8, aiBy = COALESCE(aiBy, '') || ?, evidence = ? WHERE id = ?`);
    this.db.exec('BEGIN');
    for (const p of ai) {
      const g = C.aiGuard(p.text, { intent: p.intent }, { brand: p.brand, type: p.ptype, model: p.model }, p.images);
      if (g.intent !== p.intent) { up.run(g.intent, g.off || '', ` → chốt chặn: ${g.why} (AI nói ${p.intent})`, JSON.stringify([g.why]), p.id); fixed++; }
    }
    this.db.exec('COMMIT');
    this.saveSettings({ schema: 14 });
    this.log('info', `Nâng cấp v1.5: thêm CP01 (Little Monster), Phantom 1 (DVLM); Dealer = 15 bài/tuần; chạy lại luật ${n} bài; chốt chặn sửa ${fixed} nhãn AI cũ`);
  }
  groupNames() { return this._gn || (this._gn = this.db.prepare('SELECT name FROM groups').all().map(r => r.name)); }

  // ---- settings ----
  getSettings() {
    const s = { ...DEFAULT_SETTINGS };
    for (const r of this.db.prepare('SELECT k, v FROM settings').all()) { if (r.k.startsWith('catalog')) continue; try { s[r.k] = JSON.parse(r.v); } catch { } }
    // Bản cũ có thể lưu ô trống thành 0 rồi ghi mọi người đăng vào Dealer vĩnh viễn.
    s.dealerMin = dealerLimit(s.dealerMin, 2) ?? DEFAULT_SETTINGS.dealerMin;
    s.dealerDays = dealerLimit(s.dealerDays, 1) ?? DEFAULT_SETTINGS.dealerDays;
    return s;
  }
  saveSettings(obj) {
    if ('dealerMin' in obj && dealerLimit(obj.dealerMin, 2) === null)
      throw Object.assign(Error('Ngưỡng Dealer phải là số nguyên từ 2 bài.'), {http:400});
    if ('dealerDays' in obj && dealerLimit(obj.dealerDays, 1) === null)
      throw Object.assign(Error('Thời gian tính Dealer phải là số nguyên từ 1 ngày.'), {http:400});
    const st = this.db.prepare('INSERT INTO settings(k, v) VALUES(?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
    for (const [k, v] of Object.entries(obj)) if (k in DEFAULT_SETTINGS) st.run(k, JSON.stringify(v));
    if (Object.keys(obj).some(k => /dealer|white|black|own/i.test(k))) this._ds = null;   // v2.0: chỉ tính lại Dealer khi đổi cài đặt liên quan
    return this.getSettings();
  }
  /* Cây sản phẩm: data/taxonomy.json (bản cũ data/brands.json giữ lại làm bản lưu, không dùng nữa) */
  getDict() {
    const f = path.join(DATA_DIR, 'taxonomy.json');
    if (!fs.existsSync(f)) fs.copyFileSync(path.join(__dirname, 'taxonomy.default.json'), f);
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  saveDict(obj, { reclassify = false } = {}) {
    validateTaxonomy(obj);
    const compiled = C.compileTaxonomy(obj);
    const file = path.join(DATA_DIR, 'taxonomy.json');
    const temp = file + '.' + randomUUID() + '.tmp';
    const backup = path.join(DATA_DIR, 'taxonomy-cu', 'taxonomy-' + Date.now() + '-' + randomUUID() + '.json');
    const existed = fs.existsSync(file);
    let replaced = false;
    const replace = () => {
      if (existed) {
        fs.mkdirSync(path.dirname(backup), { recursive:true });
        fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
      }
      fs.renameSync(temp, file);
      replaced = true;
    };
    try {
      fs.writeFileSync(temp, JSON.stringify(obj, null, 1), {flag:'wx'});
      let updated;
      // Chỉ thay tệp khi các dòng đã cập nhật xong và SQLite vẫn có thể hoàn tác.
      if (reclassify) updated = this.reclassifyAll({compiled, beforeCommit:replace});
      else replace();
      this._cdict = compiled;
      this._mb = null;
      return updated;
    } catch (error) {
      // COMMIT vẫn có thể thất bại sau khi đổi tên tệp.
      if (replaced) {
        if (existed) fs.renameSync(backup, file);
        else fs.unlinkSync(file);
      }
      throw error;
    } finally {
      if (!replaced) fs.rmSync(temp, {force:true});
    }
  }
  cdict() { return this._cdict || (this._cdict = C.compileTaxonomy(this.getDict())); }

  // ---- groups ----
  ensureGroups() {
    const n = this.db.prepare('SELECT COUNT(*) n FROM groups').get().n;
    const f = path.join(DATA_DIR, 'groups.json');
    if (!n && fs.existsSync(f)) this.importGroups(JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  importGroups(list) {
    this._gn = null;
    const st = this.db.prepare('INSERT INTO groups(id, name, url, addedAt) VALUES(?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, url = excluded.url');   // nhóm đã loại: giữ nguyên trạng thái loại
    let n = 0;
    for (const g of list) if (g.id) { st.run(String(g.id), g.name || g.id, g.url || ('https://www.facebook.com/groups/' + g.id), Date.now()); n++; }
    return n;
  }
  /* v1.8: thống kê từng tài khoản quét theo ngày (để chấm điểm acc nào hiệu quả) */
  accStat(acc, kind, intent = '') {
    if (!acc) return;
    const day = dayKey(Date.now());
    const col = { new: 'new', skipmodel: 'new', dup: 'dup', known: 'known', off: 'off', skip: 'off', black: 'off', min: 'min' }[kind]; if (!col) return;
    const nw = kind === 'new' || kind === 'skipmodel'; const extra = nw && intent === 'MUA' ? ', mua = mua + 1' : nw && intent === 'BAN' ? ', ban = ban + 1' : '';
    this.db.prepare(`INSERT INTO accstats(day, acc) VALUES(?, ?) ON CONFLICT(day, acc) DO NOTHING`).run(day, acc);
    this.db.prepare(`UPDATE accstats SET ${kind === 'min' ? '' : 'read = read + 1, '}${col} = ${col} + 1${extra} WHERE day = ? AND acc = ?`).run(day, acc);
  }
  /* Chấm điểm: giá trị = bài mới liên quan + 2 × bài MUA mới, tính trên mỗi giờ quét; acc tốt nhất = 10 điểm */
  accScores(days = 3, accounts = []) {
    const since = dayKey(Date.now() - (days - 1) * 86400e3);
    const rows = this.db.prepare(`SELECT acc, SUM(read) read, SUM(new) new, SUM(mua) mua, SUM(ban) ban, SUM(dup) dup, SUM(known) known, SUM(off) off, SUM(min) min FROM accstats WHERE day >= ? GROUP BY acc`).all(since);
    const by = new Map(rows.map(r => [r.acc, r]));
    const out = accounts.map(a => {
      const r = by.get(a.id) || { read: 0, new: 0, mua: 0, ban: 0, dup: 0, known: 0, off: 0, min: 0 };
      const h = r.min / 60;
      const value = r.new + 2 * r.mua;
      return { id: a.id, name: a.name, mode: a.mode, enabled: a.enabled, ...r, hours: Math.round(h * 10) / 10,
        perHour: h >= 0.25 ? Math.round(value / h * 10) / 10 : null, newPct: r.read ? Math.round(r.new / r.read * 100) : null,
        junkPct: r.new + r.off ? Math.round(r.off / (r.new + r.off) * 100) : null };
    });
    const best = Math.max(0, ...out.map(x => x.perHour || 0));
    for (const x of out) {
      x.score = x.perHour === null || !best ? null : Math.round(x.perHour / best * 100) / 10;
      x.note = x.min === 0 ? 'Chưa chạy trong ' + days + ' ngày'
        : x.hours < 0.25 ? 'Chạy chưa đủ 15 phút để chấm'
        : x.read >= 50 && x.newPct < 5 ? 'Đọc nhiều nhưng gần như toàn bài acc khác đã lấy → nên đổi nguồn quét'
        : x.junkPct >= 50 ? 'Hơn nửa là bài không liên quan → nguồn này nhiều rác'
        : x.score >= 7 ? 'Hiệu quả tốt' : x.score >= 4 ? 'Tạm được' : 'Kém – cân nhắc đổi nguồn hoặc tắt';
    }
    return { days, rows: out };
  }
  /* v1.8: dọn kho – xoá bài TRÙNG và bài ẨN (không liên quan / shop thu mua) cũ hơn cleanDays ngày.
     Giữ: bài MUA/BÁN gốc (Thị trường, Xu hướng vẫn đủ số), bài Dealer, thùng rác, Kho tiềm năng, bài em tự sửa nhãn. */
  cleanup(force = false) {
    const steps = this.cleanupSteps(force);
    let step;
    do { step = steps.next(); } while (!step.done);
    return step.value;
  }
  async cleanupAsync(force = false, pause = () => new Promise(resolve => setImmediate(resolve))) {
    if (this._cleaning) return this._cleaning;
    const run = async () => {
      const steps = this.cleanupSteps(force);
      for (;;) {
        const step = steps.next();
        if (step.done) return step.value;
        await pause();
      }
    };
    this._cleaning = run();
    try { return await this._cleaning; } finally { this._cleaning = null; }
  }
  *cleanupSteps(force) {
    const s = this.getSettings();
    const days = Number(s.cleanDays) || 0;
    if (!days) return 0;
    const last = this.db.prepare('SELECT MAX(t) t FROM cleanlog').get().t || 0;
    if (!force && Date.now() - last < 6 * 3600e3) return 0;
    const cut = Date.now() - days * 86400e3;
    const jd = Number(s.junkDays ?? 3);
    const dupCut = cut;
    const junkCut = jd > 0 ? Math.max(dupCut, Date.now() - jd * 86400e3) : dupCut;
    // Khoá ghi chỉ trong từng lô. Chặn trên cố định, không chạy đuổi theo bài mới.
    const range = this.db.prepare('SELECT MIN(rowid) lo, MAX(rowid) hi FROM posts').get();
    const lastRow = this.db.prepare('SELECT MAX(rowid) id FROM (SELECT rowid FROM posts WHERE rowid BETWEEN ? AND ? ORDER BY rowid LIMIT 240)');
    const del = this.db.prepare(`DELETE FROM posts WHERE rowid BETWEEN ? AND ? AND COALESCE(status, '') = '' AND source != 'em_sua'
      AND ((capturedAt < ? AND dupOf IS NOT NULL) OR (capturedAt < ? AND intent IN ('OFF','SKIP')))`);
    let n = 0, first = range.lo;
    while (first != null && first <= range.hi) {
      const end = lastRow.get(first, range.hi).id;
      if (end == null) break;
      n += Number(del.run(first, end, dupCut, junkCut).changes);
      first = end + 1;
      yield;
    }
    this.db.prepare('DELETE FROM accstats WHERE day < ?').run(dayKey(Date.now() - 90 * 86400e3));
    this.db.prepare('INSERT INTO cleanlog(t, n, why) VALUES(?,?,?)').run(Date.now(), n, `bài trùng cũ hơn ${days} ngày, bài rác cũ hơn ${jd} ngày`);
    if (n) { this._sh = null; this._di = null; this.log('info', `Dọn kho: xoá ${n} bài (trùng cũ hơn ${days} ngày, rác cũ hơn ${jd} ngày)`); }
    // Chỉ thu nhỏ toàn tệp khi dọn thủ công. Nền không chờ độc giả nhả WAL.
    if (force && n > 5000) { try { this.db.exec('VACUUM'); } catch { } }
    try { this.db.exec('PRAGMA wal_checkpoint(PASSIVE)'); } catch { }
    return n;
  }
  cleanInfo() {
    const t = this.db.prepare('SELECT COUNT(*) runs, SUM(n) n, MAX(t) last FROM cleanlog').get();
    const s = this.getSettings();
    const cut = Date.now() - (Number(s.cleanDays) || 0) * 86400e3;
    const pending = s.cleanDays ? this.db.prepare(`SELECT COUNT(*) n FROM posts WHERE COALESCE(status, '') = '' AND source != 'em_sua' AND ((capturedAt < ? AND dupOf IS NOT NULL) OR (capturedAt < ? AND intent IN ('OFF','SKIP')))`).get(cut, Date.now() - Number(s.junkDays ?? 3) * 86400e3).n : 0;
    const old = this.db.prepare('SELECT MIN(capturedAt) t FROM posts').get().t;
    return { cleanDays: s.cleanDays, deleted: t.n || 0, last: t.last || 0, pending, oldest: old };
  }
  /* v1.7.1: nhóm CHƯA có trong danh sách nhưng trang cá nhân hay đẩy bài gậy (MUA/BÁN) → gợi ý em tham gia / thêm vào danh sách */
  suggestGroups(days = 7) {
    const rows = this.db.prepare(`SELECT groupId, COUNT(*) n, SUM(intent = 'MUA') mua, SUM(intent = 'BAN') ban, MAX(capturedAt) last FROM posts
      WHERE groupId != '' AND dupOf IS NULL AND intent IN ('MUA','BAN','HOI_DAP') AND capturedAt > ? AND groupId NOT IN (SELECT id FROM groups)
      GROUP BY groupId HAVING n >= 3 ORDER BY n DESC LIMIT 30`).all(Date.now() - days * 86400e3);
    const ex = this.db.prepare(`SELECT text FROM posts WHERE groupId = ? AND dupOf IS NULL AND intent IN ('MUA','BAN') ORDER BY capturedAt DESC LIMIT 1`);
    return rows.map(r => ({ ...r, url: 'https://www.facebook.com/groups/' + r.groupId, sample: ((ex.get(r.groupId) || {}).text || '').slice(0, 120) }));
  }
  /* v4.0: NHÓM NÓNG = nhóm có nhiều bài CẦN MUA ở HCM nhất trong N ngày (tính cả bài acc lướt Trang chủ thấy). Danh sách nhớ 10 phút, giờ quét đọc mới mỗi lần. */
  hotGroups(days = 14, n = 20) {
    const k = days + ':' + n, now = Date.now();
    if (!this._hot || this._hot.k !== k || now - this._hot.t > 10 * 60e3) {
      const rows = this.db.prepare(`SELECT p.groupId id, COUNT(*) n FROM posts p JOIN groups g ON g.id = p.groupId
        WHERE p.intent = 'MUA' AND p.region = 'HCM' AND COALESCE(p.own, 0) = 0 AND p.capturedAt >= ? AND g.active = 1 AND COALESCE(g.removed, '') = ''
        GROUP BY p.groupId ORDER BY n DESC LIMIT ?`).all(now - days * 86400e3, n);
      this._hot = { k, t: now, rows: rows.map(r => ({ id: r.id, n: r.n })) };
    }
    if (!this._hot.rows.length) return [];
    const gs = new Map(this.db.prepare('SELECT id, name, url, lastScanned, active, removed FROM groups').all().map(x => [x.id, x]));
    return this._hot.rows.map(r => ({ ...(gs.get(r.id) || {}), n: r.n })).filter(x => x.id && x.url && x.active && !x.removed);
  }
  listGroups() { return this.db.prepare('SELECT * FROM groups ORDER BY lastScanned ASC, name').all(); }
  groupName(id) { // id số hoặc tên rút gọn trong link (vd. predatorcuesfans)
    if (!id) return '';
    const r = this.db.prepare('SELECT name FROM groups WHERE id = ?').get(id) || this.db.prepare(`SELECT name FROM groups WHERE url LIKE ?`).get('%/groups/' + id + '%');
    return r ? r.name : '';
  }
  touchGroup(id, found) { this.db.prepare('UPDATE groups SET lastScanned = ?, found = found + ? WHERE id = ?').run(Date.now(), found, id); this.gstat(id, Date.now(), { visits: 1 }); }
  setGroupActive(id, on) {
    if (on) return this.restoreGroup(id);   // máy quét bỏ qua nhóm còn dấu "đã loại"
    this.db.prepare('UPDATE groups SET active = 0 WHERE id = ?').run(id);
  }

  // ---- logs ----
  log(level, msg) { this.logMany(level, [msg]); }
  logMany(level, messages) {
    if (!messages.length) return;
    const now = Date.now(), insert = this.db.prepare('INSERT INTO logs VALUES(?, ?, ?)');
    for (const msg of messages) insert.run(now, level, String(msg));
    this.db.prepare('DELETE FROM logs WHERE t < ?').run(now - 7 * 86400e3);
  }
  logs(limit = 150) { return this.db.prepare('SELECT * FROM logs ORDER BY t DESC LIMIT ?').all(limit); }

  // ---- người đăng: black list / white list / Dealer ----
  authorList(list) { return new Set(this.db.prepare('SELECT akey FROM authors WHERE list = ?').all(list).map(r => r.akey)); }
  // Dealer em tự đánh và chưa đủ ngưỡng: bỏ là về bình thường. Còn lại bỏ thì phải vào White list, không thì lượt tính sau lại là Dealer.
  manualDealers() { return new Set(this.db.prepare("SELECT akey FROM authors WHERE list = 'dealer' AND COALESCE(reason, '') NOT LIKE 'Tự động%'").all().map(r => r.akey).filter(k => !this._dsAuto?.has(k))); }
  // Trả về danh sách cũ của người này để Hoàn tác.
  setAuthor(akey, list, name = '', reason = '') {
    if (!akey) return;
    this._ds = this._dn = null;
    const old = { ...this.db.prepare('SELECT list, reason FROM authors WHERE akey = ?').get(akey) };
    if (!list) { this.db.prepare('DELETE FROM authors WHERE akey = ?').run(akey); return old; }
    this.db.prepare('INSERT INTO authors(akey, name, list, reason, addedAt) VALUES(?,?,?,?,?) ON CONFLICT(akey) DO UPDATE SET list = excluded.list, reason = excluded.reason, name = COALESCE(NULLIF(excluded.name, \'\'), authors.name)')
      .run(akey, name, list, reason, Date.now());
    return old;
  }
  /* ===== v2.2: KHO HÀNG + KHỚP HÀNG ===== */
  upsertItems(list, { replace = false, notion = false } = {}) {
    if (!Array.isArray(list)) throw new Error('Danh sách kho không hợp lệ');
    const ids = new Set();
    for (const it of list) {
      if (typeof it?.id !== 'string' || !it.id.trim() || typeof it.name !== 'string' || !it.name.trim()) {
        throw new Error('Có món thiếu mã hoặc tên trong danh sách kho');
      }
      if (ids.has(it.id)) throw new Error('Danh sách kho có mã món trùng');
      ids.add(it.id);
    }
    const old = new Map(this.db.prepare('SELECT id, keys, keysMine, price, priceUp, priceWeb, status FROM items').all().map(r => [r.id, r]));
    const localSales = new Map(this.db.prepare('SELECT itemId, price FROM item_sold_local').all().map(r => [r.itemId, r]));
    const st = this.db.prepare(`INSERT INTO items(id, name, status, cost, price, url, keys, keysMine, updatedAt) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, cost = excluded.cost, price = excluded.price, url = excluded.url, keys = excluded.keys, updatedAt = excluded.updatedAt`);
    const meta = notion ? this.db.prepare('UPDATE items SET notionSaleStatus=?, soldPrice=?, saleDate=?, customerIds=?, customerPending=?, qty=? WHERE id=?') : null;
    const extras = this.db.prepare('UPDATE items SET priceUp=?, priceWeb=? WHERE id=?');
    const { priceLogger } = require('./item-prices');
    const log = priceLogger(this.db);
    this.db.exec('BEGIN');
    try {
      if (replace) {
        const del = this.db.prepare('DELETE FROM items WHERE id = ?');
        // Cây nhận đổi là hàng trên máy, chưa có trang ở Kho Notion.
        for (const id of old.keys()) if (!ids.has(id) && !id.startsWith('trade:')) del.run(id);
      }
      for (const it of list) {
        const o = old.get(it.id);
        const keys = o?.keysMine ? o.keys : JSON.stringify(M.autoKeys(it.name));
        const sold = localSales.get(it.id);
        const status = sold ? 'Đã bán' : String(it.status || '').trim();
        const price = sold?.price > 0 ? sold.price : it.price ?? null;
        st.run(it.id, it.name.trim(), status, it.cost ?? null, price, it.url || '', keys, o ? o.keysMine : 0, Date.now());
        const optional = key => it[key] === undefined ? o?.[key] ?? null : it[key] || null;
        const priceUp = optional('priceUp'), priceWeb = optional('priceWeb');
        extras.run(priceUp,priceWeb,it.id);
        if (o && status !== 'Đã bán') log(it.id, o, {price,priceUp,priceWeb}, 'notion');
        if (notion && it.radarExtras!=null && !sold && this.db.prepare("SELECT 1 FROM pragma_table_info('pjob') WHERE name='extraRef'").get()) {
          if (require('./job-prices').pull(this.db,it.id,it.radarExtras)===false) this.log('warn','Sai định dạng cột Giá phụ Radar, giữ giá phụ trên máy.');
        }
        if (meta) meta.run(String(it.notionSaleStatus ?? it.status ?? '').trim(), it.soldPrice ?? null, it.saleDate || '',
          JSON.stringify(it.customerIds || []), it.customerPending ? 1 : 0, it.qty ?? 1, it.id);
        if (notion) this.db.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify(it.webSpec || {}), it.id);
        if (Number(it.stt) > 0) this.db.prepare('UPDATE items SET stt = ? WHERE id = ?').run(Number(it.stt), it.id);   // v4.3.17: STT (Unique ID) trên Notion
      }
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { }
      throw e;
    }
    this.invalidateItemCache();
    this.stockIndex?.sync();
    return list.length;
  }
  invalidateItemCache() { this._mi = null; }
  setItemKeys(id, keys) {
    const k = [...new Set([].concat(keys || []).map(x => M.norm(String(x)).trim()).filter(Boolean))];
    this.db.prepare('UPDATE items SET keys = ?, keysMine = 1 WHERE id = ?').run(JSON.stringify(k), id); this.invalidateItemCache(); return k;
  }
  itemsInStock() {
    if (this._mi && Date.now() - this._miT < 60000) return this._mi;
    this._mi = this.db.prepare(`SELECT * FROM items WHERE status = 'Còn hàng' ORDER BY name`).all().filter(r => !this.itemUnavailable?.(r.id)).map(r => {
      const keys = JSON.parse(r.keys || '[]'); return { ...r, keys, re: M.keyRe(keys), type: M.typeOf(r.name), digitKey: keys.some(k => /\d/.test(k)), offer: M.offerText(r), priceTxt: M.priceLong(r.price) };
    });
    this._miT = Date.now(); return this._mi;
  }
  /* ===== v2.0: CHẤM ĐIỂM NHÓM ===== */
  gstatRow(r, ds = this.dealerSet()) {
    const o = { read: 1 };
    if (r.dupOf) { o.dup = 1; return o; }
    o.uniq = 1;
    if (r.intent === 'SKIP') o.si = 1;
    else if (r.intent === 'OFF') { const k = { spam: 'spam', giai: 'giai', blacklist: 'giai' }[r.off] || 'rac'; o[k] = 1; }
    else if (r.intent === 'MUA' || r.intent === 'BAN') { if (ds.has(r.akey)) o.dealer = 1; else o[r.intent === 'MUA' ? 'mua' : 'ban'] = 1; }
    if (C3_RE.test(String(r.text || '').slice(0, 600))) o.c3 = 1;
    return o;
  }
  gstat(gid, t, inc) {
    if (!gid) return;
    const cols = Object.keys(inc).filter(k => GS_COLS.includes(k)); if (!cols.length) return;
    const key = cols.join(','); this._gsq = this._gsq || new Map();
    let q = this._gsq.get(key);
    if (!q) { q = this.db.prepare(`INSERT INTO groupstats(day, gid, ${cols.join(', ')}) VALUES(?, ?, ${cols.map(() => '?').join(', ')})
      ON CONFLICT(day, gid) DO UPDATE SET ${cols.map(c => `${c} = ${c} + excluded.${c}`).join(', ')}`); this._gsq.set(key, q); }
    q.run(dayKey(t || Date.now()), String(gid), ...cols.map(c => inc[c]));
  }
  /* Điểm nhóm 0–100 = Giá trị × (1 − Trừ)
     Giá trị: 75 · bài CẦN MUA / ngày (bài lần đầu thấy ở nhóm, không Dealer) + 25 · độ sôi động (bài mua bán thật / ngày) – tăng dần rồi bão hoà
     Trừ (tỉ lệ trên số bài app đọc mới ở nhóm): rác ×0,6 · spam ×1,5 · bán sỉ ×1,5 · giải đấu ×1 · cơ 3C ×1 · đăng lại từ nhóm khác ×0,4 · Dealer chiếm phần lớn ×0,5
          · độc quyền: 3 người đăng nhiều nhất chiếm > 40% bài mua bán → trừ phần vượt; tổng trừ tối đa 90%
     "Ngày" = khoảng ngày đăng bài app thấy được ở nhóm (từ bài cũ nhất tới hôm nay) → nhóm ít bài thì điểm thấp
     Đủ dữ liệu: vào nhóm ≥ 2 lần và đọc ≥ 40 bài mới */
  groupScores() {
    const today = dayKey(Date.now());
    const st = new Map(this.db.prepare(`SELECT gid, SUM(visits) visits, SUM(read) read, SUM(uniq) uniq, SUM(dup) dup, SUM(mua) mua, SUM(ban) ban, SUM(dealer) dealer, SUM(rac) rac,
      SUM(spam) spam, SUM(giai) giai, SUM(si) si, SUM(c3) c3, MIN(CASE WHEN uniq + dup > 0 THEN day END) first FROM groupstats GROUP BY gid`).all().map(r => [r.gid, r]));
    const mono = new Map();
    for (const r of this.db.prepare(`SELECT groupId gid, ${AKEY} akey, COUNT(*) n FROM posts WHERE dupOf IS NULL AND intent IN ('MUA','BAN') AND groupId != '' GROUP BY groupId, akey`).all()) {
      if (!mono.has(r.gid)) mono.set(r.gid, []); mono.get(r.gid).push(r.n);
    }
    const out = [];
    for (const g of this.listGroups()) {
      const r = st.get(g.id) || { visits: 0, read: 0, uniq: 0, dup: 0, mua: 0, ban: 0, dealer: 0, rac: 0, spam: 0, giai: 0, si: 0, c3: 0, first: null };
      const N = (r.uniq || 0) + (r.dup || 0);
      const span = r.first ? Math.max(1, Math.round((Date.parse(today) - Date.parse(r.first)) / 86400e3) + 1) : 1;
      const muaD = (r.mua || 0) / span, actD = ((r.mua || 0) + (r.ban || 0)) / span;
      const vMua = 75 * (1 - Math.exp(-muaD / 2.5)), vAct = 25 * (1 - Math.exp(-actD / 8));
      const f = x => N ? (x || 0) / N : 0;
      const ns = (mono.get(g.id) || []).sort((a, b) => b - a), tot = ns.reduce((a, b) => a + b, 0);
      const top3 = tot >= 10 ? ns.slice(0, 3).reduce((a, b) => a + b, 0) / tot : 0;
      const cue = (r.mua || 0) + (r.ban || 0) + (r.dealer || 0);
      const pen = { rac: 0.6 * f(r.rac), spam: 1.5 * f(r.spam), si: 1.5 * f(r.si), giai: 1 * f(r.giai), c3: 1 * f(r.c3), dup: 0.4 * f(r.dup),
        dealer: cue ? 0.5 * (r.dealer || 0) / cue : 0, mono: Math.max(0, top3 - 0.4) };
      const P = Math.min(0.9, Object.values(pen).reduce((a, b) => a + b, 0));
      const score = Math.round((vMua + vAct) * (1 - P) * 10) / 10;
      // v2.0.1: nhóm chết – vào ≥ 3 lần mà không có bài mới nào (nhóm ngừng hoạt động / không đọc được) → 0 điểm, được xét loại
      const dead = N === 0 && (r.visits || 0) >= 3;
      const enough = ((r.visits || 0) >= 2 && N >= 40) || dead;
      out.push({ id: g.id, name: g.name, url: g.url, active: g.active, removed: g.removed || '', removedAt: g.removedAt || 0, lastScanned: g.lastScanned, addedAt: g.addedAt || 0,
        visits: r.visits || 0, read: r.read || 0, N, span, mua: r.mua || 0, ban: r.ban || 0, dealer: r.dealer || 0, muaD: Math.round(muaD * 10) / 10, actD: Math.round(actD * 10) / 10,
        value: Math.round((vMua + vAct) * 10) / 10, pen: Object.fromEntries(Object.entries(pen).map(([k, v]) => [k, Math.round(v * 100)])), P: Math.round(P * 100), top3: Math.round(top3 * 100),
        cnt: { rac: r.rac || 0, spam: r.spam || 0, si: r.si || 0, giai: r.giai || 0, c3: r.c3 || 0, dup: r.dup || 0 }, score: dead ? 0 : score, enough, dead, rel: r.uniq ? Math.round(cue / r.uniq * 100) : null, irrelevant: (r.uniq || 0) >= 40 && cue / r.uniq < REL_MIN,
        // v2.0.2: bao lâu nên vào lại – đợi tới lúc nhóm có khoảng 4 bài mới (theo số bài / ngày), tối thiểu 45 phút, tối đa 1 ngày; nhóm chưa có số liệu: vào ngay
        every: N ? Math.round(Math.min(1440, Math.max(45, 1440 * 4 / Math.max(0.1, N / span)))) : 0 });
    }
    return out.sort((a, b) => (b.enough - a.enough) || (b.score - a.score));
  }
  scoreSnapshot(why = 'tự động') {
    if (this.getSettings().autoRemoveGroups !== false) Topic.sweep(this);
    const result = this.writeBatch(() => {
      const sc = this.groupScores().filter(g => !g.removed);
      const settings = this.getSettings();
      const t = Math.max(Date.now(), (Number(settings.lastScoreAt) || 0) + 1);
      const ins = this.db.prepare('INSERT INTO groupscores(t, gid, score, enough, parts) VALUES(?,?,?,?,?)');
      for (const g of sc) {
        ins.run(t, g.id, g.score, g.enough ? 1 : 0, JSON.stringify({ muaD: g.muaD, actD: g.actD, P: g.P }));
      }
      const ok = sc.filter(g => g.enough);
      this.saveSettings({ lastScoreAt: t, scoreScanMin: 0, scoreRounds: (settings.scoreRounds || 0) + 1 });
      // Nhóm điểm thấp nhưng vẫn bán gậy thì vẫn quét.
      if (settings.autoRemoveGroups !== false) {
        const dead = ok.filter(g => g.dead);
        const junk = ok.filter(g => !g.dead && g.irrelevant);
        if (dead.length) this.removeGroups(dead.map(g => g.id), 'Tự loại: nhóm chết hoặc chưa đọc được (có thể cần tham gia)');
        if (junk.length) this.removeGroups(junk.map(g => g.id), 'Tự loại: không liên quan (dưới 15% bài mua bán gậy)');
      }
      this.log('info', `Chấm điểm nhóm (${why}): ${ok.length} nhóm đủ dữ liệu, ${sc.length - ok.length} nhóm đang chấm` + (ok.length ? ` · cao nhất ${ok[0].score} (${ok[0].name.slice(0, 40)}) · thấp nhất ${ok.at(-1).score}` : ''));
      return { t, scored: ok.length };
    });
    try { this.autoAddGroups(); } catch (e) { this.log('warn', 'Tự thêm nhóm: ' + e.message); }
    return result;
  }
  scoreHistory(gid) { return this.db.prepare('SELECT t, score, enough FROM groupscores WHERE gid = ? ORDER BY t').all(gid); }
  prevScores() {   // điểm lần chấm trước (để hiện ▲▼)
    const ts = this.db.prepare('SELECT DISTINCT t FROM groupscores ORDER BY t DESC LIMIT 2').all().map(r => r.t);
    if (ts.length < 2) return new Map();
    return new Map(this.db.prepare('SELECT gid, score FROM groupscores WHERE t = ?').all(ts[1]).map(r => [r.gid, r.score]));
  }
  removeGroupsBelow(value, expectedIds) {
    const min = typeof value === 'string' && value.trim() ? Number(value) : value;
    if (!Number.isFinite(min) || min < 0 || min > 100) {
      throw Object.assign(Error('Nhập mức điểm từ 0 đến 100.'), { http:400 });
    }
    return this.writeBatch(() => {
      const ids = this.groupScores().filter(g => g.enough && !g.removed && g.score < min).map(g => g.id);
      if (expectedIds !== undefined) {
        const expected = new Set(Array.isArray(expectedIds) ? expectedIds : []);
        if (!Array.isArray(expectedIds) || ids.length !== expected.size || ids.some(id => !expected.has(id))) {
          throw Object.assign(Error('Danh sách nhóm dưới ngưỡng đã thay đổi. Hãy kiểm tra và xác nhận lại.'), { http:409 });
        }
      }
      if (ids.length) this.removeGroups(ids, `Điểm dưới ${min}`);
      return ids.length;
    });
  }
  removeGroups(ids, reason = 'Em loại') {
    const st = this.db.prepare('UPDATE groups SET active = 0, removed = ?, removedAt = ? WHERE id = ?');
    const list = [].concat(ids);
    this.writeBatch(() => {
      for (const id of list) st.run(reason, Date.now(), id);
      this.log('info', `Loại ${list.length} nhóm khỏi danh sách quét (${reason})`);
    });
    this._gn = null;
  }
  restoreGroup(id) { this.db.prepare(`UPDATE groups SET active = 1, removed = '', removedAt = 0 WHERE id = ?`).run(id); this._gn = null; }

  /* ===== v1.9: BÌNH LUẬN ===== */
  // Ưu tiên bài trong 2 giờ, rồi bài chưa đọc. Giữ hạn mức đọc và điều kiện đọc lại.
  // v1.9.1: bỏ bài bảng tin báo 0 bình luận; bài đã đọc thì chỉ đọc lại khi Facebook báo thêm bình luận (hoặc chưa biết số, sau 6 giờ, bài < 24 giờ)
  commentQueue(n = 4) {
    const s = this.getSettings(), now = Date.now();
    return this.db.prepare(`SELECT id, link, product, cmtCnt FROM posts WHERE link != '' AND own = 0 AND dupOf IS NULL AND intent = 'BAN' AND region = 'HCM' AND COALESCE(status, '') IN ('', 'tiemnang')
      AND COALESCE(postedApprox, capturedAt) > ? AND cmtCnt != 0
      AND (cmtAt = 0 OR (cmtCnt > cmtN AND cmtAt < ?) OR (cmtCnt < 0 AND cmtAt < ? AND COALESCE(postedApprox, capturedAt) > ?))
      ORDER BY (COALESCE(postedApprox,capturedAt)>=?) DESC, (cmtAt=0) DESC, (cmtCnt>0) DESC,
        COALESCE(postedApprox,capturedAt) DESC LIMIT ?`).all(now-(Number(s.commentDays)||3)*86400e3,
          now-3600e3,now-6*3600e3,now-24*3600e3,now-2*3600e3,n);
  }
  commentCoverage(now=Date.now()) {
    // Hạn chế truy vấn trên trang Điều khiển. Dùng lần lấy bình luận đầu thay vì lần đọc lại.
    if (this._coverage && now>=this._coverage.at && now-this._coverage.at<60000) return this._coverage.value;
    const rows=this.db.prepare(`SELECT p.id,COALESCE(p.postedApprox,p.capturedAt) AS at,p.cmtAt,
      MIN(c.capturedAt) AS firstAt FROM posts p LEFT JOIN comments c ON c.postId=p.id
      WHERE p.link!='' AND p.own=0 AND p.dupOf IS NULL AND p.intent='BAN' AND p.region='HCM'
        AND p.cmtCnt!=0 AND COALESCE(p.postedApprox,p.capturedAt) BETWEEN ? AND ? GROUP BY p.id`).all(now-86400e3,now);
    const times=rows.filter(r=>r.firstAt!=null && r.firstAt>=r.at).map(r=>r.firstAt-r.at).sort((a,b)=>a-b);
    const read=rows.filter(r=>r.cmtAt>0 || r.firstAt!=null).length, mid=Math.floor(times.length/2);
    const value={eligible:rows.length,read,coverage:rows.length?Math.round(read*1000/rows.length)/10:null,
      samples:times.length,medianMs:times.length?(times[mid]+times[Math.floor((times.length-1)/2)])/2:null};
    this._coverage={at:now,value};
    return value;
  }
  commentReads(sinceMs) { return this.db.prepare('SELECT COUNT(*) n FROM posts WHERE cmtAt > ?').get(Date.now() - sinceMs).n; }
  saveComments(postId, list) {
    const post = this.db.prepare(`SELECT id, author, authorId, akey, intent FROM posts WHERE id = ?`).get(postId);
    if (!post) return { added: 0 };
    const dealers = this.dealerSet(), black = this.authorList('black'), listed = this.authorList('dealer');
    const ins = this.db.prepare('INSERT OR IGNORE INTO comments(id, postId, cAuthor, cAuthorId, akey, text, cTime, kind, why, capturedAt, lab) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
    let added = 0; const now = Date.now();
    this.db.exec('BEGIN');
    for (const c of list || []) {
      const text = String(c.text || '').trim(); if (!text) continue;
      const ak = akeyOf({ author: c.author, authorId: c.authorId, id: postId + ':' + (c.author || '') });
      if (ak === post.akey || (c.author && c.author === post.author)) continue;     // chủ bài tự trả lời
      const cl = C.classifyComment(text, { tho: dealers.has(ak) || listed.has(ak) || black.has(ak), postIntent: post.intent });
      const id = require('crypto').createHash('md5').update(postId + '|' + ak + '|' + text.slice(0, 120)).digest('hex');
      const r = ins.run(id, postId, c.author || '', c.authorId || '', ak, text.slice(0, 1200), c.time || '', cl.kind, cl.why, now, String(c.lab || '').slice(0, 160));
      if (r.changes) added++;
    }
    this.db.exec('COMMIT');
    this.db.prepare('UPDATE posts SET cmtAt = ?, cmtN = (SELECT COUNT(*) FROM comments WHERE postId = ?) WHERE id = ?').run(now, postId, postId);
    return { added };
  }
  commentHot(postIds,now,dealers) { return require('./comment-view').hot(this,postIds,now,dealers); }
  commentQuery(options) { return require('./comment-view').query(this,options); }
  // Cho phép lồng trong giao dịch của applySkip và lần chấm điểm nhóm.
  writeBatch(write) {
    this.db.exec('SAVEPOINT radar_batch');
    try {
      const result = write();
      this.db.exec('RELEASE radar_batch');
      return result;
    } catch (error) {
      if (this.db.isTransaction !== false) this.db.exec('ROLLBACK TO radar_batch; RELEASE radar_batch');
      throw error;
    }
  }
  setCommentStatus(ids, status, note) {
    const up = this.db.prepare(`UPDATE comments SET status = ?, note = COALESCE(?, note) WHERE id = ?`);
    this.writeBatch(() => {
      for (const id of [].concat(ids)) up.run(status || '', note ?? null, id);
    });
  }
  /* v2.3: 1 bài – 1 trạng thái chung cho Radar · Bình luận · Khớp hàng.
     'xoa' = bỏ (ẩn ở cả 3 nơi) · 'xong' = đã nhắn / đã liên hệ · '' = đưa lại */
  postDone(postId, status, { cmtOnly = false, withUndo = false } = {}) {
    if (!postId) return withUndo ? { n:0, undo:null } : 0;
    return this.writeBatch(() => {
      const undo = withUndo && !cmtOnly ? this.undoInfo(postId, status) : null;
      if (!cmtOnly) {
        const post = this.db.prepare(`UPDATE posts SET status = ?, statusAt = MAX(?, COALESCE(statusAt, 0) + 1)
          WHERE id = ? RETURNING statusAt`).get(status || '', Date.now(), postId);
        if (undo) {
          if (!post) throw Object.assign(Error('Bài gốc đã bị xóa'), { http:409 });
          undo.at = post.statusAt;
          undo.applied = status || '';
        }
      }
      const n = status
        ? this.db.prepare(`UPDATE comments SET status = ? WHERE postId = ? AND COALESCE(status, '') = ''`).run(status, postId).changes
        : this.db.prepare(`UPDATE comments SET status = '' WHERE postId = ? AND status IN ('xoa', 'xong')`).run(postId).changes;
      return withUndo ? { n, undo } : n;
    });
  }
  setPostComments(postId, status) { return this.db.prepare(`UPDATE comments SET status = ? WHERE postId = ? AND COALESCE(status, '') = ''`).run(status || '', postId).changes; }
  /* v3.8: hoàn tác "Bỏ cả bài" ở tab Bình luận – nhớ trạng thái cũ của bài + đúng những bình luận còn đang hiện */
  undoInfo(postId, status = 'xoa') {
    if (!postId) return { postId: '', status: '', cids: [] };
    const post = this.db.prepare('SELECT status, statusAt FROM posts WHERE id = ?').get(postId);
    const rows = status
      ? this.db.prepare(`SELECT id FROM comments WHERE postId = ? AND COALESCE(status, '') = ''`).all(postId)
      : this.db.prepare(`SELECT id, status FROM comments WHERE postId = ? AND status IN ('xoa', 'xong')`).all(postId);
    const undo = { postId, status:post?.status || '', previousAt:post?.statusAt ?? null, cids:rows.map(r => r.id) };
    if (!status) undo.previous = rows.map(r => r.status);
    return undo;
  }
  undoPost({ postId = '', status = '', cids = [], at, applied, previousAt, previous } = {}) {
    postId = String(postId || '');
    if (!postId) return 0;
    const guarded = at !== undefined;
    const ids = [].concat(cids || []);
    return this.writeBatch(() => {
      const restore = this.db.prepare(`UPDATE posts SET status = ?, statusAt = ? WHERE id = ?
        AND (? IS NULL OR (status = ? AND statusAt = ?))`);
      const result = restore.run(String(status || ''), previousAt === undefined ? Date.now() : previousAt,
        postId, at ?? null, applied ?? null, at ?? null);
      if (guarded && !result.changes) throw Object.assign(Error('Trạng thái bài đã thay đổi. Hãy kiểm tra lại bài.'), { http:409 });
      const up = this.db.prepare(`UPDATE comments SET status = ? WHERE id = ? AND postId = ? AND status = ?`);
      let restored = 0;
      for (const [i, id] of ids.entries()) {
        restored += up.run(previous?.[i] || '', id, postId, applied ?? 'xoa').changes;
      }
      return guarded ? restored : ids.length;
    });
  }
  setCommentTho(akey,name='') {
    if (!akey || typeof akey!=='string' || akey.startsWith('anon:') || akey==='name:') {
      throw Object.assign(Error('Không đánh dấu được người ẩn danh'),{http:400});
    }
    const old=this.db.prepare('SELECT * FROM authors WHERE akey=?').get(akey);
    if (old?.list==='dealer' || old?.list==='black') return {ok:true,unchanged:true};
    // Giữ nguyên loại bình luận để còn đo số người hỏi, kể cả Dealer.
    this.setAuthor(akey,'dealer',name,'Đánh dấu từ Bình luận');
    const token=require('node:crypto').randomUUID();
    this._commentUndo ??= new Map();
    for(const [key,u] of this._commentUndo) if(u.until<Date.now()) this._commentUndo.delete(key);
    const added=this.db.prepare('SELECT addedAt FROM authors WHERE akey=?').get(akey);
    this._commentUndo.set(token,{old,akey,at:added.addedAt,until:Date.now()+60000});
    return {ok:true,undo:token};
  }
  undoCommentDealer(token) {
    const u=this._commentUndo?.get(token);
    if (!u || u.until<Date.now()) throw Object.assign(Error('Đã hết thời gian hoàn tác'),{http:409});
    this._commentUndo.delete(token);
    const {old,akey,at}=u;
    const result=old
      ? this.db.prepare("UPDATE authors SET list=?,reason=?,name=?,addedAt=? WHERE akey=? AND list='dealer' AND addedAt=?")
        .run(old.list,old.reason,old.name,old.addedAt,akey,at)
      : this.db.prepare("DELETE FROM authors WHERE akey=? AND list='dealer' AND addedAt=?").run(akey,at);
    if (!result.changes) throw Object.assign(Error('Danh sách người đăng vừa thay đổi'),{http:409});
    this._ds=this._dn=null;
    return {ok:true};
  }
  commentStats() {
    const now = Date.now();
    const r = (k, ms) => this.db.prepare('SELECT COUNT(*) n FROM comments WHERE kind = ? AND capturedAt > ?').get(k, now - ms).n;
    return { postsRead24h: this.commentReads(86400e3), postsReadHour: this.commentReads(3600e3), waiting: this.commentQueue(1000).length, mua24h: r('MUA', 86400e3), nguon24h: r('NGUON', 86400e3), tho24h: r('THO', 86400e3),
      lastRead: this.db.prepare('SELECT MAX(cmtAt) t FROM posts').get().t || 0, withComments: this.db.prepare('SELECT COUNT(*) n FROM posts WHERE cmtAt > ? AND cmtN > 0').get(now - 86400e3).n };
  }
  /* Dealer: đếm số bài KHÁC NHAU (đã gộp trùng) trong dealerDays ngày – không đếm số lần lướt thấy */
  dealerCounts(s = this.getSettings(), minCount = 0) {
    const rows = this.db.prepare(`SELECT ${AKEY} akey, MAX(author) name, COUNT(*) n FROM posts
      WHERE capturedAt > ? AND dupOf IS NULL AND own = 0 AND intent NOT IN ('OFF','SKIP') GROUP BY akey HAVING COUNT(*) >= ?`).all(Date.now() - s.dealerDays * 86400e3, minCount);
    return new Map(rows.map(r => [r.akey, r]));
  }
  /* v1.7.2: Dealer
     - ĐÃ VÀO là Ở LUÔN: ai đủ ngưỡng thì được ghi hẳn vào danh sách Dealer (lý do "Tự động…"), hết đủ ngưỡng vẫn là Dealer.
       Muốn bỏ: bấm ⊘ (cho vào White list) hoặc ↩ ở tab Người đăng.
     - Một người có 2 mã (số 1000… và tên link quang.anh…) → coi là một, ẩn cả hai.
     - Lưu tạm 20 giây cho đỡ lag (đổi danh sách / cài đặt thì tính lại ngay). */
  dealerSet(s = this.getSettings()) {
    if (this._ds && Date.now() - this._dsT < 60000) return this._ds;
    const white = this.authorList('white');
    const listed = new Set(this.db.prepare('SELECT akey FROM authors').all().map(r => r.akey));
    const out = new Set(), add = [];
    for (const [k, r] of this.dealerCounts(s, Number(s.dealerMin) || 0)) if (r.n >= s.dealerMin && !white.has(k) && k !== 'name:' && !k.startsWith('anon:')) {
      out.add(k); if (!listed.has(k)) add.push([k, r.name || '', `Tự động: ${r.n} bài / ${s.dealerDays} ngày`]);
    }
    this._dsAuto = new Set(out);
    if (add.length) {
      const st = this.db.prepare('INSERT INTO authors(akey, name, list, reason, addedAt) VALUES(?,?,?,?,?) ON CONFLICT(akey) DO NOTHING');
      this.db.exec('BEGIN'); for (const [k, n, why] of add) st.run(k, n, 'dealer', why, Date.now()); this.db.exec('COMMIT');
    }
    for (const k of this.authorList('dealer')) out.add(k); // em tự bấm ⊘ + Dealer tự động đã ghi lại
    const tw = this.authorTwins();
    for (const k of [...out]) for (const t of tw.get(k) || []) if (!white.has(t)) out.add(t);
    this._ds = out; this._dsT = Date.now();
    return out;
  }
  dealerNames() {
    if (this._dn && Date.now() - this._dnT < 60000) return this._dn;
    const n = new Set();
    for (const r of this.db.prepare(`SELECT name FROM authors WHERE list = 'dealer'`).all()) {
      const x = String(r.name || '').trim();
      if (x.split(/\s+/).length >= 2 && !GENERIC_ANON.includes(x) && !GENERIC_RE.test(x)) n.add(x);
    }
    this._dn = n; this._dnT = Date.now(); return n;
  }
  /* Cùng một người nhưng Facebook đưa 2 kiểu mã: số (1000…) và tên link (quang.anh.biliard.2024).
     Ghép khi cùng tên đầy đủ (≥ 2 chữ), tên đó chỉ có ĐÚNG 1 mã số và tối đa 2 mã tên link (tên phổ biến như "Nguyễn Trung Hiếu" có nhiều mã số → không ghép). */
  authorTwins() {
    if (this._tw && Date.now() - this._twT < 600000) return this._tw;
    const rows = this.db.prepare(`SELECT authorId, author FROM posts WHERE authorId != '' AND COALESCE(anon, 0) = 0 AND capturedAt > ? GROUP BY authorId, author`).all(Date.now() - 60 * 86400e3);
    const byName = new Map();
    for (const r of rows) { const n = String(r.author || '').trim(); if (n.split(/\s+/).length < 2 || GENERIC_ANON.includes(n)) continue; if (!byName.has(n)) byName.set(n, new Set()); byName.get(n).add(r.authorId); }
    const tw = new Map();
    for (const [n, ids] of byName) {
      const all = [...ids], num = all.filter(x => /^\d+$/.test(x)), van = all.filter(x => !/^\d+$/.test(x));
      if (num.length !== 1 || !van.length || van.length > 2) continue;
      const grp = [...all, 'name:' + n];
      for (const k of grp) tw.set(k, grp.filter(x => x !== k));
    }
    this._tw = tw; this._twT = Date.now();
    return tw;
  }
  authorsOverview() {
    const s = this.getSettings();
    this.dealerSet(s); // ghi Dealer tự động vào danh sách trước khi hiện
    const counts = this.dealerCounts(s);
    const lists = this.db.prepare('SELECT * FROM authors ORDER BY addedAt DESC').all();
    const listed = new Map(lists.map(a => [a.akey, a]));
    const top = [...counts.values()].filter(r => r.akey !== 'name:' && !r.akey.startsWith('anon:')).sort((a, b) => b.n - a.n).slice(0, 80)
      .map(r => ({ ...r, dealer: (r.n >= s.dealerMin && !(listed.get(r.akey) || {}).list?.includes('white')) || (listed.get(r.akey) || {}).list === 'dealer', list: (listed.get(r.akey) || {}).list || '', reason: (listed.get(r.akey) || {}).reason || '' }));
    return { dealerMin: s.dealerMin, dealerDays: s.dealerDays, top, black: lists.filter(a => a.list === 'black'), white: lists.filter(a => a.list === 'white'), dealer: lists.filter(a => a.list === 'dealer') };
  }

  // ---- posts ----
  has(id) { return !!this.db.prepare('SELECT 1 FROM posts WHERE id = ?').get(id); }

  /* Lưu 1 bài. Trả về 'new' | 'known' | 'dup' | 'skip' | 'off' | 'black' */
  /* v1.7.2: nhớ sẵn "dấu vân tay chữ" của bài cũ → lưu bài mới nhanh hơn ~10 lần (đỡ lag khi 3 acc cùng quét) */
  sh(id, text) {
    if (!this._sh) this._sh = new Map();
    let v = this._sh.get(id);
    if (!v) { v = C.shingles(text); this._sh.set(id, v); if (this._sh.size > 40000) this._sh.delete(this._sh.keys().next().value); }
    return v;
  }
  savePost(p, settings) {
    this._lastIntent = '';
    const old = this.db.prepare('SELECT id, groupsSeen, link FROM posts WHERE id = ?').get(p.id);
    if (old) {
      const gs = new Set(JSON.parse(old.groupsSeen || '[]')); if (p.groupId) gs.add(p.groupId);
      this.db.prepare('UPDATE posts SET seen = seen + 1, groupsSeen = ?, link = COALESCE(NULLIF(link, \'\'), ?), linkHow = CASE WHEN COALESCE(link, \'\') = \'\' THEN ? ELSE linkHow END, cmtCnt = MAX(cmtCnt, ?) WHERE id = ?')
        .run(JSON.stringify([...gs]), p.link || '', p.linkHow || '', p.cmts ?? -1, p.id);
      if (p.groupId && p.origin !== 'canhan') this.gstat(p.groupId, p.postedApprox || p.capturedAt, { read: 1 });
      Refresh.known(this, p.id, p);
      return 'known';
    }
    const gName = p.groupName || this.groupName(p.groupId);
    p.author = C.cleanAuthor(p.author, p.text, this.groupNames());
    const anon = p.anon || C.isAnonName(p.author) ? 1 : 0;
    const akey = akeyOf(p);
    const black = this.authorList('black').has(akey);
    // v1.9.1: bài TRANG CÁ NHÂN rác (70% bảng tin) → loại ngay, bỏ qua các bước nặng (phân loại, so trùng, khu vực) → app bớt khựng khi quét
    // (bài nhóm KHÔNG có trong danh sách – vd. bảng tin nhóm hiện bài nhóm ăn uống, ký túc xá – cũng xét như vậy)
    const homeFree = !black && !Topic.trusted(this, p.groupId);
    if (homeFree) {
      const q = C.cueScore(p.text, null);
      const junk = !q.ok && (q.J || !C.cueRelevant(p.text, C.extractProduct(p.text, this.cdict())));
      if (junk) {
        this.db.prepare(`INSERT INTO posts (id, authorId, link, linkHow, groupId, groupName, author, text, images, thumb, capturedAt, postedApprox, timeText,
          intent, confidence, source, evidence, sold, own, seen, groupsSeen, cut, off, anon, origin, akey) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, 'OFF', 0.8, 'rule', ?, 0, 0, 1, ?, ?, 'ngoai', ?, 'canhan', ?)`).run(
          p.id, p.authorId || '', p.link || '', p.linkHow || '', p.groupId || '', gName, p.author || '', String(p.text || '').slice(0, 600), p.images || 0, '', p.capturedAt || Date.now(),
          p.postedApprox ?? null, p.timeText || '', JSON.stringify(['trang cá nhân: không nói về gậy bi-a']), JSON.stringify(p.groupId ? [p.groupId] : []), p.cut ? 1 : 0, anon, akey);
        this._lastIntent = 'OFF';
        return 'off';
      }
    }
    const prod = C.extractProduct(p.text, this.cdict());
    const region = C.extractRegion(p.text, gName);
    let cls = black ? { intent: 'OFF', confidence: 1, evidence: [], sold: false, off: 'blacklist' } : C.classify(p.text, p.images, prod);
    // v1.7.1: bài từ TRANG CÁ NHÂN mà không thuộc nhóm trong danh sách và không có dấu hiệu gậy bi-a → ẩn (OFF 'ngoai'), không tốn lượt AI
    if (homeFree && !['OFF', 'SKIP'].includes(cls.intent) && !C.cueRelevant(p.text, prod))
      cls = { intent: 'OFF', confidence: 0.8, evidence: ['trang cá nhân: không nói về gậy bi-a'], sold: false, off: 'ngoai' };
    const price = C.postPrice(cls.intent, p.text);
    const own = settings.ownAuthors.some(a => a && C.strip(a) === C.strip(p.author));
    Refresh.blockOrganizer(this, cls, akey, p.author, own);
    // gộp trùng (v1.8.1): xem findDup
    const dupOf = this.findDup(p, akey, prod.name, settings, { prod, own });
    const copyOf = dupOf ? '' : (this._copyOf || '');
    this.db.prepare(`INSERT INTO posts (id, authorId, link, linkHow, groupId, groupName, author, text, images, thumb, capturedAt, postedApprox, timeText,
      intent, confidence, source, evidence, sold, product, ptype, brand, model, price, priceRaw, own, dupOf, seen, groupsSeen, cut, off, region, anon, origin, akey, cmtCnt)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      p.id, p.authorId || '', p.link || '', p.linkHow || '', p.groupId || '', gName, p.author || '',
      p.text, p.images || 0, '', p.capturedAt || Date.now(), p.postedApprox ?? null, p.timeText || '',   // v1.9.2: không lưu ảnh thu nhỏ (giao diện không dùng, link Facebook tự hết hạn) – trước đây chiếm 29 MB
      cls.intent, cls.confidence, 'rule', JSON.stringify(cls.evidence), cls.sold ? 1 : 0,
      prod.name, prod.type, prod.brand, prod.model, price.value, price.raw, own ? 1 : 0, dupOf, 1,
      JSON.stringify(p.groupId ? [p.groupId] : []), p.cut ? 1 : 0, cls.off || '', region, anon, p.origin || 'nhom', akey, p.cmts ?? -1);
    if (copyOf) this.db.prepare('UPDATE posts SET copyOf = ? WHERE id = ?').run(copyOf, p.id);
    if (!dupOf && !['OFF', 'SKIP'].includes(cls.intent)) this.dupAdd(p.id, p.text, p.capturedAt || Date.now(), akey, prod.name, { ...prod, own });
    if (p.groupId && p.origin !== 'canhan') this.gstat(p.groupId, p.postedApprox || p.capturedAt, this.gstatRow({ dupOf, intent: cls.intent, off: cls.off || (black ? 'blacklist' : ''), text: p.text, akey }));
    if (dupOf) {
      const gs = new Set(JSON.parse(this.db.prepare('SELECT groupsSeen FROM posts WHERE id = ?').get(dupOf).groupsSeen || '[]'));
      if (p.groupId) gs.add(p.groupId);
      this.db.prepare('UPDATE posts SET seen = seen + 1, groupsSeen = ?, cmtCnt = MAX(cmtCnt, ?) WHERE id = ?').run(JSON.stringify([...gs]), p.cmts ?? -1, dupOf);
      Refresh.repost(this, dupOf, { ...p, groupName: gName }, akey);
      return 'dup';
    }
    if (this.stockIndex && cls.intent==='MUA') this.stockIndex.update({
      ...p, intent:cls.intent, own:own?1:0, dupOf, brand:prod.brand, model:prod.model, ptype:prod.type, price:price.value
    });
    this._lastIntent = cls.intent;
    if (C.isHN(p.text, gName)) this.db.prepare('UPDATE posts SET hn = 1 WHERE id = ?').run(p.id);
    if (!black && !['OFF', 'SKIP'].includes(cls.intent)) { const why = this.skipWhy({ text: p.text, brand: prod.brand, model: prod.model, intent: cls.intent, price: price.value });
      if (why) { this.db.prepare(`UPDATE posts SET status = 'xoa', statusAt = ?, note = ? WHERE id = ?`).run(Date.now(), why, p.id); return 'skipmodel'; } }
    if (black) return 'black';
    return cls.intent === 'SKIP' ? 'skip' : cls.intent === 'OFF' ? 'off' : 'new';
  }

  fillLink(id, link, how, g = {}) {
    this.db.prepare(`UPDATE posts SET link = ?, linkHow = ?, authorId = COALESCE(NULLIF(authorId, ''), ?), postedApprox = COALESCE(?, postedApprox),
      anon = MAX(anon, ?) WHERE id = ? AND COALESCE(link, '') = ''`).run(link, how, g.authorId || '', g.createdAt || null, g.anon ? 1 : 0, id);
  }
  setLabel(id, intent, product) {
    if (intent) this.db.prepare('UPDATE posts SET intent = ?, source = \'em_sua\', confidence = 1, off = CASE WHEN ? IN (\'OFF\',\'SKIP\') THEN COALESCE(NULLIF(off, \'\'), \'em_sua\') ELSE \'\' END WHERE id = ?').run(intent, intent, id);
    if (product !== undefined) this.db.prepare('UPDATE posts SET product = ? WHERE id = ?').run(product, id);
  }
  /* Kho tiềm năng: '' mới · 'tiemnang' · 'xoa' (thùng rác) · 'xong' (đã liên hệ) */
  /* ===== v2.4: HÀNG KHÔNG BÁN (tab 🧰 Tools) =====
     Bài chỉ nói tới mẫu em không bán (hoặc ngân sách thấp / hssv nếu bật) → tự vào thùng rác, note "Không bán: …".
     Bài nào có nhắc món em đang có trong kho thì luôn giữ. Bỏ tick → bài tự về lại. */
  _skipCfg(o) { const s = { ...this.getSettings(), ...(o || {}) }; const list = Array.isArray(s.skipModels) ? s.skipModels : [];
    // v2.6: tick 1 tên trong nhóm (David Loman ↔ DVLM) = bỏ cả nhóm; mỗi mẫu có thể thêm "cách viết khác"
    const brands = new Set(list.filter(x => !x.model).flatMap(x => C.groupOf(x.brand)));
    const spell = []; for (const x of list.filter(x => !x.model)) for (const b of C.groupOf(x.brand)) for (const w of [...(C.BRAND_SPELL[b] || []), ...(x.words || [])]) spell.push({ b: x.brand, w });
    return { list, brands, spell, words: (Array.isArray(s.skipWords) ? s.skipWords : []).filter(w => w && w.kw), models: new Set(list.filter(x => x.model).map(x => x.brand + '|' + x.model)),
      cats: new Set(Array.isArray(s.skipCats) ? s.skipCats : []), budgetOn: !!s.skipBudgetOn, budgetMax: Number(s.skipBudgetMax) || 1500000, mine: this.mineBrands() }; }
  // hãng của các món em từng có trong kho Notion (kể cả đã bán) – bài nhắc hãng này thì không bỏ theo hãng khác
  mineBrands() { if (this._mb && Date.now() - this._mbT < 60e3) return this._mb; const cx = this.cdict(), out = new Set();
    for (const it of this.db.prepare('SELECT name FROM items').all()) { const pr = C.extractProduct(it.name, cx); if (pr.brand) out.add(pr.brand); for (const b of C.brandsIn(it.name, cx)) out.add(b); }
    this._mbT = Date.now(); return (this._mb = out); }
  /* v2.5 – đọc kỹ nội dung bài:
     · Hãng: lấy MỌI hãng được nhắc (không chỉ hãng đầu). Bỏ khi TẤT CẢ hãng trong bài đều nằm trong danh sách không bán.
       "tìm chuôi fury hoặc peri" → còn Peri → giữ.
     · Loại / nhu cầu (bài không ghi hãng – 55% bài cần mua): cơ líp/3C, phụ kiện lẻ, bao, carbon/mộc/custom không hãng, combo, tìm đối/kèo…
     · Ngân sách: đọc cả tiếng lóng (1đ5, 7 xị, 1 củ rưỡi, "tài chính 4"), khoảng giá lấy số lớn.
     · Luôn giữ bài có nhắc món đang có trong kho. */
  skipWhy(p, cfg = this._skipCfg()) {
    const text = p.text || ''; const brands = C.brandsIn(text, this.cdict()); if (p.brand && !brands.includes(p.brand)) brands.unshift(p.brand);
    for (const sp of cfg.spell || []) if (!brands.includes(sp.b) && C.hasKw(text, sp.w)) brands.push(sp.b);   // "dvid", "dvl"… → David Loman
    const skipped = b => cfg.brands.has(b) || (b === p.brand && cfg.models.has(b + '|' + (p.model || '')));
    const keepB = brands.filter(b => !skipped(b) && cfg.mine.has(b));          // hãng em có bán (theo kho Notion) mà chưa bị tick
    let why = '';
    const cats = cfg.cats.size ? C.skipCatsOf(text, p.ptype || '', keepB) : [];
    const always = cats.find(c => (c === 'doi' || c === 'khac') && cfg.cats.has(c));          // không phải mua gậy → bỏ kể cả có tên hãng
    const kw = !keepB.length && (cfg.words || []).find(w => C.hasKw(text, w.kw));   // v2.6: từ khoá né (Radar → K)
    if (always) why = 'Loại: ' + C.SKIP_CATS.find(c => c.id === always).label.split(' (')[0];
    else if (kw) why = 'Né: ' + kw.kw;
    else if (!keepB.length) {
      const sk = brands.filter(skipped);
      if (sk.length) why = 'Không bán: ' + (sk.length === 1 && cfg.models.has(p.brand + '|' + (p.model || '')) && sk[0] === p.brand ? p.brand + ' ' + p.model : sk.join(', '));
      else { const c = cats.find(x => cfg.cats.has(x)); if (c) why = 'Loại: ' + C.SKIP_CATS.find(x => x.id === c).label.split(' (')[0]; }
    }
    if (!why && cfg.budgetOn && p.intent === 'MUA') {
      const bud = C.budgetOf(text) || (p.price >= 100000 && p.price < 2e8 ? p.price : 0);
      if (bud && bud < cfg.budgetMax) why = 'Ngân sách thấp: ' + M.priceLong(bud);
      else if (/(?<![\p{L}])(hssv|hs ?sv|sinh viên|sinh vien|học sinh|hoc sinh)(?![\p{L}])/iu.test(text)) why = 'Học sinh / sinh viên';
    }
    if (!why) return '';
    const n = M.norm(text); if (this.itemsInStock().some(it => M.matchItem(it, n))) return '';   // có nhắc hàng em đang có → giữ
    return why;
  }
  // chạy lại cho bài N ngày: bỏ bài mới trúng luật, trả lại bài trước đây bị luật này bỏ mà giờ không còn trúng
  applySkip(days = 14, { dry = false, over = null } = {}) {
    const cfg = this._skipCfg(over); const since = Date.now() - days * 86400e3; let hid = 0, back = 0; const why2 = {};
    const rows = this.db.prepare(`SELECT id, text, brand, model, ptype, intent, price, status, note FROM posts WHERE capturedAt > ? AND dupOf IS NULL AND own = 0 AND intent NOT IN ('OFF', 'SKIP')
      AND COALESCE(note, '') != 'Em lấy lại' AND (COALESCE(status, '') = '' OR note LIKE 'Né:%' OR note LIKE 'Loại:%' OR note LIKE 'Không bán:%' OR note LIKE 'Ngân sách thấp:%' OR note = 'Học sinh / sinh viên')`).all(since);
    this.db.exec('BEGIN');
    try { for (const r of rows) { const why = this.skipWhy(r, cfg); const auto = r.status === 'xoa' && /^(Né:|Loại:|Không bán:|Ngân sách thấp:|Học sinh)/.test(r.note || '');
        if (why && !r.status) { hid++; const k = why.split(':')[0]; why2[k] = (why2[k] || 0) + 1; if (!dry) { this.db.prepare(`UPDATE posts SET note = ? WHERE id = ?`).run(why, r.id); this.postDone(r.id, 'xoa'); } }
        else if (!why && auto) { back++; if (!dry) { this.db.prepare(`UPDATE posts SET note = '' WHERE id = ?`).run(r.id); this.postDone(r.id, ''); } } }
      this.db.exec(dry ? 'ROLLBACK' : 'COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return { hid, back, by: why2 };
  }
  // gợi ý: hãng / model khách hay tìm 30 ngày qua, đánh dấu cái em từng có trong kho Notion (kể cả đã bán)
  skipCandidates(days = 30) {
    const cfg = this._skipCfg();
    const dict = this.cdict(); const mine = new Set(), mineB = new Set();   // hãng / model trong tên món kho Notion
    for (const it of this.db.prepare('SELECT name FROM items').all()) { const pr = C.extractProduct(it.name, dict); if (!pr.brand) continue; mineB.add(pr.brand); if (pr.model) mine.add(pr.brand + '|' + pr.model); }
    // món em từng có (kể cả đã bán) – dùng đúng bộ từ khoá của Khớp hàng để biết bài nào là hàng em có bán
    const allItems = this.db.prepare('SELECT name, keys FROM items').all().map(r => { const keys = JSON.parse(r.keys || '[]'); return keys.length ? { name: r.name, keys, re: M.keyRe(keys), type: M.typeOf(r.name), digitKey: keys.some(k => /\d/.test(k)) } : null; }).filter(Boolean);
    const rows = this.db.prepare(`SELECT brand, model, price, region, text FROM posts WHERE intent = 'MUA' AND dupOf IS NULL AND own = 0 AND capturedAt > ? AND COALESCE(brand, '') != ''`).all(Date.now() - days * 86400e3);
    const agg = new Map(); const put = (k, brand, model, r) => { let a = agg.get(k); if (!a) agg.set(k, a = { brand, model, n: 0, hcm: 0, prices: [], ex: [], had: 0, hadNames: new Set() });
      a.n++; if (r.hit) { a.had++; a.hadNames.add(r.hit); } if (r.region === 'HCM') a.hcm++; { const b = C.budgetOf(r.text) || (r.price >= 100000 && r.price < 100e6 ? r.price : 0); if (b) a.prices.push(b); } const ex = String(r.text || '').replace(/\s+/g, ' ').slice(0, 110); if (a.ex.length < 2 && !a.ex.includes(ex)) a.ex.push(ex); };
    for (const r of rows) { const n = M.norm(r.text || ''); const it = allItems.find(x => M.matchItem(x, n)); r.hit = it ? it.name : '';
      put(r.brand + '|', r.brand, '', r); if (r.model) put(r.brand + '|' + r.model, r.brand, r.model, r); }
    const med = a => { if (!a.length) return 0; const x = [...a].sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };
    return [...agg.entries()].filter(([, a]) => a.n >= 3).map(([k, a]) => ({ key: k, brand: a.brand, model: a.model, label: a.model ? a.brand + ' ' + a.model : a.brand + ' (cả hãng)',
      n: a.n, hcm: a.hcm, price: med(a.prices), low: a.prices.length >= 3 ? Math.round(100 * a.prices.filter(v => v < 1.5e6).length / a.prices.length) : null, nPrice: a.prices.length, priceTxt: a.prices.length ? M.priceLong(med(a.prices)) : '', ex: a.ex,
      had: (a.had / a.n >= 0.2 || a.had >= 10 || (a.model ? mine.has(k) : mineB.has(a.brand))) ? Math.max(1, a.had) : 0, hadAny: a.had, hadNames: [...a.hadNames].slice(0, 3), on: a.model ? cfg.models.has(k) : cfg.brands.has(a.brand) }))
      .sort((p, q) => (q.on - p.on) || ((!!p.had) - (!!q.had)) || (q.n - p.n));
  }
  // v2.5: thống kê theo nhóm nhu cầu (đọc nội dung) cho tab Tools
  skipCatStats(days = 30) {
    const cfg = this._skipCfg(); const cx = this.cdict();
    const rows = this.db.prepare(`SELECT text, ptype, brand, price, region FROM posts WHERE intent = 'MUA' AND dupOf IS NULL AND own = 0 AND capturedAt > ?`).all(Date.now() - days * 86400e3);
    const agg = {}; let noBrand = 0, withBud = 0; const buds = [];
    for (const r of rows) { const bs = C.brandsIn(r.text, cx); if (r.brand && !bs.includes(r.brand)) bs.push(r.brand); if (!bs.length) noBrand++;
      const bud = C.budgetOf(r.text) || (r.price >= 1e5 && r.price < 2e8 ? r.price : 0); if (bud) { withBud++; buds.push(bud); }
      for (const c of C.skipCatsOf(r.text, r.ptype || '', bs)) { const o = agg[c] = agg[c] || { n: 0, hcm: 0, b: [], ex: [] }; o.n++; if (r.region === 'HCM') o.hcm++; if (bud) o.b.push(bud);
        const e = String(r.text || '').replace(/\s+/g, ' ').slice(0, 110); if (o.ex.length < 3 && !o.ex.includes(e)) o.ex.push(e); } }
    const med = a => { if (!a.length) return 0; const x = [...a].sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };
    const H = [[0, 1e6, '< 1m'], [1e6, 1.5e6, '1m–1m5'], [1.5e6, 2e6, '1m5–2m'], [2e6, 3e6, '2m–3m'], [3e6, 5e6, '3m–5m'], [5e6, 1e7, '5m–10m'], [1e7, 1e12, '> 10m']];
    return { total: rows.length, noBrand, withBud, hist: H.map(([a, b, l]) => ({ label: l, n: buds.filter(v => v >= a && v < b).length })),
      cats: C.SKIP_CATS.map(c => { const o = agg[c.id] || { n: 0, hcm: 0, b: [], ex: [] }; return { id: c.id, label: c.label, n: o.n, hcm: o.hcm, priceTxt: o.b.length ? M.priceLong(med(o.b)) : '',
        low: o.b.length >= 3 ? Math.round(100 * o.b.filter(v => v < 1.5e6).length / o.b.length) : null, ex: o.ex, on: cfg.cats.has(c.id) }; }) };
  }
  skipHidden(days = 7) {
    return this.db.prepare(`SELECT id, text, author, groupName, link, region, brand, model, note, statusAt, capturedAt FROM posts WHERE status = 'xoa' AND (note LIKE 'Né:%' OR note LIKE 'Loại:%' OR note LIKE 'Không bán:%' OR note LIKE 'Ngân sách thấp:%' OR note = 'Học sinh / sinh viên') AND capturedAt > ? ORDER BY capturedAt DESC LIMIT 300`).all(Date.now() - days * 86400e3);
  }
  setStatus(ids, status, note, fromMatch=false) {
    this.writeBatch(() => {
      if (fromMatch && status==='xong') {
        const add=this.db.prepare("INSERT OR REPLACE INTO radar_contact SELECT id, ? FROM posts WHERE id=? AND intent='MUA' AND COALESCE(status,'')=''");
        const subset = Array.isArray(fromMatch) ? new Set(fromMatch) : null;
        for (const id of [].concat(ids)) {
          if (!subset || subset.has(id)) add.run(Date.now(),id);
        }
      } else if (status!=='xong') {
        const undo=this.db.prepare('DELETE FROM radar_contact WHERE postId=?');
        for (const id of [].concat(ids)) undo.run(id);
      }
      const st = this.db.prepare('UPDATE posts SET status = ?, statusAt = MAX(?, COALESCE(statusAt, 0) + 1) WHERE id = ?');
      for (const id of [].concat(ids)) st.run(status || '', Date.now(), id);
      // v2.3: bỏ ở Radar thì bình luận của bài đó cũng ẩn ở tab Bình luận; đưa lại thì hiện lại
      if (status === 'xoa') { const u = this.db.prepare(`UPDATE comments SET status = 'xoa' WHERE postId = ? AND COALESCE(status, '') = ''`); for (const id of [].concat(ids)) u.run(id); }
      else if (!status) { const u = this.db.prepare(`UPDATE comments SET status = '' WHERE postId = ? AND status = 'xoa'`); for (const id of [].concat(ids)) u.run(id); }
      if (note !== undefined) for (const id of [].concat(ids)) this.db.prepare('UPDATE posts SET note = ? WHERE id = ?').run(String(note).slice(0, 500), id);
    });
  }
  /* Nhận kết quả AI. v1.5: AI chưa chắc (< 0.6) → giữ nhãn luật; AI chắc → qua "chốt chặn" (đổi chéo, hỏi giá, phụ kiện, dịch vụ…) rồi mới lưu */
  setAI(id, r, by = '') {
    const p = this.db.prepare('SELECT text, images, intent, product, brand, ptype, model FROM posts WHERE id = ?').get(id);
    if (!p) return;
    if (r.confidence < 0.6) { this.db.prepare(`UPDATE posts SET aiTried = 1, aiBy = ? WHERE id = ?`).run(by + ' (chưa chắc, giữ nhãn luật)', id); return; }
    const prod = { brand: p.brand, type: p.ptype, model: p.model, accBrand: false };
    const g = C.aiGuard(p.text, r, prod, p.images);
    this.db.prepare(`UPDATE posts SET intent = ?, confidence = ?, source = 'ai', aiTried = 1, off = ?, aiBy = ?, evidence = ?, product = COALESCE(NULLIF(product, ''), ?) WHERE id = ? AND source != 'em_sua'`)
      .run(g.intent, g.why ? 0.8 : r.confidence, g.off || '', by + (g.why ? ` → chốt chặn: ${g.why} (AI nói ${r.intent})` : ''), JSON.stringify(g.why ? [g.why] : []), r.product || '', id);
  }
  markAITried(id) { this.db.prepare('UPDATE posts SET aiTried = 1 WHERE id = ?').run(id); }
  /* v1.9.1: lượt AI miễn phí ít → dành cho bài đáng xem trước: 3 ngày gần đây, HCM trước, MUA/BÁN trước, bài mới trước; bỏ bài của Dealer (đã ẩn ở Radar) */
  needAI(minConf, limit = 20) {
    const ds = this.dealerSet();
    const rows = this.db.prepare(`SELECT id, text, akey FROM posts WHERE source = 'rule' AND aiTried = 0 AND confidence < ? AND dupOf IS NULL AND own = 0 AND intent NOT IN ('SKIP','OFF')
      AND COALESCE(status, '') IN ('', 'tiemnang') AND capturedAt > ?
      ORDER BY (region = 'HCM') DESC, (intent IN ('MUA','BAN')) DESC, capturedAt DESC LIMIT ?`).all(minConf, Date.now() - 3 * 86400e3, limit * 20 + 50);
    const out = [];
    for (const r of rows) { if (ds.has(r.akey)) continue; out.push({ id: r.id, text: r.text }); if (out.length >= limit) break; }
    return out;
  }


  /* Lọc chung cho Radar / Khu vực / Thị trường / Xu hướng */
  _base({ stockOnly = false, days = 0, since = 0, includeOwn = false, includeDup = false, includeSkip = false, status = 'all', intents = [], brand = '', ptype = '', region = '', origin = '', noHN = false, needLink = false } = {}) {
    const where = [], args = [];
    // v1.6: lọc theo GIỜ ĐĂNG bài (lấy từ dữ liệu Facebook); bài không rõ giờ đăng thì dùng lúc app tìm thấy
    if (days > 0) { where.push('COALESCE(postedApprox, capturedAt) > ?'); args.push(Date.now() - days * 86400e3); }
    if (since > 0) { where.push('capturedAt > ?'); args.push(since); }
    if (origin) { where.push(`COALESCE(origin, 'nhom') = ?`); args.push(origin); }
    if (!includeOwn) where.push('own = 0');
    if (!includeDup) where.push(stockOnly ? "COALESCE(dupOf,'')=''" : 'dupOf IS NULL');
    if (!includeSkip) where.push(`intent NOT IN ('OFF','SKIP')`);
    if (status === 'new') where.push(`COALESCE(status, '') = ''`);
    else if (status === 'notrash') where.push(`COALESCE(status, '') != 'xoa'`);
    else if (status && status !== 'all') { where.push('status = ?'); args.push(status); }
    if (intents.length) { where.push(`intent IN (${intents.map(() => '?').join(',')})`); args.push(...intents); }
    if (brand) { where.push('brand = ?'); args.push(brand); }
    if (ptype) { if (ptype === 'Ngọn') where.push(`ptype LIKE 'Ngọn%'`); else { where.push('ptype = ?'); args.push(ptype); } }
    if (region === 'none') where.push(`COALESCE(region, '') = ''`); else if (region) { where.push('region = ?'); args.push(region); }
    if (noHN) where.push('COALESCE(hn, 0) = 0');
    if (needLink) where.push(`COALESCE(link, '') != ''`);   // v2.7: Radar không hiện bài thiếu link (không mở được, rồi cũng xoá)
    return { where, args };
  }
  isReview() { return false; }   // v2.7: bỏ "Cần xem lại" (7 ngày không có bài nào)

  /* Truy vấn cho các tab.
     status: 'new' (Radar – chưa duyệt) · 'tiemnang' · 'xoa' · 'xong' · 'all' (Kho gốc)
     review: 'hide' (bỏ bài độ chắc thấp) · 'only' (chỉ bài "Cần xem lại") · '' (tất cả) */
  stockMatches(days=14,force=false) {
    this.stockIndex ??= new StockIndex(this);
    this.stockIndex.sync(days,force);
    return this.stockIndex;
  }
  query(o = {}) {
    if (o.prioritizeMatches && !o.match) {
      // Màn Radar mới chỉ cần một truy vấn. Tab Bán không có nhu cầu tìm hàng.
      if (o.pick?.length && !o.pick.includes('MUA')) return this._posts({...o,prioritizeMatches:false});
      const index = this.stockMatches(o.days ?? 14);
      const result = this._posts(o);
      index.decorate(result.rows);
      return result;
    }
    if (!o.match && !o.withMatch) return this._posts(o);
    // Giữ cách đếm và lọc riêng cho các màn hình cũ trong lúc cập nhật.
    const base=this._posts({...o,limit:o.match?0:o.limit});
    const index=this.stockMatches(o.days??14);
    const found=this._posts({...o,stockOnly:true,pick:[],includeDealer:false,
      includeOwn:false,includeDup:false,region:o.region==='HCM'?'':o.region,
      matchHcm:o.region==='HCM',limit:o.match?o.limit:0});
    base.byIntent.MATCH=found.total;
    if (!o.match) return base;
    index.decorate(found.rows);
    const contacted=this.db.prepare('SELECT COUNT(*) n FROM radar_contact WHERE t>=?').get(Date.now()-30*86400e3).n;
    return {...base,rows:found.rows,total:found.total,contacted};
  }
  _posts(o) {
    const { keywords = '', includeDealer = false, status = 'all', q = '', limit = 300, offset = 0, review = '', pick = [] } = o;
    const s = this.getSettings();
    const { where, args } = this._base(o);
    // v1.9.1: đọc 2 bước – bước 1 chỉ lấy cột nhẹ (không lấy nội dung bài nếu không tìm chữ) để lọc / đếm, bước 2 mới lấy đủ cột cho đúng trang đang xem → Kho gốc nhanh hơn
    const needText = !!(String(keywords || '').trim() || q);
    const cols = needText ? `*, ${AKEY} akey` : `id, author, intent, source, confidence, product, ${AKEY} akey`;
    let order = status === 'tiemnang' || status === 'xong' ? 'statusAt' : o.sort === 'prio' ? `COALESCE(postedApprox, capturedAt) + (CASE WHEN region = 'HCM' THEN 43200000 ELSE 0 END) + (CASE WHEN COALESCE(postedApprox, capturedAt) >= ${Date.now() - 30 * 60e3} THEN 172800000 ELSE 0 END)` : 'COALESCE(postedApprox, capturedAt)';
    const orderArgs = [];
    if (o.prioritizeMatches && !o.stockOnly) {
      // Xếp trước khi giới hạn trang, cả khi người dùng tìm theo từ khoá.
      let rank = "COALESCE((SELECT matchLevel FROM radar_stock WHERE postId=posts.id),'Z')";
      if (includeDealer || status === 'tiemnang' || status === 'xong') {
        const skip = [...new Set([...this.dealerSet(s), ...this.authorList('black')])];
        if (skip.length) {
          rank = `CASE WHEN ${AKEY} IN (SELECT value FROM json_each(?)) THEN 'Z' ELSE ${rank} END`;
          orderArgs.push(JSON.stringify(skip));
        }
      }
      order = rank + ' ASC, ' + order + ' DESC, rowid';
    }
    if (o.stockOnly) {
      where.push("intent='MUA' AND id IN (SELECT postId FROM radar_stock WHERE matchLevel IS NOT NULL)");
      if (o.matchHcm) where.push("COALESCE(region,'') IN ('HCM','')");
      order="(SELECT matchLevel FROM radar_stock WHERE postId=posts.id) ASC, COALESCE(postedApprox,capturedAt) DESC, rowid";
    }
    // 14/12 (Mít): không tìm chữ thì lọc Dealer/black list, đếm theo ý định và phân trang ngay trong SQLite.
    // Trước đây tải hết mọi dòng khớp vào JS (Kho gốc = 117 nghìn dòng, 30 ngày = 44 nghìn) rồi mới lọc → /api/posts mất 1–3 giây trên máy.
    if (!needText) return this._queryFast(o, where, args, order, s, orderArgs);
    if (this.search?.ready) {
      try {
        const match = this.search.match(q, keywords);
        if (match) {
          where.push('rowid IN (SELECT rowid FROM radar_search WHERE radar_search MATCH ?)');
          args.push(match);
          // SQLite duyệt chỉ mục thời gian theo chiều ngược. Giữ thứ tự rowid khi cùng giờ.
          if (order === 'COALESCE(postedApprox, capturedAt)' && (!status || status==='all' || status==='new' || status==='notrash')) order += ' DESC, rowid';
          if (!String(keywords || '').trim()) return this._queryFast(o, where, args, order, s, orderArgs);
        }
      } catch {
        this.search = null;
        return this._posts(o);
      }
    }
    let rows = this.db.prepare(`SELECT ${cols} FROM posts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} DESC`).all(...args, ...orderArgs);   // v3.5: "Ưu tiên" = bài HCM được tính như đăng sớm hơn 12 giờ
    const dealers = this.dealerSet(s);
    const black = this.authorList('black'), manual = this.manualDealers();
    // v1.8.1: người TRÙNG TÊN với một Dealer nhưng khác mã (có thể là acc khác của dealer, cũng có thể là người khác trùng tên) → chỉ gắn nhãn, không tự ẩn
    const dNames = this.dealerNames();
    for (const r of rows) { r.dealer = dealers.has(r.akey) ? 1 : 0; r.dealerManual = manual.has(r.akey) ? 1 : 0; r.black = black.has(r.akey) ? 1 : 0; r.review = this.isReview(r, s) ? 1 : 0;
      r.dealerLike = !r.dealer && r.author && dNames.has(String(r.author).trim()) ? 1 : 0; }
    // Dealer & black list: ẩn ở Radar; bài đã đưa vào Kho tiềm năng thì vẫn giữ
    if ((o.stockOnly || (!includeDealer && status !== 'tiemnang' && status !== 'xong'))) rows = rows.filter(r => !r.dealer && !r.black);
    if (review === 'hide') rows = rows.filter(r => !r.review); else if (review === 'only') rows = rows.filter(r => r.review);
    const kws = String(keywords || '').split(/[,;\n]+/).map(k => C.strip(k).trim()).filter(Boolean);
    if (kws.length) rows = rows.filter(r => { const t = C.strip(r.text + ' ' + r.product); return kws.some(k => t.includes(k)); });
    if (q) { const qq = C.strip(q); rows = rows.filter(r => C.strip(r.text + ' ' + r.author + ' ' + r.product).includes(qq)); }
    // đếm theo ý định (cho các nút Tổng / Mua / Bán / Khác) rồi mới lọc theo nút đang chọn
    const byIntent = {}; for (const r of rows) byIntent[r.intent] = (byIntent[r.intent] || 0) + 1;
    const all = rows.length;
    if (pick.length) rows = rows.filter(r => pick.includes(r.intent));
    let page = rows.slice(offset, offset + limit);
    if (!needText && page.length) {
      const full = new Map(); const ids = page.map(r => r.id);
      for (let i = 0; i < ids.length; i += 400) { const part = ids.slice(i, i + 400); for (const f of this.db.prepare(`SELECT *, ${AKEY} akey FROM posts WHERE id IN (${part.map(() => '?').join(',')})`).all(...part)) full.set(f.id, f); }
      page = page.map(r => Object.assign(full.get(r.id) || {}, { dealer: r.dealer, dealerManual: r.dealerManual, black: r.black, review: r.review, dealerLike: r.dealerLike }));
    }
    return { total: rows.length, all, byIntent, rows: page };
  }

  _queryFast(o, where, args, order, s, orderArgs) {
    const { includeDealer = false, status = 'all', limit = 300, offset = 0, review = '', pick = [] } = o;
    const dealers = this.dealerSet(s), black = this.authorList('black'), manual = this.manualDealers();
    const w = [...where], a = [...args];
    if ((o.stockOnly || (!includeDealer && status !== 'tiemnang' && status !== 'xong'))) {
      const hide = [...new Set([...dealers, ...black])].filter(k => k != null);
      if (hide.length) { w.push(`(${AKEY} IS NULL OR ${AKEY} NOT IN (SELECT value FROM json_each(?)))`); a.push(JSON.stringify(hide)); }
    }
    const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const byIntent = {}; let all = 0;
    for (const r of this.db.prepare(`SELECT intent, COUNT(*) n FROM posts ${W} GROUP BY intent`).all(...a)) { byIntent[r.intent] = r.n; all += r.n; }
    if (review === 'only') return { total: 0, all: 0, byIntent: {}, rows: [] };   // isReview() luôn false từ v2.7 → không còn bài nào
    const pw = [...w], pa = [...a];
    if (pick.length) { pw.push(`intent IN (${pick.map(() => '?').join(',')})`); pa.push(...pick); }
    const total = pick.length ? pick.reduce((n, k) => n + (byIntent[k] || 0), 0) : all;
    if (!(limit > 0) || offset >= total) return { total, all, byIntent, rows: [] };
    const rows = this.db.prepare(`SELECT *, ${AKEY} akey FROM posts ${pw.length ? 'WHERE ' + pw.join(' AND ') : ''} ORDER BY ${order} DESC LIMIT ? OFFSET ?`).all(...pa, ...orderArgs, limit, offset);
    const dNames = this.dealerNames();
    for (const r of rows) { r.dealer = dealers.has(r.akey) ? 1 : 0; r.dealerManual = manual.has(r.akey) ? 1 : 0; r.black = black.has(r.akey) ? 1 : 0; r.review = 0;
      r.dealerLike = !r.dealer && r.author && dNames.has(String(r.author).trim()) ? 1 : 0; }
    return { total, all, byIntent, rows };
  }

  /* Bài dùng để thống kê: MUA/BÁN, bỏ Dealer, black list, bài LC Cues, bài trùng, bài "Cần xem lại" */
  _marketRows(days, extra = {}) {
    const s = this.getSettings();
    // tính cả bài em đã bỏ vào thùng rác: thùng rác = "không hợp với em", nhưng vẫn là nhu cầu thật trên thị trường
    const { where, args } = this._base({ days, intents: ['MUA', 'BAN'], status: 'all', ...extra });
    const all = this.db.prepare(`SELECT id, intent, confidence, source, brand, model, ptype, region, capturedAt, postedApprox, text, price, ${AKEY} akey FROM posts WHERE ${where.join(' AND ')}`).all(...args);
    const dealers = this.dealerSet(s), black = this.authorList('black');
    const hidden = { dealer: 0, black: 0, review: 0, noise: 0 };
    const rows = all.filter(r => {
      if (dealers.has(r.akey)) { hidden.dealer++; return false; }
      // v2.5: không phải thị trường gậy pool của em – tìm đối/kèo, cơ líp / 3C / carom, bàn – quần áo
      if (C.skipCatsOf(r.text, r.ptype || '', r.brand ? [r.brand] : []).some(c => c === 'doi' || c === 'lip' || c === 'khac')) { hidden.noise++; return false; }
      if (black.has(r.akey)) { hidden.black++; return false; }
      if (this.isReview(r, s)) { hidden.review++; return false; }
      return true;
    });
    return { rows, hidden };
  }

  /* Thị trường dạng CÂY: Hãng → Loại (Ngọn → mộc / carbon) → Model. Số ở mỗi cấp = cộng dồn các cấp con.
     minBan: ẩn dòng có ít hơn N bài ĐANG BÁN (gom vào 1 dòng "+ N mục nhỏ"). Đếm từ mktResetAt nếu em đã bấm "Đặt lại về 0". */
  stats(days = 7, ptype = '', region = '', minBan = null) {
    const st = this.getSettings();
    if (minBan === null || minBan === undefined || minBan === '') minBan = st.mktMinBan;
    minBan = Math.max(0, Number(minBan) || 0);
    const { rows, hidden } = this._marketRows(days, { ptype, region });   // v2.7: bỏ "Đặt lại về 0" – cây và ô số cùng đếm như nhau
    const root = { name: 'Tất cả', MUA: 0, BAN: 0, kids: new Map() };
    const node = (parent, name) => { let n = parent.kids.get(name); if (!n) { n = { name, MUA: 0, BAN: 0, kids: new Map() }; parent.kids.set(name, n); } return n; };
    let noBrand = 0;
    for (const r of rows) {
      root[r.intent]++;
      const g = C.catGroup(r.ptype) || UNK.type;
      if (!r.brand) { noBrand++; continue; }
      const path = [r.brand, g];
      if (g === 'Ngọn') path.push(r.ptype === 'Ngọn' ? UNK.ngon : r.ptype);
      path.push(r.model || UNK.model);
      let n = root;
      for (const name of path) { n = node(n, name); n[r.intent]++; }
    }
    let hiddenRows = 0;
    const fin = n => {
      let kids = [...n.kids.values()].map(fin).sort((a, b) => (a.name.startsWith('(') - b.name.startsWith('(')) || b.BAN - a.BAN || b.MUA - a.MUA);
      if (minBan > 0) {
        // Chỉ gộp dòng ít bài bán và chưa có ai tìm mua.
        const onlySales = k => k.BAN < minBan && !k.MUA;
        const small = kids.filter(onlySales);
        if (small.length) {
          kids = kids.filter(k => !onlySales(k));
          hiddenRows += small.length;
          const sum = small.reduce((a, k) => ({ MUA: a.MUA + k.MUA, BAN: a.BAN + k.BAN }), { MUA: 0, BAN: 0 });
          kids.push({ name: `+ ${small.length} mục chỉ có bài bán (< ${minBan}), chưa ai tìm`, small: true, MUA: sum.MUA, BAN: sum.BAN, total: sum.MUA + sum.BAN,
            pctMua: Math.round(sum.MUA / Math.max(1, sum.MUA + sum.BAN) * 100), kids: [], names: small.map(k => `${k.name} (${k.MUA}/${k.BAN})`).slice(0, 40) });
        }
      }
      return { name: n.name, MUA: n.MUA, BAN: n.BAN, total: n.MUA + n.BAN, pctMua: Math.round(n.MUA / Math.max(1, n.MUA + n.BAN) * 100), kids };
    };
    const tree = fin(root).kids.filter(k => !k.name.startsWith('('));
    const known = this.cdict().known;
    const freq = {};
    for (const r of rows) {
      const toks = new Set(C.strip(r.text).match(/\b(?=[a-z0-9.\-]*\d)(?=[a-z0-9.\-]*[a-z])[a-z0-9.\-]{2,10}\b/g) || []);
      for (const t of toks) if (!known.has(t) && !/^\d+(tr|m|k|x\d+|cm|mm|g|gr|oz|h|p|d|đ|mx|trx|cu|ty|c|xx+|xm|xtr|x+|tr?x+|m\d|k\d)?\d*$/.test(t)
        && !/^(\d+x\d+|x\d+|q\d{1,2}|v\d|\d+x+\w?)$/.test(t)) freq[t] = (freq[t] || 0) + 1;
    }
    const newWords = Object.entries(freq).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([w, n]) => ({ w, n }));
    return { total: rows.length, MUA: root.MUA, BAN: root.BAN, noBrand, hidden, hiddenRows, minBan, resetAt: st.mktResetAt || 0, tree, newWords };
  }
  resetMarket(undo = false) { this.saveSettings({ mktResetAt: undo ? 0 : Date.now() }); return this.getSettings().mktResetAt; }

  /* Xu hướng (dashboard v1.4):
     A. thẻ số so với kỳ trước  B. bảng xếp hạng model + đường nhỏ theo ngày  C. bản đồ nhiệt Hãng × Loại */
  trend(days = 7, region = '', ptype = '') {
    const now = Date.now(), P = days * 86400e3;
    const { rows, hidden } = this._marketRows(days * 2 + 1, { region, ptype });
    const when = r => r.postedApprox || r.capturedAt;
    const cur = rows.filter(r => now - when(r) <= P), prev = rows.filter(r => now - when(r) > P && now - when(r) <= 2 * P);
    const firstT = this.db.prepare('SELECT MIN(capturedAt) t FROM posts').get().t || now;
    const prevComplete = now - 2 * P >= firstT - 86400e3; // kỳ trước đã có dữ liệu đủ chưa
    const kpi = (list) => {
      const k = { MUA: 0, BAN: 0, HCM: 0, KHAC: 0 };
      for (const r of list) { k[r.intent]++; if (r.intent === 'MUA' && r.region) k[r.region]++; }
      k.pct = Math.round(k.MUA / Math.max(1, k.MUA + k.BAN) * 100);
      return k;
    };
    // ngày trong kỳ (bỏ những ngày app chưa chạy)
    const daysArr = [];
    const firstDay = dayKey(firstT);
    for (let i = days - 1; i >= 0; i--) { const k = dayKey(now - i * 86400e3); if (k >= firstDay) daysArr.push(k); }
    const di = Object.fromEntries(daysArr.map((d, i) => [d, i]));
    // B. xếp hạng model
    const models = {};
    const M = (r) => { const k = r.brand + ' ' + r.model; return models[k] || (models[k] = { name: k, brand: r.brand, model: r.model, MUA: 0, BAN: 0, prevMUA: 0, prevBAN: 0, spark: daysArr.map(() => 0), pB: [], pM: [] }); };
    for (const r of cur) if (r.brand && r.model) { const m = M(r); m[r.intent]++;
      // v2.5: giá tham khảo – bài bán có ghi giá (chỉ bài nói 1 món: không có "+", "kèm", "combo") · ngân sách người mua (đọc cả 1đ5, 7 xị…)
      if (r.intent === 'BAN' && r.price >= 1e5 && r.price < 2e8 && !/(\+|kèm|kem|combo|\bvà\b)/i.test(String(r.text || '').slice(0, 200))) m.pB.push(r.price);
      if (r.intent === 'MUA') { const b = C.budgetOf(r.text) || (r.price >= 1e5 && r.price < 2e8 ? r.price : 0); if (b) m.pM.push(b); const i = di[dayKey(when(r))]; if (i !== undefined) m.spark[i]++; } }
    for (const r of prev) if (r.brand && r.model && models[r.brand + ' ' + r.model]) { const m = models[r.brand + ' ' + r.model]; m[r.intent === 'MUA' ? 'prevMUA' : 'prevBAN']++; }
    const med = a => { if (a.length < 3) return 0; const x = [...a].sort((p, q) => p - q); return x[Math.floor(x.length / 2)]; };   // < 3 bài có giá thì không đủ tin
    // món em đang có trong kho (Notion) theo hãng + model
    const cx = this.cdict(), stock = {};
    for (const it of this.itemsInStock()) { const pr = C.extractProduct(it.name, cx); if (pr.brand && pr.model) { const k = pr.brand + ' ' + pr.model; (stock[k] = stock[k] || []).push(it.name); } }
    const all = Object.values(models).map(m => ({ name: m.name, brand: m.brand, model: m.model, MUA: m.MUA, BAN: m.BAN, prevMUA: m.prevMUA, prevBAN: m.prevBAN, spark: m.spark,
      pct: Math.round(m.MUA / Math.max(1, m.MUA + m.BAN) * 100), priceBan: med(m.pB), nBan: m.pB.length, budget: med(m.pM), nBud: m.pM.length, stock: stock[m.name] || [] }));
    const ranking = [...all].sort((a, b) => b.MUA - a.MUA || b.pct - a.pct || b.BAN - a.BAN).slice(0, 30);
    // v2.5: khách tìm nhiều mà ít người bán → hàng dễ ra, đáng gom
    const scarce = all.filter(m => m.MUA >= 2 && m.BAN <= m.MUA).sort((a, b) => (b.MUA - b.BAN) - (a.MUA - a.BAN) || b.MUA - a.MUA).slice(0, 12);
    const mine = all.filter(m => m.stock.length).sort((a, b) => b.MUA - a.MUA);
    // C. bản đồ nhiệt Hãng × Loại
    const cols = ['Nguyên cây', 'Ngọn', 'Chuôi', 'Phá', 'Nhảy', 'Phá nhảy', 'Bao', 'Phụ kiện', UNK.type];
    const hm = {};
    for (const r of cur) {
      if (!r.brand) continue;
      const b = hm[r.brand] || (hm[r.brand] = { brand: r.brand, MUA: 0, BAN: 0, cells: Object.fromEntries(cols.map(c => [c, { MUA: 0, BAN: 0 }])) });
      b[r.intent]++;
      const category = C.catGroup(r.ptype);
      const cell = Object.hasOwn(b.cells, category) ? b.cells[category] : b.cells[UNK.type];
      cell[r.intent]++;
    }
    const heat = Object.values(hm).sort((a, b) => (b.MUA + b.BAN) - (a.MUA + a.BAN)).slice(0, 14);
    const usedCols = cols.filter(c => heat.some(b => b.cells[c].MUA + b.cells[c].BAN > 0));
    return { days: daysArr, kpi: kpi(cur), prev: kpi(prev), prevComplete, ranking, scarce, mine, hidden, heat, cols: usedCols,
      dataDays: Math.max(1, Math.round((now - firstT) / 86400e3)) };
  }

  counts() {
    const s = this.getSettings();
    const c = this.db.prepare(`SELECT COUNT(*) total, SUM(dupOf IS NULL) uniq, SUM(link != '' AND dupOf IS NULL) withLink,
      SUM(capturedAt > ?) today, SUM(status = 'tiemnang') tiemnang, SUM(intent IN ('OFF','SKIP') AND dupOf IS NULL) off,
      SUM(dupOf IS NULL AND own = 0 AND COALESCE(status,'') = '' AND source = 'rule' AND intent IN ('MUA','BAN') AND confidence < ?) review FROM posts`).get(Date.now() - 86400e3, s.reviewBelow);
    c.dealers = this.dealerSet(s).size;
    c.black = this.authorList('black').size;
    return c;
  }
  exportAll() { return this.db.prepare('SELECT * FROM posts ORDER BY capturedAt DESC, id DESC').all(); }
  importRows(rows) {
    if (!Array.isArray(rows)) throw Object.assign(new Error('Tệp JSON cần chứa danh sách bài.'), { http:400 });
    const cols = [
      'id', 'authorId', 'link', 'linkHow', 'groupId', 'groupName', 'author', 'text', 'images', 'thumb',
      'capturedAt', 'postedApprox', 'timeText', 'intent', 'confidence', 'source', 'evidence', 'sold',
      'product', 'ptype', 'brand', 'model', 'price', 'priceRaw', 'own', 'dupOf', 'seen', 'groupsSeen',
      'aiTried', 'cut', 'off', 'status', 'statusAt', 'note', 'region', 'anon', 'hn', 'origin', 'aiBy',
      'akey', 'cmtAt', 'cmtN', 'cmtCnt', 'copyOf'
    ];
    const insert = this.db.prepare(`INSERT INTO posts (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
      ON CONFLICT(id) DO NOTHING`);
    let n = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [index, r] of rows.entries()) {
        const invalid = () => Object.assign(new Error(`Dữ liệu bài thứ ${index + 1} trong tệp JSON không hợp lệ.`), { http:400 });
        if (!r?.id || typeof r.text !== 'string') throw invalid();
        const row = {
          authorId:'', off:'', status:'', note:'', origin:'nhom', aiBy:'', copyOf:'', own:0, seen:1,
          aiTried:0, cut:0, cmtAt:0, cmtN:0, cmtCnt:-1, ...r
        };
        if (row.groupsSeen) {
          let groups;
          try { groups = JSON.parse(row.groupsSeen); } catch { throw invalid(); }
          if (!Array.isArray(groups)) throw invalid();
        }
        if (cols.some(key => row[key] != null && typeof row[key] === 'object')) throw invalid();
        row.akey ||= akeyOf(row);
        row.anon ??= Number(C.isAnonName(row.author));
        row.hn ??= Number(C.isHN(row.text, row.groupName));
        row.region ??= C.extractRegion(row.text, row.groupName);
        const values = cols.map(key => typeof row[key] === 'boolean' ? Number(row[key]) : row[key] ?? null);
        n += insert.run(...values).changes;
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    if (n) {
      this._ds = this._tw = null;
      this._di = this._dw = this._sh = null;
    }
    return n;
  }
  reclassifyAll({ keepAI = false, compiled, beforeCommit } = {}) { // chạy lại luật + cây sản phẩm + khu vực + sửa tên người đăng; giữ nhãn em tự sửa (và nhãn AI nếu keepAI); người đăng giải đấu → black list
    const rows = this.db.prepare(`SELECT id, text, images, source, author, authorId, own, groupId, groupName, anon, origin FROM posts`).all();
    const lost = new Set(this.db.prepare('SELECT id FROM groups WHERE removed = ?').all(Topic.REASON).map(r => r.id));
    const gids = new Set(this.db.prepare('SELECT id FROM groups').all().map(r => r.id).filter(id => !lost.has(id)));
    const up = this.db.prepare('UPDATE posts SET intent = ?, confidence = ?, evidence = ?, off = ?, product = ?, ptype = ?, brand = ?, model = ?, region = ?, author = ?, anon = ?, source = \'rule\', aiTried = 0 WHERE id = ?');
    const upP = this.db.prepare('UPDATE posts SET product = ?, ptype = ?, brand = ?, model = ?, region = ?, author = ?, anon = ? WHERE id = ?');
    this._gn = null;
    if (!compiled) this._cdict = null;
    const gn = this.groupNames();
    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        const pr = C.extractProduct(r.text, compiled || this.cdict());
        const author = C.cleanAuthor(r.author, r.text, gn);
        const anon = r.anon || C.isAnonName(author) ? 1 : 0;
        const region = C.extractRegion(r.text, r.groupName);
        if (r.source === 'em_sua' || (keepAI && r.source === 'ai')) { upP.run(pr.name, pr.type, pr.brand, pr.model, region, author, anon, r.id); continue; }
        let c = C.classify(r.text, r.images, pr);
        if ((r.origin === 'canhan' || lost.has(r.groupId)) && !['OFF', 'SKIP'].includes(c.intent) && !(r.groupId && gids.has(r.groupId)) && !C.cueRelevant(r.text, pr))
          c = { intent: 'OFF', confidence: 0.8, evidence: ['trang cá nhân: không nói về gậy bi-a'], sold: false, off: 'ngoai' };
        up.run(c.intent, c.confidence, JSON.stringify(c.evidence), c.off || '', pr.name, pr.type, pr.brand, pr.model, region, author, anon, r.id);
        Refresh.blockOrganizer(this, c, akeyOf({ id: r.id, authorId: r.authorId, author }), author, r.own);
      }
      beforeCommit?.();
      this.db.exec('COMMIT');
    } catch (e) {
      if (this.db.isTransaction !== false) this.db.exec('ROLLBACK');
      throw e;
    }
    this._ds = this._dn = this._tw = this._di = null;
    return rows.length;
  }
  accuracy() { // đo độ chính xác: so nhãn em sửa với kết quả luật
    const rows = this.db.prepare('SELECT text, images, intent FROM posts WHERE source = \'em_sua\'').all();
    let ok = 0; const wrong = [];
    const same = (a, b) => a === b || (HIDDEN.includes(a) && HIDDEN.includes(b));
    for (const r of rows) {
      const c = C.classify(r.text, r.images, C.extractProduct(r.text, this.cdict()));
      if (same(c.intent, r.intent)) ok++; else if (wrong.length < 30) wrong.push({ text: r.text.slice(0, 120), em: r.intent, luat: c.intent });
    }
    return { labeled: rows.length, correct: ok, pct: rows.length ? Math.round(ok / rows.length * 100) : null, wrong };
  }
}
module.exports = { DB, DEFAULT_SETTINGS, DATA_DIR, akeyOf };
