'use strict';
// Đối soát nền: chạy đúng qua tick() của app, trang Facebook được thay bằng kết quả giả.
const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../src/publication-review');
let answer;   // kết quả của từng lần mở nhóm: (gid, posts) => Map
review.readGroupStatuses = async (page, gid, posts) => ({ results: answer(gid, posts), complete: true });
const { fixture, until } = require('./recovery-fixture');
const MIN = 60e3, H = 60 * MIN, DAY = 24 * H;
const every = (posts, result) => new Map(posts.map(p => [p.id, { ...result }]));
const missing = (gid, posts) => every(posts, { note: 'Không thấy', notFound: true });

const accounts = [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }];
function setup(t) {
  const f = fixture(t), start = Date.now(), visits = [];
  f.db.saveSettings({ postAccounts: accounts });
  answer = missing;
  const prepare = e => {
    for (const a of accounts) {
      const r = e.runner(a.id);
      r.nextMaint = Infinity;
      r.launch = async () => { visits.push({ acc: a.id, at: Date.now() }); };
      const open = r.reviewGroup;
      r.reviewGroup = function (gid, o) { const n = visits.length; return open.call(this, gid, o).finally(() => { if (visits[n]) visits[n].gid = gid; }); };
    }
    return e;
  };
  prepare(f.e);
  const add = (gid, age, extra = {}) => Number(f.x.prepare(`INSERT INTO ppost (jobId,acc,gid,groupName,status,link,text,postedAt,nextReviewAt)
    VALUES (1,?,?,?,?,'',?,?,?)`).run(extra.acc || 'ba', gid, gid, extra.status || 'khong_ro', 'Bán cây ' + gid, start - age, extra.next || 0).lastInsertRowid);
  const row = id => f.x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  const run = async (ms, e = f.e) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      t.mock.timers.setTime(Date.now() + 30e3);
      await e.tick();
      await until(() => !Object.values(e.runners).some(r => r.busy));
    }
  };
  const line = (e = f.e) => require('../src/auto-review').statusLine(e);
  return { ...f, start, visits, add, row, run, line, prepare };
}

test('nhóm có bài tới hạn lâu nhất được kiểm trước, bài chưa đủ 3 tiếng thì chưa mở', async t => {
  const f = setup(t);
  f.add('moi', 4 * H); f.add('cu', 60 * H); f.add('giua', 20 * H); f.add('vua-gui', 1 * H);
  await f.run(45 * MIN);
  assert.deepEqual(f.visits.map(v => v.gid), ['cu', 'giua', 'moi']);
});

test('mức mỗi giờ tính theo nhóm đã mở: 6 nhóm một giờ, cách nhau ít nhất 8 phút', async t => {
  const f = setup(t);
  for (let i = 0; i < 15; i++) for (let k = 0; k < 5; k++) f.add('nhom-' + i, (30 - i) * H + k);
  // Radar vừa xác nhận nhiều bài: không mở Facebook nên không được trừ vào mức
  for (let i = 0; i < 8; i++) f.x.prepare("INSERT INTO ppost (acc,gid,status,link,postedAt,reviewedAt) VALUES ('ba',?,'ok','demo',?,?)").run('radar-' + i, f.start - 5 * H, f.start);
  await f.run(3 * H);
  assert.equal(new Set(f.visits.map(v => v.gid)).size, f.visits.length, 'mỗi nhóm một lần cho cả 5 bài');
  assert.ok(f.visits.length >= 14, 'chỉ mở được ' + f.visits.length);
  for (let i = 1; i < f.visits.length; i++) assert.ok(f.visits[i].at - f.visits[i - 1].at >= 8 * MIN);
  for (const v of f.visits) assert.ok(f.visits.filter(w => w.at > v.at - H && w.at <= v.at).length <= 6);
  f.db.saveSettings({ postReviewPerHour: 99 }); assert.equal(f.st.settings().reviewPerHour, 6);
  f.db.saveSettings({ postReviewPerHour: 2 });
  const before = f.visits.length;
  for (let i = 0; i < 5; i++) f.add('them-' + i, 90 * H);
  await f.run(2 * H);
  assert.ok(f.visits.length - before <= 4);
});

