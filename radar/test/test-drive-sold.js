'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'radar-drive-sold-'));
process.env.LCR_DATA_DIR = temp;
test.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));

const { DB } = require('../src/db');
const { SalesStore } = require('../src/sales');
const { SaleCheck } = require('../src/sale-check');
const { InventorySync } = require('../src/inventory-sync');
const { DriveLink,scan } = require('../src/drive');
const { DriveImport } = require('../src/drive-import');
const { DriveSold } = require('../src/drive-sold');
const { notionDriveSold, notionDriveReturn } = require('../src/match');
const { inventoryRows } = require('../src/web/drive-scan');
const { mockNotionSale, INVENTORY, ITEM, CSKH } = require('./notion-sale-fixture');
const OTHER = 'b'.repeat(32), PREVIOUS = 'c'.repeat(32);
const folder = '6. Bao/011 Bao mẫu';
const src = 'Kho/'+folder, dest = 'Đã Bán/'+folder;

async function setup(t,{shared=false,historical=false,enabled=true}={}) {
  const root = fs.mkdtempSync(path.join(temp,'stock-'));
  const source = path.join(root,src), target = path.join(root,dest);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.mkdirSync(source,{recursive:true});
  fs.writeFileSync(path.join(source,'1.jpg'),'fixture');
  const move = () => fs.renameSync(source,target);
  const undo = () => fs.renameSync(target,source);
  if (historical) move();

  const mock = mockNotionSale();
  const ids = [ITEM];
  if (shared) {
    ids.push(OTHER,PREVIOUS);
    mock.makeStock(OTHER);
    mock.makeStock(PREVIOUS).properties['Trạng Thái'].select.name = 'Đã bán';
  }
  const records = () => ids.map((id,index)=>{
    const page = mock.pages[id].properties;
    return {id,stt:index+11,name:['Bao mẫu','Bao dùng chung','Bao cũ'][index],
      status:page['Trạng Thái'].select.name,price:1100000,soldPrice:page['Giá Bán'].number,
      customerIds:page['Khách Hàng.'].relation.map(ref=>ref.id),customerPending:!!page['Khách Hàng.'].has_more,
      saleDate:page['Ngày Bán'].date?.start || ''};
  });
  const io = {now:Date.parse('2026-12-20T16:59:40Z'),request:mock.request};
  const now = ()=>io.now;
  const writes = ()=>mock.calls.filter(c=>c.method==='PATCH');
  const file = path.join(root,'test.db');
  let active;
  function start() {
    if (active) {
      active.sync.stop();
      active.db.db.close();
    }
    const db = new DB(file);
    db.saveSettings({notionDb:'f'.repeat(32),notionToken:'mock',notionSource:INVENTORY,driveRoot:root});
    const drive = new DriveLink(db);
    const sync = new InventorySync(db,drive,{
      sales:new SalesStore(db,drive), watch:()=>({on(){},close(){}}),
      readDrive:async root=>scan(root),
      fetchInventory:async ()=>({items:records(),sourceId:INVENTORY,customerSource:CSKH})
    });
    sync.driveImport = new DriveImport(sync,{now});
    sync.driveImport.web.save({driveRoot:root});
    const sold = sync.driveSold = new DriveSold(sync,{now,write:(...args)=>notionDriveSold(...args,io.request),
      restore:(...args)=>notionDriveReturn(...args,io.request)});
    const check = new SaleCheck({db,inventory:sync,now});
    sync.afterDrive = ()=>check.scan();
    const web = async ()=>(await inventoryRows(db,sync.driveImport.web)).rows;
    active = {db,sync,drive,sold,check,web};
    return active;
  }
  t.after(()=>{active.sync.stop();active.db.db.close();});
  start();
  await active.sync.refreshNotion();
  for (const id of ids) active.drive.setLink(id,historical?dest:src);
  if (enabled) await active.sold.act({action:'enable',enabled:true});
  return {...active,move,undo,source,target,io,mock,writes,start};
}

async function sale(t,{shared=false,date}={}) {
  const f = await setup(t,{shared});
  const page = f.mock.pages[ITEM].properties;
  if (date) page['Ngày Bán'].date = {start:date};
  await f.sold.act({action:'enableReturn',enabled:true});
  f.move();
  await f.sync.backgroundDrive();
  if (shared) await f.sold.act({...f.sold.view().rows[0],action:'approve',itemIds:[ITEM]});
  f.io.now+=61000;
  await f.sold.pushOne();
  assert.equal(f.writes().length,1);
  assert.equal(page['Trạng Thái'].select.name,'Đã bán');
  return {...f,page};
}

