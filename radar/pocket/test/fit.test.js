import test from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/fit.js';

function product(code, type, displayPrice, extra = {}) {
  return {
    code,
    name: `${type} LC ${code}`,
    type,
    status: 'ban',
    displayPrice,
    ...extra,
  };
}

function find(products, overrides = {}) {
  return recommend(products, {
    type: 'set',
    budget: 0,
    joint: '',
    prefer: 'value',
    combine: false,
    ...overrides,
  });
}

function codes(options) {
  return options.map(option => option.codes);
}

test('Giữ riêng các mã dùng chung ảnh, loại hàng đã bán và chỉ trả thông tin công khai', () => {
  const products = Object.freeze([
    Object.freeze(product(12, 'Nguyên bộ', 2000000, {
      photo: 'chung.jpg',
      costPrice: 123456,
      internalNote: 'ghi chú riêng',
    })),
    Object.freeze(product('013', 'Nguyên cây', 1500000, { photo: 'chung.jpg' })),
    product(14, 'Nguyên bộ', 500000, { status: 'sold' }),
    product(15, 'Nguyên bộ', 600000, { status: 'daban' }),
    product(16, 'Nguyên bộ', 700000, { status: null }),
    product('', 'Nguyên bộ', 100000),
    null,
  ]);

  const answer = find(products);
  assert.deepEqual(codes(answer.results), [['013'], ['12']]);
  assert.deepEqual(answer.uncertain, []);
  assert.deepEqual(answer.above, []);
  assert.deepEqual(Object.keys(answer).sort(), ['above', 'results', 'uncertain']);
  for (const row of answer.results) {
    assert.deepEqual(Object.keys(row).sort(), ['caution', 'codes', 'reason', 'total']);
    assert.ok(row.reason.length > 0);
    assert.equal(typeof row.caution, 'string');
  }
  assert.doesNotMatch(JSON.stringify(answer), /123456|ghi chú riêng|costPrice|internalNote/);
});

test('Nhận đúng từng loại, kể cả Phá Carbon có khoảng trắng thừa', () => {
  const products = [
    product('A', 'Nguyên bộ', 100),
    product('B', 'Nguyên cây', 110),
    product('C', 'Ngọn', 120),
    product('D', 'Chuôi', 130),
    product('E', '  Phá   Carbon  ', 140),
    product('F', 'Nhảy', 150),
    product('G', 'Bao', 160),
    product('H', 'Phá', 170, { name: 'Phá Carbon LC' }),
  ];
  const expected = {
    set: [['A'], ['B']],
    shaft: [['C']],
    butt: [['D']],
    break: [['E'], ['H']],
    jump: [['F']],
    case: [['G']],
  };
  for (const [type, wanted] of Object.entries(expected)) {
    assert.deepEqual(codes(find(products, { type, combine: type !== 'set' }).results), wanted);
  }
});

test('Tên chuôi và phân loại nguyên bộ trái nhau phải xác nhận theo cả hai chiều', () => {
  const products = [
    product('A', 'Nguyên bộ', 100, { name: '  CHUÔI - LC 01' }),
    product('B', 'Chuôi', 200, { name: 'Nguyên cây LC 02' }),
    product('C', 'Nguyên cây', 300, { name: 'Nguyên bộ LC 03' }),
    product('D', '', 400, { name: 'Ngọn LC 04' }),
    product('E', null, 500, { name: 'LC 05' }),
  ];
  const sets = find(products, { combine: true });
  assert.deepEqual(codes(sets.results), [['C']]);
  assert.deepEqual(codes(sets.uncertain), [['A'], ['B']]);
  assert.match(sets.uncertain[0].caution, /chuôi/i);
  assert.match(sets.uncertain[1].caution, /nguyên cây/i);

  const butts = find(products, { type: 'butt' });
  assert.deepEqual(butts.results, []);
  assert.deepEqual(codes(butts.uncertain), [['A'], ['B']]);
  assert.deepEqual(codes(find(products, { type: 'shaft' }).uncertain), [['D']]);
  assert.deepEqual(find(products, { type: 'case' }).uncertain, []);
});

test('Giá đúng ngân sách được nhận, giá thiếu hoặc không hợp lệ cần xác nhận', () => {
  const products = [
    product('A', 'Nguyên bộ', 1000000),
    product('B', 'Nguyên bộ', 1000001),
    product('C', 'Nguyên cây', null, { price: 500000 }),
    product('D', 'Nguyên bộ', 0),
    product('E', 'Nguyên bộ', undefined),
    product('F', 'Nguyên bộ', NaN),
    product('G', 'Nguyên bộ', 2000000, { name: 'Chuôi LC' }),
  ];
  const answer = find(products, { budget: 1000000 });
  assert.deepEqual(codes(answer.results), [['A']]);
  assert.equal(answer.results[0].total, 1000000);
  assert.deepEqual(codes(answer.uncertain), [['C'], ['D'], ['E'], ['F']]);
  for (const row of answer.uncertain) {
    assert.equal(row.total, null);
    assert.match(row.caution, /giá/i);
  }
  assert.deepEqual(answer.above, []);
  assert.deepEqual(codes(find(products).results), [['A'], ['B']]);
});

