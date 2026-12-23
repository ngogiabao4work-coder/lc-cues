'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { postFolderPhotos } = require('./drive');
const { notionDriveReturn } = require('./match');

const stock = dir => dir.replace(/^Đã Bán\//,'Kho/');
const SETTLE = 60000;
const MAX_GAP = 24 * 3600000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Mỗi mã có một quyết định riêng, kể cả khi nhiều mã nối cùng thư mục.
// Chỉ quan sát một đường dẫn trong Đã Bán mới tạo được mốc theo dõi.
class DriveReturn {
  constructor(sold, signatureOf, restore = notionDriveReturn) {
    this.sold = sold;
    this.sync = sold.inventory;
    this.sql = sold.sql;
    this.now = sold.now;
    this.signatureOf = signatureOf;
    this.restore = restore;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS drive_return_config (id INTEGER PRIMARY KEY, scope TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS drive_return (
        scope TEXT NOT NULL, dir TEXT NOT NULL, itemId TEXT NOT NULL, members TEXT NOT NULL,
        state TEXT NOT NULL, revision TEXT NOT NULL, guarded INTEGER NOT NULL, autoDate TEXT NOT NULL DEFAULT '',
        sending INTEGER NOT NULL DEFAULT 0, stamp TEXT NOT NULL DEFAULT '', approved INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope,dir,itemId)
      );
      CREATE TABLE IF NOT EXISTS drive_return_log (
        revision TEXT PRIMARY KEY, scope TEXT NOT NULL, itemId TEXT NOT NULL, at INTEGER NOT NULL,
        approved INTEGER NOT NULL, clearedDate TEXT NOT NULL, localSale TEXT NOT NULL
      );`);
    this.open = this.sql.prepare(`SELECT r.* FROM drive_return r JOIN drive_return_config c USING(scope)
      WHERE c.id=1 AND scope=? AND r.state!='watch' ORDER BY dir,itemId`);
    this.find = this.sql.prepare('SELECT * FROM drive_return WHERE scope=? AND dir=? AND itemId=?');
    this.drop = this.sql.prepare('DELETE FROM drive_return WHERE revision=?');
  }

  enabled(scope) {
    return this.sold.enabled(scope) && this.sql.prepare('SELECT scope FROM drive_return_config WHERE id=1').get()?.scope === scope;
  }

  reset(scope) {
    this.sql.exec('DELETE FROM drive_return');
    this.sql.prepare('INSERT OR REPLACE INTO drive_return_config VALUES(1,?)').run(scope);
  }

  guard() {
    this.sql.exec("UPDATE drive_return SET guarded=1,approved=0,stamp=''");
  }

  pending(scope) { return this.open.all(scope); }

  markSending(scope,dir,id) {
    this.sql.prepare("UPDATE drive_return SET sending=1 WHERE scope=? AND dir=? AND itemId=? AND state='watch'")
      .run(scope,dir,id);
  }

  confirmSale(scope,dir,id,result) {
    // Ngày đã có sẵn, kể cả trùng hôm nay, vẫn là ngày người dùng nhập.
    this.sql.prepare('UPDATE drive_return SET sending=0,autoDate=? WHERE scope=? AND dir=? AND itemId=?')
      .run(result.addedDate ? result.date : '',scope,dir,id);
  }

  change(row,state,{stamp=row.stamp,approved=false,attempts=0,nextAt=0}={}) {
    this.sql.prepare(`UPDATE drive_return SET revision=?,state=?,stamp=?,approved=?,attempts=?,nextAt=?
      WHERE revision=?`).run(randomUUID(),state,stamp,Number(approved),attempts,nextAt,row.revision);
  }

  // Ràng buộc nút duyệt vào đúng thông tin đã hiển thị. Không đưa hồ sơ khách vào phản hồi giao diện.
  inspect(row) {
    const id = row.itemId;
    const item = this.sql.prepare(`SELECT stt,name,status,notionSaleStatus,saleDate,soldPrice,customerIds,customerPending
      FROM items WHERE id=?`).get(id);
    if (!item) return null;
    const order = this.sql.prepare('SELECT id,notionState FROM sales_order WHERE itemId=? AND cancelledAt=0').get(id);
    const hold = this.sql.prepare("SELECT id,revision FROM sales_lead WHERE itemId=? AND stage='deposit'").get(id);
    const local = this.sql.prepare('SELECT * FROM item_sold_local WHERE itemId=?').get(id);
    const completion = this.sync.saleWorkflow?.saleCheck?.completion(id);
    const payment = local && this.sql.prepare('SELECT * FROM sales_payment WHERE ref=?').get('l:'+id);
    const costs = local && this.sql.prepare('SELECT id FROM sales_expense WHERE ref=? ORDER BY id').all('l:'+id);
    const customers = JSON.parse(item.customerIds).sort();
    const reasons = [];
    if (order) reasons.push('Đơn #'+order.id+' cần xử lý trong chi tiết đơn');
    if (hold) reasons.push('Đang giữ cọc');
    if (local || completion) reasons.push('Đã ghi bán trên máy');
    if (payment?.receivedAt) reasons.push('Đã ghi nhận thu tiền');
    if (item.soldPrice !== null) reasons.push('Đã có giá chốt');
    if (customers.length) reasons.push('Đã nối khách');
    if (item.customerPending) reasons.push('Chưa đọc đủ thông tin khách');
    const expected = {price:item.soldPrice,customerIds:customers,date:item.saleDate,status:item.notionSaleStatus,
      customerSource:this.sync.db.getSettings().notionCustomerSource,stt:item.stt};
    const blocked = !!(order || hold || local?.orderId || item.customerPending ||
      !['Đã bán','Còn hàng'].includes(item.notionSaleStatus));
    const stamp = digest([item,expected.customerSource,order,hold,local,completion,payment,costs]);
    return {stamp,item,expected,reasons,orderId:order?.id,blocked,local,completion,payment};
  }

  observe(scope,groups,present,hasSold) {
    const now = this.now();
    const arm = this.sql.prepare(`INSERT OR REPLACE INTO drive_return
      (scope,dir,itemId,members,state,revision,guarded,autoDate,sending) VALUES(?,?,?,?,'watch',?,?,?,?)`);
    for (const [dir,members] of groups) {
      if (!present.has(dir) || this.sold.writing===dir) continue;
      const signature = this.signatureOf(members);
      for (const member of members) {
        if (member.folder !== dir) continue;
        const old = this.find.get(scope,dir,member.id);
        const both = present.has(stock(dir));
        if (both && !old) continue;
        const autoDate = member.sold && old?.autoDate === member.date ? member.date : '';
        if (old?.state==='watch' && old.members===signature && !!old.guarded===both && !old.nextAt && old.autoDate===autoDate) continue;
        arm.run(scope,dir,member.id,signature,randomUUID(),Number(both),autoDate,old?.sending || 0);
      }
    }

    for (const row of this.sql.prepare('SELECT * FROM drive_return WHERE scope=?').all(scope)) {
      if (this.sold.writing===row.dir) continue;
      const dir = stock(row.dir);
      if (present.has(row.dir)) {
        if (present.has(dir) && !row.guarded) this.changeToWatch(row);
        continue;
      }
      if (!present.has(dir)) {
        if (row.state !== 'watch') this.changeToWatch(row);
        else if (!row.nextAt) this.sql.prepare('UPDATE drive_return SET nextAt=? WHERE revision=?').run(now+MAX_GAP,row.revision);
        continue;
      }
      const members = groups.get(row.dir) || [];
      const member = members.find(m=>m.id===row.itemId && m.folder===dir);
      if (member && !member.sold && !row.sending) {
        this.drop.run(row.revision);
        continue;
      }
      const info = this.inspect(row);
      if (!hasSold || !member || !info) {
        if (row.state!=='error' || row.stamp) this.change(row,'error',{stamp:''});
        continue;
      }
      const signature = this.signatureOf(members);
      if (row.state!=='watch' && row.stamp===info.stamp && signature===row.members) continue;
      const guard = row.guarded || signature!==row.members || members.length!==1 || !member.strong ||
        (row.state==='watch' && row.nextAt && now>row.nextAt);
      this.sql.prepare('UPDATE drive_return SET members=?,guarded=? WHERE revision=?')
        .run(signature,Number(!!guard),row.revision);
      const review = guard || row.state!=='watch' || info.blocked || info.reasons.length;
      this.change(row,review ? 'review' : 'waiting',{stamp:info.stamp,nextAt:now+SETTLE});
      if (review) this.sync.db.log('warn','Điều khiển → Drive → Notion: có mã vừa chuyển về Kho cần duyệt.');
    }
  }

  changeToWatch(row) {
    this.sql.prepare(`UPDATE drive_return SET state='watch',revision=?,guarded=1,stamp='',approved=0,nextAt=?
      WHERE revision=?`).run(randomUUID(),this.now()+MAX_GAP,row.revision);
  }

  view(scope) {
    return this.pending(scope).map(row=>{
      const info = this.inspect(row);
      const [,code,name] = JSON.parse(row.members).find(([id])=>id===row.itemId) || [];
      const reasons = info?.reasons || [];
      if (row.guarded) reasons.unshift('Ảnh dùng chung hoặc liên kết đã thay đổi');
      const reason = {
        review: reasons.join(' · ') || 'Thông tin bán vừa thay đổi. Kiểm tra trước khi trả kho.',
        error:'Kiểm tra lại hai thư mục Drive, mã liên kết và quyền đọc Kho, khách hàng trên Notion.',
        waiting:row.attempts ? 'Đang chờ kết nối để kiểm tra lại Notion.' : 'Đang đối chiếu trước khi trả về Còn hàng.'
      };
      return {direction:'return',dir:stock(row.dir),revision:row.revision,kind:row.state,reason:reason[row.state],
        items:[{id:row.itemId,code,name}],orderId:info?.orderId,blocked:!info || info.blocked || info.stamp!==row.stamp,
        local:!!info?.local,clearDate:!!row.autoDate && row.autoDate===info?.item.saleDate};
    });
  }

  async act(input,scope,conflict) {
    const importer = this.sold.importer;
    if (!this.sold.enabled(scope)) throw conflict();
    if (input.action==='enableReturn' && input.enabled===false) return importer.write(()=>this.reset(''));
    await importer.refresh();
    if (scope!==importer.scope() || !this.sold.enabled(scope)) throw conflict();
    if (input.action==='enableReturn' && input.enabled===true) {
      if (!this.enabled(scope)) importer.write(()=>{
        this.reset(scope);
        this.sold.observe();
      });
      return;
    }
    const row = this.pending(scope).find(r=>r.revision===input.revision && stock(r.dir)===input.dir);
    if (!row || !['review','error'].includes(row.state)) throw conflict();
    if (input.action==='ignore') {
      this.drop.run(row.revision);
      return;
    }
    if (input.action==='retry' && row.state==='error' && row.stamp) {
      this.change(row,'waiting',{approved:row.approved});
      return;
    }
    const info = this.inspect(row);
    if (input.action!=='approve' || row.state!=='review' || !info || info.blocked || info.stamp!==row.stamp ||
        input.confirm!==true || input.itemId!==row.itemId) throw conflict();
    this.change(row,'waiting',{approved:true});
  }

  finish(row,info,result) {
    this.sold.importer.write(()=>{
      const id = row.itemId;
      const sale = info.local ? JSON.stringify({sale:info.local,completion:info.completion,payment:info.payment}) : '';
      this.sql.prepare('INSERT INTO drive_return_log VALUES(?,?,?,?,?,?,?)')
        .run(row.revision,row.scope,id,this.now(),row.approved,result.date ? '' : row.autoDate,sale);
      if (info.local) {
        // Tách khoản thu và chi cũ khỏi lần bán kế tiếp cùng mã.
        for (const table of ['sales_payment','sales_expense']) {
          this.sql.prepare('UPDATE '+table+' SET ref=? WHERE ref=?').run('r:'+row.revision,'l:'+id);
        }
        this.sql.prepare('DELETE FROM item_sold_local WHERE itemId=? AND orderId=0').run(id);
      }
      this.sql.prepare(`UPDATE items SET status='Còn hàng',notionSaleStatus='Còn hàng',saleDate=?,
        price=CASE WHEN ? THEN ? ELSE price END,updatedAt=? WHERE id=?`)
        .run(result.date,Number(!!info.local || result.price!==undefined),result.price ?? null,this.now(),id);
      this.drop.run(row.revision);
      this.sold.observe();
    });
    this.sync.db.invalidateItemCache();
    this.sync.db.stockIndex?.sync();
    this.sync.afterDrive?.(false);
    this.sync.db.log('info','Đã xác nhận Còn hàng trên Notion sau khi chuyển ảnh về Kho.');
  }

  async pushOne(scope) {
    const {sold,sync} = this;
    const row = this.pending(scope).find(r=>r.state==='waiting' && r.nextAt<=this.now());
    if (!row || !this.enabled(scope) || sold.importer.problem() || sold.importer.scope()!==scope) return;
    const settings = sync.db.getSettings();
    const id = row.itemId;
    const current = () => !sync.closed && this.enabled(scope) && sold.importer.scope()===scope &&
      sync.db.getSettings().notionToken===settings.notionToken &&
      this.find.get(scope,row.dir,id)?.revision===row.revision;
    const verified = () => {
      if (!current() || sold.importer.problem()) return false;
      const info = this.inspect(row);
      const members = sold.groups().get(row.dir) || [];
      return info && !info.blocked && info.stamp===row.stamp && (row.approved || (!info.reasons.length && !row.guarded)) &&
        this.signatureOf(members)===row.members && members.some(m=>m.id===id && m.folder===stock(row.dir));
    };
    const canWrite = async () => {
      const root = sold.drive.root();
      const [base,from,to] = await Promise.all(['Đã Bán',row.dir,stock(row.dir)].map(dir=>postFolderPhotos(root,dir)));
      if (base.state!=='ready' || from.state!=='missing' || to.state!=='ready' || !verified()) return false;
      sold.writing = row.dir;
      return true;
    };
    sold.busy = true;
    try {
      if (await sync.backgroundDrive()===null || !verified()) return;
      const info = this.inspect(row);
      const expected = {...info.expected,autoDate:row.autoDate,approved:!!row.approved};
      const result = await this.restore(settings.notionToken,id,settings.notionSyncedSource,expected,canWrite);
      sync.notionWrites++;
      sync.notions.nextAt = 0;
      if (verified()) {
        sold.writing = '';
        this.finish(row,info,result);
      } else if (current() && sold.drive.links().get(id)?.dir===row.dir) {
        // Thư mục lại sang Đã Bán trong lúc Notion đang nhận lệnh trả.
        // Đối chiếu lần bán mới sau khi đã đọc được tồn vừa khôi phục.
        const watch = this.sql.prepare("SELECT targets FROM drive_sold WHERE scope=? AND dir=? AND state='watch'")
          .get(scope,row.dir);
        if (watch) {
          const targets = [...new Set([...JSON.parse(watch.targets),id])];
          this.sql.prepare("UPDATE drive_sold SET guarded=1,targets=?,revision=? WHERE scope=? AND dir=?")
            .run(JSON.stringify(targets),randomUUID(),scope,row.dir);
        }
      }
    } catch (error) {
      if (!current()) return;
      if (error.review) {
        this.change(row,'review');
        sync.notions.nextAt = 0;
        return;
      }
      const attempts = row.attempts+1;
      const retry = !error.status || [408,429].includes(error.status) || error.status>=500;
      const delay = Math.max(error.retryAfter || 0,Math.min(600000,30000 * 2**Math.min(attempts-1,5)));
      this.change(row,retry ? 'waiting' : 'error',{approved:row.approved,attempts,nextAt:this.now()+delay});
      if (!retry || attempts===1) sync.db.log('warn','Chưa xác nhận trả kho. Xem Điều khiển → Drive → Notion.');
    } finally {
      sold.writing = '';
      sold.busy = false;
    }
  }
}

module.exports = { DriveReturn };
