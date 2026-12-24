'use strict';
/* v5.62.0: cột "Số lượng" trong Kho Notion.
   Dòng có nhiều cây giống nhau thì mỗi lần ghi bán, Radar tạo một dòng riêng cho cây vừa bán rồi trừ 1 ở dòng gốc.
   Giá chốt, khách, ngày bán và hoàn đơn nằm ở dòng riêng, nên luồng ghi bán vẫn chạy như món chỉ có một cây.
   Bảng stock_split nhớ đang làm tới đâu, mất mạng giữa chừng thì lần ghi bán sau làm tiếp, không tách hai lần. */
const M = require('./match');
const { createFreshCheck } = require('./fresh-item');

const WAIT = 60000;
const STATUS = 'Trạng Thái';
// Thông tin của lần bán và giá phụ của bài đăng không thuộc cây vừa tách.
const SKIP = new Set(['Giá Bán','Ngày Bán','Khách Hàng.','Giá phụ Radar']);
const conflict = message => Object.assign(new Error(message), { http:409, status:409 });
const text = list => list.map(t => ({ type:'text', text:{ content:t.plain_text } }));
const COPY = {
  title:text, rich_text:text, number:v => v, checkbox:v => v, url:v => v, date:v => v,
  select:v => v && { name:v.name }, status:v => v && { name:v.name }, multi_select:v => v.map(o => ({ name:o.name }))
};

