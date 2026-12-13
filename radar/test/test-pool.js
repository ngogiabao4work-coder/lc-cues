'use strict';
/* Test v1.7: nhiều tài khoản quét CÙNG LÚC trên trang Facebook giả lập.
   Chạy: PW_PATH=<đường dẫn playwright-core> LCR_TEST=1 node test/test-pool.js */
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcrp-'));
process.env.LCR_PROFILE = path.join(tmp, 'profile');
const Module = require('module'); const origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { if (req === 'playwright-core' && process.env.PW_PATH) req = process.env.PW_PATH; return origResolve.call(this, req, ...a); };
const { DB } = require('../src/db');
const { ScannerPool } = require('../src/pool');
(async () => {
  const db = new DB(path.join(tmp, 't.db'));
  db.saveSettings({ browserRefreshMinutes: 0.005, mode: 'feed', speed: 5, maxPostsPerSource: 40, maxMinutesPerSource: 1, repeatEveryMinutes: 0, hideWindow: true,
    accounts: [{ id: 'a1', name: 'Eric', enabled: true }, { id: 'a2', name: 'Phụ', enabled: true, mode: 'feed', speed: 4 }, { id: 'a3', name: 'Chưa login', enabled: true }] });
  const pool = new ScannerPool(db);
  const html = fs.readFileSync(path.join(__dirname, 'mock-fb.html'), 'utf8');
  for (const sc of pool.all()) {
    const l0 = sc.launch.bind(sc);
    sc.launch = async () => { await l0(); await sc.ctx.route('https://www.facebook.com/**', r => {
      const u = r.request().url();
      if (r.request().resourceType() === 'document') {
        if (/\/login\//.test(u)) return r.fulfill({ body: '<html>login</html>', contentType: 'text/html' });
        if (sc.acc.id === 'a3') return r.fulfill({ body: "<script>location.replace('/login/')</script>", contentType: 'text/html' });
        return r.fulfill({ body: html, contentType: 'text/html' });
      }
      return /\/api\/graphql\//.test(u) ? r.fulfill({ body: r.request().postData() || '', contentType: 'text/html' }) : r.abort(); });
    await sc.ctx.route('https://scontent.xx.fbcdn.net/**', r => r.abort()); };
  }
  pool.start();
  const t0 = Date.now(); let sawBoth = false;
  while (Date.now() - t0 < 110000) {
    await new Promise(r => setTimeout(r, 400));
    const st = pool.status;
    if (st.accounts.filter(a => a.running).length >= 2) sawBoth = true;
    if (!st.running && Date.now() - t0 > 3000) break;
  }
  const st = pool.status, byId = Object.fromEntries(st.accounts.map(a => [a.id, a]));
  const all = db.exportAll();
  console.log('Gộp:', { running: st.running, alert: st.alert, read: st.session.read, new: st.session.new });
  console.log('a1', byId.a1.session.read, 'a2', byId.a2.session.read, 'a3 alert:', byId.a3.alert);
  const dirs = fs.readdirSync(tmp);
  const checks = [
    ['2 tài khoản chạy cùng lúc', sawBoth],
    ['acc 1 đọc được bài', byId.a1.session.read > 0],
    ['acc 2 đọc được bài', byId.a2.session.read > 0],
    ['acc chưa đăng nhập: chỉ acc đó báo cảnh báo', /đăng nhập/i.test(byId.a3.alert) && !byId.a1.alert && !byId.a2.alert],
    ['status gộp cộng đúng số bài đọc', st.session.read === byId.a1.session.read + byId.a2.session.read + byId.a3.session.read],
    ['thư mục đăng nhập riêng từng acc', dirs.includes('profile') && dirs.includes('profile-profile-a2')],
    ['2 acc quét cùng bài → kho không nhân đôi (khóa chống trùng)', new Set(all.map(r => r.id)).size === all.length],
    ['nhật ký có tên tài khoản', db.logs(200).some(l => /^\[Phụ\] /.test(l.msg))],
    ['dừng xong thì không còn tài khoản chạy', !st.running],
    ['v1.8: thống kê theo acc có số đọc', (() => { const sc = db.accScores(1, pool.accounts()).rows; return sc.find(x => x.id === 'a1').read > 0 && sc.find(x => x.id === 'a2').read > 0; })()],
    ['v1.8: dọn kho chạy không lỗi', (() => { try { db.cleanup(true); return true; } catch (e) { console.log(e); return false; } })()]
  ];
  let ok = 0; for (const [n, v] of checks) { console.log(v ? '✓' : '✗', n); if (v) ok++; }
  console.log(`${ok}/${checks.length} kiểm tra đạt`);
  process.exit(ok === checks.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
