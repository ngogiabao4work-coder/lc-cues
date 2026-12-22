'use strict';
// Ghép khung và đánh số ảnh riêng từ ảnh gốc. Bản lưu để đóng dấu là PNG, chỉ nén JPEG khi xuất.
// style 'luoi' (Lưới kín) và 'chuluc' (Cây chủ lực) là hai kiểu Long chọn. Không có style: khung viền
// của bài lưu trước đó, giữ nguyên dáng cho tới khi Long sửa bài.
const fs = require('node:fs/promises'), path = require('node:path');
const sharp = require('sharp');
const {bad, splitEven, layout, coverFrames, SIDE, STYLES} = require('./collage-layout');
const digits = require('./collage-digits');
const WIDTH = 2048, HEIGHT = 2560, GAP = 12, REVISION = 2;
const MAX_PHOTOS = 24 * 4;
const JPEG = Object.freeze({quality: 95, chromaSubsampling: '4:4:4'});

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

/* Ảnh nhỏ nhất trong khung còn bao nhiêu px khi lên Facebook, lần lượt cho 1, 2, 3, 4 khung.
   Dùng đúng cách xếp của bản đăng, chỉ đọc kích thước nên rất nhanh. */
async function smallestShown(files, {order = null, style, hero = 1}) {
  if (!files.length || files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  const ratios = await Promise.all(files.map(ratioOf));
  return [1,2,3,4].map(frames => {
    const cells = coverFrames(ratios, {style, frames, first:firstOf(order, hero)}).flatMap(frame => frame.cells);
    const {w, h} = cells.reduce((min, cell) => cell.w * cell.h < min.w * min.h ? cell : min);
    return {w, h};
  });
}

/* ---------- kiểu Lưới kín và Cây chủ lực ---------- */
const LOOK = {luoi:{bg:'#141414', mark:'#f0b400', ink:'#141414', radius:10}, chuluc:{bg:'#0f0f0f', mark:'#0f0f0f', ink:'#fff', radius:0}};
const LOGO = path.join(__dirname, 'web/template/assets/img/mark-51-dark.webp');
const svg = (width, height, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);

/* Số của món trên ô ảnh (x, y, w, h). `cap` = cỡ chữ. Lưới kín: huy hiệu tròn góc trên trái. Chủ lực: ô vuông góc dưới trái. */
function tag(style, n, {x, y, w, h}, cap) {
  const {mark, ink} = LOOK[style], wide = digits.width(n, cap);
  if (style === 'luoi') {
    const r = cap * .86, off = cap * .27 + r;
    return `<circle cx="${x + off}" cy="${y + off}" r="${r}" fill="${mark}"/>` + digits.number(n, n > 9 ? cap * .86 : cap, x + off, y + off, ink);
  }
  const bh = cap * 1.36, bw = Math.max(bh, wide + cap * .8);
  return `<rect x="${x}" y="${y + h - bh}" width="${bw}" height="${bh}" fill="${mark}"/>` + digits.number(n, cap, x + bw / 2, y + h - bh / 2, ink);
}
/* Thu một lần từ ảnh gốc, làm nét nhẹ như ảnh bài lẻ. */
async function shrink(file, width, height, inside) {
  const image = sharp(file, inputOptions).rotate();
  const meta = await image.metadata(), long = Math.max(meta.width, meta.height);
  image.resize(width, height, {fit:inside ? 'inside' : 'fill', withoutEnlargement:!!inside, kernel:'lanczos3', fastShrinkOnLoad:false});
  if (long > Math.max(width, height) * 1.3) image.sharpen({sigma:.6});
  return image.flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
}
async function renderCover(files, order, frame, {style, lossless, quality, scale}) {
  const {bg, radius} = LOOK[style], px = v => Math.max(1, Math.round(v * scale));
  const width = px(frame.width), height = px(frame.height), layers = [];
  const cells = frame.cells.map(c => {
    const x = Math.round(c.x * scale), y = Math.round(c.y * scale);
    return {src:files[c.i], n:order?.[c.i] ?? c.i + 1, hero:!!c.hero, x, y, w:Math.round((c.x + c.w) * scale) - x, h:Math.round((c.y + c.h) * scale) - y};
  });
  for (const c of cells) {
    const {data, info} = await shrink(c.src, c.w, c.h);
    layers.push({input:data, raw:info, left:c.x, top:c.y});
  }
  const k = scale * frame.scale, r = radius * k;
  // Tô nền ngoài các ô bo góc trong một lớp, rồi đặt số lên trên.
  let over = r ? `<path fill="${bg}" fill-rule="evenodd" d="M0 0H${width}V${height}H0Z${cells.map(({x, y, w, h}) =>
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`).join('')}"/>` : '';
  const least = Math.min(...cells.map(c => Math.min(c.w, c.h))), clamp = (v, lo, hi) => Math.min(hi * k, Math.max(lo * k, v));
  const cap = clamp(least * .13, style === 'luoi' ? 34 : 44, 54);
  for (const c of cells) over += tag(style, c.n, c, c.hero ? clamp(Math.min(c.w, c.h) * .11, 54, 110) : cap);
  layers.push({input:svg(width, height, over), left:0, top:0});
  if (frame.strip) {
    const h = px(frame.strip * .66), logo = await sharp(LOGO).resize({height:h, kernel:'lanczos3'}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    for (let i = 0; i < logo.data.length; i += 4) logo.data.set([250, 245, 231], i);
    layers.push({input:logo.data, raw:logo.info, left:Math.round((width - logo.info.width) / 2), top:height - Math.round((frame.strip * scale + h) / 2)});
  }
  return {buf:await encode(sharp({create:{width, height, channels:3, background:bg}}).composite(layers), lossless, quality), cells};
}
const encode = (image, lossless, quality) => (lossless ? image.png({compressionLevel:2}) : image.jpeg({...JPEG, quality})).toBuffer();

