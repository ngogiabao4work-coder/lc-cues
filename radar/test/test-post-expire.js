'use strict';
// Xoá bài quá 1 tháng: chọn bài nào, khi nào được xoá, mức mỗi ngày. Phần bấm trên trang ở test-post-expire-browser.js.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(temp, 'lcr-expire-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const accHealth = require('../src/acc-health');
const expire = require('../src/post-expire');

const MIN = 60e3, DAY = 86400e3, NOW = new Date(2026, 11, 20, 10).getTime();
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  t.after(() => x.close());
  db.upsertItems([{ id: 'con', name: 'Còn', status: 'Còn hàng', price: 1500000 }, { id: 'ban', name: 'Bán', status: 'Đã bán', price: 1500000 }]);
  db.saveSettings({ postAuto: true, postExpireOn: true, postWindow: ['06:00', '23:59'], postAccounts: [{ id: 'a1', name: 'Acc Một' }, { id: 'a2', name: 'Acc Hai' }] });
  const jobs = Object.fromEntries(['con', 'ban'].map(id => [id, store.saveJob({ title: 'Món ' + id, itemId: id, acc: 'a1', captions: { a1: 'Bán' } })]));
  let n = 100;
  const post = (days, { acc = 'a1', item = 'con', status = 'ok', link } = {}) => {
    const id = ++n;
    x.prepare(`INSERT INTO ppost(id,jobId,itemId,acc,gid,groupName,status,link,text,postedAt) VALUES(?,?,?,?,'g1','Nhóm thử',?,?,'Bán cây mẫu',?)`)
      .run(id, jobs[item], item, acc, status, link ?? `https://www.facebook.com/groups/g1/posts/${id}`, NOW - days * DAY);
    return id;
  };
  const queue = [], runner = { acc: { id: 'a1' }, busy: false, queue, enqueue: q => queue.push(q) }, eng = { store };
  const tick = (now = NOW) => { queue.length = 0; expire.tick(eng, runner, store.settings(), now); return queue.length; };
  const due = (now = NOW) => expire.candidates(x, 'a1', now, 20, true).map(p => p.id);
  return { db, store, x, post, runner, tick, due };
}

test('chỉ lấy bài đã lên quá 30 ngày có link, món đã bán trước, cũ trước', t => {
  const { post, due, x } = fixture(t);
  const young = post(29), old = post(31), older = post(60), sold = post(35, { item: 'ban' });
  post(50, { acc: 'a2' }); post(50, { status: 'tu_choi' }); post(50, { link: '' });
  assert.deepEqual(due(), [sold, older, old]);
  // Bài chờ duyệt lâu thì tính từ lúc lên thật.
  x.prepare('UPDATE ppost SET publishedAt = ? WHERE id = ?').run(NOW - 10 * DAY, older);
  assert.deepEqual(due(), [sold, old]);
  assert.ok(!due().includes(young));
});

test('khách hỏi mua dưới bài trong 7 ngày thì chưa xoá bài đó', t => {
  const { store, x, post, due } = fixture(t), a = post(50), b = post(40);
  const ask = x.prepare("INSERT INTO pcmt(postId,author,text,buyer,seenAt,verified) VALUES(?,?,'xin giá',?,?,1)");
  ask.run(a, 'Khách mới', 1, NOW - 2 * DAY); ask.run(b, 'Khách cũ', 1, NOW - 9 * DAY); ask.run(b, 'Người khen', 0, NOW - DAY);
  assert.deepEqual(due(), [b]);
  assert.equal(expire.report(store, NOW).accounts[0].waiting, 1);
  assert.deepEqual(due(NOW + 6 * DAY), [a, b]);
});

test('mặc định tắt, không ai bật thì không xoá', t => {
  const { db, store, post, tick } = fixture(t);
  assert.equal(require('../src/db').DEFAULT_SETTINGS?.postExpireOn ?? false, false);
  post(40);
  assert.equal(tick(), 1);
  db.saveSettings({ postExpireOn: false });
  assert.equal(tick(NOW + 2 * 3600e3), 0);
  assert.throws(() => expire.set(store, 'co'), { http: 400 });
  assert.equal(expire.set(store, true).on, true);
});

