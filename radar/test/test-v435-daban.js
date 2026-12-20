'use strict';
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp,'lc435-sale-'));
process.env.LCR_DATA_DIR = data;
after(()=>{if(path.dirname(fs.realpathSync(data))===temp)fs.rmSync(data,{recursive:true,force:true});});
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { DriveLink } = require('../src/drive');
const { InventorySync } = require('../src/inventory-sync');
const { ItemRemover } = require('../src/item-remove');
const { SalesStore } = require('../src/sales');
const M = require('../src/match');
const { mockNotionSale, INVENTORY, CSKH, RELATION, CLOSED, ITEM } = require('./notion-sale-fixture');
const otherId = 'a'.repeat(31)+'2', oldId = 'd'.repeat(32), date = '2026-12-09';
const dir = 'Kho/Ngọn/Revo 12.4', canonical = 'https://www.facebook.com/quang.nguyen.123';
const missingFacebook = 'CSKH chưa có cột Facebook (URL) hoặc chưa chia sẻ cho app – thêm rồi bấm Thử lại';

function fixture(t, options = {}) {
  const db = new DB(':memory:'), st = new PostStore(db);
  t.after(()=>db.db.close());
  const root = fs.mkdtempSync(path.join(data,'drive-'));
  const source = path.join(root,...dir.split('/'));
  fs.mkdirSync(source,{recursive:true});
  fs.writeFileSync(path.join(source,'1.jpg'),'Ảnh giả');
  fs.mkdirSync(path.join(root,'Đã Bán'));
  const item={id:ITEM,name:'Revo 12.4',status:'Còn hàng',price:4200000};
  db.upsertItems([item,{id:otherId,name:'Món dùng chung',status:'Còn hàng'}],{replace:true});
  db.saveSettings({driveRoot:root,notionToken:'secret_mock',notionDb:'1'.repeat(32),notionSource:INVENTORY,
    notionSyncedKey:'1'.repeat(32)+':'+INVENTORY,notionSyncedSource:INVENTORY});
  const drive=new DriveLink(db);drive.sync();drive.setLink(ITEM,dir);
  const mock=mockNotionSale();
  const inventory=new InventorySync(db,drive,{fetchInventory:async()=>({sourceId:INVENTORY,items:[item]})});
  const job=st.saveJob({itemId:ITEM,title:item.name,acc:'ba',active:true,captions:{ba:'Bán món thử'}});
  const rm=new ItemRemover({db,drive,poster:{store:st},inventory,sales:options.sales,
    sell:(token,id,scope,opts)=>M.notionSellItem(token,id,scope,opts,mock.request),
    saleSchema:(token,scope)=>M.notionSaleSchema(token,scope,mock.request)});
  const sales = {itemId:ITEM,reason:'ban',confirm:true,notion:true,drive:true,price:'1m8',date,facebookLink:'https://m.facebook.com/quang.nguyen.123?mibextid=abc'};
  return { db,st,root,source,job,mock,rm,drive,inventory,sales };
}
const step=(r,key)=>r.steps.find(s=>s.key===key);
const created=f=>f.mock.calls.filter(c=>c.method==='POST'&&c.path==='/v1/pages');
const stock=f=>f.db.db.prepare('SELECT status,price FROM items WHERE id=?').get(ITEM);

test('giá viết tắt và link khách được kiểm tra ở server trước khi khóa tồn', async t=>{
  const f=fixture(t);
  await assert.rejects(f.rm.remove({...f.sales,facebookLink:'https://zalo.me/0123'}),/Không phải link Facebook/);
  await assert.rejects(f.rm.remove({...f.sales,price:''}),/Giá bán/);
  assert.equal(stock(f).status,'Còn hàng');
  assert.deepEqual(f.mock.calls,[]);
  for(const [price,value] of [['1m8',1800000],['950k',950000],['2m5',2500000],['1.800.000',1800000]]){
    const r=await f.rm.remove({...f.sales,price,notion:false,drive:false});
    assert.equal(r.ok,true);
    assert.equal(stock(f).price,value);
  }
});

