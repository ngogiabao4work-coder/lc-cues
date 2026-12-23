'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(temp, 'lcr-up-block-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });
const { DB } = require('../src/db');
const { AccountRunner, PostStore } = require('../src/poster');
const { upRates } = require('../src/post-report');
const upBlock = require('../src/up-block');

const H = 3600e3, DAY = 24 * H, NOW = new Date(2026, 11, 20, 10).getTime();
const link = (gid, id) => `https://www.facebook.com/groups/${gid}/posts/${id}`;
function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  t.after(() => x.close());
  db.upsertItems([{ id: 'demo', name: 'Món mẫu', status: 'Còn hàng', price: 1500000 }]);
  db.saveSettings({ postAuto: true, postUpOn: true, postFirstOn: true, postReplyOn: true, postWindow: ['00:00', '23:59'], postUpWindow: ['00:00', '23:59'],
    postAccounts: [{ id: 'a1', name: 'Acc Một' }, { id: 'a2', name: 'Acc Hai' }] });
  const jobId = store.saveJob({ title: 'Món mẫu', itemId: 'demo', acc: 'a1', captions: { a1: 'Bán cây mẫu', a2: 'Bán cây mẫu' } });
  let n = 100;
  const post = (gid, { acc = 'a1', slots = [NOW - 60e3], check = 0, first = 0 } = {}) => {
    const id = ++n;
    x.prepare(`INSERT INTO ppost(id,jobId,itemId,acc,gid,groupName,status,link,postedAt,nextCheckAt,firstAt,firstDone,upsMax,nextUpAt)
      VALUES(?,?,'demo',?,?,?,'ok',?,?,?,?,?,0,0)`).run(id, jobId, acc, gid, 'Nhóm ' + gid, link(gid, id), NOW - 2 * H, check || NOW + DAY, first, first ? 0 : 1);
    slots.forEach((at, i) => x.prepare("INSERT INTO pup(postId,n,at) VALUES(?,?,?)").run(id, i + 1, at));
    if (slots.length) store.syncUp(id);
    return id;
  };
  const get = id => x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  const slots = id => x.prepare('SELECT at, doneAt, skipNote FROM pup WHERE postId = ? ORDER BY n').all(id);
  return { db, store, x, post, get, slots, jobId };
}
const p1 = { id: 1, acc: 'a1', gid: 'A', groupName: 'Nhóm A' }, p2 = { ...p1, id: 2 }, p3 = { ...p1, id: 3 };
const miss = (...args) => upBlock.miss(...args).until;

test('hai bài khác nhau liền không có ô, cách đủ lâu, thì ngưng 5 ngày riêng acc đó; hết hạn thử lại một lần', t => {
  const { x } = fixture(t);
  assert.equal(miss(x, p1, NOW), 0);
  assert.equal(miss(x, p2, NOW + 5 * 60e3), 0, 'hai bài mở sát nhau chỉ tính một lần');
  assert.equal(upBlock.until(x, 'a1', 'A', NOW + 5 * 60e3), 0);
  const end = miss(x, p2, NOW + H);
  assert.equal(end, NOW + H + 5 * DAY);
  assert.equal(upBlock.until(x, 'a1', 'A', end - 1), end);
  assert.equal(upBlock.until(x, 'a2', 'A', end - 1), 0, 'acc khác vẫn up');
  assert.equal(upBlock.until(x, 'a1', 'B', end - 1), 0, 'nhóm khác vẫn up');
  assert.equal(miss(x, p3, NOW + DAY), 0, 'đang ngưng thì không kéo dài thêm');
  assert.equal(upBlock.until(x, 'a1', 'A', end), 0, 'hết hạn');
  assert.equal(miss(x, p3, end + H), end + H + 5 * DAY, 'thử lại vẫn không có thì ngưng tiếp ngay');
});

test('up được thì xoá đếm, phải đủ hai lần mới ngưng', t => {
  const { x } = fixture(t);
  miss(x, p1, NOW);
  upBlock.clear(x, p3);
  assert.equal(miss(x, p2, NOW + H), 0);
  assert.ok(miss(x, p3, NOW + 2 * H));
});

