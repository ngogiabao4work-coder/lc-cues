'use strict';
/* ĐỐI SOÁT NỀN: chọn nhóm cần mở tiếp theo cho từng tài khoản và nói thật nó đang chờ gì.
   - Bài gửi đủ 3 tiếng mới tới hạn, nhóm có bài tới hạn lâu nhất được mở trước.
   - Mỗi tài khoản tối đa N nhóm mỗi giờ, hai lần mở cách nhau 8–12 phút.
   Mọi mốc nằm trong ppost và pact nên mở lại app vẫn chạy tiếp đúng chỗ. */
const { REVIEW_WAIT } = require('./publication-review');

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const GAP = [8 * MINUTE, 12 * MINUTE];
const MAX_PER_HOUR = 6;   // nghỉ 8–12 phút thì mỗi giờ cũng chỉ mở được chừng đó
const WAITING = `FROM ppost WHERE acc = ? AND postedAt > ?
  AND (status IN ('cho_duyet', 'khong_ro') OR (status = 'ok' AND COALESCE(link, '') = ''))`;

/* bài tới hạn lâu nhất của tài khoản (kiểm cả nhóm của bài đó) và lúc sớm nhất được mở */
function nextVisit(st, acc, s, now, runner) {
  const p = st.x.prepare(`SELECT id, gid, MAX(nextReviewAt, postedAt + ${REVIEW_WAIT}) dueAt ${WAITING}
    ORDER BY dueAt, postedAt LIMIT 1`).get(acc, now - 7 * DAY);
  if (!p) return null;
  const visits = st.x.prepare("SELECT t FROM pact WHERE acc = ? AND kind = 'review' AND t > ? ORDER BY t DESC").all(acc, now - HOUR);
  const rested = visits.length ? visits[0].t + GAP[0] : 0;
  const underCap = visits.length >= s.reviewPerHour ? visits[s.reviewPerHour - 1].t + HOUR : 0;
  return { id: p.id, gid: p.gid, at: Math.max(p.dueAt, rested, underCap, runner?.nextReview || 0) };
}

const minuteOf = t => new Date(t).getHours() * 60 + new Date(t).getMinutes();
const inWindow = (t, s) => minuteOf(t) >= s.win[0] && minuteOf(t) <= s.win[1];
function opensAt(t, s) {
  if (inWindow(t, s)) return t;
  const d = new Date(t);
  if (minuteOf(t) > s.win[1]) d.setDate(d.getDate() + 1);
  return d.setHours(0, s.win[0], 0, 0);
}
function clock(t, now) {
  const d = new Date(t), pad = n => String(n).padStart(2, '0');
  const day = d.toDateString() === new Date(now).toDateString() ? '' : ` ngày ${d.getDate()}/${d.getMonth() + 1}`;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${day}`;
}

function accountWait(st, r, acc, s, now) {
  if (r?.reviewIds) return 'đang kiểm tra';
  if (st.paused(acc, s)) return 'đang nghỉ tới ' + clock(Number(s.pausedUntil[acc]), now);
  if (r?.hold) return 'đang tạm dừng';
  const job = r?.work || r?.queue[0];
  if (job) return ['run', 'plan'].includes(job.kind) ? 'đang đăng' : 'đang làm việc khác';
  return '';
}

/* một dòng cho thẻ Đối soát lượt gửi */
function statusLine(engine, now = Date.now()) {
  const st = engine.store, s = st.settings(), waits = [], times = [];
  let groups = 0;
  for (const a of s.accs) {
    const n = st.x.prepare(`SELECT COUNT(DISTINCT gid) n ${WAITING}`).get(a.id, now - 7 * DAY).n;
    if (!n) continue;
    groups += n;
    const r = engine.runners[a.id], why = accountWait(st, r, a.id, s, now);
    if (why) waits.push(`${a.name} ${why}`);
    else times.push(nextVisit(st, a.id, s, now, r).at);
  }
  if (!groups) return 'không còn nhóm nào chờ';
  const line = `còn ${groups} nhóm chờ, `;
  if (!s.on) return line + 'đang tắt tự chạy';
  if (engine.draining || engine.updating) return line + 'app đang chờ tắt hoặc khởi động lại';
  if (!inWindow(now, s)) return line + 'đang ngoài giờ, chạy lại lúc ' + clock(opensAt(now, s), now);
  if (!times.length) return line + waits.join(', ');
  const next = opensAt(Math.min(...times), s);
  return line + (next <= now + MINUTE ? 'sắp kiểm tra nhóm kế' : 'lượt kế khoảng ' + clock(next, now));
}

module.exports = { nextVisit, statusLine, GAP, MAX_PER_HOUR };
