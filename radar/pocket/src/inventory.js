// Compare public snapshots only. A code can be reused and two different codes
// can share a Drive folder, so neither the code nor the cover is sufficient.
const validCode = code => typeof code === 'string' && /^K?\d{1,9}$/.test(code);
const validKey = key => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key);
const publicFields = ['name', 'brand', 'type', 'joint', 'tipMm', 'material', 'condition'];
const text = value => String(value ?? '').normalize('NFC').trim();

function index(catalog, label) {
  const {products, sold = [], held = []} = catalog ?? {};
  if (!Array.isArray(products) || !Array.isArray(sold) || !Array.isArray(held) || !held.every(validCode)) {
    throw Error('Danh mục ' + label + ' chưa hợp lệ.');
  }
  const rows = new Map();
  const blocked = new Map();
  const units = new Map();
  for (const row of products) {
    const code = row?.code;
    if (!validCode(code)) throw Error('Mã sản phẩm không hợp lệ trong ' + label + '.');
    if (rows.has(code)) blocked.set(code, 'Trùng mã');
    rows.set(code, row);
    if (row.unitKey != null) {
      if (!validKey(row.unitKey)) blocked.set(code, 'Khóa cây không hợp lệ');
      const prior = units.get(row.unitKey);
      if (prior && prior !== code) {
        blocked.set(prior, 'Một cây có nhiều mã');
        blocked.set(code, 'Một cây có nhiều mã');
      }
      units.set(row.unitKey, code);
    }
  }
  for (const row of sold) {
    if (!validCode(row?.code)) throw Error('Danh sách đã bán không hợp lệ trong ' + label + '.');
    blocked.set(row.code, 'Đã bán');
  }
  for (const code of held) blocked.set(code, 'Đang giữ');
  return {label, rows, blocked};
}

// Radar exports the full source digest in both WebP filenames. Pocket stores
// the first 24 hex characters of up to three unique thumbnails in display order.
function photosMatch(local, web, radar) {
  if (!Array.isArray(web.photos) || !web.photos.length ||
      !Array.isArray(radar.photos) || radar.photos.length !== web.photos.length ||
      !Array.isArray(local.photos) || local.photo !== local.photos[0]) return false;
  const expected = new Map();
  for (const [i, photo] of web.photos.entries()) {
    const hash = typeof photo?.thumb === 'string' && /^\/img\/([a-f0-9]{64})-600\.webp$/.exec(photo.thumb)?.[1];
    if (!hash || radar.photos[i]?.thumb !== photo.thumb) return false;
    const source = '/img/' + hash + '-1600.webp';
    if ((photo.src != null && photo.src !== source) ||
        (radar.photos[i].src != null && radar.photos[i].src !== source)) return false;
    if (i >= 3) continue;
    const file = '/images/' + hash.slice(0, 24) + '.webp';
    if (expected.has(file) && expected.get(file) !== hash) return false;
    expected.set(file, hash);
  }
  return expected.size === local.photos.length && [...expected.keys()].every((file, i) => local.photos[i] === file);
}

function compare(code, sources) {
  for (const {label, blocked, rows} of sources) {
    if (blocked.has(code)) return blocked.get(code) + ' (' + label + ')';
    const row = rows.get(code);
    if (!row) return 'Thiếu mã trong ' + label;
    if (row.status !== 'ban' || row.sold || row.hidden || row.prefs?.hidden) return 'Ngừng bán (' + label + ')';
    if (row.held || row.reserved) return 'Đang giữ (' + label + ')';
    if (typeof row.name !== 'string' || !text(row.name)) return 'Thiếu tên (' + label + ')';
    if (row.displayPrice !== null && (!Number.isSafeInteger(row.displayPrice) || row.displayPrice < 0)) {
      return 'Giá web không hợp lệ (' + label + ')';
    }
  }
  const rows = sources.map(source => source.rows.get(code));
  const [local, web, radar] = rows;
  // Legacy public exports have no unitKey. Never drop a previously known key
  // or let one keyed public export silently fall back to its code.
  if ((web.unitKey ?? null) !== (radar.unitKey ?? null) ||
      (local.unitKey != null && local.unitKey !== web.unitKey)) return 'Khác khóa cây';
  const ids = rows.map(row => row.id).filter(id => id != null);
  if (new Set(ids).size > 1) return 'Khác cây';
  if (rows.some(row => text(row.name) !== text(local.name))) return 'Khác tên';
  if (rows.some(row => (row.displayPrice || null) !== (local.displayPrice || null))) return 'Khác giá';
  if (!photosMatch(local, web, radar)) return 'Khác hoặc thiếu ảnh';
  if (publicFields.some(field => rows.some(row => text(row[field]) !== text(local[field])))) return 'Khác thông số';
  return '';
}

export function reconcile(localCatalog, websiteCatalog, radarCatalog) {
  const sources = [index(localCatalog, 'Pocket'), index(websiteCatalog, 'website'), index(radarCatalog, 'Radar')];
  const products = [];
  const conflicts = [];
  const codes = new Set(sources.flatMap(source => [...source.rows.keys()]));
  for (const code of codes) {
    const reason = compare(code, sources);
    if (reason) {
      conflicts.push({code, reason});
      continue;
    }
    const row = sources[0].rows.get(code);
    const product = {code, status:'ban', displayPrice:row.displayPrice || null, photo:row.photo, photos:[...row.photos]};
    for (const field of publicFields) product[field] = text(row[field]);
    const {unitKey} = sources[1].rows.get(code);
    if (unitKey) product.unitKey = unitKey;
    products.push(product);
  }
  return {products, conflicts};
}
