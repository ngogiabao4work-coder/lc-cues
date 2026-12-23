'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-buyer-reply-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const { DB } = require('../src/db');
const { PostStore, AccountRunner } = require('../src/poster');
const { readComment, waitReason, reserve, relabel, SURE, MAYBE } = require('../src/buyer-reply');
const H = 3600e3, URL = 'https://www.facebook.com/groups/demo/posts/123';

function fixture(t, settings = {}) {
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  t.after(() => x.close());
  db.upsertItems([{ id: 'a', name: 'Ngọn mẫu', status: 'Còn hàng', price: 1500000 }]);
  db.saveSettings({ postAuto: true, postWindow: ['00:00', '23:59'], postAccounts: [{ id: 'ba', name: 'Chủ bài' }], postFirstOn: false, ...settings });
  const job = store.job(store.saveJob({ title: 'Ngọn mẫu', itemId: 'a', acc: 'ba', captions: { ba: 'Bán ngọn mẫu' } }));
  const id = store.beginPublication(job, { gid: 'demo' }, 'ba', 'Bán ngọn mẫu');
  store.finishPublication(id, 'ok', URL, store.settings());
  const post = () => x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  let n = 9;
  const say = (text, author = 'Khách ' + n) => { store.observePublicationComments(post(), [{ id: String(++n), author, authorId: 'u' + author, text, time: '' }], store.settings()); return x.prepare('SELECT * FROM pcmt ORDER BY id DESC').get(); };
  return { db, x, store, job, post, say };
}

