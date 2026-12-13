'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');

async function cached(file) {
  try { return (await fs.stat(file)).size > 0; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

// Đọc một lần để mã băm luôn khớp với chính ảnh đem nén, kể cả khi Drive đang đồng bộ.
async function prepareImage(source, cacheDir, driveRoot) {
  let bytes;
  try {
    const file = await fs.realpath(source);
    if (driveRoot) {
      const relative = path.relative(driveRoot, file);
      if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
    }
    bytes = await fs.readFile(file);
  } catch { return null; }

  const hash = createHash('sha256').update(bytes).digest('hex');
  const names = { thumb: hash + '-600.webp', src: hash + '-1600.webp' };
  await fs.mkdir(cacheDir, { recursive: true });
  for (const [size, name] of [[600, names.thumb], [1600, names.src]]) {
    const target = path.join(cacheDir, name);
    if (await cached(target)) continue;
    let output;
    try {
      // Xoay theo EXIF trước khi bỏ metadata và giới hạn cạnh dài, kể cả ảnh dọc.
      output = await sharp(bytes, { limitInputPixels: 100000000 }).rotate()
        .resize(size, size, { fit: 'inside' }).webp({ quality: 82 }).toBuffer();
    } catch { return null; }
    // Hỏng ảnh chỉ bỏ một ảnh. Lỗi ghi đĩa phải dừng build, tránh thay bằng web thiếu ảnh.
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, output);
      await fs.rename(temp, target);
    } finally { await fs.rm(temp, { force: true }); }
  }
  return names;
}

module.exports = { prepareImage };
