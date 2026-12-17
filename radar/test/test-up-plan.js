'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { nextSlot, priceSlots, pickOrder, windowOf, endOf, startOfDay, MIN, DAY } = require('../src/up-plan');
const at = (day, h, m = 0) => { const d = new Date(2026, 11, 17 + day, h, m, 0, 0); return d.getTime(); };
const win = windowOf(['07:00', '23:00']);

function simulate(postedAt, firstAt, perDay = 5, days = 3, seed = 1) {
  let s = seed; const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const endAt = endOf(postedAt, days), slots = [firstAt]; let now = firstAt;
  for (let guard = 0; guard < 40; guard++) {
    const used = slots.filter(t => startOfDay(t) === startOfDay(now)).length;
    const t = nextSlot({ now, window: win, perDay, used, lastAt: slots.at(-1), endAt, rng });
    if (!t) break;
    slots.push(t); now = t;
  }
  return slots;
}

test('bài ok lúc 9:00: đủ 15 mốc trong 3 ngày, cách nhau ≥ 90 phút, trong 7:00–23:00, không giờ tròn', () => {
  for (const seed of [1, 7, 99, 12345]) {
    const slots = simulate(at(0, 9), at(0, 9, 30), 5, 3, seed);
    assert.equal(slots.length, 15, 'seed ' + seed);
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i] - slots[i - 1] >= 90 * MIN, `cách nhau ${i}`);
    for (const t of slots.slice(1)) { const d = new Date(t), m = d.getHours() * 60 + d.getMinutes(); assert.ok(m >= 420 && m <= 1380, 'trong khung giờ'); assert.ok(d.getSeconds() !== 0 || d.getMilliseconds() !== 0, 'không giờ tròn'); }
    const perDay = new Map(); for (const t of slots) perDay.set(startOfDay(t), (perDay.get(startOfDay(t)) || 0) + 1);
    assert.deepEqual([...perDay.values()], [5, 5, 5]);
  }
});

test('đăng muộn trong ngày: ngày đầu ít mốc hơn, vẫn không vi phạm khoảng cách và khung giờ', () => {
  const slots = simulate(at(0, 20), at(0, 20, 30));
  assert.ok(slots.length >= 11 && slots.length <= 15);
  for (let i = 1; i < slots.length; i++) assert.ok(slots[i] - slots[i - 1] >= 90 * MIN);
  assert.ok(slots.slice(1).every(t => new Date(t).getHours() <= 23));
});

test('hết thời gian giữ bài thì không còn mốc', () => {
  assert.equal(nextSlot({ now: at(3, 8), window: win, perDay: 5, used: 0, lastAt: 0, endAt: endOf(at(0, 9), 3) }), 0);
  assert.equal(nextSlot({ now: at(0, 9), window: win, perDay: 0, endAt: at(5, 0) }), 0);
});

test('lần up có giá: 20% của 15 lần = 3, không phải lần đầu, không hai lần liền nhau, cố định theo bài', () => {
  for (const seed of [1, 2, 3, 500, 99999]) {
    const set = priceSlots(seed, 15, 20);
    assert.equal(set.size, 3, 'seed ' + seed);
    for (const i of set) { assert.ok(i >= 2 && i <= 15); assert.ok(!set.has(i + 1)); }
    assert.deepEqual([...priceSlots(seed, 15, 20)], [...set]);
  }
  assert.equal(priceSlots(5, 15, 0).size, 0);
  assert.ok(priceSlots(5, 15, 1).size >= 1);   // % > 0 thì mỗi bài ít nhất 1 lần
  assert.ok(priceSlots(5, 15, 100).size <= 7);   // không bao giờ liền nhau
});

test('hết lượt: ưu tiên up có giá, rồi bài mới (ngày đầu), rồi món giá cao', () => {
  const out = pickOrder([
    { id: 'a', isPrice: 0, dayNo: 0, price: 9e6, nextUpAt: 1 }, { id: 'b', isPrice: 1, dayNo: 2, price: 1e6, nextUpAt: 2 },
    { id: 'c', isPrice: 0, dayNo: 1, price: 5e6, nextUpAt: 3 }, { id: 'd', isPrice: 0, dayNo: 0, price: 2e6, nextUpAt: 4 }]).map(x => x.id);
  assert.deepEqual(out, ['b', 'a', 'd', 'c']);
});

test('khung giờ lệch hoặc quá hẹp thì quay về 7:00–23:00', () => {
  assert.deepEqual(windowOf(['xx', '10:00']), [420, 1380]);
  assert.deepEqual(windowOf(['10:00', '10:30']), [420, 1380]);
  assert.deepEqual(windowOf(['08:30', '22:15']), [510, 1335]);
});
