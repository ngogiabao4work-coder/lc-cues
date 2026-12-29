'use strict';
const { attributed } = require('./post-outcomes');

/* Mỗi nhóm ra bao nhiêu khách hỏi và bao nhiêu đơn. Chỉ để xem, không dùng để chọn nhóm.
   Khách hỏi lấy từ bảng điểm bán (bài của Long lên trong 30 ngày), đơn lấy theo bài đã nối với đơn chốt trong 30 ngày.
   Đơn không nối được với bài nào thì đếm riêng, không chia cho nhóm nào. */
const DAYS = 30;
function addResults(store, report, now = Date.now()) {
  const sale = store.saleStats(), { orders, posts } = attributed(store.x, now - DAYS * 86400e3, now), byGroup = new Map();
  let elsewhere = 0, matched = 0;
  for (const p of posts.values()) if (p.gid) { byGroup.set(p.gid, (byGroup.get(p.gid) || 0) + p.orders); matched += p.orders; }
  for (const o of orders) if (o.source === 'web' || o.source === 'other') elsewhere++;
  return { ...report, results: { days: DAYS, matched, elsewhere, unknown: orders.length - matched - elsewhere },
    groups: report.groups.map(g => ({ ...g, asks: sale.get(g.gid)?.mineBuy || 0, orders: byGroup.get(g.gid) || 0 })) };
}
module.exports = { addResults };
