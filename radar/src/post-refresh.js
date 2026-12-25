'use strict';
/* Bài trong kho phải theo kịp bài trên Facebook: chủ bài sửa thành "đã bán", đổi giá, hay đăng lại bài cũ.
   Ngày thấy lần đầu nằm riêng ở cột firstPosted, còn link và ngày đăng luôn là của bài mới nhất. */
const C = require('./core');
const Topic = require('./group-topic');
const DAY = 86400e3, RULES = 1;   // tăng số này khi đổi luật đọc bài để đọc lại bài 30 ngày gần đây
const BLACK_WHY = 'Đăng giải đấu';
const real = akey => !!akey && akey !== 'name:' && !akey.startsWith('anon:');

/* Chữ mới khác hẳn chữ đã lưu? Bài chưa bấm "Xem thêm" chỉ là phần đầu của bài cũ nên không tính là sửa. */
function changed(old, text, cut) {
  const a = C.textKey(old), b = C.textKey(text).replace(/(?:xemthem|seemore)$/, '');
  if (!b || a === b) return false;
  return !(a.startsWith(b) && (cut || b.length >= 60 && a.length - b.length > 20));
}
function reading(db, r, text, groupName) {
  const prod = C.extractProduct(text, db.cdict());
  let c = C.classify(text, Number(r.images) || 0, prod);
  if (!['OFF', 'SKIP'].includes(c.intent) && !Topic.trusted(db, r.groupId) && !C.cueRelevant(text, prod))
    c = { intent: 'OFF', confidence: 0.8, evidence: ['trang cá nhân: không nói về gậy bi-a'], sold: false, off: 'ngoai' };
  return { c, prod, price: C.postPrice(c.intent, text), region: C.extractRegion(text, groupName || '') };
}
/* Đọc lại một bài theo chữ mới. Nhãn em tự sửa thì giữ, chỉ cập nhật chữ, giá và đã bán. */
function rewrite(db, r, text) {
  const { c, prod, price, region } = reading(db, r, text, r.groupName), mine = r.source === 'em_sua';
  db.db.prepare(`UPDATE posts SET text = ?, price = ?, priceRaw = ?, sold = ?, product = ?, ptype = ?, brand = ?, model = ?, region = ?${mine ? '' : ", intent = ?, confidence = ?, evidence = ?, off = ?, source = 'rule', aiTried = 0"} WHERE id = ?`)
    .run(text, price.value, price.raw, c.sold ? 1 : 0, prod.name, prod.type, prod.brand, prod.model, region, ...(mine ? [] : [c.intent, c.confidence, JSON.stringify(c.evidence), c.off || '']), r.id);
  db._sh?.delete(r.id); db._dw?.delete(r.id);
  const meta = db._di?.meta.get(r.id); if (meta) Object.assign(meta, { text, product: prod.name || '', brand: prod.brand || '', model: prod.model || '', ptype: prod.type || '' });
  return c;
}
const row = (db, id) => db.db.prepare('SELECT id, text, images, source, groupId, groupName, link, own, off, akey, capturedAt, postedApprox, firstPosted FROM posts WHERE id = ?').get(id);

/* Gặp lại đúng bài đã lưu. */
function known(db, id, p) {
  const r = row(db, id);
  if (!r || r.off === 'blacklist' || !changed(r.text, p.text, p.cut)) return false;
  rewrite(db, r, p.text);
  return true;
}
/* Cùng người đăng lại món cũ: mở đúng bài mới, xếp theo ngày mới. Bài gốc chưa có link thì mượn link của bản sao. */
function repost(db, id, p, akey) {
  const r = row(db, id);
  if (!r || r.own) return;
  const at = p.postedApprox || 0, was = r.postedApprox || r.capturedAt || 0;
  if (real(akey) && r.akey === akey && p.link && at > was + 60e3) {
    db.db.prepare('UPDATE posts SET link = ?, linkHow = ?, groupId = ?, groupName = ?, postedApprox = ?, firstPosted = CASE WHEN firstPosted > 0 THEN firstPosted ELSE ? END WHERE id = ?')
      .run(p.link, p.linkHow || '', p.groupId || r.groupId || '', p.groupName || r.groupName || '', at, was, id);
    if (changed(r.text, p.text, p.cut)) rewrite(db, { ...r, groupId: p.groupId || r.groupId, groupName: p.groupName || r.groupName }, p.text);
  } else if (!r.link && p.link) db.db.prepare('UPDATE posts SET link = ?, linkHow = ? WHERE id = ?').run(p.link, p.linkHow || '', id);
}
/* Chỉ tự chặn người ĐĂNG GIẢI. Người đã nằm trong danh sách nào (tin cậy, dealer, chặn) thì giữ nguyên lựa chọn của em. */
function blockOrganizer(db, cls, akey, name, own) {
  if (cls.off !== 'giai' || !cls.event || own || !real(akey)) return;
  if (!db.db.prepare('SELECT 1 FROM authors WHERE akey = ?').get(akey)) db.setAuthor(akey, 'black', name, BLACK_WHY);
}

