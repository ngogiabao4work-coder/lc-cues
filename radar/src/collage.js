'use strict';
// Tạo khung 4:5 từ ảnh gốc. Bản lưu để đóng dấu là PNG, chỉ nén JPEG khi xuất.
const fs = require('node:fs/promises'), path = require('node:path');
const sharp = require('sharp');
const {dimensions,geometry,stamp,splitEven,layout,WIDTH,HEIGHT,GAP} = require('../public/collage-layout');
const REVISION = 3;
const MAX_PHOTOS = 24 * 4;
const JPEG = Object.freeze({quality: 92, chromaSubsampling: '4:4:4'});
const bad = message => Object.assign(new Error(message), {http:400});

function badge(n, size) {
  const font = Math.round(size * (n > 9 ? .46 : .56));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <circle cx="50%" cy="50%" r="48%" fill="#191d1c" fill-opacity=".90" stroke="#f0dfbb" stroke-width="${size * .028}"/>
    <text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${font}" fill="#fffaf0">${Number(n)}</text>
  </svg>`);
}

const inputOptions = {limitInputPixels:64000000};
async function inspect(file) {
  const {width,height,orientation} = await sharp(file,inputOptions).metadata();
  if (!width || !height) throw bad('Ảnh không đọc được: ' + path.basename(file));
  return orientation >= 5 ? {w:height,h:width} : {w:width,h:height};
}

function resized(src,meta,w,h,bg) {
  const image = sharp(src,inputOptions).rotate()
    .resize(w,h,{fit:'contain',background:bg,kernel:'lanczos3',fastShrinkOnLoad:false})
    .flatten({background:bg}).toColourspace('srgb');
  if (Math.max(meta.w/w,meta.h/h)>1.3) image.sharpen({sigma:.6});
  return image;
}

async function detail(src,n) {
  const meta = await inspect(src);
  const scale = HEIGHT/Math.max(meta.w,meta.h);
  const width = Math.max(1,Math.round(meta.w*scale)), height = Math.max(1,Math.round(meta.h*scale));
  const {size,offset} = stamp(HEIGHT,width,height);
  const image = resized(src,meta,width,height,'#fff');
  if (size>=8) image.composite([{input:badge(n,size),left:offset,top:offset}]);
  return {buf:await image.png({compressionLevel:2}).toBuffer(),cells:[{src,n,x:0,y:0,w:width,h:height}]};
}

async function renderFrame(files, order, start, {width, height, gap, bg, numbers, quality, lossless, scale, seed}) {
  const meta = [];
  for (const file of files) meta.push(await inspect(file));
  const plan = geometry(meta.map(m=>m.w/m.h),{width,height,gap});
  const cells = plan.cells;
  const px = length => Math.max(1, Math.round(length * scale));
  width=px(width);
  height=px(height);
  const layers = [], record = [];
  // Lớp viền mảnh màu champagne trên nền than, chừa lề đều cả bốn cạnh.
  const inset = px(plan.inset), line = px(plan.line);
  const border = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" fill="none" stroke="#cbb58a" stroke-width="${line}"/>
  </svg>`);
  layers.push({input:border, left:0, top:0});
  for (const cell of cells) {
    const i = cell.i, w = px(cell.w), h = px(cell.h);
    const x = px(cell.x), y = px(cell.y);
    const src = files[i], n = order?.[start + i] ?? start + i + 1;
    // Không chuyển ảnh con thành JPEG trước khi ghép. Chỉ giữ các ô đã thu nhỏ.
    const sourceStat = seed && await fs.stat(src);
    const {data,info} = await resized(src,meta[i],w,h,bg).raw().toBuffer({resolveWithObject:true});
    if (seed && Math.max(meta[i].w,meta[i].h)>=160)
      await seed(src,sourceStat,data,info).catch(()=>{});
    layers.push({input:data, raw:info, left:x, top:y});
    if (numbers) {
      const {size,offset} = stamp(width,w,h);
      if (size >= 8) layers.push({input:badge(n,size), left:x + offset, top:y + offset});
    }
    record.push({src,n,x,y,w,h});
  }
  const image = sharp({create:{width,height,channels:3,background:bg}}).composite(layers);
  const buf = lossless ? await image.png({compressionLevel:2}).toBuffer() :
    await image.jpeg({...JPEG,quality}).toBuffer();
  return {buf,cells:record};
}

// Một lượt ghép tại một thời điểm cho lưu, nâng cấp và xem ảnh thật.
// Hàng đợi tiếp tục chạy sau cả lỗi đọc Drive lẫn lỗi xuất ảnh.
let tail = Promise.resolve();
function makeCollage(files,opts={}) {
  const job = tail.then(()=>build(files,opts));
  tail = job.catch(()=>{});
  return job;
}

async function build(files, {frames=1,size='4x5',mode='khung',width=dimensions(size).width,height=HEIGHT,gap=GAP,
  bg='#202321',numbers=true,order=null,quality=JPEG.quality,outDir='',prefix='tong',
  scale=1,lossless=false,only=null,onProgress,seed}={}) {
  if (!Array.isArray(files) || !files.length) throw bad('Chưa chọn ảnh để ghép');
  if (files.length > MAX_PHOTOS) throw bad('Bài tổng tối đa 24 món, mỗi món 4 ảnh.');
  frames = Math.max(1, Math.min(4, Math.round(Number(frames)) || 1));
  const options = {width,height,gap,numbers,bg,quality,lossless,scale,seed};
  const parts = splitEven(files.length,mode==='muc-luc'?1:frames);
  if (mode==='muc-luc') {
    if (!lossless || order?.length!==files.length) throw bad('Cần số món để đóng số ảnh chi tiết.');
    for (let i=0;i<order.length;i++) {
      if (order[i]!==order[i-1]) parts.push([i,i+1]);
    }
    if (parts.length>30) throw bad('Mỗi bài tối đa 30 ảnh.');
  }
  if (only!=null && (!Number.isInteger(only) || !parts[only])) throw bad('Chọn khung cần xem.');
  const out = [];
  if (outDir) await fs.mkdir(outDir,{recursive:true});
  for (const [index,[start,end]] of parts.entries()) {
    if (only!=null && index!==only) continue;
    const frame = mode==='muc-luc' && index>0
      ? await detail(files[start],order[start])
      : await renderFrame(files.slice(start,end),order,start,options);
    const file = outDir ? prefix+'-'+(index+1)+(lossless?'.png':'.jpg') : '';
    if (file) await fs.writeFile(path.join(outDir,file),frame.buf);
    out.push(file && lossless ? {file,cells:frame.cells} : {file,...frame});
    onProgress?.(index+1,parts.length);
  }
  return out;
}

module.exports = {makeCollage, splitEven, layout, WIDTH, HEIGHT, GAP, REVISION, JPEG};
