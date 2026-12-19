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

test('Kho liên kết hàng nhà, ký gửi, bài và ảnh. Xác nhận chỉ dùng đúng nhóm mã',t=>{
  const {x}=fixture(t);
  const stock=require('../src/stock');
  x.exec(`INSERT INTO drivedirs(dir,place,photos) VALUES('ảnh mẫu','kho','["mẫu.png"]');
    INSERT INTO itemdir(itemId,dir,manual) VALUES('a','ảnh mẫu',1),('b','ảnh mẫu',1);
    UPDATE pjob SET itemId='a' WHERE id=1;`);
  const kg=new Map([['PRIVATE_DIR',{photos:['sample.jpg']}]]);
  const list=()=>stock.overview(x,kg);
  const a=list().find(r=>r.key==='i:a');
  assert.equal(a.jobs[0].id,1);
  assert.ok(a.cover.startsWith('/drive-photo?'));
  assert.ok(a.alerts.includes('Trùng thư mục ảnh'));
  assert.ok(list().some(r=>r.kind==='kg' && r.photos===1 && r.jobs[0].id===4));
  assert.ok(!JSON.stringify(list()).includes('PRIVATE_OWNER'));
  stock.confirmShare(x,kg,{...a,confirmed:true});
  assert.equal(list().filter(r=>r.confirmed).length,2);
  stock.confirmShare(x,kg,{...a,confirmed:false});
  assert.equal(list().filter(r=>r.confirmed).length,0);
  x.exec("UPDATE drivedirs SET place='ban'; DELETE FROM itemdir WHERE itemId='b'");
  assert.ok(list().find(r=>r.key==='i:a').alerts.some(m=>m.includes('Kho còn hàng')));
  assert.throws(()=>stock.confirmShare(x,kg,{...a,confirmed:true}),/vừa đổi/);
});
