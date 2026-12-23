'use strict';
/* Vòng quét khi Chrome sập / treo / bị đóng, chạy Chromium thật với trang Facebook giả (không vào Facebook). */
const hasBrowser = require('./has-browser');
const assert = require('node:assert/strict'), { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-recb-'));
Object.assign(process.env, { LCR_TEST: '1', LCR_HEADLESS: '1', LCR_DATA_DIR: tmp, LCR_PROFILE: path.join(tmp, 'profile') });
const { DB } = require('../src/db');
const { VISIT } = require('../src/scanner');
const { ScannerPool } = require('../src/pool');
const html = fs.readFileSync(path.join(__dirname, 'mock-fb.html'), 'utf8');
const skip = !hasBrowser();
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (ok, ms, what) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) assert.fail('Quá giờ chờ: ' + what); await wait(50); } return Date.now() - t0; };

/* bad(n, sc) chạy ngay sau khi trang của lượt mở thứ n (từ 1) đã hiện bài */
function setup(t, { groups = 4, bad = () => { }, fast = true, realLoop = false, settings = {} } = {}) {
  VISIT.clear();
  const db = new DB(':memory:');
  db.importGroups(Array.from({ length: groups }, (_, i) => ({ id: 'g' + (i + 1), name: 'Nhóm ' + (i + 1) })));
  db.saveSettings({ scanPreset: '', mode: 'groups', groupOrder: 'list', hotOn: false, speed: 5, maxPostsPerSource: 5, maxMinutesPerSource: 2, repeatEveryMinutes: 0,
    restMinMinutes: 0.01, restMaxMinutes: 0.01, hideWindow: true, accounts: [{ id: 'a1', name: 'Acc Một', enabled: true }], ...settings });
  const pool = new ScannerPool(db), sc = pool.get('a1');
  const seen = [], rests = []; let launches = 0;
  sc.hangMs = 1500;
  const sleep = sc.sleep.bind(sc), launch = sc.launch.bind(sc);
  if (fast) sc.sleep = s => { if (s > 20) rests.push(s); return sleep(Math.min(s, 0.3)); };
  sc.launch = async () => {
    const before = sc.ctx; await launch(); if (sc.ctx === before) return;
    launches++;
    if (!realLoop) sc.loop.busy = () => false;   // máy chạy test nặng không làm đổi kết quả
    await sc.ctx.route('**/*', async r => {
      const q = r.request();
      if (/\/api\/graphql\//.test(q.url())) return r.fulfill({ body: q.postData() || '', contentType: 'text/html' });
      if (q.resourceType() !== 'document') return r.abort();
      const n = seen.push(q.url().match(/groups\/(\w+)/)?.[1] || q.url());
      await r.fulfill({ body: html, contentType: 'text/html' });
      setTimeout(() => Promise.resolve(bad(n, sc)).catch(() => { }), 150);
    });
  };
  t.after(async () => { clearInterval(pool.timer); pool.stop(); await sc.closeBrowser(); await until(() => !sc.status.running, 15000, 'dừng hẳn'); db.db.close(); });
  const idle = () => !sc.status.running && !sc.startTimer;
  return { db, pool, sc, seen, rests, idle, get launches() { return launches; }, logs: () => db.logs(100).map(l => l.msg).join('\n') };
}
const cdp = async (sc, cmd) => { const c = await sc.ctx.newCDPSession(sc.page); await c.send(cmd).catch(() => { }); };
const kill = sc => cdp(sc, 'Browser.crash');            // tiến trình Chrome chết đột ngột
const closeByHand = sc => cdp(sc, 'Browser.close');     // như bấm X: đóng tab trước rồi Chrome tự tắt
const crashTab = sc => cdp(sc, 'Page.crash');
const freeze = (sc, url = '') => sc.page.evaluate(u => { if (u) history.replaceState(0, '', u); setTimeout(() => { for (;;); }, 20); }, url);

for (const [name, hurt, words] of [['Chrome chết', kill, 'Chrome bị sập'], ['tab sập', crashTab, 'Chrome bị sập'], ['trang treo', freeze, 'Trang Facebook bị treo']])
  test(name + ' giữa vòng: mở lại một lần, đi tiếp nhóm kế, hết vòng bình thường', { skip }, async t => {
    const h = setup(t, { bad: (n, sc) => n === 2 && hurt(sc) });
    h.pool.start();
    await until(h.idle, 60000, 'hết vòng');
    assert.deepEqual(h.seen, ['g1', 'g2', 'g3', 'g4'], h.logs());
    assert.equal(h.launches, 2); assert.deepEqual(h.rests, [60]);
    assert.equal(h.sc.status.alert, ''); assert.ok(h.logs().includes(words));
    assert.ok(h.sc.status.session.read >= 15);
  });

test('sập liên tục: mở lại 3 lần rồi dừng có cảnh báo; bấm Bắt đầu chạy lại được và xoá cảnh báo', { skip }, async t => {
  let broken = true;
  const h = setup(t, { groups: 6, bad: (n, sc) => broken && kill(sc) });
  h.pool.start();
  await until(h.idle, 60000, 'dừng vì quá lượt');
  assert.equal(h.launches, 4); assert.equal(h.seen.length, 4); assert.deepEqual(h.rests, [60, 180, 300]);
  assert.match(h.pool.status.alert, /quá 3 lần trong 1 giờ/); assert.equal(h.pool.status.alertChrome, true);
  broken = false; VISIT.clear();
  h.pool.start(); await until(() => h.sc.status.phase !== 'Đang chờ quét', 5000, 'bắt đầu lại');
  assert.equal(h.pool.status.alert, '');
  await until(h.idle, 60000, 'hết vòng'); assert.equal(h.seen.length, 10); assert.equal(h.pool.status.alert, '');
});

test('Long tự đóng cửa sổ Chrome: dừng, báo, không mở lại; Bắt đầu lại được', { skip }, async t => {
  const h = setup(t, { bad: (n, sc) => n === 2 && closeByHand(sc) });
  h.pool.start();
  await until(h.idle, 30000, 'dừng');
  assert.equal(h.launches, 1); assert.deepEqual(h.seen, ['g1', 'g2']);
  assert.match(h.pool.status.alert, /Cửa sổ Chrome đã bị đóng/);
  VISIT.clear(); h.pool.start(); await wait(300);
  await until(h.idle, 60000, 'hết vòng'); assert.equal(h.pool.status.alert, ''); assert.equal(h.seen.length, 6);
});

test('Long đóng cửa sổ đúng lúc app đang bận: vẫn không mở lại', { skip }, async t => {
  for (const ms of [30, 60, 200]) {
    const h = setup(t, { realLoop: true, bad: async (n, sc) => {
      if (n !== 2) return;
      const c = await sc.ctx.newCDPSession(sc.page); c.send('Browser.close').catch(() => { });
      await new Promise(r => setImmediate(r)); const t0 = performance.now(); while (performance.now() - t0 < ms);
    } });
    h.pool.start(); await until(h.idle, 30000, 'dừng');
    assert.equal(h.launches, 1, 'bận ' + ms + ' ms\n' + h.logs()); assert.match(h.pool.status.alert, /Chrome đã bị đóng/);
  }
});

test('Chrome chết lúc app rảnh: đo thật vẫn nhận ra là sập', { skip }, async t => {
  const h = setup(t, { realLoop: true }), got = [];
  for (let i = 0; i < 5 && !got.includes('sap'); i++) {   // máy test nghẽn thì được ra 'ngo', thử lại
    await h.sc.launch(); await wait(500); await kill(h.sc); await until(() => h.sc.lost, 5000, 'nhận ra Chrome chết'); await wait(50);
    got.push(h.sc.lost);
  }
  assert.ok(got.includes('sap'), got.join()); assert.ok(!got.includes('dong'), got.join());
});

test('trang xác minh của Facebook rồi treo: vẫn dừng hẳn, không mở lại', { skip }, async t => {
  const h = setup(t, { bad: (n, sc) => n === 2 && freeze(sc, '/checkpoint/1') });
  h.pool.start();
  await until(h.idle, 30000, 'dừng');
  assert.equal(h.launches, 1); assert.match(h.pool.status.alert, /xác minh|checkpoint/); assert.equal(h.pool.status.alertChrome, false);
});

test('Dừng và Tắt app có tác dụng ngay khi trang đang treo hoặc đang chờ mở lại', { skip }, async t => {
  const h = setup(t, { fast: false, bad: (n, sc) => (n === 1 || n === 3) && freeze(sc) });
  h.sc.hangMs = 60000;
  h.pool.start();
  await until(() => h.seen.length === 1, 20000, 'mở nhóm 1'); await wait(8000);   // qua đoạn chờ 3-5 giây, lệnh đang treo
  h.pool.stop();
  assert.ok(await until(h.idle, 8000, 'dừng khi treo') < 4000); assert.equal(h.pool.status.alert, '');
  // chờ mở lại
  VISIT.clear(); h.sc.hangMs = 1000;
  h.pool.start();
  await until(() => /mở lại sau/.test(h.sc.status.phase), 60000, 'chờ mở lại');
  const t0 = Date.now(); h.pool.stop(); await h.sc.closeBrowser();   // giống shutdown() của server
  assert.ok(Date.now() - t0 < 3000); assert.ok(await until(h.idle, 5000, 'dừng khi chờ') < 2000);
  await h.pool.openLogin('a1'); assert.equal(h.sc.status.browserOpen, true);
});

test('Trang cá nhân: Chrome chết thì mở lại và lướt tiếp', { skip }, async t => {
  const h = setup(t, { bad: (n, sc) => n === 1 && kill(sc), settings: { mode: 'home' } });
  h.pool.start();
  await until(() => h.seen.length >= 2 && h.sc.status.session.read > 0, 40000, 'lướt tiếp');
  assert.equal(h.launches, 2); assert.equal(h.sc.status.alert, '');
});
