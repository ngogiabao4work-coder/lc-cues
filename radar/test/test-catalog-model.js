'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildCatalog } = require('../src/catalog/model');

const id = 'aaaaaaaa111122223333bbbbbbbbbbbb';
const dir = 'Kho/1. Ngọn/087 Mẫu';
const driveRoot = path.resolve('drive-gia-lap');

function fixture() {
  return {
    items: [{ id, stt: 87, status: 'Còn hàng', updatedAt: 10, name: 'Tên nội bộ', price: 7654321 }],
    catalogRows: [{
      itemId: 'AAAAAAAA-1111-2222-3333-BBBBBBBBBBBB', visible: true,
      name: 'Ngọn mẫu', type: 'Ngọn', brand: 'Hãng A', condition: 95, joint: 'Radial',
      tipMm: 12.4, material: 'Carbon', tip: 'M', description: 'Mô tả công khai',
      price: 10500000, updatedAt: 20,
    }],
    itemdir: [{ itemId: id, dir }],
    drivedirs: [{ dir, place: 'kho', photos: '["10.JPG","2.webp","1.png","clip.mp4","3.heic"]' }],
    settings: { driveRoot },
  };
}

test('Ghép theo ID Kho, chỉ xuất trường công khai và sắp ảnh theo tên như Drive', () => {
  const input = fixture();
  const before = structuredClone(input);
  assert.deepEqual(buildCatalog(input), {
    products: [{
      code: '087', name: 'Ngọn mẫu', type: 'Ngọn', brand: 'Hãng A', condition: 95, joint: 'Radial',
      tipMm: 12.4, material: 'Carbon', tip: 'M', description: 'Mô tả công khai',
      webPrice: 11600000,
      photos: ['1.png', '2.webp', '10.JPG'].map(name => path.join(driveRoot, dir, name)),
      status: 'ban', updatedAt: 20,
    }],
    sold: [], skipped: [],
  });
  assert.deepEqual(input, before);
});

test('Giá web dùng Giá bán của Catalog, tôn trọng mốc tròn, cấu hình và giá để trống', () => {
  const input = fixture();
  const priceFor = price => {
    input.catalogRows[0].price = price;
    return buildCatalog(input).products[0].webPrice;
  };
  assert.equal(priceFor(10500000), 11600000);
  assert.equal(priceFor(10000000), 11000000);
  assert.equal(priceFor(10000001), 11100000);
  assert.equal(priceFor(null), null);
  assert.equal(priceFor(undefined), null);
  input.settings.catalogMarkup = 0;
  input.settings.catalogRound = 50000;
  assert.equal(priceFor(10000001), 10050000);
  input.settings.catalogMarkup = 0.12;
  assert.equal(priceFor(12500000), 14000000);
  input.settings.catalogRound = 0;
  assert.equal(priceFor(12500000), null);
});

test('Kho chuyển Đã bán thì tách món và ẩn giá ngay cả khi ảnh vẫn ở Kho', () => {
  const input = fixture();
  input.items.push({ id: 'sold', stt: 9, status: 'Đã bán', updatedAt: 30, soldPrice: 11111111 });
  input.catalogRows.unshift({ ...input.catalogRows[0], itemId: 'sold', name: 'Món đã bán' });
  input.itemdir.push({ itemId: 'sold', dir: 'Kho/009' });
  input.drivedirs.push({ dir: 'Kho/009', photos: ['a.jpeg'] });
  const { products, sold, skipped } = buildCatalog(input);
  assert.deepEqual(products.map(p => p.code), ['087']);
  assert.equal(sold.length, 1);
  assert.equal(sold[0].code, '009');
  assert.equal(sold[0].status, 'daban');
  assert.equal(sold[0].webPrice, null);
  assert.equal(sold[0].updatedAt, 30);
  assert.deepEqual(sold[0].photos, [path.join(driveRoot, 'Kho/009/a.jpeg')]);
  assert.deepEqual(skipped, []);
});

