'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

test('Story · giữ đúng thứ tự ảnh, vùng cắt và lớp chữ trong khung xuất', async t => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  const page = await browser.newPage();
  for (const file of ['story-model.js', 'story-render.js']) {
    await page.addScriptTag({ path: path.join(__dirname, '../public', file) });
  }
  const result = await page.evaluate(async () => {
    async function swatch(color) {
      const source = document.createElement('canvas');
      const ctx = source.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, source.width, source.height);
      const img = new Image();
      img.src = source.toDataURL();
      await img.decode();
      return img;
    }
    const images = await Promise.all(['red', 'blue', 'lime', 'white'].map(swatch));
    const product = { name: 'Chuôi gỗ Ấn Độ khảm xà cừ và họa tiết lá phong', code: 'M04', price: 6800000 };
    const canvas = document.createElement('canvas');
    const draw = doc => StoryRender.draw(canvas, doc, product, images, images[3]);
    const ctx = canvas.getContext('2d');
    const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);

    const collage = StoryModel.create('collage', 4);
    const boxes = draw(collage);
    const swatches = boxes.slice(0, 3).map(box => pixel(box.x, box.y));
    const logo = pixel(collage.logo.x, collage.logo.y);
    const gap = pixel(540, 1385);

    const photo = StoryModel.create('clean', 4);
    photo.photos[0].angle = 43;
    draw(photo);
    const corners = [[2, 2], [1077, 2], [2, 1917], [1077, 1917]].map(([x, y]) => pixel(x, y));
    Object.assign(photo.photos[0], { fit: 'contain', zoom: .5, x: 1080, y: -1920 });
    const [panned] = draw(photo);
    const center = pixel(panned.x + panned.offsetX, panned.y + panned.offsetY);
    const margin = pixel(2, 2);

    const price = StoryModel.create('price', 4);
    Object.assign(price.name, { size: 220, x: 0, y: 0, angle: -37, background: true, outline: true });
    Object.assign(price.logo, { size: 440, x: 1080, y: 1920, angle: 55 });
    const rotated = draw(price).slice(1);
    const value = StoryRender.textValue(price, product, 'price');
    delete product.price;
    const missing = draw(price).map(box => box.id);
    return { swatches, logo, gap, corners, center, margin, rotated, value, missing,
      width: canvas.width, height: canvas.height };
  });

  const red = [255, 0, 0, 255];
  assert.deepEqual([result.width, result.height], [1080, 1920]);
  assert.deepEqual(result.swatches, [[0, 0, 255, 255], [0, 255, 0, 255], [255, 255, 255, 255]]);
  assert.deepEqual(result.gap, [255, 243, 219, 255]);
  assert.deepEqual(result.logo, [20, 46, 33, 255]);
  for (const corner of result.corners) assert.deepEqual(corner, red);
  assert.deepEqual(result.center, red);
  assert.deepEqual(result.margin, [20, 46, 33, 255]);
  assert.equal(result.value, '6.800.000 đ');
  assert.deepEqual(result.missing, ['photo0', 'name', 'logo']);
  for (const { x, y, w, h, angle } of result.rotated) {
    const cos = Math.abs(Math.cos(angle * Math.PI / 180));
    const sin = Math.abs(Math.sin(angle * Math.PI / 180));
    assert.ok((w * cos + h * sin) / 2 <= Math.min(x, result.width - x));
    assert.ok((w * sin + h * cos) / 2 <= Math.min(y, result.height - y));
  }
});
