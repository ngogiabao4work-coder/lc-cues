'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-up-advice-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { upSuggestion } = require('../src/post-report');
const { upAdvice, loadChanged, countFrom, MIN_SLOTS } = require('../src/up-advice');
test.after(() => fs.rmSync(process.env.LCR_DATA_DIR, { recursive: true, force: true }));

const row = o => { const r = { name: 'Acc Một', done: 0, unsure: 0, full: 0, hot: 0, busy: 0, ...o }; const { name, removed, done, unsure, ...why } = r; return { ...r, skipped: Object.values(why).reduce((a, b) => a + b, 0) }; };
const say = (o, perDay = 5, days = 7, more = {}) => upAdvice({ rows: [row(o)], days, perDay, ...more });

test('hết lượt là phần lớn: gợi ý giảm theo số lượt làm nổi', () => {
  const a = say({ done: 60, unsure: 2, full: 38 });
  assert.deepEqual([a.from, a.perDay], [5, 3]);
  assert.equal(a.text, '7 ngày qua bỏ 38% lượt up vì hết lượt trong ngày. Giảm còn 3 lần/ngày thì lượt up rải đều hơn.');
  assert.equal(say({ done: 75, full: 25 }).perDay, 4, 'giảm quá tay làm mất lượt đang up được');
  assert.equal(say({ done: 74, full: 26 }, 2), null, 'từ 2 xuống 1 mất nhiều hơn được');
  assert.equal(say({ full: 100 }).perDay, 1);
  assert.equal(say({ done: 5, full: 95 }).perDay, 1, 'không xuống dưới 1');
  assert.equal(say({ done: 60, full: 38 }, 1), null, 'đang 1 lần thì không còn gì để giảm');
  assert.equal(say({ done: 60, full: 38 }, 0), null);
  assert.match(say({ done: 60, full: 38 }, 5, 4, { span: 4 }).text, /^4 ngày qua /);
});
test('không bao giờ gợi ý bằng hoặc cao hơn mức đang đặt', () => {
  for (let perDay = 1; perDay <= 8; perDay++) for (let full = 0; full <= 100; full += 5) for (const busy of [0, 20, 60]) {
    const a = say({ done: 100 - full, full, busy }, perDay);
    if (a?.perDay !== undefined) assert.ok(Number.isInteger(a.perDay) && a.perDay >= 1 && a.perDay < perDay, JSON.stringify([perDay, full, busy, a]));
    if (a) assert.doesNotMatch(a.text, /tăng|nâng/i);
  }
});
test('giảm xong mà số liệu đúng như dự tính thì thôi, không giảm mãi', () => {
  const first = say({ done: 62, full: 38 });
  const demand = 100 * first.perDay / 5, done = Math.min(62, demand);
  assert.equal(say({ done, full: demand - done }, first.perDay), null);
});
test('chưa đủ số liệu hoặc tỷ lệ tốt thì im', () => {
  assert.equal(say({ done: 60, full: 38 }, 5, 2), null);
  assert.equal(say({ done: 1, full: MIN_SLOTS - 2 }), null);
  assert.equal(say({}), null);
  assert.equal(say({ done: 90, full: 10 }), null);
  assert.equal(say({ done: 85, unsure: 5, busy: 10 }), null);
});
test('lý do khác: acc bận và chưa xác nhận thì nói đúng lý do, tự nổi và lý do lạ thì im', () => {
  const busy = say({ done: 40, full: 20, busy: 40 });
  assert.equal(busy.perDay, undefined);
  assert.match(busy.text, /^7 ngày qua lỡ giờ 40% lượt up vì acc bận/);
  assert.match(say({ done: 50, unsure: 40, full: 10 }).text, /40% lượt up đã gửi nhưng chưa đọc lại được/);
  assert.equal(say({ done: 50, hot: 50 }), null);
  assert.equal(say({ done: 40, noBox: 50, busy: 10 }), null);
  assert.equal(say({ done: 40, full: 25, noBox: 35 }), null, 'hết lượt không phải phần lớn');
  assert.equal(say({ done: 40, constructor: 60 }), null);
});
test('một acc hết lượt không làm acc còn dư bị bớt quá tay', () => {
  const free = row({ done: 300 }), tight = row({ done: 60, full: 180 });
  const a = upAdvice({ rows: [free, tight], days: 7, perDay: 5 });
  const kept = n => Math.min(300, 300 * n / 5) + Math.min(60, 240 * n / 5);
  assert.ok(!a?.perDay || kept(a.perDay) >= 0.85 * 360, JSON.stringify(a));
  assert.equal(upAdvice({ rows: [free, row({ done: 10, full: 180 })], days: 7, perDay: 3 }), null);
});
test('acc đã gỡ không kéo gợi ý', () => {
  assert.equal(upAdvice({ rows: [row({ done: 90, full: 5 }), row({ full: 300, removed: true })], days: 7, perDay: 5 }), null);
});
test('mốc đổi: so giá trị, và chờ các bài xếp theo lịch cũ hết hạn', () => {
  const s = { upPerDay: 5, upDays: 3, upShare: 0.6 };
  assert.equal(loadChanged(s, { ...s, pace: 'cham' }), false);
  for (const o of [{ upPerDay: 3 }, { upDays: 2 }, { upShare: 0.5 }]) assert.equal(loadChanged(s, { ...s, ...o }), true);
  assert.equal(countFrom(0, 3), 0);
  assert.equal(countFrom(new Date(2026, 10, 10, 15).getTime(), 3), new Date(2026, 10, 13).getTime());
});