test('không thấy lần đầu thì đúng 3 tiếng sau kiểm lại, lần hai mới kết luận', async t => {
  const f = setup(t), id = f.add('g', 5 * H);
  await f.run(2.9 * H);
  assert.equal(f.visits.length, 1);
  assert.equal(f.row(id).reviewTries, 1);
  await f.run(0.3 * H);
  assert.equal(f.visits.length, 2);
  assert.ok(f.visits[1].at - f.visits[0].at >= 3 * H);
  assert.equal(f.row(id).status, 'khong_thay');
});

test('mở nhóm vì bài cũ: bài dưới 3 tiếng được xác nhận nếu thấy, không thấy thì chưa tính', async t => {
  const f = setup(t);
  f.add('g', 5 * H);
  const seen = f.add('g', 1 * H), unseen = f.add('g', 1 * H);
  answer = (gid, posts) => new Map(posts.map(p => [p.id, p.id === seen
    ? { status: 'ok', facebookId: '77', link: 'https://www.facebook.com/groups/g/posts/77', reason: 'Đã đăng' }
    : { note: 'Không thấy', notFound: true }]));
  await f.run(5 * MIN);
  assert.equal(f.row(seen).status, 'ok');
  assert.equal(f.row(unseen).reviewTries, 0);
  assert.equal(f.row(unseen).status, 'khong_ro');
  await f.run(2 * H);
  assert.equal(f.row(unseen).reviewTries, 1);
  assert.ok(f.row(unseen).reviewTriedAt >= f.row(unseen).postedAt + 3 * H);
});

test('một nhóm mở mãi không được không chặn nhóm khác', async t => {
  const f = setup(t);
  f.add('hong', 60 * H);
  for (let i = 0; i < 4; i++) f.add('tot-' + i, 10 * H + i);
  answer = (gid, posts) => { if (gid === 'hong') throw Error('mạng lỗi'); return missing(gid, posts); };
  await f.run(1.5 * H);
  assert.equal(f.visits.length, 5);
  assert.equal(f.visits.filter(v => v.gid === 'hong').length, 1);
});

test('mở lại app: hàng chờ còn đủ, vẫn giữ khoảng nghỉ và mức mỗi giờ', async t => {
  const f = setup(t);
  f.add('a', 60 * H); f.add('b', 50 * H);
  await f.run(1 * MIN);
  assert.deepEqual(f.visits.map(v => v.gid), ['a']);
  f.x.close();
  const next = f.boot();
  f.prepare(next.e);
  await f.run(7 * MIN, next.e);
  assert.equal(f.visits.length, 1);
  await f.run(6 * MIN, next.e);
  assert.deepEqual(f.visits.map(v => v.gid), ['a', 'b']);
});

test('dòng trạng thái nói đúng việc đang chờ', async t => {
  const f = setup(t);
  assert.equal(f.line(), 'không còn nhóm nào chờ');
  f.add('a', 5 * H); f.add('a', 4 * H); f.add('b', 1 * H);
  assert.equal(f.line(), 'còn 2 nhóm chờ, sắp kiểm tra nhóm kế');
  await f.run(1 * MIN);
  f.ba.nextReview = Date.now() + 10 * MIN;
  assert.equal(f.line(), 'còn 2 nhóm chờ, lượt kế khoảng 14:00');
  f.ba.queue.push({ kind: 'plan', id: 1 });
  assert.equal(f.line(), 'còn 2 nhóm chờ, Bá Long đang đăng');
  f.add('c', 5 * H, { acc: 'gb' });
  assert.equal(f.line(), 'còn 3 nhóm chờ, sắp kiểm tra nhóm kế');
  f.db.saveSettings({ postPausedUntil: { gb: Date.now() + DAY } });
  assert.equal(f.line(), 'còn 3 nhóm chờ, Bá Long đang đăng, Gia Bảo đang nghỉ tới 12:01 ngày 21/12');
  f.db.saveSettings({ postWindow: ['06:00', '11:00'] });
  assert.equal(f.line(), 'còn 3 nhóm chờ, đang ngoài giờ, chạy lại lúc 06:00 ngày 21/12');
  f.db.saveSettings({ postAuto: false });
  assert.equal(f.line(), 'còn 3 nhóm chờ, đang tắt tự chạy');
  f.ba.queue.length = 0;
});