test('Nhận ra câu khách hay hỏi, kể cả gõ tắt, sai dấu, chỉ ghi số món', () => {
  for (const text of ['giá', 'Giá?', 'giá ạ', 'gia', 'báo giá mình', 'mã 2', 'số 3 ạ', 'cây 2 giá', 'giá cây 2', 'mã 5 nhiêu', 'mã 2 3 giá', 'nhiêu ạ', 'để lại bao nhiêu',
    'mã này còn không bạn', 'còn mã 3 không', 'còn ko shop', 'con nay con k ban', 'còn', 'còn chứ', 'bán chưa shop', 'ib mình nhé', 'IP mình nhé', 'ip', 'ibb', 'nhắn mình nhé', 'nt em',
    'quan tâm', 'lấy mã 2', 'chốt', 'giữ mình mã 2', 'để mình 1 cây', 'có ship k', 'ship về đà nẵng được không', 'có fix nữa ko', 'có trả góp không', 'gl ko', 'sđt', 'địa chỉ', '?', '1tr5 được không'])
    assert.equal(readComment(text).buyer, SURE, text);
});
test('Câu khen, người bán chen vào, khách cũ kể chuyện không bị tính là khách', () => {
  for (const text of ['up', '.', 'đẹp quá', 'giá đẹp', 'giá tốt quá', 'mua rồi ngon lắm', 'ship nhanh', 'chốt đơn nha ae', 'còn trẻ mà chơi hay', 'em có cây tương tự 2tr ib', 'nhận bọc cán zalo',
    'còn nhiều mẫu ib em', 'nhận mình', 'ib mình có cây rẻ hơn', 'cây này mình bán năm ngoái', '10 điểm', 'shop uy tín'])
    assert.equal(readComment(text).buyer, 0, text);
});
test('Câu hỏi lạ được giữ lại cho em xem, không hẹn trả lời, không tính vào báo cáo khách', t => {
  const { x, store, post, say } = fixture(t);
  for (const text of ['ren gì vậy', 'hàng chính hãng không', 'này là cây đời mấy']) assert.equal(readComment(text).buyer, MAYBE, text);
  const c = say('ren gì vậy');
  assert.equal(c.buyer, MAYBE);
  assert.equal(c.replyAt, 0);
  assert.equal(post().buyers, 0);
  store.manualReply(c.id, false);
  assert.equal(x.prepare('SELECT buyer FROM pcmt').get().buyer, SURE, 'em bấm Trả lời là xác nhận đúng khách');
  store.observePublicationComments(post(), [{ id: c.facebookId, author: c.author, authorId: c.authorId, text: c.text, time: '' }], store.settings());
  assert.equal(x.prepare('SELECT buyer FROM pcmt').get().buyer, SURE, 'đọc lại không hạ xuống');
  assert.equal(post().buyers, 1);
});
test('Hỏi còn hàng ở bài một món thì đáp còn, có số món hoặc hỏi giá thì mời ib', t => {
  const { store, job, post } = fixture(t, { postReplyTexts: ['mời ib'] });
  const s = store.settings(), text = (q, j = job) => store.replyText(post(), q, j, s, 1500000);
  for (const q of ['mã này còn không bạn', 'còn k']) assert.match(text(q), /còn/);
  for (const q of ['giá', 'còn mã 3 không', 'IP mình nhé']) assert.equal(text(q), 'mời ib');
  assert.equal(text('còn không', { ...job, kind: 'tong' }), 'mời ib');
});
test('Mẫu mặc định không nói đã nhắn tin; ai còn nguyên mẫu cũ thì tự đổi', t => {
  const old = ['ib em nha', 'Ib em nhé', 'em ib rồi nha', 'check ib nha', 'em inbox rồi ạ', 'ib e nha', 'Em nhắn rồi nha', 'ib mình nha', 'em ib ạ'];
  const { store, db } = fixture(t, { postReplyTexts: old });
  assert.doesNotMatch(store.settings().replyTexts.join('\n'), /rồi|check/);
  db.saveSettings({ postReplyTexts: ['câu của Long'] });
  assert.deepEqual(store.settings().replyTexts, ['câu của Long']);
});
test('Up và bình luận đầu không ăn vào phần dành cho khách, tổng hạn mức giữ nguyên', t => {
  const { x, store } = fixture(t);
  const s = store.settings(), cap = store.commentCap('ba', s), keep = reserve(cap, 0);
  assert.ok(keep >= 1);
  assert.equal(store.openBudget('ba', s), cap - keep);
  for (let i = 0; i < cap - keep; i++) x.prepare("INSERT INTO pact(acc,kind,t) VALUES('ba','up',?)").run(Date.now());
  assert.equal(store.openBudget('ba', s), 0);
  assert.equal(store.commentBudget('ba', s), keep);
  for (let i = 0; i < keep; i++) x.prepare("INSERT INTO pact(acc,kind,t) VALUES('ba','reply',?)").run(Date.now());
  assert.equal(store.commentBudget('ba', s), 0, 'không vượt tổng');
  assert.equal(store.openBudget('ba', { ...s, replyOn: false }), 0);
  assert.equal(reserve(6, 0), 1);
  assert.equal(reserve(60, 20), 0);
});
test('Bài tổng có một món đã bán vẫn trả lời khách, bán hết thì thôi', t => {
  const { store } = fixture(t);
  const j = { kind: 'tong', active: 1, status: 'dang', members: [{ n: 1, itemId: 'a' }, { n: 2, itemId: 'b' }] };
  store.stockIssue = () => 'Món 2 đã bán';
  store.soldMembers = () => j.members.slice(1);
  assert.equal(store.replyIssue(j), '');
  store.soldMembers = () => j.members;
  assert.equal(store.replyIssue(j), 'Món 2 đã bán');
  assert.equal(store.replyIssue({ ...j, active: 0 }), 'Món 2 đã bán');
  assert.equal(store.replyIssue({ kind: '', active: 1, status: 'dang' }), 'Món 2 đã bán');
});
test('Chưa gửi được thì ghi lý do và hẹn lại; em đã trả lời tay thì thôi hẹn', t => {
  const { x, store, post, say } = fixture(t);
  const c = say('giá'), row = () => x.prepare('SELECT * FROM pcmt').get();
  assert.ok(c.replyAt > Date.now());
  store.deferReply('chưa mở được bài', post().id);
  assert.equal(row().replyNote, '', 'chưa tới giờ thì không đụng');
  x.exec('UPDATE pcmt SET replyAt = 1');
  store.deferReply('chưa mở được bài', post().id);
  assert.ok(row().replyAt > Date.now() + 30 * 60e3);
  x.exec('UPDATE pcmt SET replyAt = 1');
  store.deferReply('đã có câu của em', post().id, c.id, true);
  assert.equal(row().replyAt, 0);
});
test('Lý do chưa trả lời hiện đúng theo tình trạng', () => {
  const now = Date.now(), c = { buyer: 1, replied: 0, handled: 0, replyAt: now - 1, postedAt: now - H, replyNote: '' };
  const ok = { now, on: true, replyOn: true, inWindow: true, pausedUntil: 0, budget: 5, issue: '' }, say = (a, b) => waitReason({ ...c, ...a }, { ...ok, ...b });
  assert.match(say(), /acc rảnh/);
  assert.match(say({ replyAt: now + H }), /sắp trả lời/);
  assert.match(say({}, { budget: 0 }), /hết lượt/);
  assert.match(say({}, { pausedUntil: now + H }), /đang nghỉ/);
  assert.match(say({}, { on: false }), /tự chạy đang tắt/);
  assert.match(say({}, { replyOn: false }), /tắt tự trả lời/);
  assert.match(say({}, { issue: 'Món đã bán' }), /Món đã bán/);
  assert.match(say({ buyer: 2, replyAt: 0 }), /^App không tự trả lời$/);
  assert.match(say({ replyNote: 'chưa mở được bài' }), /Sẽ thử lại: chưa mở được bài/);
  assert.equal(say({ replied: 1 }), '');
});
test('Nâng cấp: câu bản cũ đọc sót hiện ra cho em xem, không hẹn gửi, không đụng câu quá 7 ngày', t => {
  const { x, post } = fixture(t), now = Date.now(), add = x.prepare("INSERT INTO pcmt(postId,author,text,buyer,verified,seenAt,facebookId) VALUES(?,?,?,0,1,?,?)");
  add.run(post().id, 'A', 'giá', now - H, '1'); add.run(post().id, 'B', 'IP mình nhé', now - 9 * 24 * H, '2'); add.run(post().id, 'C', 'đẹp', now - H, '3');
  assert.deepEqual([...relabel(x, now - 7 * 24 * H)], [post().id]);
  assert.deepEqual(x.prepare('SELECT buyer, replyAt FROM pcmt ORDER BY id').all().map(r => [r.buyer, r.replyAt]), [[1, 0], [0, 0], [0, 0]]);
});