test('khách mới được lưu chuẩn và ghép với toàn bộ quan hệ cũ trước khi xác nhận đủ bốn cột', async t=>{
  const f=fixture(t);
  f.mock.makeStock(ITEM,INVENTORY,[oldId]);
  const preview=await f.rm.preview(ITEM);
  assert.equal(preview.notionIssue,'');
  assert.equal(created(f).length,0);
  const r=await f.rm.remove({...f.sales,buyer:'Quang Nguyễn'});
  assert.equal(r.ok,true, JSON.stringify(r.steps));
  assert.equal(created(f).length,1);
  const id=Object.values(f.mock.pages).find(p=>p.parent.data_source_id===CSKH).id, p=f.mock.pages[id].properties;
  assert.equal(p.Facebook.url,canonical);
  assert.equal(p['Khách Hàng'].title[0].plain_text,'Quang Nguyễn');
  assert.equal(p[CLOSED].date.start,date);
  assert.equal(p['Zalo / SĐT'].url,null);
  const row=f.mock.pages[ITEM].properties;
  assert.equal(row['Trạng Thái'].select.name,'Đã bán');
  assert.equal(row['Giá Bán'].number,1800000);
  assert.equal(row['Ngày Bán'].date.start,date);
  assert.deepEqual(row[RELATION].relation.map(r=>r.id),[oldId,id]);
  const log=f.db.logs(10).find(row=>row.msg.includes('Đã bán Revo 12.4'));
  assert.ok(log?.msg.includes('1.800.000đ · '+canonical+' · Notion ✓ · Drive ✓'));
  assert.equal(f.mock.calls.at(-1).path,'/v1/pages/'+ITEM);
  const sold=f.db.db.prepare('SELECT facebookLink,notionCustomerId FROM item_sold_local WHERE itemId=?').get(ITEM);
  assert.equal(sold.facebookLink,canonical);
  assert.equal(sold.notionCustomerId,id);
  const dest=path.join(f.root,'Đã Bán','Ngọn','Revo 12.4','1.jpg');
  assert.equal(fs.readFileSync(dest,'utf8'),'Ảnh giả');
  assert.match(step(r,'drive').msg,/^Đã chuyển trên máy → Đã Bán\/Ngọn\/Revo 12\.4 · Google Drive sẽ đồng bộ$/);
});

test('profile.php và Messenger số về link profile, chọn khách cũ nhất, giữ ngày đã có và tên khách', async t=>{
  const f=fixture(t), older='b'.repeat(32), newer='d'.repeat(32);
  const link='https://www.facebook.com/profile.php?id=1000123';
  f.mock.makeCustomer(newer,link);
  f.mock.makeCustomer(older,link,'2026-09-09','2026-09-01T00:00:00Z','Khách cũ nhất');
  const r=await f.rm.remove({...f.sales,facebookLink:'facebook.com/profile.php?id=1000123&sk=about',drive:false});
  assert.equal(r.ok,true);
  assert.equal(created(f).length,0);
  assert.match(step(r,'notion').msg,/nhiều trang|trùng link/i);
  assert.deepEqual(f.mock.pages[ITEM].properties[RELATION].relation,[{id:older}]);
  assert.equal(f.mock.pages[older].properties[CLOSED].date.start,'2026-09-09');
  assert.equal(f.mock.pages[older].properties['Khách Hàng'].title[0].plain_text,'Khách cũ nhất');
  assert.equal(f.mock.calls.filter(c=>c.method==='PATCH'&&c.path==='/v1/pages/'+older).length,0);
  const again=await f.rm.remove({...f.sales,facebookLink:'https://www.facebook.com/messages/t/1000123?x=1',drive:false});
  assert.equal(again.ok,true);
  assert.deepEqual(f.mock.pages[ITEM].properties[RELATION].relation,[{id:older}]);
});

test('khách cũ chưa có ngày chỉ được cập nhật Ngày Chốt đơn có dấu cách cuối', async t=>{
  const f=fixture(t);
  f.mock.makeCustomer(oldId,canonical);
  const result=await f.rm.remove({...f.sales,drive:false});
  assert.equal(result.ok,true);
  assert.equal(created(f).length,0);
  assert.deepEqual(f.mock.calls.find(c=>c.method==='PATCH'&&c.path==='/v1/pages/'+oldId).body,{properties:{[CLOSED]:{date:{start:date}}}});
});

