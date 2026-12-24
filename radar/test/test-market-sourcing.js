'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-sourcing-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
process.env.LCR_DB='';
const {DB}=require('../src/db');
const {SalesStore}=require('../src/sales');
const {DriveLink}=require('../src/drive');
const {PostStore}=require('../src/poster');
const {Consign}=require('../src/consign');
const {Needs}=require('../src/needs');
const {customerNeeds}=require('../src/needs-worker');
const {DAY}=require('../src/needs-match');
const {asking}=require('../src/market-offers');
const C=require('../src/core');
const now=Date.now()-1000;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));

function fixture(t,file=':memory:') {
  const db=new DB(file),x=db.db,local=new DatabaseSync(':memory:');
  new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const create=()=>new Needs(x,local,db.cdict());
  const engine=create();
  const write=x.prepare('INSERT INTO posts(id,author,authorId,akey,link,text,brand,model,ptype,intent,own,status,dupOf,sold,region,capturedAt,price,priceRaw) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  function post(id,text,options={}) {
    const p=C.extractProduct(text,db.cdict());
    const price=C.extractPrice(text);
    const seller=options.seller||id;
    write.run(id,'Mẫu '+id,seller,seller,options.link??'https://www.facebook.com/groups/test/posts/'+id,
      text,p.brand,p.model,p.type,options.intent||'BAN',options.own||0,options.status||'',options.dup||null,
      options.sold||0,options.region||'HCM',now-(options.age||0)*DAY,price.value,price.raw);
  }
  function sale(id,name='Mezz EC9',amount=10000000,cost=8000000,entered='2025-10-10') {
    const item='item'+id;
    x.prepare("INSERT INTO sales_lead(id,name,stage,itemId,createdAt,updatedAt) VALUES(?,'Khách mẫu','won',?,?,?)").run(id,item,now,now);
    x.prepare("INSERT INTO items(id,name,cost,status,price,stt) VALUES(?,?,?,'Đã bán',30000000,?)").run(item,name,cost,id);
    x.prepare('INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(?,?,?,?,?,1000000,?)')
      .run(id,id,item,name,amount,Date.parse('2025-10-20T10:00:00'));
    x.prepare("INSERT INTO item_sold_local(itemId,soldAt,saleDate,price,orderId,customerName) VALUES(?,?,'2025-10-20',?,?,'PRIVATE_CUSTOMER')")
      .run(item,now,amount,id);
    if(entered)x.prepare('INSERT INTO item_entry VALUES(?,?)').run('i:'+item,entered);
  }
  function run(action,b={},at=now) {
    engine.sync([],at);
    return engine.run(action,b,at);
  }
  t.after(()=>{x.close();local.close();});
  return {db,x,post,sale,engine,create,run};
}

test('Săn hàng chỉ ghép đúng mẫu còn tìm. Hai khách cùng tên, giá vượt ngân sách và bài ẩn giá',t=>{
  const {post,run}=fixture(t);
  post('a','Tìm Mezz EC9 8-10 triệu',{intent:'MUA'});
  post('a2','Tìm Mezz EC9 10 triệu',{intent:'MUA',seller:'a'});
  post('x','Bán Mezz EC9 9tr');
  post('y','Bán Mezz EC9 7mx');
  post('wrong','Bán Mezz EC7 5tr');
  post('other','Bán Mezz EC9P 5tr');
  post('expired','Bán Mezz EC9 5tr',{age:7});
  post('sold','Bán Mezz EC9 5tr',{sold:1});
  post('own','Bán Mezz EC9 5tr',{own:1});
  post('trash','Bán Mezz EC9 5tr',{status:'xoa'});
  post('sent','Bán Mezz EC9 5tr',{status:'xong'});
  post('unsafe','Bán Mezz EC9 5tr',{link:'javascript:alert(1)'});
  const saved=run('save',{name:'Mẫu a',source:'Zalo',brand:'Mezz',model:'EC9',max:'8tr',note:'PRIVATE_NOTE'});
  const result=run('hunt');
  assert.equal(result.total,2);
  const x=result.rows.find(r=>r.author==='Mẫu x');
  assert.equal(x.count,2);
  assert.deepEqual(x.customers.map(c=>c.gap),[-1000000,1000000]);
  assert.match(x.url,/posts\/x$/);
  assert.match(x.customers[1].url,/posts\/a/);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_NOTE|javascript:/);
  const y=result.rows.find(r=>r.author==='Mẫu y');
  assert.equal(y.price,null);
  assert.equal(y.customers[0].gap,null);
  run('save',{id:saved.id,rev:1,status:'won'});
  assert.equal(run('hunt').rows[0].count,1);
  run('save',{id:x.customers[1].id,rev:0,status:'lost'});
  assert.equal(run('hunt').total,0);
});

