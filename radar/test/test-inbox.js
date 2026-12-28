'use strict';
/* Tab Khách. Tên, số điện thoại và mã đều là giả. */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-inbox-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { SalesStore } = require('../src/sales');
const { createInbox, parsePaste } = require('../src/inbox');
const { Customers } = require('../src/customers');
const postOutcomes = require('../src/post-outcomes');

const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const settings = { postAccounts: [{ id: 'a1', name: 'Acc Một' }, { id: 'a2', name: 'Acc Hai' }, { id: 'a3', name: 'Acc Ba' }],
  postAuto: true, postWindow: ['00:00', '23:59'] };

function fixture(t) {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const sales = new SalesStore(db), store = new PostStore(db), x = db.db;
  db.saveSettings(settings);
  db.upsertItems([{ id: 'peri', name: 'Ngọn Peri', status: 'Còn hàng', price: 1800000, cost: 1234567 },
    { id: 'mezz', name: 'Gậy Mezz', status: 'Còn hàng', price: 0 }, { id: 'sold', name: 'Cây Cũ', status: 'Đã bán', price: 900000 }]);
  const clock = { now: Date.now() };
  const inbox = createInbox({ db, poster: { store }, sales, clock: () => clock.now, webWaiting: () => 2 });
  const posts = new Map();
  function publication(acc, itemId) {
    const key = acc + itemId;
    if (!posts.has(key)) posts.set(key, Number(x.prepare(`INSERT INTO ppost(acc,itemId,gid,groupName,title,status,link,postedAt)
      VALUES(?,?,?,?,?,'ok',?,?)`).run(acc, itemId, 'g' + posts.size, 'Nhóm ' + acc, itemId,
      'https://www.facebook.com/groups/g/posts/' + (100 + posts.size), clock.now - 3 * DAY).lastInsertRowid));
    return posts.get(key);
  }
  let n = 0;
  function comment({ name = 'Khách Thử', person = '1001', text = 'giá bao nhiêu', acc = 'a1', item = 'peri', ago = HOUR, buyer = 1, replied = 0,
    replyAt = 0, dismissedAt = 0 } = {}) {
    n++;
    return Number(x.prepare(`INSERT INTO pcmt(postId,author,authorId,text,buyer,verified,seenAt,replied,replyAt,dismissedAt,facebookId)
      VALUES(?,?,?,?,?,1,?,?,?,?,?)`).run(publication(acc, item), name, person, text + ' '.repeat(n - 1), buyer, clock.now - ago, replied, replyAt,
      dismissedAt, String(5000 + n)).lastInsertRowid);
  }
  const get = (params = {}) => inbox.get(new URLSearchParams(params));
  const row = (tab, key) => get({ tab }).rows.find(p => p.key === key);
  const post = body => inbox.post(body);
  const pcmt = id => x.prepare('SELECT * FROM pcmt WHERE id=?').get(id);
  return { db, x, store, sales, inbox, clock, comment, publication, get, row, post, pcmt };
}
const phoneOf = tail => '09' + '0'.repeat(5) + tail;   // số giả, ghép lúc chạy
const refused = (fn, http) => assert.throws(fn, e => e.http === http && !!e.message);

test('gom một người hỏi ở 3 acc, chờ lâu lên trước, có thể là khách xuống sau', t => {
  const { comment, get, row } = fixture(t);
  comment({ acc: 'a1', ago: 5 * HOUR });
  comment({ acc: 'a2', ago: 2 * HOUR });
  comment({ acc: 'a3', ago: HOUR });
  comment({ name: 'Người Sau', person: '1002', ago: 2 * HOUR });
  comment({ name: 'Người Đợi Lâu', person: '1003', ago: 20 * DAY });
  comment({ name: 'Chưa Chắc', person: '1004', buyer: 2, ago: 30 * DAY });
  const data = get();
  assert.deepEqual(data.rows.map(p => p.key), ['fb:1003', 'fb:1001', 'fb:1002', 'fb:1004']);
  assert.equal(data.web, 2);
  assert.deepEqual(data.tabs, { can: 4, ib: 0, hen: 0, xong: 0 });
  assert.deepEqual(data.accs.map(a => a.can), [4, 1, 1]);
  const p = row('can', 'fb:1001');
  assert.deepEqual(p.accs.sort(), ['a1', 'a2', 'a3']);
  assert.equal(p.events.length, 3);
  assert.equal(p.url, 'https://www.facebook.com/profile.php?id=1001');
  assert.deepEqual(p.item, { id: 'peri', name: 'Ngọn Peri', price: 1800000, stock: 'con' });
  assert.match(p.draft, /Ngọn Peri còn ạ, giá 1m8/);
  assert.ok(!JSON.stringify(data).includes('1234567'), 'không lộ giá thu');
  assert.match(p.events[0].link, /\?comment_id=\d+$/);
  assert.ok(p.events[0].wait);
  assert.equal(row('can', 'fb:1004').maybe, true);
  assert.equal(get({ acc: 'a2' }).rows.length, 1);
  assert.equal(get({ q: 'nguoi dou lau' }).rows.length, 0);
  assert.equal(get({ q: 'nguoi doi' }).rows.length, 1);
});

