'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const test = require('node:test');
const sharp = require('sharp');
const { editorFixture } = require('./story-fixture');

const catalogPath = '/api/post/story/catalog';

async function stockEditor(t) {
  const { context, base, errors } = await editorFixture(t);
  const page = await context.newPage();
  const products = [
    {
      id: 'stock-' + 'a'.repeat(32), name: 'Chuôi Gỗ Đen', code: '035', price: 5800000,
      photos: [1, 2, 3, 4].map(n => '/story-media/ebony-' + n + '.webp'),
    },
    {
      id: 'stock-' + 'b'.repeat(32), name: 'Ngọn Maple', code: '135', price: 3200000,
      photos: ['/story-media/maple-1.webp'],
    },
  ];
  const requests = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.route(base + catalogPath, route => route.fulfill({ json: { products, issues: [] } }));
  t.after(() => {
    assert.equal(requests.includes('/api/post/story/day'), false, 'Mở Kho trong trình soạn phải độc lập với lịch ngày');
    assert.deepEqual(errors, []);
  });
  return { page, base, products };
}

test('Story · danh mục thật khi Kho trống chỉ trả danh sách sản phẩm và lý do', async t => {
  const { context, base } = await editorFixture(t);
  const response = await context.request.get(base + catalogPath);
  assert.equal(response.status(), 200);
  const data = await response.json();
  assert.deepEqual(Object.keys(data).sort(), ['issues', 'products']);
  assert.deepEqual(data.products, []);
  assert.ok(data.issues.length && data.issues.every(message => typeof message === 'string'));
});

test('Story · tìm theo tên, giữ góc ảnh ghép sau khi mở lại và ngăn tải tin có giá cũ', async t => {
  const { page, base, products } = await stockEditor(t);
  await page.goto(base + '/story.html');
  await page.click('#pickStock');
  await page.waitForSelector('#stockGrid button');
  await page.fill('#stockSearch', 'go den');
  const match = page.locator('#stockGrid button:visible');
  assert.equal(await match.count(), 1);
  assert.match(await match.textContent(), /Chuôi Gỗ Đen/);
  await match.click();
  await page.waitForSelector('#stockDialog', {state: 'hidden'});
  assert.equal(await page.locator('#photos button').count(), 4);
  await page.click('[data-layer=price]');
  assert.equal(await page.locator('#bound').isEditable(), false);
  assert.equal(await page.inputValue('#bound'), '5.800.000 đ');
  await page.click('[data-tool=layout]');
  await page.click('[data-layout=collage]');
  await page.click('#photos [data-photo-index="0"]');
  await page.locator('#status').filter({ hasText:'Đã lưu trên máy' }).waitFor();
  const positions = () => page.locator('#photos button').evaluateAll(buttons => buttons.map(b => b.dataset.slot || ''));
  assert.deepEqual(await positions(), ['Lớn', '', 'Trái', 'Phải']);

  await page.reload();
  await page.waitForSelector('#photos [data-photo-index="0"][data-slot]');
  assert.deepEqual(await positions(), ['Lớn', '', 'Trái', 'Phải']);
  assert.equal(await page.locator('#tracks .stockItem').count(), 1);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  assert.match(download.suggestedFilename(), /035.*collage\.jpg$/);
  const {format, width, height} = await sharp(await download.path()).metadata();
  assert.deepEqual([format, width, height], ['jpeg', 1080, 1920]);

  const unexpected = [];
  page.on('download', file => unexpected.push(file.suggestedFilename()));
  await page.click('#preview');
  await page.waitForSelector('#viewer[open]');
  products[0].price = 6100000;
  await page.click('#download');
  await page.waitForSelector('#viewer', {state:'hidden'});
  await page.locator('#toast').filter({hasText:'đã đổi'}).waitFor();
  assert.deepEqual(unexpected, []);
  await page.reload();
  await page.waitForSelector('#photos [data-photo-index="0"][data-slot]');
  await page.click('[data-layer=price]');
  assert.equal(await page.inputValue('#bound'), '6.100.000 đ');
  assert.deepEqual(await positions(), ['Lớn', '', 'Trái', 'Phải']);
});

test('Story · mở nháp không ghi đè, giữ đúng ảnh và chữ khi Kho sắp xếp lại hoặc bớt ảnh', async t => {
  const { page, base, products } = await stockEditor(t);
  await page.goto(base + '/story.html?stock=035');
  await page.waitForSelector('#photos [data-photo-index="0"]');
  await page.click('[data-tool=layout]');
  await page.click('[data-layout=collage]');
  await page.click('[data-layer=custom]');
  await page.fill('textarea', 'Xem chi tiết');
  await page.press('textarea', 'Tab');
  const stored = async () => {
    await page.locator('#status').filter({hasText:'Đã lưu trên máy'}).waitFor();
    return page.evaluate(() => StoryLibrary.open());
  };
  const original = await stored();
  const reload = async () => {
    await page.reload();
    await page.waitForSelector('#photos [data-photo-index="0"]');
    return stored();
  };
  assert.equal((await reload()).version, original.version);
  products[0].photos.reverse();
  const reordered = (await reload()).tracks[0];
  assert.deepEqual(reordered.doc.photos.map(p => p.index), [2,1,0]);
  products[0].photos.shift();
  const replaced = (await reload()).tracks[0];
  assert.deepEqual(replaced.doc.photos.map(p => p.index), [1,0,2]);
  products[0].photos.pop();
  const single = (await reload()).tracks[0];
  assert.equal(single.doc.photos.length, 1);
  assert.equal(single.doc.photos[0].index, 1);
  assert.equal(single.doc.custom.text, 'Xem chi tiết');
  await page.click('[data-layer=custom]');
  assert.equal(await page.inputValue('textarea'), 'Xem chi tiết');
});

test('Story · Kho trên màn hình 390 px tìm đúng mã, ẩn bố cục ghép khi có một ảnh và chặn món đã bán', async t => {
  const { page, base, products } = await stockEditor(t);
  await page.setViewportSize({width:390, height:844});
  await page.goto(base + '/story.html');
  await page.click('#files');
  await page.click('#pickStock');
  await page.waitForSelector('#stockGrid button');
  await page.fill('#stockSearch', '#35');
  const match = page.locator('#stockGrid button:visible');
  assert.equal(await match.count(), 1);
  assert.equal(await match.getAttribute('data-code'), '035');
  assert.ok(await page.locator('#stockDialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  await page.fill('#stockSearch', '#135');
  await match.click();
  await page.waitForSelector('#stockDialog', {state:'hidden'});
  assert.equal(await page.locator('#photos button').count(), 1);
  await page.click('[data-tool=layout]');
  assert.equal(await page.locator('#layouts [data-layout=collage]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  const downloads = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  products.pop();
  await page.click('#export');
  await page.locator('#toast').filter({hasText:'chưa dùng được'}).waitFor();
  assert.deepEqual(downloads, []);
  await page.reload();
  await page.locator('#stockMessage').filter({hasText:'#135'}).waitFor();
  assert.equal(await page.locator('#stockGrid button[data-code="135"]').count(), 0);
});
