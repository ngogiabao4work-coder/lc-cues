'use strict';
/* v4.3 – XOÁ MÓN Ở "CHỜ LÊN BÀI"
   Lý do "Đã bán":  ngừng đăng · Notion: Trạng Thái = Đã bán + Giá Bán + Ngày Bán · Drive: chuyển thư mục Kho → Đã Bán (cùng loại)
   Lý do khác:      ngừng đăng (xoá cấu hình bài) · Notion: bỏ trang vào Thùng rác · Drive: xoá thư mục (Drive for desktop đưa vào Thùng rác Drive)
   Mỗi bước báo riêng ok / lỗi; bước lỗi bấm "Thử lại" chỉ chạy lại bước đó. */
const fs = require('node:fs');
const path = require('node:path');
const M = require('./match');
const { leadFacebook } = require('./sales');
const { reviseLocalPrice } = require('./order-finance');
const { priceVnd, facebookProfile, validSaleDate } = require('../public/sale-input');
const safeError = error => String(error.message || error).replace(/(?:ntn_|secret_)[A-Za-z0-9_-]+/g, '••••').slice(0, 240);
const conflict = message => Object.assign(new Error(message), { http: 409, status: 409 });

const REASONS = { ban: 'Đã bán', tra: 'Trả lại chủ', nham: 'Nhập nhầm / trùng', khac: 'Khác' };
const saleDay = new Intl.DateTimeFormat('sv-SE', { dateStyle:'short', timeZone:'Asia/Bangkok' });
const today = () => saleDay.format(new Date());

class ItemRemover {
  constructor({ db, drive, poster, inventory, sales, saleCheck, split, saleSchema = M.notionSaleSchema, sell = M.notionSellItem, trash = M.notionTrashItem }) {
    Object.assign(this, { db, drive, poster, inventory, sales, saleCheck, split, saleSchema, sell, trash });
    this.notionQueue = Promise.resolve();
    this.removing = new Set();
  }
  item(itemId) { return this.db.db.prepare('SELECT id, name, status, price, qty FROM items WHERE id = ?').get(itemId); }
  folderOf(itemId) {
    this.drive.requireCurrentRoot?.();
    return this.db.db.prepare(`SELECT i.dir, i.shared, d.place, d.catName, d.name FROM itemdir i LEFT JOIN drivedirs d ON d.dir = i.dir WHERE i.itemId = ? AND i.dir != ''`).get(itemId) || null;
  }
  sharedOwners(dir, itemId) {
    return this.db.db.prepare(`SELECT COALESCE(NULLIF(it.name, ''), link.itemId) AS name
      FROM itemdir link LEFT JOIN items it ON it.id = link.itemId
      WHERE link.dir = ? COLLATE NOCASE AND link.itemId != ? ORDER BY name`).all(dir, itemId).map(row => row.name);
  }
  /* thư mục trên máy: chỉ chấp nhận <gốc>/<Kho|Đã Bán>/<loại>/<tên món> */
  folderPath(rel) {
    this.drive.requireCurrentRoot?.();
    const root = this.drive.root(); if (!root) throw new Error('Chưa đặt thư mục ảnh gậy');
    const parts = String(rel).split('/');
    if (parts.length !== 3 || parts.some(p => !p || p === '.' || p === '..' || /[\\/]/.test(p)) || !['Kho', 'Đã Bán'].includes(parts[0])) throw new Error('Đường dẫn thư mục không hợp lệ');
    const abs = path.resolve(root, ...parts);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error('Đường dẫn thư mục không hợp lệ');
    return { abs, parts, root };
  }
  async preview(itemId, { complete = false } = {}) {
    const it = this.item(itemId); if (!it) throw Object.assign(new Error('Không còn món này trong kho'), { http: 404 });
    const order = complete && this.sales?.activeOrder(itemId);
    if (order?.recordKey) return { recordOrderId: order.id };
    const correction = complete ? this.saleCheck?.forItem(itemId) : null;
    if (complete && !correction) throw Object.assign(new Error('Chưa bật kiểm tra thông tin bán'), { http:409 });
    const f = this.folderOf(itemId), s = this.db.getSettings();
    const notion = !!this.inventory.writableScope(s);
    let notionIssue = '';
    if (notion) {
      try { await this.saleSchema(s.notionToken, s.notionSyncedSource); }
      catch (error) { notionIssue = safeError(error); }
    }
    return { id: it.id, name: it.name, price: correction?.price || it.price || 0, today: correction?.date || today(), notion, notionIssue,
      complete: !!correction, facebookLink:correction?.facebookLink || '', buyer:correction?.buyer || '', customers:correction?.customers || [],
      folder: f ? { dir: f.dir, where: f.place, shared: this.sharedOwners(f.dir, itemId).length > 0 } : null,
      jobs: this.poster.store.jobs().filter(j => j.itemId === itemId && !j.archivedAt).map(j => ({ id: j.id, title: j.title, active: !!j.active })) };
  }

