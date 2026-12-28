'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'insights-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');
const {report,saveDate}=require('../src/item-insights');
const now=new Date(2026,11,19,12).getTime(),day=86400000;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
function fixture(t,file=':memory:'){
  const db=new DB(file),x=db.db,store=new PostStore(db);
  t.after(()=>x.close());
  new (require('../src/drive').DriveLink)(db);
  new (require('../src/sales').SalesStore)(db,{});
  new (require('../src/consign').Consign)({poster:{store}});
  x.exec(`INSERT INTO items(id,name,status,cost,price) VALUES('a','Test A','Còn hàng',1234,3200000),('b','Test B','Còn hàng',2000,0);
    INSERT INTO pjob(id,title,kind) VALUES(1,'A',''),(2,'Copy',''),(3,'Bài tổng','tong'),(4,'Ký gửi','kygui');
    INSERT INTO kg_item(owner,dir,name,job) VALUES('PRIVATE_OWNER','PRIVATE_DIR','KG',4)`);
  const post=(job=1,status='ok',age=1,item=job<3?'a':'',acc='A')=>Number(x.prepare(`INSERT INTO ppost(jobId,itemId,acc,gid,groupName,status,link,postedAt,text)
    VALUES(?,?,?,?,?,?,'test',?,?)`).run(job,item,acc,'g'+job,'Group '+job,status,now-age*day,'Caption '+job).lastInsertRowid);
  let i=0;
  const ask=(id,person='PRIVATE_ID',verified=1,dismissed=0)=>x.prepare(`INSERT INTO pcmt(postId,authorId,author,text,buyer,verified,dismissedAt,seenAt)
    VALUES(?,?,'PRIVATE_NAME',?,1,?,?,?)`).run(id,person,'PRIVATE_TEXT'+i++,verified,dismissed,now);
  const read=(key='i:a',days=30)=>report(x,{key,days},now);
  return {x,db,store,post,ask,read};
}
test('gộp bài sao chép và tài khoản, loại hỏi chưa xác minh, tách tổng và ký gửi',t=>{
  const {post,ask,read}=fixture(t);
  const a=post();ask(a);ask(a);ask(a,'');ask(a,'ignored',0);ask(a,'hidden',1,1);
  ask(post(2,'ok',3,'a','B'));ask(post(1,'cho_duyet'));ask(post(3));ask(post(4));
  post(1,'ok',65);
  const result=read(''), r=result.rows.find(i=>i.key==='i:a');
  assert.deepEqual([r.live,r.sends,r.asks,r.buyers,r.unknown,r.pending,r.age],[2,3,4,1,1,1,null]);
  assert.equal(r.first,now-65*day);
  assert.equal(read('i:a',0).row.sends,4);
  assert.equal(read('b:3').row.live,1);
  assert.equal(read('k:1').row.live,1);
  assert.equal(read('i:b').row.sends,0);
  assert.doesNotMatch(JSON.stringify([result,read()]),/PRIVATE|1234|cost/);
});
test('ngày nhập lưu riêng, tính đến ngày bán thực, có thể sửa và xoá',t=>{
  const {x,read}=fixture(t);
  const save=date=>saveDate(x,{key:'i:a',date},now);
  for(const bad of ['2026-02-29','2026-12-20','abc']) assert.throws(()=>save(bad),{http:400});
  save('2026-11-01');
  assert.equal(read().row.age,48);
  x.exec("INSERT INTO item_sold_local(itemId,soldAt,saleDate,price) VALUES('a',1,'2026-12-01',2500000)");
  assert.equal(read().row.age,30);
  assert.equal(read().row.price,2500000);
  assert.throws(()=>save('2026-12-02'),{http:400});
  save('');assert.equal(read().row.age,null);
});
test('Ký gửi dùng mã món xuyên suốt Kho, Giá và Hiệu quả, giữ lịch sử giá theo bài',async t=>{
  const {db,x,read,store}=fixture(t);
  const prices=require('../src/item-prices').createPrices({db});
  x.exec("INSERT INTO kg_item(owner,dir,name) VALUES('A','Khác','Chưa tạo bài')");
  assert.equal(read('k:2').row.code,'KG002');
  assert.equal(read('k:1').row.code,'KG001');
  assert.equal(prices.list().find(r=>r.id==='kg:4').code,'KG001');
  await prices.setItemPrices('kg:4',{dang:'2tr3',up:'2tr1'});
  assert.equal(read('k:1').prices.length,2);

  const job=store.job(4);
  for (const state of ['sold','returned']) {
    x.prepare('UPDATE kg_item SET state=? WHERE id=1').run(state);
    assert.equal(prices.list().some(r=>r.id==='kg:4'),false);
    await assert.rejects(prices.setItemPrices('kg:4',{dang:'4tr',up:''}),{http:409});
    assert.ok(store.withPlanContext(()=>store.stockIssue(job)));
    assert.equal(read('k:1').prices.length,2);
  }
  x.exec("UPDATE kg_item SET state='open' WHERE id=1");
  assert.equal(store.stockIssue(job),'');
  assert.equal(prices.detail('kg:4').dang,2300000);
});

