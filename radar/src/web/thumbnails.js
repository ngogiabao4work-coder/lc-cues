'use strict';
const fs = require('node:fs/promises');
const sharp = require('sharp');

// Ảnh chỉ sống trong tiến trình Radar. Kiểm tra lại đường dẫn và thời gian tệp mỗi lần.
function thumbnails() {
  const cache = new Map(), pending = new Map(), queue = [];
  let active = 0;
  async function resize(file) {
    if (active >= 2) await new Promise(resolve => queue.push(resolve));
    else active++;
    try {
      return await sharp(file,{limitInputPixels:100000000}).rotate()
        .resize(224,224,{fit:'inside',withoutEnlargement:true}).webp({quality:76}).toBuffer();
    } finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  }
  return async file => {
    const s = await fs.stat(file,{bigint:true});
    const key = [file,s.size,s.mtimeNs,s.ctimeNs,s.ino].join('|');
    if (cache.has(key)) return cache.get(key);
    if (!pending.has(key)) {
      pending.set(key,resize(file).then(image => {
        cache.set(key,image);
        if (cache.size > 64) cache.delete(cache.keys().next().value);
        return image;
      }).finally(() => pending.delete(key)));
    }
    return pending.get(key);
  };
}
module.exports = { thumbnails };
