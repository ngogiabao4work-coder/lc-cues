'use strict';
/* Bật bài mà chưa có ảnh: chép ảnh trong thư mục đã nối của món vào bài.
   Chép nguyên tệp, lúc gửi mới thu về 2048 px và đóng logo như ảnh em tự chọn. */
const fs = require('node:fs');
const { postFolderPhotos, drivePhotoFile } = require('./drive');
const filling = new Map();

async function copy(store, root, dir, id) {
  const job = store.job(id);
  if (!job || job.kind === 'tong' || job.images.length) return 0;
  let added = 0;
  for (const name of (await postFolderPhotos(root, dir)).photos) {
    const src = await drivePhotoFile(root, dir, name);
    const data = src && await fs.promises.readFile(src).catch(() => null);   // một ảnh đọc lỗi thì chỉ bỏ ảnh đó
    if (!data) continue;
    if (store.addImages(id, [{ name, data }]).length === added) break;       // đã đủ mức ảnh một bài
    added++;
  }
  return added;
}
/* Số ảnh vừa gắn. Bấm hai lần liền vẫn chỉ chép một lần. */
function fill(store, root, dir, id) {
  if (!filling.has(id)) filling.set(id, copy(store, root, dir, id).finally(() => filling.delete(id)));
  return filling.get(id);
}
module.exports = { fill };
