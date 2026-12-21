'use strict';
const assert = require('node:assert/strict');
const {test,after} = require('node:test');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(tmp,'lcr-finance-test-'));
process.env.LCR_DATA_DIR=data;
process.env.LCR_TEST='1';
after(()=>{if(path.dirname(fs.realpathSync(data))===tmp) fs.rmSync(data,{recursive:true,force:true});});

const {DB} = require('../src/db');
const {SalesStore} = require('../src/sales');
const {DriveLink} = require('../src/drive');
const {PostStore} = require('../src/poster');
const {Consign} = require('../src/consign');
const {ItemRemover} = require('../src/item-remove');
const {SaleCheck} = require('../src/sale-check');
const {createPrices} = require('../src/item-prices');
const {mockNotionSale,ITEM,INVENTORY,RELATION,CSKH} = require('./notion-sale-fixture');
const {notionSellItem} = require('../src/match');
const {orderInvoice} = require('../src/web/invoice');
const {report,change,pendingCount} = require('../src/order-finance');
const stock = {id:ITEM,name:'Ngọn mẫu',cost:2800000,price:4000000,status:'Còn hàng',stt:14};
function fixture(t) {
  const db = new DB(':memory:'), x=db.db;
  t.after(()=>x.close());
  const drive = new DriveLink(db), sales = new SalesStore(db,drive);
  const poster={store:new PostStore(db),markReplan(){}};
  const consign = new Consign({poster,drive});
  const remover = new ItemRemover({db,drive,sales,poster,inventory:{writableScope:()=>''}});
  db.upsertItems([stock],{replace:true});
  const body = {itemId:ITEM,buyer:'Khách mẫu',channel:'zalo',contact:'zalo-mau',method:'cod',
    price:'4m',deposit:'500k',ship:'30k',date:'2026-12-18',recordKey:randomUUID(),confirm:true};
  const totals=()=>report(x).totals;
  const update=(order,action,extra={})=>{
    const {ref,revision}=order.payment;
    change(sales,{ref,revision,action,...extra});
    return sales.orderSync(order.id);
  };
  return {db,x,sales,remover,body,consign,totals,update};
}
test('Hóa đơn kiểm lại nguồn CSKH, khách giữ cọc và số tiền ngay trước khi ghi',async t=>{
  const {db,x,remover}=fixture(t);
  const driveRoot=fs.mkdtempSync(path.join(data,'web-drive-'));
  fs.mkdirSync(path.join(driveRoot,'Kho'));
  new (require('../src/web/settings').Settings)(db).save({driveRoot});
  db.saveSettings({driveRoot,notionSyncedSource:INVENTORY,notionCustomerSource:CSKH,driveAutoCreate:false});
  const inventory={writableScope:()=>INVENTORY,notions:{},notionWrites:0};
  const writes=[];
  let onQuery;
  const {routes}=require('../src/web/routes').createWeb({db,inventory,remover,dataDir:data,runSaleSync(){},
    request:async(_,url,method,payload)=>{
      if(url.endsWith('/query')) {
        onQuery?.();
        return {results:[]};
      }
      if(method==='POST'||method==='PATCH')writes.push(payload.properties.Facebook.url);
      return {properties:{'Giá chốt LC':{type:'number'}}};
    }});
  const bill={id:ITEM,template:'',buyer:'Khách thử',price:4000000,date:'2026-12-18',facebookLink:'facebook.com/demo.buyer',
    payMode:'coc',deposit:500000,ship:30000,record:true,sold:true,confirm:true};
  const run=patch=>routes['POST /api/web/invoice']({...bill,...patch});
  await assert.rejects(run({deposit:4010000}),/tiền cọc/);
  onQuery=()=>db.saveSettings({notionCustomerSource:'c'.repeat(32)});
  await assert.rejects(run({sold:false}),/Nguồn CSKH/);
  db.saveSettings({notionCustomerSource:CSKH});
  onQuery=()=>x.prepare(`INSERT INTO sales_lead (name,personId,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES ('Khách thử','demo.buyer','deposit',?,4000000,500000,1,1)`).run(ITEM);
  await assert.rejects(run({facebookLink:'facebook.com/other.buyer'}),/giữ cọc/);
  onQuery=null;
  await assert.rejects(run({deposit:300000}),/Tiền cọc khác/);
  assert.deepEqual(writes,[]);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM sales_order').get().n,0);
  const receipt=await run({});
  assert.deepEqual(writes,['https://www.facebook.com/demo.buyer']);
  assert.equal(remover.sales.orderSync(receipt.orderId).payment.left,3530000);
});

