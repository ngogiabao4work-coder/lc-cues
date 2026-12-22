'use strict';
// Tạo khung 4:5 từ ảnh gốc. Bản lưu để đóng dấu là PNG, chỉ nén JPEG khi xuất.
const fs = require('node:fs/promises'), path = require('node:path');
const sharp = require('sharp');
const WIDTH = 2048, HEIGHT = 2560, GAP = 12, REVISION = 2;
const MAX_PHOTOS = 24 * 4;
const JPEG = Object.freeze({quality: 95, chromaSubsampling: '4:4:4'});
const bad = message => Object.assign(new Error(message), {http:400});

/* chia thành `frames` nhóm liên tiếp, đều nhất có thể (10/3 → 4+3+3) */
function splitEven(n, frames) {
  const k = Math.max(1, Math.min(frames, n)), base = Math.floor(n / k), extra = n % k, out = [];
  let at = 0;
  for (let i = 0; i < k; i++) { const size = base + (i < extra ? 1 : 0); out.push([at, at + size]); at += size; }
  return out;
}

// Quy hoạch động theo số hàng và số ảnh đã xếp. Giữ thứ tự món, không liệt kê
// mọi hoán vị cắt hàng (cách cũ có thể kẹt luồng giao diện chỉ với 24 ảnh).
function bestRows(ratios, width, height, gap) {
  const n = ratios.length;
  const prefix = [0];
  for (const ratio of ratios) prefix.push(prefix.at(-1) + ratio);
  const maxPerRow = Math.max(4, Math.ceil(Math.sqrt(n) * 1.4));
  const maxRows = Math.min(n, Math.ceil(Math.sqrt(n) * 2.5), Math.floor(height / (gap + 2)));
  let best;
  for (let count = Math.ceil(n / maxPerRow); count <= maxRows; count++) {
    const target = (height - (count - 1) * gap) / count;
    const states = Array.from({length:count + 1}, () => []);
    states[0][0] = {cost:0};
    for (let row = 1; row <= count; row++) {
      const first = Math.max(row, n - maxPerRow * (count - row));
      const last = Math.min(n - (count - row), row * maxPerRow);
      for (let end = first; end <= last; end++) {
        for (let size = 1; size <= Math.min(end, maxPerRow); size++) {
          const prev = states[row - 1][end - size];
          if (!prev) continue;
          const sum = prefix[end] - prefix[end - size];
          const h = (width - (size - 1) * gap) / sum;
          const cost = prev.cost + Math.log(h / target) ** 2;
          if (!states[row][end] || cost < states[row][end].cost) {
            states[row][end] = {cost, prev, size, h};
          }
        }
      }
    }
    const last = states[count][n];
    if (!last) continue;
    const rows = [];
    for (let state = last; state.prev; state = state.prev) rows.unshift(state);
    const sumH = rows.reduce((sum, row) => sum + row.h, 0);
    const scale = Math.min(1, count * target / sumH);
    const fill = Math.min(sumH / (count * target), scale);
    const score = 1 - fill + .18 * Math.sqrt(last.cost / count);
    if (!best || score < best.score) best = {rows, scale, score};
  }
  if (!best) throw bad('Khung quá nhỏ, hãy chia ảnh thành nhiều khung.');
  return best;
}

function layout(ratios, {width, height, gap}) {
  const {rows, scale} = bestRows(ratios, width, height, gap);
  const heights = rows.map(row => Math.max(1, Math.floor(row.h * scale)));
  const contentH = heights.reduce((a,b) => a + b, 0) + (rows.length - 1) * gap;
  const cells = [];
  let y = Math.round((height - contentH) / 2), at = 0;
  for (const [r, row] of rows.entries()) {
    const h = heights[r];
    const widths = ratios.slice(at, at + row.size).map(ratio =>
      Math.min(width, Math.max(1, Math.round(row.h * scale * ratio))));
    const rowW = widths.reduce((a,b) => a + b, 0) + (row.size - 1) * gap;
    if (rowW > width) {
      const largest = widths.indexOf(Math.max(...widths));
      widths[largest] -= rowW - width;
    }
    let x = Math.max(0, Math.round((width - rowW) / 2));
    for (const w of widths) {
      cells.push({i:at++, x, y, w, h});
      x += w + gap;
    }
    y += h + gap;
  }
  return cells;
}

