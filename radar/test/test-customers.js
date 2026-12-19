'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-profiles-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
const {DB}=require('../src/db');
const {SalesStore}=require('../src/sales');
const {DriveLink}=require('../src/drive');
const {PostStore}=require('../src/poster');
const {Consign}=require('../src/consign');
const {Needs}=require('../src/needs');
const {customerNeeds}=require('../src/needs-worker');
const {DAY}=require('../src/needs-match');
const now=Date.now();
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));

function fixture(t,file=':memory:') {
  const db=new DB(file), x=db.db, local=new DatabaseSync(':memory:');
  const sales=new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const open=()=>{
    const needs=new Needs(x,local,db.cdict());
    needs.sync([],now);
    return (action,b={},at=now)=>needs.run(action,b,at);
  };
  const post=(id,account='sample.id',opts={})=>x.prepare(`INSERT INTO posts
    (id,author,authorId,akey,anon,link,text,intent,own,status,statusAt,capturedAt,groupName,product)
    VALUES(?,'Khách thử',?,?,?,?,?,'MUA',0,?,?,?,'Nhóm thử','Mezz EC9')`).run(id,account,opts.akey??account,
      opts.anon||0,opts.link||'https://www.facebook.com/groups/mock/posts/'+id,'Tìm Mezz EC9 8tr',opts.status||'',now,now-DAY);
  const buy=(id,account='sample.id',item='item'+id,lead=id)=>{
    x.prepare(`INSERT OR IGNORE INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(?,'','won',?,?)`).run(lead,now,now);
    x.prepare(`INSERT OR IGNORE INTO items(id,name,status,price,cost,webSpec)
      VALUES(?,'Ngọn Mezz EC9','Đã bán',8000000,123456789,'{"type":"Ngọn","joint":"Uni-loc","conditionNote":"PRIVATE"}')`).run(item);
    x.prepare(`INSERT INTO sales_order(id,leadId,itemId,itemName,at,amount,deposit)
      VALUES(?,?,?,'Ngọn Mezz EC9',?,8000000,0)`).run(id,lead,item,now);
    x.prepare(`INSERT INTO item_sold_local(itemId,orderId,saleDate,soldAt,price,customerName,facebookLink,saleNote)
      VALUES(?,?,'2026-01-01',?,8000000,'Khách thử',?,'PRIVATE')`).run(item,id,now,account?'https://www.facebook.com/'+account:'');
  };
  t.after(()=>{local.close();x.close();});
  return {db,x,sales,open,post,buy};
}

test('Một tài khoản nối đúng bài, bình luận, khách hỏi đã xác minh và hai đơn độc lập',t=>{
  const {x,open,post,buy}=fixture(t);
  post('p1','Sample.Id',{status:'xong'});
  post('p2');
  x.exec(`INSERT INTO comments(id,postId,cAuthor,cAuthorId,akey,text,kind,status,capturedAt)
      VALUES('c1','p1','Biệt danh','sample.id','sample.id','xin giá','MUA','',1);
    INSERT INTO ppost(id,title,groupName,link) VALUES(1,'Mezz EC9','Nhóm bán','https://facebook.com/groups/mock/posts/sale');
    INSERT INTO pcmt(id,postId,author,authorId,text,buyer,replied,verified,dismissedAt,seenAt) VALUES
      (1,1,'Mẫu','sample.id','còn hàng?',1,1,1,0,2),
      (2,1,'Mẫu','sample.id','PRIVATE_OLD',1,0,0,0,3),
      (3,1,'Mẫu','sample.id','PRIVATE_GONE',1,0,1,4,3),
      (4,1,'Mẫu','sample.id','PRIVATE_OTHER',0,0,1,0,3)`);
  buy(1);buy(2);
  const run=open();
  const list=run('customers');
  assert.equal(list.total,1);
  const [customer]=list.rows;
  assert.equal(customer.purchases,2);
  assert.equal(customer.marked,true);
  assert.equal(customer.replied,true);
  assert.doesNotMatch(JSON.stringify(list),/xin giá|còn hàng|facebook\.com|draft/);
  for(const filter of ['radar','comment','publication','purchased','marked','replied'])
    assert.equal(run('customers',{filter,q:'biet danh'}).total,1);
  const detail=run('profile',{id:customer.id});
  for(const [source,sourceId] of [['radar','p1'],['comment','c1'],['publication','1'],['order',2]]) {
    assert.equal(run('profile',{source,sourceId}).id,detail.id);
  }
  assert.equal(detail.events.length,4);
  assert.equal(detail.events[0].markedAt,now);
  assert.equal(detail.events.find(r=>r.source==='comment').text,'xin giá');
  assert.equal(detail.events.find(r=>r.source==='publication').groupName,'Nhóm bán');
  assert.equal(detail.orders[0].accessory,'nắp bảo vệ ren Uni-loc cho ngọn');
  assert.deepEqual(detail.orders.map(r=>r.id),[2,1]);
  assert.doesNotMatch(JSON.stringify(detail),/PRIVATE|123456789|saleNote|cost/);
});

