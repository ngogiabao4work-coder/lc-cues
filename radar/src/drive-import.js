'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const { classifyFolders } = require('./drive-candidates');
const { postFolderPhotos, drivePhotoFile } = require('./drive');
const { connection } = require('./web/notion');
const { Settings } = require('./web/settings');

const digest = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const conflict = message => Object.assign(new Error(message), { http:409 });
const changed = () => conflict('Thư mục hoặc Kho vừa thay đổi. Đối chiếu lại trước khi tiếp tục.');
const SETTLE = 60000;

class DriveImport {
  constructor(inventory, { request, now = Date.now } = {}) {
    this.inventory = inventory;
    this.drive = inventory.drive;
    this.db = inventory.db;
    this.sql = this.db.db;
    this.web = new Settings(this.db);
    this.request = request;
    this.now = now;
    this.busy = false;
    this.error = '';
    this.observed = new Map();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS drive_import (
      scope TEXT NOT NULL, dir TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL,
      itemId TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(scope,dir)
    );
    CREATE TABLE IF NOT EXISTS drive_import_config (id INTEGER PRIMARY KEY, scope TEXT NOT NULL);`);
  }

  scope() {
    const key = this.inventory.writableScope();
    const root = this.drive.root();
    return key && root ? digest([key, path.resolve(root)]) : '';
  }

  enabled() {
    const scope = this.scope();
    return !!scope && this.sql.prepare('SELECT scope FROM drive_import_config WHERE id=1').get()?.scope === scope;
  }

  problem() {
    if (this.inventory.closed || !this.scope()) return 'Đồng bộ Kho Notion và chọn Drive trước khi nhập.';
    if (this.drive.err || this.inventory.notions.error) return 'Chưa đọc được đầy đủ Drive hoặc Notion. Hãy đối chiếu lại.';
    if (path.resolve(this.drive.root()) !== path.resolve(this.web.config().driveRoot)) return 'Kho và Web đang dùng hai thư mục Drive khác nhau.';
    // Trang đã bán để trống tên không thể là một mã còn hàng đang nhập.
    const s = this.db.getSettings();
    if (s.notionIncomplete) {
      const known = this.sql.prepare("SELECT COUNT(*) n FROM items WHERE name='Món chưa đặt tên trên Notion' AND notionSaleStatus='Đã bán'").get().n;
      if (known !== s.notionIncomplete) return 'Kiểm tra các món thiếu tên hoặc trạng thái trong Kho Notion.';
    }
    return '';
  }

  save(scope, row, state, id = '') {
    this.sql.prepare(`INSERT INTO drive_import(scope,dir,title,state,itemId,at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(scope,dir) DO UPDATE SET title=excluded.title,state=excluded.state,
      itemId=excluded.itemId,at=excluded.at`).run(scope,row.dir,row.title,state,id,this.now());
  }

  // Giữ dấu thư mục đã từng có mã, kể cả khi xóa trang từ Notion
  // làm lần quét kế tiếp bỏ liên kết tự động trong itemdir.
  rememberLinks() {
    const scope = this.scope();
    if (!scope || !this.enabled()) return;
    this.sql.prepare(`INSERT OR IGNORE INTO drive_import(scope,dir,title,state,itemId,at)
      SELECT ?,m.dir,i.name,'linked',m.itemId,?
      FROM itemdir m JOIN items i ON m.itemId=i.id JOIN drivedirs d ON m.dir=d.dir
      WHERE d.place='kho' AND m.dir<>''`).run(scope,this.now());
  }

  folders() {
    const links = this.drive.links();
    for (const { k, v } of this.sql.prepare("SELECT k,v FROM web_settings WHERE k LIKE 'folder:%'").iterate()) {
      const link = JSON.parse(v);
      if (link.root === this.drive.root()) links.set(k,link);
    }
    return classifyFolders(this.drive.items(),this.drive.folders(),links);
  }

  view() {
    const scope = this.scope();
    const enabled = this.enabled();
    const problem = this.problem();
    const saved = new Map(this.sql.prepare('SELECT * FROM drive_import WHERE scope=?').all(scope).map(r => [r.dir,r]));
    const recent = this.sql.prepare(`SELECT d.title,i.stt,d.at FROM drive_import d
      JOIN items i ON i.id=d.itemId WHERE d.scope=? AND d.state='done' ORDER BY d.at DESC LIMIT 10`).all(scope);
    const candidates = this.folders().filter(row => row.photos || !/^\d+\s/.test(row.name));
    const visible = new Set(candidates.map(row => row.dir));
    for (const entry of saved.values()) {
      if (entry.state !== 'sending' || visible.has(entry.dir)) continue;
      candidates.push({dir:entry.dir,name:entry.title,title:entry.title,catName:entry.dir.split('/')[1],
        photos:this.drive.photosOf(entry.itemId).photos.length,matches:[]});
    }
    const rows = candidates.map(row => {
      const entry = saved.get(row.dir);
      const folder = this.sql.prepare('SELECT photos,mtime FROM drivedirs WHERE dir=?').get(row.dir);
      const revision = digest([scope,row,folder,entry]);
      let { kind, reason } = row;
      if (entry?.state === 'ignored') {
        kind = 'ignored';
        reason = 'Đang bỏ qua thư mục này.';
      } else if (entry?.state === 'sending') {
        kind = 'uncertain';
        reason = 'Chưa rõ kết quả ghi. Kiểm tra Notion rồi nối mã đã có. Radar sẽ không tạo lại.';
      } else if (['linked','review'].includes(entry?.state) && kind !== 'blocked') {
        kind = 'review';
        reason = entry.state === 'linked' ? 'Thư mục từng được nối với một mã. Kiểm tra mã cũ trước khi tạo.' : 'Đã bỏ qua trước đây. Cần duyệt nếu muốn tạo.';
      } else if (entry?.state === 'done') {
        kind = 'blocked';
        reason = 'Đã nhập thư mục này. Kiểm tra lại liên kết với mã cũ.';
      } else if (entry?.state === 'rejected' && kind !== 'blocked') {
        kind = 'error';
        reason = 'Notion từ chối tạo món. Kiểm tra quyền và cột Kho rồi thử lại.';
      } else if (enabled && kind === 'new' && !this.stable(row.dir,revision)) {
        kind = 'waiting';
        reason = 'Chờ tên và ảnh ổn định qua hai lần đồng bộ.';
      }
      const canCreate = !problem && ['new','review','waiting','error'].includes(kind);
      const canIgnore = !!scope && (!entry || ['linked','review','rejected'].includes(entry.state));
      return {...row,kind,reason,revision,canCreate,canIgnore};
    });
    return { enabled, busy:this.busy, error:problem || this.error, rows, recent };
  }

  stable(dir,revision) {
    const previous = this.observed.get(dir);
    return previous?.revision === revision && this.now() - previous.at >= SETTLE;
  }

  async refresh() {
    if (this.inventory.pull) await this.inventory.pull;
    const result = await this.inventory.refreshNotion();
    if (!result || this.problem() || this.inventory.lastDriveImportScope !== this.scope()) {
      throw conflict(this.problem() || 'Cần quét thành công cả Drive và Kho trước khi tạo.');
    }
  }

  // Chỉ gọi sau khi nhận đủ trang Notion và quét Drive thành công ở cùng nguồn.
  reconcile() {
    const scope = this.scope();
    if (!scope || this.problem()) return;
    for (const row of this.sql.prepare("SELECT * FROM drive_import WHERE scope=? AND state='sending'").all(scope)) {
      const matches = this.sql.prepare("SELECT id FROM items WHERE name=? AND stt>0 AND status='Còn hàng'").all(row.title);
      if (matches.length !== 1 || (row.itemId && matches[0].id !== row.itemId)) continue;
      const id = matches[0].id;
      const link = this.drive.links().get(id);
      if (!row.itemId && link?.dir !== row.dir) continue;
      if (link?.manual && link.dir !== row.dir) continue;
      if (!this.sql.prepare("SELECT 1 FROM drivedirs WHERE dir=? AND place='kho'").get(row.dir)) continue;
      if (this.sql.prepare('SELECT 1 FROM itemdir WHERE dir=? AND itemId<>?').get(row.dir,id)) continue;
      this.drive.setLink(id,row.dir);
      this.save(scope,row,'done',id);
    }
  }

  check(input) {
    const row = this.view().rows.find(r => r.dir === input.dir);
    if (!row || row.revision !== input.revision) throw changed();
    return row;
  }

  async create(input, auto) {
    const scope = this.scope();
    const getRow = () => {
      const row = this.check(input);
      if (!row.canCreate || this.scope() !== scope || (auto && (!this.enabled() || row.kind !== 'new'))) throw changed();
      return row;
    };
    const row = getRow();
    const root = this.drive.root();
    const expected = JSON.parse(this.sql.prepare('SELECT photos FROM drivedirs WHERE dir=?').get(row.dir).photos);
    let sending = false;
    const beforeWrite = async () => {
      const current = await postFolderPhotos(root,row.dir);
      if (current.state !== 'ready' || JSON.stringify(current.photos) !== JSON.stringify(expected)) throw changed();
      const file = await drivePhotoFile(root,row.dir,expected[0]);
      if (!file) throw changed();
      const image = await require('sharp')(file).metadata();
      if (!image.width || !image.height || !['jpeg','png','webp'].includes(image.format)) throw changed();
      getRow();
      // Ghi trước POST. Nếu mất điện hoặc mất phản hồi, đối soát thay vì gửi thêm.
      this.save(scope,row,'sending');
      sending = true;
    };
    try {
      const notion = connection(this.db,this.inventory,this.request);
      const id = await notion.create({name:row.title},beforeWrite);
      this.save(scope,row,'sending',id);
      if (scope !== this.scope() || this.inventory.closed) throw changed();
      const links = this.drive.links();
      if (![...links].some(([key,l]) => key !== id && l.dir === row.dir) && !links.get(id)?.manual &&
          this.sql.prepare("SELECT 1 FROM drivedirs WHERE dir=? AND place='kho'").get(row.dir)) {
        this.drive.setLink(id,row.dir);
      }
      await this.refresh();
      if (!this.sql.prepare("SELECT 1 FROM drive_import WHERE scope=? AND itemId=? AND state='done'").get(scope,id)) {
        throw changed();
      }
      this.db.log('info','Đã tạo món từ Drive và đối chiếu mã Kho Notion.');
    } catch (e) {
      if (sending && e.status >= 400 && e.status < 500 && ![408,409].includes(e.status)) {
        this.sql.prepare("UPDATE drive_import SET state='rejected' WHERE scope=? AND dir=? AND state='sending' AND itemId=''").run(scope,row.dir);
      }
      if (!sending && e.http===409) throw e;
      throw conflict(sending ? 'Chưa xác nhận được kết quả. Đối chiếu Kho trước khi tiếp tục.' : 'Chưa tạo món. Kiểm tra tên, cột STT và quyền kết nối Notion.');
    }
  }

  async act(input = {}) {
    if (this.busy) throw conflict('Đang xử lý một thư mục. Thử lại sau.');
    this.busy = true;
    this.error = '';
    try {
      if (input.action === 'toggle' && typeof input.enabled === 'boolean') {
        const scope = this.scope();
        if (input.enabled) {
          await this.refresh();
          if (!scope || this.scope() !== scope) throw changed();
        }
        this.sql.prepare('INSERT OR REPLACE INTO drive_import_config(id,scope) VALUES(1,?)').run(input.enabled ? scope : '');
        this.observed.clear();
        this.rememberLinks();
      } else if (input.action === 'refresh') {
        await this.refresh();
      } else if (input.action === 'create') {
        await this.refresh();
        await this.create(input,false);
      } else {
        const row = this.check(input);
        if (input.action==='ignore' && row.canIgnore) {
          this.sql.prepare(`INSERT INTO drive_import(scope,dir,title,state,itemId,at) VALUES(?,?,?,'ignored','',?)
            ON CONFLICT(scope,dir) DO UPDATE SET state='ignored',at=excluded.at`).run(this.scope(),row.dir,row.title,this.now());
          this.observed.delete(row.dir);
        }
        else if (input.action==='restore' && row.kind==='ignored') {
          this.sql.prepare("UPDATE drive_import SET state='review' WHERE scope=? AND dir=? AND state='ignored'").run(this.scope(),row.dir);
        } else throw changed();
      }
    } finally { this.busy = false; }
    return this.view();
  }

  async auto() {
    if (this.busy || !this.enabled() || this.problem() || this.inventory.lastDriveImportScope !== this.scope()) return;
    const next = new Map();
    let ready;
    for (const row of this.view().rows) {
      if (!['new','waiting'].includes(row.kind)) continue;
      const old = this.observed.get(row.dir);
      next.set(row.dir,old?.revision === row.revision ? old : {revision:row.revision,at:this.now()});
      if (row.kind==='new') ready ||= row;
    }
    this.observed = next;
    if (!ready) return;
    this.busy = true;
    this.error = '';
    try { await this.create(ready,true); }
    catch (e) { this.error = e.http===409 ? e.message : 'Chưa nhập được món. Đối chiếu lại trong Kho hàng.'; }
    finally { this.busy = false; }
  }
}

module.exports = { DriveImport };