test('lịch sử giá theo mã, loại ghi chú và dữ liệu riêng',t=>{
  const {x,read}=fixture(t);
  x.exec("INSERT INTO item_price_log(itemId,at,kind) VALUES('a',5,'dang'),('a',6,'up'),('a',7,'web'),('b',8,'dang'),('kg:4',9,'dang')");
  assert.deepEqual(read().prices.map(p=>p.at),[7,6,5]);
  assert.deepEqual(read('k:1').prices.map(p=>p.at),[9]);
});

test('ngưỡng đánh giá, dữ liệu ít, giữ cọc và bài tổng không gợi ý giảm giá',()=>{
  const {assess}=require('../src/item-insights');
  const rate=extra=>assess({state:'available',sends:20,live:20,buyers:0,age:31,...extra});
  assert.equal(rate({live:2,sends:2}).type,'wait');
  assert.equal(rate({unknown:2}).type,'wait');
  assert.equal(rate({state:'held'}).type,'closed');
  assert.equal(rate({kind:'bundle'}).type,'bundle');
  assert.equal(rate({live:4}).label,'Kiểm tra duyệt');
  assert.equal(rate({}).label,'Tồn lâu, ít hỏi');
  assert.equal(rate({live:4,sends:5,buyers:3}).type,'promote');
  assert.equal(rate({live:1,sends:1,demand:4}).label,'Đang được tìm');
  assert.equal(rate({buyers:6}).type,'follow');
});
test('nhu cầu khớp mức A, bỏ bài trùng, tự đăng và ngoài kỳ',t=>{
  const {x,db}=fixture(t);
  x.exec("UPDATE items SET name='Ngọn Mezz WX700',keysMine=1,keys='[\"wx700\"]' WHERE id='a'");
  const brand=require('../src/core').extractProduct('Ngọn Mezz WX700',db.cdict()).brand;
  const put=x.prepare("INSERT INTO posts(id,text,intent,own,brand,dupOf,capturedAt) VALUES(?,'tìm mua ngọn Mezz WX700','MUA',?,?,?,?)");
  for(let i=0;i<6;i++)put.run(String(i),i===4?1:0,brand,i===5?'x':null,i===3?now-20*day:now);
  const r=report(x,{key:'i:a'},now,db.cdict()).row;
  assert.equal(r.demand,3);
  assert.equal(r.advice.type,'promote');
});

test('so sánh theo nhóm, tài khoản, caption, ảnh và giá tại lúc đăng',t=>{
  const {x,post,ask,read}=fixture(t);
  const a=post(),b=post(2,'ok',2,'a','B');
  ask(a);ask(a,'two');ask(b);
  x.prepare("UPDATE ppost SET priceAt=?,coverInfo=? WHERE id=?").run(3000000,JSON.stringify({id:'abc123',n:2,file:'PRIVATE.jpg'}),a);
  const d=read();
  for(const key of ['groups','accounts','captions','covers','prices'])assert.equal(d.details[key].total,2);
  assert.equal(d.details.groups.rows[0].engaged,1);
  assert.equal(d.details.groups.rows[0].buyers,2);
  assert.equal(d.details.covers.rows[0].photo,a);
  assert.equal(d.details.covers.rows[1].label,'Chưa ghi nhận ảnh');
  assert.doesNotMatch(JSON.stringify(d),/PRIVATE/);
  assert.ok(!read('').details);
});
test('ảnh gốc cùng tên bị thay không được gắn vào bài trước',async t=>{
  const {x,post}=fixture(t),{describe,preview}=require('../src/insight-cover');
  const root=path.join(dir,'photo'),file=path.join(root,'1','cover.jpg');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  await require('sharp')({create:{width:20,height:20,channels:3,background:'red'}}).jpeg().toFile(file);
  const id=post(),info=await describe([file]);
  x.prepare('UPDATE ppost SET coverInfo=? WHERE id=?').run(info,id);
  assert.ok((await preview(x,root,id)).length>0);
  fs.writeFileSync(file,'other');
  assert.equal(await preview(x,root,id),undefined);
  assert.equal(await describe([path.join(root,'missing.jpg')]),'');
});
test('worker cho kết quả như đường đọc trực tiếp, gộp yêu cầu và làm mới sau thay đổi',async t=>{
  const {db,post,x}=fixture(t,path.join(dir,'reader.db'));
  const r=new (require('../src/perf').ViewRevisions)(x);
  const reader=require('../src/market-reader').marketReader(db,r);
  try{
    post();
    const read=()=>reader.read('insights',[{days:0,key:'i:a'}]);
    const p=read();
    assert.equal(read(),p);
    assert.equal((await p).row.sends,1);
    assert.ok(reader.running);
    post();
    assert.equal((await read()).row.sends,2);
  }finally{await reader.close();}
});

