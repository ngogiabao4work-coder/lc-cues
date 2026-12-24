'use strict';
const { createHash } = require('node:crypto');
const { facebookProfile } = require('../public/sale-input');
const { fetchNotionCustomer } = require('./match');
const { consignRow } = require('./consign-stock');

const SALES_CUTOFF = 1796758800000; // 09/12/2026 02:40 (Việt Nam)
const CUSTOMER_AGE = 10 * 60000;
const READ_LIMIT = 3;
const WARN = 'Chưa đọc được CSKH. Kiểm tra quyền chia sẻ bảng khách và cột Facebook (URL) trong Notion.';
const asArray = value => { try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; } };

function soldBeforeCutoff(date) {
  if (!date) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date < '2026-12-09';
  return Date.parse(date) < SALES_CUTOFF;
}

class SaleCheck {
  constructor({ db, inventory, fetchCustomer = fetchNotionCustomer, now = () => Date.now() }) {
    Object.assign(this, { db, inventory, fetchCustomer, now });
    this.warn = '';
    this.waitUntil = 0;
    this.pending = [];
    const x = this.x = db.db;
    x.exec("CREATE TABLE IF NOT EXISTS sale_check (itemId TEXT PRIMARY KEY, firstSoldAt INTEGER NOT NULL, source TEXT NOT NULL, " +
      "baseline INTEGER NOT NULL DEFAULT 0, missing TEXT NOT NULL DEFAULT '[]', checkedAt INTEGER NOT NULL DEFAULT 0, okAt INTEGER NOT NULL DEFAULT 0, " +
      "skippedAt INTEGER NOT NULL DEFAULT 0, skipNote TEXT NOT NULL DEFAULT '', notifiedAt INTEGER NOT NULL DEFAULT 0, relations TEXT NOT NULL DEFAULT '[]', completion TEXT NOT NULL DEFAULT '');" +
      "CREATE TABLE IF NOT EXISTS notion_customer (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', facebook TEXT NOT NULL DEFAULT '', " +
      "t INTEGER NOT NULL DEFAULT 0, scope TEXT NOT NULL DEFAULT '');");
    this.candidates = x.prepare("SELECT i.id, i.name, i.price, i.status, i.notionSaleStatus, i.soldPrice, i.saleDate, i.customerIds, i.customerPending, " +
      "l.soldAt, l.channel, d.place, c.firstSoldAt, c.baseline, c.okAt, c.skippedAt, c.relations, c.notifiedAt FROM items i " +
      "LEFT JOIN item_sold_local l ON l.itemId=i.id LEFT JOIN itemdir link ON link.itemId=i.id LEFT JOIN drivedirs d ON d.dir=link.dir " +
      "LEFT JOIN sale_check c ON c.itemId=i.id WHERE c.itemId IS NOT NULL OR l.itemId IS NOT NULL OR d.place='ban' OR i.status='Đã bán' OR i.notionSaleStatus='Đã bán'");
    this.create = x.prepare('INSERT INTO sale_check(itemId,firstSoldAt,source,baseline) VALUES(?,?,?,?)');
    this.remove = x.prepare('DELETE FROM sale_check WHERE itemId=?');
    this.storeCheck = x.prepare('UPDATE sale_check SET missing=?, checkedAt=?, okAt=?, relations=?, notifiedAt=? WHERE itemId=?');
    this.expire = x.prepare('UPDATE notion_customer SET t=0 WHERE id=?');
    this.cached = x.prepare('SELECT id, name, facebook, t FROM notion_customer WHERE scope=? AND t>0 AND t>=?');
    this.saveCustomer = x.prepare("INSERT INTO notion_customer(id,name,facebook,t,scope) VALUES (?,?,?,?,?) " +
      "ON CONFLICT(id) DO UPDATE SET name=excluded.name, facebook=excluded.facebook, t=excluded.t, scope=excluded.scope");
    this.summary = x.prepare("SELECT c.*, i.name, i.url, i.price, i.soldPrice, i.saleDate, i.customerIds, " +
      "l.price localPrice, l.saleDate localDate, l.facebookLink localFacebook, l.customerName localCustomer, d.dir, d.place, d.photos " +
      "FROM sale_check c JOIN items i ON i.id=c.itemId LEFT JOIN item_sold_local l ON l.itemId=i.id LEFT JOIN itemdir link ON link.itemId=i.id " +
      "LEFT JOIN drivedirs d ON d.dir=link.dir WHERE c.baseline=0 AND c.okAt=0 AND c.skippedAt=0 AND c.missing!='[]' ORDER BY c.firstSoldAt DESC, i.name");
    this.folderRows = x.prepare("SELECT d.dir,d.name,d.photos,d.mtime FROM drivedirs d WHERE d.place='ban' AND d.mtime>=? " +
      "AND NOT EXISTS (SELECT 1 FROM itemdir i JOIN items it ON it.id=i.itemId WHERE i.dir=d.dir) ORDER BY d.mtime DESC,d.dir");
    this.countRows = x.prepare("SELECT COUNT(*) n FROM sale_check c JOIN items i ON i.id=c.itemId " +
      "WHERE c.baseline=0 AND c.okAt=0 AND c.skippedAt=0 AND c.missing!='[]'");
    this.countFolders = x.prepare("SELECT COUNT(*) n FROM drivedirs d WHERE d.place='ban' AND d.mtime>=? " +
      "AND NOT EXISTS (SELECT 1 FROM itemdir i JOIN items it ON it.id=i.itemId WHERE i.dir=d.dir)");
  }

