'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-up-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const UP = require('../src/up-plan');
const db = new DB(), st = new PostStore(db), x = db.db;
const H = 3600e3, DAY = 86400e3, MIN = 60e3;
const at = (d, h, m = 0) => new Date(2026, 11, 17 + d, h, m, 0, 0).getTime();
db.saveSettings({ postUpOn: true, postUpPerDay: 5, postUpDays: 3, postUpPricePct: 20 });

function job(price = 1500000, priceUp = 1400000) {
  const r = x.prepare("INSERT INTO pjob (title, kind, active, status, price, priceUp, acc, captions, upTexts, firstTexts, images) VALUES ('Gậy test','kygui',1,'dang',?,?,'ba','{}','[]','[]','[]')").run(price, priceUp);
  return Number(r.lastInsertRowid);
}
function post(jobId, { acc = 'ba', gid = 'g' + Math.random(), postedAt, firstAt = 0, firstDone = 0 } = {}) {
  return Number(x.prepare("INSERT INTO ppost (jobId, acc, gid, status, link, postedAt, firstAt, firstDone, title) VALUES (?,?,?, 'ok', 'https://www.facebook.com/groups/1/posts/9', ?, ?, ?, 'Gậy test')").run(jobId, acc, gid, postedAt, firstAt, firstDone).lastInsertRowid);
}
const slots = id => x.prepare('SELECT * FROM pup WHERE postId = ? ORDER BY at').all(id);
const S = () => st.settings();

test('bài mới: lập đủ 14 lần up (bình luận đầu là lần 1) trong 3 ngày, cách nhau ≥ 90 phút, trong khung 7–23h', () => {
  const now = at(0, 9), id = post(job(), { postedAt: now, firstAt: now + 10 * MIN });
  assert.equal(st.planUps(id, S(), now), 14);
  const r = slots(id);
  assert.ok(r[0].at >= now + 70 * MIN, 'lần up đầu cách bình luận đầu ≥ 60 phút');
  for (let i = 1; i < r.length; i++) assert.ok(r[i].at - r[i - 1].at >= 90 * MIN);
  for (const q of r) { const d = new Date(q.at), m = d.getHours() * 60 + d.getMinutes(); assert.ok(m >= 420 && m <= 1380); }
  const perDay = new Map(); for (const q of r) perDay.set(UP.startOfDay(q.at), (perDay.get(UP.startOfDay(q.at)) || 0) + 1);
  assert.deepEqual([...perDay.values()], [4, 5, 5]);   // ngày 1 có 4 vì bình luận đầu là lần thứ 5... xem dưới
  const p = x.prepare('SELECT ups, upsMax, nextUpAt FROM ppost WHERE id = ?').get(id);
  assert.equal(p.upsMax, 14); assert.equal(p.ups, 0); assert.equal(p.nextUpAt, r[0].at);
  assert.equal(st.planUps(id, S(), now), 0, 'lập lịch lần hai không nhân đôi');
});

test('20% lần up có giá: đúng số lượng, không hai lần liền nhau, lần 1 (bình luận đầu) không bao giờ có giá', () => {
  const now = at(0, 9), id = post(job(), { postedAt: now, firstAt: now + 10 * MIN });
  st.planUps(id, S(), now);
  const price = slots(id).filter(q => q.kind === 'price').map(q => q.n);
  assert.equal(price.length, 3);
  for (const n of price) { assert.ok(n >= 2); assert.ok(!price.includes(n + 1)); }
});

test('up có giá điền đúng Giá up (khác giá đăng), up thường không chứa số tiền', () => {
  const id = post(job(1500000, 1400000), { postedAt: at(0, 9) }), s = { ...S(), upPriceTexts: ['{giá} nha ae, ib e'] };
  const c = st.upComment({ id, jobId: x.prepare('SELECT jobId FROM ppost WHERE id=?').get(id).jobId, acc: 'ba', firstText: '' }, s, 'price');
  assert.ok(/1[.,]?4|1tr4|1m4|1,4/i.test(c.text), 'giá up 1.4tr: ' + c.text);
  assert.ok(!/1[.,]?5|1tr5/i.test(c.text), 'không dùng giá đăng');
});