function outcomesFixture(t) {
  const f=fixture(t);
  const {x}=f;
  const routes=require('../src/post-outcomes').routes(x);
  function order(id,item,at=now) {
    x.prepare("INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(?,'PRIVATE_NAME','won',?,?)").run(id,at,at);
    x.prepare('INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(?,?,?,?,?,0,?)').run(id,id,item,'Mẫu '+id,2500000,at);
  }
  function source(lead,post,person) {
    const comment=f.ask(post,person).lastInsertRowid;
    x.prepare(`INSERT INTO sales_source(source,sourceId,leadId,name,text,context,link,groupName,seenAt)
      VALUES('publication',?,?,'PRIVATE_NAME','PRIVATE_TEXT','','','',?)`).run(String(comment),lead,now);
    return comment;
  }
  const results=()=>f.read('outcomes');
  return {...f,routes,order,source,results};
}

test('Một đơn thật chỉ tính một lần theo hồ sơ, tách nhóm có khách với nhóm có đơn',t=>{
  const {post,order,source,results,x}=outcomesFixture(t);
  const inquiry=post(1),sale=post(2,'ok',1,'b','B');
  order(1,'a'); order(2,'b');
  source(2,sale,'buyer'); source(2,sale,'buyer');
  source(1,inquiry,'first'); source(1,post(2),'first');
  const d=results();
  assert.equal(d.orders.length,2);
  assert.equal(d.orders.find(o=>o.id===1).source,'unknown');
  assert.equal(d.orders.find(o=>o.id===2).postId,sale);
  assert.equal(d.details.groups.rows.find(g=>g.label==='Group 1').orders,0);
  for(const section of Object.values(d.details))assert.equal(section.rows.reduce((n,r)=>n+r.orders,0),1);
  assert.doesNotMatch(JSON.stringify(d),/PRIVATE|2500000|cost/);
  x.exec('UPDATE sales_order SET cancelledAt=1 WHERE id=2');
  assert.equal(results().orders.length,1);
  assert.ok(results().details.groups.rows.every(r=>!r.orders));
});

test('Đối chiếu nguồn từ bài cũ hợp lệ, sửa tay, từ chối ghi đè hoặc gắn nhầm đơn',t=>{
  const {post,order,results,x,routes}=outcomesFixture(t);
  const before=post(1,'ok',50),pending=post(1,'cho_duyet'),after=post(1,'ok',1),other=post(2,'ok',6,'b');
  order(1,'a',now-2*day);
  const save=routes['POST /api/post/order-source'];
  const options=routes['GET /api/post/order-options'](null,new URL('http://localhost/?id=1'));
  assert.deepEqual(options.map(o=>o.id),[before]);
  for(const postId of [pending,after,other,999])assert.throws(()=>save({id:1,source:'post',postId,revision:0}),{http:400});
  save({id:1,source:'post',postId:before,revision:0});
  const d=results();
  assert.equal(d.orders[0].source,'post');
  assert.equal(d.details.groups.rows.find(r=>r.label==='Group 1').live,1);
  assert.equal(d.details.groups.rows.find(r=>r.label==='Group 1').orders,1);
  assert.throws(()=>save({id:1,source:'web',revision:0}),{http:409});
  save({id:1,source:'web',revision:1});
  assert.equal(results().orders[0].source,'web');
  assert.deepEqual(results().web,[]);
  x.exec('UPDATE sales_order SET cancelledAt=1');
  assert.throws(()=>save({id:1,source:'other',revision:2}),{http:409});
});

