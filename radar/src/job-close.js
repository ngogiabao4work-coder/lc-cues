'use strict';
/* ĐÓNG BÀI ĐÃ BÁN: chạy sau mỗi lần đồng bộ Kho Notion. Bài vẫn nằm trong bộ lọc Đã đóng, bật bán lại được.
   - Hàng của em: dòng trong Kho ghi Đã bán.
   - Ký gửi: sổ ký gửi đã bán hoặc trả chủ, hoặc Kho có dòng "KG012 · tên" ghi Đã bán.
   Dòng KG chỉ dừng bài đăng. Tiền trả chủ vẫn chốt ở Ký gửi → Bán / trả chủ. */
const { consignCode } = require('./consign-stock');
const { schema } = require('./consign-notion');

function closeSold(store, db) {
  const x = store.x, has = name => !!x.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name);
  schema(x);
  const closed = [];
  const close = (job, why) => {
    store.setSold(job.id, true);
    closed.push(job.id);
    db.log('info', `Đăng bài: đóng "${job.title}" – ${why}`);
  };
  const busy = has('sales_order') ? "AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId = i.id AND o.cancelledAt = 0 AND o.recordKey != '')" : '';   // đơn ghi trong app tự lo bài của nó
  for (const j of x.prepare(`SELECT j.id, j.title FROM pjob j JOIN items i ON i.id = j.itemId
    WHERE j.archivedAt = 0 AND j.status != 'daban' AND j.itemId != '' AND i.status = 'Đã bán' ${busy}`).all()) close(j, 'Kho Notion ghi Đã bán');
  if (!has('kg_item')) return closed;
  for (const j of x.prepare(`SELECT j.id, j.title FROM pjob j JOIN kg_item k ON k.job = j.id
    WHERE j.archivedAt = 0 AND j.status != 'daban' AND k.state != 'open'`).all()) close(j, 'món ký gửi đã bán hoặc trả chủ');
  // Mỗi dòng Notion chỉ xét một lần: em bật bán lại thì không bị đóng nữa. Dòng do Radar ghi Đã bán thì bỏ qua.
  const own = has('invoice_consigned') ? 'AND NOT EXISTS (SELECT 1 FROM invoice_consigned c WHERE c.page = n.page)' : '';
  for (const row of x.prepare(`SELECT n.page, k.id, k.state, j.id job, j.title, j.status FROM kg_notion n JOIN kg_item k ON k.id = n.item
    LEFT JOIN pjob j ON j.id = k.job AND j.archivedAt = 0
    WHERE n.at = 0 AND NOT EXISTS (SELECT 1 FROM kg_page p WHERE p.page = n.page AND p.wrote = 'sold') ${own}`).all()) {
    x.prepare('UPDATE kg_notion SET at = ? WHERE page = ?').run(Date.now(), row.page);
    if (row.state === 'open' && row.job && row.status !== 'daban') close({ id: row.job, title: row.title }, `Kho Notion ghi ${consignCode(row.id)} Đã bán. Chốt tiền với chủ ở Ký gửi.`);
  }
  return closed;
}
module.exports = { closeSold };