test('câu mẫu khi hết hàng, chưa có giá, không rõ món; không biết mã thì mỗi câu một người', t => {
  const { comment, row, post } = fixture(t);
  comment({ person: '1', item: 'sold' });
  comment({ person: '2', item: 'mezz' });
  const c = comment({ person: '', item: '', name: 'Người tham gia ẩn danh' });
  assert.match(row('can', 'fb:1').draft, /hết rồi/);
  assert.equal(row('can', 'fb:1').item.stock, 'het');
  assert.match(row('can', 'fb:2').draft, /báo giá/);
  assert.match(row('can', 'pcmt:' + c).draft, /cây nào/);
  assert.equal(row('can', 'pcmt:' + c).item, null);
  post({ action: 'item', key: 'pcmt:' + c, itemId: 'peri' });
  assert.equal(row('can', 'pcmt:' + c).item.id, 'peri');
});

test('bốn trạng thái: cần đáp, đã mời ib, hẹn, xong; đã xem tin và quá 48 giờ; hoàn tác', t => {
  const f = fixture(t), { comment, get, row, post, pcmt, clock } = f;
  const open = comment({ replyAt: clock.now + HOUR }), unsure = comment({ replied: -1 });
  f.x.prepare("UPDATE pcmt SET replyText='còn nha' WHERE id=?").run(unsure);
  assert.deepEqual(row('can', 'fb:1001').events.map(e => e.state).sort(), ['open', 'unsure']);
  const done = post({ action: 'answered', key: 'fb:1001' });
  assert.equal(pcmt(open).replied, 1);
  assert.equal(pcmt(open).replyAt, 0);
  assert.equal(row('ib', 'fb:1001').status, 'ib');
  post({ action: 'undo', token: done.undo });
  assert.equal(pcmt(open).replied, 0);
  assert.equal(pcmt(open).replyAt, 0, 'hoàn tác không phát lại lịch tự đáp');
  assert.equal(pcmt(unsure).replied, -1);
  assert.equal(pcmt(unsure).replyText, 'còn nha');
  refused(() => post({ action: 'undo', token: done.undo }), 409);

  post({ action: 'answered', key: 'fb:1001' });
  clock.now += MIN;
  const seen = post({ action: 'checked', acc: 'a1' });
  assert.equal(row('xong', 'fb:1001').status, 'xong');
  assert.equal(get().accs[0].checkedAt, clock.now);
  post({ action: 'undo', token: seen.undo });
  assert.ok(row('ib', 'fb:1001'));
  clock.now += 49 * HOUR;
  assert.ok(row('xong', 'fb:1001'), 'quá 48 giờ thì hết mời ib');

  const auto = comment({ person: '55' });
  f.store.manualReply(auto, true);
  assert.ok(pcmt(auto).repliedAt > 0, 'mọi đường đáp đều ghi lúc đáp');
  post({ action: 'close', key: 'fb:55' });

  const at = clock.now + 2 * DAY;
  const planned = post({ action: 'snooze', key: 'fb:1001', at, note: 'hẹn lãnh lương' });
  assert.equal(row('hen', 'fb:1001').nextAt, at);
  assert.equal(row('hen', 'fb:1001').note, 'hẹn lãnh lương');
  post({ action: 'undo', token: planned.undo });
  assert.equal(get({ tab: 'hen' }).rows.length, 0);
  post({ action: 'snooze', key: 'fb:1001', at });
  clock.now += 20 * DAY;
  assert.equal(row('can', 'fb:1001').due, true, 'đến hẹn thì hiện lại dù câu đã cũ');
  const due = post({ action: 'answered', key: 'fb:1001' });
  assert.ok(due.undo);
  assert.equal(get().rows.length, 0);
  assert.equal(get({ tab: 'xong' }).rows.length, 0, 'xong chỉ hiện 7 ngày');
  refused(() => post({ action: 'snooze', key: 'fb:1001', at: clock.now - 1 }), 400);
});