const approve = row => ({...row,action:'approve',itemId:row.items[0].id,confirm:true});

test('Trả kho sau mở lại: gỡ đúng ngày tự ghi, hiện ảnh và giá web, dọn nhắc, bán lại được',async t=>{
  const f = await sale(t);
  f.undo();
  const {sync,sold,check,web,drive} = f.start();
  await sync.refreshNotion();
  assert.equal(sold.view().returnEnabled,true);
  assert.equal(sold.view().rows[0].kind,'waiting');
  await sold.pushOne();
  assert.equal(f.writes().length,1);
  assert.ok((await web())[0].sold);
  f.io.now+=61000;
  await Promise.all([sold.pushOne(),sold.pushOne()]);
  assert.equal(f.writes().length,2);
  assert.deepEqual(f.writes()[1].body.properties,{'Trạng Thái':{select:{name:'Còn hàng'}},'Ngày Bán':{date:null}});
  assert.equal(check.list().items.length,0);
  assert.equal(drive.dirSold(ITEM),false);
  const [item] = await web();
  assert.ok(!item.sold && item.displayPrice>0 && item.photos.length===1);
  assert.equal(sync.driveImport.view().rows.length,0);
  f.move();
  await sync.backgroundDrive();
  f.io.now+=61000;
  await sold.pushOne();
  assert.equal(f.writes().length,3);
});

test('Chuyển thư mục của dòng còn nhiều cây thì chờ duyệt, không tự ghi bán hết',async t=>{
  const f = await setup(t);
  f.mock.pages[ITEM].properties['Số lượng'] = {type:'number',number:3};
  f.db.db.prepare('UPDATE items SET qty=3 WHERE id=?').run(ITEM);
  f.move();
  await f.sync.backgroundDrive();
  f.io.now+=61000;
  await f.sold.pushOne();
  assert.equal(f.writes().length,0);
  const [row] = f.sold.view().rows;
  assert.equal(row.kind,'review');
  assert.match(row.reason,/còn 3 cây/);
});

test('Đổi ý trước hạn không ghi, kéo về ngay trong lúc Notion nhận lệnh bán vẫn trả đúng',async t=>{
  const f = await setup(t);
  await f.sold.act({action:'enableReturn',enabled:true});
  f.move();
  await f.sync.backgroundDrive();
  f.undo();
  await f.sync.backgroundDrive();
  assert.equal(f.sold.view().rows.length,0);
  f.move();
  await f.sync.backgroundDrive();
  f.io.now+=61000;
  f.io.request = async (...args)=>{
    const result=f.mock.request(...args);
    if (args[2]==='PATCH') {
      f.undo();
      await f.sync.backgroundDrive();
    }
    return result;
  };
  await f.sold.pushOne();
  f.io.request=f.mock.request;
  await f.sync.refreshNotion();
  assert.equal(f.sold.view().rows[0].kind,'waiting');
  f.io.now+=61000;
  await f.sold.pushOne();
  assert.equal(f.writes().length,2);
  assert.equal(f.mock.pages[ITEM].properties['Ngày Bán'].date,null);
  assert.equal((await f.web())[0].sold,false);
});

test('Chuyển lần nữa trong lúc trả kho tạo lượt duyệt bán mới',async t=>{
  const f = await sale(t);
  f.undo();
  await f.sync.refreshNotion();
  f.io.now+=61000;
  f.io.request=async (...args)=>{
    const result=f.mock.request(...args);
    if (args[2]==='PATCH') {
      f.move();
      await f.sync.backgroundDrive();
    }
    return result;
  };
  await f.sold.pushOne();
  f.io.request=f.mock.request;
  await f.sync.refreshNotion();
  assert.equal(f.writes().length,2);
  const [row]=f.sold.view().rows;
  assert.equal(row.dir,dest);
  assert.equal(row.kind,'review');
});