test('Chặn Dealer, danh sách đen, người tự mua bán, bài trùng. Dấu đã xem bền qua lần mở lại',t=>{
  const {x,post,run,create}=fixture(t);
  post('buyer','Tìm Peri PS05 7tr',{intent:'MUA'});
  post('seller','Bán Peri PS05 6tr');
  post('duplicate','Bán Peri PS05 6tr',{seller:'seller'});
  post('share','Bán Peri PS05 6tr',{dup:'seller'});
  post('share-url','Bán Peri PS05 6tr',{link:'https://www.facebook.com/groups/test/posts/seller?ref=1',age:1});
  post('self','Bán Peri PS05 4tr',{seller:'buyer'});
  post('wrong','Bán Peri PS04 5tr');
  post('dealer','Bán Peri PS05 5tr');
  post('black','Bán Peri PS05 5tr');
  x.exec("INSERT INTO authors(akey,list) VALUES('black','black'),('dealer','dealer')");
  assert.equal(run('hunt').total,1);
  const {token}=run('hunt').rows[0];
  run('huntSeen',{token});
  run('huntSeen',{token});
  assert.equal(run('hunt').total,0);
  assert.throws(()=>run('huntSeen',{token:'bad'}),{http:409});
  const next=create();
  next.sync([],now);
  assert.equal(next.run('hunt',{},now).total,0);
  assert.equal(next.run('hunt',{seen:true},now).total,1);
  assert.equal(next.run('hunt',{seen:true},now+8*DAY).total,0);
});

test('Mẫu nhập tay giữ đúng phiên bản, loại, thiếu ngân sách và ngày hết hạn',t=>{
  const {post,run}=fixture(t);
  post('v2','Bán ngọn Mezz EC9 Gen 2 6tr');
  post('v1','Bán ngọn Mezz EC9 Gen 1 5tr');
  post('other','Bán chuôi Mezz EC9 Gen 2 6tr');
  run('save',{name:'Khách mẫu',brand:'Mezz',model:'EC9 Gen 2',type:'Ngọn'});
  const result=run('hunt');
  assert.equal(result.total,1);
  assert.match(result.rows[0].url,/v2$/);
  assert.equal(result.rows[0].customers[0].gap,null);
  assert.equal(run('hunt',{},now+90*DAY).total,0);
});

test('Giá rõ có đơn vị. Loại giá khoảng, giá cọc, bộ, nhiều mức, số hiệu và giá ẩn',()=>{
  for(const [text,expected] of [['8tr',8e6],['8m5',8.5e6],['8,5 triệu',8.5e6],['8.400.000đ',8.4e6],['850k',850000],['8 triệu rưỡi',8.5e6],['giá gốc 12tr, pass 8tr',8e6],['8tr, cọc 1tr, ship 50k',8e6]]) {
    assert.equal(asking({text:'Bán Mezz EC9 98% '+text}).price,expected,text);
  }
  for(const text of ['8mx','8x triệu','8trxx','7–8 triệu','giá 8tr còn 6tr','cọc 1tr','combo 4tr','liên hệ','Peri PS05 cũ','giá inbox','giá gốc 8tr, bán giá ib']) {
    const p=C.extractPrice(text);
    assert.equal(asking({text,price:p.value,priceRaw:p.raw}).price,null,text);
  }
});

