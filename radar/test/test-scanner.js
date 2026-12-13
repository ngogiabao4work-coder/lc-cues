'use strict';
/* Test bộ quét trên trang Facebook GIẢ LẬP (không vào Facebook thật).
   Chạy: LCR_TEST=1 node test/test-scanner.js   (cần playwright + chromium có sẵn) */
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-'));
process.env.LCR_PROFILE = path.join(tmp, 'profile');
const Module = require('module');
const origResolve = Module._resolveFilename; // dùng playwright có sẵn trong máy test
Module._resolveFilename = function (req, ...a) { if (req === 'playwright-core' && process.env.PW_PATH) req = process.env.PW_PATH; return origResolve.call(this, req, ...a); };
const { DB } = require('../src/db');
const { Scanner } = require('../src/scanner');

(async () => {
  const db = new DB(path.join(tmp, 't.db'));
  db.saveSettings({ mode: 'feed', speed: 5, maxPostsPerSource: 60, maxMinutesPerSource: 2, repeatEveryMinutes: 0, hideWindow: true });
  const sc = new Scanner(db);
  const html = fs.readFileSync(path.join(__dirname, 'mock-fb.html'), 'utf8');
  const origLaunch = sc.launch.bind(sc);
  sc.launch = async () => { await origLaunch(); await sc.ctx.route('https://www.facebook.com/**', r => r.request().resourceType() === 'document' ? r.fulfill({ body: html, contentType: 'text/html' })
    : /\/api\/graphql\//.test(r.request().url()) ? r.fulfill({ body: r.request().postData() || '', contentType: 'text/html' }) : r.abort()); await sc.ctx.route('https://scontent.xx.fbcdn.net/**', r => r.abort()); };
  sc.start();
  while (sc.status.running || !sc.status.startedAt) await new Promise(r => setTimeout(r, 500));
  const all = db.exportAll();
  const uniq = all.filter(r => !r.dupOf);
  const withLink = all.filter(r => r.link).length;
  console.log('Phiên:', sc.status.session, '| cảnh báo:', sc.status.alert || 'không');
  console.log(`Lưu ${all.length} dòng, ${uniq.length} bài không trùng, có link ${withLink}/${all.length}`);
  const by = {}; uniq.forEach(r => by[r.intent] = (by[r.intent] || 0) + 1); console.log('Ý định:', by);
  const ex = (a, t) => all.find(r => r.author === a && (!t || r.text.includes(t)));
  const checks = [
    ['bài có ảnh lấy link qua set=gm', ex('Tuấn Bida')?.linkHow === 'anh'],
    ['bài không ảnh lấy link qua gói dữ liệu', ex('Hùng Cơ')?.linkHow === 'gql'],
    ['bài không có trong gói dữ liệu → lấy qua React', ex('Phong')?.linkHow === 'react'],
    ['bài ẩn danh có link + đánh dấu ẩn danh', !!ex('DynamicLion1827')?.link && ex('DynamicLion1827')?.anon === 1],
    ['bài ẩn danh: khu vực HCM, sản phẩm Ngọn carbon', ex('DynamicLion1827')?.region === 'HCM' && ex('DynamicLion1827')?.ptype === 'Ngọn carbon'],
    ['giờ đăng chính xác từ gói dữ liệu', all.filter(r => r.author === 'Hùng Cơ').every(r => { const h = (Date.now() - r.postedApprox) / 3600e3; return r.postedApprox && Math.abs(h - Math.round(h)) < 0.2 && h > 0.5 && h < 5.5; })],
    ['link đúng dạng', /^https:\/\/www\.facebook\.com\/groups\/\d+\/posts\/\d+\/$/.test(ex('Hùng Cơ')?.link || '')],
    ['bấm Xem thêm lấy đủ chữ', (ex('Lan Cue')?.text || '').includes('Kamui')],
    ['không dính bình luận', !all.some(r => r.text.includes('ib giá sao'))],
    ['shop thu mua → SKIP', ex('Shop Cơ Sài Gòn')?.intent === 'SKIP'],
    ['bài LC Cues đánh dấu own', ex('Bá Long')?.own === 1],
    ['bài Tuấn đăng lại được gộp trùng', all.filter(r => r.author === 'Tuấn Bida' && r.dupOf).length >= 1],
    ['bài không có mốc giờ vẫn có link nhờ gói dữ liệu', !!ex('An')?.link],
    ['Hùng Cơ = MUA', ex('Hùng Cơ')?.intent === 'MUA'],
    ['Lan Cue = BAN (giao lưu không làm sai)', ex('Lan Cue')?.intent === 'BAN'],
    ['tên nhóm lấy được id', !!ex('Hùng Cơ')?.groupId],
    ['tác giả không bị lấy nhầm tên nhóm', !all.some(r => /^Nhóm /.test(r.author))],
    ['lấy được mã người đăng', ex('Hùng Cơ')?.authorId === '101'],
    ['không còn chữ Xem thêm/Ẩn bớt', !all.some(r => /(Xem thêm|Ẩn bớt)\s*$/.test(r.text))],
    ['tên không bị "Chỉ báo trạng thái online"', !all.some(r => /trạng thái online/i.test(r.author))],
    ['mốc giờ không lấy nhầm link ảnh/tin', !all.some(r => /xem tin|hình ảnh/i.test(r.timeText || ''))],
    ['bài giải đấu → KHÔNG LIÊN QUAN', ex('May Billiards')?.intent === 'OFF'],
    ['người đăng giải đấu vào black list', db.authorList('black').size >= 1]
  ];
  checks.push(['bài quảng cáo bị bỏ', !all.some(r => r.author === 'Shop Quảng Cáo')]);
  checks.push(['bài trang cá nhân có link dạng /posts/pfbid', /facebook\.com\/thaonguyen\.cue\/posts\/pfbid0Mock\d+/.test(ex('Thảo Nguyên')?.link || '')]);

  // ---- Chế độ TRANG CÁ NHÂN: lướt ~15 giây → F5 → lướt tiếp ----
  const db2 = new DB(path.join(tmp, 't2.db'));
  db2.saveSettings({ mode: 'home', homeMinutes: 0.25, speed: 5, hideWindow: true });
  const sc2 = new Scanner(db2);
  const launch2 = sc2.launch.bind(sc2);
  let docs = 0;
  sc2.launch = async () => { await launch2(); await sc2.ctx.route('https://www.facebook.com/**', r => r.request().resourceType() === 'document' ? (docs++, r.fulfill({ body: html, contentType: 'text/html' }))
    : /\/api\/graphql\//.test(r.request().url()) ? r.fulfill({ body: r.request().postData() || '', contentType: 'text/html' }) : r.abort()); };
  sc2.start();
  const t0 = Date.now();
  while (Date.now() - t0 < 45000 && !sc2.status.alert) await new Promise(r => setTimeout(r, 500));
  sc2.stop();
  while (sc2.status.running) await new Promise(r => setTimeout(r, 300));
  const all2 = db2.exportAll();
  console.log('Trang cá nhân: tải trang', docs, 'lần,', all2.length, 'bài');
  checks.push(['trang cá nhân: tự F5 (tải lại ≥ 2 lần)', docs >= 2]);
  checks.push(['trang cá nhân: bài lưu với nguồn "canhan"', all2.length > 0 && all2.every(r => r.origin === 'canhan')]);
  checks.push(['trang cá nhân: Radar lọc riêng được', db2.query({ origin: 'canhan' }).total > 0 && db2.query({ origin: 'nhom' }).total === 0]);

  let ok = 0; for (const [n, v] of checks) { console.log(v ? '✓' : '✗', n); if (v) ok++; }
  console.log(`${ok}/${checks.length} kiểm tra đạt`);
  process.exit(ok === checks.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