  credentials(settings = this.db.getSettings()) {
    const source = this.inventory.writableScope(settings);
    const scope = source && settings.notionToken ? source + ':' + createHash('sha256').update(settings.notionToken).digest('hex') : '';
    return { token: settings.notionToken, source: settings.notionCustomerSource, scope };
  }

  customers(now, scope) {
    return scope ? new Map(this.cached.all(scope, now - CUSTOMER_AGE).map(c => [c.id,c])) : new Map();
  }

  scan({ force = false } = {}) {
    const now = this.now(), settings = this.db.getSettings();
    const initial = !settings.saleCheckBaselineAt;
    const rows = this.candidates.all();
    const waiting = this.inventory.driveSold?.pendingIds();
    const pending = new Set(), notices = [];
    let needsScope = false;
    const { scope } = this.credentials(settings);
    this.x.exec('SAVEPOINT check_sales');
    try {
      for (const r of rows) {
        if (!r.firstSoldAt || r.baseline || r.okAt || r.skippedAt || (!force && r.relations === r.customerIds)) continue;
        for (const id of asArray(r.customerIds)) this.expire.run(id);
      }
      const cache = this.customers(now, scope);
      const hasConsign = this.x.prepare("SELECT 1 FROM sqlite_schema WHERE name='kg_item'").get();
      for (const r of rows) {
        if (r.id.startsWith('trade:') || (hasConsign && consignRow(this.x, r.name))) continue;   // ký gửi chốt tiền ở sổ riêng
        const localCustomer = ['store','zalo'].includes(r.channel);
        const notion = r.notionSaleStatus || (r.soldAt ? '' : r.status);
        const inSoldFolder = r.place === 'ban' && !this.inventory.drive?.returning?.(r.id);
        const sold = !!r.soldAt || inSoldFolder || notion === 'Đã bán';
        if (!sold) {
          if (r.firstSoldAt && notion === 'Còn hàng') this.remove.run(r.id);
          continue;
        }
        if (!r.firstSoldAt) {
          r.baseline = initial || now < SALES_CUTOFF || (r.soldAt > 0 && r.soldAt < SALES_CUTOFF) || soldBeforeCutoff(r.saleDate) ? 1 : 0;
          this.create.run(r.id, now, r.soldAt ? 'app' : r.place === 'ban' ? 'drive' : 'notion', r.baseline);
        }
        if (r.baseline || r.okAt || r.skippedAt) continue;
        if (r.customerPending && !settings.notionCustomerSource) needsScope = true;
        const ids = asArray(r.customerIds);
        const known = ids.map(id => cache.get(id));
        const full = localCustomer || known.some(c => c?.name.trim() && facebookProfile(c.facebook));
        const missing = [];
        if (!(r.soldPrice > 0)) missing.push('Thiếu giá bán');
        if (!localCustomer && !ids.length && !r.customerPending) missing.push('Chưa nối khách');
        if (ids.length && !full) {
          for (const id of ids) if (!cache.has(id)) pending.add(id);
          if (!r.customerPending && known.every(Boolean)) {
            const pick = known.find(c => c.name.trim()) || known[0];
            if (!pick.name.trim()) missing.push('Khách chưa có tên');
            if (!facebookProfile(pick.facebook)) missing.push('Khách chưa có link Facebook');
          }
        }
        if (notion === 'Đã bán' && r.place === 'kho' && !waiting?.has(r.id)) missing.push('Ảnh chưa chuyển sang Đã Bán');
        if (notion && notion !== 'Đã bán' && !waiting?.has(r.id)) missing.push('Notion chưa ghi Đã bán');
        const notice = missing.length && !r.notifiedAt;
        const okAt = notion === 'Đã bán' && full && !missing.length ? now : 0;
        this.storeCheck.run(JSON.stringify(missing), now, okAt, r.customerIds, notice ? now : r.notifiedAt || 0, r.id);
        if (notice) notices.push('Đã bán thiếu thông tin: ' + r.name + ' – ' + missing.join(', '));
      }
      if (initial) this.db.saveSettings({ saleCheckBaselineAt: now });
      this.db.logMany('warn', notices);
      this.x.exec('RELEASE check_sales');
    } catch (error) {
      this.x.exec('ROLLBACK TO check_sales; RELEASE check_sales');
      throw error;
    }
    this.pending = [...pending];
    this.needsScope = needsScope;
  }

