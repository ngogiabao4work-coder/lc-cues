'use strict';

const { createHash } = require('node:crypto');
const { notionRequestPaced } = require('../match');
const { ensureCatalogRowsForActiveJobs, fetchCatalogRows } = require('./notion-catalog');
const { buildCatalog } = require('./model');
const { deployCatalog, DeployError } = require('./deploy');

// Chỉ nạp Sharp khi tạo web. Radar vẫn khởi động được nếu thiếu bộ xử lý ảnh.
const buildSite = input => require('./build').buildSite(input);

const MINUTE = 60_000;
const POLL = 30 * MINUTE;
const COOLDOWN = 10 * MINUTE;
const WARNING_DELAY = 24 * 60 * MINUTE;
const CONFIG = ['catalogOn', 'catalogDb', 'catalogSite', 'catalogMarkup', 'catalogRound',
  'catalogDelayMin', 'notionToken', 'notionDb', 'notionSource', 'driveRoot'];

// updatedAt của items được ghi lại mỗi 90 giây, kể cả khi không có gì đổi.
// Dùng thời gian sửa dòng Catalog để sắp xếp, tránh đổi mã băm sau mỗi lần đọc Kho.
const STOCK = 'SELECT id, name, status, stt, price, cost FROM items ORDER BY id';
const LINKS = 'SELECT itemId, dir FROM itemdir ORDER BY itemId';
const FOLDERS = 'SELECT dir, name, photos, mtime FROM drivedirs ORDER BY dir';

class CatalogScheduler {
  constructor({ db, dataDir, ready = () => true, ensure = ensureCatalogRowsForActiveJobs,
    fetchRows = fetchCatalogRows, model = buildCatalog, build = buildSite, deploy = deployCatalog }) {
    Object.assign(this, { db, dataDir, ready, ensure, fetchRows, model, build, deploy });
    this.version = 0;
    this.nextAt = this.retryAt = this.lastRun = 0;
    this.skipped = [];
    this.signatures = new Map();
    this.result = '';
  }

  start() {
    if (this.started) return;
    this.started = true;
    // Cả thao tác qua API lẫn cập nhật từ luồng bán hàng đều đi qua SQLite.
    // Chờ ra khỏi câu lệnh SQLite mới đọc lại cài đặt hoặc dữ liệu.
    const x = this.db.db;
    const queued = new Set();
    x.function('lcr_catalog_changed', reason => {
      if (!queued.has(reason)) {
        queued.add(reason);
        queueMicrotask(() => { queued.delete(reason); this.poke(reason); });
      }
      return null;
    });
    for (const [table, reason, fields] of [
      ['pjob', 'pjob', 'itemId,active,archivedAt,updatedAt'],
      ['items', 'notion', 'name,status,price,cost,stt'],
    ]) {
      for (const op of ['INSERT', 'DELETE', 'UPDATE']) {
        const when = op === 'UPDATE' ? 'WHEN ' + fields.split(',').map(k => `OLD.${k} IS NOT NEW.${k}`).join(' OR ') : '';
        x.exec(`CREATE TEMP TRIGGER catalog_${table}_${op} AFTER ${op} ON main.${table} ${when}
          BEGIN SELECT lcr_catalog_changed('${reason}'); END`);
      }
    }
    this.configure();
  }

  configure(old) {
    const settings = this.db.getSettings();
    if (old && !CONFIG.some(k => old[k] !== settings[k])) return;
    this.cancel();
    this.signatures.clear();
    this.version++;
    if (!this.closed && settings.catalogOn) {
      this.poll = setInterval(() => this.poke('poll'), POLL);
      this.poll.unref?.();
      this.poke('settings');
    }
  }

  cancel() {
    clearInterval(this.poll);
    clearTimeout(this.timer);
    this.nextAt = this.retryAt = 0;
    this.controller?.abort();
  }

  stop() {
    this.closed = true;
    this.cancel();
  }

  poke(reason) {
    if (this.closed) return;
    try {
      const s = this.db.getSettings();
      if (!s.catalogOn) return;
      // Drive ghi lại toàn bộ bảng mỗi lần quét. Chỉ đặt lại thời gian chờ khi dữ liệu đổi.
      if (reason === 'notion' || reason === 'drive') {
        const hash = createHash('sha256');
        for (const sql of reason === 'notion' ? [STOCK] : [LINKS, FOLDERS]) {
          hash.update(JSON.stringify(this.db.db.prepare(sql).all()));
        }
        const signature = hash.digest('hex');
        if (this.signatures.get(reason) === signature) return;
        this.signatures.set(reason, signature);
      }
      // Giữ nguyên mốc thử lại sau lỗi, kể cả khi vừa đến lượt đọc định kỳ.
      if (this.retryAt || (reason === 'poll' && this.nextAt)) return;
      this.schedule(Date.now() + s.catalogDelayMin * MINUTE);
    } catch { this.failed('Không đọc được thay đổi của Kho hoặc Drive.', true); }
  }

  schedule(at) {
    clearTimeout(this.timer);
    this.nextAt = at;
    this.version++;
    if (this.running) return;
    this.timer = setTimeout(() => this.run(false), Math.max(0, at - Date.now()));
    this.timer.unref?.();
  }

