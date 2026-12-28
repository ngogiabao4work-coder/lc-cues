'use strict';
/* CHẠY NHẸ LẠI: acc vừa hết nghỉ mà làm ngay như cũ, nhất là up dồn mấy lượt liền, thì Facebook dễ chặn lại.
   Vì vậy 3 ngày đầu chỉ đăng ít và chưa up, chưa bình luận đầu.
   Trả lời khách vẫn chạy. Chỉ đọc số đã lưu, không mở Facebook. */
const DAY = 86400000;
const STEPS = [10, 15, 25];          // số nhóm tối đa của từng ngày sau khi hết nghỉ
const OWN_GAP = 5 * 60e3;            // hai bình luận tự gửi (bình luận đầu, up) của một acc cách nhau ít nhất chừng này

/* Mốc acc được chạy lại sau lần dừng gần nhất, 0 = chưa từng bị dừng. Đăng dò có thể kéo dài lần nghỉ nên xét cả mốc đang lưu. */
function restEnd(x, acc, pausedUntil = 0) {
  const stop = x.prepare("SELECT id, until FROM acc_event WHERE acc = ? AND kind IN ('facebook','login','low','refused','manual') ORDER BY id DESC LIMIT 1").get(acc);
  if (!stop) return 0;
  const resume = x.prepare("SELECT t FROM acc_event WHERE acc = ? AND kind = 'resume' AND id > ? ORDER BY id DESC LIMIT 1").get(acc, stop.id);
  return resume ? resume.t : Math.max(stop.until, pausedUntil);
}
/* Bậc đang áp dụng, hoặc null khi acc chạy bình thường. Còn đang nghỉ thì trả bậc đầu, vì lịch được xếp trước cho ngày hết nghỉ. */
function step(x, acc, s, now = Date.now()) {
  if (!s.easeOn) return null;
  const end = restEnd(x, acc, Number(s.pausedUntil[acc] || 0));
  if (!end) return null;
  const i = Math.max(0, Math.floor((now - end) / DAY));
  return i < STEPS.length ? { day: i + 1, days: STEPS.length, limit: STEPS[i], until: end + STEPS.length * DAY } : null;
}
/* Vừa tự bình luận xong thì chờ, không gửi hai câu liền nhau. */
function ownWait(x, acc, now = Date.now()) {
  const last = x.prepare("SELECT MAX(t) t FROM pact WHERE acc = ? AND kind IN ('first','up')").get(acc).t || 0;
  return Math.max(0, last + OWN_GAP - now);
}
module.exports = { step, ownWait, STEPS, OWN_GAP };
