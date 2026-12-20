'use strict';

const { createHash } = require('node:crypto');
const { recommend } = require('../web/template/assets/advisor');
const { fold } = require('../web/template/assets/catalog-tools');
const { HttpError } = require('./validation');

const retention = 90 * 86_400_000;
// Giá trị 0 và 1 tương thích cột waiting ở những đăng ký cũ.
const priceDrop = 0, release = 1, withinBudget = 2;
const text = value => typeof value === 'string' ? value.slice(0, 160) : '';
const positive = value => Number.isFinite(value) && value > 0 ? value : null;

// Dựng lại danh sách trắng trước khi so khớp. Không dùng giá của Kho để
// suy ra giá web khi LC đã ngừng công khai giá hoặc đang thay đổi dữ liệu.
function listing(p) {
  const item = {
    code: p.code, status: 'ban', name: text(p.name), type: text(p.type), brand: text(p.brand),
    displayPrice: Number.isSafeInteger(p.displayPrice) ? positive(p.displayPrice) : null,
    material: text(p.material), full: p.full === true, joint: text(p.joint), jointVerified: p.jointVerified === true,
    condition: positive(p.condition), tipMm: positive(p.tipMm),
    profile: { weightG: positive(p.profile?.weightG), shaftG: positive(p.profile?.shaftG), buttG: positive(p.profile?.buttG) }
  };
  // Khóa từng cây do Radar cấp ổn định qua các lần đổi ảnh hoặc sửa tên.
  if (typeof p.unitKey === 'string' && /^[a-f0-9]{32}$/.test(p.unitKey)) {
    item.unitKey = p.unitKey;
    item.identity = p.unitKey;
    return item;
  }
  // Bản cũ chưa có khóa. Tách lịch sử nếu đổi tên hoặc bộ ảnh.
  const photos = Array.isArray(p.photos) ? p.photos.map(f => text(f?.src || f?.thumb)).sort() : [];
  const identity = JSON.stringify([item.name, item.type, item.brand, photos]);
  item.identity = createHash('sha256').update(identity).digest('hex');
  return item;
}