  async remove(b) {
    const itemId = String(b?.itemId || ''), reason = String(b?.reason || '');
    if (!Object.hasOwn(REASONS, reason)) throw Object.assign(new Error('Chọn lý do xoá'), { http: 400 });
    if (b.confirm !== true) throw Object.assign(new Error('Thiếu xác nhận'), { http: 400 });
    const it = this.item(itemId); if (!it) throw Object.assign(new Error('Không còn món này trong kho'), { http: 404 });
    const order = this.sales?.activeOrder(itemId);
    if (order && (order.recordKey || reason !== 'ban')) throw conflict('Món đã ghi bán. Vào Bài đăng → Xem đơn bán để kiểm tra.');
    if (this.sales?.deposit?.(itemId)) throw conflict('Món đang được giữ cọc. Kiểm tra hồ sơ khách trước khi xử lý.');
    if (this.removing.has(itemId)) throw Object.assign(new Error('Món này đang được xử lý'), { http: 409 });
    this.removing.add(itemId);
    try { return await this.removeSteps(b, it, reason); }
    finally { this.removing.delete(itemId); }
  }

  recordPreview(itemId, leadId) {
    const it = this.item(itemId);
    if (!it) throw Object.assign(new Error('Không còn món này trong kho'), { http: 404 });
    const lead = leadId ? this.sales.lead(leadId) : null;
    if (lead && (lead.itemId !== itemId || lead.stage === 'lost')) throw conflict('Kiểm tra món đã gắn và trạng thái của hồ sơ');
    const order = this.sales.activeOrder(itemId);
    if (order?.recordKey && (!lead || lead.id === order.leadId)) return { order: this.sales.orderSync(order.id) };
    // Từ danh sách Đăng bài, người mua được nhận diện bằng link khi gửi form.
    const issue = this.sales.stockIssue(itemId, lead?.id);
    if (issue && (lead || issue !== 'Món đang được giữ cọc cho khách khác')) throw conflict(issue);
    const folder = this.folderOf(itemId);
    return {
      itemId, itemName: it.name, qty: it.qty, leadId, revision: lead?.revision, buyer: lead?.name === 'Khách chưa rõ tên' ? '' : lead?.name || '',
      price: lead?.quote || it.price || '', deposit: lead?.deposit || 0,
      date: today(), facebookLink: leadFacebook(lead?.personId),
      notionReady: !!this.inventory.writableScope(),
      photoReady: !!this.drive.root() && !!folder && !this.sharedOwners(folder.dir, itemId).length,
    };
  }

  // Dòng nhiều cây thì tách một cây ra trước, record() sau đó ghi bán như món một cây.
  async takeOne(input) {
    const { itemId } = input;
    if (!this.split) return input;
    if (this.removing.has(itemId)) throw conflict('Món này đang được xử lý. Chờ vài giây rồi thử lại.');
    this.removing.add(itemId);
    try { return await this.split.take(input); }
    finally { this.removing.delete(itemId); }
  }

