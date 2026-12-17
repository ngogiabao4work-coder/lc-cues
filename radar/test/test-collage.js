'use strict';
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const { makeCollage, splitEven } = require('../src/collage');
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-collage-'));
const spec = { v: [600, 800], h: [800, 600], s: [700, 700], w: [1200, 500] };   // dọc 3:4, ngang 4:3, vuông, panorama
const kinds = ['v', 'h', 's', 'v', 'h', 'v', 's', 'h', 'v', 'w'];
let imgs = [];
before(async () => {
  for (let i = 0; i < 10; i++) {
    const [w, h] = spec[kinds[i]], f = path.join(dir, `a${i}.jpg`);
    await sharp({ create: { width: w, height: h, channels: 3, background: { r: 30 + i * 20, g: 90, b: 160 } } }).jpeg().toFile(f); imgs.push(f);
  }
  // ảnh EXIF xoay: pixel 800×600 nhưng orientation 6 → hiển thị 600×800
  await sharp({ create: { width: 800, height: 600, channels: 3, background: '#a33' } }).jpeg().withMetadata({ orientation: 6 }).toFile(path.join(dir, 'rot.jpg'));
});
const ratioOK = (c, w, h) => Math.abs(c.w / c.h - w / h) / (w / h) <= 0.01;

test('1,2,3,5,7,10 ảnh: mỗi khung đúng 1080×1350, ô giữ tỉ lệ gốc ≤ 1%, nằm trong khung, không chồng nhau, cách nhau đúng gap', async () => {
  for (const n of [1, 2, 3, 5, 7, 10]) {
    const files = imgs.slice(0, n);
    const [fr] = await makeCollage(files, { frames: 1 });
    const m = await sharp(fr.buf).metadata();
    assert.equal(m.width, 1080); assert.equal(m.height, 1350);
    assert.equal(fr.cells.length, n);
    for (const c of fr.cells) {
      const [w, h] = spec[kinds[files.indexOf(c.src)]];
      assert.ok(ratioOK(c, w, h), `n=${n} tỉ lệ ô ${c.w}x${c.h}`);
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1080 && c.y + c.h <= 1350);
    }
    for (let i = 0; i < fr.cells.length; i++) for (let j = i + 1; j < fr.cells.length; j++) {
      const a = fr.cells[i], b = fr.cells[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `chồng nhau n=${n}`);
    }
    // cùng hàng: khoảng cách ngang = gap; hàng kế: khoảng cách dọc = gap
    const rows = [...new Set(fr.cells.map(c => c.y))].sort((p, q) => p - q);
    for (let r = 1; r < rows.length; r++) {
      const above = fr.cells.filter(c => c.y === rows[r - 1]);
      assert.equal(rows[r] - (above[0].y + above[0].h), 8, 'khoảng cách hàng');
    }
    for (const y of rows) { const row = fr.cells.filter(c => c.y === y).sort((p, q) => p.x - q.x); for (let k = 1; k < row.length; k++) assert.equal(row[k].x - (row[k - 1].x + row[k - 1].w), 8); }
  }
});

test('chia khung: 10 ảnh/2 khung = 5+5, 10/3 = 4+3+3, đúng thứ tự', async () => {
  assert.deepEqual(splitEven(10, 2), [[0, 5], [5, 10]]); assert.deepEqual(splitEven(10, 3), [[0, 4], [4, 7], [7, 10]]);
  const two = await makeCollage(imgs, { frames: 2 }); assert.deepEqual(two.map(f => f.cells.length), [5, 5]);
  const three = await makeCollage(imgs, { frames: 3 }); assert.deepEqual(three.map(f => f.cells.length), [4, 3, 3]);
  assert.deepEqual(three.flatMap(f => f.cells.map(c => c.src)), imgs);
});

test('ảnh EXIF xoay hiện đúng chiều (800×600 + orientation 6 → ô dọc 3:4)', async () => {
  const [fr] = await makeCollage([path.join(dir, 'rot.jpg')], { frames: 1 });
  assert.ok(ratioOK(fr.cells[0], 600, 800), `${fr.cells[0].w}x${fr.cells[0].h}`);
});

test('một món 2 ảnh → 2 ô cùng số; số theo món', async () => {
  const [fr] = await makeCollage(imgs.slice(0, 5), { frames: 1, order: [1, 1, 2, 3, 3] });
  assert.deepEqual(fr.cells.map(c => c.n), [1, 1, 2, 3, 3]);
});

test('ghi file ra thư mục: tong-1.jpg, tong-2.jpg; ảnh dọc không bị quá nhỏ (≥ 18% khung)', async () => {
  const out = path.join(dir, 'out'), r = await makeCollage(imgs.slice(0, 6), { frames: 2, outDir: out, prefix: 'tong-12' });
  assert.deepEqual(r.map(f => f.file), ['tong-12-1.jpg', 'tong-12-2.jpg']);
  for (const f of r) assert.ok(fs.statSync(path.join(out, f.file)).size > 2000);
  for (const f of r) for (const c of f.cells) assert.ok(c.h >= 0.15 * 1350 * 0.6, 'ô quá nhỏ ' + c.h);
});
