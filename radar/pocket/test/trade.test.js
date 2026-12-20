// test/trade.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import { quote } from '../src/trade.js';

const request = Object.freeze({
  intent: 'unsure',
  model: 'Mezz EC9',
  condition: 'unknown',
  changes: '',
  angles: Object.freeze(['full', 'logo']),
});

const allAngles = ['full', 'joint', 'logo', 'flaw'];
const maxAmount = 10_000_000_000;

test('Hỏi đúng các ảnh còn thiếu và tình trạng sửa chữa', () => {
  const result = quote(request, { mode: 'photos' });

  assert.deepEqual(result.ask, [
    'cận cảnh khớp nối',
    'chỗ trầy xước hoặc hư hỏng (nếu có)',
  ]);
  assert.equal(result.net, null);
  assert.equal(result.difference, null);
  assert.match(result.message, /khớp nối/);
  assert.match(result.message, /trầy xước/);
  assert.match(result.message, /sửa chữa/);
  assert.doesNotMatch(result.message, /toàn cây gậy|logo|\d|đồng|₫/i);
});

test('Chỉ hỏi góc được chọn, bỏ ảnh đã nhận và góc trùng lặp', () => {
  const result = quote(
    { ...request, condition: 'clean' },
    { mode: 'photos', checks: ['logo', 'joint', 'joint', 'full'] },
  );

  assert.deepEqual(result.ask, ['cận cảnh khớp nối']);
  assert.match(result.message, /khớp nối/);
  assert.doesNotMatch(result.message, /logo|toàn cây|trầy xước|sửa chữa/);
});

test('Danh sách chọn rỗng chỉ hỏi tình trạng nếu chưa biết', () => {
  const result = quote(request, { mode: 'photos', checks: [] });

  assert.deepEqual(result.ask, []);
  assert.match(result.message, /sửa chữa/);
  assert.doesNotMatch(result.message, /ảnh|\d/);
});

test('Đã đủ ảnh và biết gậy từng thay đổi thì không hỏi lại', () => {
  const result = quote(
    {
      ...request,
      angles: allAngles,
      condition: 'changed',
      changes: 'Đã thay đầu tẩy',
    },
    { mode: 'photos' },
  );

  assert.deepEqual(result.ask, []);
  assert.match(result.message, /cảm ơn/i);
  assert.doesNotMatch(result.message, /\?|gửi giúp|sửa chữa|\d/);
});

test('Đã đủ ảnh nhưng chưa biết tình trạng thì chỉ hỏi về thay đổi', () => {
  const result = quote(
    { ...request, angles: allAngles },
    { mode: 'photos' },
  );

  assert.deepEqual(result.ask, []);
  assert.match(result.message, /thay bộ phận/);
  assert.doesNotMatch(result.message, /ảnh|\d/);
});

test('Chưa có ảnh thì hỏi đủ các góc theo thứ tự cố định', () => {
  const result = quote(
    { ...request, angles: [], condition: 'clean' },
    { mode: 'photos' },
  );

  assert.deepEqual(result.ask, [
    'toàn cây gậy',
    'cận cảnh khớp nối',
    'cận cảnh logo',
    'chỗ trầy xước hoặc hư hỏng (nếu có)',
  ]);
  assert.doesNotMatch(result.message, /sửa chữa|\d/);
});

test('Hỏi ảnh không tự báo giá dù còn số tiền từ lần nhập trước', () => {
  const result = quote(
    { ...request, intent: 'buyout' },
    {
      mode: 'photos',
      low: 4_000_000,
      high: 5_000_000,
      fee: 200_000,
      listPrice: 6_000_000,
      targetPrice: 9_000_000,
      allowance: 5_000_000,
    },
  );

  assert.equal(result.net, null);
  assert.equal(result.difference, null);
  assert.doesNotMatch(result.message, /\d|giá thu|ký gửi|bù thêm/);
});

test('Báo khoảng giá thu mua và chỉ chốt sau khi kiểm tra trực tiếp', () => {
  const result = quote(request, {
    mode: 'buyout',
    low: 4_500_000,
    high: 5_200_000,
  });

  assert.match(result.message, /Mezz EC9/);
  assert.match(result.message, /từ 4\.500\.000 đ đến 5\.200\.000 đ/);
  assert.match(result.message, /dự kiến/);
  assert.match(result.message, /kiểm tra gậy trực tiếp.*chốt giá/);
  assert.equal(result.net, null);
  assert.equal(result.difference, null);
  assert.deepEqual(result.ask, []);
});

