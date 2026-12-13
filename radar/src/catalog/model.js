'use strict';

const path = require('node:path');
const { folderNum, photoPath } = require('../drive');

const text = value => typeof value === 'string' ? value.trim() : '';
const pageId = value => text(value).replace(/-/g, '').toLowerCase();

function productCode(item, folder) {
  const stt = typeof item.stt === 'number' ? String(item.stt) : text(item.stt);
  const match = /^(K?)(\d+)$/i.exec(stt);
  if (match && Number(match[2]) > 0) {
    return match[1] ? 'K' + match[2].padStart(2, '0') : match[2].padStart(3, '0');
  }
  // Món ký gửi không có STT Kho, mã K nằm ở đầu tên thư mục SGC.
  const num = folderNum(folder.name || path.basename(folder.dir));
  return num?.k && num.n ? 'K' + String(num.n).padStart(2, '0') : '';
}

function originalPhotos(folder, root) {
  if (!folder || !text(folder.dir)) return [];
  let names = folder.photos;
  if (typeof names === 'string') {
    try { names = JSON.parse(names); } catch { return []; }
  }
  if (!Array.isArray(names)) return [];
  const photos = [];
  for (const name of names) {
    if (typeof name !== 'string' || /[\\/:]/.test(name)) continue;
    try {
      // Dùng cùng quy tắc đường dẫn và đuôi ảnh với Radar, không đọc ổ đĩa.
      const file = photoPath(root || '.', folder.dir, name);
      photos.push(root ? file : path.relative('.', file));
    } catch { /* Bỏ riêng file không hợp lệ, vẫn giữ các ảnh khác. */ }
  }
  return photos.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function webPrice(price, settings) {
  if (!Number.isFinite(price) || price < 0) return null;
  const markup = settings.catalogMarkup ?? 0.10;
  const round = settings.catalogRound ?? 100000;
  if (!Number.isFinite(markup) || !Number.isFinite(round) || round <= 0) return null;
  // Cộng phần tăng riêng để tránh làm tròn thừa khi 1 + markup bị sai số.
  const result = Math.ceil((price + price * markup) / round) * round;
  return Number.isFinite(result) ? result : null;
}

// catalogRows là các dòng đã tách giá trị cột, "Món kho" là ID trang Kho.
// Chỉ products và sold dùng để dựng web. skipped dành cho cảnh báo trong Radar.
function buildCatalog({ items, catalogRows, itemdir, drivedirs, settings = {} }) {
  const products = [], sold = [], skipped = [];
  const folders = new Map(drivedirs.map(folder => [folder.dir, folder]));
  const links = new Map(itemdir.map(link => [pageId(link.itemId), link.dir]));
  const rows = new Map();
  for (const row of catalogRows) {
    const id = pageId(row.itemId ?? row['Món kho']);
    if (!id) {
      skipped.push({ itemId: null, reason: 'Thiếu liên kết Món kho' });
      continue;
    }
    // Không tự chọn một dòng để công khai khi nhiều dòng cùng trỏ tới một món.
    rows.set(id, rows.has(id) ? null : row);
  }

  for (const item of items) {
    const id = pageId(item.id);
    const skip = reason => skipped.push({ itemId: text(item.id), reason });
    const row = rows.get(id);
    rows.delete(id);
    if (row === undefined) { skip('Chưa có dòng Catalog'); continue; }
    if (row === null) { skip('Trùng dòng Catalog'); continue; }
    if ((row.visible ?? row['Hiện trên web']) !== true) { skip('Tắt Hiện trên web'); continue; }
    if (item.status !== 'Còn hàng' && item.status !== 'Đã bán') {
      skip('Chưa xác nhận trạng thái Kho');
      continue;
    }

    const name = text(row.name ?? row['Tên hiện trên web']);
    const type = text(row.type ?? row['Loại']);
    const brand = text(row.brand ?? row['Hãng']);
    const condition = row.condition ?? row['Tình trạng %'];
    const joint = text(row.joint ?? row['Ren']);
    const missing = [];
    if (!name) missing.push('Tên hiện trên web');
    if (!type) missing.push('Loại');
    if (!brand) missing.push('Hãng');
    if (!Number.isFinite(condition)) missing.push('Tình trạng %');
    if (!joint) missing.push('Ren');
    if (missing.length) { skip('Thiếu ' + missing.join(', ')); continue; }

    const folder = folders.get(links.get(id));
    const photos = originalPhotos(folder, settings.driveRoot);
    if (!photos.length) { skip('Không có ảnh'); continue; }
    const code = productCode(item, folder);
    if (!code) { skip('Thiếu STT hoặc mã ký gửi'); continue; }

    const isSold = item.status === 'Đã bán';
    const tipMm = row.tipMm ?? row['Size ngọn (mm)'];
    // Danh sách trắng: tuyệt đối không sao chép nguyên dòng Kho hay Catalog.
    const product = {
      code, name, type, brand, condition, joint,
      tipMm: Number.isFinite(tipMm) ? tipMm : null,
      material: text(row.material ?? row['Chất liệu']),
      tip: text(row.tip ?? row['Đầu tẩy']),
      description: text(row.description ?? row['Mô tả ngắn']),
      webPrice: isSold ? null : webPrice(row.price ?? row['Giá bán'], settings),
      photos,
      status: isSold ? 'daban' : 'ban',
      updatedAt: Math.max(Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
        Number.isFinite(row.updatedAt) ? row.updatedAt : 0),
    };
    (isSold ? sold : products).push(product);
  }
  for (const itemId of rows.keys()) {
    skipped.push({ itemId, reason: 'Không tìm thấy Món kho' });
  }
  return { products, sold, skipped };
}

module.exports = { buildCatalog };
