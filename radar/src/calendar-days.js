'use strict';
const { createHash } = require('node:crypto');
const { dayKey } = require('./poster');

// Giao thức tuỳ chọn. Thứ tự ngày chính là thứ tự của các sự kiện đã sắp theo giờ.
// Mỗi tab giữ bản riêng, máy chủ không giữ bản sao lịch của từng tab.
function calendarDays(calendar, known) {
  if (known == null) return calendar;
  const days = new Map();
  for (const event of calendar.events) {
    const day = dayKey(event.start);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(event);
  }
  const previous = new Set(known.split(','));
  const parts = [], events = [];
  for (const [day, rows] of days) {
    const hash = createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0,24);
    const key = day + '.' + hash;
    const reuse = previous.has(key);
    parts.push({ key, count: rows.length, reuse });
    if (!reuse) events.push(...rows);
  }
  return { ...calendar, parts, events };
}
module.exports = { calendarDays };