test('thiếu cột Facebook thì báo ở preview, Drive vẫn chuyển và lần thử lại giữ dữ liệu nhập', async t=>{
  const f=fixture(t);delete f.mock.customers.Facebook;
  assert.equal((await f.rm.preview(ITEM)).notionIssue,missingFacebook);
  const r=await f.rm.remove(f.sales);
  assert.equal(step(r,'post').ok,true);
  assert.equal(step(r,'notion').msg,missingFacebook);
  assert.equal(step(r,'drive').ok,true);
  assert.equal(created(f).length,0);
  await f.inventory.refreshNotion();
  assert.equal(stock(f).status,'Đã bán');
  f.mock.customers.Facebook={type:'url'};
  const retry=await f.rm.remove({...f.sales,only:['notion'],price:'950k',date:'2026-10-01',facebookLink:'fb.com/nguoi.khac'});
  assert.equal(retry.ok,true,JSON.stringify(retry.steps));
  assert.deepEqual(retry.steps.map(s=>s.key),['notion']);
  assert.equal(created(f).length,1);
  assert.equal(created(f)[0].body.properties.Facebook.url,canonical);
  assert.equal(created(f)[0].body.properties[CLOSED].date.start,date);
  assert.equal(created(f)[0].body.properties['Khách Hàng'].title[0].text.content,'quang.nguyen.123');
  await f.rm.remove({...f.sales,only:['notion']});
  assert.equal(created(f).length,1);
});

test('đọc lại sai sau PATCH thì báo lỗi, thử lại dùng khách đã lưu và giữ hình khi trùng đích', async t=>{
  const f=fixture(t);f.mock.other.unverifiedPatch=true;
  const dest=path.join(f.root,'Đã Bán','Ngọn','Revo 12.4');
  fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,'1.jpg'),'Bản có trước');
  const r=await f.rm.remove(f.sales);
  assert.equal(step(r,'notion').ok,false);
  assert.match(step(r,'notion').msg,/đọc lại|xác nhận/i);
  assert.equal(step(r,'drive').ok,true);
  assert.equal(fs.readFileSync(path.join(dest,'1.jpg'),'utf8'),'Bản có trước');
  assert.equal(fs.readFileSync(path.join(dest+' (2)','1.jpg'),'utf8'),'Ảnh giả');
  assert.equal(f.db.db.prepare('SELECT dir FROM itemdir WHERE itemId=?').get(ITEM).dir,'Đã Bán/Ngọn/Revo 12.4 (2)');
  assert.equal(created(f).length,1);
  f.mock.other.unverifiedPatch=false;
  f.mock.other.emptyQuery=true;
  const retry=await f.rm.remove({...f.sales,only:['notion']});
  assert.equal(retry.ok,true,JSON.stringify(retry.steps));
  assert.equal(created(f).length,1);
  const driveRetry=await f.rm.remove({...f.sales,only:['drive']});
  assert.equal(driveRetry.ok,true);
  assert.match(step(driveRetry,'drive').msg,/đã ở Đã Bán/);
  assert.ok(f.mock.calls.every(c=>c.method!=='DELETE'&&!c.body?.in_trash));
});

test('CSKH không cấp quyền đọc thì hướng dẫn chia sẻ và không lộ token', async t=>{
  const f=fixture(t);
  f.mock.other.denied=true;
  assert.equal((await f.rm.preview(ITEM)).notionIssue,missingFacebook);
  const r=await f.rm.remove({...f.sales,drive:false});
  assert.equal(step(r,'post').ok,true);
  assert.equal(step(r,'notion').ok,false);
  assert.equal(step(r,'notion').msg,missingFacebook);
  assert.ok(f.mock.calls.every(c=>c.method==='GET'));
});

test('giữ toàn bộ khách cũ khi Notion phân trang quan hệ', async t=>{
  const f=fixture(t);
  const relations=Array.from({length:27},(_,i)=>'e'+String(i).padStart(31,'0'));
  const prop=f.mock.makeStock(ITEM,INVENTORY,relations.slice(0,25)).properties[RELATION];
  prop.has_more=true;
  f.mock.oldRelations.set(ITEM,relations);
  const r=await f.rm.remove({...f.sales,drive:false});
  assert.equal(r.ok,true,JSON.stringify(r.steps));
  const newId=f.db.db.prepare('SELECT notionCustomerId FROM item_sold_local WHERE itemId=?').get(ITEM).notionCustomerId;
  assert.deepEqual(f.mock.pages[ITEM].properties[RELATION].relation.map(ref=>ref.id),[...relations,newId]);
  assert.ok(f.mock.calls.some(c=>c.path.endsWith('/properties/relation-id?start_cursor=more')));
});