test('đã hẹn thì câu chưa đáp chờ tới giờ, khách hỏi tiếp thì lên lại Cần đáp', t => {
  const { clock, comment, post, row } = fixture(t);
  comment();
  const at = clock.now + DAY;
  post({ action: 'snooze', key: 'fb:1001', at });
  assert.equal(row('can', 'fb:1001'), undefined);
  assert.equal(row('hen', 'fb:1001').events[0].state, 'open', 'câu vẫn là chưa đáp');
  clock.now += HOUR;
  comment({ text: 'còn không shop', ago: 0 });
  assert.equal(row('can', 'fb:1001').nextAt, at, 'khách hỏi tiếp');
  post({ action: 'snooze', key: 'fb:1001', at });
  clock.now += DAY;
  assert.equal(row('can', 'fb:1001').due, true);
  post({ action: 'snooze', key: 'fb:1001', at: 0 });
  assert.equal(row('can', 'fb:1001').due, false, 'bỏ hẹn thì câu chưa đáp vẫn còn');
});

test('dán tin: link, chỉ chữ, số điện thoại; link hộp thoại không thành mã người', t => {
  assert.deepEqual(parsePaste('Anh Thử\nhttps://www.facebook.com/messages/t/123456\ncho mình xem cây này', '', ''),
    { name: 'Anh Thử', personId: '', link: 'https://www.facebook.com/messages/t/123456', text: 'cho mình xem cây này' });
  assert.equal(parsePaste('còn không shop\nship về đâu cũng được', '', '').name, 'Khách chưa rõ tên');
  assert.equal(parsePaste('xem http://facebook.com/abc', '', '').personId, '');
  assert.equal(parsePaste('https://facebook.com.evil.test/abc hello', '', '').link, '');
  const f = fixture(t), { post, row, get, comment } = f;
  comment({ person: '1001', ago: 2 * HOUR });
  const linked = post({ action: 'add', acc: 'a2', box: 'cho', raw: 'Bạn Giả\nfacebook.com/profile.php?id=1001\ncòn cây đó không' });
  assert.equal(linked.key, 'fb:1001');
  assert.deepEqual(row('can', 'fb:1001').channels.sort(), ['cho', 'comment']);
  const phone = post({ action: 'add', acc: 'a1', box: 'zalo', raw: 'Chú Số Giả\n0900 000 123\nlấy cây này', itemId: 'peri' });
  assert.equal(phone.key, 'zalo:' + phoneOf('123'));
  assert.equal(row('can', phone.key).url, 'https://zalo.me/' + phoneOf('123'));
  const plain = post({ action: 'add', acc: 'a3', box: 'chat', raw: 'còn không' });
  assert.match(plain.key, /^msg:\d+$/);
  assert.equal(row('can', plain.key).name, 'Khách chưa rõ tên');
  post({ action: 'undo', token: plain.undo });
  assert.equal(get().rows.some(p => p.key === plain.key), false);
  for (const bad of [{ box: 'sms', acc: 'a1', raw: 'x' }, { box: 'chat', acc: 'zz', raw: 'x' }, { box: 'chat', acc: 'a1', raw: ' ' },
    { box: 'chat', acc: 'a1', raw: 'x'.repeat(4001) }, { box: 'chat', acc: 'a1', raw: 'x', link: 'https://vi-du.test/x' }]) {
    refused(() => post({ action: 'add', ...bad }), 400);
  }
  refused(() => post({ action: 'add', box: 'chat', acc: 'a1', raw: 'x', itemId: 'khong-co' }), 404);
  refused(() => post({ action: 'answered', key: 'fb:999999' }), 404);
  refused(() => post({ action: 'answered', key: "fb:1' OR 1" }), 400);
  refused(() => post({ action: 'xoa-het' }), 400);
  refused(() => post({ action: 'clear', tab: 'can' }), 400);
});

