'use strict';
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID, createHash, createHmac } = require('node:crypto');
const { Signals } = require('./signals');
const { strip } = require('../core');
const { HttpError, transitions } = require('./validation');

const day = 86_400_000;
const hash = value => createHash('sha256').update(value).digest('hex');
const active = "status IN ('new', 'reviewing', 'confirmed', 'shipping')";
const fields = `id, kind, code, name, contact, message, budget, asking, appointment,
  status, reply, photoCount, createdAt, updatedAt, expiresAt`;
const missing = () => new HttpError(404, 'Không tìm thấy yêu cầu này.');

// Chỉ người giữ UUID ngẫu nhiên lúc gửi mới lấy lại được mã tra cứu sau lỗi mạng.
// Khóa quản trị có thể thay đổi mà không ảnh hưởng tới các mã tra cứu này.
function trackingToken(requestId, id) {
  return createHmac('sha256', requestId).update(id).digest('base64url');
}

function publicStatus(row) {
  const { id, kind, code, status, createdAt, updatedAt, expiresAt, reply } = row;
  return { id, kind, code, status, createdAt, updatedAt, expiresAt, reply };
}

function contactKey(contact) {
  const compact = contact.trim().toLowerCase().replace(/[\s().-]/g, '');
  if (/^(?:\+84|0)\d{9,10}$/.test(compact)) return compact.replace(/^\+84/, '0');
  return contact.trim().toLowerCase();
}

// Chỉ hai khóa ổn định khác nhau mới chứng minh chắc chắn đã thay cây.
// Với catalog cũ, thay ảnh cũng đổi dấu nhận diện. Giữ chỗ đến hạn nhưng
// dừng xác nhận khi mất căn cứ đối chiếu.
function replaced(unit, listing) {
  return unit?.length === 32 && !!listing?.unitKey && unit !== listing.unitKey;
}