test('Một mức giá thu mua không tự sinh thêm mức giá khác', () => {
  for (const high of [undefined, null, 4_500_000]) {
    const result = quote(request, { mode: 'buyout', low: 4_500_000, high });

    assert.equal(result.message.match(/4\.500\.000 đ/g)?.length, 1);
    assert.doesNotMatch(result.message, /đến|undefined|NaN|null/);
    assert.match(result.message, /kiểm tra/);
  }
});

test('Từ chối khoảng giá thu mua bị đảo ngược', () => {
  assert.throws(
    () => quote(request, { mode: 'buyout', low: 5_000_000, high: 4_000_000 }),
    /Giá thu cao nhất/,
  );
});

test('Ký gửi tính đúng số tiền khách thực nhận', () => {
  const result = quote(request, {
    mode: 'consign',
    listPrice: 8_000_000,
    fee: 350_000,
  });

  assert.equal(result.net, 7_650_000);
  assert.equal(result.difference, null);
  assert.deepEqual(result.ask, []);
  assert.match(result.message, /8\.000\.000 đ/);
  assert.match(result.message, /350\.000 đ/);
  assert.match(result.message, /thực nhận 7\.650\.000 đ/);
  assert.match(result.message, /Nếu bán được đúng giá này/);
  assert.match(result.message, /kiểm tra gậy trực tiếp/);
});

test('Ký gửi cho phép phí bằng 0 hoặc bằng giá đăng bán', () => {
  const free = quote(request, {
    mode: 'consign',
    listPrice: 3_000_000,
    fee: 0,
  });

  assert.equal(free.net, 3_000_000);
  assert.match(free.message, /không thu phí ký gửi/);

  const fullFee = quote(request, {
    mode: 'consign',
    listPrice: 3_000_000,
    fee: 3_000_000,
  });

  assert.equal(fullFee.net, 0);
  assert.match(fullFee.message, /thực nhận 0 đ/);
});

test('Từ chối phí ký gửi lớn hơn giá đăng bán', () => {
  assert.throws(
    () => quote(request, { mode: 'consign', listPrice: 100_000, fee: 100_001 }),
    /Phí ký gửi/,
  );
});

test('Đổi lên cây đắt hơn thì khách bù thêm đúng số tiền', () => {
  const result = quote(request, {
    mode: 'swap',
    targetName: '  Predator   P3  ',
    targetPrice: 12_000_000,
    allowance: 8_500_000,
  });

  assert.equal(result.difference, 3_500_000);
  assert.equal(result.net, null);
  assert.deepEqual(result.ask, []);
  assert.match(result.message, /Predator P3/);
  assert.match(result.message, /12\.000\.000 đ/);
  assert.match(result.message, /8\.500\.000 đ/);
  assert.match(result.message, /\+3\.500\.000 đ, bác bù thêm/);
  assert.doesNotMatch(result.message, /em hoàn lại/);
  assert.match(result.message, /tạm tính/);
  assert.match(result.message, /kiểm tra gậy trực tiếp/);
});

test('Đổi xuống cây rẻ hơn thì cửa hàng hoàn tiền cho khách', () => {
  const result = quote(request, {
    mode: 'swap',
    targetName: 'Cuetec AVID',
    targetPrice: 5_000_000,
    allowance: 6_250_000,
  });

  assert.equal(result.difference, -1_250_000);
  assert.match(result.message, /-1\.250\.000 đ, em hoàn lại cho bác/);
  assert.doesNotMatch(result.message, /bác bù thêm|--/);
});

test('Đổi ngang không yêu cầu bên nào trả thêm tiền', () => {
  const result = quote(request, {
    mode: 'swap',
    targetName: 'Mezz ACE',
    targetPrice: 7_000_000,
    allowance: 7_000_000,
  });

  assert.equal(result.difference, 0);
  assert.match(result.message, /đổi ngang/);
  assert.doesNotMatch(result.message, /[+-]0 đ|em hoàn lại|bác bù thêm/);
});

test('Thiếu tên gậy thì dùng cách gọi chung, không tự đặt tên', () => {
  const result = quote(
    { ...request, model: '   ' },
    { mode: 'swap', targetName: '', targetPrice: 2_000_000, allowance: 1_000_000 },
  );

  assert.match(result.message, /cây gậy bác muốn đổi lấy/);
  assert.match(result.message, /cây gậy của bác/);
  assert.doesNotMatch(result.message, /undefined|null/);
});

