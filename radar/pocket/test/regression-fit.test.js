import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/fit.js';

function item(code, type, displayPrice, details = {}) {
  return { code, type, displayPrice, name: type, joint: 'Radial', status: 'ban', ...details };
}

test('Giữ chỗ cho nguyên bộ vừa ngân sách và ghép nhiều chuôi, ngọn khác nhau', () => {
  const products = [
    item('B1', 'Chuôi', 100),
    item('B2', 'Chuôi', 200),
    item('B3', 'Chuôi', 300),
    item('S1', 'Ngọn', 10),
    item('S2', 'Ngọn', 20),
    item('S3', 'Ngọn', 30),
    item('S4', 'Ngọn', 40),
    item('A', 'Nguyên bộ', 400),
    item('X', 'Nguyên bộ', 500),
  ];
  const mixed = budget => recommend(products, { type: 'set', combine: true, budget }).results;
  const matches = mixed(400);
  assert.deepEqual(matches.map(row => row.codes), [['B1', 'S1'], ['B2', 'S2'], ['B3', 'S3'], ['A']]);
  assert.deepEqual(matches.map(row => row.total), [110, 220, 330, 400]);
  const pairs = mixed(399);
  assert.equal(pairs.length, 4);
  assert.ok(pairs.every(row => row.codes.length === 2 && row.total <= 399));
  assert.equal(new Set(pairs.flatMap(row => row.codes)).size, 7);
});

test('Ưu tiên chất liệu trước khi đa dạng hóa các cặp', () => {
  const products = [
    item('A', 'Nguyên cây', 90),
    item('B1', 'Chuôi', 100),
    item('B2', 'Chuôi', 200),
    item('S1', 'Ngọn', 10),
    item('S2', 'Ngọn', 20, { material: 'Carbon' }),
  ];
  const { results } = recommend(products, { type: 'set', combine: true, prefer: 'carbon' });
  assert.deepEqual(results.slice(0, 2).map(row => row.codes), [['B1', 'S2'], ['B2', 'S2']]);
});

test('Tên ghi đi kèm cần xác nhận bán lẻ theo nội dung tên', () => {
  const { results, uncertain } = recommend([
    item('067', 'Bao', 100, { name: 'Bao không hiệu (đi kèm PS05)' }),
    item('X', 'Bao', 120, { name: 'Bao ĐI KÈM ABC' }),
    item('Y', 'Bao', 150),
  ], { type: 'case' });
  assert.deepEqual(results.map(row => row.codes), [['Y']]);
  assert.deepEqual(uncertain.map(row => row.codes), [['067'], ['X']]);
  for (const row of uncertain) assert.match(row.caution, /đi kèm.*bán (lẻ|riêng)/i);
});

test('Cảnh báo khi thiếu chất liệu hoặc khi chất liệu khác ưu tiên', () => {
  for (const [prefer, wanted, other] of [['carbon', 'carbon', 'gỗ'], ['wood', 'gỗ', 'carbon']]) {
    const { results } = recommend([
      item('A', 'Ngọn', 100),
      item('B', 'Ngọn', 200, { material: other }),
    ], { type: 'shaft', prefer });
    assert.match(results[0].caution, /chưa rõ chất liệu/i);
    assert.ok(results[1].caution.includes(other));
    for (const row of results) {
      assert.ok(row.caution.includes(wanted));
      assert.ok(!row.reason.includes(wanted));
    }
  }
});

test('Chỉ rõ ghi chú tình trạng và chất liệu của từng phần khi ghép', () => {
  const products = [
    item('B', 'Chuôi', 100, { condition: '98%, 1 vết' }),
    item('S', 'Ngọn', 120, { name: 'Ngọn carbon lăn tăn, thay phíp' }),
  ];
  const { results } = recommend(products, { type: 'set', combine: true, prefer: 'carbon' });
  assert.match(results[0].reason, /ngọn.*carbon/i);
  assert.match(results[0].caution, /chưa rõ chất liệu chuôi/i);
  assert.match(results[0].caution, /chuôi.*vết/i);
  assert.match(results[0].caution, /ngọn.*lăn tăn.*thay phíp/i);
  const single = recommend(products, { type: 'shaft' });
  assert.match(single.results[0].caution, /lăn tăn.*thay phíp/i);
});