test('đã xong giữ thống kê, không phải khách thì trừ; app không tự đáp câu đã cất', t => {
  const f = fixture(t), { x, store, comment, post, pcmt, get, clock } = f;
  const id = comment({ replyAt: clock.now - 1 });
  const postId = pcmt(id).postId, facebookId = pcmt(id).facebookId;
  store.updateCommentCounts(postId);
  const counts = () => ({ ...x.prepare('SELECT cmts,buyers FROM ppost WHERE id=?').get(postId) });
  const closed = post({ action: 'close', key: 'fb:1001' });
  assert.ok(pcmt(id).closedAt);
  assert.deepEqual([pcmt(id).replyAt, pcmt(id).handled, pcmt(id).dismissedAt], [0, 1, 0]);
  assert.deepEqual(counts(), { cmts: 1, buyers: 1 });
  assert.equal(get().rows.length + get({ tab: 'xong' }).rows.length, 0);
  // Đọc lại bài không làm câu đã cất hiện lại, không hẹn đáp và không mở phản hồi.
  const c = { id: facebookId, author: 'Khách Thử', authorId: '1001', text: pcmt(id).text, time: '' };
  const s = store.settings(), publication = x.prepare('SELECT * FROM ppost WHERE id=?').get(postId);
  store.observePublicationComments(publication, [c], { ...s, replyOn: true });
  assert.equal(pcmt(id).replyAt, 0);
  assert.ok(pcmt(id).closedAt);
  assert.equal(store.waitingComments(publication, { comments: [c] }, s).length, 0);
  assert.equal(store.reserveComment(publication, 'reply', 'còn nha', id), 0);
  refused(() => store.manualReply(id, true), 409);
  assert.equal(get().rows.length, 0);
  assert.equal(store.dismissCustomers(0, false, 1e9), 0, 'Xóa hết bên Bài đăng không đụng câu đã cất');
  post({ action: 'undo', token: closed.undo });
  assert.equal(pcmt(id).closedAt, 0);
  assert.equal(get().rows.length, 1);

  store.lastBuyerRemoval = { token: 'cũ' };
  const no = post({ action: 'notbuyer', key: 'fb:1001' });
  assert.ok(pcmt(id).dismissedAt);
  assert.equal(store.lastBuyerRemoval.token, 'cũ');
  assert.deepEqual(counts(), { cmts: 0, buyers: 0 });
  post({ action: 'undo', token: no.undo });
  assert.equal(pcmt(id).dismissedAt, 0);
  assert.deepEqual(counts(), { cmts: 1, buyers: 1 });

  const again = post({ action: 'close', key: 'fb:1001' });
  x.prepare('UPDATE pcmt SET closedAt=closedAt+1 WHERE id=?').run(id);
  refused(() => post({ action: 'undo', token: again.undo }), 409);
  const late = post({ action: 'checked', acc: 'a1' });
  clock.now += 61e3;
  refused(() => post({ action: 'undo', token: late.undo }), 409);
});

test('dọn mục Đã mời ib và Xong', t => {
  const { comment, post, get, pcmt } = fixture(t);
  const invited = comment({ person: '1', replied: 1 }), old = comment({ person: '2', replied: 1, ago: 3 * DAY });
  comment({ person: '3' });
  assert.deepEqual(get().tabs, { can: 1, ib: 1, hen: 0, xong: 1 });
  const cleared = post({ action: 'clear', tab: 'ib' });
  assert.ok(pcmt(invited).closedAt);
  post({ action: 'undo', token: cleared.undo });
  assert.equal(pcmt(invited).closedAt, 0);
  post({ action: 'clear', tab: 'ib' });
  post({ action: 'clear', tab: 'xong' });
  assert.ok(pcmt(old).closedAt);
  assert.deepEqual(get().tabs, { can: 1, ib: 0, hen: 0, xong: 0 });
});