/* Ảnh riêng từng món: trọn ảnh gốc, cạnh dài tối đa 2048 px, không phóng to, cùng kiểu số với khung. */
async function makeDetail(file, n, {style, outFile = '', lossless = true, quality = JPEG.quality}) {
  const {data, info} = await shrink(file, SIDE, SIDE, true), {width, height} = info;
  const mark = svg(width, height, tag(style, n, {x:0, y:0, w:width, h:height}, Math.min(width, height) * (style === 'luoi' ? .058 : .085)));
  const buf = await encode(sharp(data, {raw:info}).composite([{input:mark}]), lossless, quality);
  if (!outFile) return buf;
  await fs.writeFile(outFile, buf);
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

/* Kiểu khung và số của cây chính, từ dáng ảnh đã lưu của bài. Cây chính không còn trong bài thì lấy món đầu. */
const coverOf = (look, members) => look && {style:look.style, hero:members.find(m => m.itemId === look.hero)?.n || members[0]?.n};
const firstOf = (order, hero) => Math.max(0, order ? order.indexOf(hero) : hero - 1);
async function makeCollage(files, {frames = 1, width = WIDTH, height = HEIGHT, gap = GAP,
  bg = '#202321', numbers = true, order = null, quality = JPEG.quality, outDir = '', prefix = 'tong',
  scale = 1, lossless = false, style = '', hero = 0} = {}) {
  if (!Array.isArray(files) || !files.length) throw bad('Chưa chọn ảnh để ghép');
  if (files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  frames = Math.max(1, Math.min(4, Math.round(Number(frames)) || 1));
  const options = {width,height,gap,numbers,bg,quality,lossless,scale};
  const out = [];
  if (outDir) await fs.mkdir(outDir,{recursive:true});
  // hero = số của cây chính, lấy ảnh đầu của cây đó.
  const covers = style && coverFrames(await Promise.all(files.map(ratioOf)), {style, frames, first:firstOf(order, hero)});
  for (const [f, [start,end]] of splitEven(files.length, frames).entries()) {
    const frame = covers ? await renderCover(files, order, covers[f], {style, lossless, quality, scale})
      : await renderFrame(files.slice(start,end), order, start, options);
    const file = outDir ? `${prefix}-${out.length+1}.${lossless ? 'png' : 'jpg'}` : '';
    if (file) await fs.writeFile(path.join(outDir,file),frame.buf);
    // Khi đã lưu bản PNG trên đĩa, nhả vùng nhớ ảnh trước khi dựng khung sau.
    out.push(file && lossless ? {file,cells:frame.cells} : {file,...frame});
  }
  return out;
}

module.exports = {makeCollage, makeDetail, smallestShown, coverOf, isStyle:style => Object.hasOwn(STYLES, style), splitEven, layout, WIDTH, HEIGHT, GAP, REVISION, JPEG};