  refresh({ force = false } = {}) {
    if (this.work) return this.work;
    this.scan({ force });
    this.work = this.loadCustomers().finally(() => { this.work = null; });
    return this.work;
  }

  async loadCustomers() {
    const auth = this.credentials(), now = this.now();
    if (!this.pending.length) { this.warn = this.needsScope ? WARN : ''; return; }
    if (!auth.scope || !auth.source) { this.warn = WARN; return; }
    if (this.waitUntil > now) return;
    let failed = false, fetched = false;
    for (const id of this.pending.slice(0, READ_LIMIT)) {
      try {
        const data = await this.fetchCustomer(auth.token, id, auth.source);
        if (this.credentials().scope !== auth.scope) return;
        this.saveCustomer.run(id, data.name, data.facebook, this.now(), auth.scope);
        fetched = true;
      } catch (error) {
        failed = true;
        this.waitUntil = this.now() + (error.status === 429 ? Math.max(60e3, error.retryAfter || 0) : 0);
        break;
      }
    }
    const warning = failed ? WARN : '';
    if (warning && warning !== this.warn) this.db.log('warn', warning);
    this.warn = warning;
    if (fetched) this.scan();
  }

  disconnect() { this.warn = ''; this.waitUntil = 0; }

  saveCompletion(itemId, data) {
    this.x.prepare('UPDATE sale_check SET completion=? WHERE itemId=?').run(JSON.stringify(data), itemId);
  }

  forget(itemId) { this.remove.run(itemId); }

  completion(itemId) {
    const record = this.x.prepare('SELECT completion FROM sale_check WHERE itemId=?').get(itemId);
    return record?.completion ? JSON.parse(record.completion) : null;
  }

