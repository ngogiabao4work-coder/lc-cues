'use strict';
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-refused-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const refused = require('../src/post-refused'), limits = require('../src/acc-limits'), health = require('../src/acc-health');
const H = 3600000, DAY = 24 * H;
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

function shop(t) {
  const db = new DB(':memory:'), eng = new PostEngine(db, { recover: false }), st = eng.store, x = st.x;
  clearInterval(eng.timer);
  t.after(() => x.close());
  db.saveSettings({ postAuto: true, postSkipDead: false, postWindow: ['00:00', '23:59'] });
  db.upsertItems(['a', 'b', 'c'].map(id => ({ id, name: 'Gậy ' + id, price: 2000000, status: 'Còn hàng' })), { replace: true });
  const list = st.saveList({ name: 'Nhóm', groups: Array.from({ length: 12 }, (_, i) => ({ gid: 'g' + i, name: 'Nhóm ' + i, url: 'https://www.facebook.com/groups/g' + i })) });
  const job = (id, caption = 'Bán gậy ' + id) => st.saveJob({ itemId: id, title: 'Gậy ' + id, acc: 'ba', captions: { ba: caption }, lists: [list], groupMode: 'list', timeMode: 'auto' });
  let n = 1;
  const post = (jobId, gid, status, { acc = 'ba', ago = 2 * DAY, text = 'Bán gậy', reason = '' } = {}) => {
    const at = Date.now() - ago, live = status === 'ok';
    x.prepare('INSERT INTO ppost (jobId,acc,gid,groupName,status,link,text,postedAt,confirmedAt,reviewedAt,reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(jobId, acc, gid, 'Nhóm ' + gid, status, live ? `https://www.facebook.com/groups/${gid}/posts/${n++}` : '', text, at, live ? at + H : 0, at + 13 * H, reason);
  };
  const due = id => st.dueGroups(st.job(id), 'ba').length;
  return { db, eng, st, x, job, post, due, acc: id => limits.report(st).find(a => a.acc === id) };
}

test('một món bị 3 nhóm từ chối thì dừng riêng món đó, acc và món khác vẫn chạy', t => {
  const f = shop(t), bad = f.job('a', 'Bán gậy a\nLiên hệ: 0901 ' + '234 567 zalo.me/abc\nGiá {giá}'), good = f.job('b');
  for (let i = 0; i < 6; i++) f.post(good, 'g' + i, 'ok');
  for (let i = 0; i < 10; i++) f.post(good, 'g' + i, 'ok', { ago: 5 * DAY });
  f.post(bad, 'g1', 'tu_choi', { text: 'Bán gậy a\nLH 0901 ' + '234 567 zalo.me/abc', reason: 'Bài vi phạm quy định nhóm' });
  f.post(bad, 'g2', 'da_go');
  assert.deepEqual(refused.check(f.st), [], '2 nhóm thì chưa kết luận');
  f.post(bad, 'g2', 'tu_choi');
  assert.deepEqual(refused.check(f.st), [], 'một nhóm từ chối hai lần vẫn là một nhóm');
  f.post(bad, 'g3', 'tu_choi');
  assert.deepEqual(refused.check(f.st).map(j => [j.id, j.groups]), [[bad, 3]]);
  assert.deepEqual(refused.check(f.st), [], 'chỉ báo một lần');
  assert.equal(f.due(bad), 0);
  assert.ok(f.due(good) > 0);
  assert.equal(f.st.paused('ba'), false);
  assert.match(f.eng.runner('ba').postingIssue(f.st.job(bad), { scheduled: true }), /3 nhóm từ chối/);
  assert.equal(refused.total(f.st), 1);

  const [r] = refused.list(f.st);
  assert.deepEqual(r.suspects.map(s => s.label).sort(), ['Có link trong bài', 'Có số điện thoại']);
  assert.equal(r.suspects[0].share, 0);
  assert.equal(r.groups.find(g => g.gid === 'g1').reason, 'Bài vi phạm quy định nhóm');
  assert.equal(r.suggest.ba, 'Bán gậy a\nGiá {giá}');
  refused.apply(f.st, bad);
  assert.equal(f.st.job(bad).captions.ba, r.suggest.ba);
  assert.ok(f.due(bad) > 0);
  assert.equal(refused.total(f.st), 0);
  assert.deepEqual(refused.check(f.st), [], 'sửa rồi thì các lần từ chối cũ không tính nữa');
});

test('tự sửa bài hoặc bấm đăng tiếp thì món chạy lại và đếm lại từ đầu', t => {
  const f = shop(t), id = f.job('a');
  const block = () => { for (const g of ['g1', 'g2', 'g3']) f.post(id, g, 'tu_choi', { ago: 0 }); };
  block();
  const later = Date.now() + 60e3;
  assert.equal(refused.check(f.st, later).length, 1);
  assert.equal(refused.list(f.st)[0].suspects.length, 0);
  assert.throws(() => refused.apply(f.st, id), /Chưa có bản sửa/);
  f.x.prepare("UPDATE pjob SET captions = json_set(captions, '$.ba', 'Bài viết lại')").run();
  assert.ok(f.due(id) > 0, 'sửa xong đăng lại được ngay, không đợi lượt soát sau');
  assert.deepEqual(refused.check(f.st, later), []);
  f.x.prepare('UPDATE post_refused SET since = 0').run();
  assert.equal(refused.check(f.st, later).length, 1);
  refused.resume(f.st, id, later);
  assert.ok(f.due(id) > 0);
  assert.deepEqual(refused.check(f.st, later + 60e3), []);
});

test('bài lên nhiều nhóm hơn, hoặc món khác cũng bị từ chối, thì không đổ lỗi cho bài', t => {
  const f = shop(t), a = f.job('a'), b = f.job('b');
  for (const g of ['g1', 'g2', 'g3']) f.post(a, g, 'tu_choi');
  for (const g of ['g4', 'g5', 'g6', 'g7']) f.post(a, g, 'ok');
  assert.deepEqual(refused.check(f.st), []);
  f.x.prepare("DELETE FROM ppost WHERE status = 'ok'").run();
  for (const g of ['g5', 'g6']) f.post(b, g, 'tu_choi');
  f.post(b, 'g7', 'da_go');
  assert.deepEqual(refused.check(f.st), []);
});

test('chỉ một món bị từ chối trước khi gửi thì không phạt acc, hai món thì có', t => {
  const f = shop(t), a = f.job('a'), b = f.job('b'), msg = 'Nút Đăng không sáng';
  for (const gid of ['g1', 'g2', 'g3', 'g4', 'g5']) f.st.log({ acc: 'ba', gid, jobId: a, status: 'loi', msg });
  assert.equal(health.refusedText(f.x, 'ba'), '');
  assert.equal(refused.check(f.st).length, 1);
  f.st.log({ acc: 'ba', gid: 'g6', jobId: b, status: 'loi', msg });
  assert.match(health.refusedText(f.x, 'ba'), /4 nhóm khác nhau liền nhau không cho acc này đăng, ở 2 món/);
});

test('trong phiên, món vừa bị dừng thì chỉ bỏ món đó, các món sau vẫn đăng', async t => {
  const f = shop(t), ids = ['a', 'b', 'c'].map(id => f.job(id)), r = f.eng.runner('ba'), sent = [];
  r.launch = async () => {};
  r.gapBetween = async () => {};
  r.postOne = async j => { sent.push(j.id); return j.id === ids[0] ? { status: 'dung', msg: 'Giá món vừa đổi, lượt sau dùng giá mới' } : { status: 'ok' }; };
  f.db.saveSettings({ postShuffle: false });
  const now = new Date(), day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(v => String(v).padStart(2, '0')).join('-');
  const plan = Number(f.x.prepare("INSERT INTO pplan (acc, day, at, size, status, tasks) VALUES ('ba', ?, ?, 3, 'cho', ?)")
    .run(day, Date.now(), JSON.stringify(ids.map((jobId, i) => ({ jobId, gid: 'g' + i })))).lastInsertRowid);
  await r.execPlan(plan);
  assert.deepEqual(sent, ids);
  assert.deepEqual({ ...f.x.prepare('SELECT status, done FROM pplan WHERE id = ?').get(plan) }, { status: 'xong', done: 2 });
});

test('mức hạn chế: so số bài đáng ra lên với số bài thật sự lên', t => {
  const f = shop(t);
  assert.equal(f.acc('ba').level, 'few');
  // 5 nhóm: Gia Bảo lên 3/3 ở 4 nhóm. Nhóm g4 duyệt gắt, chỉ lên 1/4.
  for (let g = 0; g < 4; g++) for (let i = 0; i < 3; i++) f.post(9, 'g' + g, 'ok', { acc: 'gb' });
  for (let i = 0; i < 4; i++) f.post(9, 'g4', i ? 'tu_choi' : 'ok', { acc: 'gb' });
  // Bá Long gửi 2 bài mỗi nhóm: 4 nhóm đầu lên 2/8, nhóm duyệt gắt không lên.
  for (let g = 0; g < 4; g++) { f.post(9, 'g' + g, 'cho_duyet'); f.post(9, 'g' + g, g < 2 ? 'ok' : 'cho_duyet'); }
  f.post(9, 'g4', 'tu_choi'); f.post(9, 'g4', 'tu_choi');
  const ba = f.acc('ba');
  assert.deepEqual([ba.posts, ba.groups, ba.up, ba.expected], [10, 5, 2, 9]);   // 8 + 2 × 1/4 = 8,5
  assert.equal(ba.blocked, 76);
  assert.equal(ba.level, 'heavy');
  const gb = f.acc('gb');
  assert.equal(gb.level, 'ok');
  assert.equal(ba.pausedUntil, 0);

  f.st.onWarn('ba', { kind: 'manual', text: 'Em ghi', until: Date.now() + 3 * DAY });
  const rest = f.acc('ba');
  assert.equal(rest.blocked, 76, 'đang nghỉ vẫn giữ số đo tới lúc bị dừng');
  assert.equal(rest.byFacebook, true);
  assert.ok(rest.cap < rest.usual);
});
