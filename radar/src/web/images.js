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
// seen nhớ cỡ và giờ sửa của ảnh đã đọc, để lần tự đăng sau khỏi tải lại cả kho ảnh từ Drive.
async function prepareImage(source, cacheDir, driveRoot, seen) {
  let bytes, file, mark;
  try {
    file = await fs.realpath(source);
    if (driveRoot) {
      const relative = path.relative(driveRoot, file);
      if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
    }
    const { size, mtimeMs, ino } = await fs.stat(file);
    mark = [size, mtimeMs, ino].join(':');
    const known = seen?.get(file);
    if (known?.mark === mark && await cached(path.join(cacheDir, known.names.thumb)) && await cached(path.join(cacheDir, known.names.src))) return known.names;
    bytes = await fs.readFile(file);
  } catch { return null; }

  const hash = createHash('sha256').update(bytes).digest('hex');
  let long;
  try {
    const { width, height } = await sharp(bytes, { limitInputPixels: 100000000 }).metadata();
    long = Math.max(width, height);
  } catch { return null; }
  // Ảnh gốc nhỏ thì giữ cỡ gốc, phóng to chỉ làm mờ. Cỡ nằm trong tên tệp.
  const [thumb, src] = [600, 1600].map(size => Math.min(size, long));
  const names = { thumb: hash + '-' + thumb + '.webp', src: hash + '-' + src + '.webp' };
  await fs.mkdir(cacheDir, { recursive: true });
  for (const [size, name] of [[thumb, names.thumb], [src, names.src]]) {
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
  seen?.set(file, { mark, names });
  return names;
}

module.exports = { prepareImage };