  status() {
    const s = this.db.getSettings();
    const warningAt = s.catalogPending?.site === s.catalogSite ? s.catalogPending.since + WARNING_DELAY : 0;
    return {
      enabled: s.catalogOn, running: !!this.running, nextAt: this.nextAt, lastRun: this.lastRun,
      lastCheck: s.catalogLastCheck?.site === s.catalogSite ? s.catalogLastCheck.at : 0,
      warningAt, overdue: warningAt > 0 && Date.now() >= warningAt,
      lastDeploy: s.catalogLastDeploy, lastError: s.catalogLastError, result: this.result,
      site: s.catalogSite, lastSite: s.catalogLastSite, skipped: this.skipped, version: this.version,
    };
  }

  failed(message, retry) {
    this.result = 'error';
    try {
      this.db.saveSettings({ catalogLastError: message });
      if (retry && !this.closed && this.db.getSettings().catalogOn) {
        this.retryAt = Date.now() + POLL;
        this.schedule(this.retryAt);
      }
    } catch { /* Không làm gián đoạn quét và đăng nếu Radar đang đóng DB. */ }
  }

  run(manual = true) {
    if (this.closed || this.running) return this.running;
    const settings = this.db.getSettings();
    if (!manual && !settings.catalogOn) return;
    const earliest = settings.catalogLastDeploy + COOLDOWN;
    if (settings.catalogLastDeploy && Date.now() < earliest) {
      if (manual) throw Object.assign(new Error('Vừa cập nhật web. Có thể cập nhật tiếp sau ' +
        new Date(earliest).toLocaleTimeString('vi-VN') + '.'), { http: 429 });
      this.schedule(earliest);
      return;
    }
    clearTimeout(this.timer);
    this.nextAt = this.retryAt = 0;
    this.controller = new AbortController();
    this.version++;
    this.running = this.pipeline(settings, this.controller.signal).finally(() => {
      this.running = this.controller = null;
      this.version++;
      if (this.nextAt && !this.closed) this.schedule(this.nextAt);
    });
    return this.running;
  }

  async pipeline(settings, signal) {
    const { notionToken, catalogDb, catalogSite } = settings;
    let message = 'Chưa đồng bộ được Kho Notion hoặc Drive. Kiểm tra kết nối rồi thử lại.';
    try {
      if (!notionToken || !this.ready(settings)) throw new Error();
      const request = (...args) => {
        signal.throwIfAborted();
        return notionRequestPaced(...args);
      };
      message = 'Không bổ sung được dòng Catalog. Kiểm tra cột Món kho và quyền tạo trang trên Notion.';
      await this.ensure(notionToken, catalogDb, this.db, request);
      signal.throwIfAborted();
      message = 'Không đọc được Catalog. Kiểm tra ID database, các cột và quyền truy cập Notion.';
      const catalogRows = await this.fetchRows(notionToken, catalogDb, request);
      signal.throwIfAborted();

      message = 'Không tạo được web Catalog. Kiểm tra ảnh Drive, mã món và dữ liệu công khai.';
      const rows = sql => this.db.db.prepare(sql).all();
      const items = rows(STOCK);
      const source = { items, catalogRows, itemdir: rows(LINKS), drivedirs: rows(FOLDERS), settings };
      const model = this.model(source);
      const names = new Map(items.map(i => [i.id, i.name]));
      this.skipped = model.skipped.map(w => ({ name: names.get(w.itemId) || 'Dòng Catalog', reason: w.reason }));
      const built = await this.build({ ...model, ...source, dataDir: this.dataDir });
      signal.throwIfAborted();
      for (const w of built.skipped) this.skipped.push({ name: w.code, reason: w.reason });

      message = 'Không đăng được Catalog. Kiểm tra cấu hình Firebase Hosting.';
      const { deployed, hash } = await this.deploy({ siteDir: built.siteDir, settings, signal, onChange: () => {
        // Giữ mốc phát hiện đầu tiên qua các lần thử lại và khởi động lại.
        if (settings.catalogPending?.site !== catalogSite) {
          this.db.saveSettings({ catalogPending: { site: catalogSite, since: Date.now() } });
        }
      } });
      signal.throwIfAborted();
      const now = Date.now();
      const update = { catalogLastError: '', catalogPending: null, catalogLastCheck: { site: catalogSite, at: now } };
      if (deployed) Object.assign(update, { catalogLastHash: hash, catalogLastDeploy: now, catalogLastSite: catalogSite });
      this.db.saveSettings(update);
      this.result = deployed ? 'deployed' : 'unchanged';
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DeployError) message = error.message;
      if (/^Catalog thiếu cột /.test(error?.message)) message = error.message;
      if (/^Hủy build Catalog/.test(error?.message)) message = 'Đã chặn bản web có dữ liệu không được công khai.';
      this.failed(message, settings.catalogOn);
    } finally {
      if (!signal.aborted) this.lastRun = Date.now();
    }
  }
}

module.exports = { CatalogScheduler };