/* Đọc lại bài 30 ngày theo luật mới, chạy nền từng lô nhỏ. Gỡ người bị chặn oan trước để bài của họ hiện lại. */
function* steps(db, days = 30, now = Date.now()) {
  const x = db.db, result = { freed: 0, posts: 0, buyers: 0 };
  const AKEY = "COALESCE(akey, '')";
  for (const a of x.prepare('SELECT akey, name FROM authors WHERE list = ? AND reason = ?').all('black', BLACK_WHY)) {
    const posts = x.prepare(`SELECT text, images FROM posts WHERE ${AKEY} = ? ORDER BY capturedAt DESC LIMIT 30`).all(a.akey);
    if (!posts.length || posts.some(p => { const c = C.classify(p.text, Number(p.images) || 0, C.extractProduct(p.text, db.cdict())); return c.off === 'giai'; })) { yield; continue; }
    db.setAuthor(a.akey, ''); result.freed++;
    yield;
  }
  const black = db.authorList('black'), last = x.prepare('SELECT MAX(rowid) n FROM posts').get().n || 0;
  const page = x.prepare(`SELECT rowid n, id, text, images, source, groupId, groupName, link, own, off, akey, intent, sold, price, capturedAt FROM posts
    WHERE rowid < ? AND capturedAt > ? AND source = 'rule' ORDER BY rowid DESC LIMIT 60`);
  const put = x.prepare(`UPDATE posts SET intent = ?, confidence = ?, evidence = ?, off = ?, sold = ?, price = ?, priceRaw = ? WHERE id = ?`);
  for (let at = last + 1; ;) {
    const rows = page.all(at, now - days * DAY);
    if (!rows.length) break;
    x.exec('BEGIN');
    try {
      for (const r of rows) {
        if (r.off === 'blacklist' && black.has(r.akey)) continue;
        const { c, price } = reading(db, r, r.text, r.groupName);
        if (c.intent === r.intent && !!c.sold === !!r.sold && price.value === r.price && (c.off || '') === (r.off || '')) continue;
        put.run(c.intent, c.confidence, JSON.stringify(c.evidence), c.off || '', c.sold ? 1 : 0, price.value, price.raw, r.id);
        result.posts++; if (c.intent === 'MUA' && r.intent !== 'MUA') result.buyers++;
      }
      x.exec('COMMIT');
    } catch (e) { x.exec('ROLLBACK'); throw e; }
    at = rows.at(-1).n;
    yield;
  }
  return result;
}
async function reread(db, pause = () => new Promise(done => setImmediate(done))) {
  if ((Number(db.getSettings().readRules) || 0) >= RULES) return null;
  const run = steps(db);
  for (;;) {
    const step = run.next();
    if (!step.done) { await pause(); continue; }
    const s = db.getSettings();
    db.saveSettings({ readRules: RULES, ...(Number(s.cleanDays) === 30 && { cleanDays: 7 }) });   // bài trùng trước giờ vẫn xoá sau 7 ngày dù ô này ghi 30
    db._di = db._sh = null;
    const r = step.value;
    if (r.posts || r.freed) db.log('info', `Đọc lại bài 30 ngày theo luật mới: ${r.posts} bài đổi, thêm ${r.buyers} bài cần mua, gỡ chặn ${r.freed} người bị nhận nhầm là đăng giải đấu`);
    return r;
  }
}
module.exports = { known, repost, blockOrganizer, reread, steps, changed };