test('một bài bị khoá bình luận: chỉ thôi up bài đó, không ngưng nhóm dù thử bao nhiêu lần, bài khác up được cũng không mở lại nó', t => {
  const { store, x, post, slots } = fixture(t), s = () => store.settings();
  const locked = post('A', { slots: [NOW - 60e3, NOW + 3 * H, NOW + 6 * H], first: NOW - 1 }), good = post('A');
  const p = { ...p1, id: locked }, ok = { ...p1, id: good };
  assert.deepEqual(upBlock.miss(x, p, NOW - 2 * H), { until: 0, stopped: false });
  assert.deepEqual(upBlock.miss(x, p, NOW - 2 * H + 60e3), { until: 0, stopped: false }, 'sát nhau chưa tính');
  upBlock.clear(x, ok);   // bài khác up được ở giữa: không xoá số đếm riêng của bài bị khoá
  assert.deepEqual(upBlock.miss(x, p, NOW - H), { until: 0, stopped: true });
  assert.deepEqual(upBlock.miss(x, p, NOW), { until: 0, stopped: false });
  upBlock.clear(x, ok);
  assert.deepEqual(upBlock.list(store, NOW), []);
  assert.deepEqual(store.dueFirst('a1', NOW, 1), [], 'thôi thử bình luận đầu');
  assert.deepEqual(store.selectUps('a1', s(), NOW).map(q => q.id), [good]);
  assert.deepEqual(slots(locked).map(r => r.skipNote), [upBlock.NOTE, '', ''], 'lượt chưa tới giờ thì tới giờ mới bỏ');
  store.selectUps('a1', s(), NOW + 3 * H + 1);
  assert.deepEqual(slots(locked).map(r => r.skipNote), [upBlock.NOTE, upBlock.NOTE, '']);
  assert.equal(upRates(store, 'today', NOW).total.noBox, 2);
  assert.deepEqual(upBlock.resume(store, { acc: 'a1', gid: 'A' }), { ok: true });
  assert.equal(upBlock.postStopped(x, locked), false);
});

test('đang ngưng: bỏ đúng lượt tới giờ, giữ lượt sau, không dồn, không thêm lượt cho nhóm khác, đếm đúng lý do', t => {
  const { store, x, post, slots } = fixture(t), s = () => store.settings();
  const a = post('A', { slots: [NOW - 60e3, NOW + 3 * H] }), late = post('A', { slots: [NOW - 5 * H] });
  const other = post('B', { slots: [NOW - 60e3, NOW + 3 * H] }), acc2 = post('A', { acc: 'a2' });
  const total = () => x.prepare('SELECT COUNT(*) n FROM pup').get().n, before = total();
  upBlock.miss(x, p1, NOW - 2 * H); upBlock.miss(x, p2, NOW - H);
  assert.deepEqual(store.selectUps('a1', s(), NOW).map(p => p.id), [other]);
  assert.deepEqual(store.selectUps('a2', s(), NOW).map(p => p.id), [acc2]);
  assert.deepEqual(slots(a).map(r => [r.doneAt, r.skipNote]), [[NOW, upBlock.NOTE], [0, '']]);
  assert.equal(slots(late)[0].skipNote, upBlock.NOTE);
  assert.deepEqual(slots(other).map(r => r.doneAt), [0, 0]);
  assert.equal(total(), before);
  assert.equal(store.countToday('a1', 'up'), 0);
  const up = upRates(store, 'today', NOW);
  assert.deepEqual([up.total.noBox, up.total.busy, up.total.skipped], [2, 0, 2]);
  // hết ngưng: lượt đã bỏ không quay lại
  const end = upBlock.until(x, 'a1', 'A', NOW);
  assert.ok(!store.selectUps('a1', s(), end + 1).some(p => p.id === a && p.slotAt < NOW));
});