test('Trả kho gỡ ngày bán cũ kể cả ngày tự nhập, ngày đã sửa và khoảng ngày, máy giữ bản ghi',async t=>{
  for (const type of ['existing','edited','range']) {
    const f = await sale(t,{date:type==='existing'?'2026-12-20':''});
    if (type==='edited') f.page['Ngày Bán'].date.start='2026-12-15';
    if (type==='range') f.page['Ngày Bán'].date.end='2026-12-23';
    const day = f.page['Ngày Bán'].date.start;
    await f.sync.refreshNotion();
    f.undo();
    await f.sync.backgroundDrive();
    f.io.now+=61000;
    await f.sold.pushOne();
    assert.deepEqual(f.writes()[1].body.properties,{'Trạng Thái':{select:{name:'Còn hàng'}},'Ngày Bán':{date:null}});
    assert.equal(f.page['Ngày Bán'].date,null);
    assert.equal(f.db.db.prepare('SELECT clearedDate FROM drive_return_log').get().clearedDate,day);
  }
});

test('Trả kho chỉ sau duyệt theo mã khi đã có giá chốt (kể cả 0) hoặc khách, rồi gỡ khỏi Notion và lưu trên máy',async t=>{
  for (const price of [500000,0,null]) {
    const f = await sale(t);
    if (price===null) f.page['Khách Hàng.'].relation.push({id:OTHER});
    else f.page['Giá Bán'].number=price;
    f.undo();
    await f.sync.refreshNotion();
    const [row] = f.sold.view().rows;
    assert.equal(row.kind,'review');
    assert.match(row.reason,price===null ? /khách/ : /giá chốt/);
    assert.equal(f.sold.summary().attention,1);
    f.io.now+=61000;
    await f.sold.pushOne();
    assert.equal(f.writes().length,1);
    assert.ok((await f.web())[0].sold);
    await assert.rejects(f.sold.act({...approve(row),confirm:false}),{http:409});
    await assert.rejects(f.sold.act({...approve(row),itemId:OTHER}),{http:409});
    await f.sold.act(approve(row));
    await assert.rejects(f.sold.act(approve(row)),{http:409});
    await f.sold.pushOne();
    assert.equal(f.page['Trạng Thái'].select.name,'Còn hàng');
    assert.equal(f.page['Giá Bán'].number,null);
    assert.deepEqual(f.page['Khách Hàng.'].relation,[]);
    const {notion} = JSON.parse(f.db.db.prepare('SELECT localSale FROM drive_return_log').get().localSale);
    assert.deepEqual([notion.price,notion.customerIds],[price,price===null ? [OTHER] : []]);
    assert.equal(f.sold.view().rows.length,0);
  }
});

test('Chặn giá mới sau quét và sau duyệt, đối chiếu lại trước khi dùng quyết định cũ',async t=>{
  const f = await sale(t);
  f.undo();
  await f.sync.backgroundDrive();
  f.page['Giá Bán'].number=123;
  f.io.now+=61000;
  await f.sold.pushOne();
  assert.equal(f.sold.view().rows[0].kind,'review');
  await f.sync.refreshNotion();
  const [row] = f.sold.view().rows;
  f.page['Giá Bán'].number=456;
  await assert.rejects(f.sold.act(approve(row)),{http:409});
  await f.sold.act(approve(f.sold.view().rows[0]));
  f.page['Khách Hàng.'].relation=[{id:OTHER}];
  await f.sold.pushOne();
  assert.equal(f.sold.view().rows[0].kind,'review');
  assert.equal(f.writes().length,1);
});

test('Đơn chưa hủy chỉ mở chi tiết đơn, duyệt trực tiếp bị chặn, bỏ qua được ghi nhớ',async t=>{
  const f = await sale(t);
  const x = f.db.db;
  x.prepare("INSERT INTO sales_lead(id,name,stage,itemId,createdAt,updatedAt) VALUES(1,'Mẫu','won',?,1,1)").run(ITEM);
  x.prepare("INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(7,1,?,'Mẫu',100,0,1)").run(ITEM);
  f.undo();
  await f.sync.refreshNotion();
  const [row] = f.sold.view().rows;
  assert.equal(row.orderId,7);
  assert.equal(row.blocked,true);
  await assert.rejects(f.sold.act(approve(row)),{http:409});
  await f.sold.act({...row,action:'ignore'});
  f.io.now+=61000;
  const after = f.start();
  await after.sync.refreshNotion();
  await after.sold.pushOne();
  assert.equal(after.sold.view().rows.length,0);
  assert.ok((await after.web())[0].sold);
  assert.equal(after.sync.sales.activeOrder(ITEM).id,7);
  assert.equal(f.writes().length,1);
});

