'use strict';
/* v5.10.0 – LỊCH UP BÀI: mỗi bài giữ N ngày, mỗi ngày tối đa M lần (bình luận đầu tính là lần đầu của ngày 1),
   giờ ngẫu nhiên trong khung giờ, hai lần liền nhau cách ≥ 90 phút. Hàm thuần, không đụng DB, để test được. */
const MIN = 60e3, DAY = 86400e3;
const GAP = 90 * MIN;

const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const toMin = v => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return m ? Math.min(1439, Number(m[1]) * 60 + Number(m[2])) : null; };
function windowOf(w, fallback = [7 * 60, 23 * 60]) {
  const a = toMin(w?.[0]), b = toMin(w?.[1]);
  return a === null || b === null || b - a < 60 ? fallback : [a, b];
}
/* cuối khoảng giữ bài: hết ngày thứ `days` (giờ máy), tính từ ngày đăng */
const endOf = (postedAt, days) => startOfDay(postedAt) + days * DAY;

/* mốc kế tiếp của 1 bài. used = số lần đã dùng trong NGÀY HÔM NAY (đã up + đã bỏ + bình luận đầu), lastAt = mốc gần nhất.
   Trả 0 khi hết thời gian giữ bài. */
function nextSlot({ now, window, perDay, used = 0, lastAt = 0, endAt, minAfter = 0, rng = Math.random, gap = GAP }) {
  if (!(perDay > 0)) return 0;
  const [a, b] = window;
  const jitter = () => Math.floor(rng() * 60) * 1000 + Math.floor(rng() * 1000);   // không ra giờ tròn
  for (let d = 0; d < 4; d++) {
    const day0 = startOfDay(now) + d * DAY;
    if (endAt && day0 >= endAt) return 0;
    const remaining = perDay - (d === 0 ? used : 0);
    if (remaining <= 0) continue;
    const from = Math.max(now, minAfter, lastAt ? lastAt + gap : 0, day0 + a * MIN), to = day0 + b * MIN;
    const slack = to - from - (remaining - 1) * gap - remaining * 61e3;   // chừa chỗ cho độ lệch giây của mỗi lần còn lại (≤ 61 giây/lần)
    if (slack < 0) continue;
    const spread = Math.min(slack, 2 * slack / remaining + 20 * MIN);   // rải đều có lệch, không dồn hết vào đầu ngày
    const t = from + Math.floor(rng() * spread) + jitter();
    if (t > to) continue;
    return endAt && t >= endAt ? 0 : t;
  }
  return 0;
}

/* các lần up có giá của 1 bài: slot 1 = bình luận đầu (không bao giờ có giá), không có hai lần liền nhau.
   Cố định theo mã bài nên xem lại vẫn ra cùng kết quả. */
function priceSlots(seed, total, pct) {
  const out = new Set();
  if (!(pct > 0) || total < 2) return out;
  const want = Math.min(Math.floor((total - 1) / 2), Math.max(1, Math.round(total * pct / 100)));
  let x = Math.abs(Math.floor(seed) * 2654435761 % 4294967296) || 1;
  const rand = () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296;
  for (let tries = 0; out.size < want && tries < 400; tries++) {
    const i = 2 + Math.floor(rand() * (total - 1));
    if (out.has(i) || out.has(i - 1) || out.has(i + 1)) continue;
    out.add(i);
  }
  return out;
}

/* thứ tự ưu tiên khi hết lượt: up có giá → bài mới (ngày đầu trước) → món giá cao → mốc cũ nhất */
function pickOrder(cands) {
  return [...cands].sort((p, q) => (q.isPrice - p.isPrice) || (p.dayNo - q.dayNo) || ((q.price || 0) - (p.price || 0)) || (p.nextUpAt - q.nextUpAt));
}

module.exports = { nextSlot, priceSlots, pickOrder, windowOf, endOf, startOfDay, MIN, DAY, GAP };
