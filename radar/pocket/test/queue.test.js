const sample = ['09','01','234','567'];
const localNumber = sample.join('');
const formatted = sample[0]+sample[1]+' '+sample.slice(2).join(' ');
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLead } from '../src/queue.js';

const trade = Object.freeze({
  kind: 'trade',
  contact: '  '+formatted+'  ',
  intent: 'unsure',
  condition: 'unknown',
});

const find = Object.freeze({
  kind: 'find',
  contact: '  @long.cue  ',
  need: 'Tìm gậy chơi lỗ',
});

const products = Object.freeze([
  ...Array.from({ length: 7 }, (_, index) => Object.freeze({
    code: `LC${index + 1}`,
    status: 'ban',
  })),
  Object.freeze({ code: 'LC8', status: 'daban' }),
  Object.freeze({ code: 'LC9', status: 'giu' }),
]);

test('Gửi gậy khi chưa rõ tên, tình trạng và giá mong muốn', () => {
  assert.deepEqual(normalizeLead(trade, products), {
    kind: 'trade',
    contact: formatted,
    model: '',
    intent: 'unsure',
    condition: 'unknown',
    changes: '',
    wish: null,
    target: '',
    angles: [],
    codes: [],
    budget: null,
    need: '',
    notes: '',
    source: 'web',
  });
});

test('Gửi gậy để đổi, giữ đủ thông tin và bỏ góc chụp trùng', () => {
  const angles = Object.freeze(['joint', 'full', 'joint', 'flaw']);
  const input = Object.freeze({
    ...trade,
    model: '  Mezz EC9  ',
    intent: 'swap',
    condition: 'changed',
    changes: '  Đã thay đầu tẩy.\nCó một vết xước nhỏ.  ',
    wish: ' 8500000 ',
    target: '  Gậy nhẹ hơn  ',
    angles,
    notes: '  Liên hệ sau 18 giờ.  ',
    codes: ['LC8'],
    budget: 999,
    need: 'Thông tin thừa',
    source: 'admin',
    approved: true,
    id: 123,
  });

  const result = normalizeLead(input, products);
  assert.deepEqual(result, {
    kind: 'trade',
    contact: formatted,
    model: 'Mezz EC9',
    intent: 'swap',
    condition: 'changed',
    changes: 'Đã thay đầu tẩy.\nCó một vết xước nhỏ.',
    wish: 8_500_000,
    target: 'Gậy nhẹ hơn',
    angles: ['joint', 'full', 'flaw'],
    codes: [],
    budget: null,
    need: '',
    notes: 'Liên hệ sau 18 giờ.',
    source: 'web',
  });
  assert.notStrictEqual(result.angles, angles);
  assert.deepEqual(angles, ['joint', 'full', 'joint', 'flaw']);
});

test('Chấp nhận mọi lựa chọn hợp lệ khi gửi gậy', () => {
  for (const intent of ['buyout', 'consign', 'swap', 'unsure']) {
    for (const condition of ['unknown', 'changed', 'clean']) {
      const result = normalizeLead({ ...trade, intent, condition });
      assert.equal(result.intent, intent);
      assert.equal(result.condition, condition);
      assert.equal(result.wish, null);
    }
  }
  const angles = ['full', 'joint', 'logo', 'flaw'];
  assert.deepEqual(normalizeLead({ ...trade, angles }).angles, angles);
});

test('Tìm gậy theo mã, bỏ mã trùng và giữ thứ tự khách chọn', () => {
  const codes = Object.freeze(['LC2', ' LC1 ', 'LC2', 'LC1']);
  const input = Object.freeze({
    ...find,
    codes,
    need: '  ',
    budget: '12000000',
    notes: '  Nhắn qua Messenger  ',
    model: 'Tên gậy thừa',
    intent: 'swap',
    condition: 'clean',
    changes: 'Đã thay ngọn',
    wish: 100,
    target: 'Gậy khác',
    angles: ['logo'],
    source: 'shop',
    status: 'approved',
  });

  const result = normalizeLead(input, products);
  assert.deepEqual(result, {
    kind: 'find',
    contact: '@long.cue',
    model: '',
    intent: '',
    condition: '',
    changes: '',
    wish: null,
    target: '',
    angles: [],
    codes: ['LC2', 'LC1'],
    budget: 12_000_000,
    need: '',
    notes: 'Nhắn qua Messenger',
    source: 'web',
  });
  assert.notStrictEqual(result.codes, codes);
  assert.deepEqual(codes, ['LC2', ' LC1 ', 'LC2', 'LC1']);
});

