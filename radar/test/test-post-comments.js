'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-post-comments-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });

const { DB } = require('../src/db');
const { AccountRunner, PostEngine, PostStore, chooseComment, firstDelay } = require('../src/poster');
const { SalesStore } = require('../src/sales');

function fixture(t) {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const store = new PostStore(db);
  const x = db.db;
  db.upsertItems([{ id: 'item-a', name: 'Ngọn Peri', status: 'Còn hàng', price: 1800000 }]);
  db.saveSettings({ postAuto: true, postWindow: ['00:00', '23:59'], postAccounts: [{ id: 'ba', name: 'Tên chủ bài' }] });
  const j = store.job(store.saveJob({ title: 'Món A', itemId: 'item-a', acc: 'ba', captions: { ba: 'Bán ngọn Peri' } }));
  function publication(gid, postId, status = 'ok') {
    const id = store.beginPublication(j, { gid }, 'ba', 'Bán ngọn Peri');
    store.finishPublication(id, status, status === 'ok' ? 'https://www.facebook.com/groups/' + gid + '/posts/' + postId : '', store.settings());
    return x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  }
  return { db, x, store, publication };
}

test('bung mẫu lồng nhau, giữ dấu | và giá, chọn câu chưa dùng dù lần bốc gặp lại câu cũ', () => {
  const opts = { price: '1m8', banned: ['hình'], history: ['Còn hàng • 1m8 | ib'], samePost: [], random: () => 0 };
  assert.equal(chooseComment(['Còn {hàng|{cây|món}} • {giá} \\| ib'], opts), 'Còn cây • 1m8 | ib');
  assert.equal(chooseComment(['Xem hình {a|b}', 'Còn {hàng|cây'], opts), '');
  assert.equal(chooseComment(['{giá} nha', '{Còn|Có} nha'], { ...opts, price: '' }), 'Còn nha');
  assert.equal(chooseComment(['up', 'Up!'], { ...opts, samePost: ['UP'] }), '');
  assert.equal(chooseComment(['⬆️'], opts), '⬆️');
});

test('đặt 0 lần/ngày chặn cả lịch up đã có, bài mới và bài vừa được xác nhận', t => {
  const { db, x, store, publication } = fixture(t);
  const p = publication('abc', '123');
  x.prepare("INSERT INTO pup (postId,n,at,kind) VALUES (?,2,?,'up')").run(p.id, Date.now() - 1000);
  store.syncUp(p.id);
  assert.equal(store.selectUps('ba').length, 1);
  db.saveSettings({ postUpPerDay: 0 });
  assert.equal(store.selectUps('ba').length, 0);
  assert.equal(store.reserveComment(p, 'up', 'Thử'), 0);
  assert.equal(store.dueSlot(p.id).doneAt, 0);
  const newer = publication('def', '124');
  assert.equal(newer.upsMax, 0);
  assert.equal(newer.nextUpAt, 0);
  assert.ok(newer.firstAt > 0);
  const held = publication('ghi', '125', 'cho_duyet');
  x.prepare("UPDATE ppost SET status='ok', link=? WHERE id=?").run('https://www.facebook.com/groups/ghi/posts/125', held.id);
  store.liveFollowUp(held.id, { first:false });
  const late = x.prepare('SELECT * FROM ppost WHERE id=?').get(held.id);
  assert.equal(late.upsMax, 0);
  assert.equal(late.nextUpAt, 0);
  assert.equal(late.firstAt, 0);
});

test('đọc lại giới hạn up ngay trước khi gửi kể cả khi bài được mở để đọc bình luận', t => {
  t.mock.timers.enable({ apis:['Date'], now:new Date(2026, 11, 20, 10).getTime() });
  const { db, store, publication } = fixture(t);
  const runner = new AccountRunner({ db, store }, { id:'ba' });
  const p = publication('abc', '123');
  runner.page = { url: () => p.link };
  assert.equal(runner.commentAllowed(p, 'up'), true);
  db.saveSettings({ postUpPerDay: 0 });
  assert.equal(runner.commentAllowed(p, 'up'), false);
  assert.equal(runner.commentAllowed(p, 'first'), true);
  db.saveSettings({ postUpPerDay: 3, postUpWindow: ['11:00','18:00'] });
  assert.equal(runner.commentAllowed(p, 'up'), false);
  db.saveSettings({ postUpWindow: ['09:00','12:00'] });
  assert.equal(runner.commentAllowed(p, 'up'), true);
  store.setUpPause('ba', 60000);
  assert.equal(runner.commentAllowed(p, 'up'), false);
});