  confirmNotion(itemId, sale, result) {
    if (result.localCustomer) {
      this.x.prepare("UPDATE items SET notionSaleStatus='Đã bán',soldPrice=?,saleDate=? WHERE id=?")
        .run(sale.price,sale.date,itemId);
      return;
    }
    if (!result.customerId || !Array.isArray(result.customerIds)) return;
    const scope = this.credentials().scope;
    if (!scope) return;
    const ids = JSON.stringify(result.customerIds);
    this.x.exec('SAVEPOINT confirmed_sale');
    try {
      this.x.prepare("UPDATE items SET notionSaleStatus='Đã bán',soldPrice=?,saleDate=?,customerIds=?,customerPending=0 WHERE id=?")
        .run(sale.price,sale.date,ids,itemId);
      this.x.prepare('UPDATE sale_check SET relations=? WHERE itemId=?').run(ids,itemId);
      this.saveCustomer.run(result.customerId, result.customerName, sale.facebookLink, this.now(), scope);
      this.x.exec('RELEASE confirmed_sale');
    } catch (error) {
      this.x.exec('ROLLBACK TO confirmed_sale; RELEASE confirmed_sale');
      throw error;
    }
  }

  describe(r, cache) {
    const customers = asArray(r.customerIds).map(id => cache.get(id)).filter(Boolean)
      .map(c => ({ id:c.id, name:c.name, facebook:facebookProfile(c.facebook)?.url || '' }));
    const known = customers.find(c=>c.name && c.facebook) || customers.find(c=>c.name) || customers[0];
    return { itemId:r.itemId, name:r.name, url:r.url, firstSoldAt:r.firstSoldAt, source:r.source, missing:asArray(r.missing),
      date:(r.saleDate || r.localDate || '').slice(0,10), price:r.soldPrice > 0 ? r.soldPrice : r.localPrice > 0 ? r.localPrice : r.price || 0,
      facebookLink:known?.facebook || r.localFacebook || '', buyer:known?.name || r.localCustomer || '', customers,
      dir:r.dir || '', place:r.place || '', photo:asArray(r.photos)[0] || '' };
  }

  list() {
    const cache = this.customers(this.now(), this.credentials().scope);
    const items = this.summary.all().map(r => this.describe(r, cache));
    const folders = this.folderRows.all(SALES_CUTOFF).map(r => ({ dir:r.dir, name:r.name, photo:asArray(r.photos)[0] || '', mtime:r.mtime }));
    const reopened = this.reopened?.list() || [];
    return { items, folders, reopened, count:items.length + folders.length + reopened.length, warn:this.warn };
  }

  count() { return this.countRows.get().n + this.countFolders.get(SALES_CUTOFF).n + (this.reopened?.count() || 0); }

  forItem(itemId) {
    const r = this.summary.all().find(row => row.itemId === itemId);
    if (!r) throw Object.assign(new Error('Món này đã được xử lý hoặc không còn cần bổ sung'), { http:409 });
    return this.describe(r, this.customers(this.now(), this.credentials().scope));
  }

  skip({ itemId, confirm, note } = {}) {
    const reason = String(note || '').trim();
    if (confirm !== true || !reason || reason.length > 200) throw Object.assign(new Error('Nhập lý do bỏ qua (tối đa 200 ký tự) và xác nhận'), { http:400 });
    const item = this.forItem(String(itemId || ''));
    this.x.prepare('UPDATE sale_check SET skippedAt=?, skipNote=? WHERE itemId=?').run(this.now(),reason,item.itemId);
    this.db.log('info', 'Bỏ qua kiểm tra Đã bán: ' + item.name + ' – ' + reason);
    return { ok:true, count:this.count() };
  }

  availableItems() { return this.x.prepare("SELECT id,name FROM items WHERE status!='Đã xoá' ORDER BY name").all(); }
}

module.exports = { SaleCheck, SALES_CUTOFF };
