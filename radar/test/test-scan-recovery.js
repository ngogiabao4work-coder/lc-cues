'use strict';
// Vòng quét gặp Chrome sập / treo: luật mở lại, giới hạn giờ, nút Dừng (không cần trình duyệt; phần Chromium thật ở test-scan-recovery-browser.js)
const assert = require('node:assert/strict'), { test } = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-rec-'));
const { DB } = require('../src/db');
const { Scanner, VISIT } = require('../src/scanner');
const R = require('../src/scan-recovery');
const never = () => new Promise(() => { });
const wait = ms => new Promise(r => setTimeout(r, ms));
const MIN = 60e3, T = 1e12;

test('mở lại tối đa 3 lần trong 1 giờ, nghỉ lâu dần; qua 1 giờ thì có lượt lại', () => {
  const at = [T, T + 5 * MIN, T + 20 * MIN];
  assert.deepEqual(R.nextReopen([], T), { ok: true, recent: [], restSec: 60 });
  assert.equal(R.nextReopen(at.slice(0, 1), T + MIN).restSec, 180);
  assert.equal(R.nextReopen(at.slice(0, 2), T + 6 * MIN).restSec, 300);
  assert.equal(R.nextReopen(at, T + 59 * MIN).ok, false);
  const later = R.nextReopen(at, T + 60 * MIN);
  assert.equal(later.ok, true); assert.deepEqual(later.recent, at.slice(1));
});

test('limit: xong thì trả kết quả, treo thì báo hang, bấm dừng thì thôi ngay, lỗi tới trễ không rơi ra ngoài', async () => {
  const stray = []; const onStray = e => stray.push(e);
  process.on('unhandledRejection', onStray);
  assert.equal(await R.limit(async () => 7, 1000), 7);
  await assert.rejects(R.limit(() => { throw Error('hỏng'); }, 1000), /hỏng/);
  await assert.rejects(R.limit(never, 200), { hang: true });
  await assert.rejects(R.limit(() => wait(150).then(() => { throw Error('trễ'); }), 100), { hang: true });
  let stop = false; setTimeout(() => { stop = true; }, 50);
  const t0 = performance.now();
  await assert.rejects(R.limit(never, 60e3, () => stop), { stopped: true });
  assert.ok(performance.now() - t0 < 1500);
  await wait(200);
  process.off('unhandledRejection', onStray);
  assert.deepEqual(stray, []);
});

function fake(sc, busy = false) {
  const page = Object.assign(new EventEmitter(), { url: () => 'https://www.facebook.com/groups/a' });
  const ctx = Object.assign(new EventEmitter(), { closed: 0, close: async () => { ctx.closed++; } });
  sc.ctx = ctx; sc.page = page; sc.lost = '';
  R.watchContext(sc, ctx); sc.loop.stop(); sc.loop.busy = () => busy; R.watchPage(sc, page);
  return { page, ctx };
}
const make = () => { const db = new DB(':memory:'); return { db, sc: new Scanner(db, { id: 'a1', name: 'Acc Một', mode: 'groups' }) }; };

test('phân biệt Chrome sập, tab sập, Long đóng cửa sổ, app tự đóng', async () => {
  const { sc } = make();
  let f = fake(sc);
  f.page.emit('close'); setImmediate(() => f.ctx.emit('close')); await wait(20);
  assert.equal(sc.lost, 'sap'); assert.equal(sc.page, null);
  f = fake(sc);
  f.page.emit('close'); await wait(20); f.ctx.emit('close');
  assert.equal(sc.lost, 'dong');
  f = fake(sc); f.page.emit('close'); await wait(20);
  assert.equal(sc.lost, 'dong', 'đóng riêng tab đang quét');
  f = fake(sc); f.page.emit('crash'); assert.equal(sc.lost, 'sap');
  f = fake(sc); const old = f.page; sc.page = new EventEmitter(); old.emit('close'); assert.equal(sc.lost, '', 'tab cũ khi làm mới');
  f = fake(sc); await sc.closeBrowser(); f.page.emit('close'); f.ctx.emit('close');
  assert.equal(sc.lost, ''); assert.equal(f.ctx.closed, 1);
});

test('tab và Chrome đóng cùng nhịp lúc app đang bận: không chắc thì dừng và báo, không mở lại', async () => {
  const { sc } = make();
  sc.launch = async () => assert.fail('không được mở lại');
  let f = fake(sc, true);
  f.page.emit('close'); setImmediate(() => f.ctx.emit('close')); await wait(20);
  assert.equal(sc.lost, 'ngo');
  await sc.rest(60);
  assert.equal(sc.status.alert, R.UNSURE); assert.match(R.UNSURE, /đóng hoặc bị sập/);
  sc.stopFlag = false;
  f = fake(sc, true); f.page.emit('crash'); f.page.emit('close'); f.ctx.emit('close');
  assert.equal(sc.lost, 'sap', 'Chrome báo rõ tab sập thì luôn là sập');
  f = fake(sc, true); f.page.emit('close'); await wait(20); f.ctx.emit('close');
  assert.equal(sc.lost, 'dong');
});

