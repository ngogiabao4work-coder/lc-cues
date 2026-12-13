'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { prepareImage } = require('./images');
const { homePage, productPage, notFoundPage } = require('./site/render');

const fields = ['name', 'type', 'brand', 'joint', 'material', 'tip', 'description'];
function publicProduct(item, photos, sold) {
  // Chỉ xuất URL ảnh đã xử lý. Không đưa đường dẫn Drive, cảnh báo hay dữ liệu Kho ra web.
  const product = { code: item.code, status: sold ? 'daban' : 'ban', photos };
  for (const key of fields) product[key] = typeof item[key] === 'string' ? item[key] : '';
  for (const key of ['condition', 'tipMm', 'updatedAt']) {
    product[key] = Number.isFinite(item[key]) ? item[key] : null;
  }
  if (!sold) product.webPrice = Number.isFinite(item.webPrice) ? item.webPrice : null;
  return product;
}

async function assertSafeSite(dir, items) {
  if (!Array.isArray(items)) throw new Error('Cần danh sách Kho để kiểm tra an toàn Catalog');
  const forbidden = new Set(['cost', 'notionToken', 'ntn_', 'secret_']);
  for (const { cost } of items) {
    const value = Number(cost);
    if (Number.isFinite(value) && value > 0) forbidden.add(String(value));
  }
  const pattern = new RegExp([...forbidden].map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
  async function scan(folder) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await scan(file);
      else if (!entry.isFile() || pattern.test(await fs.readFile(file, 'latin1'))) {
        throw new Error('Hủy build Catalog vì phát hiện dữ liệu cấm trong ' + path.relative(dir, file));
      }
    }
  }
  await scan(dir);
}

// Chỉ đổi thư mục sau khi quét xong. Nếu đổi tên thất bại, phục hồi bản đang dùng.
async function publishLocal(staging, target) {
  const previous = staging + '-previous';
  let hadSite = true;
  try { await fs.rename(target, previous); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    hadSite = false;
  }
  try { await fs.rename(staging, target); }
  catch (error) {
    if (hadSite) await fs.rename(previous, target);
    throw error;
  }
  if (hadSite) await fs.rm(previous, { recursive: true, force: true });
}

// Truyền cả items của Kho (kể cả món bị bỏ) bên cạnh products và sold từ buildCatalog.
async function buildSite({ products, sold, items, settings = {}, dataDir = require('../db').DATA_DIR }) {
  const site = settings.catalogSite || 'lccues';
  if (!/^[a-z0-9-]+$/.test(site)) throw new Error('Tên site Catalog không hợp lệ');
  const base = 'https://' + site + '.web.app';
  const siteDir = path.join(dataDir, 'catalog-site');
  const cache = path.join(dataDir, 'catalog-cache');
  const root = settings.driveRoot ? await fs.realpath(settings.driveRoot) : null;
  await fs.mkdir(dataDir, { recursive: true });
  const staging = await fs.mkdtemp(path.join(dataDir, '.catalog-build-'));
  const seen = new Set(), copied = new Set(), skipped = [];
  const catalog = { products: [], sold: [] };
  const write = (name, body) => fs.writeFile(path.join(staging, name), body);

  async function add(item, isSold) {
    const code = item.code;
    if (typeof code !== 'string' || !/^(?:\d{3,}|K\d{2,})$/.test(code) || seen.has(code)) {
      throw new Error('Mã món Catalog không hợp lệ hoặc bị trùng');
    }
    seen.add(code);
    const photos = [];
    for (const source of item.photos) {
      const names = await prepareImage(source, cache, root);
      if (!names) continue;
      for (const name of Object.values(names)) {
        if (copied.has(name)) continue;
        await fs.copyFile(path.join(cache, name), path.join(staging, 'img', name));
        copied.add(name);
      }
      photos.push({ thumb: '/img/' + names.thumb, src: '/img/' + names.src });
    }
    if (photos.length !== item.photos.length) {
      skipped.push({ code, reason: photos.length ? 'Có ảnh không đọc được' : 'Không còn ảnh hợp lệ' });
    }
    if (!photos.length) return;
    const product = publicProduct(item, photos, isSold || item.status === 'daban');
    (product.status === 'daban' ? catalog.sold : catalog.products).push(product);
    await fs.mkdir(path.join(staging, 'p', code), { recursive: true });
    await write('p/' + code + '/index.html', productPage(product, base));
  }

  try {
    await fs.mkdir(path.join(staging, 'img'));
    for (const item of products) await add(item, false);
    for (const item of sold) await add(item, true);
    for (const group of [catalog.products, catalog.sold]) {
      group.sort((a, b) => b.updatedAt - a.updatedAt || a.code.localeCompare(b.code));
    }
    for (const name of ['style.css', 'browser.js']) {
      await fs.copyFile(path.join(__dirname, 'site', name), path.join(staging, name));
    }
    await write('catalog.json', JSON.stringify(catalog));
    await write('index.html', homePage(catalog, base));
    await write('404.html', notFoundPage());
    await assertSafeSite(staging, items);
    await publishLocal(staging, siteDir);
    return { siteDir, skipped, products: catalog.products.length, sold: catalog.sold.length };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = { buildSite, assertSafeSite };
