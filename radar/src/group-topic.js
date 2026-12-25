'use strict';
/* NHÓM CÓ THẬT SỰ NÓI VỀ GẬY BI-A KHÔNG.
   "Pass đôi giày size 44" cũng là bài bán, nên đếm bài mua bán thôi thì nhóm bán giày vẫn được điểm cao.
   Ở đây đọc chữ trong bài: nhóm gậy thật có từ khoảng 1/3 số bài trở lên nhắc tới gậy, nhóm lạc đề gần như không có. */
const C = require('./core');
const DAY = 86400e3;
const REASON = 'Tự loại: không nói về gậy bi-a';
const KEEP = 0.15, ADD = 0.25;   // dưới 15% thì loại nhóm đang quét · từ 25% mới tự thêm nhóm mới
const ENOUGH = 30, SAMPLE = 60, NEW_DAYS = 30;

const prodOf = r => ({ brand: r.brand, model: r.model, type: r.ptype });
const about = r => C.cueRelevant(r.text, prodOf(r));
const offTopic = (db, gid) => !!db.db.prepare('SELECT 1 FROM groups WHERE id = ? AND removed = ?').get(String(gid), REASON);
/* Nhóm trong danh sách thì tin là bài gậy. Nhóm lạ, hoặc đã loại vì lạc đề, thì từng bài phải nhắc tới gậy. */
const trusted = (db, gid) => !!(gid && db.groupName(gid)) && !offTopic(db, gid);

/* Nhóm lạ Trang chủ gặp: đủ bài mua bán nhắc tới gậy, và số đó không quá ít so với bài rác cùng nhóm. */
function candidates(db, days, minPosts, now = Date.now()) {
  const by = new Map();
  for (const r of db.db.prepare(`SELECT groupId id, groupName name, text, brand, model, ptype, intent FROM posts WHERE groupId != '' AND dupOf IS NULL AND capturedAt > ?
    AND (intent IN ('MUA','BAN') OR (intent = 'OFF' AND off = 'ngoai')) AND groupId NOT IN (SELECT id FROM groups)`).iterate(now - days * DAY)) {
    const g = by.get(r.id) || { id: r.id, name: '', all: 0, cue: 0 };
    if (r.name > g.name) g.name = r.name;
    g.all++; if (r.intent !== 'OFF' && about(r)) g.cue++;
    by.set(r.id, g);
  }
  return [...by.values()].filter(g => g.cue >= minPosts && g.cue / g.all >= ADD);
}

/* Ẩn bài mua bán không có dấu hiệu gậy rõ ràng. Bài em tự sửa nhãn hay đã nhắn khách thì để nguyên. */
function hide(db, gid) {
  const put = db.db.prepare(`UPDATE posts SET intent = 'OFF', off = 'ngoai', confidence = 0.8, evidence = ? WHERE id = ?`);
  const why = JSON.stringify(['nhóm không nói về gậy bi-a']);
  let n = 0;
  for (const r of db.db.prepare(`SELECT id, text, brand, model, ptype FROM posts WHERE groupId = ? AND own = 0 AND COALESCE(source, '') != 'em_sua'
    AND COALESCE(status, '') IN ('', 'xoa') AND intent NOT IN ('OFF','SKIP')`).all(gid)) {
    const q = C.cueScore(r.text, prodOf(r));
    if (!(q.ok && q.S)) n += Number(put.run(why, r.id).changes);
  }
  return n;
}

/* Loại nhóm mới vào danh sách mà đọc ra toàn chuyện khác, và ẩn bài nó kéo về. Chỉ xét nhóm thêm trong 30 ngày cho nhẹ máy. */
function sweep(db, now = Date.now()) {
  const pick = db.db.prepare(`SELECT text, brand, model, ptype FROM posts WHERE groupId = ? AND capturedAt > ? AND dupOf IS NULL AND own = 0
    AND intent IN ('MUA','BAN','KHAC') ORDER BY capturedAt DESC LIMIT ${SAMPLE}`);
  const out = db.db.prepare(`SELECT id FROM groups WHERE active = 1 AND COALESCE(removed, '') = '' AND addedAt > ?`).all(now - NEW_DAYS * DAY)
    .filter(g => { const posts = pick.all(g.id, now - 14 * DAY); return posts.length >= ENOUGH && posts.filter(about).length / posts.length < KEEP; });
  if (!out.length) return { groups: 0, posts: 0 };
  return db.writeBatch(() => {
    db.removeGroups(out.map(g => g.id), REASON);
    const posts = out.reduce((n, g) => n + hide(db, g.id), 0);
    db.log('info', `Ẩn ${posts} bài của ${out.length} nhóm không nói về gậy bi-a: ${out.map(g => g.id).join(', ')}`);
    return { groups: out.length, posts };
  });
}
module.exports = { REASON, trusted, candidates, sweep };