function badge(n, size) {
  const font = Math.round(size * (n > 9 ? .46 : .56));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="50%" cy="50%" r="48%" fill="#191d1c" fill-opacity=".90" stroke="#f0dfbb" stroke-width="${size * .028}"/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${font}" fill="#fffaf0">${Number(n)}</text>
  </svg>`);
}

const inputOptions = {limitInputPixels:64000000};
async function ratioOf(file) {
  const {width, height, orientation} = await sharp(file, inputOptions).metadata();
  if (!width || !height) throw bad('Ảnh không đọc được: ' + path.basename(file));
  return orientation >= 5 ? height / width : width / height;
}

// Xếp đúng một lần theo kích thước xuất, chừa lề quanh khung.
function frameCells(ratios, {width, height, gap}) {
  const pad = Math.round(width * .018);
  return layout(ratios, {width:width - 2 * pad, height:height - 2 * pad, gap})
    .map(cell => ({...cell, x:cell.x + pad, y:cell.y + pad}));
}

/* Ảnh nhỏ nhất còn bao nhiêu px sau khi khung thu về `side` px cạnh dài, lần lượt cho 1, 2, 3, 4 khung.
   Dùng đúng cách xếp của bản đăng, chỉ đọc kích thước nên rất nhanh. */
async function smallestShown(files, side) {
  if (!files.length || files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  const ratios = await Promise.all(files.map(ratioOf)), scale = Math.min(1, side / Math.max(WIDTH, HEIGHT));
  return [1,2,3,4].map(frames => {
    const cells = splitEven(files.length, frames).flatMap(([start,end]) => frameCells(ratios.slice(start,end), {width:WIDTH, height:HEIGHT, gap:GAP}));
    const {w, h} = cells.reduce((min, cell) => cell.w * cell.h < min.w * min.h ? cell : min);
    return {w:Math.round(w * scale), h:Math.round(h * scale)};
  });
}

async function renderFrame(files, order, start, {width, height, gap, bg, numbers, quality, lossless, scale}) {
  const ratios = [];
  for (const file of files) ratios.push(await ratioOf(file));
  // Bản xem trước thu theo toạ độ của kích thước xuất để tránh đổi hàng khi làm tròn lề hoặc khoảng cách.
  const pad = Math.round(width * .018), cells = frameCells(ratios, {width, height, gap});
  const px = length => Math.max(1, Math.round(length * scale));
  width=px(width);
  height=px(height);
  const layers = [], record = [];
  // Lớp viền mảnh màu champagne trên nền than, chừa lề đều cả bốn cạnh.
  const inset = px(pad / 2), line = Math.max(1, Math.round(width * .002));
  const border = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" fill="none" stroke="#cbb58a" stroke-width="${line}"/>
  </svg>`);
  layers.push({input:border, left:0, top:0});
  for (const cell of cells) {
    const i = cell.i, w = px(cell.w), h = px(cell.h);
    const x = px(cell.x), y = px(cell.y);
    const src = files[i], n = order?.[start + i] ?? start + i + 1;
    // Không chuyển ảnh con thành JPEG trước khi ghép. Chỉ giữ các ô đã thu nhỏ.
    const {data,info} = await sharp(src, inputOptions).rotate()
      .resize(w,h,{fit:'contain', background:bg, kernel:'lanczos3', fastShrinkOnLoad:false})
      .flatten({background:bg}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
    layers.push({input:data, raw:info, left:x, top:y});
    if (numbers) {
      const size = Math.min(Math.round(width * .052), Math.floor(Math.min(w,h) * .31));
      const offset = Math.round(size * .16);
      if (size >= 8) layers.push({input:badge(n,size), left:x + offset, top:y + offset});
    }
    record.push({src,n,x,y,w,h});
  }
  const image = sharp({create:{width,height,channels:3,background:bg}}).composite(layers);
  const buf = lossless ? await image.png({compressionLevel:2}).toBuffer() :
    await image.jpeg({...JPEG,quality}).toBuffer();
  return {buf,cells:record};
}

async function makeCollage(files, {frames = 1, width = WIDTH, height = HEIGHT, gap = GAP,
  bg = '#202321', numbers = true, order = null, quality = JPEG.quality, outDir = '', prefix = 'tong',
  scale = 1, lossless = false} = {}) {
  if (!Array.isArray(files) || !files.length) throw bad('Chưa chọn ảnh để ghép');
  if (files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  frames = Math.max(1, Math.min(4, Math.round(Number(frames)) || 1));
  const options = {width,height,gap,numbers,bg,quality,lossless,scale};
  const out = [];
  if (outDir) await fs.mkdir(outDir,{recursive:true});
  for (const [start,end] of splitEven(files.length, frames)) {
    const frame = await renderFrame(files.slice(start,end), order, start, options);
    const file = outDir ? `${prefix}-${out.length+1}.${lossless ? 'png' : 'jpg'}` : '';
    if (file) await fs.writeFile(path.join(outDir,file),frame.buf);
    // Khi đã lưu bản PNG trên đĩa, nhả vùng nhớ ảnh trước khi dựng khung sau.
    out.push(file && lossless ? {file,cells:frame.cells} : {file,...frame});
  }
  return out;
}

module.exports = {makeCollage, smallestShown, splitEven, layout, WIDTH, HEIGHT, GAP, REVISION, JPEG};