class Signals {
  constructor(db) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS currentListings (
        code TEXT PRIMARY KEY, identity TEXT NOT NULL, firstSeen INTEGER NOT NULL, price INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS webPrices (
        code TEXT NOT NULL REFERENCES currentListings(code) ON DELETE CASCADE,
        at INTEGER NOT NULL, price INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS webPricesByCode ON webPrices(code, at DESC);
      CREATE TABLE IF NOT EXISTS huntReferences (
        request TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        query TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS alertTargets (
        request TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        code TEXT NOT NULL REFERENCES currentListings(code) ON DELETE CASCADE,
        initialPrice INTEGER, waiting INTEGER NOT NULL, PRIMARY KEY(request, code)
      ) STRICT;
    `);
  }

  // Chạy bên trong transaction đọc catalog, kể cả khi hai tiến trình dùng chung SQLite.
  observe(available, now) {
    const listings = this.db.prepare('SELECT code, identity, price FROM currentListings').all();
    const previous = new Map(listings.map(row => [row.code, row]));
    const remove = this.db.prepare('DELETE FROM currentListings WHERE code=?');
    const insert = this.db.prepare('INSERT INTO currentListings VALUES (?,?,?,?)');
    const update = this.db.prepare('UPDATE currentListings SET price=? WHERE code=?');
    const record = this.db.prepare('INSERT INTO webPrices VALUES (?,?,?)');
    const trim = this.db.prepare(`DELETE FROM webPrices WHERE rowid IN
      (SELECT rowid FROM webPrices WHERE code=? ORDER BY at DESC, rowid DESC LIMIT -1 OFFSET 30)`);
    for (const {code, identity} of listings) {
      if (available.get(code)?.identity === identity) continue;
      remove.run(code);
      previous.delete(code);
    }
    for (const {code, identity, displayPrice} of available.values()) {
      const prior = previous.get(code);
      if (prior && prior.price === displayPrice) continue;
      if (!prior) insert.run(code, identity, now, displayPrice);
      else update.run(displayPrice, code);
      if (displayPrice) {
        record.run(code, now, displayPrice);
        trim.run(code);
      } else {
        this.db.prepare('DELETE FROM webPrices WHERE code=?').run(code);
        this.db.prepare('UPDATE alertTargets SET initialPrice=NULL WHERE code=?').run(code);
      }
    }
  }

  purge(now) {
    this.db.prepare('DELETE FROM webPrices WHERE at<?').run(now - retention);
  }

  history(code, available, now) {
    if (!available) throw new HttpError(503, 'Kho đang cập nhật. Hãy thử lại sau ít phút.');
    if (!available.has(code)) return null;
    const points = this.db.prepare(`SELECT at, price FROM webPrices
      WHERE code=? AND at>=? ORDER BY at, rowid`).all(code, now - retention);
    return { points };
  }

  // Ghi lại đặc điểm công khai khi khách đặt tìm từ trang đã bán.
  // Sau đó mã có thể được gán cho cây khác hoặc rời catalog.
  rememberReference(id, data, references) {
    if (!references || !/\btuong tu\b/.test(fold(data.message))) return;
    const code = data.code || data.message.match(/#(K?\d{1,9})\b/i)?.[1]?.toUpperCase();
    const source = references.get(code);
    if (!source) return;
    const query = [source.type,source.brand,source.name].map(text).filter(Boolean).join(' ');
    if (query) this.db.prepare('INSERT INTO huntReferences VALUES (?,?)').run(id, query);
  }

  watch(id, data, available, held) {
    if (data.kind !== 'alert') return;
    if (!available) throw new HttpError(503, 'Kho đang cập nhật. Hãy thử đăng ký lại sau ít phút.');
    const codes = data.code ? [data.code] : Array.from(data.message.matchAll(/#(K?\d{1,9})\b/gi), match=>match[1].toUpperCase());
    if (!codes.length) throw new HttpError(400, 'Chọn ít nhất một mã để theo dõi. Muốn tìm theo hãng hoặc dòng cơ, chọn Nhờ tìm cơ.');
    const unique = new Set(codes);
    const expected = new Map(data.expectedTargets?.map(item => [item.code,item]));
    if (data.expectedTargets && (unique.size !== expected.size || codes.some(code => !expected.has(code)))) {
      throw new HttpError(400, 'Danh sách theo dõi khác các mã đã chọn. Hãy kiểm tra lại.');
    }
    const insert = this.db.prepare('INSERT INTO alertTargets VALUES (?,?,?,?)');
    const message = fold(data.message);
    const wantsRelease = /\bgiu lai\b|\bhet giu\b/.test(message);
    const priceOnly = /\bgiam gia\b/.test(message) && !wantsRelease;
    for (const code of unique) {
      const p = available.get(code);
      if (!p) throw new HttpError(409, 'Mã #' + code + ' đã ngừng bán. Hãy chọn lại sản phẩm.');
      const target = expected.get(code);
      if (target && target.unitKey !== (p.unitKey || null)) {
        throw new HttpError(409, 'Mã #' + code + ' đã đổi cây. Hãy tải lại trang trước khi theo dõi.');
      }
      if (target && target.displayPrice !== p.displayPrice) {
        throw new HttpError(409, 'Giá cây #' + code + ' vừa thay đổi. Hãy tải lại trang trước khi theo dõi.');
      }
      const reserved = held.includes(code);
      if (wantsRelease && !reserved) {
        throw new HttpError(409, 'Mã #' + code + ' đã hết lượt giữ. Bạn có thể hỏi mua ngay.');
      }
      let mode = !priceOnly && reserved ? release : priceDrop;
      if (!p.displayPrice && mode === priceDrop) {
        // Yêu cầu chung có ngân sách có thể chờ lần công bố giá đầu tiên.
        if (priceOnly || !data.budget) {
          throw new HttpError(409, 'Mã #' + code + ' chưa có giá công khai để theo dõi giảm giá.');
        }
        mode = withinBudget;
      }
      insert.run(id, code, wantsRelease ? null : p.displayPrice, mode);
    }
  }

  matches(row, available, held) {
    if (!available || !['new','reviewing','confirmed'].includes(row.status)) return [];
    const match = (item, reason) => {
      const result = {code:item.code, reason};
      if (item.unitKey) result.unitKey = item.unitKey;
      return result;
    };
    const eligible = p => p && !held.includes(p.code) && (!row.budget || (p.displayPrice && p.displayPrice <= row.budget));
    if (row.kind === 'alert') {
      const targets = this.db.prepare('SELECT code, initialPrice, waiting FROM alertTargets WHERE request=?').all(row.id);
      const matches = [];
      for (const {code, initialPrice, waiting} of targets) {
        const item = available.get(code);
        if (!eligible(item)) continue;
        if (item.displayPrice && item.displayPrice < initialPrice) matches.push(match(item,'Giá đã giảm so với lúc bạn đăng ký.'));
        else if (waiting === release) matches.push(match(item,'Cây đã hết lượt giữ, hiện có thể hỏi mua.'));
        else if (waiting === withinBudget) matches.push(match(item,'Cây đã có giá công khai trong ngân sách của bạn.'));
      }
      return matches;
    }
    if (row.kind !== 'hunt') return [];
    const fresh = this.db.prepare('SELECT code FROM currentListings WHERE firstSeen>? ORDER BY firstSeen DESC').all(row.createdAt);
    const candidates = fresh.map(({code})=>available.get(code)).filter(eligible);
    if (!candidates.length) return [];
    const reference = this.db.prepare('SELECT query FROM huntReferences WHERE request=?').get(row.id);
    const query = reference ? reference.query + ' ' + row.message.replace(/#K?\d+\b/gi, '') :
      row.message.trim() || (row.code ? '#' + row.code : '');
    const result = recommend(candidates, query);
    return result.results.map(({code}) => match(available.get(code),'Mới có trong kho, khớp tiêu chí tìm cơ.'));
  }
}

module.exports = { listing, Signals };
