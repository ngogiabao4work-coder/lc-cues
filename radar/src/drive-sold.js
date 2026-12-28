'use strict';

const { randomUUID } = require('node:crypto');
const { folderNum, postFolderPhotos, rootKey } = require('./drive');
const { notionDriveSold } = require('./match');
const { DriveReturn } = require('./drive-return');

const SETTLE = 60000;
const MAX_GAP = 24 * 3600000;
const conflict = () => Object.assign(new Error('Thư mục hoặc mã hàng vừa thay đổi. Làm mới rồi kiểm tra lại.'), {http:409});
const dayInVietnam = time => new Date(time + 7 * 3600000).toISOString().slice(0,10);
const inStock = dir => dir.replace(/^Đã Bán\//, 'Kho/');
const soldDir = dir => dir.replace(/^Kho\//, 'Đã Bán/');
const signatureOf = members => JSON.stringify(members.map(({id,code,name,strong})=>[id,code,name,strong]));

// Lưu dấu lần thấy món trong Kho. Chỉ lần chuyển sau đó mới là yêu cầu bán.
// Các lần quét, kể cả khi khởi động lại, cùng sử dụng một quyết định cho từng thư mục.
class DriveSold {
  constructor(inventory, { write = notionDriveSold, restore, now = Date.now } = {}) {
    this.inventory = inventory;
    this.drive = inventory.drive;
    this.importer = inventory.driveImport;
    this.sql = inventory.db.db;
    this.now = now;
    this.write = write;
    this.busy = false;
    this.writing = '';
    this.sql.exec(`CREATE TABLE IF NOT EXISTS drive_sold_config (id INTEGER PRIMARY KEY, scope TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS drive_sold (
        scope TEXT NOT NULL, dir TEXT NOT NULL, state TEXT NOT NULL, revision TEXT NOT NULL,
        members TEXT NOT NULL, targets TEXT NOT NULL, detected INTEGER NOT NULL,
        guarded INTEGER NOT NULL, attempts INTEGER NOT NULL, nextAt INTEGER NOT NULL,
        PRIMARY KEY(scope,dir)
      );`);
    this.drive.driveSold = this;
    this.returns = new DriveReturn(this,signatureOf,restore);
    this.outstanding = this.sql.prepare(`SELECT state,targets,revision FROM drive_sold
      JOIN drive_sold_config USING(scope) WHERE id=1 AND scope=? AND state IN ('review','waiting','error') ORDER BY dir`);
  }

  // Dùng chung lượt lấy trạng thái sẵn có của Radar, không quét ảnh hay gọi Notion.
  currentRows() {
    const scope = this.importer.scope();
    if (!scope || !this.drive.currentRoot()) return [];
    return [...this.outstanding.all(scope), ...this.returns.pending(scope)];
  }

  summary() {
    const rows = this.currentRows();
    return { attention:rows.filter(r=>r.state !== 'waiting').length, revision:rows.map(r=>r.revision).join('.') };
  }

  pendingIds() {
    return new Set(this.currentRows().filter(r=>r.state === 'waiting').flatMap(r=>r.itemId || JSON.parse(r.targets)));
  }

  enabled(scope = this.importer.scope()) {
    return !!scope && this.sql.prepare('SELECT scope FROM drive_sold_config WHERE id=1').get()?.scope === scope;
  }

  // Đếm cả liên kết tay, mã đã bán, mã nhận đổi và liên kết riêng của Web.
  // Chỉ những trang Kho đang còn hàng, chưa có giao dịch, mới được chọn.
  groups() {
    const groups = new Map();
    const rows = this.sql.prepare(`SELECT i.id,i.name,i.stt,i.status,i.notionSaleStatus,i.saleDate,i.qty,m.dir,m.manual,m.score,
        w.v AS webLink, l.itemId IS NOT NULL OR o.itemId IS NOT NULL AS booked
      FROM items i LEFT JOIN itemdir m ON m.itemId=i.id
      LEFT JOIN web_settings w ON w.k='folder:'||i.id
      LEFT JOIN item_sold_local l ON l.itemId=i.id
      LEFT JOIN sales_order o ON o.itemId=i.id AND o.cancelledAt=0
      WHERE m.dir!='' OR w.v IS NOT NULL ORDER BY i.stt,i.id`);
    const root = rootKey(this.drive.root());
    for (const r of rows.all()) {
      const web = r.webLink && JSON.parse(r.webLink);
      const custom = web?.root && rootKey(web.root) === root ? web.dir : '';
      for (const dir of new Set([r.dir,custom].filter(Boolean).map(soldDir))) {
        if (!dir.startsWith('Đã Bán/')) continue;
        const prefix = folderNum(dir.split('/')[2]);
        const current = soldDir(r.dir || '') === dir;
        const strong = current && (!custom || soldDir(custom) === dir) && (r.manual || r.score === 1)
          && (!prefix || prefix.n === r.stt);
        const linked = current && r.stt > 0 && !prefix?.k && !r.id.startsWith('trade:');
        const eligible = linked && !r.booked && !this.drive.returning?.(r.id)
          && r.status === 'Còn hàng' && r.notionSaleStatus === 'Còn hàng';
        if (!groups.has(dir)) groups.set(dir,[]);
        groups.get(dir).push({id:r.id, name:r.name, code:String(r.stt).padStart(3,'0'), strong:!!strong, eligible, qty:r.qty,
          folder:linked ? r.dir : '', sold:!!r.booked || r.notionSaleStatus==='Đã bán', date:r.saleDate});
      }
    }
    return groups;
  }

  save(row, state, ids, { guarded=row.guarded, detected=row.detected, attempts=0, nextAt=0 } = {}) {
    this.sql.prepare(`INSERT OR REPLACE INTO drive_sold
      (scope,dir,state,revision,members,targets,detected,guarded,attempts,nextAt) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(row.scope,row.dir,state,randomUUID(),row.members,JSON.stringify(ids),detected,Number(guarded),attempts,nextAt);
  }

  // Chạy trong giao dịch quét Drive, trước khi Radar quyết định dừng đăng.
  observe({ switched=false, hasStock=true, hasSold=true } = {}) {
    // Chỉ lần quét thấy riêng nguồn mới xác nhận lại các thư mục theo dõi trước khi đổi gốc.
    if (switched) this.sql.prepare("UPDATE drive_sold SET guarded=1 WHERE state='watch'").run();
    if (switched) this.returns.guard();
    const scope = this.importer.scope();
    if (!scope) return;
    const enabled = this.enabled(scope);
    const saved = this.sql.prepare('SELECT * FROM drive_sold WHERE scope=?').all(scope);
    if (!enabled && !saved.length) return;
    const previous = new Map(saved.map(r=>[r.dir,r]));
    const groups = this.groups();
    const present = new Set(this.sql.prepare('SELECT dir FROM drivedirs').all().map(r=>r.dir));
    const protect = this.sql.prepare("UPDATE drivedirs SET place='review' WHERE dir=?");
    const now = this.now();
    if (this.returns.enabled(scope)) this.returns.observe(scope,groups,present,hasSold);
    for (const dir of new Set([...previous.keys(), ...groups.keys()])) {
      const old = previous.get(dir);
      const members = groups.get(dir) || [];
      const signature = signatureOf(members);
      const active = members.filter(i=>i.eligible).map(i=>i.id);
      const source = present.has(inStock(dir)), target = present.has(dir);
      if (target && (old?.guarded || members.length > 1 || source)) protect.run(dir);
      // Lượt quét giữa PATCH và phản hồi không được ghi đè quyết định đang gửi.
      if (dir===this.writing) continue;
      if (source && enabled) {
        if (old?.state !== 'watch' || !!old.guarded !== target || old.nextAt ||
            old.members !== signature || old.targets !== JSON.stringify(active)) {
          this.save({scope,dir,members:signature},'watch',active,{detected:0,guarded:target});
        }
        continue;
      }
      if (!enabled || !old) continue;
      if (!target) {
        // Drive có thể đồng bộ hai phía lệch nhịp. Ghi nhớ lần đầu mất nguồn,
        // chờ thư mục tái xuất hiện, đối chiếu lại nếu gián đoạn quá lâu.
        if (old.state === 'watch' && !old.nextAt) {
          this.sql.prepare('UPDATE drive_sold SET nextAt=? WHERE scope=? AND dir=?').run(now+MAX_GAP,scope,dir);
        }
        continue;
      }
      if (old.state === 'done') continue;
      const changed = signature !== old.members;
      const targets = JSON.parse(old.targets).filter(id=>active.includes(id));
      if (!targets.length) {
        this.save(old,'done',[],{guarded:old.guarded || changed});
        if (changed) protect.run(dir);
        continue;
      }
      if (old.state === 'watch' || changed) {
        const late = old.state === 'watch' && old.nextAt && now > old.nextAt;
        // Dòng nhiều cây: chuyển thư mục có thể chỉ vì bán một cây, nên phải hỏi.
        const review = old.guarded || !hasStock || changed || members.length !== 1 || !members[0].strong || members[0].qty > 1 || !!late;
        if (review) protect.run(dir);
        this.save({...old,members:signature},review ? 'review' : 'waiting',targets,
          {guarded:review,detected:old.detected || now,nextAt:now + SETTLE});
        if (review) this.inventory.db.log('warn','Kho → Cần kiểm tra → Thư mục ảnh: chọn mã đã bán cho thư mục vừa chuyển.');
      } else if (old.targets !== JSON.stringify(targets)) {
        this.save(old,old.state,targets,{nextAt:old.nextAt,attempts:old.attempts});
      }
    }
  }

  view() {
    const scope = this.importer.scope();
    const enabled = this.enabled(scope);
    const result = { enabled, returnEnabled:this.returns.enabled(scope), error:enabled ? this.importer.problem() : '', rows:[] };
    if (!enabled || !this.drive.currentRoot()) return result;
    const rows = this.sql.prepare(`SELECT * FROM drive_sold WHERE scope=? AND state IN ('review','waiting','error')
      ORDER BY detected,dir`).all(scope);
    const qty = this.sql.prepare('SELECT name,qty FROM items WHERE id=? AND qty>1');
    for (const row of rows) {
      const ids = JSON.parse(row.targets);
      const many = ids.map(id=>qty.get(id)).filter(Boolean);
      const items = JSON.parse(row.members).filter(([id])=>ids.includes(id)).map(([id,code,name])=>({id,code,name}));
      const reasons = {
        review:many.length ? many.map(i=>`${i.name} còn ${i.qty} cây`).join(', ')+'. Duyệt là bán hết. Chỉ bán một cây thì trả thư mục về Kho rồi bấm Ghi bán trong Kho.' :
          'Ảnh dùng chung hoặc liên kết cần kiểm tra. Chọn đúng mã đã bán.',
        waiting:row.attempts ? 'Đang chờ kết nối lại để đối chiếu Notion.' : 'Đang chờ xác nhận thư mục và đồng bộ Notion.',
        error:'Chưa xác nhận được trạng thái và ngày bán. Kiểm tra quyền và cột trong Kho Notion rồi thử lại.'
      };
      result.rows.push({dir:row.dir,revision:row.revision,date:dayInVietnam(row.detected),items,kind:row.state,reason:reasons[row.state]});
    }
    result.rows.push(...this.returns.view(scope));
    return result;
  }

  async act(input = {}) {
    if (this.busy) throw Object.assign(new Error('Đang đồng bộ bán từ Drive. Vui lòng thử lại.'), {http:409});
    this.busy = true;
    try {
      const scope = this.importer.scope();
      if (input.action === 'enableReturn' || input.direction === 'return') {
        return await this.returns.act(input,scope,conflict);
      }
      if (input.action === 'enable' && typeof input.enabled === 'boolean') {
        if (input.enabled) {
          await this.importer.refresh();
          if (!scope || scope !== this.importer.scope()) throw conflict();
          if (this.enabled(scope)) return;
        }
        this.sql.exec('SAVEPOINT drive_sold_toggle');
        try {
          this.sql.prepare("DELETE FROM drive_sold WHERE state='watch'").run();
          this.sql.prepare("UPDATE drive_sold SET state='done',guarded=1 WHERE state!='done'").run();
          this.sql.prepare('INSERT OR REPLACE INTO drive_sold_config VALUES(1,?)').run(input.enabled ? scope : '');
          this.returns.reset('');
          if (input.enabled) this.observe();
          this.sql.exec('RELEASE drive_sold_toggle');
        } catch (error) {
          this.sql.exec('ROLLBACK TO drive_sold_toggle; RELEASE drive_sold_toggle');
          throw error;
        }
        return;
      }

      if (!this.enabled(scope) || !['approve','ignore','retry'].includes(input.action) ||
          typeof input.dir !== 'string' || typeof input.revision !== 'string') throw conflict();
      await this.importer.refresh();
      const row = this.sql.prepare('SELECT * FROM drive_sold WHERE scope=? AND dir=? AND revision=?')
        .get(scope,input.dir,input.revision);
      if (!row || scope !== this.importer.scope() || !this.enabled(scope)) throw conflict();
      const ids = JSON.parse(row.targets);
      if (input.action === 'ignore' && ['review','error'].includes(row.state)) {
        this.save(row,'done',[],{guarded:true});
        this.sql.prepare("UPDATE drivedirs SET place='review' WHERE dir=?").run(row.dir);
      } else if (input.action === 'approve' && row.state === 'review') {
        if (!Array.isArray(input.itemIds) || !input.itemIds.length || input.itemIds.some(id=>!ids.includes(id))) throw conflict();
        this.save(row,'waiting',ids.filter(id=>input.itemIds.includes(id)));
      } else if (input.action === 'retry' && row.state === 'error') {
        this.save(row,'waiting',ids);
      } else throw conflict();
    } finally {
      this.busy = false;
    }
  }

  // Hàng đợi tồn tại qua lần mở lại. Mỗi lượt ghi một mã, đọc lại trang
  // trước khi thử lại để xử lý cả trường hợp máy chủ đã nhận nhưng mất phản hồi.
  async pushOne() {
    const sync = this.inventory;
    if (this.busy || sync.closed || sync.pull || sync.notions.error || !sync.lastDriveImportScope) return;
    const scope = sync.lastDriveImportScope;
    const row = this.sql.prepare(`SELECT * FROM drive_sold WHERE scope=? AND state='waiting' AND nextAt<=?
      AND EXISTS (SELECT 1 FROM drivedirs WHERE dir=drive_sold.dir)
      ORDER BY nextAt,detected,dir LIMIT 1`).get(scope,this.now());
    if (!row) return this.returns.pushOne(scope);
    if (!this.enabled(scope) || scope !== this.importer.scope() || this.importer.problem()) return;
    this.busy = true;
    const settings = sync.db.getSettings();
    const [id,...remaining] = JSON.parse(row.targets);
    const current = () => !sync.closed && this.enabled(scope) && scope === this.importer.scope() &&
      sync.db.getSettings().notionToken === settings.notionToken &&
      !!this.sql.prepare('SELECT 1 FROM drive_sold WHERE scope=? AND dir=? AND revision=?').get(scope,row.dir,row.revision);
    const canWrite = async () => {
      const root = this.drive.root();
      const [stock,from,to] = await Promise.all([
        postFolderPhotos(root,'Kho'),postFolderPhotos(root,inStock(row.dir)),postFolderPhotos(root,row.dir)
      ]);
      if (stock.state !== 'ready' || from.state !== 'missing' || to.state !== 'ready' || !current() || this.importer.problem()) return false;
      const group = this.groups().get(row.dir) || [];
      if (signatureOf(group) !== row.members || !group.some(i=>i.id===id && i.eligible && i.folder===row.dir)) return false;
      this.returns.markSending(scope,row.dir,id);
      this.writing = row.dir;
      return true;
    };
    try {
      if (await sync.backgroundDrive() === null || !current() ||
          !this.sql.prepare('SELECT 1 FROM drivedirs WHERE dir=?').get(row.dir)) return;
      const result = await this.write(settings.notionToken,id,settings.notionSyncedSource,dayInVietnam(row.detected),canWrite);
      sync.notionWrites++;
      sync.notions.nextAt = 0;
      if (!current()) return;
      this.importer.write(()=>{
        this.sql.prepare(`UPDATE items SET status='Đã bán',notionSaleStatus='Đã bán',saleDate=? WHERE id=?`)
          .run(result.date,id);
        this.returns.confirmSale(scope,row.dir,id);
        this.save(row,remaining.length ? 'waiting' : 'done',remaining);
      });
      sync.db.invalidateItemCache();
      sync.db.stockIndex?.sync();
      sync.afterDrive?.(false);
      sync.db.log('info','Đã xác nhận trạng thái và ngày bán từ Drive trên Notion.');
    } catch (err) {
      if (!current()) return;
      const attempts = row.attempts + 1;
      const retry = !err.status || err.status === 408 || err.status === 429 || err.status >= 500;
      const delay = Math.max(err.retryAfter || 0,Math.min(600000,30000 * 2 ** Math.min(attempts-1,5)));
      this.save(row,retry ? 'waiting' : 'error',[id,...remaining],{attempts,nextAt:this.now()+delay});
      if (!retry || attempts === 1) sync.db.log('warn',retry ?
        'Ghi bán từ Drive chưa có phản hồi. Radar sẽ đối chiếu lại.' :
        'Cần kiểm tra ghi bán trong Kho → Cần kiểm tra → Thư mục ảnh.');
    } finally {
      this.writing = '';
      this.busy = false;
    }
  }
}

module.exports = { DriveSold };
