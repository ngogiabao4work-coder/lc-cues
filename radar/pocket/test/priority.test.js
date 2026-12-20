import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/fit.js';

function group(prefix, type, start, material) {
  return [4, 2, 0, 3, 1].map(i => ({
    code: prefix + i, type, material, status: 'ban', joint: 'Radial',
    displayPrice: start + i * 10,
  }));
}

const sets = group('A', 'Nguyên bộ', 100, 'Gỗ');
const parts = [...group('B', 'Chuôi', 100, 'Carbon'), ...group('S', 'Ngọn', 80, 'Gỗ')];
const catalog = [...sets, ...parts];
const criteria = { type: 'set', combine: true };

test('Ghép đúng ngân sách vẫn hiện khi có nhiều nguyên bộ rẻ hơn', () => {
  const { results } = recommend(catalog, { ...criteria, budget: 180 });
  assert.deepEqual(results.map(r => r.codes), [['A0'], ['A1'], ['A2'], ['B0', 'S0']]);
  assert.deepEqual(results.map(r => r.total), [100, 110, 120, 180]);
});

test('Giữ đủ bốn nguyên bộ nếu tắt ghép hoặc mọi cặp đều ngoài ngân sách', () => {
  for (const settings of [{ combine: false }, { budget: 179 }]) {
    const { results } = recommend(catalog, { ...criteria, ...settings });
    assert.deepEqual(results.map(r => r.codes), [['A0'], ['A1'], ['A2'], ['A3']]);
  }
});

test('Nhiều cặp rẻ hơn vẫn có chỗ cho nguyên bộ giá thấp nhất', () => {
  const options = [...parts, ...group('A', 'Nguyên bộ', 300, 'Gỗ')];
  const { results } = recommend(options, criteria);
  assert.deepEqual(results.map(r => r.total), [180, 200, 220, 300]);
  assert.deepEqual(results.at(-1).codes, ['A0']);
});

test('Ưu tiên chất liệu trước giá, giữ cả cặp ghép lẫn nguyên bộ', () => {
  const { results } = recommend(catalog, { ...criteria, prefer: 'carbon' });
  assert.deepEqual(results.map(r => r.codes), [['B0', 'S0'], ['B1', 'S1'], ['B2', 'S2'], ['A0']]);
});