test('đang ngưng: không lấy bình luận đầu; bấm cho up lại thì chạy như thường', t => {
  const { store, x, post } = fixture(t), id = post('A', { slots: [], first: NOW - 1 });
  assert.equal(store.dueFirst('a1', NOW, 3)[0].id, id);
  upBlock.miss(x, p1, NOW - 2 * H); upBlock.miss(x, p2, NOW - H);
  assert.deepEqual(store.dueFirst('a1', NOW, 3), []);
  const until = NOW - H + 5 * DAY;
  assert.deepEqual(upBlock.list(store, NOW), [{ acc: 'a1', accName: 'Acc Một', gid: 'A', name: 'Nhóm A', url: 'https://www.facebook.com/groups/A', until, at: NOW - H }]);
  assert.deepEqual(upBlock.list(store, until), []);
  for (const bad of [null, {}, { acc: 'a1' }, { acc: 'a1', gid: "A' OR 1" }, { acc: 5, gid: 'A' }]) assert.throws(() => upBlock.resume(store, bad), e => e.http === 400);
  assert.deepEqual(upBlock.resume(store, { acc: 'a2', gid: 'A' }), { ok: true });
  assert.equal(upBlock.list(store, NOW).length, 1, 'không đụng acc khác');
  assert.deepEqual(upBlock.resume(store, { acc: 'a1', gid: 'A' }), { ok: true });
  assert.deepEqual(upBlock.list(store, NOW), []);
  assert.equal(store.dueFirst('a1', NOW, 3).length, 1);
  assert.equal(miss(x, p1, NOW), 0, 'đếm lại từ đầu');
});

/* ---------- trang bài giả ---------- */
const BOX = '<div role="textbox" contenteditable="true" aria-label="Viết bình luận công khai" style="height:24px"></div>';
const LIKE = '<div role="button" aria-label="Thích">Thích</div>';
const html = (id, body) => `<!doctype html><meta charset="utf-8"><div role="main"><div role="article"><a href="/photo/?fbid=1&set=pcb.99999">Ảnh</a><div role="button">Bình luận</div>${BOX}</div></div>
  <div role="dialog"><h2>Bài viết của Acc Một</h2><strong><a href="/groups/A/user/1">Acc Một</a></strong><a href="/photo/?fbid=2&set=pcb.${id}">Ảnh</a>${body}</div>`;
const KHACH = `<div role="article" aria-label="Bình luận dưới tên Khách vào 2 phút trước"><a href="/groups/A/user/77">Khách</a><span lang="vi">xin giá</span><a href="?comment_id=10">2 phút</a>
  <div role="button">Thích</div><div role="button">Phản hồi</div></div>`;
const SEND = `<script>document.querySelector('[role=dialog] [role=textbox]').onkeydown=e=>{if(e.key!=='Enter')return;e.preventDefault();const v=e.target.innerText;e.target.innerText='';
  document.querySelector('[role=dialog]').insertAdjacentHTML('beforeend','<div role="article" aria-label="Bình luận dưới tên Acc Một vào 1 phút trước"><a href="/groups/A/user/1">Acc Một</a><span lang="vi">'+v+'</span><a href="?comment_id=21">1 phút</a></div>')}</script>`;
async function open(t, f, bodies, acc = { id: 'a1', name: 'Acc Một' }) {
  const page = await f.browser.newPage(), runner = new AccountRunner({ db: f.db, store: f.store }, acc), opened = [], logs = [];
  page.waitForTimeout = async () => {};
  await page.route('**/*', r => {
    const m = r.request().url().match(/groups\/(\w+)\/posts\/(\d+)/);
    if (!m) return r.abort();
    opened.push(m[1] + '/' + m[2]);
    return r.fulfill({ contentType: 'text/html', body: html(m[2], bodies[m[2]] ?? bodies[m[1]]) });
  });
  runner.page = page; runner.launch = async () => {}; runner.log = (level, msg) => logs.push(msg);
  return { page, runner, opened, logs };
}
const browserTest = (name, fn) => test(name, { skip: !require('./has-browser')() }, async t => {
  const browser = await require('playwright-core').chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  await fn(t, { browser, ...fixture(t) });
});