test('Ghép đúng chuôi và ngọn, cộng đủ hai giá và giữ thứ tự mã', () => {
  const products = [
    product('S', 'Ngọn', 400000, { joint: '  UNI loc  ', photo: 'chung.jpg' }),
    product('B', 'Chuôi', 600000, { joint: 'Uni‑Loc', photo: 'chung.jpg' }),
    product('R', 'Ngọn', 300000, { joint: 'Radial' }),
    product('X', 'Ngọn', 100000, { joint: 'Uni-Loc', status: 'sold' }),
    product('A', 'Nguyên bộ', 950000),
  ];
  assert.deepEqual(codes(find(products).results), [['A']]);

  const answer = find(products, { combine: true, budget: 1000000 });
  assert.deepEqual(codes(answer.results), [['A'], ['B', 'S']]);
  assert.equal(answer.results[1].total, 1000000);
  assert.match(answer.results[1].reason, /Uni-Loc/);
  assert.deepEqual(answer.uncertain, []);

  const over = find(products.slice(0, 3), { combine: true, budget: 999999 });
  assert.deepEqual(over.results, []);
  assert.deepEqual(codes(over.above), [['B', 'S']]);
  assert.equal(over.above[0].total, 1000000);
});

test('Phân biệt các ren gần giống nhau và chuẩn hóa cách viết kích thước ren', () => {
  const products = [
    product('B1', 'Chuôi', 100, { joint: 'Ren RADIAL' }),
    product('S1', 'Ngọn', 100, { joint: 'Radial Pin' }),
    product('S2', 'Ngọn', 110, { joint: 'Mini Radial' }),
    product('S3', 'Ngọn', 120, { joint: 'Radial Pro' }),
    product('B2', 'Chuôi', 200, { joint: '3/8-10' }),
    product('S4', 'Ngọn', 200, { joint: '3 / 8 × 10' }),
    product('S5', 'Ngọn', 210, { joint: '3/8x11' }),
    product('S6', 'Ngọn', 220, { joint: '3/8x10 Modified' }),
  ];
  const answer = find(products, { combine: true });
  assert.deepEqual(codes(answer.results), [['B1', 'S1'], ['B2', 'S4']]);
  assert.deepEqual(answer.uncertain, []);
  assert.deepEqual(codes(find(products, { combine: true, joint: 'radial' }).results), [['B1', 'S1']]);
  assert.deepEqual(codes(find(products, { type: 'shaft', joint: '3/8 x 10' }).results), [['S4']]);
});

test('Loại ren khác yêu cầu ngay cả khi giá hoặc ren của món còn lại chưa rõ', () => {
  const products = [
    product('B', 'Chuôi', 300, { joint: 'Radial' }),
    product('S', 'Ngọn', null, { joint: '' }),
    product('U', 'Ngọn', 100, { joint: 'Uni-loc' }),
    product('A', 'Nguyên cây', 500, { joint: 'Uni-loc' }),
    product('C', 'Nguyên cây', null, { joint: '3/8x10' }),
  ];
  const answer = find(products, { combine: true, joint: 'Uni Loc' });
  assert.deepEqual(codes(answer.results), [['A']]);
  assert.deepEqual(answer.uncertain, []);

  const radial = find(products, { combine: true, joint: 'Radial' });
  assert.deepEqual(radial.results, []);
  assert.deepEqual(codes(radial.uncertain), [['B', 'S']]);
  assert.equal(radial.uncertain[0].total, null);
  assert.match(radial.uncertain[0].caution, /ren/i);
  assert.match(radial.uncertain[0].caution, /giá ngọn/i);
});

test('Ren trống, chưa rõ hoặc có nhiều lựa chọn không được coi là đã khớp', () => {
  const products = [
    product('B', 'Chuôi', 200, { joint: 'Chưa rõ' }),
    product('S1', 'Ngọn', 100, { joint: 'Chưa rõ' }),
    product('S2', 'Ngọn', 150, { joint: 'N/A' }),
    product('S3', 'Ngọn', 180, { joint: 'Radial / Uni-Loc' }),
  ];
  const answer = find(products, { combine: true });
  assert.deepEqual(answer.results, []);
  assert.deepEqual(codes(answer.uncertain), [['B', 'S1'], ['B', 'S2'], ['B', 'S3']]);
  assert.deepEqual(answer.uncertain.map(row => row.total), [300, 350, 380]);

  const shafts = find(products, { type: 'shaft', joint: 'Radial' });
  assert.deepEqual(shafts.results, []);
  assert.equal(shafts.uncertain.length, 3);
  const other = find(products, { type: 'shaft', joint: '3/8x10' });
  assert.deepEqual(codes(other.uncertain), [['S1'], ['S2']]);
});

