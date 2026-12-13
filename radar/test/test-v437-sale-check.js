'use strict';
const assert=require('node:assert/strict');
const {test,after}=require('node:test');
const {performance}=require('node:perf_hooks');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const temp=fs.realpathSync(os.tmpdir()), outline=fs.mkdtempSync(path.join(temp,'lc437-sale-'));
process.env.LCR_DATA_DIR=outline;
const {DB}=require('../src/db');
const {SaleCheck, SALES_CUTOFF}=require('../src/sale-check');
const {InventorySync}=require('../src/inventory-sync');
const {DriveLink}=require('../src/drive');
const {PostStore}=require('../src/poster');
const {ItemRemover}=require('../src/item-remove');
const M=require('../src/match');
const {mockNotionSale, INVENTORY, CSKH, RELATION, ITEM}=require('./notion-sale-fixture');
const dbId='1'.repeat(32), buyerId='b'.repeat(32), date='2026-12-09';
const names=['Ngọn Revo 12.4','Chuôi Peri PS05','Bao thử','Ngọn thứ tư','Chuôi thứ năm'];
const ids=[ITEM, ...[2,3,4,5].map(n=>'a'.repeat(31)+n)];
const album=name=>'Kho/Ngọn/'+name;
const soldAlbum=name=>'Đã Bán/Ngọn/'+name;
const MISS={price:'Thiếu giá bán', link:'Chưa nối khách', customer:'Khách chưa có link Facebook',
  folder:'Ảnh chưa chuyển sang Đã Bán', notion:'Notion chưa ghi Đã bán'};
after(()=>{if(path.dirname(fs.realpathSync(outline))===temp)fs.rmSync(outline,{recursive:true,force:true});});

function mockInventory(fake) {
  fake.stock['Tên']={type:'title'};
  fake.stock['Giá bán đề xuất ']={type:'number'};
  return (token,p,method='GET',body)=>{
    if(p==='/v1/databases/'+dbId)return {data_sources:[{id:INVENTORY}]};
    if(p==='/v1/data_sources/'+INVENTORY+'/query') return {
      results:Object.values(fake.pages).filter(pg=>pg.parent.data_source_id===INVENTORY).map(pg=>structuredClone(pg)),has_more:false
    };
    return fake.request(token,p,method,body);
  };
}

async function fixture(t,{baseline=false}={}) {
  const db=new DB(':memory:'), dir=fs.mkdtempSync(path.join(outline,'drive-')), fake=mockNotionSale();
  const drive=new DriveLink(db), poster={store:new PostStore(db)};
  t.after(()=>db.db.close());
  function photo(rel){const folder=path.join(dir,...rel.split('/'));fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'photo.jpg'),'ảnh thử');}
  for(let i=0;i<ids.length;i++){
    const page=fake.makeStock(ids[i]);
    page.url='https://www.notion.so/'+ids[i];
    page.properties['Tên']={type:'title',title:[{plain_text:names[i]}]};
    page.properties['Giá bán đề xuất ']={type:'number',number:2400000};
    photo(baseline&&i===1?soldAlbum(names[i]):album(names[i]));
  }
  let now=SALES_CUTOFF+2000, deny=false;
  const request=mockInventory(fake);
  db.saveSettings({driveRoot:dir,notionToken:'secret_fixture',notionDb:dbId,notionSource:INVENTORY});
  const sync=new InventorySync(db,drive,{fetchInventory:(t,d,s)=>M.fetchNotionInventory(t,d,s,request)});
  t.after(()=>sync.stop());
  function setSold(id, options={}) {
    const p=fake.pages[id].properties;
    p['Trạng Thái'].select.name='Đã bán';
    p['Ngày Bán'].date={start:date};
    p['Giá Bán'].number=options.price||null;
    p[RELATION].relation=(options.ids||[]).map(id=>({id}));
  }
  if(baseline){
    for(const id of [ids[0],ids[2],ids[3]]) setSold(id);
    setSold(ids[3],{price:1800000,ids:[buyerId]});
    fake.makeCustomer(buyerId,'https://www.facebook.com/abc');
    db.db.prepare("INSERT INTO item_sold_local (itemId,soldAt,saleDate,price) VALUES(?,?,?,?)").run(ids[4],now,date,1800000);
  }
  await sync.refreshNotion();
  for(let i=0;i<ids.length;i++) drive.setLink(ids[i],baseline&&i===1?soldAlbum(names[i]):album(names[i]));
  const check=new SaleCheck({db,inventory:sync,now:()=>now,fetchCustomer:(token,id,source)=>{
    if(deny)throw Object.assign(new Error('ntn_example_forbidden'),{status:403});
    return M.fetchNotionCustomer(token,id,source,request);
  }});
  check.scan();
  const rm=new ItemRemover({db,drive,poster,inventory:sync,saleCheck:check,
    saleSchema:(token,scope)=>M.notionSaleSchema(token,scope,request),
    sell:(token,id,scope,b)=>M.notionSellItem(token,id,scope,b,request)});
  const refresh=async()=>{await sync.refreshNotion();await check.refresh();return check.list();};
  const sale={itemId:ITEM,reason:'ban',complete:true,confirm:true,notion:true,drive:true,price:'1m8',date,
    facebookLink:'https://m.facebook.com/abc?mibextid=1'};
  const move=(from,to)=>{
    const a=path.resolve(dir,...from.split('/')), b=path.resolve(dir,...to.split('/'));
    assert.ok(a.startsWith(dir+path.sep)&&b.startsWith(dir+path.sep));
    fs.mkdirSync(path.dirname(b),{recursive:true});
    fs.renameSync(a,b);
    drive.sync();
    assert.equal(drive.links().get(ITEM).dir,to);
  };
  return {db,dir,check,rm,fake,drive,refresh,sale,setSold,photo,move,
    time:v=>{now=v;}, forbid:()=>{deny=true;}};
}

