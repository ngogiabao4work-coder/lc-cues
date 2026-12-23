'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempRoot = fs.realpathSync(os.tmpdir());
const dataDir = fs.mkdtempSync(path.join(tempRoot, 'lc-radar-sales-'));
process.env.LCR_DATA_DIR = dataDir;
test.after(() => {
  const target = fs.realpathSync(dataDir);
  if (path.dirname(target) === tempRoot) fs.rmSync(target, { recursive: true, force: true });
});

const { DB } = require('../src/db');
const { PostEngine, dayKey } = require('../src/poster');
const { offerText, priceLong } = require('../src/match');

function fixture(t) {
  // Đứng ở giữa trưa: phiên xếp "hôm nay" không được thành "Quá giờ" khi bộ test chạy qua nửa đêm.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 20, 12).getTime() });
  const db = new DB(':memory:');
  db.saveSettings({ postAuto: true, postShuffle: false, postSkipDead: false, postWindow: ['00:00', '23:59'] });
  const engine = new PostEngine(db);
  clearInterval(engine.timer);
  const st = engine.store, x = st.x;
  t.after(() => x.close());
  const items = [
    { id: 'stock', name: 'Ngọn Predator Revo 12.4', status: 'Còn hàng', price: 7600000 },
    { id: 'sold', name: 'Chuôi Peri PS05', status: 'Đã bán', price: 7000000 },
    { id: 'price', name: 'Ngọn Cuetec Cynergy', status: 'Còn hàng', cost: 4400000 }
  ];
  db.upsertItems(items, { replace: true });
  const groups = ['review-one', 'review-two'].map(gid => ({ gid, name: gid, url: 'https://www.facebook.com/groups/' + gid }));
  const list = st.saveList({ name: 'Nhóm thử', groups });
  const job = (itemId, overrides = {}) => st.job(st.saveJob({
    itemId, title: 'Món thử', acc: 'ba', captions: { ba: 'Món thử dùng trong kiểm thử' }, lists: [list],
    groupMode: 'list', timeMode: 'auto', ...overrides
  }));
  const run = (job, kind = 'ngay') => Number(x.prepare("INSERT INTO prun (jobId, acc, kind, status, createdAt) VALUES (?, 'ba', ?, 'cho', ?)")
    .run(job.id, kind, Date.now()).lastInsertRowid);
  const plan = job => Number(x.prepare("INSERT INTO pplan (acc, day, at, size, status, tasks) VALUES ('ba', ?, ?, 1, 'cho', ?)")
    .run(dayKey(Date.now()), Date.now(), JSON.stringify([{ jobId: job.id, gid: groups[0].gid }])).lastInsertRowid);
  const runner = engine.runner('ba');
  runner.launch = async () => { };
  return { db, engine, st, x, job, run, plan, runner, groups, items };
}

test('giữ kho cũ nếu dữ liệu đầu vào lỗi hoặc giao dịch ghi bị gián đoạn', t => {
  const { db, x, items } = fixture(t);
  const stock = () => x.prepare('SELECT id, name FROM items ORDER BY id').all();
  const before = stock();
  assert.throws(() => db.upsertItems([{ id: 'bad', name: null }], { replace: true }), /thiếu mã hoặc tên/);
  assert.deepEqual(stock(), before);
  x.exec("CREATE TRIGGER abort_stock BEFORE INSERT ON items WHEN NEW.id = 'fail' BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END");
  assert.throws(() => db.upsertItems([items[0], { id: 'fail', name: 'Món thử' }], { replace: true }), /fixture write failed/);
  assert.deepEqual(stock(), before);
  db.setItemKeys('stock', ['revo124']);
  db.upsertItems([{ ...items[0], name: 'Ngọn Revo đã cập nhật' }], { replace: true });
  assert.equal(stock().length, 1);
  assert.equal(x.prepare("SELECT keys FROM items WHERE id = 'stock'").get().keys, '["revo124"]');
});

test('giá vốn không xuất hiện trong báo giá hoặc bình luận đầu', t => {
  const { db, st, job, items } = fixture(t);
  assert.equal(st.priceOf(job('price')), '');
  assert.equal(db.itemsInStock().find(item => item.id === 'price').priceTxt, '');
  assert.doesNotMatch(offerText(items[2]), /4m4/);
  assert.match(offerText(items[0]), /7m6/);
  assert.equal(priceLong(7990000), '8m');
  assert.equal(priceLong(-1000000), '');
});

test('lịch tự xếp kiểm kho khi chạy và giữ lý do cho món chưa liên kết', async t => {
  const { st, x, job, plan, runner } = fixture(t);
  let calls = 0;
  runner.postOne = async () => { calls++; return { status: 'ok' }; };
  for (const itemId of ['sold', 'gone', '']) {
    await runner.execPlan(plan(job(itemId)));
  }
  assert.equal(calls, 0);
  assert.equal(x.prepare("SELECT COUNT(*) n FROM pplan WHERE msg LIKE '%không còn hợp lệ%'").get().n, 3);
  assert.match(st.stockIssue(job('')), /gắn món/i);
  assert.equal(st.stockIssue(job(''), true), '');
  st.dirSold = itemId => itemId === 'stock';
  assert.match(st.stockIssue(job('stock')), /thư mục Đã Bán/);
});