test('Không gộp theo tên, biệt danh ẩn danh, ID rỗng, tài khoản khác hoặc link bẩn',t=>{
  const {x,open,post,buy}=fixture(t);
  post('real','12345');post('other','54321');
  post('no1','');post('no2','');
  post('anon1','12345',{anon:1});post('anon2','12345',{akey:'alias:demo'});
  post('bad','',{link:'javascript:alert(1)'});
  post('gone','user',{status:'xoa'});
  post('black','spam');
  x.exec("INSERT INTO authors(akey,list) VALUES('spam','black')");
  buy(1,'profile.php?id=12345');
  buy(2,'');
  const run=open();
  assert.equal(run('customers').total,8);
  assert.equal(run('profile',{source:'radar',sourceId:'real'}).orders.length,1);
  assert.equal(run('profile',{source:'radar',sourceId:'bad'}).events[0].link,'');
  for(const sourceId of ['no1','no2','anon1','anon2','bad']) {
    const profile=run('profile',{source:'radar',sourceId});
    assert.equal(profile.events.length,1);
    assert.equal(profile.url,'');
    assert.equal(profile.purchases,0);
  }
  assert.throws(()=>run('profile',{source:'radar',sourceId:'gone'}),{http:404});
});

test('Hồ sơ cũ có nguồn lưu, đọc cả sau khi dọn bài nhưng không hiện lại bài ẩn',t=>{
  const {x,sales,open,post,buy}=fixture(t);
  post('saved');
  const lead=sales.capture('radar','saved').id;
  sales.event(lead,'update',{from:'new',stage:'contacted',note:'PRIVATE_EVENT'});
  buy(9,'sample.id','item9',lead);
  const run=open();
  const detail=()=>run('profile',{source:'order',sourceId:9});
  const events=()=>detail().events.filter(r=>r.source==='radar');
  assert.ok(detail().events.some(e=>e.stage==='contacted'));
  assert.doesNotMatch(JSON.stringify(detail()),/PRIVATE_EVENT/);
  assert.equal(events().length,1);
  assert.equal(events()[0].archived,false);
  x.exec("UPDATE posts SET status='xoa'");
  assert.equal(events().length,0);
  x.exec('DELETE FROM posts');
  assert.equal(events().length,1);
  assert.equal(events()[0].archived,true);
  assert.equal(events()[0].text,'Tìm Mezz EC9 8tr');
});

