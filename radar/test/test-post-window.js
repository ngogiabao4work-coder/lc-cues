'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./recovery-fixture');

const at = (h, m) => new Date(2026, 11, 20, h, m).getTime();

// Phiên bắt đầu trễ hoặc chạy chậm: mỗi nhóm mất `step` phút.
async function runPlan(t, { start, planned = start, step, window }) {
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const f = fixture(t);
  f.db.saveSettings({ postWindow: window });
  const p = f.plan(f.job());
  f.x.prepare('UPDATE pplan SET at=? WHERE id=?').run(planned, p.id);
  f.ba.gapBetween = async () => t.mock.timers.setTime(Date.now() + step * 60e3);
  await f.ba.execPlan(p.id);
  return { sent: f.sent.length, plan: f.x.prepare('SELECT status,msg,done FROM pplan WHERE id=?').get(p.id),
    run: f.x.prepare('SELECT status,msg,ok FROM prun').get() };
}

test('phiên tự xếp dừng khi hết khung giờ đăng', async t => {
  const r = await runPlan(t, { start: at(21, 50), step: 8, window: ['06:00', '22:00'] });
  assert.equal(r.sent, 2);
  assert.deepEqual({ ...r.plan }, { status: 'bo', msg: 'Đã hết khung giờ đăng', done: 2 });
  assert.deepEqual({ ...r.run }, { status: 'dung', msg: 'Đã hết khung giờ đăng', ok: 2 });
});

test('phiên tự xếp không chạy tiếp qua nửa đêm', async t => {
  const r = await runPlan(t, { start: at(23, 50), step: 15, window: ['06:00', '23:59'] });
  assert.equal(r.sent, 1);
});

test('phiên Long tự dời ra ngoài khung giờ vẫn chạy đủ', async t => {
  const r = await runPlan(t, { start: at(22, 30), step: 8, window: ['06:00', '22:00'] });
  assert.equal(r.sent, 3);
  assert.equal(r.plan.status, 'xong');
});