test('chuyển dữ liệu cũ: khách thật bị "Xóa" thành đã cất, chỉ chạy một lần', t => {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const x = db.db;
  new PostStore(db);
  // Dựng lại bảng như bản trước: chưa có closedAt.
  x.exec('DROP TRIGGER pcmt_replied; ALTER TABLE pcmt DROP COLUMN closedAt; ALTER TABLE pcmt DROP COLUMN repliedAt');
  x.exec("INSERT INTO ppost(id,status) VALUES(1,'ok')");
  const add = x.prepare("INSERT INTO pcmt(id,postId,author,text,buyer,verified,facebookId,dismissedAt,replyAt) VALUES(?,1,?,?,?,?,?,?,?)");
  add.run(1, 'A', 'giá bao nhiêu shop', 1, 1, '11', 777, 5);
  add.run(2, 'B', 'đẹp quá', 1, 1, '12', 777, 0);
  add.run(3, 'C', 'giá bao nhiêu', 1, 1, '', 777, 0);
  add.run(4, 'D', 'giá bao nhiêu', 1, 0, '14', 777, 0);
  add.run(5, 'E', 'giá bao nhiêu', 2, 1, '15', 777, 0);
  add.run(6, 'F', 'còn không', 1, 1, '16', 0, 0);
  db.saveSettings({ postCmtV3: true });
  const store = new PostStore(db);
  const state = () => x.prepare('SELECT id,dismissedAt,closedAt FROM pcmt ORDER BY id').all().map(r => [r.id, r.dismissedAt, r.closedAt]);
  assert.deepEqual(state(), [[1, 0, 777], [2, 777, 0], [3, 777, 0], [4, 777, 0], [5, 777, 0], [6, 0, 0]]);
  assert.deepEqual({ ...x.prepare('SELECT cmts,buyers FROM ppost WHERE id=1').get() }, { cmts: 2, buyers: 2 });
  assert.equal(x.prepare('SELECT replyAt FROM pcmt WHERE id=1').get().replyAt, 0);
  assert.equal(store.dismissCustomers(6), 1);
  new PostStore(db);
  assert.equal(x.prepare('SELECT closedAt FROM pcmt WHERE id=6').get().closedAt, 0);
  assert.ok(x.prepare('SELECT dismissedAt FROM pcmt WHERE id=6').get().dismissedAt);
});

test('gợi ý gộp, gộp, tách, khác người', t => {
  const f = fixture(t), { comment, post, row, get, x } = f;
  comment({ name: 'Trần Văn Giả', person: '1001', ago: 2 * HOUR });
  comment({ name: 'Người tham gia ẩn danh', person: '', ago: HOUR });
  const chat = post({ action: 'add', acc: 'a2', box: 'chat', raw: 'còn cây đó không', name: 'tran van gia', itemId: 'peri' }).key;
  assert.equal(row('can', 'fb:1001').suggest[0].key, chat);
  assert.equal(row('can', chat).suggest[0].why, 'Cùng tên, cùng hỏi một món');
  assert.equal(get().rows.filter(p => p.suggest.length).length, 2);

  const merged = post({ action: 'merge', a: chat, b: 'fb:1001' });
  assert.equal(get().rows.length, 2);
  assert.deepEqual(row('can', 'fb:1001').merged, [chat]);
  assert.equal(row('can', 'fb:1001').events.length, 2);
  assert.equal(x.prepare('SELECT personId FROM inbox_msg').get().personId, '', 'dữ liệu gốc giữ nguyên');
  post({ action: 'undo', token: merged.undo });
  assert.equal(get().rows.length, 3);

  post({ action: 'merge', a: 'fb:1001', b: chat });
  post({ action: 'snooze', key: chat, at: 0, note: 'ghi chú' });
  assert.equal(row('can', 'fb:1001').note, 'ghi chú');
  const apart = post({ action: 'split', key: 'fb:1001' });
  assert.equal(get().rows.length, 3);
  post({ action: 'undo', token: apart.undo });
  assert.equal(get().rows.length, 2);
  post({ action: 'split', key: 'fb:1001' });
  const other = post({ action: 'different', a: 'fb:1001', b: chat });
  assert.deepEqual(row('can', 'fb:1001').suggest, []);
  post({ action: 'undo', token: other.undo });
  assert.equal(row('can', 'fb:1001').suggest.length, 1);
  post({ action: 'different', a: 'fb:1001', b: chat });
  const together = post({ action: 'merge', a: 'fb:1001', b: chat });
  assert.equal(get().rows.length, 2);
  post({ action: 'undo', token: together.undo });
  assert.equal(x.prepare('SELECT kind FROM inbox_link').get().kind, 'khac');
});