const states=f=>f.db.db.prepare('SELECT * FROM sale_check ORDER BY itemId').all();
const one=result=>result.items.find(r=>r.itemId===ITEM);
const sorted=a=>[...a].sort();

test('một lần lập mốc bỏ qua 5 món đã bán sẵn từ Drive, Notion và app',async t=>{
  const f=await fixture(t,{baseline:true});
  assert.equal(f.check.list().count,0);
  assert.equal(states(f).filter(r=>r.baseline===1).length,5);
  await f.refresh();
  assert.equal(f.check.list().count,0);
});

test('Notion ghi Đã bán sau mốc thì báo giá, khách, ảnh Kho và chỉ ghi nhật ký một lần',async t=>{
  const f=await fixture(t); f.setSold(ITEM);
  const first=await f.refresh();
  assert.deepEqual(sorted(one(first).missing),sorted([MISS.price,MISS.link,MISS.folder]));
  assert.equal(states(f)[0].source,'notion');
  await f.refresh();
  assert.equal(f.db.logs(10).filter(x=>x.msg.includes('Đã bán thiếu thông tin: '+names[0])).length,1);
});

test('kéo thư mục sang Đã Bán khi Notion còn hàng thì báo lệch và thiếu thông tin',async t=>{
  const f=await fixture(t); f.move(album(names[0]),soldAlbum(names[0]));
  const d=await f.refresh();
  assert.deepEqual(sorted(one(d).missing),sorted([MISS.price,MISS.link,MISS.notion]));
  assert.equal(states(f)[0].source,'drive');
});

test('Bổ sung gọi luồng ghi bán hiện có, chuẩn hóa giá và khách rồi hết báo',async t=>{
  const f=await fixture(t);f.setSold(ITEM);await f.refresh();
  const preview=await f.rm.preview(ITEM,{complete:true});
  assert.equal(preview.price,2400000);
  const billed=await f.rm.remove(f.sale);
  assert.equal(billed.ok,true,JSON.stringify(billed.steps));
  const pg=f.fake.pages[ITEM].properties, id=pg[RELATION].relation[0].id;
  const customer=f.fake.pages[id].properties;
  assert.equal(pg['Giá Bán'].number,1800000);
  assert.equal(customer['Khách Hàng'].title[0].plain_text,'abc');
  assert.equal(customer.Facebook.url,'https://www.facebook.com/abc');
  assert.equal(fs.readFileSync(path.join(f.dir,...soldAlbum(names[0]).split('/'),'photo.jpg'),'utf8'),'ảnh thử');
  assert.equal((await f.refresh()).count,0);
  assert.ok(states(f)[0].okAt);
});

