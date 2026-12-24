'use strict';

const path = require('node:path');
const { createHash } = require('node:crypto');
const { classifyFolders, productTitle } = require('./drive-candidates');
const { norm } = require('./match');
const { catKey, folderNum, rootKey, postFolderPhotos, drivePhotoFile } = require('./drive');
const { connection } = require('./web/notion');
const { Settings } = require('./web/settings');

const digest = input => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const conflict = message => Object.assign(new Error(message), { http:409 });
const changed = () => conflict('Thư mục hoặc Kho vừa thay đổi. Đối chiếu lại trước khi tiếp tục.');
const titleKey = title => norm(title).replace(/[^a-z0-9]+/g,' ').trim();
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
    if (!this.drive.currentRoot()) return 'Đã đổi thư mục gốc. Quét lại Drive trước khi nhập.';
    if (this.drive.err || this.inventory.notions.error) return 'Chưa đọc được đầy đủ Drive hoặc Notion. Hãy đối chiếu lại.';
    if (rootKey(this.drive.root()) !== rootKey(this.web.config().driveRoot)) return 'Kho và Web đang dùng hai thư mục Drive khác nhau.';
    // Trang đã bán để trống tên không thể là một mã còn hàng đang nhập.
    const s = this.db.getSettings();
    if (s.notionIncomplete) {
      const known = this.sql.prepare("SELECT COUNT(*) n FROM items WHERE name='Món chưa đặt tên trên Notion' AND notionSaleStatus='Đã bán'").get().n;
      if (known !== s.notionIncomplete) return 'Kiểm tra các món thiếu tên hoặc trạng thái trong Kho Notion.';
    }
    return '';
  }

  // Chỉ kiểm tra và ghi SQLite đồng bộ. Mọi lần đọc ảnh và gọi Notion đều ở ngoài.
  write(action) {
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      action();
      this.sql.exec('COMMIT');
    } catch (error) {
      this.sql.exec('ROLLBACK');
      throw error;
    }
  }

  // Giữ dấu thư mục đã từng có mã, kể cả khi xóa trang từ Notion
  // làm lần quét kế tiếp bỏ liên kết tự động trong itemdir.
  rememberLinks() {
    const scope = this.scope();
    if (!scope || !this.enabled() || !this.drive.currentRoot()) return;
    this.sql.prepare(`INSERT OR IGNORE INTO drive_import(scope,dir,title,state,itemId,at)
      SELECT ?,m.dir,i.name,'linked',m.itemId,?
      FROM itemdir m JOIN items i ON m.itemId=i.id JOIN drivedirs d ON m.dir=d.dir
      WHERE d.place='kho' AND m.dir<>''`).run(scope,this.now());
    // Thư mục trùng tên món đang có nhưng chờ em xem ảnh rồi nối. Sau này xoá món thì cũng không tự tạo lại.
    const keep = this.sql.prepare("INSERT OR IGNORE INTO drive_import(scope,dir,title,state,itemId,at) VALUES(?,?,?,'linked',?,?)");
    for (const row of this.folders()) if (row.kind === 'blocked' && row.matches[0]) keep.run(scope,row.dir,row.title,row.matches[0].id,this.now());
  }

  folders() {
    if (!this.drive.currentRoot()) return [];
    const links = this.drive.links();
    // Nếu vừa mất liên kết, thư mục đang chờ trả kho vẫn thuộc mã cũ.
    for (const row of this.inventory.driveSold?.returns?.pending(this.scope()) || []) {
      links.set('return:'+row.itemId,{dir:row.dir.replace(/^Đã Bán\//,'Kho/')});
    }
    for (const { k, v } of this.sql.prepare("SELECT k,v FROM web_settings WHERE k LIKE 'folder:%'").iterate()) {
      const link = JSON.parse(v);
      if (link.root && rootKey(link.root) === rootKey(this.drive.root())) links.set(k,link);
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
    const visibleTitles = new Set(candidates.map(row => titleKey(row.title)));
    const claimed = new Map();
    for (const entry of saved.values()) {
      if (entry.state === 'sending' || entry.state === 'done') claimed.set(titleKey(entry.title),entry);
      if (entry.state !== 'sending' || visible.has(entry.dir) || visibleTitles.has(titleKey(entry.title))) continue;
      candidates.push({dir:entry.dir,name:entry.title,title:entry.title,catName:entry.dir.split('/')[1],
        photos:this.drive.photosOf(entry.itemId).photos.length,matches:[]});
    }
    const rows = candidates.map(row => {
      const entry = saved.get(row.dir);
      // Đổi khoảng trắng, dấu hoặc thư mục loại không tạo lượt gửi mới cho cùng tên.
      const previous = claimed.get(titleKey(row.title));
      const reserved = entry?.state === 'sending' || entry?.state === 'done' ? entry : previous;
      const folder = this.sql.prepare('SELECT photos,mtime FROM drivedirs WHERE dir=?').get(row.dir);
      const revision = digest([scope,row,folder,entry]);
      let { kind, reason } = row;
      if (entry?.state === 'ignored') {
        kind = 'ignored';
        reason = 'Đang bỏ qua thư mục này.';
      } else if (reserved?.state === 'sending') {
        kind = 'uncertain';
        reason = 'Chưa rõ kết quả ghi. Kiểm tra Notion rồi nối mã đã có. Radar sẽ không tạo lại.';
      } else if (reserved?.state === 'done') {
        kind = 'blocked';
        reason = 'Đã nhập món cùng tên. Kiểm tra lại liên kết với mã cũ.';
      } else if (['linked','review'].includes(entry?.state) && kind !== 'blocked') {
        kind = 'review';
        reason = entry.state === 'linked' ? 'Thư mục từng được nối với một mã. Kiểm tra mã cũ trước khi tạo.' : 'Đã bỏ qua trước đây. Cần duyệt nếu muốn tạo.';
      } else if (entry?.state === 'rejected' && kind !== 'blocked') {
        kind = 'error';
        reason = 'Notion từ chối tạo món. Kiểm tra quyền và cột Kho rồi thử lại.';
      } else if (enabled && kind === 'new' && !this.stable(row.dir,revision)) {
        kind = 'waiting';
        reason = 'Chờ tên và ảnh ổn định qua hai lần đồng bộ.';
      }
      const canCreate = !problem && ['new','review','waiting','error'].includes(kind);
      const canIgnore = !!scope && !reserved && (!entry || ['linked','review','rejected'].includes(entry.state));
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

  // Sau khi mất phản hồi, người dùng có thể đã thêm STT rồi nối tay.
  // Chỉ theo tên mới khi gốc cũ đã mất và có đúng một thư mục phù hợp.
  confirmedFolder(row, link, stt) {
    if (this.sql.prepare("SELECT 1 FROM drivedirs WHERE dir=? AND place='kho'").get(row.dir)) {
      // Món chưa nối đâu cả thì nhận, vì chính Radar vừa gửi tạo món này từ thư mục đó.
      const elsewhere = link && link.dir !== row.dir && (link.manual || (link.dir && !row.itemId));
      return elsewhere ? '' : row.dir;
    }
    if (!link?.manual || !link.dir) return '';
    const folders = this.sql.prepare("SELECT dir,name,catName FROM drivedirs WHERE place='kho'").all();
    const matches = folders.filter(f => titleKey(productTitle(f.name,catKey(f.catName))) === titleKey(row.title));
    if (matches.length !== 1 || matches[0].dir !== link.dir) return '';
    const number = folderNum(matches[0].name);
    if (number && (number.k || number.n !== stt)) return '';
    return link.dir;
  }

  // Chỉ gọi sau khi nhận đủ trang Notion và quét Drive thành công ở cùng nguồn.
  reconcile() {
    const scope = this.scope();
    if (!scope || this.problem()) return;
    for (const row of this.sql.prepare("SELECT * FROM drive_import WHERE scope=? AND state='sending'").all(scope)) {
      this.write(() => {
        if (scope !== this.scope() || !this.drive.currentRoot()) return;
        const matches = this.sql.prepare("SELECT id,stt FROM items WHERE name=? AND stt>0 AND status='Còn hàng'").all(row.title);
        if (matches.length !== 1 || (row.itemId && matches[0].id !== row.itemId)) return;
        const id = matches[0].id;
        const link = this.sql.prepare('SELECT dir,manual FROM itemdir WHERE itemId=?').get(id);
        const dir = this.confirmedFolder(row,link,matches[0].stt);
        if (!dir || this.sql.prepare('SELECT 1 FROM itemdir WHERE dir=? AND itemId<>?').get(dir,id)) return;
        const result = this.sql.prepare(`UPDATE drive_import SET state='done',itemId=?,at=?
          WHERE scope=? AND dir=? AND state='sending' AND title=? AND itemId=?`)
          .run(id,this.now(),scope,row.dir,row.title,row.itemId);
        if (result.changes) this.drive.setLink(id,dir);
      });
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
      // Hai tiến trình có thể cùng qua kiểm tra trên Notion. Chỉ một tiến trình
      // được lấy quyền gửi, kể cả khi cùng tên xuất hiện dưới đường dẫn khác.
      this.write(() => {
        getRow();
        this.sql.prepare(`INSERT INTO drive_import(scope,dir,title,state,itemId,at) VALUES(?,?,?,'sending','',?)
          ON CONFLICT(scope,dir) DO UPDATE SET title=excluded.title,state='sending',itemId='',at=excluded.at`)
          .run(scope,row.dir,row.title,this.now());
      });
      sending = true;
    };
    try {
      const notion = connection(this.db,this.inventory,this.request);
      const id = await notion.create({name:row.title},beforeWrite);
      if (!id) throw changed();
      // Một lần đồng bộ khác có thể đã xác nhận mã trong lúc chờ phản hồi POST.
      const confirmed = () => this.sql.prepare(`SELECT 1 FROM drive_import
        WHERE scope=? AND dir=? AND itemId=? AND state='done'`).get(scope,row.dir,id);
      this.write(() => {
        const saved = this.sql.prepare(`UPDATE drive_import SET itemId=?
          WHERE scope=? AND dir=? AND title=? AND state='sending' AND itemId=''`)
          .run(id,scope,row.dir,row.title);
        if (!saved.changes) {
          if (confirmed()) return;
          throw changed();
        }
        if (scope !== this.scope() || this.inventory.closed || !this.drive.currentRoot()) return;
        if (this.sql.prepare('SELECT 1 FROM itemdir WHERE (itemId=? AND manual=1) OR (dir=? AND itemId<>?)').get(id,row.dir,id)) return;
        if (this.sql.prepare("SELECT 1 FROM drivedirs WHERE dir=? AND place='kho'").get(row.dir)) {
          this.drive.setLink(id,row.dir);
        }
      });
      if (confirmed()) return;
      if (scope !== this.scope() || this.inventory.closed) throw changed();
      await this.refresh();
      if (!confirmed()) throw changed();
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
        this.write(() => {
          const row = this.check(input);
          if (input.action==='ignore' && row.canIgnore) {
            this.sql.prepare(`INSERT INTO drive_import(scope,dir,title,state,itemId,at) VALUES(?,?,?,'ignored','',?)
              ON CONFLICT(scope,dir) DO UPDATE SET state='ignored',at=excluded.at`).run(this.scope(),row.dir,row.title,this.now());
            this.observed.delete(row.dir);
          } else if (input.action==='restore' && row.kind==='ignored') {
            this.sql.prepare("UPDATE drive_import SET state='review' WHERE scope=? AND dir=? AND state='ignored'").run(this.scope(),row.dir);
          } else throw changed();
        });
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
