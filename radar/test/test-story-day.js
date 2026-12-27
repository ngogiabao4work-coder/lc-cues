'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { read, save } = require('../src/story-day');
const { validate } = require('../public/story-model');

function fixture(t, count = 16) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const products = Array.from({ length: count }, (_, i) => ({
    id: 'test-' + i, name: 'Món thử ' + i, code: String(i), price: 500000 + i,
    photos: ['a', 'b', 'c', 'd'].map(s => '/test/' + i + '/' + s),
  }));
  return {
    sql, products,
    load: (source = 'stock') => read(sql, source, products),
    store: (state, source = 'stock') => save(sql, source, products, state),
  };
}

const slots = state => state.profiles.flatMap(profile => profile.slots);
const approval = state => ({ ...state, approveIds: slots(state).map(slot => slot.id) });

test('Story xếp hai hàng theo giờ Việt Nam, đủ 2 ảnh sạch, 2 giá, 1 ghép và hai món dự phòng', t => {
  const { load, store } = fixture(t);
  const day = load();
  assert.equal(day.day, new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }));
  assert.deepEqual(day.profiles.map(p => p.name), ['Bá Long','Eric']);
  assert.deepEqual(day.profiles.map(p => p.times[0]), ['08:00','08:30']);
  for (const profile of day.profiles) {
    assert.deepEqual(profile.slots.map(s => s.doc.layout).sort(), ['clean','clean','collage','price','price']);
    assert.ok(profile.slots.every(s => !s.approved && !s.issue && validate(s.doc)));
  }
  assert.equal(new Set([...slots(day).map(slot => slot.productId), ...day.reserves]).size, 12);
  assert.deepEqual(load(), day);
  const approved = store(approval(day));
  assert.ok(slots(approved).every(s => s.approved));
  assert.deepEqual(load(), approved);
  assert.ok(slots(load('demo')).every(s => !s.approved));
  assert.throws(() => store(approval(day)), { http: 409 });
  assert.throws(() => store(day, 'demo'), { http: 409 });
});

test('Story chia lượt tối thiểu trước, báo thiếu, thêm và bớt số tin, ảnh đơn thay cho bộ ghép thiếu ảnh', t => {
  const { load, store, products } = fixture(t, 14);
  const tail = products.splice(7);
  products.forEach(product => product.photos.length = 1);
  let day = load();
  assert.deepEqual(day.profiles.map(p => p.slots.filter(s => s.issue).length), [1,2]);
  assert.ok(slots(day).every(s => !s.doc || s.doc.photos.length === 1));
  for (const p of day.profiles) {
    p.max = 7;
    p.times.push('22:00', '23:00');
    p.slots = [];
  }
  day.profiles[0].min = 2;
  day = store(day);
  assert.deepEqual(day.profiles.map(p => p.slots.filter(s => s.productId).length), [2,5]);
  assert.ok(slots(day).every(s => s.productId || (!s.issue && s.notice)));
  products.push(...tail);
  day = load();
  assert.equal(new Set(slots(day).map(s => s.productId)).size, 14);
  day.profiles[0].max = 3;
  day.profiles[0].times.length = 3;
  assert.deepEqual(store(day).profiles.map(p => p.slots.length), [3,7]);
});

test('Story lấy lại giờ tùy chọn để đạt mức tối thiểu nhưng không đụng vào bố cục đã sửa', t => {
  const { load, store } = fixture(t, 10);
  const draft = load();
  draft.profiles[0].min = 3;
  draft.profiles[1].min = draft.profiles[1].max = 7;
  draft.profiles[1].times.push('22:00', '23:00');
  draft.profiles[0].slots[4].doc.price.size = 100;
  const next = store(draft);
  assert.deepEqual(next.profiles.map(p => p.slots.filter(s => s.productId).length), [4,6]);
  assert.equal(next.profiles[0].slots[4].doc.price.size, 100);
  assert.deepEqual(load(), next);
});

