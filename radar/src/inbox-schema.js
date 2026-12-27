'use strict';
/* Bảng và cột của tab Khách. SalesStore chỉ cần bảng (nguồn 'inbox'), PostStore cài thêm cột cho pcmt. */
const { readComment, SURE } = require('./buyer-reply');

function tables(x) {
  x.exec(`
    CREATE TABLE IF NOT EXISTS inbox_msg (id INTEGER PRIMARY KEY AUTOINCREMENT, acc TEXT NOT NULL DEFAULT '', box TEXT NOT NULL,
      name TEXT NOT NULL, personId TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
      itemId TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, answeredAt INTEGER NOT NULL DEFAULT 0, closedAt INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS inbox_msg_person ON inbox_msg (personId);
    CREATE INDEX IF NOT EXISTS inbox_msg_at ON inbox_msg (at);
    CREATE TABLE IF NOT EXISTS inbox_person (key TEXT PRIMARY KEY, itemId TEXT NOT NULL DEFAULT '', nextAt INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '', leadId INTEGER NOT NULL DEFAULT 0, snoozedAt INTEGER NOT NULL DEFAULT 0, updatedAt INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS inbox_link (a TEXT NOT NULL, b TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (a, b));
    CREATE TABLE IF NOT EXISTS inbox_check (acc TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS mess_chat (acc TEXT NOT NULL, tid TEXT NOT NULL, box TEXT NOT NULL, name TEXT NOT NULL, link TEXT NOT NULL,
      text TEXT NOT NULL, unread INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, skip INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (acc, tid));
    CREATE TABLE IF NOT EXISTS mess_acc (acc TEXT PRIMARY KEY, since INTEGER NOT NULL);`);
  // inbox_msg.seenAt: lúc app biết tin (at là giờ khách gửi). mess_chat.mineAt: lần cuối chủ app trả lời trong Messenger.
  for (const [table, column] of [['inbox_msg', 'seenAt'], ['mess_chat', 'mineAt']])
    if (!x.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column)) x.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
}

/* pcmt.closedAt: đã xong, cất khỏi danh sách nhưng vẫn là khách. dismissedAt chỉ còn nghĩa "không phải khách".
   repliedAt: lúc câu được đáp, do trigger ghi nên mọi đường đáp (app, tay, đọc lại bài) đều có. */
function install(store) {
  const x = store.x;
  tables(x);
  if (!x.prepare("SELECT 1 FROM pragma_table_info('pcmt') WHERE name = 'closedAt'").get()) {
    x.exec('BEGIN IMMEDIATE');
    try {
      x.exec(`ALTER TABLE pcmt ADD COLUMN closedAt INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE pcmt ADD COLUMN repliedAt INTEGER NOT NULL DEFAULT 0;`);
      // Trước đây "Xóa hết" được dùng để dọn danh sách: khách thật trong số đó chuyển sang "đã cất". Cột mới xuất hiện cùng giao dịch này nên chỉ chạy một lần.
      const move = x.prepare('UPDATE pcmt SET closedAt = dismissedAt, dismissedAt = 0, handled = 1, replyAt = 0 WHERE id = ?');
      const posts = new Set();
      for (const c of x.prepare("SELECT id, postId, text FROM pcmt WHERE buyer = 1 AND verified = 1 AND facebookId != '' AND dismissedAt > 0").all()) {
        if (readComment(c.text).buyer !== SURE) continue;
        move.run(c.id);
        posts.add(c.postId);
      }
      for (const id of posts) store.updateCommentCounts(id);
      x.exec('COMMIT');
    } catch (e) {
      x.exec('ROLLBACK');
      throw e;
    }
  }
  x.exec(`CREATE TRIGGER IF NOT EXISTS pcmt_replied AFTER UPDATE OF replied ON pcmt WHEN NEW.replied = 1 AND OLD.replied IS NOT 1
    BEGIN UPDATE pcmt SET repliedAt = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE id = NEW.id; END`);
}

module.exports = { tables, install };