test('Nguồn đơn tính theo ngày chốt, giữ bài đã gắn và tách đơn cũ, ký gửi',t=>{
  const {post,order,results,x,routes}=outcomesFixture(t);
  const id=post(1);
  order(1,'a');
  x.prepare("INSERT INTO item_sold_local(itemId,orderId,soldAt,saleDate) VALUES('a',1,?,'2020-01-01')").run(now);
  assert.equal(results().orders.length,0);
  const save=()=>routes['POST /api/post/order-source']({id:1,source:'post',postId:id,revision:0});
  assert.throws(save,{http:400});
  x.exec("UPDATE item_sold_local SET saleDate='2026-12-19'");
  save();
  x.exec("UPDATE ppost SET status='mat',link=''");
  x.prepare("UPDATE kg_item SET state='sold',closedAt=?").run(now);
  x.prepare("INSERT INTO item_sold_local(itemId,orderId,soldAt,saleDate) VALUES('b',0,?,'2026-12-18')").run(now);
  const d=results();
  assert.equal(d.orders.length,3);
  assert.equal(d.orders.find(o=>o.id===1).source,'post');
  assert.equal(d.orders.filter(o=>o.kind && o.source==='unknown').length,2);
  assert.equal(d.details.groups.rows[0].orders,1);
  assert.equal(d.details.groups.rows[0].live,0);
  x.exec("UPDATE sales_order SET notionState='undo_queued'");
  assert.equal(results().orders.length,2);
});

test('Web ghi lượt xem và bấm theo ngày, để trống khác 0, không tự sinh đơn',t=>{
  const {routes,read}=outcomesFixture(t);
  const results=()=>read('outcomes',0);
  const save=routes['POST /api/post/web-day'];
  const row={day:'2024-12-18',views:9,contacts:null,revision:0};
  for(const patch of [{day:'2026-02-29'},{views:-1},{contacts:1.5},{views:'5'}])assert.throws(()=>save({...row,...patch}),{http:400});
  save(row);
  assert.equal(results().web[0].contacts,null);
  assert.throws(()=>save(row),{http:409});
  save({...row,views:11,contacts:0,revision:1});
  const d=results();
  assert.deepEqual(d.web.map(r=>[r.views,r.contacts]),[[11,0]]);
  assert.equal(d.orders.length,0);
});

test('Gợi ý riêng cho bài lẻ và tổng khi đủ 5 bài, 2 bài được hỏi và 2 khách đã xác minh',t=>{
  const {post,ask,read,x}=fixture(t);
  const rc=require('../public/random-caption');
  for(const bundle of [false,true]) {
    const key=bundle?'caption:bundle':'caption:single', layout=bundle?3:2;
    const suggest=()=>read(key,90).suggestion;
    const put=(i,status,age)=>{
      const id=post(bundle?3:1,status,age);
      const text=rc.example(rc.build({name:'PRIVATE_'+i,price:'exact'},layout,bundle),'2m5');
      x.prepare('UPDATE ppost SET text=? WHERE id=?').run(text,id);
      return id;
    };
    for(let i=0;i<4;i++)ask(put(i),'one');
    ask(put(5,'cho_duyet'),'two'); ask(put(6,'ok',91),'two');
    assert.equal(suggest(),null);
    const fifth=put(7);
    ask(fifth,'two',0); ask(fifth,'three',1,1);
    assert.equal(suggest(),null);
    ask(fifth,'two');
    const sample=suggest();
    assert.deepEqual([sample.layout,sample.buyers,sample.live,sample.engaged],[layout,2,5,5]);
    assert.doesNotMatch(JSON.stringify(sample),/PRIVATE/);
  }
});

test('Bài tổng gom đúng hãng và biên tầm giá, loại cây cọc, đã chốt và đã bán',t=>{
  const {x,read,order}=outcomesFixture(t);
  x.exec(`INSERT INTO items(id,name,status,price) VALUES
    ('c','C','Còn hàng',2000000), ('d','D','Còn hàng',5000000),
    ('e','E','Đã bán',2500000), ('f','F','Còn hàng',2900000);
    INSERT INTO sales_lead(id,name,itemId,stage,createdAt,updatedAt) VALUES(8,'Người thử','f','deposit',1,1)`);
  x.prepare('UPDATE items SET webSpec=?').run(JSON.stringify({brand:'LC',note:'PRIVATE'}));
  order(1,'b');
  const {groups}=read('bundle-options',0);
  assert.deepEqual(groups,[{label:'LC',ids:['c','a','d']},{label:'2 đến dưới 5 triệu',ids:['c','a']}]);
});