test('Bản ghi tại máy có khách và thu tiền cần duyệt, lưu lại giao dịch cũ, lấy lại giá đề xuất',async t=>{
  const f = await sale(t);
  const x = f.db.db;
  x.prepare("INSERT INTO item_sold_local(itemId,soldAt,saleDate,price,customerName) VALUES(?,1,'2026-12-20',200,'Khách thử')").run(ITEM);
  x.prepare("INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery,receivedAt) VALUES(?,'store','','tm',0,'new',1)").run('l:'+ITEM);
  f.page['Giá bán đề xuất']={type:'number',number:300};
  f.undo();
  await f.sync.refreshNotion();
  const [row] = f.sold.view().rows;
  assert.match(row.reason,/thu tiền/);
  assert.equal(row.local,true);
  assert.equal(x.prepare('SELECT count(*) n FROM item_sold_local').get().n,1);
  await f.sold.act(approve(row));
  await f.sold.pushOne();
  const record=JSON.parse(x.prepare('SELECT localSale FROM drive_return_log').get().localSale);
  assert.equal(record.sale.customerName,'Khách thử');
  assert.equal(record.payment.receivedAt,1);
  assert.equal(x.prepare('SELECT price FROM items').get().price,300);
  assert.match(x.prepare('SELECT ref FROM sales_payment').get().ref,/^r:/);
  assert.equal(x.prepare('SELECT count(*) n FROM item_sold_local').get().n,0);
  assert.equal((await f.web())[0].sold,false);
});

test('Trả một mã dùng chung ảnh sau duyệt, giữ mã đã bán trước và mã còn hàng',async t=>{
  const f = await sale(t,{shared:true});
  f.undo();
  await f.sync.refreshNotion();
  const rows=f.sold.view().rows;
  assert.equal(rows.length,2);
  assert.ok(rows.every(r=>r.kind==='review' && r.items.length===1));
  const row=rows.find(r=>r.items[0].id===ITEM);
  await f.sold.act(approve(row));
  await f.sold.pushOne();
  assert.equal(f.writes().length,2);
  assert.equal(f.sold.view().rows[0].items[0].id,PREVIOUS);
  const web = await f.web();
  assert.deepEqual(web.filter(r=>r.sold).map(r=>r.id),[PREVIOUS]);
  assert.ok(web.every(r=>r.photos.length));
});

test('Không tự trả kho cũ lúc bật, tắt, thay nguồn, có hai bản hoặc đổi ý trước khi ghi',async t=>{
  for (const mode of ['off','scope','copy','moved','previous']) {
    const f = await sale(t);
    if (mode==='previous') await f.sold.act({action:'enableReturn',enabled:false});
    if (mode==='copy') {
      fs.mkdirSync(f.source);
      fs.copyFileSync(path.join(f.target,'1.jpg'),path.join(f.source,'1.jpg'));
    } else f.undo();
    await f.sync.backgroundDrive();
    if (mode==='off') await f.sold.act({action:'enableReturn',enabled:false});
    if (mode==='previous') await f.sold.act({action:'enableReturn',enabled:true});
    if (mode==='scope') f.db.saveSettings({notionSource:'d'.repeat(32)});
    if (mode==='moved') f.move();
    f.io.now+=61000;
    await f.sold.pushOne();
    assert.equal(f.writes().length,1,mode);
    assert.equal(f.sold.view().rows.length,0,mode);
  }
});

test('Mất thư mục gốc Đã Bán hoặc mất liên kết thì dừng ghi, tránh tạo mã trùng',async t=>{
  for (const mode of ['missing','unlink']) {
    const f = await sale(t);
    f.undo();
    if (mode==='missing') fs.renameSync(path.dirname(path.dirname(f.target)),path.join(f.drive.root(),'Đã Bán tạm'));
    else f.drive.setLink(ITEM,'');
    await f.sync.backgroundDrive();
    f.io.now+=61000;
    await f.sold.pushOne();
    assert.equal(f.writes().length,1);
    assert.equal(f.sold.view().rows[0].kind,'error');
    assert.equal(f.sync.driveImport.view().rows.length,0);
  }
});

