'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');

function imagePath(dataDir, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw Error('Mã ảnh nền không hợp lệ');
  return path.join(dataDir,'web-backgrounds',id+'.webp');
}

function number(value, min, max, fallback) {
  if (value == null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw Error('Thông số ảnh nền cần từ '+min+' đến '+max);
  return value;
}

function normalize({seconds, slides = [], useSlides} = {}) {
  if (!Array.isArray(slides) || slides.length > 12) throw Error('Chọn tối đa 12 ảnh nền');
  return {useSlides:useSlides === true && slides.length > 0, seconds:number(seconds,3,120,8), slides:slides.map(s => {
    imagePath('',s?.id);
    const slide = {
      id:s.id, title:typeof s.title === 'string' ? s.title.trim().slice(0,80) : '',
      x:number(s.x,0,100,50), y:number(s.y,0,100,50),
      zoom:number(s.zoom,100,200,100), light:number(s.light,30,150,100)
    };
    if (s.sold === true) slide.sold = true;
    else if (typeof s.unitKey === 'string' && /^[a-f0-9]{32}$/.test(s.unitKey)) slide.unitKey = s.unitKey;
    return slide;
  })};
}

async function upload(dataDir, data) {
  const header = typeof data === 'string' && /^data:image\/(png|jpeg|webp);base64,/.exec(data);
  if (!header || data.length > 28e6) throw Error('Chọn ảnh JPG, PNG hoặc WebP tối đa 20 MB');
  let bytes;
  try {
    const image = sharp(Buffer.from(data.slice(header[0].length),'base64'), {limitInputPixels:60000000});
    if ((await image.metadata()).format !== header[1]) throw Error();
    bytes = await image.rotate().resize(2560,2560,{fit:'inside',withoutEnlargement:true}).webp({quality:92}).toBuffer();
  } catch { throw Error('Ảnh lỗi hoặc quá lớn. Chọn ảnh JPG, PNG hoặc WebP dưới 60 megapixel.'); }
  const id = createHash('sha256').update(bytes).digest('hex');
  const file = imagePath(dataDir,id), tmp = file+'.'+randomUUID();
  await fs.mkdir(path.dirname(file),{recursive:true});
  try {
    await fs.writeFile(tmp,bytes);
    await fs.rename(tmp,file);
  } finally { await fs.rm(tmp,{force:true}); }
  return {id};
}

module.exports = {imagePath,normalize,upload};
