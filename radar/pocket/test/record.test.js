// test/record.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import { receipt, publicProfile } from '../src/record.js';

const product = Object.freeze({
  code: 'LC-01',
  name: 'Gậy LC 01',
  brand: 'LC Cues',
  type: 'Gậy chơi',
  material: 'Gỗ phong',
  tipMm: 12.5,
  joint: '3/8-10',
  condition: 'Mới',
  photo: '/images/lc-01_mat-truoc.webp',
});

const products = Object.freeze([
  Object.freeze({
    code: 'DEMO',
    name: 'Gậy mẫu',
    photo: '/images/demo.webp',
    displayPrice: 'Liên hệ',
  }),
  Object.freeze({
    ...product,
    displayPrice: '3.500.000 đồng',
    price: 3500000,
    cost: 2100000,
    phone: 'lien-he-mau-0',
    originalPath: 'C:/anh-rieng/gay.webp',
    private: { supplier: 'Nhà cung cấp' },
  }),
]);

const input = Object.freeze({
  reference: 'LC/2026_12-01.2',
  code: 'LC-01',
  day: '2026-12-20',
  price: 3200000,
  deposit: 500000,
  shipping: 35000,
  paid: 1000000,
  careUntil: '2027-12-20',
  careText: 'Kiểm tra miễn phí.\nMang theo gậy khi đến cửa hàng.',
});

function makeReceipt(changes = {}) {
  return receipt({ ...input, ...changes }, products);
}

test('Tính đúng tổng tiền và số tiền còn thiếu sau khi nhận cọc và nhận thêm', () => {
  const result = makeReceipt({
    total: 1,
    due: 0,
    phone: 'lien-he-mau-1',
    product: { name: 'Thông tin tự nhập' },
  });

  assert.deepEqual(result, {
    ...input,
    total: 3235000,
    due: 1735000,
    product,
  });
  assert.notEqual(result.product, products[1]);
});

test('Gậy mẫu có thể thiếu thông số và phiếu có thể bỏ trống điều kiện hỗ trợ', () => {
  const result = receipt({
    reference: 'A',
    code: 'DEMO',
    day: '2024-02-29',
    price: 100000,
    deposit: 0,
    shipping: 0,
  }, products);

  assert.equal(result.paid, 0);
  assert.equal(result.total, 100000);
  assert.equal(result.due, 100000);
  assert.equal(result.careUntil, '');
  assert.equal(result.careText, '');
  assert.deepEqual(result.product, {
    code: 'DEMO',
    name: 'Gậy mẫu',
    brand: '',
    type: '',
    material: '',
    tipMm: '',
    joint: '',
    condition: '',
    photo: '/images/demo.webp',
  });
});

test('Phiếu giữ thông tin gậy tại thời điểm bán', () => {
  const original = { ...product };
  const result = receipt(input, [original]);
  original.name = 'Tên mới';
  original.photo = '/images/anh-moi.webp';
  assert.deepEqual(result.product, product);
});

test('Bên gọi tự kiểm tra mã phiếu trùng, mỗi lần tạo trả về dữ liệu độc lập', () => {
  const first = makeReceipt();
  const second = makeReceipt();
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.product, second.product);

  first.product.name = 'Tên đã sửa';
  assert.equal(second.product.name, product.name);
  assert.equal(products[1].name, product.name);
});

test('Mã phiếu đúng độ dài và chỉ chứa ký tự cho phép', () => {
  for (const reference of ['A', 'aZ09._/-', 'X'.repeat(36)]) {
    assert.equal(makeReceipt({ reference }).reference, reference);
  }
  for (const reference of ['', 'X'.repeat(37), 'A B', 'A\n', 'Đ01', 'A#1', 123, null]) {
    assert.throws(() => makeReceipt({ reference }), /Mã phiếu/);
  }
});

test('Mã gậy phải khớp chính xác với một gậy trong danh sách', () => {
  for (const code of ['', ' ', 'lc-01', 'LC-01 ', 'LC', 'LC-02', 1, null]) {
    assert.throws(() => makeReceipt({ code }), /[Mm]ã gậy|mã đã nhập/);
  }
  assert.throws(() => receipt(input, []), /Không tìm thấy/);
  assert.throws(() => receipt(input, null), /Danh sách gậy/);
  assert.throws(() => receipt(null, products), /phiếu bán hàng/);
});

