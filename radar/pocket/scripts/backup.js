import {directory} from './data.js';
import {copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import * as sqlite from 'node:sqlite';
import {fileURLToPath} from 'node:url';

async function snapshot(source, target) {
  const live = new sqlite.DatabaseSync(source, {readOnly: true});
  try {
    live.exec('PRAGMA busy_timeout=3000');
    if (sqlite.backup) await sqlite.backup(live, target);
    // Older supported Node releases expose DatabaseSync before the backup API.
    else live.prepare('VACUUM INTO ?').run(target);
  } finally {
    live.close();
  }

  // Inspect the frozen copy, so sales made during image copying never change the set.
  const copy = new sqlite.DatabaseSync(target);
  try {
    copy.exec('PRAGMA journal_mode=DELETE');
    if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
        copy.prepare('PRAGMA foreign_key_check').get()) {
      throw Error('Bản sao chưa vượt qua kiểm tra SQLite.');
    }
    const images = new Set();
    const receipts = copy.prepare('SELECT payload FROM records WHERE voided=0');
    for (const row of receipts.iterate()) images.add(JSON.parse(row.payload).product.photo);
    if (copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='pocket_units'").get()) {
      for (const row of copy.prepare('SELECT product FROM pocket_units').iterate()) {
        images.add(JSON.parse(row.product).photo);
      }
    }
    return images;
  } finally {
    copy.close();
  }
}

export async function backupPocket(root) {
  const source = path.join(root, 'private', 'pocket.sqlite');
  const stat = await lstat(source).catch(error => {
    if (error.code === 'ENOENT') throw Error('Chưa có sổ trên máy. Mở Luu-tren-may.cmd để tạo sổ.');
    throw error;
  });
  if (!stat.isFile() || !stat.size) throw Error('Không đọc được sổ Pocket.');

  const backups = path.join(root, 'private', 'backups');
  await mkdir(backups, {recursive: true});
  const stage = await mkdtemp(path.join(backups, '.pending-'));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const folder = path.join(backups, 'LC-Pocket-' + stamp + '-' + stage.slice(-6));
  try {
    await mkdir(path.join(stage, 'private'));
    const images = await snapshot(source, path.join(stage, 'private', 'pocket.sqlite'));
    const catalog = await readFile(path.join(root, 'catalog.json'));
    for (const product of JSON.parse(catalog).products) {
      images.add(product.photo);
      for (const photo of product.photos ?? []) images.add(photo);
    }
    await writeFile(path.join(stage, 'catalog.json'), catalog);
    const out = path.join(stage, 'public', 'images');
    await mkdir(out, {recursive: true});
    for (const photo of images) {
      if (typeof photo !== 'string' || !/^\/images\/[A-Za-z0-9_-]+\.webp$/.test(photo)) {
        throw Error('Đường dẫn ảnh trong kho hoặc phiếu bán hàng không hợp lệ.');
      }
      const name = path.basename(photo);
      const input = path.join(root, 'public', 'images', name);
      const file = await lstat(input);
      if (!file.isFile() || !file.size) throw Error('Ảnh thiếu hoặc không đọc được. ' + name);
      await copyFile(input, path.join(out, name));
    }
    await rename(stage, folder);
    return {folder, images: images.size};
  } catch (error) {
    // Only remove the temporary directory created by this invocation.
    if (path.dirname(stage) === backups && /^\.pending-[a-zA-Z0-9]{6}$/.test(path.basename(stage))) {
      await rm(stage, {recursive: true, force: true, maxRetries: 3});
    }
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await backupPocket(directory);
    console.log('Đã sao lưu sổ, danh mục và', result.images, 'ảnh sản phẩm.');
    console.log(result.folder);
    console.log('Bản sao chứa thông tin khách hàng. Giữ riêng thư mục này.');
  } catch (error) {
    console.error('Sao lưu thất bại.', error instanceof SyntaxError ? 'Kiểm tra dữ liệu kho và phiếu.' : error.message);
    process.exitCode = 1;
  }
}