test('Ghi nhớ và lịch sử thủ công gắn đúng nguồn, không suy ra đơn từ nút Đã mua',t=>{
  const {post,open}=fixture(t);
  post('p');
  const run=open();
  const r=run('get',{postId:'p'});
  run('save',{id:r.id,rev:r.rev,contacted:true},now);
  run('save',{name:'Bí danh',brand:'Mezz',source:'Messenger',contact:'https://facebook.com/sample.id',status:'won'});
  const detail=run('profile',{source:'need',sourceId:r.id});
  assert.equal(run('customers').total,1);
  assert.equal(detail.marked,true);
  assert.equal(detail.purchases,0);
  assert.equal(detail.events.filter(e=>e.source==='need' && e.marked).length,1);
  assert.equal(detail.events.find(e=>e.channel==='Messenger').status,'won');
  run('save',{id:r.id,rev:1,source:'Cửa hàng'},now+1);
  assert.equal(run('profile',{id:detail.id}).events.find(e=>e.marked).channel,'Facebook');
  run('save',{id:r.id,rev:2,remove:true});
  assert.equal(run('customers',{filter:'marked'}).total,0);
});

test('Có sales_payment, nối số Zalo cùng kênh, tách khách tại quầy và chuỗi tự do',t=>{
  const {x,open,buy}=fixture(t);
  const phone='09'+'2'.repeat(8);
  x.exec(`CREATE TABLE IF NOT EXISTS sales_payment(ref TEXT PRIMARY KEY,channel TEXT,contact TEXT,
    delivery TEXT,method TEXT NOT NULL,ship INTEGER NOT NULL)`);
  const add=x.prepare(`INSERT INTO sales_payment(ref,channel,contact,delivery,method,ship) VALUES(?,?,?,'delivered','tm',0)`);
  for(let i=1;i<=5;i++) {
    buy(i,'');
    add.run('o:'+i,i===3?'store':'zalo',i<=3?phone:'Tên thử');
  }
  const run=open();
  run('save',{name:'Khách thử',source:'Zalo',contact:'+84 '+phone.slice(1),type:'Ngọn'});
  assert.equal(run('customers').total,4);
  const detail=run('profile',{source:'order',sourceId:1});
  assert.equal(detail.orders.length,2);
  assert.equal(detail.orders[0].channel,'zalo');
  assert.equal(detail.events.length,1);
  assert.equal(detail.url,'https://zalo.me/'+phone);
  assert.equal(run('profile',{source:'order',sourceId:3}).orders[0].channel,'store');
  const order=detail.orders.find(o=>o.id===1);
  run('care',{orderId:1,ref:order.ref,kind:'delivery',operation:'schedule',revision:0,dueAt:now+DAY,draft:'Hỏi giao hàng'});
  x.exec("UPDATE sales_payment SET delivery='returned' WHERE ref='o:1'");
  assert.equal(run('careDue',{},now+DAY).count,0);
  assert.equal(run('profile',{id:detail.id}).purchases,1);
});

test('Phân trang và mở theo mã kể cả khi trùng tên, giữ từng lần liên hệ',t=>{
  const {post,open}=fixture(t);
  for(let i=0;i<30;i++) {
    post('r'+i,'user'+i);post('s'+i,'same');
  }
  const run=open();
  const first=run('customers'),next=run('customers',{offset:20});
  assert.equal(first.total,31);
  assert.equal(new Set([...first.rows,...next.rows].map(p=>p.id)).size,31);
  const a=run('profile',{source:'radar',sourceId:'s0'}),b=run('profile',{id:a.id,offset:25});
  assert.equal(a.total,30);
  assert.equal(new Set([...a.events,...b.events].map(r=>r.id)).size,30);
});

