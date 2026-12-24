'use strict';
const { timedJob } = require('./perf');

const fs = require('node:fs');
const path = require('node:path');
const M = require('./match');
const { readFolders } = require('./drive');
const { ownItems } = require('./consign-notion');

const NOTION_INTERVAL = 90000;
const DRIVE_INTERVAL = 60000;
const WATCH_DEBOUNCE = 1200;
const delayFor = (tries, err) => Math.max(err.retryAfter || 0, Math.min(600000, 30000 * 2 ** Math.min(tries - 1, 5)));

function shortError(error) {
  const msg = String(error?.message || error || 'Đồng bộ thất bại');
  return msg.replace(/(?:ntn_|secret_)[A-Za-z0-9_-]+/g, '••••••••').replace(/[\r\n]/g, ' ').slice(0, 260);
}

function notionConfig(s) {
  if (!s.notionToken) return null;
  const database = M.notionId(s.notionDb);
  const selected = s.notionSource ? M.notionId(s.notionSource) : '';
  return { database, selected, key: database + ':' + selected };
}

class InventorySync {
  constructor(db, drive, { sales, afterDrive, afterNotion, afterUndo, fetchInventory = M.fetchNotionInventory, markSold = M.notionMarkSold, markAvailable = M.notionRestoreStock, watch = fs.watch, readDrive = readFolders } = {}) {
    Object.assign(this, { db, drive, sales, afterDrive, afterNotion, afterUndo, fetchInventory, markSold, markAvailable, watch, readDrive });
    this.notionWrites = 0;
    this.relationCache = new Map();
    this.notions = { error: '', nextAt: 0, backoff: false, failures: 0 };
    this.running = false;
    this.closed = false;
    this.watchRoot = '';
    this.nextDrive = 0;
    this.driveTask = null;
  }

  start() {
    if (this.timer) return;
    this.closed = false;
    this.db.db.exec(`UPDATE sales_order SET notionState = CASE WHEN notionState='writing' THEN 'queued' ELSE 'undo_queued' END,
      notionWriteUncertain = CASE WHEN recordKey != '' THEN notionWriteUncertain ELSE 1 END
      WHERE cancelledAt=0 AND notionState IN ('writing','undo_writing')`);
    this.timer = setInterval(() => this.pulse().catch(err => this.db.log('warn', 'Đồng bộ kho: ' + shortError(err))), 5000);
    this.timer.unref?.();
    this.pulse().catch(err => this.db.log('warn', 'Đồng bộ kho: ' + shortError(err)));
  }

  stop() {
    this.closed = true;
    this.driveTask = null;
    clearInterval(this.timer);
    this.timer = null;
    this.closeWatcher();
  }

  closeWatcher() {
    clearTimeout(this.watchTimer);
    this.watchTimer = null;
    this.watcher?.close();
    this.watcher = null;
    this.watchRoot = '';
  }