test('đơn cũ đổi giá phải xác nhận lại, đã thu tiền chỉ được bổ sung thông tin cùng giá', async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-19T00:00:00Z')});
  const {db,x,sales,remover,totals,body}=fixture(t);
  const check=new SaleCheck({db,inventory:remover.inventory});
  remover.saleCheck=check;
  check.scan();
  const edit=(price,extra={})=>remover.remove({itemId:ITEM,reason:'ban',confirm:true,
    price,facebookLink:'https://www.facebook.com/khach.mau',date:body.date,...extra});
  assert.ok((await edit('3m')).ok);
  const receive=({ref,revision})=>change(sales,{action:'receive',ref,revision,confirm:true});
  const stale=report(x,'unknown').rows[0];
  assert.ok((await edit('4m')).ok);
  assert.throws(()=>receive(stale),/vừa được cập nhật/);
  receive(report(x,'unknown').rows[0]);
  assert.equal(totals().received,4000000);
  const rejected=await edit('5m2');
  assert.equal(rejected.ok,false);
  assert.match(rejected.steps[0].msg,/Đã xác nhận thu tiền/);
  assert.equal(totals().received,4000000);
  assert.equal(remover.item(ITEM).price,4000000);
  const complete=price=>edit(price,{complete:true,only:['post'],note:'Bổ sung'});
  assert.equal((await complete('5m2')).ok,false);
  assert.equal(check.completion(ITEM),null);
  assert.ok((await complete('4m')).ok);
  assert.equal(check.completion(ITEM).price,4000000);
  assert.equal(x.prepare('SELECT saleNote FROM item_sold_local WHERE itemId=?').get(ITEM).saleNote,'Bổ sung');
  assert.equal(totals().received,4000000);
});
test('đã hoàn tiền, chờ Notion thì bỏ thu, cọc, COD và lãi đổi, vẫn khóa cả hai cây', t=>{
  for (const method of ['cod','ck','unknown']) {
    const {x,sales,db,body,totals,update}=fixture(t);
    const order=sales.recordSale({...body,method,tradeName:'Ngọn đổi',tradeValue:'1m2',resale:'2m'},INVENTORY);
    const shipped=update(order,'ship');
    const latest=update(shipped,'expense',{amount:'40k',note:'Phí giao',requestId:randomUUID()});
    assert.equal(totals().received,method==='ck'?2830000:500000);
    assert.equal(totals().capital,1200000);
    assert.equal(pendingCount(x),method==='cod'?1:0);
    const state=x.prepare('UPDATE sales_order SET notionState=? WHERE id=?');
    state.run('sent',order.id);
    sales.requestNotionUndo(order.leadId,1,'Đã trả tiền',INVENTORY);
    for (const status of ['undo_queued','undo_blocked','undo_writing']) {
      if (status!=='undo_queued') state.run(status,order.id);
      const {payment}=sales.orderSync(order.id);
      assert.equal(payment.received,0);
      assert.equal(payment.left,0);
      assert.equal(payment.trade.realized,0);
      assert.equal(payment.trade.expected,null);
      assert.equal(payment.trade.status,'Chờ hoàn đổi');
      assert.equal(totals().net,-40000);
      assert.equal(totals().deposit,0);
      assert.equal(totals().pending,0);
      assert.equal(totals().capital,0);
      assert.equal(pendingCount(x),0);
      assert.equal(report(x,'returned').rows[0].notionState,status);
      for (const filter of ['received','deposit','pending','unknown','shipping','capital']) {
        assert.equal(report(x,filter).rows.length,0);
      }
      assert.equal(db.itemsInStock().length,0);
      assert.throws(()=>update(latest,'receive',{confirm:true}),/đang hoàn tác/);
    }
    sales.finishNotionUndo(order.id,()=>{});
    assert.equal(totals().capital,stock.cost);
    assert.equal(totals().net,-40000);
    assert.equal(db.itemsInStock()[0].id,ITEM);
  }
});
test('giá cây nhận đổi lưu tại máy, tính lại lãi và giữ đúng giá khi hoàn bán lại', async t=>{
  const {db,sales,remover,body,totals,update}=fixture(t);
  const swap={...body,tradeName:'Chuôi nhận đổi',tradeValue:'1m2',resale:'2m'};
  const order=sales.recordSale(swap);
  const id=order.payment.trade.itemId;
  const trade=()=>sales.orderSync(order.id).payment.trade;
  const offline=()=>assert.fail('Cây nhận đổi phải lưu tại máy');
  const prices=createPrices({db,inventory:{writableScope:offline},request:offline});
  const original=prices.detail(id);
  const values={dang:'2m5',up:'2m3',web:'2m7'};
  const saved=await prices.setItemPrices(id,values,{expected:original});
  assert.match(saved.message,/trên máy/);
  assert.equal(prices.list().find(r=>r.id===id).dang,2500000);
  assert.deepEqual(prices.history(id).map(r=>[r.kind,r.oldPrice,r.newPrice,r.by]),
    [['web',0,2700000,'app'],['up',0,2300000,'app'],['dang',2000000,2500000,'app']]);
  await assert.rejects(prices.setItemPrices(id,values,{expected:original}),e=>e.conflict?.local===true);
  assert.equal(remover.recordPreview(id).price,2500000);
  assert.equal(trade().price,2500000);
  assert.equal(trade().expected,1300000);
  assert.equal(trade().resaleProfit,null);
  update(order,'expense',{amount:'40k',note:'Giao đơn gốc',requestId:randomUUID()});
  assert.equal(trade().realized,1160000);
  assert.equal(sales.recordSale(swap).id,order.id);
  assert.equal(totals().capital,1200000);
  const sold=sales.recordSale({...body,itemId:id,method:'tm',price:'2m4',deposit:0,ship:0,recordKey:randomUUID()});
  assert.equal(sold.notionState,'none');
  assert.equal(trade().price,2400000);
  assert.equal(trade().expected,null);
  assert.equal(trade().resaleProfit,1200000);
  update(sold,'expense',{amount:'50k',note:'Giao cây đổi',requestId:randomUUID()});
  assert.equal(trade().resaleProfit,1150000);
  assert.equal(trade().realized,1160000);
  await assert.rejects(prices.setItemPrices(id,values),/không còn/);
  sales.cancelOrder(sold.leadId,1,'Hoàn bán lại',()=>{});
  assert.equal(trade().resaleProfit,null);
  assert.equal(trade().realized,1160000);
  assert.equal(trade().price,2500000);
  assert.equal(trade().expected,1300000);
  assert.equal(prices.history(id).length,3);
});
test('cọc và COD cộng đúng một lần, nhận sau khi giao, giữ chi phí khi hoàn', t=>{
  const {sales,x,body,totals,update}=fixture(t);
  const order=sales.recordSale(body);
  assert.equal(totals().received,500000);
  assert.equal(totals().deposit,500000);
  assert.equal(totals().pending,3530000);
  assert.equal(totals().capital,0);
  assert.equal(report(x,'pending').rows[0].orderId,order.id);
  const shipping=update(order,'ship');
  assert.equal(report(x,'shipping').rows.length,1);
  const delivered=update(shipping,'deliver');
  assert.equal(totals().received,500000);
  assert.throws(()=>update(shipping,'receive',{confirm:true}),/vừa được cập nhật/);
  const paid=update(delivered,'receive',{confirm:true});
  assert.equal(paid.payment.left,0);
  assert.equal(totals().received,4030000);
  assert.equal(totals().deposit,0);
  assert.equal(totals().pending,0);
  assert.throws(()=>update(delivered,'receive',{confirm:true}),/vừa được cập nhật/);
  const fee={amount:'40k',note:'Cước thử',requestId:randomUUID()};
  update(paid,'expense',fee);
  assert.throws(()=>update(paid,'expense',fee),/vừa được cập nhật/);
  assert.equal(totals().net,3990000);
  assert.equal(report(x,'expense').rows[0].ref,order.payment.ref);
  sales.cancelOrder(order.leadId,1,'Đã hoàn tiền',()=>{});
  assert.equal(totals().received,0);
  assert.equal(totals().pending,0);
  assert.equal(totals().net,-40000);
  assert.equal(totals().capital,2800000);
  assert.equal(report(x,'returned').rows[0].delivery,'returned');
});
test('không tạo khách Facebook khi bán tại quầy hoặc qua Zalo, giữ liên kết sẵn có trên Kho', async t=>{
  const {sales,body}=fixture(t);
  for (const channel of ['store','zalo']) {
    const order=sales.recordSale({...body,channel,method:'tm',contact:channel==='store'?'':body.contact,recordKey:randomUUID()});
    const data=sales.recordedSale(order),mock=mockNotionSale();
    const existing='a'.repeat(32);
    mock.makeStock(ITEM,INVENTORY,[existing]);
    assert.equal(data.facebookLink,'');
    assert.equal(data.channel,channel);
    assert.equal(order.payment.left,0);
    const sync=()=>notionSellItem('demo',ITEM,INVENTORY,data,mock.request);
    await sync(); await sync();
    assert.equal(mock.calls.filter(c=>c.method==='PATCH').length,1);
    assert.equal(mock.calls.some(c=>c.method==='POST'||c.path.includes(CSKH)),false);
    assert.deepEqual(mock.pages[ITEM].properties[RELATION].relation,[{id:existing}]);
    assert.equal(mock.pages[ITEM].properties['Giá Bán'].number,4000000);
    mock.pages[ITEM].properties['Giá Bán'].number=1000000;
    await assert.rejects(sync(),/giao dịch khác/);
    sales.cancelOrder(order.leadId,1,'Đã hoàn tiền',()=>{});
  }
  assert.throws(()=>sales.recordSale({...body,contact:''}),/Zalo/);
  assert.throws(()=>sales.recordSale({...body,channel:'khac'}),/Kênh|kênh|nơi khách/);
});
test('nhập đổi và ghi bán cùng giao dịch, hủy trả tồn, không lặp khi mất phản hồi', t=>{
  const {sales,db,x,body,totals}=fixture(t);
  const swap={...body,tradeName:'Chuôi đổi',tradeValue:'1m2',resale:'2m'};
  x.exec("CREATE TRIGGER fail_trade BEFORE INSERT ON items WHEN NEW.id LIKE 'trade:%' BEGIN SELECT RAISE(ABORT,'thử lỗi'); END");
  assert.throws(()=>sales.recordSale(swap),/thử lỗi/);
  for(const table of ['sales_order','sales_payment','sales_trade','sales_lead','item_sold_local']) {
    assert.equal(x.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  }
  x.exec('DROP TRIGGER fail_trade');
  assert.throws(()=>sales.recordSale({...swap,tradeValue:'4m'}),/vượt tổng đơn/);
  const order=sales.recordSale(swap);
  assert.equal(sales.recordSale(swap).id,order.id);
  assert.equal(sales.recordSale({...swap,recordKey:randomUUID()}).id,order.id);
  assert.throws(()=>sales.recordSale({...swap,tradeValue:'1m'}),/đã có giao dịch/);
  assert.equal(order.payment.trade.difference,2800000);
  assert.equal(order.payment.trade.realized,1200000);
  assert.equal(order.payment.trade.expected,800000);
  assert.equal(totals().received,500000);
  assert.equal(totals().pending,2330000);
  db.upsertItems([stock],{replace:true,notion:true});
  assert.equal(totals().capital,1200000);
  const incoming=db.itemsInStock();
  assert.equal(incoming.length,1);
  assert.equal(incoming[0].name,'Chuôi đổi');
  assert.equal(incoming[0].price,2000000);
  const resale=sales.recordSale({...body,itemId:incoming[0].id,method:'tm',price:'2m',deposit:0,ship:0,recordKey:randomUUID()});
  assert.equal(resale.notionState,'none');
  assert.equal(totals().capital,0);
  assert.equal(totals().received,2500000);
  assert.equal(sales.orderSync(order.id).payment.trade.expected,null);
  assert.throws(()=>sales.cancelOrder(order.leadId,1,'Hoàn hàng',()=>{}),/Cây nhận đổi/);
  sales.cancelOrder(resale.leadId,1,'Hoàn bán lại',()=>{});
  sales.cancelOrder(order.leadId,1,'Hoàn đổi',()=>{});
  assert.equal(db.itemsInStock()[0].id,ITEM);
  assert.equal(totals().received,0);
  assert.equal(totals().pending,0);
  assert.equal(totals().capital,2800000);
  assert.equal(report(x,'returned').rows.length,2);
});
test('hóa đơn lấy đúng giá của đơn đã lưu, hỗ trợ số tiền bù và che giá',async t=>{
  const {sales,remover,body,x,update}=fixture(t);
  const order=sales.recordSale({...body,tradeName:'Mẫu nhận',tradeValue:'1m2',note:'Nội bộ riêng'});
  const args={id:order.id,revision:order.payment.revision,price:1,buyer:'Sai tên'};
  let html;
  const opts={render:async source=>{html=source;return Buffer.from('png');}};
  const bill=await orderInvoice(remover,args,{},opts);
  assert.match(html,/Khách mẫu/);
  assert.match(html,/4\.000\.000/);
  assert.match(html,/1\.200\.000/);
  assert.match(html,/2\.330\.000/);
  assert.doesNotMatch(html,/Nội bộ riêng|Sai tên|2\.800\.000/);
  assert.match(bill.message,/2\.330\.000 đ thu COD/);
  await orderInvoice(remover,{...args,hidePrice:true},{},opts);
  assert.doesNotMatch(html,/4\.000\.000|1\.200\.000|2\.330\.000/);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM sales_order').get().n,1);
  update(order,'receive',{confirm:true});
  await assert.rejects(orderInvoice(remover,args,{},opts),/Đơn đã thay đổi/);
});
test('đơn cũ chưa đối chiếu, tiền chủ dùng đúng sổ ký gửi, cọc không đếm trùng', t=>{
  const {x,totals,consign,sales}=fixture(t);
  x.exec(`INSERT INTO kg_item(owner,name,dir,state,final,due,closedAt)
    VALUES('Chủ thử','Ký gửi','Mẫu','sold',3000000,2000000,1)`);
  assert.equal(totals().owed,2000000);
  assert.equal(totals().unknown,1);
  assert.equal(totals().received,0);
  const r=report(x,'owed').rows[0];
  change(sales,{action:'cod',ref:r.ref,revision:r.revision,deposit:'500k'});
  assert.equal(totals().pending,2500000);
  assert.equal(totals().deposit,500000);
  consign.change({action:'paid',id:1,rev:0});
  assert.equal(totals().owed,0);
  assert.equal(totals().paidOwner,2000000);
  assert.equal(totals().pending,2500000);
  change(sales,{action:'receive',ref:r.ref,revision:1,confirm:true});
  assert.equal(totals().received,3000000);
  assert.equal(totals().net,1000000);
  assert.throws(()=>change(sales,{action:'return',ref:r.ref,revision:2,confirm:true,reason:'Hoàn'}),/đối chiếu/);
  assert.equal(totals().pending,0);
  assert.equal(totals().deposit,0);
});
test('khách hoàn ký gửi trước khi trả chủ, chốt lại lần sau dùng sổ riêng', t=>{
  const {x,totals,sales,consign}=fixture(t);
  x.exec(`INSERT INTO kg_item(owner,name,dir,state,final,due,closedAt)
    VALUES('Chủ thử','Ký gửi','Mẫu','sold',3000000,2000000,1)`);
  const ref=report(x,'owed').rows[0].ref;
  change(sales,{action:'cod',ref,revision:0,deposit:'400k'});
  change(sales,{action:'return',ref,revision:1,reason:'Hoàn mẫu',confirm:true});
  assert.equal(totals().owed,0);
  assert.equal(totals().received,0);
  assert.equal(totals().pending,0);
  assert.equal(consign.get(1).state,'open');
  assert.equal(report(x,'returned').rows[0].delivery,'returned');
  consign.change({action:'sell',id:1,rev:1,final:'3m1'});
  assert.equal(totals().owed,2000000);
  assert.equal(totals().unknown,1);
  assert.equal(totals().received,0);
  assert.equal(report(x,'returned').rows.length,1);
});
test('hồ sơ đã cọc được thay bằng đơn, xác nhận tiền cũ và hủy không cộng trùng', t=>{
  const {x,totals,sales,body,update}=fixture(t);
  x.prepare("INSERT INTO sales_lead (name,stage,itemId,deposit,createdAt,updatedAt) VALUES ('A','deposit',?,500000,1,1)").run(ITEM);
  assert.equal(totals().deposit,500000);
  const order=sales.recordSale({...body,leadId:1,revision:1,method:'unknown',deposit:''});
  assert.equal(totals().deposit,500000);
  assert.equal(totals().unknown,1);
  assert.equal(totals().pending,0);
  const confirmed=update(order,'cod');
  assert.equal(totals().pending,3530000);
  assert.equal(totals().unknown,0);
  sales.cancelOrder(confirmed.leadId,2,'Hủy',()=>{});
  assert.equal(totals().received,0);
  assert.equal(totals().pending,0);
});

function mixedInvoice(t) {
  const env=fixture(t);
  const {db,x,consign,remover}=env;
  const driveRoot=fs.mkdtempSync(path.join(data,'invoice-'));
  fs.mkdirSync(path.join(driveRoot,'Kho'));
  new (require('../src/web/settings').Settings)(db).save({driveRoot});
  db.saveSettings({driveRoot,notionSyncedSource:INVENTORY,notionCustomerSource:CSKH,driveAutoCreate:false});
  const second='b'.repeat(32);
  db.upsertItems([stock,{...stock,id:second,name:'Bao thử',stt:15,price:200000}]);
  x.exec(`INSERT INTO kg_item(owner,dir,name,asking,due,note) VALUES
    ('Nội bộ','Ký gửi/Mẫu/A','Chuôi mẫu hoàn về 1tr2',1500000,1200000,'Ghi chú kín'),
    ('Nội bộ','Ký gửi/Mẫu/B','Ngọn thử',900000,NULL,'')`);
  const inventory={writableScope:()=>INVENTORY,notions:{},notionWrites:0};
  const writes=[], pages=[], customerId='c'.repeat(32);
  const remote={drop:false,query:null};
  const request=async(_,url,method,body)=>{
    if (url.endsWith(CSKH)) return {properties:{'Giá chốt LC':{type:'number'}}};
    if (url.endsWith(INVENTORY)) return {properties:{
      'Tên':{type:'title'},'Giá Thu':{type:'number'},'Giá Bán':{type:'number'},'Ngày Bán':{type:'date'},
      'Trạng Thái':{type:'select',select:{options:[{name:'Đã bán'}]}},
      [RELATION]:{type:'relation',relation:{data_source_id:CSKH}}
    }};
    if (url.endsWith(CSKH+'/query')) {
      remote.query?.();
      return {results:[]};
    }
    if (url.endsWith(INVENTORY+'/query')) {
      return {results:pages.filter(page=>page.properties['Tên'].title[0].text.content===body.filter.title.equals)};
    }
    assert.equal(url,'/v1/pages');
    writes.push(body);
    if (body.parent.data_source_id===CSKH) return {id:customerId};
    const page={...body,id:String(pages.length+1).repeat(32)};
    pages.push(page);
    if (remote.drop) { remote.drop=false; throw Error('Mất phản hồi sau khi tạo'); }
    return page;
  };
  const create=()=>require('../src/web/routes').createWeb({db,inventory,remover,consign,request,dataDir:data,runSaleSync(){}}).routes;
  const routes=create();
  const lines=[{id:ITEM,price:'4m'},{id:'kg:1',price:'1m5'},{manual:true,name:'Phấn',price:'50k'},{id:second,price:'200k'}];
  const args={buyer:'Khách thử',date:'2026-12-18',facebookLink:'facebook.com/demo.buyer',template:'',
    payMode:'coc',ship:'30k',deposit:'500k',lines};
  const preview=patch=>routes['POST /api/web/invoice']({...args,...patch});
  const confirm=(key,patch)=>routes['POST /api/web/invoice-confirm']({key,sold:true,confirm:true,...patch});
  return {...env,lines,preview,confirm,create,remote,writes,pages,routes};
}

test('Hóa đơn hỗn hợp chỉ xem ảnh trước, ghi đúng từng mã, một lượt ship và cọc',async t=>{
  const {preview,confirm,totals,writes,x,pages,consign,routes}=mixedInvoice(t);
  const status=await routes['GET /api/web/status'](null,new URL('http://local/?invoice=1'));
  assert.equal(status.consigned[0].code,'KG001');
  assert.doesNotMatch(JSON.stringify(status.consigned),/Nội bộ|Ghi chú kín|1200000|hoàn về/);
  const bill=await preview();
  assert.match(bill.message,/Phấn/);
  assert.match(bill.message,/5\.780\.000/);
  assert.match(bill.message,/5\.280\.000/);
  assert.doesNotMatch(bill.message,/Nội bộ|1\.200\.000|hoàn về/);
  assert.equal(writes.length,0);
  assert.equal(consign.get(1).state,'open');
  await assert.rejects(confirm(bill.key,{confirm:false}),/Xác nhận/);
  await assert.rejects(preview({sold:true}),/Xuất ảnh/);
  const result=await confirm(bill.key,{price:1});
  assert.equal(result.orderIds.length,2);
  assert.equal(result.pending,0);
  assert.equal(writes[0].properties['Giá chốt LC'].number,5750000);
  assert.equal(pages.length,1);
  const fields=pages[0].properties;
  assert.equal(fields['Giá Thu'].number,1200000);
  assert.equal(fields['Giá Bán'].number,1500000);
  assert.equal(fields['Ngày Bán'].date.start,'2026-12-18');
  assert.equal(fields['Trạng Thái'].select.name,'Đã bán');
  assert.equal(fields[RELATION].relation[0].id,'c'.repeat(32));
  assert.equal(consign.get(1).state,'sold');
  assert.equal(totals().received,500000);
  assert.equal(totals().pending,5280000);
  assert.equal(totals().owed,1200000);
  assert.equal(x.prepare("SELECT count(*) n FROM items WHERE status='Đã bán'").get().n,2);
  assert.deepEqual(await confirm(bill.key),result);
  assert.equal(writes.length,2);
});

test('Thử lại sau khi mất phản hồi tạo dòng ký gửi, mở lại Radar cũng không tạo trùng',async t=>{
  const {preview,confirm,lines,create,remote,pages,writes}=mixedInvoice(t);
  const {key}=await preview({lines:[lines[1],{id:'kg:2',price:'950k'}]});
  await assert.rejects(confirm(key),/hoàn về/);
  assert.equal(writes.length,0);
  remote.drop=true;
  assert.equal((await confirm(key,{dues:{'kg:2':'800k'}})).pending,2);
  assert.equal(pages.length,1);
  const routes=create();
  assert.equal((await routes['POST /api/web/invoice-retry']({key})).pending,0);
  assert.equal(pages.length,2);
  assert.equal(pages[1].properties['Giá Thu'].number,800000);
  assert.equal(writes.length,3);
});

test('Từ chối trùng món, giá sai, ghi khi kho đã đổi và cọc thuộc khách khác',async t=>{
  const {preview,confirm,lines,writes,x,consign}=mixedInvoice(t);
  await assert.rejects(preview({lines:[lines[0],lines[0]]}),/đã có/);
  await assert.rejects(preview({lines:[{manual:true,name:'',price:'20k'}]}),/tên món/);
  await assert.rejects(preview({lines:[{...lines[0],price:'-1'}]}),/giá chốt/);
  const {key}=await preview();
  x.exec("UPDATE kg_item SET rev=rev+1 WHERE id=1");
  await assert.rejects(confirm(key),/thay đổi/);
  const bill=await preview();
  x.prepare(`INSERT INTO sales_lead(name,personId,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES ('Khách mẫu','other.buyer','deposit',?,4000000,500000,1,1)`).run(ITEM);
  await assert.rejects(confirm(bill.key),/giữ cọc/);
  assert.equal(writes.length,0);
  assert.equal(consign.get(1).state,'open');
});

test('Lỗi khi ghi món cuối hoàn lại tồn kho, sổ ký gửi và giao dịch trên máy',async t=>{
  const {preview,confirm,x,consign,pages}=mixedInvoice(t);
  const {key}=await preview();
  x.exec("CREATE TRIGGER fail_test BEFORE INSERT ON sales_extra BEGIN SELECT RAISE(ABORT,'lỗi thử'); END");
  await assert.rejects(confirm(key),/chưa ghi bán/);
  assert.equal(pages.length,0);
  assert.equal(consign.get(1).state,'open');
  for(const table of ['invoice_batch','sales_order','sales_payment','invoice_consigned','kg_event']) {
    assert.equal(x.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  }
});

test('Hóa đơn tự nhập dùng được khi không có hàng trong kho',async t=>{
  const {preview,confirm,lines,x,totals,pages}=mixedInvoice(t);
  x.exec('DELETE FROM items;DELETE FROM kg_item');
  const {key,message}=await preview({lines:[lines[2]],deposit:0,payMode:'ck'});
  assert.match(message,/Phấn/);
  assert.deepEqual((await confirm(key)).orderIds,[]);
  assert.equal(pages.length,0);
  assert.equal(totals().received,80000);
});

test('Khách đã cọc được tính một lần ngay trên ảnh COD, giữ đúng món khi chốt',async t=>{
  const {preview,confirm,x,totals,lines}=mixedInvoice(t);
  x.prepare(`INSERT INTO sales_lead(name,personId,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES ('Khách mẫu','demo.buyer','deposit',?,4000000,500000,1,1)`).run(ITEM);
  const bill=await preview({lines:[lines[1],lines[0]],payMode:'cod',deposit:''});
  assert.equal(bill.prior,500000);
  assert.match(bill.message,/5\.030\.000/);
  await confirm(bill.key);
  assert.equal(totals().received,500000);
  assert.equal(totals().pending,5030000);
  assert.equal(x.prepare('SELECT deposit FROM sales_order').get().deposit,500000);
});

test('Chiết khấu lưu đúng hàng nhà, ký gửi, món tự nhập, CSKH và lần xuất lại',async t=>{
  const {preview,confirm,remover,x,pages,writes,consign,totals}=mixedInvoice(t);
  const bill=await preview({discount:'575k'});
  assert.deepEqual(bill.allocation,{prices:[3600000,1350000,45000,180000],net:5175000,ship:30000,discount:575000});
  assert.match(bill.message,/Chiết khấu 575\.000 đ/);
  assert.match(bill.message,/5\.205\.000/);
  assert.match(bill.message,/4\.705\.000/);
  assert.equal(writes.length,0);
  const result=await confirm(bill.key,{discount:1,prices:[1]});
  assert.equal(writes[0].properties['Giá chốt LC'].number,5175000);
  assert.equal(pages[0].properties['Giá Thu'].number,1200000);
  assert.equal(pages[0].properties['Giá Bán'].number,1350000);
  assert.equal(consign.get(1).final,1350000);
  assert.equal(x.prepare('SELECT price FROM sales_extra').get().price,45000);
  assert.deepEqual(x.prepare('SELECT amount FROM sales_order ORDER BY id').all().map(r=>r.amount),[3600000,180000]);
  assert.equal(totals().received,500000);
  assert.equal(totals().pending,4705000);
  assert.equal(totals().owed,1200000);
  const order=remover.sales.orderSync(result.orderIds[0]);
  const again=await orderInvoice(remover,{id:order.id,revision:order.payment.revision,discount:1},{},
    {render:async()=>Buffer.from('png')});
  assert.match(again.message,/Chiết khấu 400\.000 đ/);
  assert.match(again.message,/3\.130\.000 đ thu COD/);
  assert.deepEqual(await confirm(bill.key),result);
  assert.equal(writes.length,2);
});

test('Chiết khấu giữ cọc của từng mã và phân bổ lẻ đến đồng cuối cùng',async t=>{
  const {preview,confirm,lines,x,totals}=mixedInvoice(t);
  x.prepare("INSERT INTO sales_lead(name,personId,stage,itemId,quote,deposit,createdAt,updatedAt) VALUES ('Khách mẫu','demo.buyer','deposit',?,4000000,3800000,1,1)").run(ITEM);
  const bill=await preview({discount:'500.001',lines:lines.slice(0,2),deposit:'',payMode:'cod'});
  assert.deepEqual(bill.allocation.prices,[3800000,1199999]);
  await confirm(bill.key);
  assert.equal(totals().received,3800000);
  assert.equal(totals().pending,1229999);
});

function invoiceWithHold(t) {
  const env=mixedInvoice(t);
  env.x.prepare(`INSERT INTO sales_lead(name,personId,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES ('Khách mẫu','demo.buyer','deposit',?,4000000,500000,1,1)`).run(ITEM);
  const lines=[env.lines[0],{manual:true,name:'Bao cơ',price:'1m'}];
  return {...env,preview:patch=>env.preview({lines,...patch})};
}

test('Chiết khấu giữ nguyên cọc cũ và dành đủ giá bán cho cọc mới trên món viết tay',async t=>{
  const {preview,confirm,x,totals,writes}=invoiceWithHold(t);
  const bill=await preview({discount:'500k',deposit:'1m5'});
  assert.equal(bill.prior,500000);
  assert.deepEqual(bill.allocation,{prices:[3500000,1000000],net:4500000,ship:30000,discount:500000});
  const result=await confirm(bill.key);
  assert.deepEqual(await confirm(bill.key),result);
  assert.equal(writes.length,1);
  assert.equal(writes[0].properties['Giá chốt LC'].number,4500000);
  const order=x.prepare('SELECT amount,deposit FROM sales_order').get();
  assert.equal(order.amount,3500000);
  assert.equal(order.deposit,500000);
  const manual=x.prepare('SELECT price,deposit FROM sales_extra JOIN sales_payment USING(ref)').get();
  assert.equal(manual.price,1000000);
  assert.equal(manual.deposit,1000000);
  assert.equal(totals().received,1500000);
  assert.equal(totals().pending,3030000);
});

test('Giảm vào phí giao khi tiền hàng vừa đủ cọc cũ và 1 đồng cho món còn lại',async t=>{
  const {preview,confirm,remover,totals,writes,x}=invoiceWithHold(t);
  const bill=await preview({discount:'4m5',payMode:'cod',deposit:''});
  assert.deepEqual(bill.allocation,{prices:[500000,1],net:500001,ship:29999,discount:4500000});
  assert.match(bill.message,/30\.000 đ thu COD/);
  const result=await confirm(bill.key);
  assert.equal(writes[0].properties['Giá chốt LC'].number,500001);
  const order=remover.sales.orderSync(result.orderIds[0]);
  assert.equal(order.amount,500000);
  assert.equal(order.deposit,500000);
  assert.equal(order.payment.ship,29999);
  assert.equal(order.payment.shipDiscount,1);
  assert.equal(x.prepare('SELECT price FROM sales_extra').get().price,1);
  assert.equal(totals().received,500000);
  assert.equal(totals().pending,30000);
  const again=await orderInvoice(remover,{id:order.id,revision:order.payment.revision},{},
    {render:async()=>Buffer.from('png')});
  assert.match(again.message,/Chiết khấu 3\.500\.001 đ/);
  assert.match(again.message,/29\.999 đ thu COD/);
});

test('Từ chối cọc và chiết khấu không thể chia ngay khi xem trước',async t=>{
  const {preview,writes,totals}=invoiceWithHold(t);
  await assert.rejects(preview({deposit:499999}),/cọc/);
  await assert.rejects(preview({deposit:1500001,discount:'500k'}),/cọc/);
  await assert.rejects(preview({deposit:1500001}),/cọc/);
  await assert.rejects(preview({lines:[{id:ITEM,price:'490k'}]}),/cọc/);
  await assert.rejects(preview({discount:4530000}),/chiết khấu/i);
  assert.equal(writes.length,0);
  assert.equal(totals().deposit,500000);
});

test('Từ chối chiết khấu sai và bảo toàn giá khi thử lại đồng bộ ký gửi',async t=>{
  const {preview,confirm,lines,remote,pages,writes,create}=mixedInvoice(t);
  for (const discount of ['-12','2%','5.000k','6m']) await assert.rejects(preview({discount}),/chiết khấu/i);
  await assert.rejects(preview({discount:'5m5'}),/cọc/i);
  assert.equal(writes.length,0);
  const bill=await preview({lines:[lines[1]],discount:'100k',hidePrice:true});
  assert.doesNotMatch(bill.message,/100\.000|1\.400\.000|1\.500\.000|chiết khấu/i);
  remote.drop=true;
  assert.equal((await confirm(bill.key)).pending,1);
  assert.equal((await create()['POST /api/web/invoice-retry']({key:bill.key})).pending,0);
  assert.equal(pages.length,1);
  assert.equal(pages[0].properties['Giá Bán'].number,1400000);
});

test('Cọc đủ sau chiết khấu giảm phần ship phải thu, xuất lại đúng tổng',async t=>{
  const {preview,confirm,lines,totals,remover}=mixedInvoice(t);
  const bill=await preview({lines:[lines[0]],discount:'530k',deposit:'3m5'});
  assert.deepEqual(bill.allocation,{net:3500000,prices:[3500000],ship:0,discount:530000});
  const result=await confirm(bill.key);
  const order=remover.sales.orderSync(result.orderIds[0]);
  assert.equal(totals().received,3500000);
  assert.equal(totals().pending,0);
  assert.equal(order.payment.ship,0);
  const again=await orderInvoice(remover,{id:order.id,revision:order.payment.revision},{},
    {render:async()=>Buffer.from('png')});
  assert.match(again.message,/Chiết khấu 530\.000/);
  assert.match(again.message,/Đã thanh toán đủ 3\.500\.000/);
});

test('Phân bổ giữ tổng chính xác cho 30 món và số tiền lớn',()=>{
  const {netPrices}=require('../src/web/invoice-cart');
  for(const size of [1,2,3,29,30]) {
    const lines=Array.from({length:size},(_,i)=>({price:i%2===0?1000000000-i:i+1}));
    const gross=lines.reduce((sum,item)=>sum+item.price,0);
    for(const net of [size,size+1,Math.floor(gross/3),gross-1,gross]) {
      const result=netPrices(lines,net,new Map());
      assert.equal(result.reduce((a,b)=>a+b,0),net);
      assert.ok(result.every((price,i)=>Number.isSafeInteger(price) && price>0 && price<=lines[i].price));
    }
  }
});
