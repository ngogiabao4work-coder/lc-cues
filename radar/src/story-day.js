'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const model = require('../public/story-model');

const defaults = [
  { id: 'long', name: 'Bá Long', times: ['08:00','11:10','14:20','18:10','21:10'],
    layouts: ['clean','price','collage','clean','price'] },
  { id: 'eric', name: 'Eric', times: ['08:30','11:40','14:50','18:40','21:40'],
    layouts: ['price','collage','clean','price','clean'] },
];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const error = (message, http = 400) => Object.assign(new Error(message), { http });
const stale = () => error('Lịch hoặc dữ liệu Story đã đổi. Tải lại để xem bản mới trước khi lưu.', 409);

function settings(profile, index) {
  const { id, name, times: initial } = defaults[index];
  if (!profile) return { id, name, min: 5, max: 5, times: initial.slice(), repeatDays: 7, audience: 'friends' };
  const { min, max, times, repeatDays, audience } = profile;
  if (profile.id !== id || !Number.isInteger(min) || !Number.isInteger(max) ||
      min < 0 || min > max || max > 12 || !Number.isInteger(repeatDays) ||
      repeatDays < 1 || repeatDays > 7 || !['friends','public'].includes(audience)) {
    throw error('Kiểm tra số tin, số ngày tránh lặp và người xem của ' + name + '.');
  }
  if (!Array.isArray(times) || times.length !== max || times.some((time, i) =>
    typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || (i > 0 && time <= times[i-1]))) {
    throw error('Giờ của ' + name + ' phải theo thứ tự tăng dần và đủ số tin tối đa.');
  }
  return { id, name, min, max, times, repeatDays, audience };
}

// Chỉ xét các tin đã duyệt của chính hồ sơ này. Lịch thử không phải lịch sử đăng Facebook.
function recentItems(sql, day, profile) {
  const rows = sql.prepare(`SELECT content FROM story_days WHERE source='stock' AND day < ?
    AND day > date(?, '-' || ? || ' days')`).all(day, day, profile.repeatDays);
  const recent = new Set();
  for (const row of rows) {
    const prior = JSON.parse(row.content).find(item => item.id === profile.id);
    for (const slot of prior.slots) if (slot.approved) recent.add(slot.productId);
  }
  return recent;
}

function edit(slot, catalog, known) {
  if (!slot || typeof slot.locked !== 'boolean' || typeof slot.skipped !== 'boolean') {
    throw error('Trạng thái tin không hợp lệ.');
  }
  const { productId, doc, locked, skipped } = slot;
  if (productId === null && doc === null) return { productId, doc, locked, skipped };
  if ((!catalog.has(productId) && !known.has(productId)) || !model.validate(doc)) {
    throw error('Sản phẩm hoặc bố cục tin không hợp lệ.');
  }
  return { productId, doc, locked, skipped };
}

function allocate(profiles, catalog, recent, demo) {
  const uses = new Map();
  function count(id) { uses.set(id, (uses.get(id) || 0) + 1); }
  for (const profile of profiles) {
    for (const slot of profile.slots) if (slot.productId && !slot.skipped) count(slot.productId);
  }
  // Chia luân phiên cả hai hàng đến khi đủ tối thiểu, sau đó mới thêm các giờ tùy chọn.
  const queue = profiles.flatMap((profile, row) => profile.slots.map((slot, i) => ({
    slot, row, i, priority: i < profile.min ? i : 12 + i - profile.min,
  }))).sort((a, b) => a.priority - b.priority);
  const products = [...catalog.values()];
  const optional = queue.filter(entry => entry.priority >= 12).reverse();
  for (const { slot, row, i, priority } of queue) {
    if (slot.productId || slot.skipped || slot.locked) continue;
    let item = products.find(p => !uses.has(p.id) && !recent[row].has(p.id) && recent[1-row].has(p.id));
    item ||= products.find(p => !uses.has(p.id) && !recent[row].has(p.id));
    // Khi tăng mức tối thiểu, chỉ lấy lại gợi ý tự xếp chưa chỉnh, chưa duyệt từ giờ tùy chọn.
    if (!item && priority < 12) {
      const extra = optional.find(({slot: s}) => s.suggested && s.productId && catalog.has(s.productId)
        && !recent[row].has(s.productId) && uses.get(s.productId) === 1);
      if (extra) {
        item = catalog.get(extra.slot.productId);
        uses.delete(item.id);
        extra.slot.productId = extra.slot.doc = null;
      }
    }
    if (!item && demo) item = products.find(p => uses.get(p.id) < 2);
    if (!item) continue;
    const layouts = defaults[row].layouts;
    const doc = model.create(layouts[i % layouts.length], item.photos.length);
    if (uses.has(item.id)) {
      for (const photo of doc.photos) photo.index = (photo.index + 1) % item.photos.length;
    }
    slot.productId = item.id;
    slot.doc = doc;
    slot.suggested = true;
    count(item.id);
  }
  return uses;
}

function review(slot, profile, prev, product, approve) {
  const same = prev?.productId === slot.productId && prev?.time === slot.time &&
    prev?.audience === profile.audience && isDeepStrictEqual(prev?.doc, slot.doc);
  const fingerprint = product ? digest([product.code, product.name, product.price,
    slot.doc.photos.map(p => product.photos[p.index])]) : null;
  const changed = same && prev.fingerprint !== fingerprint;
  slot.fingerprint = fingerprint;
  slot.audience = profile.audience;
  slot.approved = !!product && !slot.skipped && !slot.issue &&
    (approve || (same && !changed && prev.approved));
  if (same && !slot.issue && !slot.approved && !slot.skipped && product) {
    slot.notice = changed ? 'Thông tin hoặc ảnh đã đổi. Xem lại trước khi duyệt.' : prev.notice;
  }
}

