'use strict';

const {createHash}=require('node:crypto');
const {clean,fold,invalid}=require('./needs-match');
const {typeOf}=require('./match');
const {specs}=require('./web/validate');

const kinds=['delivery','experience','accessory'];

function accessory(order,webSpec) {
  let details={};
  try {details=specs(JSON.parse(webSpec));} catch {}
  const item=fold(details.type || order.itemName);
  const type=typeOf(item)[0];
  if(type==='bao' || /^(case|tui)\b/.test(item))return 'túi đựng phụ kiện cho bao';
  if(type==='ngon' || type==='chuoi' || /^(shaft|butt)\b/.test(item)) {
    const part=type==='ngon' || item.startsWith('shaft')?'ngọn':'chuôi';
    if(details.joint)return 'nắp bảo vệ ren '+details.joint+' cho '+part;
    if(part==='ngọn')return 'khăn lau ngọn';
    return 'nắp bảo vệ chuôi sau khi kiểm tra loại ren';
  }
  if(type==='pha' || type==='nhay')return 'bao có thêm ngăn cho cơ phá hoặc nhảy';
  if(/\b(phan|gang|khan|tay|phu kien)\b/.test(item))return 'túi đựng phụ kiện';
  return 'bao cơ theo kích thước cây';
}

// Lịch thuộc đúng lần bán, không gắn lại vào khách mới khi bán lại cùng cây.
function orderKey(order) {
  const buyer=order.facebookLink||order.contact||order.personId||order.name;
  return createHash('sha256').update(JSON.stringify([order.id,order.at,order.itemId,
    order.leadId,order.channel,buyer])).digest('hex');
}

class CustomerCare {
  constructor(source,local) {
    this.x=source;
    this.db=local;
    local.exec(`CREATE TABLE IF NOT EXISTS customer_care (
      ref TEXT NOT NULL, orderId INTEGER NOT NULL, kind TEXT NOT NULL,
      dueAt INTEGER NOT NULL, draft TEXT NOT NULL, doneAt INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(ref,kind));
      CREATE INDEX IF NOT EXISTS customer_care_due ON customer_care(dueAt) WHERE doneAt=0 AND dueAt>0;`);
    const finance=source.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='sales_payment'").get();
    const saleChannel=source.prepare("SELECT 1 FROM pragma_table_info('item_sold_local') WHERE name='channel'").get()
      ? "COALESCE(s.channel,'facebook')" : "'facebook'";
    const channel=finance?'COALESCE(p.channel,'+saleChannel+')':saleChannel;
    this.orders=`SELECT o.id,o.leadId,o.itemId,o.itemName,o.amount,o.at,o.cancelledAt,o.notionState,
      l.personId, COALESCE(NULLIF(s.customerName,''),l.name,'') name,s.facebookLink,s.saleDate,
      ${channel} channel, ${finance?"p.contact,p.delivery":"'' contact,'' delivery"}
      FROM sales_order o LEFT JOIN sales_lead l ON l.id=o.leadId
      LEFT JOIN item_sold_local s ON s.orderId=o.id AND s.itemId=o.itemId
      ${finance?"LEFT JOIN sales_payment p ON p.ref='o:'||o.id":''}`;
    this.find=source.prepare(this.orders+' WHERE o.id=?');
  }

  eligible(order) {
    return order && !order.cancelledAt && !order.notionState.startsWith('undo_') &&
      !['cancelled','returned'].includes(order.delivery);
  }

  due(now) {
    const rows=this.db.prepare('SELECT ref,orderId,kind,dueAt FROM customer_care WHERE doneAt=0 AND dueAt>0 AND dueAt<=?');
    let count=0;
    for(const row of rows.iterate(now)) {
      const order=this.find.get(row.orderId);
      if(this.eligible(order) && orderKey(order)===row.ref)count++;
    }
    return {count};
  }

  tasks(order) {
    const webSpec=this.x.prepare('SELECT webSpec FROM items WHERE id=?').get(order.itemId)?.webSpec;
    const ref=orderKey(order);
    const rows=this.db.prepare('SELECT kind,dueAt,draft,doneAt,revision FROM customer_care WHERE ref=?').all(ref);
    return {ref,accessory:accessory(order,webSpec),tasks:kinds.map(kind=>
      rows.find(row=>row.kind===kind) || {kind,dueAt:0,draft:'',doneAt:0,revision:0})};
  }

  save(b,now) {
    if(!Number.isSafeInteger(b.orderId) || !kinds.includes(b.kind) || !Number.isSafeInteger(b.revision))
      invalid('Kiểm tra lại đơn và loại hẹn.');
    const order=this.find.get(b.orderId);
    if(!this.eligible(order) || orderKey(order)!==b.ref)invalid('Đơn đã đổi hoặc đang hoàn. Mở lại hồ sơ.',409);
    const stale=()=>invalid('Lịch đã đổi. Mở lại hồ sơ để kiểm tra.',409);
    if(b.operation==='done' || b.operation==='cancel') {
      const done=b.operation==='done';
      const result=this.db.prepare(`UPDATE customer_care SET revision=revision+1,
        ${done?'doneAt=?':"dueAt=0,draft='',doneAt=?"}
        WHERE ref=? AND kind=? AND revision=? AND dueAt>0 AND doneAt=0`).run(done?now:0,b.ref,b.kind,b.revision);
      if(!result.changes)stale();
      return {ok:true};
    }
    if(b.operation!=='schedule')invalid('Thao tác lịch hẹn không hợp lệ.');
    if(!Number.isSafeInteger(b.dueAt) || b.dueAt<Math.floor(now/60000)*60000 || !Number.isFinite(new Date(b.dueAt).getTime()))
      invalid('Chọn thời gian hẹn từ hiện tại.');
    if(typeof b.draft!=='string' || !clean(b.draft) || b.draft.length>1200)
      invalid('Nhập nội dung dự kiến, tối đa 1.200 ký tự.');
    const result=b.revision===0
      ? this.db.prepare('INSERT OR IGNORE INTO customer_care(ref,orderId,kind,dueAt,draft) VALUES(?,?,?,?,?)')
        .run(b.ref,b.orderId,b.kind,b.dueAt,b.draft.trim())
      : this.db.prepare(`UPDATE customer_care SET dueAt=?,draft=?,revision=revision+1
          WHERE ref=? AND kind=? AND revision=? AND doneAt=0`).run(b.dueAt,b.draft.trim(),b.ref,b.kind,b.revision);
    if(!result.changes)stale();
    return {ok:true};
  }
}

module.exports={CustomerCare,orderKey};
