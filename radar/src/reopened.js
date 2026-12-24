'use strict';
/* Món Radar đã ghi bán mà Kho Notion lại ghi "Còn hàng". Có hai khả năng khác hẳn nhau nên phải hỏi:
   - Khách trả: bỏ lần bán, doanh thu trừ đi.
   - Nhập thêm: lần bán cũ vẫn đúng, dòng đó giờ là cây mới. Lần bán cũ chuyển sang một mã riêng trên máy. */
const { randomUUID } = require('node:crypto');

const fail = (message, http = 409) => Object.assign(new Error(message), { http });

// Tách khoản thu và chi của lần bán cũ khỏi lần bán kế tiếp cùng mã.
function moveMoney(x, from, to) {
  for (const table of ['sales_payment', 'sales_expense']) x.prepare(`UPDATE ${table} SET ref=? WHERE ref=?`).run(to, from);
}
function dropLocalSale(x, itemId, ref) {
  moveMoney(x, 'l:' + itemId, ref);
  x.prepare('DELETE FROM item_sold_local WHERE itemId=? AND orderId=0').run(itemId);
}

const ROWS = `FROM item_sold_local l JOIN items i ON i.id=l.itemId
  LEFT JOIN sales_order o ON o.id=l.orderId AND o.cancelledAt=0 LEFT JOIN sale_check c ON c.itemId=i.id
  WHERE i.notionSaleStatus='Còn hàng' AND i.id NOT LIKE 'trade:%' AND (o.notionState='sent' OR (l.orderId=0 AND c.okAt>0))`;

class Reopened {
  constructor({ db, sales, inventory, poster, now = Date.now }) {
    Object.assign(this, { db, sales, inventory, poster, now, x: db.db });
    this.rows = this.x.prepare(`SELECT i.id itemId,i.name,i.stt,l.price,l.saleDate date,l.customerName buyer,l.orderId ${ROWS} ORDER BY l.soldAt DESC`);
    this.total = this.x.prepare('SELECT COUNT(*) n ' + ROWS);
  }
  list() { return this.rows.all(); }
  count() { return this.total.get().n; }

  async answer({ itemId, action, confirm } = {}) {
    if (confirm !== true || !['return', 'restock'].includes(action)) throw fail('Chọn khách trả hay nhập thêm.', 400);
    const row = this.list().find(r => r.itemId === itemId);
    if (!row) throw fail('Món này đã được xử lý.');
    if (action === 'restock') this.restock(row);
    else if (row.orderId) this.returnOrder(row);
    else await this.returnLocal(row);
    this.poster.markReplan?.();
    return { ok: true, count: this.count() };
  }

  returnOrder({ orderId }) {
    const { leadId } = this.x.prepare('SELECT leadId FROM sales_order WHERE id=?').get(orderId);
    this.sales.requestNotionUndo(leadId, this.sales.lead(leadId).revision, 'Khách trả, đã sửa Còn hàng trên Notion', this.inventory.writableScope());
  }

  async returnLocal({ itemId }) {
    const x = this.x, scope = this.inventory.writableScope(), { notionToken } = this.db.getSettings();
    if (!scope) throw fail('Kết nối và đồng bộ Kho Notion rồi thử lại.');
    const read = x.prepare('SELECT * FROM item_sold_local WHERE itemId=?'), local = read.get(itemId);
    // Gỡ giá, ngày và khách còn sót trên Notion của đúng lần bán này.
    await this.inventory.markAvailable(notionToken, itemId, scope, () => this.inventory.writableScope() === scope, undefined,
      { ...local, date: local.saleDate });
    this.sales.transaction(() => {
      if (JSON.stringify(read.get(itemId)) !== JSON.stringify(local)) throw fail('Lần bán vừa thay đổi. Tải lại rồi chọn lại.');
      const revision = randomUUID();
      x.prepare('INSERT INTO drive_return_log VALUES(?,?,?,?,?,?,?)')
        .run(revision, scope, itemId, this.now(), 1, local.saleDate, JSON.stringify({ sale: local }));
      dropLocalSale(x, itemId, 'r:' + revision);
      this.free(itemId, local.previousPrice);
    });
    this.changed();
  }

  restock({ itemId, orderId }) {
    const x = this.x, id = 'trade:cu' + (orderId || this.now());
    this.sales.transaction(() => {
      const item = x.prepare('SELECT * FROM items WHERE id=?').get(itemId);
      const sale = x.prepare('SELECT price,saleDate,previousPrice FROM item_sold_local WHERE itemId=?').get(itemId);
      const old = { ...item, id, status: 'Đã bán', notionSaleStatus: '', price: sale.price, soldPrice: sale.price, saleDate: sale.saleDate,
        qty: 1, stt: 0, url: '', updatedAt: this.now() };
      const columns = Object.keys(old);
      x.prepare(`INSERT INTO items(${columns}) VALUES(${columns.map(() => '?')})`).run(...Object.values(old));
      if (orderId) {
        x.prepare('UPDATE sales_lead SET itemId=? WHERE itemId=? AND id=(SELECT leadId FROM sales_order WHERE id=?)').run(id, itemId, orderId);
        x.prepare("UPDATE sales_order SET itemId=?,notionState='none',driveState='skipped',driveError='' WHERE id=?").run(id, orderId);
      }
      x.prepare('UPDATE item_sold_local SET itemId=? WHERE itemId=?').run(id, itemId);
      moveMoney(x, 'l:' + itemId, 'l:' + id);
      // Ngày nhập và ảnh cũ đi theo cây đã bán. Cây mới tính ngày nhập từ hôm nay và cần ảnh riêng.
      x.prepare('UPDATE item_entry SET ref=? WHERE ref=?').run('i:' + id, 'i:' + itemId);
      x.prepare('UPDATE itemdir SET itemId=?,manual=1 WHERE itemId=?').run(id, itemId);
      const today = new Date(this.now() + 7 * 3600e3).toISOString().slice(0, 10);
      x.prepare('INSERT INTO item_entry(ref,entered) VALUES(?,?)').run('i:' + itemId, today);
      x.prepare("UPDATE pjob SET status='dang',active=0,soldAt=0,note='',updatedAt=? WHERE itemId=? AND archivedAt=0").run(this.now(), itemId);
      this.free(itemId, sale.previousPrice);
    });
    this.changed();
  }

  free(itemId, price) {
    this.x.prepare(`UPDATE items SET status='Còn hàng',price=COALESCE(?,price),soldPrice=NULL,saleDate='',customerIds='[]',updatedAt=? WHERE id=?`)
      .run(price ?? null, this.now(), itemId);
    this.x.prepare('DELETE FROM sale_check WHERE itemId=?').run(itemId);
  }
  changed() {
    this.db.invalidateItemCache();
    this.db.stockIndex?.sync();
    if (this.inventory.notions) this.inventory.notions.nextAt = 0;   // đọc lại giá mới trên Notion
  }
}

module.exports = { Reopened, dropLocalSale };