test('tìm ra khách ở mọi mục, số khách cần đáp không đổi theo mục đang mở hay chữ đang tìm', t => {
  const { comment, get, post } = fixture(t);
  comment({ name: 'Trần Một', person: '1', ago: 3 * HOUR });
  comment({ name: 'Trần Hai', person: '2', replied: 1 });
  comment({ name: 'Trần Ba', person: '3' });
  comment({ name: 'Lê Bốn', person: '4', ago: 9 * HOUR });
  post({ action: 'snooze', key: 'fb:3', at: Date.now() + DAY });
  const found = get({ tab: 'xong', q: 'tran' });
  assert.deepEqual(found.rows.map(p => [p.key, p.status]), [['fb:1', 'can'], ['fb:2', 'ib'], ['fb:3', 'hen']]);
  assert.deepEqual(found.tabs, { can: 2, ib: 1, hen: 1, xong: 0 });
  for (const params of [{}, { tab: 'hen' }, { q: 'tran' }, { acc: 'a2' }]) {
    const { summary } = get(params);
    assert.deepEqual([summary.can, summary.ib, summary.oldest.name], [2, 1, 'Lê Bốn']);
  }
  post({ action: 'close', key: 'fb:1' }); post({ action: 'close', key: 'fb:4' });
  assert.deepEqual(get().summary, { can: 0, ib: 1, oldest: undefined });
});

test('gợi ý khi vừa mời ib rồi có tin chat cùng acc', t => {
  const { comment, post, row } = fixture(t);
  comment({ name: 'Lê Thử', person: '7', item: '', replied: 1 });
  const chat = post({ action: 'add', acc: 'a1', box: 'cho', raw: 'mình nhắn rồi nha', name: 'Lê Thử' }).key;
  assert.match(row('can', chat).suggest[0].why, /mời ib/);
});

test('ghi bán: hồ sơ từ bình luận và từ tin dán, bấm hai lần không sinh hai, thống kê ra đúng bài', t => {
  const f = fixture(t), { x, db, sales, comment, post, pcmt, row } = f;
  const id = comment({ name: 'Người Mua Giả', person: '1001' }), postId = pcmt(id).postId;
  refused(() => post({ action: 'sell', key: 'fb:1001', itemId: 'sold' }), 409);
  assert.equal(x.prepare('SELECT count(*) n FROM sales_lead').get().n, 0);
  const first = post({ action: 'sell', key: 'fb:1001', itemId: 'peri' });
  assert.deepEqual(post({ action: 'sell', key: 'fb:1001', itemId: 'peri' }), first);
  assert.equal(x.prepare('SELECT count(*) n FROM sales_lead').get().n, 1);
  assert.equal(sales.lead(first.leadId).itemId, 'peri');
  assert.equal(x.prepare('SELECT source FROM sales_source').get().source, 'publication');
  assert.equal(row('can', 'fb:1001').leadId, first.leadId);
  assert.deepEqual(post({ action: 'sell', key: 'fb:1001', itemId: 'mezz' }), { ...first, itemId: 'mezz' });
  assert.deepEqual(post({ action: 'sell', key: 'fb:1001', itemId: 'peri' }), first);

  const zalo = post({ action: 'add', acc: 'a1', box: 'zalo', raw: 'Chú Zalo Giả\n' + phoneOf('456') + '\nlấy gậy' }).key;
  const second = post({ action: 'sell', key: zalo, itemId: 'mezz' });
  assert.deepEqual(post({ action: 'sell', key: zalo, itemId: 'mezz' }), second);
  assert.equal(x.prepare('SELECT count(*) n FROM sales_lead').get().n, 2);
  assert.equal(sales.detail(second.leadId).sources[0].source, 'inbox');
  assert.equal(sales.inbox().rows.some(r => r.source === 'inbox'), false);
  const needs = { x, db: x, saved: new Map(), rows: new Map(), blocked: new Set() };
  x.exec('CREATE TABLE IF NOT EXISTS customer_care(ref TEXT, dueAt INTEGER, doneAt INTEGER)');
  assert.ok(new Customers(needs).run('customers', {}, f.clock.now).rows.some(r => r.name === 'Chú Zalo Giả'));

  const lead = sales.lead(first.leadId);
  const day = new Date(f.clock.now - new Date(f.clock.now).getTimezoneOffset() * MIN).toISOString().slice(0, 10);
  const order = sales.recordSale({ itemId: 'peri', leadId: lead.id, revision: lead.revision, buyer: 'Người Mua Giả', price: 1700000,
    channel: 'facebook', facebookLink: 'https://www.facebook.com/profile.php?id=1001', date: day, recordKey: 'khoa-thu-0000000001', confirm: true });
  const choices = postOutcomes.routes(db.db)['GET /api/post/order-options'](null, new URL('http://x/?id=' + order.id));
  assert.ok(choices.some(p => p.id === postId));
  f.clock.now = Date.now() + 1000;
  assert.equal(row('can', 'fb:1001'), undefined, 'ghi bán xong thì rời Cần đáp');
  assert.ok(row('xong', 'fb:1001'));
  f.clock.now += HOUR;
  comment({ text: 'còn cây khác không', ago: 0 });
  assert.ok(row('can', 'fb:1001'), 'mua rồi hỏi tiếp thì lại là khách cần đáp');
  post({ action: 'close', key: 'fb:1001' });
  assert.ok(postOutcomes.routes(db.db)['GET /api/post/order-options'](null, new URL('http://x/?id=' + order.id)).some(p => p.id === postId));
});