test('nhiều bình luận khác nhau trên một bài, chống trùng qua lần mở lại và giữ trần up', t => {
  const { db, x, store, publication } = fixture(t);
  const p = publication('abc', '123');
  const another = publication('def', '124');
  const settings = { ...store.settings(), firstTexts: ['{Còn hàng|Còn nha}'], upTexts: ['{Còn hàng|Còn nha}'], replyTexts: ['{Em xem giúp|Em gửi thông tin}'] };
  const first = store.commentText(p, 'first', settings, '1m8');
  assert.ok(store.reserveComment(p, 'first', first));
  assert.equal(store.reserveComment(p, 'first', first), 0);
  const reopened = new PostStore(db);
  assert.notEqual(reopened.commentText(another, 'first', settings, '1m8'), first);
  const up = reopened.commentText(p, 'up', settings, '1m8');
  assert.ok(up && up !== first);
  x.prepare('UPDATE ppost SET upsMax = 2, nextUpAt = 1 WHERE id = ?').run(p.id);
  assert.ok(reopened.reserveComment(p, 'up', up));
  assert.equal(reopened.reserveComment(p, 'up', up), 0);
  assert.equal(reopened.commentText(p, 'up', settings, '1m8'), '');
  assert.equal(store.countToday('ba', 'first'), 1);
  assert.equal(store.countToday('ba', 'up'), 1);
});

test('hẹn theo từng bài, ưu tiên giờ đến hạn khi tài khoản rảnh và giữ số phút đã lấy khi đổi cấu hình', async t => {
  const { db, x, publication } = fixture(t);
  assert.deepEqual(firstDelay([15, 15]), [15, 60]);
  db.saveSettings({ postFirstDelay: [12, 37] });
  assert.deepEqual(db.getSettings().postFirstDelay, [12, 37]);
  const clock = Date.now(), draw = Math.random;
  let a, b;
  try {
    Math.random = () => 0.01;
    a = publication('abc', '123');
    Math.random = () => 0.99;
    b = publication('def', '124');
  } finally { Math.random = draw; }
  assert.ok(a.firstAt >= clock + 12 * 60000 && a.firstAt < clock + 13 * 60000);
  assert.ok(b.firstAt >= clock + 36 * 60000 && b.firstAt < clock + 37 * 60000);
  assert.ok(b.firstAt - a.firstAt > 20 * 60000);
  assert.equal(publication('ghi', '125', 'cho_duyet').firstAt, 0);
  db.saveSettings({ postFirstDelay: [50, 55] });
  assert.deepEqual(db.getSettings().postFirstDelay, [50, 55]);
  assert.equal(x.prepare('SELECT firstAt FROM ppost WHERE id=?').get(a.id).firstAt, a.firstAt);
  x.prepare('UPDATE ppost SET firstAt = ? WHERE id = ?').run(clock - 1000, a.id);
  const engine = new PostEngine(db, { recover: false });
  t.after(() => clearInterval(engine.timer));
  const runner = engine.runner('ba');
  const queue = [];
  runner.enqueue = item => queue.push(item);
  await engine.tick();
  assert.deepEqual(queue, [{ kind: 'maint', id: 0, firstOnly: true }]);
});

test('xóa khách hủy trả lời và ẩn nguồn bán hàng, quét lại hay sửa bình luận cũng không hồi sinh mục', t => {
  const { db, x, store, publication } = fixture(t);
  const sales = new SalesStore(db, { dirSold: () => false });
  const p = publication('abc', '123');
  const legacy = x.prepare("INSERT INTO pcmt(postId,author,text,buyer,seenAt) VALUES(?,'Mục cũ','xin giá',1,?)").run(p.id, Date.now()).lastInsertRowid;
  const comment = { id: '456', authorId: '100', author: 'Khách thật', text: 'còn hàng không ạ', reply: false };
  const nested = { id: '457', authorId: '101', author: 'Khách B', text: 'xin giá', reply: true };
  const own = { id: '458', authorId: '200', author: 'Tên chủ bài', text: 'xin giá', reply: false };
  assert.equal(sales.inbox('publication').rows.length, 0);
  const observed = store.observePublicationComments(p, [comment, own, nested], store.settings());
  assert.deepEqual(observed.newBuyers, [comment, nested]);
  const buyer = x.prepare("SELECT * FROM pcmt WHERE facebookId='456'").get();
  assert.ok(buyer.replyAt > Date.now());
  assert.equal(x.prepare("SELECT replyAt FROM pcmt WHERE facebookId='457'").get().replyAt, 0);
  assert.equal(sales.inbox('publication').rows.length, 2);
  assert.equal(store.dismissCustomers(0, true), 1);
  assert.ok(x.prepare('SELECT dismissedAt FROM pcmt WHERE id = ?').get(legacy).dismissedAt);
  assert.equal(store.dismissCustomers(buyer.id), 1);
  assert.equal(store.dismissCustomers(buyer.id), 0);
  assert.equal(x.prepare('SELECT replyAt FROM pcmt WHERE id = ?').get(buyer.id).replyAt, 0);
  assert.equal(x.prepare('SELECT buyers FROM ppost WHERE id = ?').get(p.id).buyers, 1);
  const rescanned = store.observePublicationComments(p, [{ ...comment, text: 'cho em hỏi giá?' }, nested], store.settings());
  assert.equal(rescanned.newBuyers.length, 0);
  assert.equal(sales.inbox('publication').rows.length, 1);
  assert.equal(x.prepare("SELECT COUNT(*) n FROM pcmt WHERE facebookId='456'").get().n, 1);
});