test('Cho phép đăng ký chờ gậy chỉ bằng mô tả nhu cầu', () => {
  const result = normalizeLead({ ...find, codes: [], need: '  Gậy dưới 19 oz  ' });
  assert.deepEqual(result.codes, []);
  assert.equal(result.need, 'Gậy dưới 19 oz');
  assert.equal(result.budget, null);
  assert.deepEqual(normalizeLead(find).codes, []);
});

test('Yêu cầu chọn gậy hoặc nhập nhu cầu thực sự', () => {
  for (const need of [undefined, null, '', '   ', '\n\t']) {
    assert.throws(
      () => normalizeLead({ ...find, codes: [], need, notes: 'Gọi lại nhé' }, products),
      /chọn ít nhất một gậy hoặc mô tả/iu,
    );
  }
});

test('Chấp nhận tối đa 6 mã và từ chối danh sách quá dài', () => {
  const codes = ['LC1', 'LC2', 'LC3', 'LC4', 'LC5', 'LC6'];
  assert.deepEqual(normalizeLead({ ...find, codes }, products).codes, codes);
  for (const extra of ['LC7', 'LC1']) {
    assert.throws(
      () => normalizeLead({ ...find, codes: [...codes, extra] }, products),
      /tối đa 6 mã gậy/iu,
    );
  }
});

test('Từ chối mã đã bán, đang giữ hoặc không còn trong danh sách', () => {
  for (const code of ['LC8', 'LC9', 'LC999', 'lc1']) {
    assert.throws(
      () => normalizeLead({ ...find, codes: ['LC1', code] }, products),
      /đã bán hoặc không còn/iu,
    );
  }
  for (const catalog of [undefined, null, [], {}, [null, { code: 'LC1' }]]) {
    assert.throws(
      () => normalizeLead({ ...find, codes: ['LC1'] }, catalog),
      /đã bán hoặc không còn/iu,
    );
  }
});

test('Chấp nhận nhiều cách ghi số điện thoại và tên Messenger', () => {
  for (const contact of [
    localNumber,
    '+84 (901) 234-567',
    'Zalo '+formatted.replaceAll(' ','.'),
    'Nguyễn Gia Long',
    '@an',
    'long_cue.99',
    'https://m.me/long.cue',
  ]) {
    const result = normalizeLead({ ...trade, contact: `  ${contact}  ` });
    assert.equal(result.contact, contact);
  }
  assert.equal(normalizeLead({ ...trade, contact: 'a'.repeat(120) }).contact.length, 120);
});

test('Từ chối thông tin liên hệ trống, quá ngắn, quá dài hoặc bị chèn nội dung xấu', () => {
  for (const contact of [
    undefined, null, '', '   ', 'a', '12', 'a b', '!!!', 'a'.repeat(121),
    'Long\n'+localNumber, 'Long\u0000Cue', 'Long\u202ECue', '\u200B\u200B\u200B',
    '<script>alert(1)</script>', 'javascript:alert(1)', 'data:text/html,test',
    901234567, false, {}, ['Long'],
  ]) {
    assert.throws(
      () => normalizeLead({ ...trade, contact }),
      /liên hệ|điện thoại/iu,
    );
  }
});

test('Giá và ngân sách bỏ trống hoặc bằng 0 đều được hiểu là chưa xác định', () => {
  for (const value of [undefined, null, '', '   ', 0, -0, '0', '000', ' 0 ']) {
    assert.equal(normalizeLead({ ...trade, wish: value }).wish, null);
    assert.equal(normalizeLead({ ...find, budget: value }).budget, null);
  }
});