  record(input) {
    if (this.removing.has(input.itemId)) throw conflict('Món này đang được xử lý trong Đăng bài');
    const root = this.drive.root();
    const order = this.sales.recordSale(input, this.inventory.writableScope(), { root: root && path.resolve(root) });
    this.poster.markReplan?.();
    return order;
  }

  saleDetails(b, itemId, retry, complete) {
    if (retry) {
      const row = complete ? this.saleCheck?.completion(itemId) : this.db.db.prepare(`SELECT price, saleDate date, facebookLink, customerName buyer, saleNote note
        FROM item_sold_local WHERE itemId = ?`).get(itemId);
      if (!row?.facebookLink || !row.price) throw Object.assign(new Error('Chưa có đủ thông tin bán đã lưu. Ghi lại bước khóa tồn trước.'), { http: 409 });
      return row;
    }
    const price = priceVnd(b.price), customer = facebookProfile(b.facebookLink);
    const date = b.date || today();
    if (price === null) throw Object.assign(new Error('Giá bán phải là số VND lớn hơn 0 và không vượt 1 tỷ'), { http: 400 });
    if (!customer) throw Object.assign(new Error(b.facebookLink ? 'Không phải link Facebook' : 'Nhập link Facebook khách'), { http: 400 });
    if (!validSaleDate(date)) throw Object.assign(new Error('Ngày bán không hợp lệ'), { http: 400 });
    let selectedCustomerId = '';
    if (complete && b.customerId) {
      try { selectedCustomerId = M.notionId(b.customerId); } catch { throw Object.assign(new Error('Mã khách không hợp lệ'), { http:400 }); }
    }
    return { price, date, facebookLink:customer.url, buyer:String(b.buyer || '').trim().slice(0,80) || customer.name,
      note:String(b.note || '').slice(0,200), complete, selectedCustomerId };
  }

  syncNotionSale(itemId, sale, { expectedScope = '', canWrite = () => true } = {}) {
    const work = this.notionQueue.then(async () => {
      const s = this.db.getSettings(), scope = this.inventory.writableScope(s), x = this.db.db;
      if (!scope) throw new Error('Notion chưa kết nối / chưa đồng bộ nguồn kho – bấm Đồng bộ Notion rồi thử lại');
      if (expectedScope && scope !== expectedScope) throw conflict('Cấu hình nguồn kho đã đổi kể từ lúc chốt');
      const cached = sale.facebookLink && x.prepare(`SELECT notionCustomerId FROM item_sold_local WHERE facebookLink = ? AND notionCustomerId != ''
        ORDER BY soldAt, itemId LIMIT 1`).get(sale.facebookLink)?.notionCustomerId;
      const customerId = sale.notionCustomerId || cached;
      const stillConnected = () => {
        const current = this.db.getSettings();
        return current.notionToken === s.notionToken && this.inventory.writableScope(current) === scope;
      };
      const result = await this.sell(s.notionToken, itemId, s.notionSyncedSource, {
        ...sale, customerId,
        saveCustomer: id => {
          x.prepare('UPDATE item_sold_local SET notionCustomerId = ? WHERE itemId = ? AND facebookLink = ?').run(id, itemId, sale.facebookLink);
          if (sale.complete) this.saleCheck.saveCompletion(itemId, { ...sale, notionCustomerId:id });
        },
        canWrite: () => stillConnected() && canWrite()
      });
      if (expectedScope && !stillConnected()) throw conflict('Cấu hình Notion vừa đổi. Kiểm tra kết nối rồi thử lại.');
      // Bỏ qua bản đọc kho đã bắt đầu trước khi giao dịch được xác nhận.
      if (typeof this.inventory.notionWrites === 'number') this.inventory.notionWrites++;
      return result;
    });
    this.notionQueue = work.catch(() => {});
    return work;
  }

  async syncRecordedNotion(order, sale, canWrite) {
    const result = await this.syncNotionSale(order.itemId, {
      ...sale, protectExisting: true, notionWriteUncertain: !!order.notionWriteUncertain
    }, { expectedScope: order.notionScope, canWrite });
    this.saleCheck?.confirmNotion(order.itemId, sale, result);
  }

