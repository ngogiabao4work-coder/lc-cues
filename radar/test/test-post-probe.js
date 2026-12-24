'use strict';
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-probe-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const probe = require('../src/post-probe'), health = require('../src/acc-health');
const { ready } = require('../src/update-resume');
const H = 3600000, DAY = 24 * H;
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

// Hai ngày trước acc bị hạn chế, bây giờ là 20h: chắc chắn đã qua giờ dò trong nửa đầu ngày.
function fixture(t, { kind = 'facebook', stoppedAgo = 2 * DAY, result = { status: 'cho_duyet' } } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 20, 20).getTime() - stoppedAgo });
  const db = new DB(':memory:'), eng = new PostEngine(db, { recover: false }), st = eng.store, x = st.x;
  clearInterval(eng.timer);
  t.after(() => x.close());
  db.saveSettings({ postAuto: true, postSkipDead: false, postWindow: ['06:00', '23:59'], postImgVary: false });
  db.upsertItems([{ id: 'm1', name: 'Món thử', price: 2000000, status: 'Còn hàng' }], { replace: true });
  const list = st.saveList({ name: 'Nhóm', groups: ['g1', 'g2'].map(gid => ({ gid, name: 'Nhóm ' + gid, url: 'https://www.facebook.com/groups/' + gid })) });
  const jobId = st.saveJob({ itemId: 'm1', title: 'Món thử', acc: 'ba', captions: { ba: 'Bán món thử' }, lists: [list], groupMode: 'list', timeMode: 'auto' });
  st.onWarn('ba', { kind, text: 'Tài khoản bị hạn chế', until: Date.now() + 5 * DAY });
  t.mock.timers.tick(stoppedAgo);
  const r = eng.runner('ba'), sent = [];
  r.launch = async () => {};
  r.pump = () => {};
  r.postOne = async (j, g, o) => {
    assert.equal(r.postingIssue(st.job(j.id), o), '', 'lượt dò được qua chữ đang nghỉ');
    assert.equal(r.postingIssue(st.job(j.id), { scheduled: true }), 'Tài khoản đang tạm nghỉ', 'lượt thường vẫn bị chặn');
    sent.push(g.gid);
    if (result.throw) throw Object.assign(new Error('Bạn tạm thời bị chặn'), { blocked: true });
    let publicationId = 0;
    if (result.status !== 'loi') {
      publicationId = Number(x.prepare("INSERT INTO ppost (jobId,itemId,acc,gid,groupName,status,link,postedAt,confirmedAt) VALUES (?,?,'ba',?,?,?,?,?,?)")
        .run(j.id, 'm1', g.gid, g.name, result.status, result.link || '', Date.now(), result.link ? Date.now() : 0).lastInsertRowid);
    }
    st.log({ runId: o.runId, jobId: j.id, acc: 'ba', gid: g.gid, status: result.status, msg: result.msg || '', publicationId });
    return result;
  };
  const step = () => probe.tick(eng, r, st.settings(), Date.now());
  const go = async () => { r.nextProbe = 0; step(); const it = r.queue.shift(); if (it?.kind === 'probe') await probe.run(r); return it; };
  const row = () => probe.last(x, 'ba');
  return { t, db, eng, st, x, r, sent, step, go, row, jobId, view: () => probe.report(st).accounts.find(a => a.acc === 'ba').probe };
}

test('acc bị hạn chế: mỗi ngày đúng một bài, chưa rõ kết quả thì chưa gửi thêm', async t => {
  const f = fixture(t);
  assert.equal((await f.go()).kind, 'probe');
  assert.equal(f.sent.length, 1);
  assert.equal(f.x.prepare('SELECT kind, pending, status FROM prun').get().kind, 'do');
  assert.equal(await f.go(), undefined, 'cùng ngày không gửi thêm');
  t.mock.timers.tick(3 * H - 60e3);
  assert.equal(await f.go(), undefined);
  t.mock.timers.tick(2 * 60e3);
  assert.equal((await f.go())?.kind, 'review', 'đủ 3 giờ thì mở nhóm đối soát dù acc đang nghỉ');
  assert.equal(probe.waiting(f.x, 'ba', f.sent[0]), true);
  assert.equal(probe.waiting(f.x, 'ba', 'nhom-khac'), false);
  assert.equal(f.sent.length, 1);
});

test('bài dò lên được thì cho acc chạy lại, mức đăng vẫn là mức đã hạ', async t => {
  const f = fixture(t, { result: { status: 'cho_duyet' } }), cap = f.st.settings().ramp.ba.cap;
  await f.go();
  assert.equal(f.st.paused('ba'), true);
  f.x.prepare("UPDATE ppost SET status='ok', link='https://www.facebook.com/groups/g1/posts/9', confirmedAt=?").run(Date.now());
  assert.match(f.step(), /bài đã lên/);
  assert.equal(f.st.paused('ba'), false);
  assert.equal(f.st.settings().ramp.ba.cap, cap);
  assert.equal(f.row().result, 'len');
  assert.equal(f.view(), null);
});