test('Xóa hết qua nhiều trang chỉ dọn câu hỏi cũ, hoàn tác đúng đợt, không chạy lại lịch cũ', t => {
  const { x, store, publication } = fixture(t);
  const p = publication('abc', '123');
  const add = x.prepare(`INSERT INTO pcmt(postId,author,text,buyer,seenAt,verified,replyAt)
    VALUES(?,?,?,1,?,?,?)`);
  for (let i=1; i<=70; i++) add.run(p.id,'Người '+i,'Xin giá',i,Number(i>5),i);
  const newId = add.run(p.id,'Người mới','Còn hàng?',71,1,71).lastInsertRowid;
  x.prepare("INSERT INTO pcmt(postId,author,text,buyer,seenAt,verified) VALUES(?,'Khác','Đẹp',0,1,1)").run(p.id);
  assert.equal(store.dismissCustomers(0, false, 70), 70);
  const token = store.lastBuyerRemoval.token;
  assert.equal(x.prepare('SELECT count(*) n FROM pcmt WHERE dismissedAt=0').get().n,2);
  assert.equal(x.prepare('SELECT buyers FROM ppost WHERE id=?').get(p.id).buyers,1);
  assert.equal(x.prepare('SELECT replyAt FROM pcmt WHERE id=?').get(newId).replyAt,71);
  assert.throws(() => store.restoreCustomers('sai'), /hoàn tác/);
  assert.equal(store.restoreCustomers(token),70);
  assert.equal(x.prepare('SELECT count(*) n FROM pcmt WHERE replyAt>0').get().n,1);
  assert.equal(x.prepare('SELECT buyers FROM ppost WHERE id=?').get(p.id).buyers,66);
  assert.throws(() => store.restoreCustomers(token), /hoàn tác/);
});

test('Bấm trả lời thủ công dừng lịch và chỉ ghi đã trả lời sau xác nhận', t => {
  const { x, store, publication } = fixture(t);
  const p = publication('abc', '123');
  const add = x.prepare(`INSERT INTO pcmt(postId,author,text,buyer,seenAt,verified,replyAt)
    VALUES(?,?,'Xin giá',1,1,1,2)`);
  const id = add.run(p.id,'Khách mẫu').lastInsertRowid;
  const state = () => x.prepare('SELECT replied,replyAt FROM pcmt WHERE id=?').get(id);
  store.manualReply(id,false);
  assert.equal(state().replied,0);
  assert.equal(state().replyAt,0);
  assert.equal(store.reserveComment(p,'reply','Xin chào',id),0);
  store.manualReply(id,true);
  assert.equal(state().replied,1);
  store.reopenReply(id);
  assert.deepEqual([state().replied,state().replyAt],[0,0]);
  assert.equal(store.reserveComment(p,'reply','Xin chào',id),0,'hoàn tác xong app vẫn không tự trả lời');
  store.manualReply(id,true);
  const other = add.run(p.id,'Khách khác').lastInsertRowid;
  const event = store.reserveComment(p,'reply','Chào em',other);
  assert.ok(event);
  assert.throws(() => store.manualReply(other,false),/thay đổi/);
  assert.equal(store.reserveComment(p,'reply','Chào em',other),0);
  assert.equal(store.confirmPublicationComment(p.id,event,'2000',other),true);
  assert.equal(x.prepare('SELECT handled FROM pcmt WHERE id=?').get(other).handled,1);
  assert.throws(() => store.reopenReply(other),/thay đổi/,'câu app đã gửi thì không đưa về chưa trả lời');
});