test('Nhận số tiền nguyên bằng số hoặc chuỗi chữ số đến 10 tỷ đồng', () => {
  for (const [value, expected] of [
    [1, 1],
    ['0001250000', 1_250_000],
    [' 2500000 ', 2_500_000],
    [10_000_000_000, 10_000_000_000],
    ['10000000000', 10_000_000_000],
  ]) {
    assert.equal(normalizeLead({ ...trade, wish: value }).wish, expected);
    assert.equal(normalizeLead({ ...find, budget: value }).budget, expected);
  }
});

test('Từ chối số tiền sai định dạng, âm, có phần lẻ hoặc vượt giới hạn', () => {
  for (const value of [
    -1, 1.5, NaN, Infinity, -Infinity, 10_000_000_001, Number.MAX_SAFE_INTEGER,
    '-1', '+100', '1.5', '1e6', '0x10', '1 000', '1.000.000', '1,000',
    '10000000001', '100 đồng', '0'.repeat(100), true, false, [], [100], {}, 1n,
  ]) {
    assert.throws(() => normalizeLead({ ...trade, wish: value }), /Giá mong muốn/u);
    assert.throws(() => normalizeLead({ ...find, budget: value }), /Ngân sách/u);
  }
});

test('Từ chối dữ liệu gửi lên và lựa chọn không hợp lệ', () => {
  for (const input of [undefined, null, [], true, 123, 'trade', {}, { kind: 'other' }]) {
    assert.throws(() => normalizeLead(input), /Thông tin gửi lên|Vui lòng chọn/u);
  }
  for (const value of [undefined, null, '', 'other', {}, ['buyout']]) {
    assert.throws(() => normalizeLead({ ...trade, intent: value }), /bán đứt/u);
    assert.throws(() => normalizeLead({ ...trade, condition: value }), /tình trạng gậy/u);
  }
});

test('Từ chối danh sách góc chụp và mã gậy sai định dạng', () => {
  for (const angles of [
    null, 'full', {}, ['side'], ['full', null], [['joint']],
    ['full', 'joint', 'logo', 'flaw', 'full'], new Array(2),
  ]) {
    assert.throws(() => normalizeLead({ ...trade, angles }), /góc chụp/iu);
  }
  for (const codes of [
    null, 'LC1', {}, [''], ['   '], [null], [1], [['LC1']], ['x'.repeat(65)], new Array(2),
  ]) {
    assert.throws(() => normalizeLead({ ...find, codes }, products), /mã gậy/iu);
  }
});

test('Giữ nguyên văn bản đúng giới hạn và từ chối phần vượt quá', () => {
  for (const [base, field, limit] of [
    [trade, 'model', 160],
    [trade, 'changes', 1000],
    [trade, 'target', 500],
    [find, 'need', 1000],
    [trade, 'notes', 2000],
    [find, 'notes', 2000],
  ]) {
    const text = 'ậ'.repeat(limit);
    assert.equal(normalizeLead({ ...base, [field]: text })[field], text);
    assert.throws(() => normalizeLead({ ...base, [field]: `${text}a` }), /tối đa/u);
    assert.throws(() => normalizeLead({ ...base, [field]: `${text} ` }), /tối đa/u);
    for (const value of [123, true, {}, ['abc'], 'abc\u0000def', '\uD800']) {
      assert.throws(() => normalizeLead({ ...base, [field]: value }), /văn bản|ký tự/u);
    }
  }
});

test('Giữ dấu tiếng Việt, xuống dòng và các ký hiệu thông thường trong ghi chú', () => {
  const notes = 'Cân nặng < 19 oz & giá > 3 triệu.\nNhắn trước khi gọi.';
  assert.equal(normalizeLead({ ...find, notes: `  ${notes}  ` }).notes, notes);
});

test('Mỗi lần gọi tạo kết quả và danh sách độc lập', () => {
  const first = normalizeLead(trade);
  const second = normalizeLead(trade);
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.codes, second.codes);
  assert.notStrictEqual(first.angles, second.angles);

  first.codes.push('LC1');
  first.angles.push('logo');
  first.contact = 'Đã sửa';
  assert.deepEqual(second.codes, []);
  assert.deepEqual(second.angles, []);
  assert.equal(second.contact, formatted);
  assert.equal(trade.contact, '  '+formatted+'  ');
});