test('Chủ shop tự đặt, sửa, bỏ và hoàn thành lịch. Chặn ghi đè từ cửa sổ cũ, lưu qua khởi động lại',t=>{
  const {x,buy,open}=fixture(t);
  buy(1);
  const run=open();
  const order=run('profile',{source:'order',sourceId:1}).orders[0];
  const data={orderId:1,ref:order.ref,kind:'delivery',revision:0,operation:'schedule',dueAt:now+DAY,draft:'PRIVATE_DRAFT'};
  assert.equal(run('customers',{filter:'planned'}).total,0);
  run('care',data);
  assert.throws(()=>run('care',data),{http:409});
  run('care',{...data,kind:'experience',dueAt:now+7*DAY});
  run('care',{...data,kind:'accessory',dueAt:now+30*DAY});
  const again=open();
  assert.deepEqual(again('careDue',{},now+DAY),{count:1});
  assert.equal(again('summary',{},now+DAY).care,1);
  assert.equal(again('customers',{filter:'planned'}).total,1);
  assert.equal(again('customers',{filter:'due'}).total,0);
  assert.equal(again('profile',{source:'order',sourceId:1}).orders[0].tasks[0].draft,'PRIVATE_DRAFT');
  again('care',{...data,revision:1,dueAt:now+3*DAY,draft:'Dời hẹn'});
  assert.equal(again('careDue',{},now+DAY).count,0);
  assert.throws(()=>run('care',{...data,revision:1,operation:'done'}),{http:409});
  again('care',{...data,revision:2,operation:'done'},now+3*DAY);
  again('care',{...data,revision:1,kind:'accessory',operation:'cancel'});
  assert.equal(again('careDue',{},now+31*DAY).count,1);
  const tasks=again('profile',{source:'order',sourceId:1}).orders[0].tasks;
  assert.equal(tasks[0].doneAt,now+3*DAY);
  assert.equal(tasks[2].draft,'');
  assert.equal(tasks[2].dueAt,0);
  assert.equal(x.prepare('SELECT count(*) n FROM sales_event').get().n,0);
  assert.equal(x.prepare('SELECT count(*) n FROM pact').get().n,0);
  assert.doesNotMatch(JSON.stringify(again('customers')),/PRIVATE_DRAFT|Dời hẹn/);
});

test('Không nhắc khi hoàn, hủy, bán lại hoặc chưa xác thực được đơn, kiểm tra dữ liệu nhập',t=>{
  const {x,buy,open}=fixture(t);
  buy(1);
  const run=open();
  const order=run('profile',{source:'order',sourceId:1}).orders[0];
  const data={orderId:1,ref:order.ref,kind:'experience',revision:0,operation:'schedule',dueAt:now+DAY,draft:'Bản nháp'};
  for(const patch of [{kind:'x'},{operation:'send'},{dueAt:now-DAY},{dueAt:NaN},{draft:' '},{draft:'a'.repeat(1201)}])
    assert.throws(()=>run('care',{...data,...patch}),{http:400});
  assert.throws(()=>run('care',{...data,ref:'other'}),{http:409});
  run('care',data);
  x.exec("UPDATE sales_order SET notionState='undo_queued'");
  assert.equal(run('careDue',{},now+DAY).count,0);
  assert.throws(()=>run('care',{...data,operation:'done',revision:1}),{http:409});
  x.exec("UPDATE sales_order SET cancelledAt=1,notionState='cancelled'; DELETE FROM item_sold_local;");
  buy(2,'new.buyer','item1');
  assert.equal(run('customers',{filter:'purchased'}).total,1);
  assert.equal(run('careDue',{},now+DAY).count,0);
  const fresh=run('profile',{source:'order',sourceId:2});
  assert.equal(fresh.orders.length,1);
  assert.equal(fresh.orders[0].tasks[1].draft,'');
});

test('Worker ghi lịch riêng, cập nhật khi nguồn đổi, tổng hợp không chứa tên hay bản nháp',async t=>{
  const {db,buy,post,x}=fixture(t,path.join(dir,'worker.sqlite'));
  buy(1);
  const service=customerNeeds(db,dir);
  try {
    const [p]=(await service.run('customers')).rows;
    post('linked');
    const profile=await service.run('profile',{id:p.id});
    assert.equal(profile.events[0].source,'radar');
    await service.run('care',{orderId:1,ref:profile.orders[0].ref,kind:'delivery',revision:0,
      operation:'schedule',dueAt:Date.now()+DAY,draft:'PRIVATE_DRAFT'});
    for(const action of ['careDue','summary','counts','stats']) {
      assert.doesNotMatch(JSON.stringify(await service.run(action)),/PRIVATE_DRAFT|Khách thử|sample\.id/);
    }
    assert.equal(x.prepare("SELECT name FROM sqlite_schema WHERE name='customer_care'").get(),undefined);
  } finally {await service.close();}
});