test('Chấp nhận ngày nhuận có thật và hạn hỗ trợ trùng ngày bán', () => {
  for (const day of ['2000-02-29', '2024-02-29', '2026-04-30', '2026-12-31']) {
    const result = makeReceipt({ day, careUntil: day });
    assert.equal(result.day, day);
    assert.equal(result.careUntil, day);
  }
  assert.equal(makeReceipt({ careUntil: '' }).careUntil, '');
  assert.equal(makeReceipt({ careUntil: null }).careUntil, '');
});

test('Từ chối ngày sai định dạng, ngày không tồn tại và hạn hỗ trợ trước ngày bán', () => {
  const invalidDates = [
    '0000-01-01', '1900-02-29', '2025-02-29', '2100-02-29',
    '2026-04-31', '2026-00-10', '2026-13-01', '2026-01-00',
    '2026-1-01', '20-12-2026', '2026-12-20T00:00:00Z', '2026-12-20\n', 123,
  ];
  for (const value of invalidDates) {
    assert.throws(() => makeReceipt({ day: value }), /Ngày bán/);
    assert.throws(() => makeReceipt({ careUntil: value }), /Ngày hết hạn hỗ trợ/);
  }
  assert.throws(() => makeReceipt({ day: '' }), /Ngày bán/);
  assert.throws(() => makeReceipt({ day: null }), /Ngày bán/);
  assert.throws(() => makeReceipt({ careUntil: '2026-12-19' }), /trước ngày bán/);
});