test('thư mục dùng chung báo món kia và trang sai nguồn không được ghi Notion', async t=>{
  const f=fixture(t);f.drive.setLink(otherId,dir);
  f.mock.makeStock(ITEM,'e'.repeat(32));
  const r=await f.rm.remove(f.sales);
  assert.equal(step(r,'notion').ok,false);
  assert.equal(step(r,'drive').ok,false);
  assert.match(step(r,'drive').msg,/Thư mục dùng chung với: Món dùng chung/);
  assert.equal(fs.readFileSync(path.join(f.source,'1.jpg'),'utf8'),'Ảnh giả');
  assert.ok(f.mock.calls.every(c=>c.method==='GET'));
});

test('Drive lỗi vẫn ghi đúng Notion, thử lại Drive không gọi Notion', async t=>{
  const f=fixture(t);
  const moved=path.join(f.root,'Kho','Ngọn','Revo 12.4 tạm');
  fs.renameSync(f.source,moved);
  const result=await f.rm.remove(f.sales);
  assert.equal(step(result,'post').ok,true);
  assert.equal(step(result,'notion').ok,true);
  assert.equal(step(result,'drive').ok,false);
  const calls=f.mock.calls.length;
  fs.renameSync(moved,f.source);
  const retry=await f.rm.remove({...f.sales,only:['drive']});
  assert.equal(retry.ok,true,JSON.stringify(retry.steps));
  assert.deepEqual(retry.steps.map(s=>s.key),['drive']);
  assert.equal(f.mock.calls.length,calls);
  assert.ok(fs.existsSync(path.join(f.root,'Đã Bán','Ngọn','Revo 12.4','1.jpg')));
});

test('Chờ lên bài từ chối bán riêng và xóa món vừa có cọc hoặc đơn cũ', async t=>{
  const f=fixture(t);
  const sales=new SalesStore(f.db,f.drive);
  f.rm.sales=sales;
  let trashed=0;
  f.rm.trash=async()=>{trashed++;return {already:false};};
  const remove={itemId:ITEM,reason:'nham',confirm:true,notion:true,drive:true};
  await f.rm.preview(ITEM);
  const calls=f.mock.calls.length;
  f.db.db.prepare(`INSERT INTO sales_lead (id,name,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES (1,'Khách thử','deposit',?,4200000,500000,1,1)`).run(ITEM);
  await assert.rejects(f.rm.remove(f.sales),{http:409,message:/giữ cọc/});
  await assert.rejects(f.rm.remove(remove),{http:409,message:/giữ cọc/});
  assert.equal(sales.hold(ITEM).id,1);
  assert.equal(f.db.db.prepare('SELECT COUNT(*) n FROM item_sold_local').get().n,0);
  const order=sales.close(1,1,4200000);
  await assert.rejects(f.rm.remove(remove),{http:409,message:/ghi bán|chốt/});
  await assert.rejects(f.rm.remove({...remove,only:['notion','drive']}),{http:409});
  assert.equal(sales.activeOrder(ITEM).id,order.id);
  assert.equal(stock(f).status,'Còn hàng');
  assert.ok(f.st.jobs().some(j=>j.id===f.job && !j.archivedAt));
  assert.equal(trashed,0);
  assert.equal(f.mock.calls.length,calls);
  assert.ok(fs.existsSync(f.source));
});

test('bước khóa tồn lỗi thì dừng Notion và Drive dù kho đang có trạng thái Đã bán', async t=>{
  const f=fixture(t,{sales:{activeOrder:()=>({id:1})}});
  f.db.db.prepare("UPDATE items SET status='Đã bán' WHERE id=?").run(ITEM);
  const r=await f.rm.remove(f.sales);
  assert.equal(step(r,'post').ok,false);
  assert.equal(step(r,'notion').ok,false);
  assert.equal(step(r,'drive').ok,false);
  assert.deepEqual(f.mock.calls,[]);
  assert.ok(fs.existsSync(f.source));
});
