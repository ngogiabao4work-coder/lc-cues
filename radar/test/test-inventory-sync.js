'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const tmp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(tmp, 'lcr-sync-'));
process.env.LCR_DATA_DIR = path.join(dir, 'data');
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === tmp) fs.rmSync(dir, { recursive:true, force:true }); });

const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { PostStore } = require('../src/poster');
const { InventorySync } = require('../src/inventory-sync');
const { SalesStore } = require('../src/sales');
const M = require('../src/match');
const database = 'a'.repeat(32), source = 'b'.repeat(32), item = 'c'.repeat(32);
const customerDb = '2468ace0'.repeat(4), customerSource = '13579bdf'.repeat(4);

function fakePage(id = item, status = 'Còn hàng') {
  return { id, parent:{ data_source_id:source }, properties: { Tên:{type:'title', title:[{ plain_text:'Ngọn Revo' }]},
    'Trạng Thái':{ type:'status', status:{name:status} }, 'Giá bán đề xuất':{ type:'number', number:7600000 }} };
}

test('Notion chọn đúng data source, đọc hết trang và ghi đúng kiểu thuộc tính', async () => {
  const calls = [];
  const request = async (_, url, method, body) => {
    calls.push({ url, method, body });
    if (url.startsWith('/v1/databases/')) return { data_sources:[{id:source}, {id:'d'.repeat(32)}] };
    if (url.endsWith('/query')) {
      const untitled = fakePage('e'.repeat(32));
      untitled.properties['Tên'].title = [];
      return body.start_cursor ? { results:[untitled], has_more:false } : { results:[fakePage()], has_more:true, next_cursor:'page2' };
    }
    if (url.startsWith('/v1/data_sources/')) return { properties:{ Tên:{ type:'title' }, 'Trạng Thái':{ type:'status',status:{options:[{name:'Đã bán'}]} },
      'Khách Hàng.':{ type:'relation',relation:{database_id:customerDb, data_source_id:customerSource} } } };
    return fakePage(item, method === 'PATCH' ? 'Đã bán' : 'Còn hàng');
  };
  await assert.rejects(M.fetchNotionInventory('fixture', database, '', request), /nhiều data source/);
  const result = await M.fetchNotionInventory('fixture', database, source, request);
  assert.equal(result.items[0].price,7600000);
  assert.equal(result.incomplete,1);
  assert.equal(result.items[1].status,'Chưa xác nhận');
  assert.equal(result.sourceId,source);
  assert.equal(result.customerSource,customerSource);
  assert.equal(result.customerDb,customerDb);
  assert.ok(!calls.some(c => c.url.includes(customerDb) || c.url.includes(customerSource)));
  assert.ok(calls.some(c => c.body?.start_cursor === 'page2'));
  await M.notionMarkSold('fixture', item, source, () => true, request);
  assert.deepEqual(calls.at(-1).body.properties['Trạng Thái'], { status:{name:'Đã bán'} });
  await assert.rejects(M.notionMarkSold('fixture', item, database, () => true, request), /chuyển khỏi/);
});

function fixture(t, io = {}) {
  const db = new DB(':memory:');
  new PostStore(db);
  const root = fs.mkdtempSync(path.join(dir, 'drive-'));
  fs.mkdirSync(path.join(root,'Kho','1. Ngọn','Ngọn Revo'), { recursive:true });
  fs.mkdirSync(path.join(root,'Đã Bán'));
  db.saveSettings({ notionToken:'fixture', notionDb:database, notionSource:source, driveRoot:root });
  const drive = new DriveLink(db), sales = new SalesStore(db,drive);
  const sync = new InventorySync(db,drive,{ sales, watch: (_root, _options, listener) => {
    const watcher = new EventEmitter();
    watcher.on('change', listener);
    watcher.close = () => {};
    return watcher;
  }, ...io });
  t.after(() => { sync.stop(); db.db.close(); });
  return { db, root, drive, sales, sync };
}

