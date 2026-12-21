'use strict';

const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');

// Chỉ giữ một ảnh đã cắt trong bộ nhớ. Không ghi nội dung QR ra đĩa hay nhật ký.
let cached;
function invoiceQr(source) {
  if (!source) return Promise.resolve('');
  if (typeof source !== 'string' || source.length > 4e6 ||
      !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(source)) return Promise.resolve('');
  if (cached?.source === source) return cached.result;
  const result = new Promise(resolve => {
    const worker = new Worker(__filename, {workerData:{invoiceQr:source}});
    const timer = setTimeout(() => worker.terminate(), 10000);
    worker.once('message', resolve);
    worker.once('error', () => resolve(''));
    worker.once('exit', () => {
      clearTimeout(timer);
      resolve('');
    });
  });
  cached = {source, result};
  return result;
}

// Chiếu ngược từng điểm ảnh vuông (u,v) vào đúng tứ giác jsQR tìm thấy.
// Lấy màu gốc để giữ cả logo, không lấy bốn góc thừa của khung chữ nhật.
function rectify({data,info}, [tl,tr,br,bl], side) {
  const right = {x:tr.x-br.x, y:tr.y-br.y};
  const bottom = {x:bl.x-br.x, y:bl.y-br.y};
  const skew = {x:tl.x-tr.x+br.x-bl.x, y:tl.y-tr.y+br.y-bl.y};
  const cross = (a,b) => a.x*b.y - a.y*b.x;
  const det = cross(right,bottom);
  const g = cross(skew,bottom)/det;
  const h = cross(right,skew)/det;
  if (!Number.isFinite(g+h) || Math.min(1+g,1+h,1+g+h) <= 0) return null;

  const source = new Uint32Array(data.buffer,data.byteOffset,info.width*info.height);
  const square = new Uint32Array(side*side).fill(0xffffffff);
  for (let y=0; y<side; y++) {
    const v = (y+0.5)/side;
    for (let x=0; x<side; x++) {
      const u = (x+0.5)/side;
      const scale = 1 + g*u + h*v;
      const a = u*(1+g)/scale;
      const b = v*(1+h)/scale;
      const sx = Math.floor(tl.x + a*(tr.x-tl.x) + b*(bl.x-tl.x));
      const sy = Math.floor(tl.y + a*(tr.y-tl.y) + b*(bl.y-tl.y));
      if (sx >= 0 && sx < info.width && sy >= 0 && sy < info.height) {
        square[y*side+x] = source[sy*info.width+sx];
      }
    }
  }
  return Buffer.from(square.buffer);
}

// Xóa riêng tứ giác vừa đọc để lần quét sau vẫn thấy mã khác ở gần.
function eraseQr({data,info}, corners) {
  for (let y=0; y<info.height; y++) {
    let left = info.width, right = 0;
    for (let i=0; i<4; i++) {
      const a = corners[i], b = corners[(i+1)%4];
      if ((a.y > y+0.5) === (b.y > y+0.5)) continue;
      const x = a.x + (y+0.5-a.y)*(b.x-a.x)/(b.y-a.y);
      left = Math.min(left,Math.floor(x));
      right = Math.max(right,Math.ceil(x));
    }
    if (left < right) {
      const row = y*info.width;
      data.fill(255,4*(row+Math.max(0,left)),4*(row+Math.min(info.width,right)));
    }
  }
}

async function crop(source) {
  const sharp = require('sharp');
  const jsQR = require('jsqr');
  const pixels = image => image.ensureAlpha().raw().toBuffer({resolveWithObject:true});
  function read({data,info}) {
    return jsQR(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length), info.width, info.height);
  }
  const image = sharp(Buffer.from(source.split(',')[1],'base64'), {limitInputPixels:16000000});
  if (!['png','webp','jpeg'].includes((await image.metadata()).format)) return '';
  const raw = await pixels(image.rotate().flatten({background:'white'}).toColourspace('srgb')
    .resize(1500,1500,{fit:'inside',withoutEnlargement:true}));
  const code = read(raw);
  if (!code?.binaryData.length) return '';
  const {topLeftCorner,topRightCorner,bottomLeftCorner,bottomRightCorner} = code.location;
  const corners = [topLeftCorner,topRightCorner,bottomRightCorner,bottomLeftCorner];
  const modules = 17 + 4*code.version;
  // Mỗi ô chiếm trọn số pixel ở cỡ in, mỗi bên có ít nhất bốn ô trắng.
  const printSize = 270;
  const moduleSize = Math.floor(printSize/(modules+8));
  const side = 2*modules*moduleSize;
  const pad = printSize - side/2;
  const square = rectify(raw,corners,side);
  if (!square) return '';
  eraseQr(raw,corners);
  if (read(raw)) return '';
  const cropped = await sharp(square,{raw:{width:side,height:side,channels:4}})
    .extend({left:pad,top:pad,right:pad,bottom:pad,background:'white'}).png().toBuffer();
  // Bản đã lưu sẽ được đọc lại khi lập hóa đơn.
  for (const size of [2*printSize,printSize]) {
    const check = read(await pixels(sharp(cropped).resize(size)));
    if (!check || !Buffer.from(code.binaryData).equals(Buffer.from(check.binaryData))) return '';
  }
  return 'data:image/png;base64,' + cropped.toString('base64');
}

if (!isMainThread && workerData?.invoiceQr) {
  crop(workerData.invoiceQr).then(value=>parentPort.postMessage(value),()=>parentPort.postMessage(''));
}

module.exports = {invoiceQr};