test('khách đã nối thiếu Facebook được sửa đúng trang khi Long chọn chính khách đó',async t=>{
  const f=await fixture(t);
  f.fake.makeCustomer(buyerId,null,date);
  f.setSold(ITEM,{price:1800000,ids:[buyerId]});f.move(album(names[0]),soldAlbum(names[0]));
  assert.deepEqual(one(await f.refresh()).missing,[MISS.customer]);
  const r=await f.rm.remove({...f.sale,customerId:buyerId,buyer:'Tên hiển thị khác'});
  assert.equal(r.ok,true,JSON.stringify(r.steps));
  assert.ok(r.steps.every(s=>s.key!=='drive'));
  assert.equal(f.fake.pages[buyerId].properties.Facebook.url,'https://www.facebook.com/abc');
  assert.equal(f.fake.pages[buyerId].properties['Khách Hàng'].title[0].plain_text,'Khách cũ');
  assert.equal(f.fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/pages').length,0);
  assert.equal((await f.refresh()).count,0);
  assert.ok(states(f)[0].okAt);
});

test('thư mục Đã Bán chưa nối món chỉ báo khi mtime từ mốc trở đi',async t=>{
  const f=await fixture(t);
  const current=soldAlbum('Hàng chưa nối'), old=soldAlbum('Hàng bỏ qua trước mốc');
  for (const [rel,at] of [[current,SALES_CUTOFF+1500],[old,SALES_CUTOFF-10000]]){
    f.photo(rel);const d=new Date(at);fs.utimesSync(path.join(f.dir,...rel.split('/')),d,d);
  }
  f.drive.sync();f.check.scan();
  assert.deepEqual(f.check.list().folders.map(r=>r.dir),[current]);
});

test('bỏ qua cần lý do, có nhật ký và không báo lại',async t=>{
  const f=await fixture(t);f.setSold(ITEM);await f.refresh();
  assert.throws(()=>f.check.skip({itemId:ITEM,confirm:true,note:''}),/lý do/i);
  f.check.skip({itemId:ITEM,confirm:true,note:'Khách đổi hàng'});
  assert.equal((await f.refresh()).count,0);
  assert.match(states(f)[0].skipNote,/Khách đổi hàng/);
  assert.ok(f.db.logs(10).some(r=>r.msg.includes('Khách đổi hàng')));
});

test('hoàn tác về còn hàng xóa dòng kiểm và một giao dịch trước mốc được bỏ qua',async t=>{
  const f=await fixture(t);f.setSold(ITEM);await f.refresh();
  f.fake.pages[ITEM].properties['Trạng Thái'].select.name='Còn hàng';
  await f.refresh();
  assert.equal(states(f).length,0);
  f.time(SALES_CUTOFF-1000);f.setSold(ITEM);
  assert.equal((await f.refresh()).count,0);
  assert.equal(states(f)[0].baseline,1);
});

test('không đọc được CSKH chỉ đưa cảnh báo chung, không kết luận thiếu Facebook',async t=>{
  const f=await fixture(t);
  f.fake.makeCustomer(buyerId,null);
  f.setSold(ITEM,{price:1800000,ids:[buyerId]});
  f.move(album(names[0]),soldAlbum(names[0]));
  f.forbid();
  const d=await f.refresh();
  assert.equal(d.items.length,0);
  assert.match(d.warn,/CSKH/);
  assert.doesNotMatch(d.warn,/ntn_|secret_/);
  assert.equal(states(f)[0].okAt,0);
});

test('lấy đầy đủ quan hệ có phân trang và giữ giá đề xuất riêng',async t=>{
  const fake=mockNotionSale(), req=mockInventory(fake), a='f'.repeat(32);
  const ids=Array.from({length:27},(_,i)=>'e'+String(i).padStart(31,'0'));
  const p=fake.makeStock(a,INVENTORY,ids.slice(0,25));
  p.properties['Tên']={type:'title',title:[{plain_text:'Thử phân trang'}]};
  p.properties['Giá bán đề xuất ']={type:'number',number:2400000};
  p.properties['Giá Bán'].number=1800000;
  p.properties[RELATION].has_more=true;
  fake.oldRelations.set(a,ids);
  const row=(await M.fetchNotionInventory('secret_fixture',dbId,INVENTORY,req)).items.find(r=>r.id===a);
  assert.equal(row.price,2400000);
  assert.equal(row.soldPrice,1800000);
  assert.deepEqual(row.customerIds,ids);
});

test('kiểm 300 món bằng SQLite, không gọi Notion trong lượt kiểm cục bộ',()=>{
  const copy=process.env.LCR_437_COPY_DB;
  const file=copy?path.join(outline,'load.db'):':memory:';
  if(copy)fs.copyFileSync(copy,file);
  const db=new DB(file);
  try {
    new DriveLink(db);
    const ids=Array.from({length:300},(_,i)=>'load-'+i);
    db.upsertItems(ids.map(id=>({id,name:'Món thử '+id,status:'Còn hàng'})));
    const check=new SaleCheck({db,inventory:{writableScope:()=>''},now:()=>SALES_CUTOFF+10000,fetchCustomer:()=>{throw new Error('Gọi mạng ngoài yêu cầu');}});
    check.scan();
    db.db.exec("UPDATE items SET status='Đã bán' WHERE id LIKE 'load-%'");
    const times=[];
    for(let i=0;i<5;i++){const t=performance.now();check.scan();times.push(performance.now()-t);}
    assert.equal(check.list().items.filter(i=>i.itemId.startsWith('load-')).length,300);
    const median=times.slice().sort((a,b)=>a-b)[2];
    console.log('SQLite 300 món · trung vị '+median.toFixed(2)+' ms · '+JSON.stringify(times.map(t=>+t.toFixed(2))));
    if(copy)assert.ok(median<50,'Kiểm 300 món mất '+median+' ms');
  } finally {db.db.close();}
});
