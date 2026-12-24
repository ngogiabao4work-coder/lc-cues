'use strict';
/* Mỗi món ký gửi có một dòng "KG012 · tên" trong Kho Notion, để em đóng món ngay trên Notion được.
   - Nhận món: tạo dòng Còn hàng. Đã có dòng cùng mã thì nhận lại, không tạo thêm.
   - Bán, khách trả hàng, trả chủ trên Radar: cập nhật đúng dòng đó.
   Chỉ ghi khi trạng thái trên Radar đổi, nên chữ em sửa tay trên Notion được giữ.
   Dòng KG còn hàng không phải hàng của em: không tính vốn, không lên web, không tạo thư mục trong Kho. */
const M = require('./match');
const { patchFor } = require('./web/notion');
const { consignCode, consignRow } = require('./consign-stock');

const SETTLE = 3 * 60000, UNSURE = 60000;
const STATUS = 'Trạng Thái', CUSTOMER = 'Khách Hàng.';
const has = (x, name) => !!x.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const day = at => new Date(at + 7 * 3600e3).toISOString().slice(0, 10);

function schema(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS kg_page (item INTEGER PRIMARY KEY, page TEXT NOT NULL DEFAULT '', wrote TEXT NOT NULL DEFAULT '',
    firstAt INTEGER NOT NULL, sentAt INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '')`);
  x.exec('CREATE TABLE IF NOT EXISTS kg_notion (page TEXT PRIMARY KEY, item INTEGER, at INTEGER)');
}

// Tách dòng KG khỏi kho của em. Dòng em đang đăng bài hoặc ghi đơn như hàng của mình thì giữ.
// Dòng KG ghi Đã bán được nhớ lại để job-close.js đóng bài.
function ownItems(x, items) {
  if (!has(x, 'kg_item')) return items;
  schema(x);
  const sold = x.prepare('INSERT OR IGNORE INTO kg_notion (page, item, at) VALUES (?, ?, 0)');
  const used = x.prepare(`SELECT 1 FROM sales_lead WHERE itemId=? UNION ALL SELECT 1 FROM sales_order WHERE itemId=?
    ${has(x, 'pjob') ? 'UNION ALL SELECT 1 FROM pjob WHERE itemId=? AND archivedAt=0' : ''} LIMIT 1`);
  const params = has(x, 'pjob') ? 3 : 2;
  return items.filter(it => {
    const item = consignRow(x, it.name);
    if (!item) return true;
    if (it.status === 'Đã bán') sold.run(it.id, item);
    return !!used.get(...Array(params).fill(it.id));
  });
}

class ConsignPages {
  constructor({ db, inventory, consign, request = M.notionRequestPaced, now = Date.now }) {
    Object.assign(this, { db, inventory, consign, request, now, x: db.db });
    schema(this.x);
  }

  // Dòng Notion của món, để hoá đơn ghi vào đúng dòng đó thay vì tạo dòng thứ hai.
  pageOf(item) { return this.x.prepare("SELECT page FROM kg_page WHERE item=? AND wrote!='gone'").get(item)?.page || ''; }
  link(item, page, wrote) {
    this.x.prepare(`INSERT INTO kg_page(item,page,wrote,firstAt) VALUES(?,?,?,?) ON CONFLICT(item) DO UPDATE SET
      page=excluded.page,wrote=excluded.wrote,sentAt=0,tries=0,nextAt=0,error=''`).run(item, page, wrote, this.now());
  }

  problem() {
    if (this.db.getSettings().kgNotion === false) return '';
    const bad = this.x.prepare("SELECT item,error FROM kg_page WHERE error!='' ORDER BY tries DESC,item").all();
    return bad.length ? `${bad.length} món chưa ghi được Kho Notion, Radar sẽ thử lại. ${consignCode(bad[0].item)}: ${bad[0].error}` : '';
  }

  next() {
    const x = this.x, now = this.now();
    if (!has(x, 'kg_item')) return null;
    x.prepare("INSERT OR IGNORE INTO kg_page(item,firstAt) SELECT id,? FROM kg_item WHERE state='open'").run(now);
    const invoice = has(x, 'invoice_consigned') ? 'LEFT JOIN invoice_consigned c ON c.ref=\'k:\'||k.id||\':\'||COALESCE(k.closedAt,0)' : '';
    const rows = x.prepare(`SELECT k.id,k.dir,k.name,k.asking,k.due,k.final,k.closedAt,j.title,j.price,j.status,p.page,p.wrote,p.firstAt,p.sentAt,p.tries,
        CASE k.state WHEN 'open' THEN 'open' WHEN 'sold' THEN 'sold' ELSE 'gone' END state,
        ${invoice ? "c.customerId,c.ref IS NOT NULL AND c.page=''" : 'NULL customerId,0'} billing
      FROM kg_page p JOIN kg_item k ON k.id=p.item LEFT JOIN pjob j ON j.id=k.job ${invoice}
      WHERE p.nextAt<=? AND (p.wrote!=CASE k.state WHEN 'open' THEN 'open' WHEN 'sold' THEN 'sold' ELSE 'gone' END) ORDER BY p.nextAt,k.id`).all(now);
    return rows.find(r => {
      if (r.billing) return false;   // hoá đơn đang ghi dòng này
      const linked = r.page && r.wrote !== 'gone';
      if (r.state !== 'open') return linked;
      return linked || (r.status !== 'daban' && now - r.firstAt >= SETTLE && this.consign.folders.get(r.dir)?.photos.length);
    }) || null;
  }

  async push() {
    const settings = this.db.getSettings(), scope = this.inventory.writableScope(settings);
    if (!scope || settings.kgNotion === false || this.inventory.notions.error) return;
    const row = this.next();
    if (!row) return;
    const source = M.notionId(settings.notionSyncedSource);
    const call = (path, method = 'GET', body) => {
      const latest = this.db.getSettings();
      if (this.inventory.closed || this.inventory.writableScope(latest) !== scope || latest.notionToken !== settings.notionToken) throw Error('Nguồn Kho vừa đổi');
      return this.request(settings.notionToken, path, method, body);
    };
    try {
      await this.write(row, source, call);
    } catch (error) {
      const tries = row.tries + 1, message = String(error.message || error).slice(0, 200);
      this.x.prepare('UPDATE kg_page SET tries=?,nextAt=?,error=? WHERE item=?')
        .run(tries, this.now() + Math.max(error.retryAfter || 0, Math.min(3600e3, 60000 * 2 ** Math.min(tries - 1, 6))), message, row.id);
      if (tries === 1) this.db.log('warn', `Ký gửi ${consignCode(row.id)}: chưa ghi được Kho Notion, sẽ thử lại. ${message}`);
    }
  }

  async write(row, source, call) {
    const inSource = page => !page.archived && !page.in_trash && M.notionId(page.parent?.data_source_id) === source;
    let page = row.page && row.wrote !== 'gone' ? await call('/v1/pages/' + row.page) : null;
    if (page && !inSource(page)) {
      // Dòng đã bị xoá trên Notion: đang bán thì tạo lại ở lượt sau, còn lại thì thôi.
      page = null;
      if (row.state === 'open') this.x.prepare("UPDATE kg_page SET page='',wrote='',firstAt=? WHERE item=?").run(this.now(), row.id);
      else this.done(row, '');
      return;
    }
    const cols = (await call('/v1/data_sources/' + source)).properties;
    if (!page) return this.create(row, source, cols, call);

    const status = page.properties[STATUS], value = status?.[status.type]?.name;
    const set = {}, blank = (name, type) => page.properties[name]?.type === type && page.properties[name][type] == null;
    if (row.state === 'gone') {
      if (value !== 'Đã bán') await call('/v1/pages/' + row.page, 'PATCH', { in_trash: true });
      return this.done(row, row.page);
    }
    if (row.state === 'sold') {
      if (value !== 'Đã bán') set[STATUS] = { [status.type]: { name: 'Đã bán' } };
      if (row.final && blank('Giá Bán', 'number')) set['Giá Bán'] = { number: row.final };
      if (row.due && blank('Giá Thu', 'number')) set['Giá Thu'] = { number: row.due };
      if (row.closedAt && blank('Ngày Bán', 'date')) set['Ngày Bán'] = { date: { start: day(row.closedAt) } };
      if (row.customerId && page.properties[CUSTOMER]?.relation?.length === 0) set[CUSTOMER] = { relation: [{ id: row.customerId }] };
    } else {
      // Khách trả hàng: dòng về Còn hàng, bỏ số của lần bán cũ. Radar giữ sổ hoàn trên máy.
      Object.assign(set, patchFor(cols, { name: this.title(row) }), { [STATUS]: { [status.type]: { name: 'Còn hàng' } } });
      for (const name of ['Giá Bán', 'Giá Thu']) if (page.properties[name]?.number != null) set[name] = { number: null };
      if (page.properties['Ngày Bán']?.date) set['Ngày Bán'] = { date: null };
      if (page.properties[CUSTOMER]?.relation?.length) set[CUSTOMER] = { relation: [] };
    }
    if (Object.keys(set).length) {
      const saved = await call('/v1/pages/' + row.page, 'PATCH', { properties: set });
      const now = saved.properties?.[STATUS];
      if (now?.[now.type]?.name !== (row.state === 'sold' ? 'Đã bán' : 'Còn hàng')) throw Error('Notion chưa xác nhận trạng thái vừa ghi');
    }
    if (row.state === 'open') {
      // Lần sau em ghi Đã bán trên Notion thì vẫn tính là lần bán mới.
      this.x.prepare('DELETE FROM kg_notion WHERE page=?').run(row.page);
      if (has(this.x, 'invoice_consigned')) this.x.prepare("UPDATE invoice_consigned SET page='hoan:'||page WHERE page=?").run(row.page);
    }
    this.done(row, row.page);
  }

  title(row) { return consignCode(row.id) + ' · ' + require('./consign').label(row.title || row.name).name; }

  async create(row, source, cols, call) {
    const found = await call('/v1/data_sources/' + source + '/query', 'POST',
      { filter: { or: [consignCode(row.id), 'KG' + row.id].map(code => ({ property: 'Tên', title: { starts_with: code } })) }, page_size: 20 });
    const rows = found.results.filter(p => !p.archived && !p.in_trash &&
      consignRow(this.x, p.properties['Tên'].title.map(t => t.plain_text).join('')) === row.id);
    const sold = p => p.properties[STATUS]?.[p.properties[STATUS].type]?.name === 'Đã bán';
    const old = rows.find(p => !sold(p)) || rows[0];
    if (old) {
      // Dòng do hoá đơn ghi Đã bán mà món đã được khách trả thì lượt sau đưa về Còn hàng. Em tự ghi Đã bán thì giữ nguyên.
      const billed = sold(old) && / · LC-/.test(old.properties['Tên'].title.map(t => t.plain_text).join(''));
      return this.link(row.id, M.notionId(old.id), billed ? 'sold' : 'open');
    }
    if (this.now() - row.sentAt < UNSURE) throw Error('Đang chờ Notion xác nhận dòng vừa tạo.');
    const price = row.price || row.asking, status = cols[STATUS];
    if (!['select', 'status'].includes(status?.type)) throw Error('Kho Notion thiếu cột Trạng Thái');
    const properties = { ...patchFor(cols, { name: this.title(row), ...(price && { price }) }), [STATUS]: { [status.type]: { name: 'Còn hàng' } } };
    this.x.prepare('UPDATE kg_page SET sentAt=? WHERE item=?').run(this.now(), row.id);
    let page;
    try {
      page = await call('/v1/pages', 'POST', { parent: { type: 'data_source_id', data_source_id: source }, properties });
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && error.status !== 408) this.x.prepare('UPDATE kg_page SET sentAt=0 WHERE item=?').run(row.id);
      throw error;
    }
    this.link(row.id, M.notionId(page.id), 'open');
    this.inventory.notionWrites++;
    this.db.log('info', 'Ký gửi: đã tạo dòng ' + this.title(row) + ' trong Kho Notion');
  }

  done(row, page) {
    this.link(row.id, page, row.state);
    this.inventory.notionWrites++;
  }
}

module.exports = { ConsignPages, ownItems, schema };