test('đồng bộ Notion dùng chung một yêu cầu và giữ kho gần nhất khi lỗi', async t => {
  let calls = 0, fail = false;
  const { db, sync } = fixture(t, { fetchInventory: async () => {
    calls++;
    if (fail) throw Object.assign(new Error('rate limited'), {status:429,retryAfter:120000});
    return { sourceId:source, items:[{id:item,name:'Ngọn Revo',status:'Còn hàng',price:7600000}] };
  } });
  await Promise.all([sync.refreshNotion(),sync.refreshNotion()]);
  assert.equal(calls,1);
  const last = sync.status().notion.lastAt;
  assert.ok(sync.writableScope());
  fail = true;
  await assert.rejects(sync.refreshNotion(), /rate limited/);
  await assert.rejects(sync.refreshNotion(), /chờ thử lại/);
  assert.equal(db.db.prepare('SELECT name FROM items WHERE id=?').get(item).name,'Ngọn Revo');
  assert.equal(sync.status().notion.lastAt,last);
  assert.ok(sync.status().notion.nextAt >= Date.now()+115000);
});

test('mở đúng database CSKH của kho đã đồng bộ và thu hồi link nếu kết nối thay đổi', async t => {
  let linkedDb = customerDb;
  const { db, sync } = fixture(t, { fetchInventory: async () => ({
    sourceId:source, customerSource:linkedDb ? customerSource : '', customerDb:linkedDb,
    items:[{id:item,name:'Ngọn Revo',status:'Còn hàng'}]
  }) });
  assert.equal(sync.status().notion.customerUrl, '');
  await sync.refreshNotion();
  assert.equal(sync.status().notion.customerUrl, 'https://app.notion.com/p/' + customerDb);
  db.saveSettings({ notionDb:'d'.repeat(32) });
  assert.equal(sync.status().notion.customerUrl, '');
  await sync.refreshNotion();
  assert.equal(sync.status().notion.customerUrl, 'https://app.notion.com/p/' + customerDb);
  linkedDb = '';
  await sync.refreshNotion();
  assert.equal(sync.status().notion.customerUrl, '');
});

test('chốt ngoài Notion ghi vào hàng chờ và thử lại có điều kiện', async t => {
  let writes = 0;
  const { db, sales, sync } = fixture(t, {
    fetchInventory: async () => ({sourceId:source,items:[{id:item,name:'Ngọn Revo',status:'Còn hàng'}]}),
    markSold: async (_token,id,target,guard) => {
      assert.equal(id,item);
      assert.equal(target,source);
      assert.equal(guard(),true);
      if (++writes === 1) throw Object.assign(new Error('offline'), { status:503 });
    }
  });
  await sync.refreshNotion();
  const x = db.db;
  x.prepare("INSERT INTO posts(id,author,text,capturedAt,intent) VALUES('r1','Khách','revo',?,'MUA')").run(Date.now());
  const lead = sales.capture('radar','r1').id;
  sales.save(lead,1,{stage:'quoted',itemId:item,quote:7600000});
  const order = sales.close(lead,2,7500000,sync.writableScope());
  await sync.pushOne();
  assert.equal(sales.orderSync(order.id).notionState,'queued');
  await sync.pushOne();
  assert.equal(writes,1);
  sync.retryOrder(order.id);
  await sync.pushOne();
  assert.equal(sales.orderSync(order.id).notionState,'sent');
  assert.equal(writes,2);
  assert.throws(() => sales.cancelOrder(lead,3,'test'),/yêu cầu ghi Notion/);
});

async function closeFixtureSale(f) {
  await f.sync.refreshNotion();
  f.db.db.prepare("INSERT INTO posts(id,author,text,capturedAt,intent) VALUES('first-close','Khách','revo',?,'MUA')").run(Date.now());
  const lead = f.sales.capture('radar','first-close').id;
  f.sales.save(lead,1,{stage:'quoted',itemId:item,quote:7600000});
  const order = f.sales.close(lead,2,7500000,f.sync.writableScope());
  return { lead, order: order.id };
}
const readyStock = async () => ({ sourceId: source, items: [{ id:item, name:'Ngọn Revo', status:'Còn hàng', price:7600000 }] });