test('Story đổi giá, ảnh đã dùng hoặc mất hàng chỉ thu hồi các lượt bị ảnh hưởng kể cả khi khóa', t => {
  const { load, store, products } = fixture(t);
  const draft = load();
  const first = slots(draft)[0];
  first.locked = true;
  const approved = store(approval(draft));
  const product = products.find(item => item.id === first.productId);
  product.photos[3] = '/test/unused';
  assert.ok(slots(load()).every(slot => slot.approved));
  product.price++;
  assert.throws(() => store(approval(approved)), { http: 409 });
  const updated = load();
  assert.deepEqual(slots(updated).filter(s => !s.approved).map(s => s.id), [first.id]);
  assert.ok(slots(updated)[0].notice);
  assert.deepEqual(load(), updated);
  product.price--;
  assert.equal(slots(load())[0].approved, false);
  store({ ...load(), approveIds: [first.id] });
  product.photos[0] = '/test/used';
  assert.equal(slots(load()).filter(s => s.approved).length, 9);
  store(approval(load()));
  products.splice(products.indexOf(product), 1);
  const gone = load();
  assert.ok(slots(gone)[0].issue);
  assert.deepEqual(slots(gone)[0].doc, first.doc);
  assert.throws(() => store(approval(gone)), { http: 400 });
  assert.deepEqual(store(gone).profiles, gone.profiles);
  products.push(product);
  const restored = load();
  assert.ok(!slots(restored)[0].issue && !slots(restored)[0].approved);
  assert.equal(slots(restored).filter(s => s.approved).length, 9);
});

test('Story chỉ giữ duyệt khi giờ, nội dung, hồ sơ và người xem còn khớp', t => {
  const { load, store } = fixture(t);
  const day = store(approval(load()));
  const [long, eric] = day.profiles;
  long.times[0] = '07:59';
  long.slots[1].doc.logo.visible = false;
  long.slots[2].skipped = true;
  long.slots[3].locked = true;
  eric.audience = 'public';
  const saved = store(day);
  assert.deepEqual(slots(saved).filter(s => s.approved).map(s => s.id), ['long-4','long-5']);
  assert.deepEqual(load(), saved);
  const row = saved.profiles[0].slots;
  [row[3],row[4]] = [row[4],row[3]];
  assert.equal(slots(store(saved)).filter(s => s.approved).length, 0);
});

test('Story áp dụng cài đặt khi sang ngày và tránh lặp riêng cho từng hồ sơ', t => {
  const { sql, load, store } = fixture(t, 10);
  const draft = load();
  draft.profiles[0].times[0] = '07:00';
  const before = store(approval(draft));
  sql.exec("UPDATE story_days SET day = date(day, '-1 day')");
  const after = load();
  assert.equal(after.profiles[0].times[0], '07:00');
  assert.ok(slots(after).every(slot => slot.productId && !slot.approved));
  assert.deepEqual(after.profiles[1].slots.map(s => s.productId), before.profiles[0].slots.map(s => s.productId));
  store(approval(after));
  sql.exec("UPDATE story_days SET day = date(day, '-4 days')");
  const short = load();
  assert.ok(slots(short).every(s => s.issue));
  short.profiles[0].repeatDays = 4;
  assert.deepEqual(store(short).profiles.map(p => p.slots.filter(s => s.productId).length), [5,0]);
});

test('Story chặn lịch sai, dữ liệu tự cấp quyền và duyệt trùng món', t => {
  const { load, store } = fixture(t);
  const day = load();
  for (const patch of [
    { min: -1 }, { min: 6 }, { max: 13 }, { times: [] }, { repeatDays: 0 }, { audience: 'all' },
    { times: ['08:00','08:00','18:00','19:00','20:00'] }, { times: ['08:00','08:01','18:00','19:00','24:00'] },
    { slots: [null] }, { slots: [{ ...slots(day)[0], productId: 'unknown' }] },
    { slots: [{ ...slots(day)[0], doc: {} }] },
  ]) {
    const invalid = structuredClone(day);
    Object.assign(invalid.profiles[0], patch);
    assert.throws(() => store(invalid), { http: 400 });
  }
  assert.throws(() => store({ ...day, day: '2000-01-01' }), { http: 409 });
  assert.throws(() => store({ ...day, approveIds: ['invalid'] }), { http: 400 });
  assert.deepEqual(load(), day);
  slots(day)[0].approved = true;
  day.profiles[1].slots[0].productId = slots(day)[0].productId;
  assert.throws(() => store(approval(day)), { http: 400 });
  const duplicates = store(day);
  assert.equal(slots(duplicates).filter(s => s.issue).length, 2);
  assert.ok(slots(duplicates).every(s => !s.approved));
});