test('Nhận cột tiếng Việt và mã ký gửi K03, các trường tùy chọn có thể để trống', () => {
  const input = fixture();
  input.catalogRows = [{
    'Món kho': id, 'Hiện trên web': true, 'Tên hiện trên web': 'Món mẫu', 'Loại': 'Chuôi',
    'Hãng': 'Hãng B', 'Tình trạng %': 90, 'Ren': 'Radial', 'Giá bán': 2000000,
  }];
  input.items[0].stt = 'K03';
  const [product] = buildCatalog(input).products;
  assert.equal(product.code, 'K03');
  assert.equal(product.webPrice, 2200000);
  assert.equal(product.tipMm, null);
  assert.equal(product.description, '');
  input.items[0].stt = 0;
  input.itemdir[0].dir = input.drivedirs[0].dir = 'SGC/Chuôi/K03 Mẫu';
  assert.equal(buildCatalog(input).products[0].code, 'K03');
});

function checkSkipped(input, reason) {
  const { products, sold, skipped } = buildCatalog(input);
  assert.deepEqual(products, []);
  assert.deepEqual(sold, []);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].itemId, id);
  assert.match(skipped[0].reason, reason);
}

test('Bỏ món thiếu dòng Catalog, trùng dòng, tắt hiển thị, thiếu mã hoặc chưa rõ trạng thái', () => {
  const input = fixture();
  input.catalogRows.push(input.catalogRows[0]);
  checkSkipped(input, /Trùng/);
  input.catalogRows = [];
  checkSkipped(input, /Chưa có dòng Catalog/);
  for (const visible of [false, undefined, 'false']) {
    const hidden = fixture();
    hidden.catalogRows[0].visible = visible;
    checkSkipped(hidden, /Hiện trên web/);
  }
  const unknown = fixture();
  unknown.items[0].stt = 0;
  checkSkipped(unknown, /STT/);
  unknown.items[0].status = 'Chưa xác nhận';
  checkSkipped(unknown, /trạng thái Kho/);
});

test('Cảnh báo nêu đúng từng cột bắt buộc còn thiếu', () => {
  for (const [field, reason] of [
    ['name', /Tên hiện trên web/], ['type', /Loại/], ['brand', /Hãng/],
    ['condition', /Tình trạng %/], ['joint', /Ren/],
  ]) {
    const input = fixture();
    input.catalogRows[0][field] = field === 'condition' ? null : '  ';
    checkSkipped(input, reason);
  }
});

test('Dòng Catalog không nối được tới đúng một món Kho không được lên web', () => {
  const input = fixture();
  input.items = [];
  checkSkipped(input, /Không tìm thấy Món kho/);
  input.catalogRows[0].itemId = null;
  const { products, sold, skipped } = buildCatalog(input);
  assert.deepEqual(products, []);
  assert.deepEqual(sold, []);
  assert.deepEqual(skipped, [{ itemId: null, reason: 'Thiếu liên kết Món kho' }]);
});

test('Thiếu liên kết ảnh, JSON hỏng, sai định dạng hay đường dẫn không hợp lệ đều bị bỏ', () => {
  const input = fixture();
  for (const photos of ['[]', 'hỏng', '{}', null, ['clip.mov', '1.heic', '../a.jpg', '..\\b.png']]) {
    input.drivedirs[0].photos = photos;
    checkSkipped(input, /ảnh/);
  }
  input.drivedirs[0].photos = ['1.jpg'];
  input.itemdir[0].dir = input.drivedirs[0].dir = '../ngoai-drive';
  checkSkipped(input, /ảnh/);
  input.itemdir = [];
  checkSkipped(input, /ảnh/);
});

test('Quét toàn bộ kết quả kể cả cảnh báo để bắt rò rỉ giá thu, tên khách và ghi chú', () => {
  const privateData = { cost: 123456789, customer: 'Khách giả lập', notes: 'Ghi chú riêng' };
  for (const status of ['Còn hàng', 'Đã bán', 'Chưa xác nhận']) {
    const input = fixture();
    Object.assign(input.items[0], privateData, { status });
    Object.assign(input.catalogRows[0], privateData, { description: privateData });
    const json = JSON.stringify(buildCatalog(input));
    assert.doesNotMatch(json, /cost|123456789|customer|Khách giả lập|notes|Ghi chú riêng|Tên nội bộ|7654321/);
  }
});