test('Cả vòng: up đã xài hết phần của nó, khách hỏi "mã này còn không bạn" vẫn được đáp đúng nhánh', { skip: !require('./has-browser')() }, async t => {
  const { x, store, db, say, post } = fixture(t);
  const browser = await require('playwright-core').chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage(); page.waitForTimeout = async () => {};
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
    <div role="dialog"><h2>Bài viết của Chủ bài</h2><strong><a href="/groups/demo/user/1234">Chủ bài</a></strong><a href="/photo/?fbid=23&set=pcb.123">Ảnh</a>
    <div role="article" aria-label="Bình luận dưới tên Khách A vào 2 phút trước"><a href="/groups/demo/user/5678">Khách A</a><span lang="vi">mã này còn không bạn</span>
      <a href="?comment_id=10">2 phút</a><button aria-controls="entry">Phản hồi</button></div>
    <div id="entry" hidden><div role="textbox" contenteditable="true" aria-label="Trả lời Khách A"><span contenteditable="false">Khách A</span> </div></div>
    <div role="textbox" contenteditable="true" aria-label="Bình luận dưới tên Chủ bài" style="height:24px"></div></div>
    <script>window.submitted=[];document.querySelector('button').onclick=()=>document.querySelector('#entry').hidden=false;
      document.querySelector('#entry').onkeydown=e=>{if(e.key!=='Enter')return;e.preventDefault();const value=e.target.innerText.trim();submitted.push(value);document.querySelector('#entry').remove();
        document.querySelector('[role=dialog]').insertAdjacentHTML('beforeend','<div role="article" aria-label="Phản hồi dưới tên Chủ bài vào 1 phút trước"><a href="/groups/demo/user/1234">Chủ bài</a><span lang="vi">'+value+'</span><a href="?comment_id=10&reply_comment_id=21">1 phút</a></div>');};</script>` }));
  for (let i = store.openBudget('ba', store.settings()); i > 0; i--) x.prepare("INSERT INTO pact(acc,kind,t) VALUES('ba','up',?)").run(Date.now());
  say('mã này còn không bạn', 'Khách A');
  x.exec("UPDATE pcmt SET replyAt = 1, authorId = '5678'");
  const runner = new AccountRunner({ db, store }, { id: 'ba', name: 'Chủ bài' });
  runner.page = page; runner.launch = async () => {}; runner.log = () => {};
  await runner.maintenance();
  const sent = await page.evaluate(() => window.submitted);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Khách A.*còn/s);
  assert.equal(x.prepare('SELECT replied FROM pcmt').get().replied, 1);
  assert.equal(store.countToday('ba', 'reply'), 1);
  assert.equal(post().buyers, 1);
});