test('hủy đơn xếp hàng chặn luôn yêu cầu ghi Notion', async t => {
  let writes=0;
  const f=fixture(t,{fetchInventory:readyStock,markSold:async()=>{writes++;}});
  const {lead,order}=await closeFixtureSale(f);
  assert.equal(f.sales.orderSync(order).notionState,'queued');
  f.sales.cancelOrder(lead,3,'Khách đổi ý');
  await f.sync.pushOne();
  assert.equal(writes,0);
  assert.equal(f.sales.activeOrder(item),undefined);
  assert.equal(f.sales.stockIssue(item),'');
});

test('hủy đơn sau khi Notion từ chối quyền 403 và giữ nhật ký', async t => {
  const f=fixture(t,{fetchInventory:readyStock,markSold:async(_token,_id,_src,guard)=>{
    assert.equal(guard(),true);
    throw Object.assign(new Error('fixture permission'),{status:403});
  }});
  const {lead,order}=await closeFixtureSale(f);
  await f.sync.pushOne();
  assert.equal(f.sales.orderSync(order).notionState,'blocked');
  f.sales.cancelOrder(lead,3,'Ghi nhầm');
  const detail=f.sales.detail(lead);
  assert.equal(detail.order,null);
  assert.equal(detail.events[0].kind,'cancel');
  assert.equal(detail.events[0].details.note,'Ghi nhầm');
});

test('giữ khóa khi request đang chạy, rồi hoàn tác đơn đã ghi sau khi Notion xác nhận', async t => {
  let resume;
  const pending=new Promise(r=>{resume=r;});
  let sent=0, restored=0, remote='Còn hàng';
  const f=fixture(t,{fetchInventory:readyStock,markSold:async(_token,_id,_src,guard)=>{
    assert.equal(guard(),true);
    await pending; remote='Đã bán'; sent++;
  }, markAvailable:async(_token,_id,_src,guard)=>{
    assert.equal(guard(),true);
    remote='Còn hàng'; restored++;
  }});
  const {lead,order}=await closeFixtureSale(f);
  const sending=f.sync.pushOne();
  try {
    assert.throws(()=>f.sales.cancelOrder(lead,3,'Đang chờ'), e=>e.http===409);
  } finally { resume(); }
  await sending;
  assert.equal(sent,1);
  assert.equal(remote,'Đã bán');
  assert.equal(f.sales.orderSync(order).notionState,'sent');
  f.db.db.prepare("UPDATE items SET status='Đã bán' WHERE id=?").run(item);
  f.sales.requestNotionUndo(lead,3,'Khách trả hàng',f.sync.writableScope());
  assert.ok(f.sales.stockIssue(item));
  assert.equal(f.sales.orderSync(order).notionState,'undo_queued');
  await f.sync.pushOne();
  assert.equal(restored,1);
  assert.equal(remote,'Còn hàng');
  assert.equal(f.sales.stockIssue(item),'');
  assert.equal(f.sales.detail(lead).order,null);
  assert.deepEqual(f.sales.detail(lead).events.slice(0,2).map(e=>e.kind),['cancel','undo_requested']);
});

test('yêu cầu ghi Notion hết giờ sau khi gửi phải đối soát trước khi trả tồn', async t => {
  const f=fixture(t,{fetchInventory:readyStock,markSold:async(_token,_id,_src,guard)=>{
    assert.equal(guard(),true);
    throw Object.assign(new Error('fixture timeout'),{status:408});
  }});
  const {lead}=await closeFixtureSale(f);
  await f.sync.pushOne();
  assert.throws(()=>f.sales.cancelOrder(lead,3,'Ghi nhầm'),e=>e.http===409);
});