test('Bài tổng đang tắt vẫn cảnh báo đủ các món đã bán, tách món giữ cọc',t=>{
  const {x,store}=fixture(t);
  x.exec("UPDATE items SET status='Đã bán' WHERE id='a'");
  store.salesStockIssue=id=>id==='b'?'Món đã chốt trên LC Radar':id==='c'?'Món đang được giữ cọc':'';
  x.prepare('UPDATE pjob SET active=0,members=? WHERE id=3')
    .run(JSON.stringify(['a','b','c'].map((itemId,i)=>({itemId,n:i+1,photos:[]}))));
  const state=require('../src/post-state').readPostState({store,status:()=>({})},()=>0);
  assert.deepEqual(state.jobs.find(j=>j.id===3).blockedMembers.map(m=>[m.n,m.sold]),[[1,true],[2,true],[3,false]]);
});

test('Báo cáo đơn lấy một ảnh chụp từ luồng đọc khi lượt đăng đang thay đổi',async t=>{
  const {db,x,post}=fixture(t,path.join(dir,'outcomes.db'));
  require('../src/post-outcomes').routes(x);
  const revisions=new (require('../src/perf').ViewRevisions)(x);
  let requests=0;
  const reader=require('../src/market-reader').marketReader(db,revisions,{spawn:file=>{
    const worker=new (require('node:worker_threads').Worker)(require.resolve('../src/market-reader'),{workerData:{marketFile:file}});
    const send=worker.postMessage.bind(worker);
    worker.postMessage=message=>{
      requests++;
      x.prepare('INSERT INTO pact(acc,kind,t) VALUES(?,?,?)').run('A','post',Date.now());
      send(message);
    };
    return worker;
  }});
  try {
    const id=post();
    x.prepare('UPDATE ppost SET postedAt=? WHERE id=?').run(Date.now()-1000,id);
    const d=await reader.read('insights',[{key:'outcomes',days:30,refresh:true}]);
    assert.equal(d.details.groups.rows[0].live,1);
    assert.equal(requests,1);
    assert.ok(reader.running);
  } finally {await reader.close();}
});

test('khách hỏi và đơn theo nhóm: đơn không rõ nguồn đếm riêng, không chia cho nhóm nào',t=>{
  const {x,db,store}=fixture(t), clock=Date.now();
  require('../src/post-outcomes').routes(x);
  const {addResults}=require('../src/group-results');
  const post=(gid,age,buyers)=>Number(x.prepare(`INSERT INTO ppost(jobId,itemId,acc,gid,groupName,status,link,postedAt,buyers)
    VALUES(1,'a','A',?,?,'ok','test',?,?)`).run(gid,'Nhóm '+gid,clock-age*day,buyers).lastInsertRowid);
  const near=post('g1',5,3); post('g1',6,2); const old=post('g2',45,9); post('g3',2,0);
  let id=0;
  const order=(age,source,postId=0)=>{
    const at=clock-age*day; id++;
    x.prepare("INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(?,'PRIVATE_NAME','won',?,?)").run(id,at,at);
    x.prepare('INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(?,?,?,?,1000,0,?)').run(id,id,'item'+id,'Mẫu '+id,at);
    if(source) x.prepare('INSERT INTO post_order_source(orderId,source,postId) VALUES(?,?,?)').run(id,source,postId);
  };
  order(1,'post',near);
  order(2,'post',old); order(3,'web'); order(4); order(5,'unknown'); order(40,'post',near);
  const groups=['g1','g2','g3'].map(gid=>({gid}));
  const r=addResults(store,{groups},clock);
  assert.deepEqual(r.groups.map(g=>[g.gid,g.asks,g.orders]),[['g1',5,1],['g2',0,1],['g3',0,0]]);
  assert.deepEqual(r.results,{days:30,matched:2,elsewhere:1,unknown:2});
  assert.deepEqual(addResults(store,{groups:[]},clock-60*day).results,{days:30,matched:0,elsewhere:0,unknown:0});
});
