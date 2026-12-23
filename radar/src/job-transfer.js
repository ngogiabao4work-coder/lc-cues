'use strict';
/* Chuyển bài sang tài khoản đăng khác. Chỉ đổi các lượt đăng sau này:
   bài đã lên nhóm vẫn được up, trả lời và đối soát bằng tài khoản đã đăng. */
function moveJobs(st, ids, to, guard = () => {}) {
  const fail = message => { throw Object.assign(Error(message), { http: 400 }); };
  if (!st.settings().accs.some(a => a.id === to)) fail('Tài khoản nhận không hợp lệ');
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(id => Number.isSafeInteger(id) && id > 0)) fail('Chọn bài cần chuyển');
  const x = st.x, moved = [], copied = [], skipped = [];
  x.exec('BEGIN IMMEDIATE');
  try {
    for (const id of new Set(ids)) {
      const job = st.job(id);
      let why = '';
      if (!job) why = 'Bài không còn trong danh sách';
      else if (job.acc === to) why = 'Đã ở tài khoản này';
      else if (job.status === 'daban') why = 'Bài đã đóng';
      else if (x.prepare("SELECT 1 FROM prun WHERE jobId = ? AND status IN ('cho', 'dang')").get(id)) why = 'Đang có lượt chạy hoặc chờ chạy';
      else try { guard(id); } catch (e) { why = e.message; }
      if (why) { skipped.push({ id, title: job?.title || '#' + id, why }); continue; }
      const caps = { ...job.captions };
      if (!String(caps[to] || '').trim()) {
        const text = [caps[job.acc], ...Object.values(caps)].find(t => String(t || '').trim());
        if (text) { caps[to] = text; copied.push(id); }
      }
      x.prepare('UPDATE pjob SET acc = ?, caption = ?, captions = ?, updatedAt = MAX(COALESCE(updatedAt, 0) + 1, ?) WHERE id = ?')
        .run(to, caps[to] || '', JSON.stringify(caps), Date.now(), id);
      moved.push(id);
    }
    x.exec('COMMIT');
  } catch (e) { x.exec('ROLLBACK'); throw e; }
  return { moved, copied, skipped };
}
module.exports = { moveJobs };