test('Mất phản hồi trả kho và mở lại đối chiếu đúng một lần',async t=>{
  for (const accepted of [true,false]) {
    const f = await sale(t);
    f.undo();
    await f.sync.refreshNotion();
    f.io.now+=61000;
    f.io.request = (...args)=>{
      if (args[2]!=='PATCH') return f.mock.request(...args);
      if (accepted) f.mock.request(...args);
      throw Error('timeout');
    };
    await f.sold.pushOne();
    f.io.request=f.mock.request;
    f.io.now+=120000;
    const after=f.start();
    await after.sync.refreshNotion();
    await after.sold.pushOne();
    assert.equal(f.writes().length,2);
    assert.equal(after.sold.view().rows.length,0);
    assert.equal((await after.web())[0].sold,false);
  }
});

test('Từ chối tự trả khi mất quyền đọc khách, sai nguồn hoặc đổi liên kết sát lúc ghi',async t=>{
  for (const mode of ['missing','denied','wrong','link','order','reverse']) {
    const f = await sale(t);
    f.undo();
    await f.sync.refreshNotion();
    f.io.now+=61000;
    if (mode==='missing') delete f.page['Khách Hàng.'];
    if (mode==='denied') f.mock.other.denied=true;
    if (mode==='wrong') f.mock.pages[ITEM].parent.data_source_id=CSKH;
    f.io.request=(...args)=>{
      if (args[1]==='/v1/pages/'+ITEM && !args[2]) {
        if (mode==='link') f.drive.setLink(ITEM,'');
        if (mode==='reverse') f.move();
        if (mode==='order') f.db.db.prepare("INSERT INTO item_sold_local(itemId,soldAt,saleDate) VALUES(?,1,'2026-12-20')").run(ITEM);
      }
      return f.mock.request(...args);
    };
    await f.sold.pushOne();
    assert.equal(f.writes().length,1,mode);
    assert.equal(f.page['Trạng Thái'].select.name,'Đã bán');
  }
});

test('Kho → Đã Bán qua lượt quét, ghi ngày Việt Nam lúc phát hiện, nhắc giá và khách, ẩn giá web',async t=>{
  const {sync,sold,drive,move,io,writes,web,check,db} = await setup(t);
  move();
  await sync.backgroundDrive(true);
  assert.equal(drive.dirSold(ITEM),true);
  assert.equal(sold.view().rows[0].date,'2026-12-20');
  assert.equal(drive.state().warns.some(w=>w.kind==='notion'),false);
  assert.deepEqual(check.forItem(ITEM).missing,['Thiếu giá bán','Chưa nối khách']);
  await sold.pushOne();
  assert.equal(writes().length,0);
  io.now+=65000;
  await Promise.all([sync.pulse(),sync.pulse()]);
  assert.equal(writes().length,1);
  assert.deepEqual(writes()[0].body.properties,{'Trạng Thái':{select:{name:'Đã bán'}},'Ngày Bán':{date:{start:'2026-12-20'}}});
  assert.equal(sold.view().rows.length,0);
  const info = check.forItem(ITEM);
  assert.deepEqual(info.missing,['Thiếu giá bán','Chưa nối khách']);
  assert.equal(info.date,'2026-12-20');
  assert.equal(db.db.prepare('SELECT count(*) n FROM sales_order').get().n,0);
  const [product] = await web();
  assert.equal(product.sold,true);
  assert.equal(product.displayPrice,null);
  await sync.refreshNotion();
  await sold.pushOne();
  assert.equal(writes().length,1);
});