browserTest('chỉ tính khi bài hiện đủ mà không có ô; tải dở, sai khung, có nút, giá đổi, mất mạng, đóng trình duyệt thì không', async (t, f) => {
  const count = gid => f.x.prepare('SELECT misses FROM up_block WHERE gid = ?').get(gid)?.misses || 0;
  const cases = {
    khong: [LIKE, true], khach: [LIKE + KHACH, true],
    chuahien: ['', false], chicokhach: [KHACH, false], dangtai: [LIKE + '<div role="progressbar" style="height:9px">.</div>', false],
    nut: [LIKE + '<div role="button">Để lại bình luận</div>', false], haio: [LIKE + BOX + BOX, false], oan: [LIKE + `<div hidden>${BOX}</div>`, false],
    olac: [LIKE + '<div role="textbox" contenteditable="true" aria-label="Trả lời dưới tên Acc Một" style="height:9px"></div>', false]
  };
  const bodies = Object.fromEntries(Object.entries(cases).map(([k, [body]]) => [k, body]));
  const { page, runner } = await open(t, f, { ...bodies, sai: LIKE, gia: LIKE, mang: LIKE, dong: LIKE });
  const send = async (gid, { price = '1.500k', before = null } = {}) => {
    const p = f.get(f.post(gid)), snapshot = f.store.upSnapshot(f.store.job(f.jobId));
    await page.goto(p.link);
    await before?.();
    return runner.sendPublicationComment(p, 'up', 'còn nha', price, null, snapshot);
  };
  for (const [gid, [, counted]] of Object.entries(cases)) {
    const r = await send(gid);
    assert.deepEqual([r.attempted, r.confirmed, r.code === upBlock.NO_BOX, count(gid)], [false, false, counted, +counted], gid);
  }
  let r = await send('sai', { before: () => page.evaluate(() => document.querySelector('[role=dialog] a[href*=pcb]').href = '/photo/?set=pcb.5') });
  assert.equal(r.code, undefined); assert.equal(count('sai'), 0, 'không nhận ra khung bài');
  r = await send('gia', { before: () => { page.waitForTimeout = async () => { f.db.upsertItems([{ id: 'demo', name: 'Món mẫu', status: 'Còn hàng', price: 1400000 }]); }; } });
  assert.equal(r.code, ''); assert.equal(count('gia'), 0, 'giá vừa đổi trong lúc xem');
  page.waitForTimeout = async () => {};
  r = await send('mang', { before: () => page.context().setOffline(true) });
  assert.equal(r.code, ''); assert.equal(count('mang'), 0, 'mất mạng');
  await page.context().setOffline(false);
  await send('dong', { before: () => { page.waitForTimeout = async () => { await page.close(); }; } }).then(q => assert.equal(q.code, ''), () => {});
  assert.equal(count('dong'), 0, 'đóng trình duyệt');
});

browserTest('hai acc chạy song song: lý do của acc này không lẫn sang acc kia', async (t, f) => {
  const one = await open(t, f, { A: LIKE }), two = await open(t, f, { A: '' }, { id: 'a2', name: 'Acc Hai' });
  const send = async ({ page, runner }, acc) => {
    const p = f.get(f.post('A', { acc }));
    await page.goto(p.link);
    return runner.sendPublicationComment(p, 'up', 'còn nha', '', null, f.store.upSnapshot(f.store.job(f.jobId)));
  };
  const [a, b] = await Promise.all([send(one, 'a1'), send(two, 'a2')]);
  assert.deepEqual([a.code, b.code], [upBlock.NO_BOX, '']);
  assert.deepEqual(f.x.prepare('SELECT acc FROM up_block').all().map(r => r.acc), ['a1']);
});

