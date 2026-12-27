'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const { mapLimit } = require('./parallel');
const { rootKey, folderNum } = require('./drive');
const { Settings } = require('./web/settings');
const { savedFolders, inventoryRows } = require('./web/drive-scan');
const { fileMarks } = require('./web/file-marks');
const imprint = require('./web/imprint');
const { priceVnd } = require('../public/sale-input');

const fresh = at => Number.isSafeInteger(at) && at <= Date.now() && Date.now() - at <= 300000;
const digest = value => createHash('sha256').update(value).digest('hex');
const signature = file => [file.ino, file.size, file.mtimeMs, file.ctimeMs].join(':');
const dataError = 'Đồng bộ lại Kho và Drive. Story cần dữ liệu đủ và mới trong 5 phút qua.';
const webError = 'Chưa xác nhận được bản web công khai trên máy. Kiểm tra Quản trị web.';
const failed = message => ({ products: [], issues: [message] });

// web-dist cũng được dùng để xem thử. Chỉ nhận danh mục khớp bản đã đăng,
// dùng lại kết quả băm khi các yêu cầu ảnh cùng đọc bản đó.
let verified;
async function publicBuild(dir, hash) {
  const file = path.join(dir, 'catalog.json');
  const stamp = await fs.lstat(file);
  if (!stamp.isFile() || !(await fs.lstat(dir)).isDirectory()) return null;
  const key = JSON.stringify([dir, hash, signature(stamp)]);
  if (verified?.key !== key) {
    const load = async () => {
      const images = new Map();
      const catalog = await fs.readFile(file);
      const { hashTree } = require('./web/build');
      const local = await hashTree(dir, (name, fingerprint, stat) => {
        if (name.startsWith('img/')) images.set('/' + name, { fingerprint, signature: signature(stat) });
      });
      if (local !== hash || !catalog.equals(await fs.readFile(file))) return null;
      const products = new Map(JSON.parse(catalog).products.map(p => [p.unitKey, p]));
      return { products, images };
    };
    verified = { key, result: load().catch(() => null) };
  }
  const result = await verified.result;
  if (!result && verified?.key === key) verified = null;
  return result;
}

function sourceOK(db, status) {
  const s = db.getSettings();
  const { notion, drive } = status;
  return notion.ready && !notion.error && !notion.incomplete && !s.notionIncomplete &&
    fresh(notion.lastAt) && notion.lastAt === s.notionSyncAt &&
    drive.configured && !drive.error && fresh(drive.lastAt) && drive.lastAt === s.driveScanAt &&
    path.isAbsolute(s.driveRoot) && !/^[/\\]{2}/.test(s.driveRoot) && rootKey(s.driveRoot) === s.driveSnapshotRoot;
}

function eligible(db) {
  // Loại cả thư mục dùng chung với món đã bán, kể cả khi Radar đã chọn tay.
  const rows = db.db.prepare(`
    SELECT i.id, i.stt, i.name, i.price, i.updatedAt, d.dir
    FROM items i JOIN itemdir d ON d.itemId=i.id JOIN drivedirs f ON f.dir=d.dir
    WHERE i.status='Còn hàng' AND i.notionSaleStatus='Còn hàng' AND i.qty>0
      AND i.stt>0 AND i.name NOT LIKE 'KG%' AND f.place='kho' AND d.shared=0
      AND NOT EXISTS (SELECT 1 FROM items t WHERE t.stt=i.stt AND t.id<>i.id)
      AND NOT EXISTS (SELECT 1 FROM itemdir x WHERE x.dir=d.dir COLLATE NOCASE AND x.itemId<>i.id)
      AND NOT EXISTS (SELECT 1 FROM item_sold_local WHERE itemId=i.id)
      AND NOT EXISTS (SELECT 1 FROM sales_order WHERE itemId=i.id AND cancelledAt=0)
      AND NOT EXISTS (SELECT 1 FROM sales_lead WHERE itemId=i.id AND stage='deposit')
      AND NOT EXISTS (SELECT 1 FROM stock_split WHERE i.id IN (itemId,newId) AND state!='done')
  `).all();
  return new Map(rows.filter(r => {
    const segments = r.dir.split('/');
    const code = folderNum(segments[2]);
    return /^[a-f0-9]{32}$/i.test(r.id) && fresh(r.updatedAt) && code?.n === r.stt && !code.k &&
      segments.length === 3 && segments[0] === 'Kho' &&
      segments.every(s => s && !/[\\:]/.test(s) && s !== '.' && s !== '..');
  }).map(r => [r.id, r]));
}

