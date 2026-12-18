'use strict';
function mergeCalendarDays(previous, next) {
  if (!next.parts) return next;
  // Thao tác xoá trên màn hình có thể rút ngắn events trước khi tải lại. Giữ từng ngày riêng.
  const cached = previous?.byDay || new Map();
  const byDay = new Map();
  const events = [];
  let offset = 0;
  for (const {key,count,reuse} of next.parts) {
    const rows = reuse ? cached.get(key) : next.events.slice(offset,offset+count);
    if (!reuse) offset += count;
    byDay.set(key,rows);
    events.push(...rows);
  }
  return {...next,events,byDay};
}
if (typeof module !== 'undefined') module.exports = { mergeCalendarDays };
