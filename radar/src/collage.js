'use strict';
// Ghép khung và đánh số ảnh riêng từ ảnh gốc. Bản lưu để đóng dấu là PNG, chỉ nén JPEG khi xuất.
// style 'luoi' (Lưới kín) và 'chuluc' (Cây chủ lực) là hai kiểu Long chọn. Không có style: khung viền
// của bài lưu trước đó, giữ nguyên dáng cho tới khi Long sửa bài.
const fs = require('node:fs/promises'), path = require('node:path');
const sharp = require('sharp');
const {bad, splitEven, layout, coverFrames, SIDE, STYLES} = require('./collage-layout');
const digits = require('./collage-digits');
const photoLook = require('./photo-look'), photoTone = require('./photo-tone');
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

/* Ô nhỏ nhất trong khung khi lên Facebook, lần lượt cho 1, 2, 3, 4 khung. */
function smallestShown(files, {order = null, style, hero = 1, edge}) {
  if (!files.length || files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  return [1,2,3,4].map(frames => {
    const cells = coverFrames(files.length, {style, frames, edge, first:firstOf(order, hero)}).flatMap(frame => frame.cells);
    const {w, h} = cells.reduce((min, cell) => cell.w * cell.h < min.w * min.h ? cell : min);
    return {w, h};
  });
}

/* Chỗ của từng ảnh trên mỗi khung, tính theo phần của bề rộng và chiều cao, để bấm được vào ô trong bản xem trước. */
const coverMap = (order, {style, hero, frames, edge}) => coverFrames(order.length, {style, frames, edge, first:firstOf(order, hero)})
  .map(f => f.cells.map(c => ({i:c.i, x:c.x / f.width, y:c.y / f.height, w:c.w / f.width, h:c.h / f.height})));

/* ---------- kiểu Lưới kín và Cây chủ lực: viền be, nền than, dải logo dưới cùng ---------- */
const EDGE = '#faf5e7', DARK = '#171a19', TINTS = {trang:'#ffffff'};   // lưới be trùng màu logo, hoặc trắng
const LOGO = path.join(__dirname, 'web/template/assets/img/mark-51-dark.webp');
const svg = (width, height, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`);

/* Số của món: vòng tròn nhỏ ở góc dưới phải. Cây nghiêng từ dưới trái lên trên phải nên góc này trống (cây nghiêng ngược lại thì số sang trái),
   và Facebook cắt ảnh bìa thành ô vuông cũng không mất số. (x, y) là tâm. */
const tag = (n, x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${DARK}" fill-opacity=".82" stroke="${EDGE}" stroke-opacity=".6" stroke-width="${r * .05}"/>`
  + digits.number(n, r * (n > 9 ? .95 : 1.1), x, y, EDGE);

/* Ảnh riêng: trọn ảnh, thu một lần từ ảnh gốc, làm nét nhẹ như ảnh bài lẻ. */
async function shrink(file) {
  const image = sharp(file, inputOptions).rotate(), meta = await image.metadata();
  image.resize(SIDE, SIDE, {fit:'inside', withoutEnlargement:true, kernel:'lanczos3', fastShrinkOnLoad:false});
  if (Math.max(meta.width, meta.height) > SIDE * 1.3) image.sharpen({sigma:.6});
  return image.flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
}
/* look[i] = số đo của ảnh i và mức sáng `lift`. Không có lift thì giữ nguyên sáng. */
async function renderCover(files, order, look, frame, {lossless, quality, scale, numbers, tint, floors}) {
  const px = v => Math.max(1, Math.round(v * scale)), width = px(frame.width), height = px(frame.height), layers = [];
  const cells = frame.cells.map(c => {
    const x = Math.round(c.x * scale), y = Math.round(c.y * scale);
    return {i:c.i, hero:c.hero, src:files[c.i], n:order?.[c.i] ?? c.i + 1, x, y, w:Math.round((c.x + c.w) * scale) - x, h:Math.round((c.y + c.h) * scale) - y};
  });
  const least = Math.min(...cells.map(c => Math.min(c.w, c.h))), r = Math.min(44 * scale, Math.max(30 * scale, least * .07));
  const safe = (frame.height + frame.width) / 2 * scale;   // Facebook cắt giữa khung thành ô vuông, dưới mức này là khuất
  let over = '';
  for (const c of cells) {
    const {data, info} = await photoLook.tile(c.src, c.w, c.h, look[c.i]);
    if (floors[c.i]) photoTone.settle(data, floors[c.i]);
    if (look[c.i].lift) photoLook.grade(data, look[c.i].lift);
    layers.push({input:data, raw:info, left:c.x, top:c.y});
    if (numbers) over += tag(c.n, look[c.i].flip ? c.x + r * 1.55 : c.x + c.w - r * 1.55, Math.min(c.y + c.h - r * 1.55, safe - r * 1.3), r);
  }
  const strip = px(frame.strip), h = px(100);
  layers.push({input:svg(width, height, `<rect y="${height - strip}" width="${width}" height="${strip}" fill="${DARK}"/>` + over), left:0, top:0});
  const logo = await sharp(LOGO).resize({height:h, kernel:'lanczos3'}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  for (let i = 0; i < logo.data.length; i += 4) logo.data.set([250, 245, 231], i);
  layers.push({input:logo.data, raw:logo.info, left:Math.round((width - logo.info.width) / 2), top:height - Math.round((strip + h) / 2)});
  return {buf:await encode(sharp({create:{width, height, channels:3, background:TINTS[tint] || EDGE}}).composite(layers), lossless, quality), cells};
}
const encode = (image, lossless, quality) => (lossless ? image.png({compressionLevel:2}) : image.jpeg({...JPEG, quality})).toBuffer();

/* Ảnh riêng từng món: trọn ảnh gốc, cạnh dài tối đa 2048 px, không phóng to, không cân sáng. Số nằm trong phần giữa mà Facebook
   luôn chừa lại: hàng ba ảnh bị cắt còn dọc 2:3, ảnh ngang bị cắt còn vuông. */
async function makeDetail(file, n, {outFile = '', lossless = true, quality = JPEG.quality} = {}) {
  const {data, info} = await shrink(file), {width, height} = info, w = Math.min(width, height * .64), h = Math.min(width, height), r = h * .038;
  const mark = n ? [{input:svg(width, height, tag(n, (width + w) / 2 - r * 1.4, (height + h) / 2 - r * 1.55, r))}] : [];   // n = 0: Long tắt đánh số
  const buf = await encode(sharp(data, {raw:info}).composite(mark), lossless, quality);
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
const coverOf = (look, members) => look && {style:look.style, tidy:look.tidy, numbers:look.numbers !== false, edge:look.edge, tint:look.tint, tone:look.tone,
  asShot:members.filter(m => m.keepTone).map(m => m.n), hero:members.find(m => m.itemId === look.hero)?.n || members[0]?.n,
  // Bao đựng giữ nguyên góc chụp.
  still:members.filter(m => photoLook.BAG.test(m.photos?.[0] || '')).map(m => m.n)};
const firstOf = (order, hero) => Math.max(0, order ? order.indexOf(hero) : hero - 1);
async function makeCollage(files, {frames = 1, width = WIDTH, height = HEIGHT, gap = GAP,
  bg = '#202321', numbers = true, order = null, quality = JPEG.quality, outDir = '', prefix = 'tong',
  scale = 1, lossless = false, style = '', hero = 0, tidy = true, still = [], edge, tint = '', tone = false, asShot = []} = {}) {
  if (!Array.isArray(files) || !files.length) throw bad('Chưa chọn ảnh để ghép');
  if (files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  frames = Math.max(1, Math.min(4, Math.round(Number(frames)) || 1));
  const options = {width,height,gap,numbers,bg,quality,lossless,scale};
  const out = [];
  if (outDir) await fs.mkdir(outDir,{recursive:true});
  // hero = số của cây chính, lấy ảnh đầu của cây đó.
  const covers = style && coverFrames(files.length, {style, frames, edge, first:firstOf(order, hero)});
  let look = files.map(() => photoLook.PLAIN);
  // Màu nền từng ảnh, chỉ đo khi Long bật đồng bộ nền. Món chọn giữ màu gốc thì bỏ qua.
  const floors = [];
  if (style && tone) for (const [i, file] of files.entries()) floors.push(asShot.includes(order?.[i] ?? i + 1) ? null : await photoTone.backdrop(file));
  if (style && tidy) {
    const seen = [];
    for (const file of files) seen.push(await photoLook.analyze(file));
    const lift = photoLook.lifts(seen);
    look = seen.map((l, i) => ({...l, ...(still.includes(order?.[i] ?? i + 1) && photoLook.PLAIN), lift:lift[i]}));
  }
  for (const [f, [start,end]] of splitEven(files.length, frames).entries()) {
    const frame = covers ? await renderCover(files, order, look, covers[f], {lossless, quality, scale, numbers, tint, floors})
      : await renderFrame(files.slice(start,end), order, start, options);
    const file = outDir ? `${prefix}-${out.length+1}.${lossless ? 'png' : 'jpg'}` : '';
    if (file) await fs.writeFile(path.join(outDir,file),frame.buf);
    // Khi đã lưu bản PNG trên đĩa, nhả vùng nhớ ảnh trước khi dựng khung sau.
    out.push(file && lossless ? {file,cells:frame.cells} : {file,...frame});
  }
  return out;
}

module.exports = {makeCollage, makeDetail, smallestShown, coverMap, coverOf, isStyle:style => Object.hasOwn(STYLES, style), splitEven, layout, WIDTH, HEIGHT, GAP, REVISION, JPEG};
