'use strict';
/* Gợi ý chỉnh "Mỗi ngày up" từ số lượt up thật. Hàm thuần, không đụng DB.
   Chỉ gợi ý GIẢM. Không bao giờ gợi ý tăng số lần up, giới hạn tài khoản hay phần lượt dành cho up. */
const { endOf } = require('./up-plan');

const SPAN_DAYS = 7;       // luôn đọc 7 ngày gần nhất, không theo kỳ đang xem
const MIN_DAYS = 3;        // ít nhất 3 ngày có lượt
const MIN_SLOTS = 30;      // và 30 lượt tới giờ mới nói
const MAX_LOSS = 0.15;     // số mới phải giữ được ít nhất 85% số lượt đang làm nổi
const NOTABLE = 0.2;       // một lý do chiếm từ 20% lượt tới giờ mới đáng nói

/* Lý do khác chỉ nói khi Long làm gì được hoặc cần hiểu đúng con số. "Đang tự nổi" là tốt nên im, lý do lạ cũng im. */
const NOTES = {
  busy: pct => `lỡ giờ ${pct}% lượt up vì acc bận hoặc Radar không mở. Giảm số lần up không sửa được chỗ này.`,
  unsure: pct => `${pct}% lượt up đã gửi nhưng chưa đọc lại được trên Facebook. Các lượt này có thể vẫn đã lên.`
};

/* rows: các dòng acc của upRates (done, unsure, skipped và từng lý do bỏ). days: số ngày có lượt. span: số ngày đang đọc. */
function upAdvice({ rows, days, perDay, span = SPAN_DAYS }) {
  const total = {};
  for (const row of rows) if (!row.removed) {
    for (const [k, n] of Object.entries(row)) if (typeof n === 'number') total[k] = (total[k] || 0) + n;
  }
  const { done = 0, unsure = 0, skipped = 0, ...reasons } = total;
  const all = done + unsure + skipped;
  if (!(perDay > 0) || days < MIN_DAYS || all < MIN_SLOTS) return null;
  const { full = 0 } = reasons, share = n => Math.round(100 * n / all), when = span + ' ngày qua ';
  if (full * 2 > skipped && full / all >= NOTABLE) {
    // Tính theo từng acc: cài đặt dùng chung, acc còn dư lượt không bị bớt oan vì một acc hết lượt.
    // Lượt chưa xác nhận vẫn đã gửi và vẫn trừ vào giới hạn trong ngày, nên tính là làm nổi.
    const accs = rows.filter(row => !row.removed).map(row => ({ sent: (row.done || 0) + (row.unsure || 0), full: row.full || 0 }));
    const kept = n => accs.reduce((sum, a) => sum + Math.min(a.sent, (a.sent + a.full) * n / perDay), 0);
    let next = 1;
    while (next < perDay && kept(next) < kept(perDay) * (1 - MAX_LOSS)) next++;
    if (next >= perDay) return null;
    return { perDay: next, from: perDay, text: `${when}bỏ ${share(full)}% lượt up vì hết lượt trong ngày. Giảm còn ${next} lần/ngày thì lượt up rải đều hơn.` };
  }
  const [cause, n] = Object.entries({ ...reasons, unsure }).sort((a, b) => b[1] - a[1])[0];
  return Object.hasOwn(NOTES, cause) && n / all >= NOTABLE ? { text: when + NOTES[cause](share(n)) } : null;
}

/* Long đổi số lần up, số ngày up hoặc phần lượt dành cho up thì số liệu trước đó không còn đúng.
   Cài đặt đăng bài gửi lại mọi ô mỗi lần lưu nên phải so giá trị. */
const loadChanged = (before, after) => ['upPerDay', 'upDays', 'upShare'].some(k => before[k] !== after[k]);

/* Bài đã xếp lịch giữ nguyên số lần up cũ tới hết số ngày up, nên chỉ đọc số liệu từ khi các bài đó hết hạn. */
const countFrom = (changedAt, upDays) => changedAt > 0 ? endOf(changedAt, upDays) : 0;

module.exports = { upAdvice, loadChanged, countFrom, SPAN_DAYS, MIN_DAYS, MIN_SLOTS };