function build(sql, day, source, catalog, prior, edits, approveIds = []) {
  const known = new Set(prior.flatMap(profile => profile.slots.map(slot => slot.productId).filter(Boolean)));
  const profiles = defaults.map((def, row) => {
    const input = edits?.[row];
    if (edits && (!input || !Array.isArray(input.slots) || input.slots.length > 12)) {
      throw error('Thiếu danh sách tin của ' + def.name + '.');
    }
    const profile = settings(input || prior[row], row);
    const slots = input?.slots || prior[row]?.slots || [];
    profile.slots = profile.times.map((time, i) => {
      const fields = i < slots.length ? edit(slots[i], catalog, known)
        : { productId: null, doc: null, locked: false, skipped: false };
      const prev = prior[row]?.slots[i];
      const suggested = !!prev?.suggested && !prev.approved && !fields.locked && !fields.skipped &&
        time === prev.time && prev.productId === fields.productId && isDeepStrictEqual(fields.doc, prev.doc);
      return { id: def.id + '-' + (i + 1), time, ...fields, issue: '', notice: '', suggested };
    });
    return profile;
  });
  const recent = profiles.map(profile => source === 'stock' ? recentItems(sql, day, profile) : new Set());
  const uses = allocate(profiles, catalog, recent, source === 'demo');
  const approvals = new Set(approveIds);
  for (const [row, profile] of profiles.entries()) {
    for (const [i, slot] of profile.slots.entries()) {
      const product = catalog.get(slot.productId);
      if (!slot.skipped) {
        if (!slot.productId) {
          if (i < profile.min) slot.issue = 'Thiếu món đủ điều kiện hoặc còn trong thời gian tránh lặp.';
          else slot.notice = 'Chưa đủ món để thêm tin.';
        } else if (!product) slot.issue = 'Món này không còn đủ điều kiện. Hãy đổi món.';
        else if (recent[row].has(slot.productId)) slot.issue = 'Món này đã được duyệt trong thời gian tránh lặp.';
        else if (source === 'stock' && uses.get(slot.productId) > 1) slot.issue = 'Món này trùng với tin khác trong ngày.';
        else if (slot.doc.photos.some(photo => photo.index >= product.photos.length)) slot.issue = 'Thiếu ảnh. Chọn lại góc chụp hoặc bố cục.';
      }
      const selected = approvals.delete(slot.id);
      if (selected && (!product || slot.issue || slot.skipped || edits[row].slots[i]?.productId !== slot.productId)) {
        throw error('Chỉ duyệt được tin đã có ảnh và đủ điều kiện.');
      }
      review(slot, profile, prior[row]?.slots[i], product, selected);
      if (slot.approved) slot.suggested = false;
    }
  }
  if (approvals.size) throw error('Vị trí duyệt tin không hợp lệ.');
  const reserves = [...catalog.keys()].filter(id => !uses.has(id) && recent.every(set => !set.has(id))).slice(0, 2);
  return { profiles, reserves };
}

function write(sql, source, day, version, profiles) {
  const content = JSON.stringify(profiles);
  const result = version === 0
    ? sql.prepare('INSERT INTO story_days VALUES (?, ?, 1, ?) ON CONFLICT DO NOTHING').run(source, day, content)
    : sql.prepare(`UPDATE story_days SET version = version + 1, content = ?
        WHERE source = ? AND day = ? AND version = ?`).run(content, source, day, version);
  if (!result.changes) throw stale();
  return version + 1;
}

function schedule(sql, source, products, body) {
  if (!['demo','stock'].includes(source)) throw error('Nguồn ảnh không hợp lệ.');
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const catalog = new Map(products.map(p => [p.id, p]));
  const revision = digest([source, products]);
  sql.exec(`CREATE TABLE IF NOT EXISTS story_days (
    source TEXT NOT NULL, day TEXT NOT NULL, version INTEGER NOT NULL, content TEXT NOT NULL,
    PRIMARY KEY (source, day)
  ) STRICT`);
  const row = sql.prepare('SELECT * FROM story_days WHERE source = ? AND day <= ? ORDER BY day DESC LIMIT 1').get(source, day);
  const prior = row ? JSON.parse(row.content) : [];
  const today = row?.day === day;
  let version = today ? row.version : 0;
  if (!today) for (const profile of prior) profile.slots = [];
  // Mất điều kiện dù chỉ một lần cũng thu hồi duyệt, kể cả khi giá cũ xuất hiện lại sau đó.
  let result = build(sql, day, source, catalog, prior);
  if (!today || !isDeepStrictEqual(result.profiles, prior)) {
    version = write(sql, source, day, version, result.profiles);
  }
  if (body !== undefined) {
    if (body.day !== day || body.version !== version || body.revision !== revision) throw stale();
    if (!Array.isArray(body.profiles) || body.profiles.length !== 2 ||
        (body.approveIds !== undefined && !Array.isArray(body.approveIds))) {
      throw error('Dữ liệu lịch Story không hợp lệ.');
    }
    result = build(sql, day, source, catalog, result.profiles, body.profiles, body.approveIds);
    version = write(sql, source, day, version, result.profiles);
  }
  return { day, version, revision, ...result };
}

function read(sql, source, products) {
  return schedule(sql, source, products);
}

function save(sql, source, products, body) {
  if (!body) throw error('Thiếu dữ liệu lịch Story.');
  return schedule(sql, source, products, body);
}

module.exports = { read, save };