test('Đối chiếu bỏ bài đang xét, cùng người, khác phiên bản, tình trạng, loại và giá mơ hồ',t=>{
  const {post,run}=fixture(t);
  const text='Bán Mezz EC9 Gen 2 98% ';
  post('low',text+'6tr');
  post('a',text+'8tr');
  post('b',text+'9tr');
  post('c',text+'11tr');
  post('again',text+'2tr',{seller:'a',age:1});
  post('unknown',text+'8mx');
  post('old','Bán Mezz EC9 Gen 1 98% 4tr');
  post('worn','Bán Mezz EC9 Gen 2 85% 5tr');
  post('shaft','Bán ngọn Mezz EC9 Gen 2 98% 4tr');
  post('broken','Bán Mezz EC9 Gen 2 98% nứt 1tr');
  post('unpriced','Bán Mezz EC9 Gen 2 98% giá inbox');
  const all=run('offers').rows;
  const low=all.find(r=>r.author==='Mẫu low');
  assert.equal(low.low,true);
  assert.equal(low.count,3);
  assert.equal(low.median,9000000);
  assert.equal(low.discount,33);
  assert.deepEqual(low.sources.map(p=>p.price),[8e6,9e6,11e6]);
  assert.ok(all.find(r=>r.author==='Mẫu old').warning);
  assert.ok(all.find(r=>r.author==='Mẫu unknown').warning);
  assert.ok(run('offers',{filter:'uncertain'}).rows.every(r=>r.warning));
  assert.equal(run('offers',{filter:'low',q:'PS05'}).total,0);
});

test('Thiếu mẫu không báo rẻ. Phân trang, lọc HCM và theo ngày',t=>{
  const {post,run}=fixture(t);
  post('cheap','Bán Mezz EC9 95% 5tr');
  post('other','Bán Mezz EC9 95% 9tr',{region:'KHAC'});
  post('old','Bán Mezz EC9 95% 10tr',{age:15});
  for(let i=0;i<16;i++)post('p'+i,'Bán Peri PS05 8tr');
  assert.equal(run('offers',{region:'HCM',q:'Mezz'}).total,1);
  assert.equal(run('offers',{days:30,q:'EC9'}).total,3);
  assert.equal(run('offers',{filter:'low'}).total,0);
  assert.equal(run('offers',{offset:15}).rows.length,3);
  assert.equal(run('offers',{q:'Peri'}).total,16);
});

test('Định giá giữ riêng giá rao, đơn đã chốt và số người còn tìm. Không cộng dấu bán lặp hay đơn hủy',t=>{
  const {x,sale,post,run}=fixture(t);
  sale(1);sale(2,'Mezz EC9',8000000,0,'2025-10-20');
  sale(3,'Mezz EC9',15000000);
  x.exec('UPDATE sales_order SET cancelledAt=1 WHERE id=3');
  post('a','Bán Mezz EC9 12tr');
  post('b','Bán Mezz EC9 8mx');
  post('c','Tìm Mezz EC9 10tr',{intent:'MUA'});
  run('save',{name:'Khách mẫu',brand:'Mezz',model:'EC9',max:'9tr'});
  const result=run('valuation');
  assert.equal(result.total,1);
  const [r]=result.rows;
  assert.deepEqual([r.asking,r.closed,r.customers,r.days,r.transactions,r.priced,r.listings],[12e6,9e6,2,5,2,1,2]);
  assert.deepEqual(r.sales.map(s=>s.orderId),[2,1]);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_|Khách mẫu|cost|deposit/);
  x.exec("UPDATE sales_order SET notionState='undo_queued' WHERE id=1");
  assert.equal(run('valuation').rows[0].closed,8e6);
});

test('Đơn cũ, giá chốt từ kho và ngày thiếu. Không lấy giá đề xuất thay giá thực',t=>{
  const {x,run}=fixture(t);
  x.exec("INSERT INTO items(id,name,cost,status,price,soldPrice) VALUES ('legacy','Mezz EC9',0,'Đã bán',16000000,10000000),('sold','Mezz EC9',5000000,'Đã bán',13000000,9000000),('none','Mezz EC9',4000000,'Đã bán',9000000,NULL)");
  x.exec("INSERT INTO item_sold_local(itemId,soldAt,saleDate,price) VALUES ('legacy',1,'2025-03-02',7000000)");
  const [result]=run('valuation').rows;
  assert.equal(result.transactions,2);
  assert.equal(result.closed,8e6);
  assert.equal(result.days,null);
  const [cap]=run('capital').rows;
  assert.equal(cap.costed,1);
  assert.equal(cap.gross,4e6);
  assert.equal(cap.roi,80);
  assert.match(cap.advice,/Chưa đủ/);
});