test('một nhóm không nhận bài dò thì chưa kéo dài, hôm sau nhóm khác cũng vậy mới nghỉ tiếp', async t => {
  const f = fixture(t), until = f.st.settings().pausedUntil.ba;
  await f.go();
  f.x.prepare("UPDATE ppost SET status='tu_choi'").run();
  f.step();
  assert.equal(f.row().result, 'nhom');
  assert.equal(f.st.settings().pausedUntil.ba, until, 'một nhóm từ chối không làm acc nghỉ thêm');
  t.mock.timers.tick(f.view().next - Date.now() + 60e3);
  assert.equal((await f.go()).kind, 'probe');
  assert.notEqual(f.sent[1], f.sent[0], 'hôm sau thử nhóm khác');
  f.db.saveSettings({ postPausedUntil: { ba: Date.now() + H } });
  f.x.prepare("UPDATE ppost SET status='tu_choi'").run();
  f.step();
  assert.equal(f.row().result, 'chua');
  assert.ok(f.st.settings().pausedUntil.ba >= Date.now() + 36 * H);
  assert.equal(health.lastStop(f.x, 'ba').kind, 'facebook', 'ghi chép đăng dò không tính là một lần dừng mới');
  assert.match(f.view().last.result, /chua/);
  const next = f.view().next;
  assert.equal(new Date(next).getDate(), 22);
  t.mock.timers.tick(next - Date.now() + 60e3);
  assert.equal((await f.go()).kind, 'probe');
  assert.equal(f.sent.length, 3);
});

test('Facebook vẫn cảnh báo thì tính là chưa hết hạn chế', async t => {
  const f = fixture(t, { result: { throw: true } });
  await assert.rejects(f.go(), /tạm thời bị chặn/);
  assert.equal(f.row().result, 'chua');
  assert.equal(f.x.prepare('SELECT status FROM prun').get().status, 'chan');
  assert.equal(f.st.paused('ba'), true);
});

test('một nhóm không cho đăng thì không kéo dài giờ nghỉ của acc', async t => {
  const f = fixture(t, { result: { status: 'loi', msg: 'Không thấy ô "Bạn viết gì đi..."' } });
  const until = f.st.settings().pausedUntil.ba;
  await f.go();
  assert.equal(f.row().result, 'nhom');
  assert.equal(f.st.settings().pausedUntil.ba, until);
});

test('nhóm chưa rõ có duyệt bài hay không thì chờ duyệt lâu không bị tính là acc còn hạn chế', async t => {
  const f = fixture(t), until = f.st.settings().pausedUntil.ba;
  await f.go();
  t.mock.timers.tick(13 * H);
  f.x.prepare('UPDATE ppost SET reviewedAt = ?').run(Date.now());
  f.step();
  assert.equal(f.row().result, 'khong_ro');
  assert.equal(f.st.settings().pausedUntil.ba, until);
});

test('không dò khi cần đăng nhập, mới bị dừng hôm nay, đã tắt, hoặc em đã cho chạy lại', async t => {
  assert.equal(await fixture(t, { kind: 'login' }).go(), undefined);
  t.mock.timers.reset();
  assert.equal(await fixture(t, { stoppedAgo: 13 * H }).go(), undefined);
  t.mock.timers.reset();
  const f = fixture(t);
  f.db.saveSettings({ postProbe: false });
  assert.equal(await f.go(), undefined);
  assert.equal(probe.report(f.st).probeOn, false);
  f.db.saveSettings({ postProbe: true });
  f.st.unpause('ba');
  assert.equal(await f.go(), undefined);
});

test('em tự ghi hạn chế mới sau lúc dò thì bài dò cũ không làm acc chạy lại', async t => {
  const f = fixture(t);
  await f.go();
  t.mock.timers.tick(60e3);
  f.st.onWarn('ba', { kind: 'manual', text: 'Em ghi', until: Date.now() + 7 * DAY });
  f.x.prepare("UPDATE ppost SET status='ok', link='https://www.facebook.com/groups/g1/posts/9', confirmedAt=?").run(Date.now());
  assert.equal(f.step(), undefined);
  assert.equal(f.st.paused('ba'), true);
});

test('không dùng bài tổng, ký gửi, món đã bán để dò; ưu tiên nhóm bài hay lên', t => {
  const f = fixture(t), s = f.st.settings(), old = Date.now() - 2 * DAY;
  for (let i = 0; i < 3; i++) for (const [gid, live] of [['g1', false], ['g2', true]])
    f.x.prepare("INSERT INTO ppost (jobId,acc,gid,status,link,postedAt,confirmedAt) VALUES (99,'gb',?,?,?,?,?)")
      .run(gid, live ? 'ok' : 'khong_thay', live ? `https://www.facebook.com/groups/g2/posts/${i + 1}` : '', old, live ? old : 0);
  f.st._lr = null;
  assert.equal(probe.pick(f.st, 'ba', s, Date.now()).g.gid, 'g2');
  f.x.prepare("UPDATE pjob SET kind='kygui'").run();
  assert.equal(probe.pick(f.st, 'ba', s, Date.now()), null);
  f.x.prepare("UPDATE pjob SET kind=''").run();
  f.st.setSold(f.jobId, true);
  assert.equal(probe.pick(f.st, 'ba', s, Date.now()), null);
});

test('khởi động lại để cập nhật không vướng lượt dò đang xếp hàng', () => {
  assert.equal(ready({ runners: { ba: { queue: [{ kind: 'probe', id: 0 }] } } }), true);
});