function schema(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS stock_split (
      key TEXT PRIMARY KEY, itemId TEXT NOT NULL, newId TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS stock_split_new ON stock_split (newId);`);
}
function copyOf(page) {
  const properties = {};
  for (const [name, p] of Object.entries(page.properties)) {
    if (SKIP.has(name.trim()) || !Object.hasOwn(COPY, p.type) || p[p.type] == null) continue;
    properties[name] = { [p.type]:COPY[p.type](p[p.type]) };
  }
  properties[M.qtyColumn(page)] = { number:1 };
  return properties;
}

class StockSplit {
  constructor({ db, sales, inventory, request = M.notionRequestPaced, now = Date.now }) {
    Object.assign(this, { db, sales, inventory, request, now, x:db.db });
    this.fresh = createFreshCheck({ db, request, ttl:0 });
  }

  qty(itemId) { return this.x.prepare('SELECT qty FROM items WHERE id=?').get(itemId)?.qty ?? 1; }

  // Nhận phiếu ghi bán, trả lại phiếu trỏ đúng cây sẽ bán.
  async take(input) {
    const { itemId, recordKey:key } = input;
    const done = this.x.prepare("SELECT newId FROM stock_split WHERE key=? AND state='done'").get(key || '');
    if (done) return { ...input, itemId:done.newId };
    if (!itemId || itemId.startsWith('trade:') || this.sales.activeOrder(itemId)) return input;
    await this.fresh([itemId]);   // vừa sửa số trên Notion thì chưa kịp đồng bộ về máy
    const unfinished = this.x.prepare("SELECT * FROM stock_split WHERE itemId=? AND state!='done'").get(itemId);
    if (!unfinished && this.qty(itemId) < 2) return input;
    const leadId = this.sales.rehearse(input);
    const newId = (!unfinished && this.spare(itemId, key)) || await this.split(itemId, key, unfinished);
    this.x.prepare('UPDATE sales_lead SET itemId=? WHERE id=? AND itemId=?').run(newId, leadId, itemId);
    return { ...input, itemId:newId };
  }

  // Cây đã tách mà lần ghi bán trước chưa thành thì dùng lại.
  spare(itemId, key) {
    const rows = this.x.prepare(`SELECT s.newId FROM stock_split s WHERE s.itemId=? AND s.state='done'
      AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=s.newId)`).all(itemId);
    const free = rows.find(r => !this.sales.stockIssue(r.newId));
    if (!free) return '';
    this.x.prepare('UPDATE stock_split SET key=? WHERE newId=?').run(key, free.newId);
    return free.newId;
  }

  async split(itemId, key, row) {
    const x = this.x, scope = this.inventory.writableScope();
    const { notionToken:token, notionSyncedSource } = this.db.getSettings();
    if (!scope) throw conflict('Dòng này còn nhiều cây. Đồng bộ Kho Notion rồi ghi bán lại để Radar tách ra một cây.');
    const source = M.notionId(notionSyncedSource), url = '/v1/pages/' + M.notionId(itemId);
    const call = (path, method, body) => {
      if (this.inventory.writableScope() !== scope || this.db.getSettings().notionToken !== token) throw conflict('Nguồn Kho Notion vừa đổi. Thử lại.');
      return this.request(token, path, method, body);
    };
    const page = await call(url, 'GET');
    if (page.archived || page.in_trash || M.notionId(page.parent?.data_source_id) !== source) throw conflict('Món không còn trong Kho Notion.');
    const state = page.properties[STATUS], qty = M.stockQty(page);
    if (state?.[state.type]?.name !== 'Còn hàng') throw conflict('Kho Notion không còn ghi món này là Còn hàng.');

    if (row?.state === 'sending') {
      if (this.now() - row.at < WAIT) throw conflict('Đang chờ Notion xác nhận dòng vừa tách. Thử lại sau một phút.');
      const found = await this.find(row, page, source, call);
      if (found) this.adopt(row, found);
      else {
        x.prepare('DELETE FROM stock_split WHERE key=?').run(row.key);
        row = null;
      }
    }
    if (!row) {
      if (qty < 2) throw conflict('Số lượng trên Notion vừa đổi. Thử lại.');
      row = { key, itemId, newId:'', qty, state:'sending', at:this.now() };
      x.prepare('INSERT INTO stock_split(key,itemId,qty,state,at) VALUES(?,?,?,?,?)').run(key, itemId, qty, row.state, row.at);
      let created;
      try {
        created = await call('/v1/pages', 'POST', { parent:{ type:'data_source_id', data_source_id:source }, properties:copyOf(page) });
      } catch (error) {
        // Notion từ chối rõ ràng thì chắc chắn chưa có dòng mới. Mất mạng thì chưa biết, giữ lại để đối chiếu.
        if (error.status >= 400 && error.status < 500 && error.status !== 408) x.prepare('DELETE FROM stock_split WHERE key=?').run(key);
        throw this.explain('Chưa tách được một cây trên Notion.', error);
      }
      this.adopt(row, created);
    }

    // Lần trước đã trừ rồi mới mất mạng, hoặc em đã tự sửa số: giữ số đang có trên Notion.
    let left = qty;
    if (qty === row.qty) {
      left = qty - 1;
      const column = M.qtyColumn(page);
      try {
        const saved = await call(url, 'PATCH', { properties:{ [column]:{ number:left } } });
        if (M.stockQty(saved) !== left) throw new Error('Notion chưa xác nhận số mới');
      } catch (error) {
        throw this.explain('Đã tách một cây nhưng chưa trừ được Số lượng ở dòng gốc. Ghi bán lại để Radar làm tiếp.', error);
      }
    }
    this.sales.transaction(() => {
      x.prepare('UPDATE items SET qty=? WHERE id=?').run(left, itemId);
      x.prepare("UPDATE stock_split SET key=?,state='done' WHERE key=?").run(key, row.key);
    });
    this.changed();
    this.db.log('info', `Kho: tách 1 cây "${this.x.prepare('SELECT name FROM items WHERE id=?').get(itemId).name}" để ghi bán, dòng gốc còn ${left}`);
    return row.newId;
  }

  explain(message, error) {
    const reason = String(error.message || error).replace(/(?:ntn_|secret_)[A-Za-z0-9_-]+/g, '••••').slice(0, 160);
    return Object.assign(new Error(message + ' ' + reason), { http:409, status:error.status });
  }

  // Mất phản hồi lúc tạo: tìm dòng cùng tên, số lượng 1, tạo sau lúc gửi.
  async find(row, page, source, call) {
    const title = page.properties['Tên'].title.map(t => t.plain_text).join('');
    const result = await call('/v1/data_sources/' + source + '/query', 'POST', { filter:{ property:'Tên', title:{ equals:title } },
      sorts:[{ timestamp:'created_time', direction:'descending' }], page_size:20 });
    const used = this.x.prepare('SELECT 1 FROM stock_split WHERE newId=?');
    return result.results.find(p => !p.archived && !p.in_trash && M.notionId(p.id) !== M.notionId(page.id) &&
      Date.parse(p.created_time) >= row.at - 2 * WAIT && M.stockQty(p) === 1 && !used.get(M.notionId(p.id)));
  }

  // Ghi dòng mới xuống máy ngay, không đợi lượt đồng bộ. Ảnh ở lại với dòng gốc.
  adopt(row, page) {
    const x = this.x, id = row.newId = M.notionId(page.id), now = this.now();
    const item = { ...x.prepare('SELECT * FROM items WHERE id=?').get(row.itemId), id, url:page.url || '', qty:1, updatedAt:now,
      stt:Number(page.properties?.STT?.unique_id?.number) || 0, status:'Còn hàng', notionSaleStatus:'Còn hàng',
      soldPrice:null, saleDate:'', customerIds:'[]', customerPending:0 };
    const columns = Object.keys(item);
    this.sales.transaction(() => {
      x.prepare(`INSERT OR REPLACE INTO items(${columns}) VALUES(${columns.map(() => '?')})`).run(...Object.values(item));
      x.prepare("INSERT OR IGNORE INTO item_entry(ref,entered) SELECT 'i:'||?,entered FROM item_entry WHERE ref='i:'||?").run(id, row.itemId);
      x.prepare("INSERT OR REPLACE INTO itemdir(itemId,dir,manual,score,shared,t) VALUES(?,'',1,1,0,?)").run(id, now);
      x.prepare("UPDATE stock_split SET newId=?,state='created' WHERE key=?").run(id, row.key);
    });
    this.changed();
  }

  // Lượt đọc Kho bắt đầu trước đó đã cũ, bỏ qua để không xóa mất dòng vừa tách.
  changed() {
    if (typeof this.inventory.notionWrites === 'number') this.inventory.notionWrites++;
    this.db.invalidateItemCache();
    this.db.stockIndex?.sync?.();
  }
}

module.exports = { StockSplit, schema };
