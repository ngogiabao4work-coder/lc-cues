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

// Dò bốn góc trên ảnh đã xoay theo EXIF. Chỉ gửi phần mã và lề trắng,
// giữ nguyên cả biểu tượng giữa mã. Quét lại ở cỡ dùng trên hóa đơn.
async function crop(source) {
  const sharp = require('sharp');
  const jsQR = require('jsqr');
  async function read(image) {
    const {data,info} = await image.ensureAlpha().raw().toBuffer({resolveWithObject:true});
    return jsQR(new Uint8ClampedArray(data.buffer,data.byteOffset,data.length), info.width, info.height);
  }
  const image = sharp(Buffer.from(source.split(',')[1],'base64'), {limitInputPixels:16000000});
  if (!['png','webp','jpeg'].includes((await image.metadata()).format)) return '';
  const raw = await image.rotate().flatten({background:'white'}).toColourspace('srgb')
    .resize(1500,1500,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
  const code = await read(sharp(raw));
  if (!code?.binaryData.length) return '';
  const {width,height} = await sharp(raw).metadata();
  const {topLeftCorner,topRightCorner,bottomLeftCorner,bottomRightCorner} = code.location;
  const corners = [topLeftCorner,topRightCorner,bottomLeftCorner,bottomRightCorner];
  const xs = corners.map(point => point.x);
  const ys = corners.map(point => point.y);
  const left = Math.max(0,Math.floor(Math.min(...xs))-1);
  const top = Math.max(0,Math.floor(Math.min(...ys))-1);
  const right = Math.min(width,Math.ceil(Math.max(...xs))+1);
  const bottom = Math.min(height,Math.ceil(Math.max(...ys))+1);
  const square = sharp(raw).extract({left,top,width:right-left,height:bottom-top});
  const modules = 17 + 4*code.version;
  const pad = Math.ceil(540*4/(modules+8));
  const side = 540 - pad*2;
  const cropped = await square.resize(side,side,{fit:'contain',background:'white'})
    .extend({left:pad,top:pad,right:pad,bottom:pad,background:'white'}).png().toBuffer();
  const check = await read(sharp(cropped).resize(270));
  if (!check || !Buffer.from(code.binaryData).equals(Buffer.from(check.binaryData))) return '';
  return 'data:image/png;base64,' + cropped.toString('base64');
}

if (!isMainThread && workerData?.invoiceQr) {
  crop(workerData.invoiceQr).then(value=>parentPort.postMessage(value),()=>parentPort.postMessage(''));
}

module.exports = {invoiceQr};