test('Ảnh dùng chung gồm mã cũ đã bán: chờ duyệt, chọn một mã, mã khác vẫn bán được sau mở lại',async t=>{
  const {move,sync,drive,web,sold,io,writes,start,check} = await setup(t,{shared:true});
  move();
  const before = await web();
  assert.equal(before.filter(p=>!p.sold && p.photos.length===1).length,2);
  await sync.backgroundDrive(true);
  io.now+=120000;
  await sold.pushOne();
  assert.equal(writes().length,0);
  assert.equal(drive.dirSold(ITEM),false);
  assert.equal(drive.dirSold(OTHER),false);
  assert.equal(check.list().items.length,0);
  const row = sold.view().rows[0];
  assert.equal(row.kind,'review');
  assert.equal(sold.summary().attention,1);
  assert.deepEqual(row.items.map(i=>i.id),[ITEM,OTHER]);
  await assert.rejects(sold.act({...row,action:'approve',itemIds:[]}),{http:409});
  await assert.rejects(sold.act({...row,action:'approve',itemIds:[PREVIOUS]}),{http:409});
  await sold.act({...row,action:'approve',itemIds:[OTHER]});
  assert.equal(sold.summary().attention,0);
  await assert.rejects(sold.act({...row,action:'approve',itemIds:[ITEM]}),{http:409});
  await sold.pushOne();
  assert.deepEqual(writes().map(p=>p.path),['/v1/pages/'+OTHER]);
  assert.equal(drive.dirSold(ITEM),false);
  assert.equal(drive.dirSold(OTHER),true);
  assert.deepEqual(check.list().items.map(i=>i.itemId),[OTHER]);
  const after = start();
  await after.sync.refreshNotion();
  await after.sold.pushOne();
  assert.equal(after.sold.view().rows.length,0);
  assert.equal(writes().length,1);
  const list=await after.web();
  assert.equal(list.find(p=>p.id===ITEM).sold,false);
  assert.ok(list.find(p=>p.id===ITEM).displayPrice>0);
  assert.equal(list.find(p=>p.id===OTHER).displayPrice,null);
  assert.ok(list.every(p=>p.photos.length===1));
  assert.equal(after.drive.dirSold(ITEM),false);
});

test('Chọn cả hai mã, hàng đợi tiếp tục từng mã sau khởi động lại',async t=>{
  const {move,sync,sold,io,writes,start} = await setup(t,{shared:true});
  move();
  await sync.backgroundDrive();
  await sold.act({...sold.view().rows[0],action:'approve',itemIds:[ITEM,OTHER,ITEM]});
  await sold.pushOne();
  io.now+=130000;
  const after = start();
  await after.sync.refreshNotion();
  await after.sold.pushOne();
  assert.deepEqual(writes().map(p=>p.path),['/v1/pages/'+ITEM,'/v1/pages/'+OTHER]);
  assert.equal(writes()[1].body.properties['Ngày Bán'].date.start,'2026-12-20');
});

test('Bỏ qua được ghi nhớ, đưa về Kho rồi chuyển lại cần duyệt mới',async t=>{
  const {move,undo,sync,sold,io,writes,web} = await setup(t,{shared:true});
  move();
  await sync.backgroundDrive();
  const row = sold.view().rows[0];
  await sold.act({...row,action:'ignore'});
  io.now+=180000;
  await sync.refreshNotion();
  await sold.pushOne();
  assert.equal(sold.view().rows.length,0);
  assert.equal((await web()).filter(p=>!p.sold).length,2);
  undo();
  await sync.backgroundDrive();
  move();
  await sync.backgroundDrive();
  assert.notEqual(sold.view().rows[0].revision,row.revision);
  assert.equal(writes().length,0);
});

test('Bật sau khi đã chuyển hoặc tắt trước khi chuyển không ghi hồi tố',async t=>{
  const old = await setup(t,{historical:true});
  const off = await setup(t);
  await off.sold.act({action:'enable',enabled:false});
  off.move();
  for (const f of [old,off]) {
    await f.sync.refreshNotion();
    await f.sold.act({action:'enable',enabled:true});
    f.io.now+=120000;
    await f.sold.pushOne();
    assert.equal(f.writes().length,0);
    assert.equal(f.sold.view().rows.length,0);
  }
});

test('Mã dùng chung chỉ nối qua Web vẫn cần duyệt khi đường dẫn gốc viết khác',async t=>{
  const {move,sync,sold,drive,io,writes} = await setup(t,{shared:true,enabled:false});
  drive.setLink(OTHER,'');
  drive.setLink(PREVIOUS,'');
  const root = (process.platform === 'win32' ? drive.root().toUpperCase() : drive.root()) + path.sep;
  sync.driveImport.web.set('folder:'+OTHER,{root,dir:src});
  await sold.act({action:'enable',enabled:true});
  move();
  await sync.backgroundDrive();
  io.now+=90000;
  await sold.pushOne();
  assert.equal(writes().length,0);
  assert.equal(drive.dirSold(ITEM),false);
  assert.equal(sold.view().rows[0].kind,'review');
});