browserTest('cả vòng: ngưng ngay ở bài thứ hai, bài khác cùng nhóm không mở nữa, nhóm khác vẫn up, khách vẫn được đọc', async (t, f) => {
  const { runner, opened, logs } = await open(t, f, { A: LIKE + KHACH, B: LIKE + BOX + SEND });
  upBlock.miss(f.x, p1, NOW - H);
  upBlock.miss(f.x, { id: 4, acc: 'a1', gid: 'B', groupName: 'Nhóm B' }, NOW - H);
  const a1 = f.post('A', { slots: [NOW - 2 * 60e3] });
  await runner.maintenance();
  assert.deepEqual(opened, ['A/' + a1]);
  assert.equal(f.slots(a1)[0].skipNote, upBlock.NOTE);
  assert.deepEqual(logs.filter(l => l.startsWith('⏸')), ['⏸ Nhóm A: không có ô bình luận → ngưng up ở nhóm này đến 25/12, vẫn trả lời khách']);
  assert.equal(f.x.prepare("SELECT COUNT(*) n FROM pcmt WHERE buyer = 1 AND replyAt > 0").get().n, 1, 'đã đọc khách và hẹn trả lời');
  // Vòng sau: bài mới của A không được mở chỉ để up, bài tới hẹn đọc bình luận vẫn mở, B up được và xoá đếm.
  t.mock.timers.setTime(NOW + 60e3);
  opened.length = 0;
  const only = f.post('A'), read = f.post('A', { slots: [NOW - 60e3, NOW + 3 * H], check: NOW }), b = f.post('B');
  await runner.maintenance();
  assert.deepEqual([...opened].sort(), ['A/' + read, 'B/' + b].sort());
  assert.equal(f.slots(only)[0].skipNote, upBlock.NOTE);
  assert.deepEqual(f.slots(read).map(r => r.skipNote), [upBlock.NOTE, '']);
  assert.deepEqual([f.slots(b)[0].skipNote, f.store.countToday('a1', 'up')], ['', 1]);
  assert.equal(f.x.prepare("SELECT 1 FROM up_block WHERE gid = 'B'").get(), undefined);
  assert.equal(f.x.prepare("SELECT COUNT(*) n FROM pcmt WHERE postId = ? AND buyer = 1").get(read).n, 1);
});

browserTest('một bài bị khoá bình luận, bài khác cùng nhóm có ô: thôi mở bài khoá, bài khác vẫn up, khách của bài khoá vẫn được đọc', async (t, f) => {
  const bodies = { A: LIKE + BOX + SEND }, { runner, opened, logs } = await open(t, f, bodies);
  const locked = f.post('A', { slots: [NOW - 60e3, NOW + 4 * H] }), good = f.post('A', { slots: [NOW + 4 * H] });
  bodies[locked] = LIKE + KHACH;
  await runner.maintenance();
  f.x.exec('UPDATE pcmt SET replyAt = 0, seenAt = 1');   // khách đã được trả lời từ lâu, chỉ còn xét lượt up
  t.mock.timers.setTime(NOW + 100 * 60e3);
  await runner.maintenance();
  assert.equal(opened.filter(o => o === 'A/' + locked).length, 2);
  assert.deepEqual(logs.filter(l => l.startsWith('⏸')), [`⏸ Nhóm A: bài "${locked}" không có ô bình luận → thôi up riêng bài này, vẫn trả lời khách`]);
  assert.deepEqual(upBlock.list(f.store), []);
  opened.length = 0;
  t.mock.timers.setTime(NOW + 4 * H + 60e3);
  f.x.prepare('UPDATE ppost SET nextCheckAt = ?').run(NOW + DAY);
  await runner.maintenance();
  assert.deepEqual(opened, ['A/' + good]);
  assert.deepEqual(f.slots(locked).map(r => r.skipNote), [upBlock.NOTE, upBlock.NOTE]);
  assert.deepEqual([f.slots(good)[0].skipNote, f.store.countToday('a1', 'up')], ['', 1]);
  // tới hẹn đọc bình luận thì vẫn mở bài khoá
  opened.length = 0;
  f.x.prepare('UPDATE ppost SET nextCheckAt = 1 WHERE id = ?').run(locked);
  await runner.maintenance();
  assert.deepEqual(opened, ['A/' + locked]);
  assert.equal(f.x.prepare('SELECT COUNT(*) n FROM pcmt WHERE postId = ? AND buyer = 1').get(locked).n, 1);
});
