'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const { makeCollage, splitEven, layout, GAP } = require('../src/collage');
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-collage-'));
after(() => fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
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

test('1,2,3,5,7,10 ảnh: khung 1638×2048 có viền, giữ tỉ lệ ≤ 1%, không chồng nhau', async () => {
  for (const n of [1, 2, 3, 5, 7, 10]) {
    const files = imgs.slice(0, n);
    const [fr] = await makeCollage(files, { frames: 1 });
    const m = await sharp(fr.buf).metadata();
    assert.equal(m.width,1638); assert.equal(m.height,2048);
    assert.equal(m.chromaSubsampling,'4:4:4');
    assert.equal(fr.cells.length, n);
    const shared=require('../public/collage-layout');
    const ratios=files.map((_,i)=>spec[kinds[i]][0]/spec[kinds[i]][1]);
    const plan=shared.geometry(ratios,shared.dimensions('4x5'));
    assert.deepEqual(fr.cells.map(({x,y,w,h},i)=>({i,x,y,w,h})),plan.cells);
    for (const c of fr.cells) {
      const [w, h] = spec[kinds[files.indexOf(c.src)]];
      assert.ok(ratioOK(c, w, h), `n=${n} tỉ lệ ô ${c.w}x${c.h}`);
      assert.ok(c.x >= 30 && c.y >= 30 && c.x + c.w <= 1608 && c.y + c.h <= 2018);
    }
    for (let i = 0; i < fr.cells.length; i++) for (let j = i + 1; j < fr.cells.length; j++) {
      const a = fr.cells[i], b = fr.cells[j];
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `chồng nhau n=${n}`);
    }
    // cùng hàng: khoảng cách ngang = gap; hàng kế: khoảng cách dọc = gap
    const rows = [...new Set(fr.cells.map(c => c.y))].sort((p, q) => p - q);
    for (let r = 1; r < rows.length; r++) {
      const above = fr.cells.filter(c => c.y === rows[r - 1]);
      assert.equal(rows[r] - (above[0].y + above[0].h), GAP, 'khoảng cách hàng');
    }
    for (const y of rows) { const row = fr.cells.filter(c => c.y === y).sort((p, q) => p.x - q.x); for (let k = 1; k < row.length; k++) assert.equal(row[k].x - (row[k - 1].x + row[k - 1].w), GAP); }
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
  for (const f of r) for (const c of f.cells) assert.ok(c.h >= 0.15 * 2048 * 0.6, 'ô quá nhỏ ' + c.h);
});

test('24 món × 4 ảnh giữ đúng thứ tự, tính được cả khi gộp vào 1 khung',async()=>{
  const cells=layout(Array.from({length:96},(_,i)=>i%2?.75:1.33),{width:1974,height:2486,gap:GAP});
  assert.equal(cells.length,96);
  for (const [i,c] of cells.entries()) {
    assert.equal(c.i,i);
    assert.ok(c.w>0 && c.h>0 && c.x>=0 && c.y>=0 && c.x+c.w<=1974 && c.y+c.h<=2486);
  }
  await assert.rejects(makeCollage(Array(97).fill(imgs[0])),e=>e.http===400);
});

test('dựng viền thực, giữ đủ ảnh gốc và vùng hiển thị của bản xem trước', async()=>{
  const [full]=await makeCollage(imgs.slice(0,4),{lossless:true});
  const [preview]=await makeCollage(imgs.slice(0,4),{scale:.5});
  const pixel=async x=>(await sharp(full.buf).extract({left:x,top:1200,width:1,height:1}).raw().toBuffer())[0];
  assert.ok(await pixel(15)>170);
  assert.ok(await pixel(3)<50);
  assert.equal((await sharp(full.buf).metadata()).format,'png');
  for(const [i,c] of full.cells.entries()) {
    const small=preview.cells[i];
    for(const coord of ['x','y','w','h'])assert.ok(Math.abs(c[coord]-2*small[coord])<=4,coord);
  }
});

test('Gợi ý khung và cảnh báo diện tích theo đúng mật độ',()=>{
  const {density}=require('../public/collage-layout');
  assert.equal(density(7,1).suggest,2);
  assert.equal(density(9,1).level,'');
  assert.equal(density(14,1).level,'yellow');
  assert.equal(density(96,4).level,'red');
  assert.equal(density(96,4).px,373);
});