test('Đã từng thấy cả hai bản, mở lại chỉ thấy Đã Bán vẫn cần duyệt',async t=>{
  const {source,target,sync,start,io,writes} = await setup(t);
  fs.mkdirSync(target);
  fs.copyFileSync(path.join(source,'1.jpg'),path.join(target,'1.jpg'));
  await sync.backgroundDrive();
  fs.rmSync(source,{recursive:true});
  const after = start();
  await after.sync.refreshNotion();
  io.now+=90000;
  await after.sold.pushOne();
  assert.equal(writes().length,0);
  assert.equal(after.drive.dirSold(ITEM),false);
  assert.equal(after.sold.view().rows[0].kind,'review');
});

test('Đổi gốc rồi quay về chỉ thấy Đã Bán cần duyệt, giữ lựa chọn đã duyệt đúng kho',async t=>{
  const {drive,db,move,sync,sold,io,writes} = await setup(t);
  const root = drive.root();
  const other = fs.mkdtempSync(path.join(temp,'other-'));
  fs.mkdirSync(path.join(other,'Kho'));
  const away = async () => {
    db.saveSettings({driveRoot:other});
    assert.equal(await sync.backgroundDrive(),0);
    assert.deepEqual(sold.summary(),{attention:0,revision:''});
    assert.equal(sold.pendingIds().size,0);
    db.saveSettings({driveRoot:root});
    assert.equal(drive.currentRoot(),false);
    assert.deepEqual(sold.view().rows,[]);
    assert.deepEqual(sold.summary(),{attention:0,revision:''});
    assert.equal(sold.pendingIds().size,0);
  };
  await away();
  move();
  await sync.backgroundDrive();
  io.now+=90000;
  await sold.pushOne();
  assert.equal(writes().length,0);
  assert.equal(sold.summary().attention,1);
  const [row] = sold.view().rows;
  assert.equal(row.kind,'review');
  await sold.act({...row,action:'approve',itemIds:[ITEM]});
  assert.deepEqual([...sold.pendingIds()],[ITEM]);
  await away();
  await sync.backgroundDrive();
  assert.deepEqual([...sold.pendingIds()],[ITEM]);
  await sold.pushOne();
  assert.equal(writes().length,1);
});

test('Mất cả thư mục Kho khi chỉ thấy đích cần duyệt',async t=>{
  const {drive,move,sync,sold,io,writes} = await setup(t);
  move();
  fs.renameSync(path.join(drive.root(),'Kho'),path.join(drive.root(),'Kho tạm'));
  await sync.backgroundDrive();
  io.now+=90000;
  await sold.pushOne();
  assert.equal(writes().length,0);
  assert.equal(drive.dirSold(ITEM),false);
  assert.equal(sold.view().rows[0].kind,'review');
});

test('Sao chép, đổi lại trước hạn và đổi nguồn không tự ghi bán',async t=>{
  const {move,undo,source,target,sync,sold,io,writes,db} = await setup(t);
  fs.mkdirSync(target);
  fs.copyFileSync(path.join(source,'1.jpg'),path.join(target,'1.jpg'));
  await sync.backgroundDrive();
  io.now+=90000;
  await sold.pushOne();
  assert.equal(sold.view().rows.length,0);
  fs.rmSync(target,{recursive:true});
  await sync.backgroundDrive();
  move();
  await sync.backgroundDrive();
  assert.equal(sold.view().rows[0].kind,'waiting');
  undo();
  io.now+=90000;
  await sold.pushOne();
  assert.equal(sold.view().rows.length,0);
  move();
  await sync.backgroundDrive();
  io.now+=90000;
  db.saveSettings({notionSource:'d'.repeat(32)});
  assert.equal(sold.view().enabled,false);
  assert.deepEqual(sold.summary(),{attention:0,revision:''});
  assert.equal(sold.pendingIds().size,0);
  await sold.pushOne();
  assert.equal(writes().length,0);
});

test('Drive chuyển chậm qua hai lượt quét vẫn theo đúng thư mục nối tay',async t=>{
  const {source,target,sync,sold,io,writes} = await setup(t);
  const staging = path.join(path.dirname(path.dirname(source)),'staging');
  fs.renameSync(source,staging);
  await sync.backgroundDrive();
  fs.renameSync(staging,target);
  await sync.backgroundDrive();
  io.now+=120000;
  await sold.pushOne();
  assert.equal(writes().length,1);
});

