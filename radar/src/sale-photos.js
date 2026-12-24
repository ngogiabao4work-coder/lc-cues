'use strict';
/* Ảnh của món vừa bán hoặc vừa hoàn. Chạy riêng với tiền và tồn kho:
   thư mục đang bị khoá, Drive chưa mở hay đổi chỗ thì bước này tự thử lại, đơn vẫn ghi hoặc hoàn xong. */
const fs = require('node:fs');
const path = require('node:path');

const TRIES = 8;
const conflict = message => Object.assign(new Error(message), { http: 409, status: 409 });
// Drive chưa sẵn sàng thì đợi rồi thử lại, không bắt bấm tay ngay.
const notYet = message => new Error(message);
const safeError = error => String(error.message || error).slice(0, 240);
const delay = tries => Math.min(600000, 30000 * 2 ** Math.min(tries, 5));

function schema(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS photo_return (
    itemId TEXT PRIMARY KEY, orderId INTEGER NOT NULL, plan TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', tries INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL DEFAULT 0)`);
}

class SalePhotos {
  constructor({ db, drive, sales, inventory, now = Date.now }) {
    Object.assign(this, { db, drive, sales, inventory, now, x: db.db });
    schema(this.x);
    this.waiting = this.x.prepare('SELECT 1 FROM photo_return WHERE itemId=?');
    // Ảnh còn nằm trong Đã Bán vì chưa trả kịp thì món vẫn là hàng còn bán.
    drive.returning = itemId => !!this.waiting.get(itemId);
  }

  sharedOwners(dir, itemId) {
    return this.x.prepare(`SELECT COALESCE(NULLIF(it.name, ''), link.itemId) AS name
      FROM itemdir link LEFT JOIN items it ON it.id = link.itemId
      WHERE link.dir = ? COLLATE NOCASE AND link.itemId != ? ORDER BY name`).all(dir, itemId).map(row => row.name);
  }

  /* Chỉ chấp nhận <gốc>/<Kho|Đã Bán>/<loại>/<tên món> */
  folderPath(rel) {
    this.drive.requireCurrentRoot?.();
    const root = this.drive.root(); if (!root) throw new Error('Chưa đặt thư mục ảnh gậy');
    const parts = String(rel).split('/');
    if (parts.length !== 3 || parts.some(p => !p || p === '.' || p === '..' || /[\\/]/.test(p)) || !['Kho', 'Đã Bán'].includes(parts[0])) throw new Error('Đường dẫn thư mục không hợp lệ');
    const abs = path.resolve(root, ...parts);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error('Đường dẫn thư mục không hợp lệ');
    return { abs, parts, root };
  }

  entry(dir, createParents = false) {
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

  checkRoot(root) {
    const current = this.drive.root();
    if (!current) throw conflict('Chưa đặt thư mục ảnh trên Drive. Chọn thư mục trong Cài đặt rồi thử lại.');
    if (root && path.relative(root, path.resolve(current))) throw conflict('Thư mục gốc Drive đã đổi. Chọn lại thư mục lúc ghi bán để tiếp tục.');
    return path.resolve(current);
  }

  free(dir, itemId) {
    const taken = rel => this.entry(rel).identity || this.sharedOwners(rel, itemId).length;
    let to = dir;
    for (let suffix = 2; taken(to); suffix++) to = `${dir} (${suffix})`;
    return to;
  }

  plan(order, root) {
    const itemId = order.itemId;
    const link = this.x.prepare('SELECT dir,manual FROM itemdir WHERE itemId=?').get(itemId);
    if (link?.manual && !link.dir) return { root, skipped: true };
    if (!link?.dir) throw conflict('Chưa nối thư mục ảnh của món. Nối ảnh trên Drive rồi thử lại.');
    const { parts } = this.folderPath(link.dir);
    if (parts[0] !== 'Kho') throw conflict('Ảnh không còn trong Kho. Kiểm tra liên kết trước khi thử lại.');
    const owners = this.sharedOwners(link.dir, itemId);
    if (owners.length) throw conflict('Ảnh dùng chung với ' + owners.join(', ') + '. Tách và nối thư mục riêng rồi thử lại.');
    const source = this.entry(link.dir);
    if (!source.identity) throw notYet('Thư mục ảnh trong Kho chưa đọc được. Kiểm tra Google Drive.');
    return { root, from: link.dir, to: this.free(['Đã Bán', parts[1], parts[2]].join('/'), itemId), identity: source.identity };
  }

  /* Drive có thể cấp số mới cho thư mục cũ, nên căn cứ là đường dẫn đang nối với món.
     Số thư mục chỉ dùng khi cả hai nơi đều có thư mục, để biết đã chuyển rồi hay chưa. */
  move(itemId, from, to, identity) {
    if (this.sharedOwners(from, itemId).length) throw conflict('Thư mục ảnh đang dùng chung với món khác. Tách và nối thư mục riêng rồi thử lại.');
    const source = this.entry(from), target = this.entry(to, true);
    if (!source.identity && !target.identity) throw notYet('Không thấy thư mục ảnh ở cả Kho và Đã Bán. Kiểm tra Google Drive.');
    let dest = to;
    if (source.identity && !(target.identity && target.identity === identity)) {
      dest = this.free(to, itemId);
      fs.renameSync(source.abs, this.entry(dest, true).abs);
    }
    this.x.prepare('UPDATE itemdir SET dir=?,manual=1,t=? WHERE itemId=?').run(dest, this.now(), itemId);
    return dest;
  }

  // Đưa thư mục đang ở Đã Bán về Kho.
  putBack(itemId) {
    const { dir = '' } = this.x.prepare('SELECT dir FROM itemdir WHERE itemId=?').get(itemId) || {};
    if (dir.startsWith('Đã Bán/')) this.sales.transaction(() => this.move(itemId, dir, dir.replace('Đã Bán', 'Kho'), ''));
  }

  // Mỗi nhịp xử lý một đơn và mọi thư mục đang chờ trả.
  push() {
    this.pushOrder();
    this.pushReturns();
  }

  pushOrder() {
    const x = this.x, now = this.now();
    const order = x.prepare(`SELECT * FROM sales_order WHERE cancelledAt=0 AND driveState IN ('queued','moving') AND driveNextAt<=?
      AND notionState NOT LIKE 'undo_%' ORDER BY driveNextAt,id LIMIT 1`).get(now);
    if (!order) return;
    try {
      let plan = JSON.parse(order.driveData);
      if (!plan.to && !plan.skipped) {
        // Ghi đường dẫn dự kiến trước khi chuyển. Sau khi mở lại app, nhận biết đúng thư mục đã chuyển.
        plan = this.plan(order, this.checkRoot(plan.root));
        this.sales.transaction(() => {
          x.prepare("UPDATE sales_order SET driveData=?,driveState='moving' WHERE id=?").run(JSON.stringify(plan), order.id);
          if (!plan.skipped) x.prepare('UPDATE itemdir SET manual=1 WHERE itemId=?').run(order.itemId);
        });
      }
      this.sales.transaction(() => {
        if (!plan.skipped) {
          this.checkRoot(plan.root);
          const link = x.prepare('SELECT dir FROM itemdir WHERE itemId=?').get(order.itemId);
          if (![plan.from, plan.to].includes(link?.dir)) throw conflict('Liên kết thư mục ảnh đã đổi. Kiểm tra lại trước khi tiếp tục.');
          plan.to = this.move(order.itemId, plan.from, plan.to, plan.identity);
        }
        x.prepare("UPDATE sales_order SET driveState=?,driveData=?,driveError='',driveTries=0 WHERE id=?")
          .run(plan.skipped ? 'skipped' : 'sent', JSON.stringify(plan), order.id);
      });
      if (!plan.skipped) this.inventory.refreshDrive(false);
    } catch (error) {
      const tries = order.driveTries + 1, wait = !error.http && tries < TRIES;
      x.prepare('UPDATE sales_order SET driveState=?,driveError=?,driveTries=?,driveNextAt=? WHERE id=?')
        .run(wait ? 'queued' : 'blocked', safeError(error), tries, wait ? now + delay(tries) : 0, order.id);
    }
  }

  // Gọi trong giao dịch hoàn đơn. Tiền và tồn được hoàn ngay, thư mục trả sau.
  giveBack(order) {
    const plan = JSON.parse(order.driveData);
    if (plan.to) this.x.prepare('INSERT OR REPLACE INTO photo_return(itemId,orderId,plan) VALUES(?,?,?)')
      .run(order.itemId, order.id, order.driveData);
  }

  pushReturns() {
    const x = this.x, now = this.now();
    let moved = 0;
    for (const row of x.prepare('SELECT * FROM photo_return WHERE nextAt<=? ORDER BY orderId').all(now)) {
      try {
        this.sales.transaction(() => {
          const plan = JSON.parse(row.plan);
          const link = x.prepare('SELECT dir FROM itemdir WHERE itemId=?').get(row.itemId);
          // Đã bán lại, hoặc em đã tự nối chỗ khác, thì thôi không động vào thư mục nữa.
          if (link?.dir === plan.to && !this.sales.activeOrder(row.itemId)) {
            this.checkRoot(plan.root);
            this.move(row.itemId, plan.to, plan.from, '');
            moved++;
          }
          x.prepare('DELETE FROM photo_return WHERE itemId=?').run(row.itemId);
        });
      } catch (error) {
        x.prepare('UPDATE photo_return SET error=?,tries=tries+1,nextAt=? WHERE itemId=?')
          .run(safeError(error), now + delay(row.tries + 1), row.itemId);
        if (!row.tries) this.db.log('warn', 'Đã hoàn đơn, chưa trả được ảnh về Kho: ' + safeError(error) + ' Radar sẽ thử lại.');
      }
    }
    if (moved) this.inventory.refreshDrive(false);
  }

  retry(orderId) {
    this.x.prepare("UPDATE sales_order SET driveState='queued',driveError='',driveTries=0,driveNextAt=0 WHERE id=? AND driveState IN ('blocked','queued')").run(orderId);
    this.x.prepare('UPDATE photo_return SET nextAt=0 WHERE orderId=?').run(orderId);
  }
}

module.exports = { SalePhotos, schema };