test('dừng ngay giữa lượt khi kho đổi trạng thái, giữ số nhóm đã xác nhận', async t => {
  const { db, x, job, run, runner, items } = fixture(t);
  let calls = 0;
  const id = run(job('stock'), 'lich');
  runner.postOne = async () => { calls++; return { status: 'ok' }; };
  runner.gapBetween = async () => db.upsertItems([{ ...items[0], status: 'Đã bán' }]);
  await runner.execRun(id);
  const row = x.prepare('SELECT * FROM prun WHERE id = ?').get(id);
  assert.equal(calls, 1);
  assert.equal(row.ok, 1);
  assert.equal(row.status, 'dung');
  assert.match(row.msg, /đã bán/);
});

test('hủy lượt và phiên đã vào hàng đợi, giữ lịch tương lai', t => {
  const { engine, x, job, plan, runner } = fixture(t);
  runner.busy = true;
  const j = job('stock'), queued = engine.enqueueRun(j, 'ba', 'lich', 'fixture-slot');
  assert.ok(queued);
  assert.equal(engine.enqueueRun(j, 'ba', 'lich', 'fixture-slot'), 0);
  const queuedPlan = plan(j), future = plan(j);
  runner.enqueue({ kind: 'plan', id: queuedPlan });
  engine.stop('ba');
  assert.deepEqual(runner.queue, []);
  assert.equal(runner.stopFlag, true);
  assert.equal(x.prepare('SELECT status FROM prun WHERE id = ?').get(queued).status, 'dung');
  assert.equal(x.prepare('SELECT status FROM pplan WHERE id = ?').get(queuedPlan).status, 'bo');
  assert.equal(x.prepare('SELECT status FROM pplan WHERE id = ?').get(future).status, 'cho');
});

test('lượt gửi có bản ghi trước khi xác nhận và giữ khóa đối soát qua lần mở lại', t => {
  const { db, st, x, job, groups } = fixture(t);
  const j = job('stock'), other = job('stock');
  const [g, nextGroup] = groups;
  const id = st.beginPublication(j, g, 'ba', 'Nội dung');
  assert.equal(x.prepare('SELECT status FROM ppost WHERE id = ?').get(id).status, 'gui');
  assert.equal(st.beginPublication(other, g, 'gb', 'Nội dung'), 0);
  assert.equal(st.unresolved(j, nextGroup.gid), false);
  const restarted = new PostEngine(db);
  clearInterval(restarted.timer);
  assert.equal(restarted.store.reviewPublications()[0].status, 'khong_ro');
  assert.throws(() => st.resolvePublication(id, 'ok', 'https://www.facebook.com/groups/review-two/posts/123'), /đúng nhóm/);
  const expected = 'https://www.facebook.com/groups/review-one/posts/123';
  assert.equal(st.resolvePublication(id, 'ok', 'https://m.facebook.com/groups/review-one/permalink/123/?ref=feed').link, expected);
  assert.equal(st.unresolved(j, g.gid), false);
  assert.throws(() => st.resolvePublication(id, 'khong_len'), /đã được xử lý/);
  const next = st.beginPublication(other, g, 'gb', 'Nội dung');
  st.finishPublication(next, 'cho_duyet', '', st.settings());
  assert.throws(() => st.resolvePublication(next, 'ok', expected), /đã được ghi nhận/);
  st.resolvePublication(next, 'khong_len');
  assert.equal(st.unresolved(other, g.gid), false);
});

test('phản hồi yêu cầu đúng bài, đúng tồn kho và khách chưa xử lý', async t => {
  const { st, x, job, groups, runner, db, items } = fixture(t);
  const j = job('stock'), [g] = groups;
  const link = g.url + '/posts/123';
  const id = st.beginPublication(j, g, 'ba', 'Nội dung');
  st.finishPublication(id, 'ok', link, st.settings());
  const commentId = x.prepare("INSERT INTO pcmt (postId, author, text, buyer, verified) VALUES (?, 'Khách', 'còn hàng không', 1, 1)").run(id).lastInsertRowid;
  const p = x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  runner.page = { url: () => link, goto: async () => { throw new Error('mạng lỗi'); } };
  assert.equal(await runner.openPublication(p), false);
  runner.page = { url: () => link, waitForTimeout: async () => {}, evaluate: async () => '',
    goto: async () => ({ ok: () => true }) };
  assert.equal(await runner.openPublication(p), true);
  assert.equal(runner.commentAllowed(p, 'reply', commentId), true);
  x.prepare('UPDATE pcmt SET handled = 1 WHERE id = ?').run(commentId);
  assert.equal(runner.commentAllowed(p, 'reply', commentId), false);
  runner.page.url = () => g.url + '/posts/999';
  assert.equal(await runner.openPublication(p), false);
  assert.equal(runner.commentAllowed(p, 'first'), false);
  runner.page.url = () => link;
  db.upsertItems([{ ...items[0], status: 'Đã bán' }]);
  assert.equal(runner.commentAllowed(p, 'up'), false);
});

test('Xu hướng đưa loại sản phẩm lạ về nhóm chưa phân loại', t => {
  const { db, x } = fixture(t);
  const now = Date.now();
  x.prepare(`INSERT INTO posts (id, text, capturedAt, postedApprox, intent, ptype, brand, own, source, region)
    VALUES ('fixture-trend', 'Tìm mua gậy Predator', ?, ?, 'MUA', 'Loại cũ', 'Predator', 0, 'rule', 'HCM')`).run(now, now);
  const trend = db.trend(7);
  assert.equal(trend.heat.find(row => row.brand === 'Predator').MUA, 1);
});
