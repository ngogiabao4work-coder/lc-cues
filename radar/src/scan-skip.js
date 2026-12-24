'use strict';
/* Nhóm mà TỪNG acc vào không đọc được bài nào, thường do acc chưa vào nhóm hoặc đang chờ duyệt.
   3 lần liền đọc 0 bài thì acc đó nghỉ nhóm này 7 ngày. Đọc được một bài là xoá đếm.
   Nhưng khi acc vào nhóm nào cũng đọc 0 bài thì lỗi nằm ở acc hoặc ở Facebook, không phải ở nhóm: không bỏ nhóm nào, chỉ báo. */
const SKIP_AFTER = 3, SKIP_DAYS = 7, BLIND = 8, DAY = 86400e3;

function tables(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS scan_skip (acc TEXT, gid TEXT, name TEXT DEFAULT '', zeros INTEGER DEFAULT 0, until INTEGER DEFAULT 0, PRIMARY KEY (acc, gid));
    CREATE TABLE IF NOT EXISTS scan_seen (acc TEXT, gid TEXT, t INTEGER, posts INTEGER, PRIMARY KEY (acc, gid))`);
}
function skippedGroups(db, acc, now = Date.now()) {
  try { tables(db.db); return new Set(db.db.prepare('SELECT gid FROM scan_skip WHERE acc = ? AND until > ?').all(acc, now).map(r => r.gid)); }
  catch { return new Set(); }
}
/* Số nhóm vào liên tiếp mà không đọc được gì, tính trong 24 giờ qua. Từ BLIND nhóm trở lên là acc đang không đọc được. */
function blindRun(db, acc, now = Date.now()) {
  tables(db.db);
  const rows = db.db.prepare('SELECT posts FROM scan_seen WHERE acc = ? AND t > ? ORDER BY t DESC LIMIT 60').all(acc, now - DAY), i = rows.findIndex(r => r.posts > 0);
  return i < 0 ? rows.length : i;
}
// Danh sách ít hơn 8 nhóm thì "nhóm nào cũng 0 bài" nghĩa là hết cả danh sách.
function enough(x) { const n = x.prepare("SELECT COUNT(*) n FROM groups WHERE active = 1 AND COALESCE(removed, '') = ''").get().n; return n >= 4 ? Math.min(BLIND, n) : BLIND; }
/* Trả về 'skip' khi vừa cho nghỉ nhóm này, 'blind' khi acc không đọc được nhóm nào, '' khi bình thường. */
function noteRead(db, acc, gid, name, read, now = Date.now()) {
  const x = db.db; tables(x);
  x.prepare('INSERT INTO scan_seen (acc, gid, t, posts) VALUES (?, ?, ?, ?) ON CONFLICT(acc, gid) DO UPDATE SET t = excluded.t, posts = excluded.posts').run(acc, gid, now, read);
  if (read > 0) { x.prepare('DELETE FROM scan_skip WHERE acc = ? AND gid = ?').run(acc, gid); return ''; }
  if (blindRun(db, acc, now) >= enough(x)) { release(db, acc); return 'blind'; }
  const row = x.prepare('SELECT zeros, until FROM scan_skip WHERE acc = ? AND gid = ?').get(acc, gid);
  const zeros = (row && row.until <= now && row.until ? 0 : (row ? row.zeros : 0)) + 1;
  const until = zeros >= SKIP_AFTER ? now + SKIP_DAYS * DAY : 0;
  x.prepare('INSERT INTO scan_skip (acc, gid, name, zeros, until) VALUES (?, ?, ?, ?, ?) ON CONFLICT(acc, gid) DO UPDATE SET name = excluded.name, zeros = excluded.zeros, until = excluded.until').run(acc, gid, name || '', until ? 0 : zeros, until);
  return until ? 'skip' : '';
}
/* Bỏ các lần đếm cộng oan trong lúc acc không đọc được: từ sau lần cuối đọc được bài. */
function release(db, acc) { return db.db.prepare('DELETE FROM scan_skip WHERE acc = ? AND gid IN (SELECT gid FROM scan_seen WHERE acc = ? AND posts = 0)').run(acc, acc).changes; }
/* Đầu vòng quét: mọi nhóm đều đang nghỉ thì thử lại hết, thay vì quét 0 nhóm suốt 7 ngày. */
function usable(db, acc, groups, now = Date.now()) {
  const skip = skippedGroups(db, acc, now);
  if (!groups.length || groups.some(g => !skip.has(g.id))) return { skip, retried: 0 };
  db.db.prepare('DELETE FROM scan_skip WHERE acc = ?').run(acc);
  return { skip: new Set(), retried: skip.size };
}
module.exports = { SKIP_AFTER, SKIP_DAYS, BLIND, skippedGroups, noteRead, blindRun, usable };