test('hết lượt: bỏ up có giá trước, rồi bài mới, ghi skipNote "hết lượt hôm nay"', () => {
  const now = at(1, 12), j = job();
  db.saveSettings({ postUpShare: 0.1 });   // ngân sách rất nhỏ
  const ids = [];
  for (let i = 0; i < 3; i++) { const id = post(j, { postedAt: now - 2 * H - i * DAY, acc: 'ba' }); ids.push(id); x.prepare('INSERT INTO pup (postId,n,at,kind) VALUES (?,?,?,?)').run(id, 5, now - 20 * MIN, i === 0 ? 'price' : 'up'); st.syncUp(id); }
  db.saveSettings({ postUpShare: 0.6 });
  // đặt ngân sách còn đúng 1 lượt (bất kể giới hạn nào chặn trước)
  while (Math.min(st.upBudget('ba', S()), st.commentBudget('ba', S())) > 1) st.act('ba', 'up');
  const picked = st.selectUps('ba', S(), now, 5);
  assert.equal(picked.length, 1);
  assert.notEqual(picked[0].id, ids[0], 'lần up có giá bị bỏ trước');
  assert.equal(x.prepare('SELECT skipNote FROM pup WHERE postId = ?').get(ids[0]).skipNote, 'hết lượt hôm nay');
  assert.equal(x.prepare('SELECT COUNT(*) n FROM pup WHERE skipNote = ?').get('hết lượt hôm nay').n, 2);
});

test('bài có người bình luận trong 2 giờ qua: chỉ bỏ đúng lần này, các lần sau vẫn giữ', () => {
  const now = at(1, 15), id = post(job(), { postedAt: now - 5 * H, acc: 'gb' });
  x.prepare('INSERT INTO pup (postId,n,at,kind) VALUES (?,?,?,?)').run(id, 3, now - 10 * MIN, 'up');
  x.prepare('INSERT INTO pup (postId,n,at,kind) VALUES (?,?,?,?)').run(id, 4, now + 3 * H, 'up'); st.syncUp(id);
  x.prepare("INSERT INTO pcmt (postId, author, text, kind, seenAt) VALUES (?, 'Khách', 'bao nhiêu', 'MUA', ?)").run(id, now - 60 * MIN);
  assert.deepEqual(st.selectUps('gb', S(), now), []);
  const r = slots(id);
  assert.equal(r[0].skipNote, 'bài đang tự nổi'); assert.equal(r[1].doneAt, 0);
  const p = x.prepare('SELECT ups, upsMax, nextUpAt FROM ppost WHERE id = ?').get(id);
  assert.equal(p.ups, 1); assert.equal(p.upsMax, 2); assert.equal(p.nextUpAt, now + 3 * H);
});

test('món đã bán / tắt: không còn up nào được chọn', () => {
  const now = at(1, 16), j = job(), id = post(j, { postedAt: now - 5 * H, acc: 'ba' });
  x.prepare('INSERT INTO pup (postId,n,at,kind) VALUES (?,?,?,?)').run(id, 3, now - 5 * MIN, 'up'); st.syncUp(id);
  x.prepare("UPDATE pjob SET status = 'daban' WHERE id = ?").run(j);
  assert.ok(!st.selectUps('ba', S(), now).some(p => p.id === id));
});

test('Facebook chặn → acc nghỉ up 24 giờ, không chọn up nào; hết hạn thì chạy lại', () => {
  const now = Date.now(), id = post(job(), { postedAt: now - 5 * H, acc: 'er' });
  x.prepare('INSERT INTO pup (postId,n,at,kind) VALUES (?,?,?,?)').run(id, 3, now - 5 * MIN, 'up'); st.syncUp(id);
  st.setUpPause('er', 24 * H, now);
  assert.ok(st.upPausedUntil('er', S()) >= now + 23 * H);
  assert.deepEqual(st.selectUps('er', S(), now), []);
  assert.equal(st.selectUps('er', S(), now + 25 * H, 1).length, 0, 'sau 25 giờ lỡ giờ >4h nên bỏ chứ không gửi dồn');
  assert.equal(slots(id)[0].skipNote, 'lỡ giờ (acc bận, không kịp mở bài)');
});

test('bài cũ 1 ngày chưa có lịch: lập lịch cho phần còn lại (≤ 2 ngày), không quá 3 ngày', () => {
  const now = at(1, 10), id = post(job(), { postedAt: now - DAY + 2 * H, firstDone: 1, firstAt: now - DAY + 2 * H });
  x.prepare("INSERT INTO pact (acc, kind, t, postId, text) VALUES ('ba','first',?,?,'x')").run(now - DAY + 2.2 * H, id);
  assert.equal(st.migrateUps(S(), now) >= 1, true);
  const r = slots(id);
  assert.ok(r.length >= 8 && r.length <= 14, 'còn lại ' + r.length);
  assert.ok(r.every(q => q.at > now && q.at < UP.endOf(now - DAY + 2 * H, 3)));
});
