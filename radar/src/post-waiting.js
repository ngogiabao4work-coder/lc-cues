'use strict';

/* Món còn bán được, kèm bài đăng của nó. Màn Chờ lên bài và số trên thẻ cùng đọc ở đây để không lệch nhau.
   rows là danh sách món của Kho (drive.state().rows), later là các món Long để sau. */
function waitingItems(store, rows, later) {
  const bundles = new Set(), jobsByItem = new Map(), out = [];
  for (const job of store.jobs()) {
    if (job.itemId && job.status !== 'daban') {
      if (!jobsByItem.has(job.itemId)) jobsByItem.set(job.itemId, []);
      jobsByItem.get(job.itemId).push(job);
    }
    if (job.kind !== 'tong' || !Array.isArray(job.members) || job.members.some(m => !m?.itemId) || store.tongIssue(job)) continue;
    for (const member of job.members) bundles.add(member.itemId);
  }
  for (const row of rows) {
    if (row.status === 'Đã bán' || row.status === 'Đã xoá' || row.sold || store.salesStockIssue(row.id)) continue;
    if (later[row.id]?.auto) continue;   // món vừa xử lý (xoá/ghi bán) – chờ đồng bộ
    const jobs = jobsByItem.get(row.id) || [], inBundle = bundles.has(row.id);
    out.push({ row, jobs, inBundle, hasActive: inBundle || jobs.some(j => j.active), later: later[row.id] || null });
  }
  return out;
}
const waitingCount = items => items.filter(r => !r.later && !r.hasActive).length;

module.exports = { waitingItems, waitingCount };