  watchDrive() {
    const root = this.drive.root();
    if (this.watcher && this.watchRoot === root) return;
    this.closeWatcher();
    if (!root || this.closed) return;
    try {
      const watcher = this.watch(root, { recursive: true, persistent: false }, (_event, filename) => {
        if (this.closed) return;
        const top = String(filename || '').split(/[\\/]/)[0];
        if (top && !['kho', 'đã bán'].includes(top.toLowerCase())) return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => {
          this.backgroundDrive(true).catch(err => { if (!this.closed) this.drive.err = shortError(err); });
        }, WATCH_DEBOUNCE);
        this.watchTimer.unref?.();
      });
      this.watcher = watcher;
      this.watchRoot = root;
      watcher.on('error', () => { if (this.watcher === watcher) this.closeWatcher(); });
    } catch { }
  }

  // Những thao tác bán/hoàn hàng cần kết quả ngay vẫn dùng refreshDrive đồng bộ.
  // Đọc thư mục nền không giữ giao dịch SQLite. Chỉ nối với Kho hiện tại khi đọc xong.
  backgroundDrive(fromWatcher = false) {
    if (this.closed) return Promise.resolve(null);
    if (this.driveTask) {
      if (fromWatcher) this.driveTask.again = true;
      return this.driveTask.promise;
    }
    const task = { again: false };
    this.driveTask = task;
    task.promise = (async () => {
      let count = null;
      do {
        task.again = false;
        const root = this.drive.root(), revision = this.drive.scanRevision;
        const valid = () => this.driveTask === task && !this.closed &&
          this.drive.scanRevision === revision && this.drive.root() === root;
        try {
          const folders = await this.readDrive(root);
          if (!valid()) return null;
          count = this.drive.sync(folders);
          this.afterDrive?.(fromWatcher);
        } catch (error) {
          if (valid()) this.drive.err = shortError(error);
          count = null;
        }
        fromWatcher = true;
      } while (task.again && this.driveTask === task);
      return count;
    })().finally(() => {
      if (this.driveTask !== task) return;
      this.driveTask = null;
      this.nextDrive = Date.now() + DRIVE_INTERVAL;
      this.watchDrive();
    });
    return task.promise;
  }

  refreshDrive(manual = true, fromWatcher = false) {
    try {
      const count = this.drive.sync();
      this.afterDrive?.(fromWatcher);
      return count;
    } catch (e) {
      if (manual) throw e;
      return null;
    } finally {
      this.nextDrive = Date.now() + DRIVE_INTERVAL;
      this.watchDrive();
    }
  }

  refreshNotion({ manual = true } = {}) {
    if (this.pull) return this.pull;
    const s = this.db.getSettings();
    let config;
    try {
      config = notionConfig(s);
      if (!config) throw new Error('Chưa cấu hình khóa tích hợp Notion');
    } catch (err) {
      this.notions.error = shortError(err);
      this.notions.nextAt = Date.now() + NOTION_INTERVAL;
      return manual ? Promise.reject(err) : Promise.resolve(null);
    }
    if (this.notions.backoff && this.notions.nextAt > Date.now()) {
      const at = new Date(this.notions.nextAt).toLocaleTimeString('vi-VN');
      const err = Object.assign(new Error(`Đang chờ thử lại Notion lúc ${at}`), { http: 429 });
      return manual ? Promise.reject(err) : Promise.resolve(null);
    }
    this.pull = (async () => {
      try {
        const writes = this.notionWrites;
        const result = await this.fetchInventory(s.notionToken, config.database, config.selected, undefined, { relationCache: this.relationCache });
        if (this.closed || writes !== this.notionWrites) return null;
        const latest = this.db.getSettings();
        if (latest.notionToken !== s.notionToken || notionConfig(latest)?.key !== config.key) {
          this.notions.nextAt = 0;
          throw Object.assign(new Error('Cấu hình Notion vừa đổi, app sẽ đồng bộ lại'), { changed: true });
        }
        this.driveImport?.rememberLinks();
        const n = this.db.upsertItems(ownItems(this.db.db, result.items), { replace: true, notion: true });
        this.db.saveSettings({ notionSyncAt: Date.now(), notionSyncedKey: config.key, notionSyncedSource: result.sourceId,
          notionCustomerSource: result.customerSource || '', notionCustomerDb: result.customerDb || '', notionIncomplete: result.incomplete || 0 });
        this.notions = { error: '', nextAt: Date.now() + NOTION_INTERVAL, backoff: false, failures: 0 };
        // v5.32.7: dòng thiếu Tên/Trạng Thái không chặn Radar nữa, chỉ báo một lần mỗi khi danh sách đổi
        const gaps = JSON.stringify(result.incompleteRows || []);
        if (result.incomplete && gaps !== this.lastIncomplete)
          this.db.log('warn', `Kho Notion có ${result.incomplete} dòng thiếu Tên hoặc Trạng Thái. Radar vẫn chạy bình thường, chỉ bỏ qua các dòng này: ` +
            (result.incompleteRows || []).map(r => `STT ${r.stt || '?'} (thiếu ${r.missing}) ${r.url}`).join(' · '));
        this.lastIncomplete = result.incomplete ? gaps : '';
        const importRoot = this.drive.root();
        this.lastDriveImportScope = '';
        const scanned = await this.backgroundDrive();
        if (this.closed || writes !== this.notionWrites) return null;
        const current = this.db.getSettings();
        if (current.notionToken !== s.notionToken || notionConfig(current)?.key !== config.key) return null;
        if (this.driveImport && scanned !== null && importRoot === this.drive.root()) {
          this.lastDriveImportScope = this.driveImport.scope();
          this.driveImport.reconcile();
          this.driveImport.rememberLinks();
        }
        try { if (scanned !== null && this.drive.autoCreate?.()) await this.backgroundDrive(); } catch (e) { this.db.log('warn', 'Tự tạo thư mục Drive: ' + e.message); }   // v4.3.14
        if (this.closed || writes !== this.notionWrites) return null;
        await this.migratePrices?.();
        this.afterNotion?.();
        return { ok: true, n };
      } catch (err) {
        if (this.closed) return null;
        const message = shortError(err);
        if (this.notions.error !== message) this.db.log('warn', 'Đồng bộ Notion: ' + message);
        this.notions.error = message;
        this.notions.backoff = !err.changed;
        if (!err.changed) this.notions.nextAt = Date.now() + delayFor(++this.notions.failures, err);
        throw Object.assign(new Error(message), { http: err.status === 429 ? 429 : 502 });
      }
    })().finally(() => { this.pull = null; });
    return manual ? this.pull : this.pull.catch(() => null);
  }

  configChanged() {
    this.relationCache.clear();
    this.notions = { error: '', nextAt: 0, backoff: false, failures: 0 };
    if (this.timer) this.pulse().catch(err => this.db.log('warn', 'Đồng bộ kho: ' + shortError(err)));
  }

  writableScope(s = this.db.getSettings()) {
    try {
      const config = notionConfig(s);
      if (config?.key === s.notionSyncedKey && s.notionSyncedSource) {
        return config.key + ':' + M.notionId(s.notionSyncedSource);
      }
    } catch { }
    return '';
  }

  async pushOne() {
    const x = this.db.db, now = Date.now();
    const scope = this.writableScope();
    if (!scope || (this.notions.backoff && this.notions.nextAt > now)) return;
    const order = x.prepare(`SELECT * FROM sales_order WHERE cancelledAt=0 AND notionState IN ('queued','undo_queued') AND notionNextAt<=?
      ORDER BY notionNextAt, id LIMIT 1`).get(now);
    if (!order) return;
    const undo = order.notionState === 'undo_queued';
    const writing = undo ? 'undo_writing' : 'writing';
    const claimed = x.prepare('UPDATE sales_order SET notionState=? WHERE id=? AND notionState=? AND cancelledAt=0').run(writing, order.id, order.notionState);
    if (!claimed.changes) return;
    let recorded, attempted = false;
    try {
      recorded = order.recordKey ? this.sales.recordedSale(order) : null;
      if (order.recordKey && (!recorded || !this.saleWorkflow)) {
        throw Object.assign(new Error('Thiếu thông tin đơn bán để đối chiếu Notion.'), { status: 409 });
      }
      if (!undo && recorded && !order.notionScope) {
        x.prepare('UPDATE sales_order SET notionScope=? WHERE id=?').run(scope, order.id);
        order.notionScope = scope;
      }
      if (order.notionScope !== scope) throw Object.assign(new Error('Cấu hình nguồn kho đã đổi kể từ lúc chốt'), { status: 409 });
      const s = this.db.getSettings();
      const canWrite = () => {
        const latest = this.db.getSettings();
        const ready = !this.closed && latest.notionToken === s.notionToken && this.writableScope(latest) === order.notionScope;
        // Khởi động lại khi mới đọc Notion chưa phải là đã gửi yêu cầu ghi.
        if (ready && recorded && !attempted) {
          x.prepare('UPDATE sales_order SET notionWriteUncertain=1 WHERE id=?').run(order.id);
        }
        attempted ||= ready;
        return ready;
      };
      if (undo) await this.markAvailable(s.notionToken, order.itemId, s.notionSyncedSource, canWrite, undefined, recorded);
      else if (recorded) await this.saleWorkflow.syncRecordedNotion(order, recorded, canWrite);
      else await this.markSold(s.notionToken, order.itemId, s.notionSyncedSource, canWrite);
      if (this.closed) return;
      if (undo || !recorded) this.notionWrites++;
      if (undo) {
        const photos = this.saleWorkflow?.photos;
        this.sales.finishNotionUndo(order.id, photos && (entry => photos.giveBack(entry)));
        photos?.pushReturns();
        this.afterUndo?.(order);
      } else {
        x.prepare("UPDATE sales_order SET notionState='sent', notionError='', notionNextAt=0, notionWriteUncertain=0 WHERE id=?").run(order.id);
      }
      this.notions.nextAt = 0;
    } catch (err) {
      if (this.closed) return;
      const retry = !err.status || [408, 429].includes(err.status) || err.status >= 500;
      const uncertain = order.notionWriteUncertain || (attempted && !err.notionWriteRejected &&
        (!!recorded || !err.status || err.status === 408 || err.status >= 500));
      const tries = order.notionTries + 1, message = shortError(err);
      const next = retry ? Date.now() + delayFor(tries, err) : 0;
      const state = retry ? order.notionState : undo ? 'undo_blocked' : 'blocked';
      x.prepare('UPDATE sales_order SET notionState=?,notionError=?,notionTries=?,notionNextAt=?,notionWriteUncertain=? WHERE id=? AND notionState=?')
        .run(state, message, tries, next, Number(uncertain), order.id, writing);
      if (err.status === 429) {
        this.notions.error = message;
        this.notions.backoff = true;
        this.notions.nextAt = Math.max(this.notions.nextAt, next);
      }
    }
  }

  retryOrder(orderId, { waitForConnection = false } = {}) {
    const x = this.db.db;
    const order = x.prepare("SELECT * FROM sales_order WHERE id=? AND cancelledAt=0 AND notionState IN ('queued','blocked','undo_queued','undo_blocked')").get(orderId);
    const scope = this.writableScope();
    if (!order || !scope || (order.notionScope !== scope && !(order.recordKey && !order.notionScope))) {
      if (waitForConnection) return;
      throw Object.assign(new Error('Nguồn Notion hiện tại không khớp với đơn này hoặc đơn đã được ghi'), { http: 409 });
    }
    const state = order.notionState.startsWith('undo_') ? 'undo_queued' : 'queued';
    x.prepare('UPDATE sales_order SET notionState=?,notionNextAt=? WHERE id=? AND notionState=?').run(state, Date.now(), orderId, order.notionState);
    if (this.timer) this.pulse().catch(err => this.db.log('warn', 'Đồng bộ kho: ' + shortError(err)));
  }

  pulse() { return timedJob(this.db, 'inventory.pulse', () => this.runPulse()); }
  async runPulse() {
    if (this.closed) return;
    this.saleWorkflow?.photos.push();
    if (this.running) return;
    this.running = true;
    try {
      if (Date.now() >= this.nextDrive || (this.watcher && path.resolve(this.watchRoot) !== path.resolve(this.drive.root()))) await this.backgroundDrive();
      if (this.closed || !this.db.getSettings().notionToken) return;
      if (Date.now() >= this.notions.nextAt) {
        const refreshed = await this.refreshNotion({ manual: false });
        if (refreshed && !this.closed) await this.driveImport?.auto();
      }
      if (!this.closed) await this.pushOne();
      if (!this.closed) await this.driveSold?.pushOne();
      if (!this.closed) await this.consignPages?.push();
    } finally { this.running = false; }
  }

  status() {
    const s = this.db.getSettings();
    const scope = this.writableScope(s);
    const customerUrl = scope && /^[0-9a-f]{32}$/.test(s.notionCustomerDb) ? 'https://app.notion.com/p/' + s.notionCustomerDb : '';
    const backlog = this.db.db.prepare(`SELECT count(*) n FROM sales_order WHERE cancelledAt=0 AND notionState IN ('queued','blocked','writing','undo_queued','undo_blocked','undo_writing')`).get().n;
    return {
      notion: { configured: !!s.notionToken, lastAt: scope ? s.notionSyncAt : 0, nextAt: this.notions.nextAt,
        error: this.notions.error, busy: !!this.pull, ready: !!scope, backlog, incomplete: scope ? s.notionIncomplete : 0, customerUrl },
      drive: { configured: !!this.drive.root(), lastAt: s.driveScanAt, nextAt: this.nextDrive, error: this.drive.err || '',
        watching: !!this.watcher }
    };
  }
}

module.exports = { InventorySync, NOTION_INTERVAL, DRIVE_INTERVAL };