test('Vốn theo hãng, mẫu và tầm giá. Bán trong ngày là 0 ngày, thiếu giá vốn được tách',t=>{
  const {sale,post,run}=fixture(t);
  for(let i=1;i<=3;i++)sale(i);
  sale(4,'Mezz EC7',4e6,null,null);
  for(let i=5;i<=7;i++)sale(i,'Peri PS05',7e6,8e6,'2025-10-20');
  post('buyer1','Tìm Mezz EC9 11tr',{intent:'MUA'});
  post('buyer2','Tìm Mezz EC9 10tr',{intent:'MUA'});
  const brand=run('capital',{dimension:'brand'}).rows.find(r=>r.label==='Mezz');
  assert.deepEqual([brand.gross,brand.roi,brand.transactions,brand.costed,brand.dated],[6e6,25,4,3,3]);
  const byModel=run('capital',{dimension:'model'}).rows;
  const fast=byModel.find(r=>r.label==='Mezz EC9');
  assert.equal(fast.customers,2);
  assert.match(fast.advice,/Xem xét nhập/);
  const slow=byModel.find(r=>r.label==='Peri PS05');
  assert.equal(slow.days,0);
  assert.match(slow.advice,/Hạn chế gom/);
  const prices=run('capital',{dimension:'band'}).rows;
  assert.equal(prices.length,3);
  assert.equal(prices.find(r=>r.label==='Từ 10 triệu').customers,2);
});

test('Luồng riêng cập nhật cả khi chỉ bài bán thay đổi, không ghi vào bảng nguồn',async t=>{
  const {db,x,post,sale}=fixture(t,path.join(dir,'worker.db'));
  post('buy','Tìm Mezz EC9 10tr',{intent:'MUA'});
  const service=customerNeeds(db,dir);
  try {
    assert.equal((await service.run('hunt')).total,0);
    post('a','Bán Mezz EC9 8tr');
    assert.equal((await service.run('hunt')).total,1);
    assert.equal((await service.run('valuation')).rows[0].asking,8e6);
    x.exec("UPDATE posts SET sold=1 WHERE id='a'");
    assert.equal((await service.run('offers')).total,0);
    assert.equal(x.prepare('SELECT COUNT(*) n FROM sales_order').get().n,0);
    sale(1);
    assert.equal((await service.run('capital')).rows[0].days,10);
    x.exec("UPDATE item_entry SET entered='2025-10-19'");
    assert.equal((await service.run('capital')).rows[0].days,1);
    x.exec('BEGIN');
    x.exec('UPDATE sales_order SET cancelledAt=1');
    x.exec('ROLLBACK');
    assert.equal((await service.run('valuation')).rows[0].transactions,1);
    x.exec('UPDATE sales_order SET cancelledAt=1');
    assert.equal((await service.run('valuation')).rows[0].transactions,0);
    x.prepare('UPDATE sales_order SET cancelledAt=?').run(now);
    x.prepare('UPDATE item_sold_local SET orderId=0, soldAt=?, price=9000000').run(now-1000);
    assert.equal((await service.run('valuation')).rows[0].transactions,0);
    x.prepare('UPDATE item_sold_local SET soldAt=?').run(now+500);
    assert.equal((await service.run('valuation')).rows[0].closed,9000000);
    assert.equal((await service.run('capital')).rows[0].gross,1000000);
    x.exec("UPDATE sales_order SET cancelledAt=0, notionState='undo_queued'");
    assert.equal((await service.run('valuation')).rows[0].transactions,0);
    assert.equal(x.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='hunt_seen'").get().n,0);
  } finally {await service.close();}
});
