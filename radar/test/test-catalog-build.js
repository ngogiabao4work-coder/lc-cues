'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { prepareImage } = require('../src/catalog/images');
const { buildSite, assertSafeSite } = require('../src/catalog/build');
const { buildCatalog } = require('../src/catalog/model');

async function fixture(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-catalog-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const dir = 'Kho/087', driveRoot = path.join(dataDir, 'drive');
  const file = name => path.join(driveRoot, dir, name);
  await fs.mkdir(file(''), { recursive: true });
  await sharp({ create: { width: 900, height: 1800, channels: 3, background: '#222' } })
    .withMetadata({ orientation: 6 }).jpeg().toFile(file('2.jpg'));
  await sharp({ create: { width: 900, height: 1800, channels: 3, background: '#eee' } })
    .png().toFile(file('10.png'));
  await fs.writeFile(file('1.jpg'), 'ảnh hỏng');
  const items = [
    { id: 'a', stt: 87, status: 'Còn hàng', price:10500000, cost: 123456789, customer: 'Khách giả lập', updatedAt: 1000 },
    { id: 'b', stt: 'K03', status: 'Đã bán', cost: 7777777, soldPrice: 8888888 },
    { id: 'c', stt: 9, status: 'Còn hàng', cost: 987654321 },
  ];
  const row = { type: 'Ngọn', brand: 'Hãng A', condition: 95, joint: 'Radial', visible: true, tipMm: 12.4 };
  const settings = { driveRoot, catalogSite: 'lc-cues' };
  const source = {
    items, settings,
    catalogRows: [
      { ...row, itemId: 'a', name: 'Ngọn A & B', description: 'Mô tả "mẫu"', price: 10500000 },
      { ...row, itemId: 'b', name: 'Món ký gửi', price: 15500000 },
    ],
    itemdir: [{ itemId: 'a', dir }, { itemId: 'b', dir }],
    drivedirs: [{ dir, photos: ['10.png', '2.jpg'] }],
  };
  const model = buildCatalog(source);
  const site = path.join(dataDir, 'catalog-site');
  return { file, dataDir, site, source, read: name => fs.readFile(path.join(site, name), 'utf8'),
    args: { ...model, items, settings, dataDir } };
}

test('WebP đúng SHA-256, cạnh dài 600/1600, xoay EXIF và tái sử dụng cache theo nội dung', async t => {
  const { dataDir, file } = await fixture(t);
  const cache = path.join(dataDir, 'catalog-cache');
  const hash = createHash('sha256').update(await fs.readFile(file('2.jpg'))).digest('hex');
  const names = await prepareImage(file('2.jpg'), cache);
  assert.deepEqual(names, { thumb: hash + '-600.webp', src: hash + '-1600.webp' });
  const portrait = await prepareImage(file('10.png'), cache);
  for (const [key, size] of [['thumb', 600], ['src', 1600]]) {
    const target = path.join(cache, names[key]);
    const landscape = await sharp(await fs.readFile(target)).metadata();
    const vertical = await sharp(await fs.readFile(path.join(cache, portrait[key]))).metadata();
    assert.equal(landscape.format, 'webp');
    assert.equal(landscape.exif, undefined);
    assert.deepEqual([landscape.width, landscape.height], [size, size / 2]);
    assert.deepEqual([vertical.width, vertical.height], [size / 2, size]);
    await fs.utimes(target, 1000, 1000);
  }
  await fs.copyFile(file('2.jpg'), file('copy.jpg'));
  assert.deepEqual(await prepareImage(file('copy.jpg'), cache), names);
  for (const name of Object.values(names)) assert.equal((await fs.stat(path.join(cache, name))).mtimeMs, 1000000);
  await fs.copyFile(file('10.png'), file('copy.jpg'));
  assert.deepEqual(await prepareImage(file('copy.jpg'), cache), portrait);
});

