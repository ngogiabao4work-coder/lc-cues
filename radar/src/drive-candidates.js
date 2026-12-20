'use strict';

const { strip, extractPrice } = require('./core');
const { catKey, folderNum, stripNum, score, typeMismatch, ROOTS } = require('./drive');
const { norm, autoKeys } = require('./match');

const labels = new Map([
  ['ngon','Ngọn'], ['chuoi','Chuôi'], ['pha','Phá'], ['nhay','Nhảy'],
  ['pha nhay','Phá nhảy'], ['bao','Bao'], ['nguyen bo','Nguyên bộ']
]);
const typePrefix = /^(ngon|chuoi|pha nhay|pha|nhay|bao|nguyen bo|tron bo|full bo|bo can)\b/;

function segment(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !/^[.~]|[.]$|[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(value) &&
    !/^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(value);
}

function key(value) {
  return norm(value).replace(/[^a-z0-9]+/g, ' ').trim();
}

function productTitle(name, category) {
  const label = labels.get(category);
  const clean = stripNum(name).normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!label || typePrefix.test(key(clean))) return clean;
  return label + ' ' + clean;
}

// Một số cài đặt Web dùng ngay tên món từ Kho. Không tự bóc giá/hồ sơ từ tên thư mục.
function sensitive(name) {
  const text = strip(name);
  return /@|https?:|www\.|\.com\b|ntn_|secret_|notiontoken/.test(text) ||
    /\b(gia|thu|von|nhap|khach|coc|tra chu|no chu|ghi chu|noi bo|sdt|dien thoai|zalo|lien he|facebook|cost|cod|sold|da ban|giu hang)\b/.test(text.replace(/_/g, ' ')) ||
    /\d(?:[\s.(),+_-]*\d){5}/.test(text) || !!extractPrice(name.replace(/cũ/giu, '')).raw;
}

function invalidReason(row, category) {
  const {dir, catName, name, title, photos} = row;
  if (!segment(catName) || !segment(name) || dir !== [ROOTS.kho, catName, name].join('/')) {
    return 'Đường dẫn thư mục không hợp lệ.';
  }
  if (!photos) return 'Thêm ảnh JPG, PNG hoặc WebP trước khi tạo món.';
  if (sensitive(name)) return 'Kiểm tra giá, thông tin riêng hoặc trạng thái trong tên thư mục.';
  const plain = key(stripNum(name));
  const model = plain.replace(typePrefix, '').trim();
  if (title.length > 100 || !/[a-z]/.test(model) || model.length < 2 ||
      /^(?:folder|new folder|thu muc|thu muc moi|khong co tieu de|untitled|test|tam|temp|anh|hinh|img|image|moi|hang moi|chua dat ten)(?: \d+)?$/.test(model) ||
      /\b(?:copy|ban sao|backup|nhap tam|dang sua|chua xong|thu muc moi|new folder)\b/.test(plain)) {
    return 'Đặt tên sản phẩm rõ hơn rồi quét lại.';
  }
  if (typeMismatch(stripNum(name), category)) return 'Loại trong tên món khác với thư mục chứa ảnh.';
  if (/^(?:#|stt\b|ma\s*\d|\d+)/i.test(strip(name)) && !/^\d+x\d+\b/i.test(name)) {
    return 'Thư mục có số đầu tên. Kiểm tra mã Notion và nối món cũ trước.';
  }
  return '';
}

function describe(name) {
  const title = key(name);
  const bare = title.replace(typePrefix, '').trim();
  return {title, bare, words:new Set(bare.split(' ')), models:new Set(autoKeys(name))};
}

function commonModel(a, b) {
  for (const model of a.models) if (b.models.has(model)) return true;
  return false;
}

// Chỉ tính điểm Drive nếu có từ liên quan. Một hãng có rất nhiều mã khác nhau.
function similar(a, b) {
  if (commonModel(a, b)) return true;
  let hits = 0;
  for (const word of a.words) if (b.words.has(word)) hits++;
  if (!hits || (hits === 1 && Math.min(a.words.size,b.words.size) > 1)) return false;
  return score(b.item.name, a.folder) >= 0.6;
}

function classifyFolders(items, folders, links = new Map()) {
  const pathKey = dir => String(dir || '').normalize('NFC').toLowerCase().replace(/\\/g, '/');
  const used = new Set();
  for (const link of links.values()) if (link.dir) used.add(pathKey(link.dir));

  // Đối chiếu cả món đã bán và thư mục đã nối để tránh tạo lại khi ảnh được chép hoặc chuyển chỗ.
  const inventory = items.map(item => ({item, ...describe(stripNum(item.name))}));
  const indexed = folders.map(folder => {
    const category = catKey(folder.catName);
    const title = productTitle(folder.name, category);
    return {folder:{...folder, cat:category}, category, proposed:title, ...describe(title)};
  });

  const rows = [];
  for (const candidate of indexed) {
    const {folder, category, proposed} = candidate;
    const {dir, name, catName} = folder;
    if (folder.where !== 'kho' || used.has(pathKey(dir))) continue;
    if (/^(?:k(?:g)?\s*[-.]?\s*\d+|sgc|ky gui)\b/.test(strip(name)) ||
        /\b(?:ky gui|sgc)\b/.test(category)) continue;

    const photos = Array.isArray(folder.photos)
      ? folder.photos.filter(file => segment(file) && /\.(jpe?g|png|webp)$/i.test(file)).length : 0;
    const row = {dir, name, title:proposed, catName, photos, kind:'new', reason:'', matches:[]};
    let blocked = invalidReason(row, category);
    let review = labels.has(category) ? '' : 'Kiểm tra loại sản phẩm trước khi tạo.';
    const code = folderNum(name);

    for (const record of inventory) {
      const {id, name:itemName, stt, status} = record.item;
      if (code && code.n === stt) blocked = 'Mã này đã có trong Kho. Kiểm tra liên kết.';
      else if (record.title === candidate.title || record.title === candidate.bare) blocked = 'Tên này đã có trong Kho. Kiểm tra liên kết.';
      else if (similar(candidate, record)) {
        review = 'Có món tương tự trong Kho. Kiểm tra cả hàng đã bán.';
      } else continue;
      row.matches.push({id, name:itemName, stt, status});
    }
    for (const other of indexed) {
      if (other === candidate) continue;
      if (other.title === candidate.title) {
        blocked = 'Có thư mục khác trùng tên món. Kiểm tra cả thư mục Đã Bán.';
        break;
      }
      if (commonModel(candidate, other)) review ||= 'Có thư mục khác cùng mẫu. Kiểm tra trước khi tạo.';
    }
    if (blocked) row.kind = 'blocked';
    else if (review) row.kind = 'review';
    row.reason = blocked || review;
    rows.push(row);
  }
  return rows;
}

module.exports = { classifyFolders, productTitle };