test('đáp xong mới ghi bán thì khách về Xong, không nằm lại Đã mời ib', t => {
  const { x, clock, comment, post, row } = fixture(t);
  comment();
  post({ action: 'answered', key: 'fb:1001' });
  assert.ok(row('ib', 'fb:1001'));
  clock.now += MIN;
  const { leadId } = post({ action: 'sell', key: 'fb:1001', itemId: 'peri' });
  assert.ok(row('ib', 'fb:1001'), 'mới mở form ghi bán thì chưa đổi mục');
  x.prepare("UPDATE sales_lead SET stage='won', updatedAt=? WHERE id=?").run(clock.now, leadId);
  assert.equal(row('ib', 'fb:1001'), undefined);
  assert.ok(row('xong', 'fb:1001'));
});

test('qua HTTP thật', async t => {
  const data = fs.mkdtempSync(path.join(dir, 'http-'));
  const env = { ...process.env, LCR_DATA_DIR: data, LCR_DB: '', LCR_TEST: '1', LCR_NO_OPEN: '1', LCR_HEADLESS: '1', LC_SHOWROOM_URL: '', LC_SHOWROOM_ADMIN_TOKEN: '' };
  const socket = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const child = spawn(process.execPath, ['-e', "require('./server').server.once('listening',()=>process.send('ready'))"],
    { env: { ...env, PORT: String(port) }, cwd: path.join(__dirname, '..'), stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  t.after(async () => { if (child.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; } });
  await once(child, 'message', { signal: AbortSignal.timeout(20000) });
  const base = 'http://127.0.0.1:' + port;
  const send = (body, origin = base) => fetch(base + '/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  const added = await (await send({ action: 'add', box: 'zalo', raw: 'Khách HTTP Giả\n' + phoneOf('789') + '\ncòn không' })).json();
  assert.equal(added.key, 'zalo:' + phoneOf('789'));
  const listed = await (await fetch(base + '/api/inbox?tab=can')).json();
  assert.equal(listed.rows[0].name, 'Khách HTTP Giả');
  assert.equal(listed.web, null);
  assert.equal((await send({ action: 'undo', token: added.undo })).status, 200);
  assert.equal((await send({ action: 'undo', token: added.undo })).status, 409);
  assert.equal((await send({ action: 'answered', key: added.key })).status, 404);
  assert.equal((await send({ action: 'checked', acc: 'a1' }, 'https://vi-du.test')).status, 403);
});