  photoEntry(dir, createParents = false) {
    const { abs, parts, root } = this.folderPath(dir);
    const realRoot = fs.realpathSync(root);
    let current = realRoot;
    for (const [index, part] of parts.entries()) {
      current = path.join(current, part);
      let stat = fs.lstatSync(current, { bigint: true, throwIfNoEntry: false });
      if (!stat && createParents && index < parts.length - 1) {
        fs.mkdirSync(current);
        stat = fs.lstatSync(current, { bigint: true });
      }
      if (!stat) return { abs, identity: '' };
      if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(current, fs.realpathSync(current))) {
        throw conflict('Đường dẫn ảnh có liên kết thư mục hoặc không phải thư mục thường. Kiểm tra lại trên Drive.');
      }
      if (index === parts.length - 1) {
        const identity = stat.ino ? `${stat.dev}:${stat.ino}` : `created:${stat.birthtimeNs}`;
        return { abs, identity };
      }
    }
  }

  checkPhotoRoot(root) {
    const current = this.drive.root();
    if (!current) throw conflict('Chưa đặt thư mục ảnh trên Drive. Chọn thư mục trong Cài đặt rồi thử lại.');
    if (root && path.relative(root, path.resolve(current))) throw conflict('Thư mục gốc Drive đã đổi. Chọn lại thư mục lúc ghi bán để tiếp tục.');
    return path.resolve(current);
  }

  planPhotos(order, root) {
    const itemId = order.itemId, x = this.db.db;
    const link = x.prepare('SELECT dir,manual FROM itemdir WHERE itemId=?').get(itemId);
    if (link?.manual && !link.dir) return { root, skipped: true };
    if (!link?.dir) throw conflict('Chưa nối thư mục ảnh của món. Nối ảnh trên Drive rồi thử lại.');
    const { parts } = this.folderPath(link.dir);
    if (parts[0] !== 'Kho') throw conflict('Ảnh không còn trong Kho. Kiểm tra liên kết trước khi thử lại.');
    const owners = this.sharedOwners(link.dir, itemId);
    if (owners.length) throw conflict('Ảnh dùng chung với ' + owners.join(', ') + '. Tách và nối thư mục riêng rồi thử lại.');
    const source = this.photoEntry(link.dir);
    if (!source.identity) throw conflict('Thư mục ảnh trong Kho chưa đọc được. Kiểm tra Google Drive rồi thử lại.');
    const base = ['Đã Bán', parts[1], parts[2]].join('/');
    const occupied = rel => this.photoEntry(rel).identity || this.sharedOwners(rel, itemId).length;
    let to = base;
    for (let suffix = 2; occupied(to); suffix++) to = `${base} (${suffix})`;
    return { root, from: link.dir, to, identity: source.identity };
  }

  moveRecordedPhotos(order, plan, undo = false) {
    this.checkPhotoRoot(plan.root);
    const from = undo ? plan.to : plan.from, to = undo ? plan.from : plan.to;
    const x = this.db.db, itemId = order.itemId;
    const link = x.prepare('SELECT dir FROM itemdir WHERE itemId=?').get(itemId);
    if (![from, to].includes(link?.dir) || this.sharedOwners(from, itemId).length || this.sharedOwners(to, itemId).length) {
      throw conflict('Liên kết thư mục ảnh đã đổi hoặc đang dùng chung. Kiểm tra lại trước khi tiếp tục.');
    }
    const source = this.photoEntry(from);
    const target = this.photoEntry(to, source.identity === plan.identity);
    if (source.identity === plan.identity && !target.identity) fs.renameSync(source.abs, target.abs);
    else if (source.identity || target.identity !== plan.identity) {
      throw conflict('Không xác định được thư mục ảnh ban đầu. Kiểm tra cả Kho và Đã Bán trước khi thử lại.');
    }
    x.prepare('UPDATE itemdir SET dir=?,manual=1,t=? WHERE itemId=?').run(to, Date.now(), itemId);
  }

  pushDriveOrder() {
    const x = this.db.db;
    const order = x.prepare(`SELECT * FROM sales_order WHERE cancelledAt=0 AND driveState IN ('queued','moving')
      AND notionState NOT LIKE 'undo_%' ORDER BY id LIMIT 1`).get();
    if (!order) return;
    try {
      let plan = JSON.parse(order.driveData);
      if (!plan.to) {
        // Ghi đường dẫn dự kiến trước khi chuyển. Sau khi mở lại app, nhận biết đúng thư mục đã chuyển.
        plan = this.planPhotos(order, this.checkPhotoRoot(plan.root));
        this.sales.transaction(() => {
          x.prepare("UPDATE sales_order SET driveData=?,driveState='moving' WHERE id=?").run(JSON.stringify(plan), order.id);
          if (!plan.skipped) x.prepare('UPDATE itemdir SET manual=1 WHERE itemId=?').run(order.itemId);
        });
      }
      this.sales.transaction(() => {
        if (!plan.skipped) this.moveRecordedPhotos(order, plan);
        x.prepare('UPDATE sales_order SET driveState=?,driveError=? WHERE id=?').run(plan.skipped ? 'skipped' : 'sent', '', order.id);
      });
      if (!plan.skipped) this.inventory.refreshDrive(false);
    } catch (error) {
      const message = safeError(error);
      x.prepare("UPDATE sales_order SET driveState='blocked',driveError=? WHERE id=?").run(message, order.id);
    }
  }

  restorePhotos(order) {
    const plan = JSON.parse(order.driveData);
    if (plan.to) this.moveRecordedPhotos(order, plan, true);
  }

  retryRecord(orderId) {
    const order = this.sales.orderSync(orderId);
    if (!order.unified || order.cancelledAt || order.notionState.startsWith('undo_')) throw conflict('Đơn này không còn chờ ghi bán');
    if (order.driveState === 'blocked') this.db.db.prepare("UPDATE sales_order SET driveState='queued',driveError='' WHERE id=?").run(orderId);
    if (['queued', 'blocked'].includes(order.notionState)) this.inventory.retryOrder(orderId, { waitForConnection: true });
    return this.sales.orderSync(orderId);
  }

  linkRecordPhotos(orderId, itemId, dir) {
    const order = this.sales.orderSync(orderId);
    if (order.itemId !== itemId || !order.canLinkPhotos) throw conflict('Đơn đang xử lý ảnh hoặc đã có ghi nhận chuyển thư mục');
    const data = this.db.db.prepare('SELECT driveData FROM sales_order WHERE id=?').get(orderId).driveData;
    this.checkPhotoRoot(JSON.parse(data).root);
    if (dir !== '' && (this.folderPath(dir).parts[0] !== 'Kho' || this.sharedOwners(dir, itemId).length)) {
      throw conflict('Chọn thư mục trong Kho dành riêng cho món này');
    }
    this.drive.setLink(itemId, dir);
  }

  async removeSteps(b, it, reason) {
    const itemId = it.id, sold = reason === 'ban';
    const only = Array.isArray(b.only) && b.only.length ? new Set(b.only) : null;
    const want = k => !only || only.has(k);
    const complete = sold && b.complete === true;
    if (complete) {
      if (!this.saleCheck) throw Object.assign(new Error('Chưa bật kiểm tra thông tin bán'), { http:409 });
      if (want('post')) this.saleCheck.forItem(itemId);
    }
    const sale = sold ? this.saleDetails(b, itemId, !want('post'), complete) : null;
    const steps = [], step = (key, label, fn) => steps.push({ key, label, fn });
    const st = this.poster.store, s = this.db.getSettings();
    const note = [REASONS[reason], b.buyer && `khách ${String(b.buyer).slice(0, 80)}`, b.note && String(b.note).slice(0, 200)].filter(Boolean).join(' · ');

    if (want('post')) step('post', complete ? 'Ghi thông tin bổ sung' : sold ? 'Khóa tồn và ngừng đăng' : 'Ngừng đăng món', () => {
      const jobs = st.jobs().filter(j => j.itemId === itemId && !j.archivedAt);
      const hide = () => {
        const later = { ...(this.db.getSettings().postWaitLater || {}) };
        later[itemId] = { reason: 'Đã xử lý', at: Date.now(), auto: true };   // v5.7: ẩn tạm tới khi Notion đồng bộ
        this.db.saveSettings({ postWaitLater: later });
      };
      if (sold) {
        const x = this.db.db, now = Date.now();
        x.exec('BEGIN IMMEDIATE');
        try {
          const order = this.sales?.activeOrder(itemId);
          if (order && !complete) throw new Error('Món đã có đơn bán trên Radar.');
          const local = x.prepare('SELECT orderId,price FROM item_sold_local WHERE itemId=?').get(itemId);
          const alreadyLocked = complete && !!local;
          if (complete) this.saleCheck.saveCompletion(itemId, sale);
          if (order) {
            x.exec('COMMIT');
            return 'Đơn đã ghi trên Radar đang giữ khóa tồn';
          }
          if (local?.orderId === 0 && local.price !== sale.price) reviseLocalPrice(x,itemId);
          x.prepare(`INSERT INTO item_sold_local (itemId, soldAt, saleDate, price, facebookLink, customerName, saleNote)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(itemId) DO UPDATE SET saleDate = excluded.saleDate,
            price = excluded.price, customerName = excluded.customerName, saleNote = excluded.saleNote,
            notionCustomerId = CASE WHEN item_sold_local.facebookLink = excluded.facebookLink THEN item_sold_local.notionCustomerId ELSE '' END,
            facebookLink = excluded.facebookLink`).run(itemId, now, sale.date, sale.price, sale.facebookLink, sale.buyer, sale.note);
          const saved = x.prepare("UPDATE items SET status = 'Đã bán', price = ?, updatedAt = ? WHERE id = ?").run(sale.price, now, itemId);
          if (!saved.changes) throw new Error('Món không còn trong kho');
          if (!alreadyLocked) for (const j of jobs) st.setSold(j.id, true);
          if (!alreadyLocked) hide();
          x.exec('COMMIT');
        } catch (error) {
          x.exec('ROLLBACK');
          throw error;
        }
        this.db.invalidateItemCache();
      } else {
        for (const j of jobs) st.delJob(j.id);
        hide();
      }
      this.poster.markReplan?.();
      if (sold) return `Đã khóa tồn trong app · Ngừng đăng ${jobs.length} cấu hình`;
      return jobs.length ? `Xoá ${jobs.length} cấu hình, bỏ khỏi lịch` : 'Món chưa có bài – bỏ khỏi Chờ lên bài';
    });
    if ((b.notion || complete) && want('notion')) step('notion', sold ? 'Notion: ghi Đã bán' : 'Notion: xoá món', async () => {
      if (sold) {
        const result = await this.syncNotionSale(itemId, sale);
        this.saleCheck?.confirmNotion(itemId, sale, result);
        return `Đã xác nhận Đã bán · ${sale.price.toLocaleString('vi-VN')}đ · ${sale.date} · Đã nối khách` +
          (result.duplicate ? ' · CSKH có nhiều trang trùng link, dùng ' + (result.selected ? 'khách em chọn' : 'trang tạo sớm nhất') : '');
      }
      const cur = this.db.getSettings();
      if (!this.inventory.writableScope(cur)) throw new Error('Notion chưa kết nối / chưa đồng bộ nguồn kho – bấm Đồng bộ Notion rồi thử lại');
      const r = await this.trash(cur.notionToken, itemId, cur.notionSyncedSource);
      this.db.db.prepare(`UPDATE items SET status = 'Đã xoá', updatedAt = ? WHERE id = ?`).run(Date.now(), itemId);
      return r?.already ? 'Trang đã ở Thùng rác Notion từ trước' : 'Đã bỏ trang vào Thùng rác Notion (khôi phục được trong 30 ngày)';
    });
    const photoPlace = complete ? this.folderOf(itemId)?.place : null;
    const movePhotos = b.drive && (!complete || photoPlace === 'kho' || (only?.has('drive') && photoPlace === 'ban'));
    if (movePhotos && want('drive')) step('drive', sold ? 'Drive: chuyển thư mục sang Đã Bán' : 'Drive: xoá thư mục ảnh', () => {
      const f = this.folderOf(itemId);
      if (!f) return 'Món không có thư mục ảnh – bỏ qua';
      const shared = this.sharedOwners(f.dir, itemId);
      if (shared.length) throw new Error(`Thư mục dùng chung với: ${shared.join(', ')} – tách ảnh trước`);
      const { abs, parts, root } = this.folderPath(f.dir);
      if (!fs.existsSync(abs)) throw new Error('Không thấy thư mục ' + f.dir + ' – Drive đã đồng bộ chưa? Bấm Quét lại rồi thử lại');
      if (sold) {
        if (parts[0] === 'Đã Bán') return 'Thư mục đã ở Đã Bán';
        const catDir = path.join(root, 'Đã Bán', parts[1]); fs.mkdirSync(catDir, { recursive: true });
        let dest = path.join(catDir, parts[2]), k = 2;
        while (fs.existsSync(dest)) dest = path.join(catDir, `${parts[2]} (${k++})`);
        fs.renameSync(abs, dest);
        const rel = ['Đã Bán', parts[1], path.basename(dest)].join('/');
        try {
          const saved = this.db.db.prepare('UPDATE itemdir SET dir = ?, manual = 1, t = ? WHERE itemId = ? AND dir = ?').run(rel, Date.now(), itemId, f.dir);
          if (!saved.changes) throw new Error('Liên kết ảnh vừa thay đổi');
        } catch (error) {
          fs.renameSync(dest, abs);
          throw error;
        }
        return 'Đã chuyển trên máy → ' + rel + ' · Google Drive sẽ đồng bộ';
      }
      fs.rmSync(abs, { recursive: true });
      this.db.db.prepare('DELETE FROM itemdir WHERE itemId = ?').run(itemId);
      return 'Đã xoá trên máy: ' + f.dir + ' · Kiểm tra trạng thái trên Drive sau khi đồng bộ';
    });

    const out = [];
    let locked = sold && !want('post') && (it.status === 'Đã bán' || (complete && !!this.sales?.activeOrder(itemId)));
    for (const action of steps) {
      try {
        if (sold && action.key !== 'post' && !locked) throw new Error('Bỏ qua vì bước khóa tồn chưa thành công');
        const msg = await action.fn();
        if (sold && action.key === 'post') locked = true;
        out.push({ key:action.key, label:action.label, ok:true, msg });
      } catch (error) {
        out.push({ key:action.key, label:action.label, ok:false, msg:safeError(error) });
      }
    }
    if (!sold || locked) { try { this.inventory.refreshDrive(false); } catch { } }
    if (sold && locked) this.saleCheck?.scan();
    const ok = out.every(r => r.ok);
    if (sold) {
      const mark = key => { const result = out.find(r => r.key === key); return result ? result.ok ? '✓' : '✗' : '—'; };
      this.db.log(ok ? 'info' : 'warn', `${locked ? 'Đã bán' : 'Chưa ghi bán'} ${it.name} · ${sale.price.toLocaleString('vi-VN')}đ · ${sale.facebookLink} · Notion ${mark('notion')} · Drive ${mark('drive')}` +
        (sale.note ? ' · ' + sale.note : '') + out.filter(r=>!r.ok).map(r => ' · ' + r.msg).join(''));
    } else {
      this.db.log(ok ? 'info' : 'warn', `Xoá món "${it.name}" (${note}): ` + out.map(r => `${r.label} ${r.ok ? '✓' : '✗ ' + r.msg}`).join(' · '));
    }
    return { ok, steps: out };
  }
}

module.exports = { ItemRemover, REASONS };