test('đo app bận: nghẽn 30 ms thì nhận ra, rảnh lại thì thôi; không giữ tiến trình sống', async () => {
  const loop = R.loopWatch();
  let calm = false;
  for (let i = 0; i < 50 && !calm; i++) { await wait(20); calm = !loop.busy(); }
  assert.ok(calm);
  const t0 = performance.now(); while (performance.now() - t0 < 30);
  assert.equal(loop.busy(), true); await new Promise(setImmediate); assert.equal(loop.busy(), true);
  calm = false; for (let i = 0; i < 50 && !calm; i++) { await wait(20); calm = !loop.busy(); }
  assert.ok(calm); loop.stop();
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', `require(${JSON.stringify(require.resolve('../src/scan-recovery'))}).loopWatch()`], { timeout: 20000 });
  assert.equal(r.status, 0);
});

test('mở lại lỗi cũng tính lượt; hết lượt thì dừng, có cảnh báo và Nhật ký; Bắt đầu lại xoá cảnh báo và tính lại từ đầu', async () => {
  const { db, sc } = make();
  const rests = []; let tries = 0;
  sc.sleep = async s => { rests.push(s); };
  sc.launch = async () => { tries++; throw Error('Không mở được Chrome'); };
  sc.lost = 'sap';
  await sc.recover();
  assert.equal(tries, 3); assert.deepEqual(rests.filter(s => s >= 1), [60, 180, 300]);
  assert.equal(sc.stopFlag, true); assert.equal(sc.status.alert, R.GAVE_UP);
  assert.ok(db.logs(50).some(l => l.level === 'alert' && l.msg.includes(R.GAVE_UP)));
  sc.run = async () => { assert.equal(sc.stopFlag, false); };
  sc.start();
  assert.equal(sc.status.alert, ''); assert.equal(sc.status.alertChrome, false); assert.deepEqual(sc.reopens, []);
  await wait(5);
  assert.equal(sc.status.running, false); assert.equal(sc.status.phase, 'Đang nghỉ');
});

test('Long tự đóng cửa sổ: dừng và báo, không mở lại', async () => {
  const { sc } = make();
  sc.launch = async () => assert.fail('không được mở lại');
  sc.lost = 'dong';
  await sc.rest(60);
  assert.equal(sc.status.alert, R.CLOSED); assert.equal(sc.stopFlag, true);
});

test('Dừng lúc đang chờ mở lại: thoát ngay, không mở, không cảnh báo', async () => {
  const { sc } = make();
  fake(sc);
  sc.launch = async () => assert.fail('không được mở lại');
  sc.lost = 'treo';
  setTimeout(() => sc.stop(), 500);
  const t0 = performance.now();
  await sc.rest(600);
  assert.ok(performance.now() - t0 < 2500); assert.equal(sc.status.alert, '');
});

test('Chrome sập trong lúc nghỉ: mở lại rồi vẫn nghỉ đủ nhịp', async () => {
  const { sc } = make();
  const sleep = sc.sleep.bind(sc);
  sc.sleep = s => sleep(Math.min(s, 0.3));
  let opened = 0; sc.launch = async () => { opened++; sc.lost = ''; };
  sc.lost = 'sap'; sc.status.phase = 'Nghỉ 1 phút';
  const t0 = Date.now();
  await sc.rest(2);
  assert.equal(opened, 1); assert.ok(Date.now() - t0 >= 2000); assert.equal(sc.status.phase, 'Nghỉ 1 phút');
});

test('trang treo giữa nhóm: không tính là nhóm không đọc được; treo ở trang xác minh vẫn là cảnh báo Facebook', async () => {
  const { db, sc } = make();
  db.importGroups([{ id: 'g1', name: 'Nhóm A' }]);
  sc.hangMs = 200; sc.sleep = async () => { };
  const src = { url: 'https://www.facebook.com/groups/g1', groupId: 'g1', name: 'Nhóm A' };
  const page = url => Object.assign(fake(sc).page, { goto: async () => { }, evaluate: never, mouse: { move: async () => { }, wheel: async () => { } }, url: () => url });
  for (let i = 0; i < 4; i++) { page(src.url); assert.equal(await sc.scanSource(src, sc.cfg()), ''); assert.equal(sc.lost, 'treo'); }
  assert.equal(require('../src/scan-skip').skippedGroups(db, 'a1').size, 0);
  assert.ok(!db.listGroups()[0].lastScanned);
  // đang đọc thì trang nhảy sang checkpoint rồi treo
  let url = src.url;
  Object.assign(page(src.url), { url: () => url, evaluate: async f => { if (f.name === 'inPageBlocked') return ''; url = 'https://www.facebook.com/checkpoint/1'; return never(); } });
  assert.match(await sc.scanSource(src, sc.cfg()), /xác minh/);
  VISIT.clear();
});

test('Chrome đơ không chịu đóng: closeBrowser không bắt chờ mãi, lần mở sau đợi Chrome cũ tắt hẳn', async t => {
  const { sc } = make();
  let done; const f = fake(sc);
  f.ctx.close = () => new Promise(ok => { done = ok; });
  t.mock.timers.enable({ apis: ['setInterval'] });
  const closing = sc.closeBrowser();
  t.mock.timers.tick(10e3); await closing;
  assert.ok(sc.closing); done(); await sc.closing; assert.equal(sc.closing, null);
});