test('Thiếu số tiền bắt buộc thì báo lỗi, không tự điền giá hoặc phí', () => {
  const cases = [
    [{ mode: 'buyout' }, /giá thu thấp nhất/],
    [{ mode: 'buyout', high: 5_000_000 }, /giá thu thấp nhất/],
    [{ mode: 'consign', fee: 0 }, /giá đăng bán/],
    [{ mode: 'consign', listPrice: 5_000_000 }, /phí ký gửi/],
    [{ mode: 'swap', allowance: 4_000_000 }, /giá cây gậy/],
    [{ mode: 'swap', targetPrice: 5_000_000 }, /giá thu lại/],
  ];

  for (const [inputs, expected] of cases) {
    assert.throws(() => quote(request, inputs), expected);
  }
});

test('Kiểm tra mọi trường tiền, không ép kiểu hoặc làm tròn', () => {
  const fields = [
    [{ mode: 'buyout', low: 1 }, 'low'],
    [{ mode: 'buyout', low: 1 }, 'high'],
    [{ mode: 'consign', listPrice: 100, fee: 0 }, 'listPrice'],
    [{ mode: 'consign', listPrice: 100, fee: 0 }, 'fee'],
    [{ mode: 'swap', targetPrice: 100, allowance: 50 }, 'targetPrice'],
    [{ mode: 'swap', targetPrice: 100, allowance: 50 }, 'allowance'],
  ];

  const invalidAmounts = [
    -1, 1.5, NaN, Infinity, -Infinity, '100', '', true, false,
    maxAmount + 1, Number.MAX_SAFE_INTEGER + 1,
  ];

  for (const [inputs, field] of fields) {
    for (const value of invalidAmounts) {
      assert.throws(
        () => quote(request, { ...inputs, [field]: value }),
        /Vui lòng nhập/,
        `Trường ${field} phải từ chối giá trị ${String(value)}`,
      );
    }
  }
});

test('Không dùng giá bằng 0 làm báo giá khi chưa nhập giá thực tế', () => {
  const cases = [
    { mode: 'buyout', low: 0 },
    { mode: 'buyout', low: 1, high: 0 },
    { mode: 'consign', listPrice: 0, fee: 0 },
    { mode: 'swap', targetPrice: 0, allowance: 1 },
    { mode: 'swap', targetPrice: 1, allowance: 0 },
  ];

  for (const inputs of cases) {
    assert.throws(() => quote(request, inputs), /lớn hơn 0 đ/);
  }
});

test('Chấp nhận mức tối đa và tính chính xác đến từng đồng', () => {
  const sale = quote(request, {
    mode: 'consign',
    listPrice: maxAmount,
    fee: 1,
  });
  assert.equal(sale.net, 9_999_999_999);
  assert.match(sale.message, /10\.000\.000\.000 đ/);

  const swap = quote(request, {
    mode: 'swap',
    targetPrice: 1,
    allowance: maxAmount,
  });
  assert.equal(swap.difference, -9_999_999_999);
  assert.ok(Number.isSafeInteger(swap.difference));
});

test('Từ chối thông tin không hợp lệ bằng thông báo tiếng Việt', () => {
  assert.throws(() => quote(null, { mode: 'photos' }), /thông tin gậy/);
  assert.throws(() => quote(request), /chọn cách phản hồi/);
  assert.throws(() => quote(request, {}), /Vui lòng chọn/);
  assert.throws(() => quote(request, { mode: 'other' }), /Vui lòng chọn/);
  assert.throws(
    () => quote({ ...request, angles: 'full' }, { mode: 'photos' }),
    /danh sách ảnh/,
  );
  assert.throws(
    () => quote(request, { mode: 'photos', checks: ['other'] }),
    /góc chụp/,
  );
  assert.throws(
    () => quote({ ...request, condition: 'other' }, { mode: 'photos' }),
    /tình trạng gậy/,
  );
});

test('Không sửa dữ liệu đầu vào và không dùng chung kết quả giữa các lần gọi', () => {
  const inputs = Object.freeze({
    mode: 'photos',
    checks: Object.freeze(['joint', 'flaw']),
  });

  const first = quote(request, inputs);
  const second = quote(request, inputs);

  assert.deepEqual(first, second);
  assert.notStrictEqual(first.ask, second.ask);
  first.ask.length = 0;
  assert.equal(second.ask.length, 2);
  assert.deepEqual(request.angles, ['full', 'logo']);
  assert.deepEqual(inputs.checks, ['joint', 'flaw']);
});
