'use strict';
/* v5.32.8: kiểm tra đúng món sắp đăng với Kho Notion ngay trước khi đăng (thay cho việc chờ đồng bộ cả Kho).
   - Hỏi Notion trang của món (1 lần / món / 5 phút), cập nhật trạng thái và giá vào bảng items trên máy.
   - Notion lỗi / chậm quá 5 giây / chưa cấu hình → dùng dữ liệu trên máy, không chặn đăng.
   Không bao giờ đọc hay ghi giá thu. */
const { notionRequestPaced, pagePrices, stockQty, stockStatus, notionId } = require('./match');
const { priceLogger } = require('./item-prices');

const TTL = 5 * 60e3, TIMEOUT = 5000;
const title = (p, key) => {
  const x = p?.properties?.[key];
  if (x?.type === 'title') return x.title.map(t => t.plain_text).join('').trim();
  if (x?.type === 'status' || x?.type === 'select') return String(x[x.type]?.name || '').trim();
  return '';
};

function createFreshCheck({ db, settings = () => db.getSettings(), request = notionRequestPaced, now = Date.now, ttl = TTL, timeout = TIMEOUT }) {
  const checked = new Map();
  const sql = db.db;
  async function one(id) {
    if (!id || id.startsWith('trade:') || now() - (checked.get(id) || 0) < ttl) return null;
    const token = settings().notionToken;
    if (!token) return null;
    checked.set(id, now());
    let page;
    try {
      page = await Promise.race([request(token, '/v1/pages/' + notionId(id), 'GET'),
        new Promise((_, reject) => setTimeout(() => reject(Error('Notion trả lời chậm')), timeout).unref?.())]);
    } catch (error) {
      checked.set(id, now() - ttl + 60e3);   // lỗi thì 1 phút sau mới hỏi lại món này
      return { id, error: error.message };
    }
    const old = sql.prepare('SELECT id, name, status, qty, price, priceUp, priceWeb FROM items WHERE id = ?').get(id);
    if (!old) return null;
    const soldHere = sql.prepare('SELECT 1 FROM item_sold_local WHERE itemId = ?').get(id);
    const name = title(page, 'Tên'), raw = title(page, 'Trạng Thái');
    const qty = stockQty(page);
    let status = stockStatus(name, raw, qty);
    if (page.archived || page.in_trash) status = 'Chưa xác nhận';
    if (soldHere) status = 'Đã bán';
    const prices = pagePrices(page);
    const next = {
      price: soldHere ? old.price : prices.price ?? old.price,
      priceUp: prices.priceUp === undefined ? old.priceUp : prices.priceUp || null,
      priceWeb: prices.priceWeb === undefined ? old.priceWeb : prices.priceWeb || null,
    };
    const repriced = ['price', 'priceUp', 'priceWeb'].some(k => (next[k] ?? null) !== (old[k] ?? null));
    if (!repriced && status === old.status && qty === old.qty) return { id, changed: false };
    sql.prepare('UPDATE items SET status = ?, notionSaleStatus = ?, qty = ?, price = ?, priceUp = ?, priceWeb = ?, updatedAt = ? WHERE id = ?')
      .run(status, raw, qty, next.price, next.priceUp, next.priceWeb, now(), id);
    if (status !== 'Đã bán') priceLogger(sql)(id, old, next, 'notion');
    db.invalidateItemCache?.();
    db.stockIndex?.sync?.();
    if (status !== old.status) db.log('info', `Kiểm tra trước khi đăng: "${old.name}" trên Kho Notion là "${status}" (trên máy ghi "${old.status}") → đã cập nhật`);
    else if (repriced) db.log('info', `Kiểm tra trước khi đăng: "${old.name}" đổi giá trên Kho Notion → đăng giá mới`);
    return { id, changed: true, status };
  }
  return async ids => {
    const out = [];
    for (const id of [...new Set(ids || [])]) { try { const r = await one(id); if (r) out.push(r); } catch { } }
    return out;
  };
}
module.exports = { createFreshCheck, TTL };