async function select(db, status, dataDir, requested) {
  if (!sourceOK(db, status)) return failed(dataError);
  const web = new Settings(db);
  const published = web.get('published');
  const old = imprint.recorded(web);
  if (!old || !published?.hash || published.verified === false || web.get('uploadPending')) return failed(webError);
  const dir = path.join(dataDir, 'web-dist');
  const catalog = await publicBuild(dir, published.hash);
  if (!catalog) return failed(webError);
  const root = db.getSettings().driveRoot;
  const stock = eligible(db);
  const { rows } = await inventoryRows(db, web, savedFolders(db, web));
  const candidates = [];
  const counts = new Map();
  const skip = reason => counts.set(reason, (counts.get(reason) || 0) + 1);
  for (const row of rows) {
    if (row.sold) continue;
    const key = digest('lc-cues:unit:' + row.id).slice(0,32);
    const id = 'stock-' + key;
    if (requested && requested !== id) continue;
    const live = catalog.products.get(key);
    const mark = old[row.id];
    if (row.held || stock.get(row.id)?.dir !== row.dir || row.missing.some(m => m.startsWith('Ảnh dùng chung'))) {
      skip('cần kiểm tra tồn, cọc hoặc liên kết Drive');
    } else if (!priceVnd(row.price)) {
      skip('thiếu giá đăng hợp lệ');
    } else if (row.prefs.hidden || !mark?.photoFiles || !live || live.held || live.code !== row.code ||
        live.name !== row.name || mark.code !== row.code || mark.name !== row.name) {
      skip('chưa có tên và ảnh công khai khớp Kho');
    } else if (!row.photos.length || row.photos.some(f => !/^[^/\\:]+\.(png|jpe?g|webp)$/i.test(f))) {
      skip('thiếu ảnh hợp lệ');
    } else {
      candidates.push({ id, row, live, mark, prefs:JSON.stringify(web.get('item:' + row.id)) });
    }
  }

  // Chỉ hỏi kích thước và giờ sửa ở Drive. Đọc ảnh từ bản công khai trên máy
  // để tránh tải ảnh gốc qua mạng hoặc đưa ảnh chưa được phép vào Story.
  const current = await imprint.capture(candidates.map(c => c.row), root, fileMarks());
  const products = [];
  const images = new Map();
  await mapLimit(candidates, 3, async ({ id, row, live, mark }) => {
    if (current[row.id]?.photos !== mark.photos || current[row.id]?.photoFiles !== mark.photoFiles) {
      return skip('ảnh Drive đã đổi hoặc chưa đọc được');
    }
    const photos = [];
    for (const { src } of live.photos) {
      const expected = catalog.images.get(src);
      if (!expected || !/^\/img\/[a-f0-9]{64}-\d+\.webp$/.test(src)) continue;
      const file = path.join(dir, src.slice(1));
      const stat = await fs.lstat(file).catch(() => null);
      if (!stat?.isFile() || !stat.size || signature(stat) !== expected.signature) continue;
      const url = '/api/post/story/photo?id=' + id + '&image=' + expected.fingerprint;
      if (images.has(url)) continue;
      images.set(url, { file, fingerprint: expected.fingerprint });
      photos.push(url);
      if (photos.length === 4) break;
    }
    if (!photos.length) return skip('thiếu ảnh công khai trên máy');
    products.push({ id, name: row.name, code: row.code, price: row.price, photos });
  });
  // Giá, cọc hoặc ẩn ảnh có thể đổi trong lúc chờ ổ đĩa.
  const unchanged = () => {
    if (!sourceOK(db, status) || web.get('published')?.hash !== published.hash || web.get('uploadPending')) return false;
    const now = eligible(db);
    return candidates.every(({ row, prefs }) => {
      const item = now.get(row.id);
      return item?.dir === row.dir && item.price === row.price && item.name === row.name &&
        prefs === JSON.stringify(web.get('item:' + row.id));
    });
  };
  if (!unchanged()) return failed(dataError);
  products.sort((a,b) => Number(b.code) - Number(a.code));
  const issues = [...counts].map(([why, count]) => count + ' món ' + why + '.');
  if (!products.length && !issues.length) issues.push('Kho chưa có món còn bán phù hợp với Story.');
  return { products, issues, images, unchanged };
}

async function read(db, status, dataDir) {
  try {
    const { products, issues } = await select(db, status, dataDir);
    return { products, issues };
  } catch {
    return failed(webError);
  }
}

async function photo(db, params, status, dataDir) {
  try {
    const id = params.get('id');
    if (/^stock-[a-f0-9]{32}$/.test(id)) {
      const { images, unchanged } = await select(db, status, dataDir, id);
      const image = images?.get('/api/post/story/photo?' + params.toString());
      if (image && (await fs.lstat(path.dirname(image.file))).isDirectory()) {
        // Dùng bộ đệm để Sharp không giữ tệp đang bị Radar thay khi dựng lại web trên Windows.
        const bytes = await fs.readFile(image.file);
        if (digest(bytes) === image.fingerprint) {
          const jpeg = await sharp(bytes, {limitInputPixels: 1600 ** 2}).rotate().jpeg({quality: 94}).toBuffer();
          if (unchanged()) return jpeg;
        }
      }
    }
  } catch { /* Cùng thông báo cho ảnh mất quyền, bị thay hoặc hỏng. */ }
  throw Object.assign(new Error('Ảnh Story đã thay đổi hoặc không còn dùng được.'), {http:404});
}

module.exports = { read, photo };