test('Không đưa cặp thiếu giá vào danh sách khi phần đã biết hết ngân sách', () => {
  const products = [
    product('B1', 'Chuôi', 900, { joint: 'Radial' }),
    product('B2', 'Chuôi', 1000, { joint: 'Radial' }),
    product('B3', 'Chuôi', 1100, { joint: 'Radial' }),
    product('S', 'Ngọn', null, { joint: 'Radial' }),
  ];
  const answer = find(products, { combine: true, budget: 1000 });
  assert.deepEqual(answer.results, []);
  assert.deepEqual(codes(answer.uncertain), [['B1', 'S']]);
  assert.equal(answer.uncertain[0].total, null);
  assert.deepEqual(answer.above, []);
});

test('Chỉ đưa bốn lựa chọn chắc chắn vượt ngân sách ít nhất khi chưa có kết quả', () => {
  const products = [
    product('A', 'Nguyên bộ', 1600, { material: 'Carbon' }),
    product('B', 'Nguyên bộ', 1100),
    product('C', 'Nguyên bộ', 1500),
    product('D', 'Nguyên bộ', 1300),
    product('E', 'Nguyên bộ', 1400),
    product('F', 'Nguyên bộ', 1200),
    product('G', 'Nguyên bộ', 1050, { name: 'Chuôi LC' }),
    product('H', 'Nguyên bộ', null),
  ];
  const answer = find(products, { budget: 1000, prefer: 'carbon' });
  assert.deepEqual(answer.results, []);
  assert.deepEqual(codes(answer.above), [['B'], ['F'], ['D'], ['E']]);
  assert.deepEqual(codes(answer.uncertain), [['H']]);
  assert.match(answer.above[0].caution, /vượt ngân sách/i);
  assert.deepEqual(find(products, { budget: 1100 }).above, []);
});

test('Ưu tiên giá, carbon, gỗ hoặc tình trạng theo thông tin từng món', () => {
  const products = [
    product('A', 'Ngọn', 100, { material: 'Gỗ maple', condition: '90%' }),
    product('B', 'Ngọn', 300, { material: 'Carbon', condition: '98%' }),
    product('C', 'Ngọn', 200, { material: 'Carbon', condition: 'Mới' }),
    product('D', 'Ngọn', 150, { material: 'Gỗ', condition: '95%' }),
    product('E', 'Ngọn', 120, { condition: null }),
  ];
  const ranked = prefer => find(products, { type: 'shaft', prefer }).results;
  assert.deepEqual(codes(ranked('value')), [['A'], ['E'], ['D'], ['C']]);
  assert.deepEqual(codes(ranked('carbon')), [['C'], ['B'], ['A'], ['E']]);
  assert.deepEqual(codes(ranked('wood')), [['A'], ['D'], ['E'], ['C']]);
  assert.deepEqual(codes(ranked('condition')), [['C'], ['B'], ['D'], ['A']]);
  assert.match(ranked('carbon')[0].reason, /carbon/i);
  assert.match(ranked('wood')[0].reason, /gỗ/i);
  assert.match(ranked('condition')[0].reason, /mới/i);
});

test('Nhận chất liệu ghi trong tên hoặc loại khi thiếu trường chất liệu', () => {
  const products = [
    product('A', 'Phá', 100, { name: 'Phá LC' }),
    product('B', 'Phá Carbon', 200),
    product('C', 'Phá', 150, { name: 'Phá Carbon LC' }),
  ];
  const answer = find(products, { type: 'break', prefer: 'carbon' });
  assert.deepEqual(codes(answer.results), [['C'], ['B'], ['A']]);
});

test('So sánh cặp theo chất liệu và tình trạng của cả hai món', () => {
  const products = [
    product('B', 'Chuôi', 500, { joint: 'Radial', condition: '99%' }),
    product('S1', 'Ngọn', 200, { joint: 'Radial', condition: '85%', material: 'Gỗ' }),
    product('S2', 'Ngọn', 300, { joint: 'Radial', condition: '97%', material: 'Carbon' }),
    product('S3', 'Ngọn', 100, { joint: 'Radial', condition: null }),
  ];
  const carbon = find(products, { combine: true, prefer: 'carbon' });
  assert.deepEqual(carbon.results[0].codes, ['B', 'S2']);
  assert.match(carbon.results[0].reason, /ngọn.*carbon/i);

  const condition = find(products, { combine: true, prefer: 'condition' });
  assert.deepEqual(codes(condition.results), [['B', 'S2'], ['B', 'S1'], ['B', 'S3']]);
  assert.match(condition.results[0].reason, /99%/);
  assert.match(condition.results[0].reason, /97%/);
  assert.match(condition.results[2].caution, /tình trạng ngọn/i);
});

test('Giữ thứ tự ban đầu khi bằng điểm và giới hạn từng danh sách ở bốn lựa chọn', () => {
  const products = Array.from({ length: 7 }, (_, index) =>
    product(index, 'Nguyên bộ', 100, { photo: 'chung.jpg' }),
  );
  const unknown = products.map(item => ({ ...item, displayPrice: null }));
  assert.deepEqual(codes(find(products).results), [['0'], ['1'], ['2'], ['3']]);
  assert.deepEqual(codes(find(unknown).uncertain), [['0'], ['1'], ['2'], ['3']]);
  assert.deepEqual(find([]), { results: [], uncertain: [], above: [] });
});
