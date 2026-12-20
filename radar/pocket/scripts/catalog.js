import {directory} from './data.js';
// Only the public storefront can supply catalog data and thumbnails.
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const origin = 'https://lccues.com';
const imageLimit = 2_500_000;

async function download(url, max) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(origin + url, {
        redirect: 'error', signal: AbortSignal.timeout(16_000), cache: 'no-store'
      });
      if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max) {
        await response.body?.cancel();
        if (response.status >= 500 && attempt < 3) continue;
        throw Error('Không tải được tệp hợp lệ từ LC Cues.');
      }

      // Also limit the decoded size when the server streams or compresses its response.
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > max) throw Error('Tệp từ LC Cues quá lớn.');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, size);
    } catch (error) {
      if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error;
      if (attempt === 3) throw Error('Không kết nối được với LC Cues. Hãy kiểm tra mạng rồi thử lại.');
    }
  }
}

function clean(value) {
  if (value == null) return '';
  if (typeof value !== 'string' && !Number.isFinite(value)) throw Error('Thông số cơ sai định dạng.');
  const text = String(value).trim();
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|<[a-z!/?]/i.test(text)) {
    throw Error('Thông số cơ có ký tự không hợp lệ.');
  }
  return text.slice(0, 100);
}

export function parseCatalog(data) {
  if (!Array.isArray(data?.products)) throw Error('Sai định dạng danh mục.');
  const seen = new Set();
  const products = [];
  const images = new Map();
  for (const item of data.products) {
    if (typeof item?.status !== 'string' || !item.status) throw Error('Thiếu trạng thái sản phẩm.');
    if (item.status !== 'ban') continue;
    const {code, displayPrice} = item;
    if (typeof code !== 'string' || !/^K?\d{1,9}$/.test(code) || seen.has(code)) {
      throw Error('Mã sản phẩm lỗi hoặc trùng nhau.');
    }
    seen.add(code);
    const name = clean(item.name);
    if (!name || (displayPrice != null && (!Number.isSafeInteger(displayPrice) || displayPrice < 0))) {
      throw Error('Kiểm tra lại tên hoặc giá công khai của mã ' + code + '.');
    }
    if (!Array.isArray(item.photos) || !item.photos.length) throw Error('Mã ' + code + ' thiếu ảnh.');
    const photos = [];
    for (const entry of item.photos.slice(0, 3)) {
      const thumb = entry?.thumb;
      if (typeof thumb !== 'string' || !/^\/img\/[a-f0-9]{64}-600\.webp$/.test(thumb)) {
        throw Error('Đường dẫn ảnh mã ' + code + ' không hợp lệ.');
      }
      const file = '/images/' + thumb.slice(5, 29) + '.webp';
      if (images.has(file) && images.get(file) !== thumb) throw Error('Tên tệp ảnh bị trùng.');
      images.set(file, thumb);
      if (!photos.includes(file)) photos.push(file);
    }
    products.push({
      ...(/^[a-f0-9]{32}$/.test(item.unitKey) ? {unitKey:item.unitKey} : {}),
      code, name, brand: clean(item.brand), type: clean(item.type), joint: clean(item.joint),
      tipMm: clean(item.tipMm), material: clean(item.material), condition: clean(item.condition),
      displayPrice: displayPrice || null, status: 'ban', photo: photos[0], photos
    });
  }
  if (!products.length) throw Error('Danh mục không có món đang bán.');
  return {products, images};
}

export async function replaceFile(target, bytes) {
  const temp = target + '.' + randomUUID() + '.part';
  try {
    await writeFile(temp, bytes, {flag: 'wx'});
    await rename(temp, target);
  } finally {
    await rm(temp, {force: true});
  }
}

async function validImage(bytes) {
  if (!bytes.length || bytes.length > imageLimit) return false;
  try {
    const image = sharp(bytes, {limitInputPixels: 3_000_000, failOn: 'warning'});
    const meta = await image.metadata();
    if (meta.format !== 'webp' || meta.pages > 1) return false;
    // A truncated WebP can still have a readable header.
    await image.raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}

async function cachePhoto(filename, thumb) {
  try {
    if (await validImage(await readFile(filename))) return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const raw = await download(thumb, imageLimit);
  if (!await validImage(raw)) throw Error('Ảnh sản phẩm bị lỗi.');
  await replaceFile(filename, raw);
}

export async function refreshCatalog(dir) {
  const raw = await download('/catalog.json', 4_000_000);
  const data = JSON.parse(raw);
  const held = new Set(data.held || []);
  const {products, images} = parseCatalog({
    products:data.products.filter(item => !item.hidden && !item.sold && !item.prefs?.hidden &&
      !item.held && !item.reserved && !held.has(item.code))
  });
  await loadImages(dir,images);
  // Keep old assets. Issued receipts can reference a product long after it leaves the catalog.
  const sources = [...images].map(([file, source]) => ({file, url: origin + source}));
  await mkdir(path.join(dir, 'review'), {recursive: true});
  await replaceFile(path.join(dir, 'review/catalog-origins.json'), JSON.stringify(sources, null, 2));
  await replaceFile(path.join(dir, 'catalog.json'), JSON.stringify({asOf: Date.now(), products}, null, 2));
  return {products: products.length, images: images.size};
}

export async function loadImages(dir,images) {
  await mkdir(path.join(dir, 'public/images'), {recursive: true});
  const tasks = [...images];
  async function pull() {
    while (tasks.length) {
      const [file, thumb] = tasks.pop();
      try {
        await cachePhoto(path.join(dir, 'public', file), thumb);
      } catch (error) {
        tasks.length = 0;
        throw error;
      }
    }
  }
  const outcomes = await Promise.allSettled(Array.from({length: 4}, pull));
  const failed = outcomes.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;

}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await refreshCatalog(directory);
    console.log('Đã nhập', result.products, 'món và', result.images, 'ảnh công khai từ LC Cues.');
    console.log('Mở lại Pocket để sử dụng kho mới. Nếu đang dùng bản thử, dữ liệu mẫu sẽ mất khi đóng.');
  } catch (error) {
    console.error('Cập nhật thất bại. Kho hiện tại được giữ lại.');
    console.error(error instanceof SyntaxError ? 'Sai định dạng danh mục.' : error.message);
    process.exitCode = 1;
  }
}
