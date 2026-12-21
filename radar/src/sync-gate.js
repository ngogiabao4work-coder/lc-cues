'use strict';
/* v5.32.7: khi mở lại app, chỉ giữ phiên đăng chờ lượt đồng bộ đầu tiên (Kho Notion, Drive) trong tối đa 3 phút.
   Notion / Drive lỗi, Kho có dòng thiếu tên… KHÔNG chặn Radar: app đăng theo dữ liệu đồng bộ gần nhất. */
const WAIT = 3 * 60e3;
function syncGate({ settings: s = {}, boot, now = Date.now(), notion = {}, drive = {} }) {
  if (now - boot >= WAIT) return '';
  const left = Math.ceil((WAIT - (now - boot)) / 60e3);
  if (s.notionToken && !notion.error && !(s.notionSyncAt >= boot)) return `Đang đồng bộ Kho Notion lần đầu (chờ tối đa ${left} phút)`;
  if (drive.root && !drive.error && !(s.driveScanAt >= boot)) return `Đang quét Drive lần đầu (chờ tối đa ${left} phút)`;
  return '';
}
module.exports = { syncGate, WAIT };