function migrateHolds(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('requests') WHERE name='holdUnit'").get()) {
      db.exec(`
        ALTER TABLE requests ADD COLUMN holdUnit TEXT;
        ALTER TABLE awaitingCatalog ADD COLUMN holdUnit TEXT;
        UPDATE requests SET holdUnit = (
          SELECT identity FROM currentListings WHERE code=requests.code AND firstSeen<=requests.createdAt
        ) WHERE kind='hold' AND ${active};
        UPDATE awaitingCatalog SET holdUnit = (
          SELECT identity FROM currentListings WHERE code=awaitingCatalog.code AND firstSeen<=(
            SELECT max(createdAt) FROM requests
            WHERE kind='hold' AND status='completed' AND code=awaitingCatalog.code
          )
        );
        DROP INDEX IF EXISTS oneHold;
      `);
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS oneHold ON requests(code,holdUnit)
      WHERE kind='hold' AND ${active}`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

class RequestStore {
  constructor(dataDir, catalog, now) {
    this.catalog = catalog;
    this.now = now;
    this.db = new DatabaseSync(path.join(dataDir, 'showroom.sqlite'));
    this.db.exec(`
      PRAGMA busy_timeout=1500;
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY, requestHash TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
        tokenHash TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL,
        name TEXT NOT NULL, contact TEXT NOT NULL, contactKey TEXT NOT NULL, message TEXT NOT NULL,
        budget INTEGER, asking INTEGER, appointment TEXT NOT NULL, search TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new', reply TEXT NOT NULL DEFAULT '', photoCount INTEGER NOT NULL,
        createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, expiresAt INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS recent ON requests(createdAt DESC);
      CREATE INDEX IF NOT EXISTS expiry ON requests(expiresAt) WHERE expiresAt IS NOT NULL;
      CREATE INDEX IF NOT EXISTS perContact ON requests(contactKey, createdAt);
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, photo BLOB NOT NULL, PRIMARY KEY(id, position)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS holdReceipts (
        request TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        name TEXT NOT NULL, price INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS awaitingCatalog (code TEXT PRIMARY KEY) STRICT;
    `);
    this.signals = new Signals(this.db);
    migrateHolds(this.db);
    this.cleanup();
  }

  // Lấy giờ, đọc bản catalog hiện hành, thu hồi lượt hết hạn và ghi lượt mới
  // trong cùng khóa ghi. Không giữ khóa trong lúc nhận mạng hoặc nén ảnh.
  transaction(callback) {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const at = this.now();
      const snapshot = this.catalog();
      const available = snapshot?.available;
      db.prepare(`UPDATE requests SET status='expired', updatedAt=max(updatedAt+1, ?)
        WHERE expiresAt <= ? AND status IN ('new','reviewing','confirmed')`).run(at, at);
      if (available) {
        if (snapshot !== this.observed) this.signals.observe(available, at);
        const pending = db.prepare(`SELECT id, code, holdUnit FROM requests
          WHERE kind='hold' AND status IN ('new','reviewing')`).all();
        for (const row of pending) {
          if (!available.has(row.code) || replaced(row.holdUnit, available.get(row.code))) {
            db.prepare(`UPDATE requests SET status='expired', expiresAt=?, updatedAt=max(updatedAt+1, ?) WHERE id=?`)
              .run(at, at, row.id);
          }
        }
        // Sau khi ghi hoàn tất, tránh cho giữ lại khi catalog chưa kịp bỏ mã đã bán.
        for (const { code, holdUnit } of db.prepare('SELECT code, holdUnit FROM awaitingCatalog').all()) {
          if (!available.has(code) || replaced(holdUnit, available.get(code))) {
            db.prepare('DELETE FROM awaitingCatalog WHERE code=?').run(code);
          }
        }
      }
      const result = callback(at, available, snapshot?.references);
      db.exec('COMMIT');
      this.observed = snapshot;
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  observeCatalog() {
    if (this.observed !== this.catalog()) this.transaction(() => {});
  }

  history(code, unit) {
    const data = this.transaction((at, available) => {
      if (unit && available?.has(code) && available.get(code).unitKey !== unit) {
        throw new HttpError(409, 'Mã này đã đổi cây. Hãy tải lại trang.');
      }
      return this.signals.history(code, available, at);
    });
    if (!data) throw new HttpError(404, 'Sản phẩm hiện không có trong kho.');
    return data;
  }

  cleanup() {
    this.transaction(at => {
      this.signals.purge(at);
      this.db.prepare(`UPDATE requests SET status='expired', updatedAt=?
        WHERE updatedAt <= ? AND status IN ('new','reviewing','confirmed')`).run(at, at - 180 * day);
      this.db.prepare(`DELETE FROM requests WHERE updatedAt <= ?
        AND status IN ('expired','completed','cancelled')`).run(at - 90 * day);
    });
  }

  held(available) {
    const rows = this.db.prepare(`SELECT code, holdUnit FROM requests WHERE kind='hold' AND ` + active +
      ' UNION SELECT code, holdUnit FROM awaitingCatalog ORDER BY code').all();
    const codes = new Set();
    for (const {code, holdUnit} of rows) {
      if (!available || (available.has(code) && !replaced(holdUnit, available.get(code)))) codes.add(code);
    }
    return [...codes];
  }

  status() {
    return this.transaction((at, available) => {
      if (!available) throw new HttpError(503, 'Kho đang cập nhật. Hãy thử lại sau ít phút.');
      return { ok: true, held: this.held(available) };
    });
  }

  create(requestId, data, photos, originals) {
    const requestHash = hash(requestId);
    const fingerprint = hash(JSON.stringify([data, originals.map(hash)]));
    const key = contactKey(data.contact);
    return this.transaction((at, available, references) => {
      const prior = this.db.prepare('SELECT ' + fields + ', fingerprint FROM requests WHERE requestHash=?').get(requestHash);
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'Mã gửi đã dùng cho nội dung khác.');
        return { created: false, body: { ...publicStatus(prior), token: trackingToken(requestId, prior.id) } };
      }
      if (data.appointment && Date.parse(data.appointment) <= at) {
        throw new HttpError(400, 'Hãy chọn giờ hẹn ở tương lai.');
      }
      let holdUnit = null;
      if (data.kind === 'hold') {
        if (!available) throw new HttpError(503, 'Chưa kiểm tra được kho để giữ hàng.');
        if (!available.has(data.code)) throw new HttpError(409, 'Cây này đã bán hoặc ngừng bán.');
        const listing = available.get(data.code);
        if (data.expectedUnit !== undefined && data.expectedUnit !== listing.unitKey) {
          throw new HttpError(409, 'Mã này đã đổi cây. Hãy tải lại trước khi giữ.');
        }
        if (data.expectedPrice !== undefined && data.expectedPrice !== listing.displayPrice) {
          throw new HttpError(409, 'Giá cây vừa thay đổi. Hãy tải lại trước khi giữ.');
        }
        holdUnit = listing.unitKey || listing.identity;
        if (this.held(available).includes(data.code)) throw new HttpError(409, 'Cây này đã có người giữ.');
      }
      const { count } = this.db.prepare('SELECT count(*) count FROM requests WHERE contactKey=? AND createdAt>?')
        .get(key, at - 600_000);
      if (count >= 8) throw new HttpError(429, 'Đã nhận nhiều yêu cầu. Hãy thử lại sau 10 phút.');
      const id = randomUUID();
      const token = trackingToken(requestId, id);
      const search = strip([data.code, data.name, data.contact, data.message].join(' '));
      const expiry = data.kind === 'hold' ? at + 30 * 60_000 : null;
      this.db.prepare(`INSERT INTO requests (id,requestHash,fingerprint,tokenHash,kind,code,name,contact,
        contactKey,message,budget,asking,appointment,search,photoCount,createdAt,updatedAt,expiresAt,holdUnit)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, requestHash, fingerprint, hash(token), data.kind, data.code, data.name, data.contact,
          key, data.message, data.budget, data.asking, data.appointment, search, photos.length, at, at, expiry, holdUnit);
      if (data.kind === 'hold') {
        const { name, displayPrice } = available.get(data.code);
        this.db.prepare('INSERT INTO holdReceipts VALUES (?,?,?)').run(id, name, displayPrice);
      }
      if (data.kind === 'alert') this.signals.watch(id, data, available, this.held(available));
      if (data.kind === 'hunt') this.signals.rememberReference(id, data, references);
      for (const [i, photo] of photos.entries()) {
        this.db.prepare('INSERT INTO photos VALUES (?,?,?)').run(id, i, photo);
      }
      return { created: true, body: { ...publicStatus(this.get(id)), token } };
    });
  }

  withMatches(row, available, result) {
    if (row.kind !== 'hunt' && row.kind !== 'alert') return result;
    const matches = this.signals.matches(row, available, this.held(available));
    return matches.length ? { ...result, matches } : result;
  }

  // Chỉ trả dữ liệu lúc giữ cho Radar, tránh gán giá mới cho yêu cầu cũ.
  adminDetail(row, available) {
    if (row.kind !== 'hold') return this.withMatches(row, available, row);
    const receipt = this.db.prepare(`SELECT h.name,h.price,r.holdUnit
      FROM holdReceipts h JOIN requests r ON r.id=h.request WHERE h.request=?`).get(row.id);
    if (!receipt) return { ...row, hold: { state:'unknown' } };
    const { name, price, holdUnit } = receipt;
    const current = available?.get(row.code);
    const hold = { name, price, state:'unknown' };
    if (available && !current) hold.state = 'removed';
    if (replaced(holdUnit, current)) hold.state = 'replaced';
    if (current && holdUnit === current.identity) {
      hold.state = 'same';
      hold.currentPrice = current.displayPrice;
    }
    return { ...row, hold };
  }

  detail(id) {
    return this.transaction((at, available) => this.adminDetail(this.get(id), available));
  }

  track(token, cancel = false) {
    return this.transaction((at, available) => {
      const row = this.db.prepare('SELECT ' + fields + ' FROM requests WHERE tokenHash=?').get(hash(token));
      if (!row) throw missing();
      if (!cancel || row.status === 'cancelled') return this.withMatches(row, available, publicStatus(row));
      const subscribed = row.status === 'confirmed' && ['alert', 'hunt'].includes(row.kind);
      if (!subscribed && !['new', 'reviewing'].includes(row.status)) {
        throw new HttpError(409, 'Hãy liên hệ LC Cues để thay đổi yêu cầu đã chốt.');
      }
      this.db.prepare(`UPDATE requests SET status='cancelled', updatedAt=max(updatedAt+1, ?),
        expiresAt=NULL WHERE id=?`).run(at, row.id);
      return publicStatus(this.get(row.id));
    });
  }

  get(id) {
    const row = this.db.prepare('SELECT ' + fields + ' FROM requests WHERE id=?').get(id);
    if (!row) throw missing();
    return row;
  }

  photo(id, position) {
    const row = this.db.prepare('SELECT photo FROM photos WHERE id=? AND position=?').get(id, position);
    if (!row) throw new HttpError(404, 'Không tìm thấy ảnh.');
    return row.photo;
  }

  list({ kind, status, code, query, limit, offset }) {
    const conditions = [], args = [];
    if (status === 'active') conditions.push(active);
    for (const [key, value] of Object.entries({ kind, status: status === 'active' ? '' : status, code })) {
      if (!value) continue;
      conditions.push(key + '=?');
      args.push(value);
    }
    if (query) {
      conditions.push('instr(search, ?) > 0');
      args.push(strip(query));
    }
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    const { total } = this.db.prepare('SELECT count(*) total FROM requests' + where).get(...args);
    const items = this.db.prepare('SELECT ' + fields + ' FROM requests' + where +
      ' ORDER BY createdAt DESC, rowid DESC LIMIT ? OFFSET ?').all(...args, limit, offset);
    return { items, total, limit, offset };
  }

  update(id, input) {
    return this.transaction((at, available) => {
      const row = this.get(id);
      if (input.updatedAt !== undefined && input.updatedAt !== row.updatedAt) {
        throw new HttpError(409, 'Yêu cầu vừa thay đổi. Hãy tải lại trước khi sửa.');
      }
      const status = input.status ?? row.status;
      const reply = input.reply ?? row.reply;
      if (row.status === status && row.reply === reply) return this.adminDetail(row, available);
      if (status !== row.status && !transitions[row.status].includes(status)) {
        throw new HttpError(409, 'Không thể chuyển sang trạng thái này. Hãy tải lại yêu cầu.');
      }
      let expiresAt = row.expiresAt;
      if (row.kind === 'hold' && row.status !== status) {
        const { holdUnit } = this.db.prepare('SELECT holdUnit FROM requests WHERE id=?').get(id);
        const listing = available?.get(row.code);
        const needsCheck = row.status !== 'shipping' && status !== 'cancelled';
        if (needsCheck) {
          if (!available) throw new HttpError(503, 'Chưa kiểm tra được kho để xác nhận.');
          if (!listing && row.status !== 'confirmed') throw new HttpError(409, 'Mã đã ngừng bán.');
          if (!holdUnit || (listing && holdUnit !== (listing.unitKey || listing.identity))) {
            throw new HttpError(409, 'Chưa khớp đúng cây được giữ. Hãy kiểm tra lại yêu cầu.');
          }
        }
        if (status === 'confirmed') {
          expiresAt = at + day;
        }
        if (['shipping', 'completed', 'cancelled'].includes(status)) expiresAt = null;
        if (status === 'completed' && (!available || (listing && !replaced(holdUnit,listing)))) {
          this.db.prepare('INSERT OR IGNORE INTO awaitingCatalog (code,holdUnit) VALUES (?,?)').run(row.code,holdUnit);
        }
      }
      this.db.prepare(`UPDATE requests SET status=?, reply=?, updatedAt=max(updatedAt+1, ?),
        expiresAt=? WHERE id=?`).run(status, reply, at, expiresAt, id);
      return this.adminDetail(this.get(id), available);
    });
  }

  remove(id) {
    return this.transaction(() => {
      if (transitions[this.get(id).status].length) {
        throw new HttpError(409, 'Hãy kết thúc yêu cầu trước khi xóa.');
      }
      this.db.prepare('DELETE FROM requests WHERE id=?').run(id);
      return { ok: true };
    });
  }

  stats(available) {
    const byKind = {}, byStatus = {};
    let total = 0, open = 0;
    for (const { kind, status, count } of this.db.prepare(
      'SELECT kind,status,count(*) count FROM requests GROUP BY kind,status').all()) {
      byKind[kind] = (byKind[kind] || 0) + count;
      byStatus[status] = (byStatus[status] || 0) + count;
      total += count;
      if (transitions[status].length) open += count;
    }
    const demand = this.db.prepare(`SELECT code, count(DISTINCT contactKey) count,
      min(budget) minBudget, max(budget) maxBudget FROM requests
      WHERE kind IN ('hunt','alert') AND code<>'' AND ` + active + `
      GROUP BY code ORDER BY count DESC, code LIMIT 30`).all();
    const held = this.held(available);
    const { summarizeDemand } = require('./demand');
    // Đổi bộ lọc hay phân trang không cần phân tích lại lời nhắn. Hai chỉ số
    // bao gồm cả ghi cục bộ lẫn thay đổi từ tiến trình khác cùng dùng SQLite.
    const { revision } = this.db.prepare(
      "SELECT total_changes() || ':' || data_version AS revision FROM pragma_data_version"
    ).get();
    const cache = this.demandCache;
    if (!cache || cache.revision !== revision || cache.catalog !== available) {
      this.demandCache = { catalog:available, revision, report:summarizeDemand(this.db,available,held) };
    }
    return { total, active: open, held: held.length, byKind, byStatus, demand, overview:this.demandCache.report };
  }

  close() {
    this.db.close();
  }
}

module.exports = { RequestStore };