test('Ảnh mất tạm sau phát hiện: giữ lượt, chỉ ghi sau khi kiểm tra lại đích',async t=>{
  const {move,target,sync,sold,io,writes} = await setup(t);
  move();
  await sync.backgroundDrive();
  const staging = path.join(path.dirname(path.dirname(target)),'staging');
  fs.renameSync(target,staging);
  io.now+=120000;
  await sold.pushOne();
  assert.equal(writes().length,0);
  fs.renameSync(staging,target);
  await sync.backgroundDrive();
  await sold.pushOne();
  assert.equal(writes().length,1);
  assert.equal(writes()[0].body.properties['Ngày Bán'].date.start,'2026-12-20');
});

test('Thư mục biến mất lâu rồi xuất hiện bên Đã Bán buộc duyệt',async t=>{
  const {source,target,sync,sold,io,writes} = await setup(t);
  const staging = path.join(path.dirname(path.dirname(source)),'staging');
  fs.renameSync(source,staging);
  await sync.backgroundDrive();
  io.now+=2*86400000;
  fs.renameSync(staging,target);
  await sync.backgroundDrive();
  io.now+=120000;
  await sold.pushOne();
  assert.equal(sold.view().rows[0].kind,'review');
  assert.equal(writes().length,0);
});

test('Thư mục không có số, tên Drive khác tên Kho, giữ mã đã nối qua lần tắt máy',async t=>{
  const {source,target,sync,drive,sold,start,io,writes} = await setup(t);
  const name = 'Bao mẫu màu xanh';
  fs.renameSync(source,path.join(path.dirname(source),name));
  await sync.backgroundDrive();
  drive.setLink(ITEM,'Kho/6. Bao/'+name);
  await sync.refreshNotion();
  assert.equal(sold.view().rows.length,0);
  sync.stop();
  fs.renameSync(path.join(path.dirname(source),name),path.join(path.dirname(target),name));
  const after = start();
  await after.sync.refreshNotion();
  io.now+=120000;
  await after.sold.pushOne();
  assert.deepEqual(writes().map(p=>p.path),['/v1/pages/'+ITEM]);
});

test('Mất phản hồi và mất kết nối: khởi động lại đối chiếu đúng một lần',async t=>{
  for (const accepted of [false,true]) {
    const {move,sync,sold,io,writes,mock,start} = await setup(t);
    move();
    await sync.backgroundDrive();
    io.now+=70000;
    io.request = (...args)=>{
      if (args[2]!=='PATCH') return mock.request(...args);
      if (accepted) mock.request(...args);
      throw Error('timeout');
    };
    await sold.pushOne();
    assert.equal(sold.view().rows[0].kind,'waiting');
    io.now+=120000;
    io.request=mock.request;
    const after = start();
    await after.sync.refreshNotion();
    await after.sold.pushOne();
    assert.equal(writes().length,1);
    assert.equal(after.sold.view().rows.length,0);
    assert.equal(after.check.forItem(ITEM).date,'2026-12-20');
  }
});

test('Lỗi quyền: dừng tự thử rồi cho thử lại theo đúng phiên bản',async t=>{
  const {move,sync,sold,io,writes,mock} = await setup(t);
  move();
  await sync.backgroundDrive();
  io.request = ()=>{throw Object.assign(Error('denied'),{status:403});};
  io.now+=60000;
  await sold.pushOne();
  const row = sold.view().rows[0];
  assert.equal(row.kind,'error');
  io.request=mock.request;
  await sold.act({...row,action:'retry'});
  await sold.pushOne();
  assert.equal(writes().length,1);
});

test('Ngăn ghi khi vừa chuyển lại, mất Kho hoặc có giao dịch tại máy trong lúc đọc Notion',async t=>{
  for (const change of ['local','offline','undo']) {
    const {move,undo,drive,sync,sold,db,io,mock,writes} = await setup(t);
    move();
    await sync.backgroundDrive();
    io.now+=90000;
    io.request = (...args)=>{
      if (args[1]==='/v1/pages/'+ITEM && args[2]!=='PATCH') {
        if (change === 'local') db.db.prepare('INSERT INTO item_sold_local(itemId,soldAt,saleDate) VALUES(?,?,?)').run(ITEM,io.now,'2026-12-20');
        else if (change === 'offline') fs.renameSync(path.join(drive.root(),'Kho'),path.join(drive.root(),'Kho tạm'));
        else undo();
      }
      return mock.request(...args);
    };
    await sold.pushOne();
    assert.equal(writes().length,0);
  }
});