test('chỉ chạy khi acc rảnh, trong khung giờ, cách bài trước ít nhất 25 phút, tối đa 10 bài một ngày', t => {
  const { store, x, post, runner, tick } = fixture(t);
  for (let i = 0; i < 3; i++) post(40 + i);
  runner.busy = true; assert.equal(tick(), 0);
  runner.busy = false; assert.equal(tick(new Date(2026, 11, 20, 3).getTime()), 0);
  store.act('a1', 'del');
  assert.equal(tick(NOW + 24 * MIN), 0);
  assert.equal(tick(NOW + 26 * MIN), 1);
  assert.equal(tick(NOW + 30 * MIN), 0, 'đã hẹn lượt sau');
  for (let i = 0; i < 9; i++) x.prepare("INSERT INTO pact(acc,kind,t) VALUES('a1','del',?)").run(NOW);
  assert.equal(tick(NOW + 5 * 3600e3), 0, 'đủ 10 bài');
  assert.equal(tick(NOW + DAY), 1, 'sang ngày khác chạy tiếp');
  assert.equal(store.commentBudget('a1', store.settings()), store.commentCap('a1', store.settings()), 'không ăn vào lượt bình luận');
});

test('acc nghỉ, vừa bị cảnh báo, bị chặn nhiều hay ba bài liền không xoá được thì ngừng', t => {
  const { store, x, post, tick } = fixture(t);
  const ids = [post(40), post(41), post(42), post(43)], s = () => store.settings();
  const why = (now = NOW) => expire.heldWhy(store, 'a1', s(), now);
  assert.equal(why(), '');
  accHealth.record(x, 'a1', { kind: 'facebook', text: 'thử' }, NOW - 6 * DAY);
  assert.match(why(), /7 ngày/);
  assert.equal(tick(), 0);
  assert.equal(why(NOW + 2 * DAY), '');
  x.exec('DELETE FROM acc_event');
  for (const id of ids.slice(0, 3)) x.prepare("INSERT INTO post_expire(postId,acc,tries,nextAt,at,note) VALUES(?,'a1',1,?,?,'x')").run(id, NOW + 3 * DAY, NOW);
  assert.match(why(), /3 bài liền/);
  assert.equal(why(NOW + DAY + MIN), '');
  // Nhóm nào cũng nhận bài acc khác mà không nhận acc này.
  x.exec('DELETE FROM post_expire');
  for (let g = 0; g < 6; g++) for (let k = 0; k < 2; k++) for (const [acc, status] of [['a2', 'ok'], ['a1', 'tu_choi']])
    x.prepare("INSERT INTO ppost(jobId,acc,gid,status,link,postedAt) VALUES(1,?,?,?,?,?)").run(acc, 'n' + g, status, status === 'ok' ? 'https://www.facebook.com/groups/n/posts/1' : '', NOW - 2 * DAY);
  assert.match(why(), /bị chặn nhiều/);
});

test('bảng xem trước ghi đủ số bài, bài phải tự xoá và không lộ chữ bài', t => {
  const { store, x, post } = fixture(t);
  const [a, b, c] = [post(40), post(45, { item: 'ban' }), post(50, { acc: 'a2' })];
  x.prepare("INSERT INTO post_expire(postId,acc,state,tries,at,note) VALUES(?,'a1','bo',3,?,'menu không có mục Xoá bài viết')").run(a, NOW);
  const r = expire.report(store);
  assert.deepEqual(r.accounts.map(v => [v.name, v.waiting, v.today]), [['Acc Một', 1, 0], ['Acc Hai', 1, 0]]);
  assert.deepEqual(r.soon.map(v => [v.title, v.sold, v.link.split('/').at(-1)]), [['Món ban', true, String(b)], ['Món con', false, String(c)]]);
  assert.deepEqual(r.stuck.map(v => [v.note, v.final]), [['menu không có mục Xoá bài viết', true]]);
});