test('Drive nhận thay đổi đã đồng bộ xuống máy và giữ ảnh cũ khi mất đường dẫn', async t => {
  const { db, drive, root, sync } = fixture(t);
  const folder = path.join(root,'Kho','1. Ngọn','Ngọn Revo');
  fs.writeFileSync(path.join(folder,'a.jpg'),'ảnh giả');
  db.upsertItems([{id:item,name:'Ngọn Revo',status:'Còn hàng'}],{replace:true});
  sync.refreshDrive();
  drive.setLink(item,'Kho/1. Ngọn/Ngọn Revo');
  assert.deepEqual(drive.photosOf(item).photos,['a.jpg']);
  fs.writeFileSync(path.join(folder,'b.jpg'),'ảnh giả khác');
  sync.watcher.emit('change','rename',path.join('Kho','1. Ngọn','Ngọn Revo','b.jpg'));
  await new Promise(r => setTimeout(r,1450));
  await sync.driveTask?.promise;
  assert.deepEqual(drive.photosOf(item).photos,['a.jpg','b.jpg']);
  db.saveSettings({ driveRoot:path.join(root,'missing') });
  assert.throws(() => sync.refreshDrive(),/Không mở/);
  assert.deepEqual(drive.photosOf(item).photos,['a.jpg','b.jpg']);
});

test('Quét Drive nền dùng chung lượt đọc và chỉ quét bù một lần khi có thêm thay đổi', async t => {
  let release, reads=0, applied=0;
  const {sync,root,drive}=fixture(t,{
    readDrive:async root=>{
      reads++;
      if (reads===1) await new Promise(resolve=>{release=resolve;});
      return require('../src/drive').scan(root);
    },
    afterDrive:()=>{applied++;}
  });
  const first=sync.backgroundDrive();
  assert.equal(first,sync.backgroundDrive());
  assert.equal(first,sync.backgroundDrive(true));
  assert.equal(first,sync.backgroundDrive(true));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(applied,0);
  assert.equal(reads,1);
  fs.writeFileSync(path.join(root,'Kho','1. Ngọn','Ngọn Revo','later.jpg'),'ảnh');
  release();
  assert.equal(await first,1);
  assert.equal(reads,2);
  assert.equal(applied,2);
  assert.deepEqual(drive.folders()[0].photos,['later.jpg']);
});

test('Kết quả quét nền cũ không ghi đè lượt quét tay, thư mục khác hoặc sau khi dừng', async t => {
  let release;
  const {sync,db,drive,root}=fixture(t,{readDrive:()=>new Promise(resolve=>{release=resolve;})});
  const pending=sync.backgroundDrive();
  sync.refreshDrive();
  release([]);
  assert.equal(await pending,null);
  assert.equal(drive.folders().length,1);
  const moved=sync.backgroundDrive();
  db.saveSettings({driveRoot:path.join(root,'another')});
  release([]);
  assert.equal(await moved,null);
  assert.equal(drive.folders().length,1);
  const stopped=sync.backgroundDrive();
  sync.stop();
  release([]);
  assert.equal(await stopped,null);
  assert.equal(drive.folders().length,1);
});

test('Worker quét đúng thư mục, giữ ảnh và nối tay khi mất Drive', async t => {
  const {sync,db,drive,root}=fixture(t);
  fs.writeFileSync(path.join(root,'Kho','1. Ngọn','Ngọn Revo','a.jpg'),'ảnh');
  db.upsertItems([{id:item,name:'Ngọn Revo',status:'Còn hàng'}],{replace:true});
  assert.equal(await sync.backgroundDrive(),1);
  drive.setLink(item,drive.folders()[0].dir);
  db.saveSettings({driveRoot:path.join(root,'missing')});
  assert.equal(await sync.backgroundDrive(),null);
  assert.match(drive.err,/Không mở/);
  assert.equal(drive.manual().size,1);
  assert.deepEqual(drive.photosOf(item).photos,['a.jpg']);
});