test('Các khoản tiền phải là số nguyên hợp lệ và giá bán phải lớn hơn 0', () => {
  const invalidAmounts = [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1000', null, true];
  for (const field of ['price', 'deposit', 'shipping', 'paid']) {
    for (const value of invalidAmounts) {
      assert.throws(() => makeReceipt({ [field]: value }), /số nguyên/);
    }
  }
  assert.throws(() => makeReceipt({ price: 0 }), /Giá bán/);
  for (const field of ['price', 'deposit', 'shipping']) {
    assert.throws(() => makeReceipt({ [field]: undefined }), /số nguyên/);
  }
});

test('Chấp nhận thanh toán đủ và từ chối thu vượt tổng tiền', () => {
  assert.equal(makeReceipt({ paid: 2735000 }).due, 0);
  assert.equal(makeReceipt({ deposit: 3235000, paid: 0 }).due, 0);
  assert.throws(() => makeReceipt({ paid: 2735001 }), /vượt quá tổng tiền/);
  assert.throws(() => makeReceipt({ deposit: 3235001, paid: 0 }), /vượt quá tổng tiền/);
});

test('Kiểm tra giới hạn tổng tiền kể cả khi từng khoản vẫn hợp lệ', () => {
  const maximum = Number.MAX_SAFE_INTEGER;
  const result = makeReceipt({ price: maximum - 1, shipping: 1, deposit: maximum - 1, paid: 1 });
  assert.equal(result.total, maximum);
  assert.equal(result.due, 0);
  assert.throws(() => makeReceipt({ price: maximum, shipping: 1 }), /Tổng tiền/);
  assert.throws(
    () => makeReceipt({ price: maximum, shipping: 0, deposit: maximum, paid: 1 }),
    /vượt quá tổng tiền/,
  );
});

test('Chỉ chấp nhận ảnh hợp lệ trong thư mục ảnh của cửa hàng', () => {
  const invalidPhotos = [
    '/images/../rieng.webp', '/images/phu/gay.webp', '/images/..\\gay.webp',
    '/images/%2e%2e%2fgay.webp', '/images/gay.webp?ma=123', '/images/gay.webp#abc',
    '/images/gay.jpg', '/images/.webp', '/images/gay.webp\n', '/khac/gay.webp',
    'https://example.com/gay.webp', 'C:/anh/gay.webp', '', null, { path: '/images/gay.webp' },
  ];
  for (const photo of invalidPhotos) {
    assert.throws(() => receipt(input, [{ ...product, photo }]), /Ảnh gậy/);
    const saved = { ...makeReceipt(), product: { ...product, photo } };
    assert.throws(() => publicProfile({ receipt: saved, services: [] }), /Ảnh gậy/);
  }
});

test('Hồ sơ công khai chỉ chứa thông tin gậy, hỗ trợ và lịch sử dịch vụ được phép', () => {
  const saved = makeReceipt();
  const row = {
    token: 'ma-rieng',
    contact: { phone: 'lien-he-mau-2' },
    receipt: {
      ...saved,
      customer: { name: 'Khách hàng', phone: 'lien-he-mau-3' },
      token: 'ma-phieu-rieng',
      product: {
        ...saved.product,
        price: 3200000,
        displayPrice: '3.200.000 đồng',
        originalPath: 'C:/anh-rieng/gay.webp',
        private: { contact: { phone: 'lien-he-mau-4' } },
      },
    },
    services: [
      {
        day: '2026-12-21',
        kind: 'Kiểm tra',
        note: 'Ghi chú riêng',
        price: 100000,
        token: 'ma-dich-vu',
        private: { phone: 'lien-he-mau-5' },
      },
    ],
  };
  const original = structuredClone(row);
  const result = publicProfile(row);

  assert.deepEqual(result, {
    product,
    day: input.day,
    careUntil: input.careUntil,
    careText: input.careText,
    services: [{ day: '2026-12-21', kind: 'Kiểm tra' }],
  });
  assert.deepEqual(row, original);
  assert.notEqual(result.product, row.receipt.product);
  assert.notEqual(result.services[0], row.services[0]);
});

test('Không cho phép giấu dữ liệu riêng trong các trường công khai', () => {
  const privateData = { phone: 'lien-he-mau-6', token: 'ma-rieng' };
  for (const field of Object.keys(product)) {
    const saved = makeReceipt();
    saved.product[field] = privateData;
    assert.throws(() => publicProfile({ receipt: saved, services: [] }), Error);
  }
  for (const careText of [privateData, ['Ghi chú'], '<script>abc</script>', 'Chữ\u0000ẩn']) {
    assert.throws(() => makeReceipt({ careText }), /Điều kiện hỗ trợ/);
    const saved = { ...makeReceipt(), careText };
    assert.throws(() => publicProfile({ receipt: saved, services: [] }), /Điều kiện hỗ trợ/);
  }
});

test('Giữ nguyên thứ tự và các lần chăm sóc trùng ngày, trùng loại', () => {
  const kinds = ['Kiểm tra', 'Thay đầu tẩy', 'Vệ sinh', 'Bảo dưỡng', 'Đổi ngọn', 'Kiểm tra'];
  const services = kinds.map(kind => ({ day: '2026-12-22', kind, note: 'Nội bộ' }));
  const result = publicProfile({ receipt: makeReceipt(), services });
  assert.deepEqual(result.services, kinds.map(kind => ({ day: '2026-12-22', kind })));
  assert.deepEqual(publicProfile({ receipt: makeReceipt(), services: [] }).services, []);
});

test('Từ chối loại dịch vụ ngoài danh sách và ngày chăm sóc sai', () => {
  const saved = makeReceipt();
  for (const kind of ['Khác', 'kiểm tra', 'Vệ sinh ', 'lien-he-mau-0', '', null, { note: 'Riêng' }]) {
    const services = [{ day: '2026-12-22', kind }];
    assert.throws(() => publicProfile({ receipt: saved, services }), /Loại dịch vụ/);
  }
  const services = [{ day: '2027-02-29', kind: 'Vệ sinh' }];
  assert.throws(() => publicProfile({ receipt: saved, services }), /Ngày chăm sóc gậy/);
  assert.throws(() => publicProfile({ receipt: saved, services: [null] }), /chăm sóc gậy/);
  assert.throws(() => publicProfile({ receipt: saved, services: {} }), /Lịch sử/);
  assert.throws(() => publicProfile(null), /phiếu bán hàng/);
});
