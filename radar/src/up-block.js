'use strict';
/* Không có ô bình luận thì ngưng up, riêng từng acc:
   · 2 bài khác nhau liên tiếp không có ô → ngưng cả nhóm 5 ngày
   · cùng một bài 2 lần không có ô (bài bị khoá bình luận) → chỉ thôi up bài đó
   Chỉ tính khi đọc được bài mà chắc chắn không có ô. Vẫn đọc bình luận và trả lời khách như thường. */
const { inPageComments } = require('./comments');

const NO_BOX = 'khong_co_o';   // mã trả về của commentOnPost và sendPublicationComment
const NOTE = 'không có ô bình luận';   // pup.skipNote, post-report.js đếm theo chữ này
const LIMIT = 2, GAP = 30 * 60e3, DAYS = 5, DAY = 86400e3;

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS up_block (acc TEXT, gid TEXT, name TEXT DEFAULT '', misses INTEGER DEFAULT 0, postId INTEGER DEFAULT 0, lastAt INTEGER DEFAULT 0,
      at INTEGER DEFAULT 0, until INTEGER DEFAULT 0, PRIMARY KEY (acc, gid));
    CREATE TABLE IF NOT EXISTS up_block_post (postId INTEGER PRIMARY KEY, misses INTEGER DEFAULT 0, lastAt INTEGER DEFAULT 0)`);
}
/* Mốc hết ngưng của nhóm, 0 = không ngưng. */
const until = (x, acc, gid, now = Date.now()) => x.prepare('SELECT until FROM up_block WHERE acc = ? AND gid = ? AND until > ?').get(acc, gid, now)?.until || 0;
const postStopped = (x, id) => !!x.prepare('SELECT 1 FROM up_block_post WHERE postId = ? AND misses >= ?').get(id, LIMIT);
const blocked = (x, p, now = Date.now()) => postStopped(x, p.id) || until(x, p.acc, p.gid, now) > 0;
/* Bình luận được dưới bài này: nhóm và bài đều đếm lại từ đầu. Bài khác đã thôi up thì vẫn thôi. */
function clear(x, p) {
  x.prepare('DELETE FROM up_block WHERE acc = ? AND gid = ?').run(p.acc, p.gid);
  x.prepare('DELETE FROM up_block_post WHERE postId = ?').run(p.id);
}

/* Ghi một lần bài không có ô. Trả { until: mốc hết ngưng nếu nhóm vừa bị ngưng, stopped: riêng bài này vừa thôi up }. */
function miss(x, p, now = Date.now()) {
  const post = x.prepare('SELECT misses, lastAt FROM up_block_post WHERE postId = ?').get(p.id);
  let stopped = false;
  if (!post || post.misses < LIMIT && now - post.lastAt >= GAP) {
    x.prepare('INSERT INTO up_block_post (postId, misses, lastAt) VALUES (?, 1, ?) ON CONFLICT(postId) DO UPDATE SET misses = misses + 1, lastAt = excluded.lastAt').run(p.id, now);
    stopped = post?.misses === LIMIT - 1;
  }
  const row = x.prepare('SELECT misses, postId, lastAt, until FROM up_block WHERE acc = ? AND gid = ?').get(p.acc, p.gid);
  if (row && (row.until > now || now - row.lastAt < GAP)) return { until: 0, stopped };
  // Một bài bị khoá bình luận chưa nói lên điều gì về nhóm. Nhóm từng bị ngưng thì số đếm còn giữ nên ngưng tiếp ngay.
  if (row && row.misses < LIMIT && row.postId === p.id) return { until: 0, stopped };
  const misses = Math.min(LIMIT, (row?.misses || 0) + 1), end = misses >= LIMIT ? now + DAYS * DAY : 0;
  x.prepare(`INSERT INTO up_block (acc, gid, name, misses, postId, lastAt, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(acc, gid) DO UPDATE SET name = excluded.name, misses = excluded.misses, postId = excluded.postId, lastAt = excluded.lastAt, at = excluded.at, until = excluded.until`)
    .run(p.acc, p.gid, p.groupName || '', misses, p.id, now, end ? now : 0, end);
  return { until: end, stopped };
}
/* Nhóm hoặc bài đang ngưng: bỏ lượt up đã tới giờ để không dồn lại sau. Lượt chưa tới giờ thì tới giờ mới bỏ. Trả true nếu đang ngưng. */
function skipDue(store, p, now = Date.now()) {
  if (!blocked(store.x, p, now)) return false;
  if (!store.skipUp(p.id, NOTE, now)) {   // bài cũ không có lịch từng lượt: tiêu một lượt, không gửi
    store.x.prepare(`UPDATE ppost SET ups = ups + 1, nextUpAt = ? WHERE id = ? AND ups < upsMax AND nextUpAt > 0 AND nextUpAt <= ?
      AND NOT EXISTS (SELECT 1 FROM pup WHERE postId = ppost.id)`).run(now + store.settings().upGap[1] * 3600e3, p.id, now);
  }
  return true;
}

function list(store, now = Date.now()) {
  const s = store.settings();
  return store.x.prepare('SELECT acc, gid, name, until, at FROM up_block WHERE until > ? ORDER BY until, acc, gid').all(now)
    .map(r => ({ acc: r.acc, accName: store.accName(r.acc, s), gid: r.gid, name: r.name || r.gid, url: 'https://www.facebook.com/groups/' + r.gid, until: r.until, at: r.at }));
}
function resume(store, body) {
  const { acc, gid } = body || {};
  if (typeof acc !== 'string' || !acc || typeof gid !== 'string' || !/^[\w.-]{1,120}$/.test(gid)) throw Object.assign(new Error('Chọn tài khoản và nhóm cần up lại.'), { http: 400 });
  store.x.prepare('DELETE FROM up_block_post WHERE postId IN (SELECT id FROM ppost WHERE acc = ? AND gid = ?)').run(acc, gid);
  store.x.prepare('DELETE FROM up_block WHERE acc = ? AND gid = ?').run(acc, gid);
  return { ok: true };
}

/* Chạy trong trang, sau inPageComments. true = bài hiện đủ (thấy nút Thích / Chia sẻ) mà không có chỗ nào để bình luận.
   Thấy bất cứ ô hay nút nào giống chỗ bình luận, hoặc trang còn đang tải, thì trả false. */
function inPageNoBox() {
  const root = document.querySelector('[data-lcr-post]');
  if (!root || document.readyState !== 'complete' || !navigator.onLine) return false;
  let dialog = root.closest('[role="dialog"]');   // Facebook lồng nhiều hộp thoại cho cùng một bài: xét từ hộp ngoài cùng
  for (let up; (up = dialog?.parentElement?.closest('[role="dialog"]'));) dialog = up;
  const label = el => (el.getAttribute('aria-label') || el.getAttribute('aria-placeholder') || el.innerText || '').trim();
  const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const own = el => {   // không thuộc một bình luận hay bài khác
    const a = el.closest('[role="article"]');
    if (!a) return true;
    return !/^(bình luận|comment|phản hồi|reply|trả lời)/i.test((a.getAttribute('aria-label') || '').trim()) && (root.contains(a) || a.contains(root));
  };
  const COMMENT = /^((viết|để lại|thêm|write|leave|add)\s+)?((một|a)\s+)?(bình luận|comment)(?!\p{L})/iu;
  const ACTION = /^(thích|like|gỡ thích|bỏ thích|remove like|unlike|chia sẻ|share)(?!\p{L})/iu;
  const all = selector => [...(dialog || document).querySelectorAll(selector)].filter(own);
  const buttons = all('[role="button"], button');
  if (all('[role="textbox"][contenteditable="true"]').some(el => dialog || !el.closest('[role="dialog"]') || COMMENT.test(label(el)))) return false;
  if (buttons.some(el => COMMENT.test(label(el)))) return false;
  if (all('[role="progressbar"], [aria-busy="true"], [data-visualcompletion="loading-state"]').some(visible)) return false;
  return buttons.some(el => visible(el) && ACTION.test(label(el)));
}
/* Xem hai lần cách nhau vài giây trên trang đang mở, không tải lại. */
async function surelyNoBox(page, publication) {
  try {
    for (let i = 0; i < 2; i++) {
      if (i) await page.waitForTimeout(3000);
      if (!(await page.evaluate(inPageComments, publication)).confirmed || !await page.evaluate(inPageNoBox)) return false;
    }
    return true;
  } catch { return false; }
}

module.exports = { NO_BOX, NOTE, GAP, DAYS, table, until, postStopped, blocked, clear, miss, skipDue, list, resume, surelyNoBox };