test('Build đủ trang, giá web và ảnh chia sẻ, không xuất đường dẫn gốc hoặc giá món đã bán', async t => {
  const { args, site, read } = await fixture(t);
  args.products[0].note = 'Ghi chú riêng';
  args.sold[0].webPrice = 5555555;
  const result = await buildSite(args);
  assert.equal(result.siteDir, site);
  assert.deepEqual(result.skipped, []);
  const home = await read('index.html');
  assert.match(home, /href="\/p\/087\/"/);
  assert.match(home, /10\.900\.000đ/);
  assert.match(home, /<details id="sold">/);
  assert.match(home, /href="\/p\/K03\/"/);
  assert.match(await read('404.html'), /Không tìm thấy trang/);
  for (const f of ['style.css', 'browser.js']) assert.ok((await read(f)).length);
  const json = await read('catalog.json');
  const { products, sold } = JSON.parse(json);
  assert.equal(products[0].webPrice, 10900000);
  assert.equal(sold[0].status, 'daban');
  assert.ok(!Object.hasOwn(sold[0], 'webPrice'));
  assert.equal((await fs.readdir(path.join(site, 'img'))).length, 4);
  const cover = products[0].photos[0];
  assert.match(cover.src, /^\/img\/[a-f0-9]{64}-1600\.webp$/);
  assert.ok(home.includes(cover.thumb));
  const detail = await read('p/087/index.html');
  for (const html of [home, detail]) {
    assert.ok(html.includes('property="og:image" content="https://lc-cues.web.app' + cover.src + '"'));
    assert.match(html, /property="og:image:type" content="image\/webp"/);
    assert.match(html, /property="og:image:width" content="1600"/);
    assert.match(html, /property="og:image:height" content="800"/);
  }
  assert.match(detail, /property="og:image:alt" content="Ngọn A &amp; B/);
  assert.match(detail, /property="og:title" content="Ngọn A &amp; B/);
  assert.match(detail, /property="og:description" content="Mô tả &quot;mẫu&quot;"/);
  assert.match(detail, /https:\/\/lc-cues\.web\.app\/p\/087\//);
  assert.match(detail, /Messenger/);
  assert.match(detail, /Zalo/);
  const past = await read('p/K03/index.html');
  assert.match(past, /Đã bán/);
  assert.doesNotMatch(past, /Liên hệ để biết giá|[0-9]đ/);
  assert.doesNotMatch(json + home + detail + past, /5555555|8888888|Khách giả lập|Ghi chú riêng|Kho\/087|2\.jpg|cost/);
});

test('Lỗi một ảnh dùng ảnh hợp lệ tiếp theo, hết ảnh bỏ riêng món, thay bản cũ không để file thừa', async t => {
  const { args, read, file, site } = await fixture(t);
  await buildSite(args);
  args.products[0].photos = [file('1.jpg'), file('missing.jpg'), file('10.png')];
  args.sold[0].photos = [file('1.jpg')];
  const result = await buildSite(args);
  assert.deepEqual(result.skipped.map(s => s.code), ['087', 'K03']);
  assert.equal(result.products, 1);
  assert.equal(result.sold, 0);
  const catalog = JSON.parse(await read('catalog.json'));
  assert.equal(catalog.products[0].photos.length, 1);
  assert.ok((await read('p/087/index.html')).includes(catalog.products[0].photos[0].src));
  assert.match(await read('p/087/index.html'), /property="og:image:width" content="800"/);
  assert.match(await read('p/087/index.html'), /property="og:image:height" content="1600"/);
  assert.equal((await fs.readdir(path.join(site, 'img'))).length, 2);
  await assert.rejects(read('p/K03/index.html'), { code: 'ENOENT' });
  await buildSite({ ...args, products: [], sold: [] });
  assert.match(await read('index.html'), /Hiện chưa có sản phẩm/);
  assert.deepEqual(await fs.readdir(path.join(site, 'img')), []);
});

test('Trang tĩnh thoát ký tự HTML, giữ giá để trống, sắp món mới trước và build lặp lại ổn định', async t => {
  const { args, read } = await fixture(t);
  args.publishedAt = Date.parse('2026-12-14T02:36:00.000Z');
  args.products.push({ ...args.products[0], code: '090', updatedAt: 2000, webPrice: null,
    name: 'Mẫu <script>1</script>', joint: 'A" onclick="test', description: '<img src=x onerror="foo">' });
  await buildSite(args);
  const home = await read('index.html');
  const detail = await read('p/090/index.html');
  assert.ok(home.indexOf('/p/090/') < home.indexOf('/p/087/'));
  assert.doesNotMatch(home + detail, /<script>1| onclick="test|<img src=x/);
  assert.match(detail, /&lt;img/);
  assert.match(detail, /Liên hệ/);
  const stamp = /<time id="catalog-release" datetime="2026-12-14T02:36:00\.000Z">Cập nhật lúc 09:36[^<]*<\/time>/;
  for (const html of [home, detail, await read('p/K03/index.html')]) assert.match(html, stamp);
  await buildSite(args);
  assert.equal(await read('index.html'), home);
  assert.equal(await read('p/090/index.html'), detail);
});

test('Chỉ miễn quét đúng ô giá bán đã tính lại, kể cả khi trùng giá thu của món khác', async t => {
  const { args, source, read } = await fixture(t);
  args.items[2].cost = 10900000;
  const row = source.catalogRows[0];
  row['Giá bán'] = row.price;
  delete row.price;
  await assert.rejects(buildSite(args), /dữ liệu cấm/);
  const input = { ...args, ...source };
  await buildSite(input);
  const old = await read('catalog.json');
  assert.equal(JSON.parse(old).products[0].webPrice, 10900000);
  assert.match(await read('index.html'), /data-price="10900000"/);
  assert.match(await read('index.html'), /10\.900\.000đ/);
  assert.match(await read('p/087/index.html'), /10\.900\.000đ/);
  for (const price of [9000000,null]) {
    const items = input.items.map(x => x.id === 'a' ? {...x, price} : x);
    await assert.rejects(buildSite({...input, items}), /giá web không khớp/);
  }
  for (const change of [{ visible: false }, { itemId: 'b' }]) {
    await assert.rejects(buildSite({ ...input, catalogRows: [{ ...row, ...change }] }), /giá web không khớp/);
  }
  for (const change of [{ code: '099' }, { webPrice: 9876543 }]) {
    const products = [{ ...args.products[0], ...change }];
    await assert.rejects(buildSite({ ...input, products }), /giá web không khớp/);
  }
  for (const [group, field, value] of [
    ['products', 'name', 'Mẫu 10900000'], ['products', 'description', '10.900.000đ'],
    ['products', 'tipMm', 10900000], ['sold', 'description', '10900000'], ['products', 'joint', 'secret_'],
  ]) {
    const changed = [{ ...input[group][0], [field]: value }];
    await assert.rejects(buildSite({ ...input, [group]: changed }), /dữ liệu cấm/);
  }
  assert.equal(await read('catalog.json'), old);
});

test('Quét cả thư mục con và file nhị phân, chặn giá thu của món không lên web cùng mọi chuỗi cấm', async t => {
  const { args, dataDir } = await fixture(t);
  const folder = path.join(dataDir, 'scan');
  await fs.mkdir(path.join(folder, 'img'), { recursive: true });
  for (const value of ['cost', 'notionToken', 'ntn_', 'secret_', '987654321', '987.654.321']) {
    await fs.writeFile(path.join(folder, 'img', 'sample.webp'), Buffer.from('\0' + value + '\0'));
    await assert.rejects(assertSafeSite(folder, args.items), /dữ liệu cấm/);
  }
});

test('Hủy build không để lộ thông tin, bảo toàn bản tốt khi quét lỗi hoặc mã món không an toàn', async t => {
  const { args, dataDir, read } = await fixture(t);
  await buildSite(args);
  const old = await read('catalog.json');
  args.products[0].description = 'Sai nội dung 987654321';
  await assert.rejects(buildSite(args), error => /dữ liệu cấm/.test(error.message) && !error.message.includes('987654321'));
  assert.equal(await read('catalog.json'), old);
  assert.doesNotMatch(await read('p/087/index.html'), /987654321/);
  assert.ok(!(await fs.readdir(dataDir)).some(file => file.startsWith('.catalog-build-')));
  await assert.rejects(buildSite({ ...args, items: undefined }), /danh sách Kho/);
  for (const code of ['../escape', 'K03']) {
    args.products[0].code = code;
    await assert.rejects(buildSite(args), /Mã món/);
  }
  assert.equal(await read('catalog.json'), old);
});