test('đọc từ dữ liệu: cố định 7 ngày, bỏ số liệu trước lần đổi, lịch đã xếp giữ nguyên', () => {
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db, at = d => new Date(2026, 10, d, 15).getTime(), now = at(20);
  try {
    db.saveSettings({ postAccounts: [{ id: 'A', name: 'Acc Một' }], postUpPerDay: 5, postUpDays: 3 });
    x.exec("INSERT INTO ppost(id,acc,status,link,postedAt) VALUES(1,'A','ok','L',0)");
    const act = x.prepare("INSERT INTO pact(acc,kind,t,postId,facebookCommentId) VALUES('A','up',?,1,?)");
    const slot = x.prepare("INSERT INTO pup(postId,n,at,doneAt,skipNote) VALUES(1,1,?,?,?)");
    let id = 0;
    const fill = (d, done, full) => { for (let i = 0; i < done; i++) act.run(at(d), String(++id)); for (let i = 0; i < full; i++) slot.run(at(d), at(d), 'hết lượt hôm nay'); };
    fill(12, 0, 500);   // ngoài 7 ngày
    slot.run(at(19), at(19), 'món đã bán'); slot.run(at(19), at(19), 'lý do mới lạ'); slot.run(at(21), 0, '');
    fill(18, 6, 4); fill(19, 6, 4);
    assert.equal(upSuggestion(store, now), null, 'mới 2 ngày');
    for (const d of [14, 15, 16, 17]) fill(d, 6, 4);
    assert.deepEqual([upSuggestion(store, now).perDay, /^7 ngày qua bỏ 40%/.test(upSuggestion(store, now).text)], [3, true]);

    db.saveSettings({ postUpPerDay: 3, postUpChangedAt: at(19) });
    assert.equal(upSuggestion(store, now), null, 'vừa đổi: không giảm tiếp từ số cũ');
    assert.equal(upSuggestion(store, at(21)), null, 'ngày 21 vẫn còn bài theo lịch cũ');
    for (const d of [20, 21]) fill(d, 0, 50);
    fill(22, 11, 1); fill(23, 11, 1); fill(24, 11, 1);
    assert.equal(upSuggestion(store, at(24) + 1), null, 'số mới đúng như dự tính');
    fill(24, 0, 30);
    const again = upSuggestion(store, at(24) + 1);
    assert.equal(again.perDay, 2);
    assert.match(again.text, /^3 ngày qua bỏ 50%/);
    db.saveSettings({ postUpOn: false });
    assert.equal(upSuggestion(store, at(24) + 1), null);
  } finally { db.db.close(); }
});
test('đổi số lần up: bài đã xếp giữ lịch cũ, bài mới theo số mới', () => {
  const db = new DB(':memory:'), store = new PostStore(db), now = new Date(2026, 10, 20, 7, 5).getTime();
  try {
    const post = id => { db.db.prepare("INSERT INTO ppost(id,acc,status,link,postedAt) VALUES(?,'A','ok','L',?)").run(id, now); return store.planUps(id, store.settings(), now); };
    db.saveSettings({ postUpPerDay: 5, postUpDays: 3 });
    assert.equal(post(1), 15);
    db.saveSettings({ postUpPerDay: 3 });
    assert.equal(store.migrateUps(store.settings(), now), 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) n FROM pup WHERE postId=1').get().n, 15);
    assert.equal(post(2), 9);
  } finally { db.db.close(); }
});
