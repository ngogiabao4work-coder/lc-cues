'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-needs-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const {DB}=require('../src/db');
const {SalesStore}=require('../src/sales');
const {DriveLink}=require('../src/drive');
const {PostStore}=require('../src/poster');
const {Consign}=require('../src/consign');
const {Needs}=require('../src/needs');
const {customerNeeds}=require('../src/needs-worker');
const {budget,DAY,safeLink}=require('../src/needs-match');
const now=Date.now();
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
function fixture(t,file=':memory:') {
  const db=new DB(file), x=db.db, saved=new DatabaseSync(':memory:');
  new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const engine=()=>new Needs(x,saved,db.cdict());
  const n=engine();
  const insert=x.prepare(`INSERT INTO posts(id,author,authorId,akey,anon,link,text,own,dupOf,intent,status,postedApprox,capturedAt)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  function add(id,opts={}) {
    const person=opts.person??id;
    insert.run(id,opts.name||'Khách mẫu',person,person,opts.anon||0,'https://www.facebook.com/groups/test/posts/'+id,
      opts.text||'Tìm Mezz EC9 8–10 triệu',opts.own||0,opts.dup||null,opts.intent||'MUA',opts.status||'',now-(opts.days||0)*DAY,now);
  }
  const stock=(id,name='Mezz EC9',price=9000000)=>x.prepare("INSERT INTO items(id,name,price,status) VALUES(?,?,?,'Còn hàng')").run(id,name,price);
  t.after(()=>{saved.close();x.close();});
  return {db,x,n,engine,add,stock};
}
test('Khoảng, ngân sách tối đa, giá mơ hồ và link liên hệ',()=>{
  assert.deepEqual(budget('Tìm Mezz EC9 8–10 triệu'),{min:8000000,max:10000000});
  assert.deepEqual(budget('Tài chính 7tr đến 9tr'),{min:7000000,max:9000000});
  assert.equal(budget('Ngọn carbon dưới 4 triệu').max,4000000);
  assert.equal(budget('xin giá 4mx').max,0);
  assert.equal(budget('tìm Predator P3').max,0);
  for(const url of ['javascript:alert(1)','https://facebook.com.example.com/','https://facebook.com@x.invalid','data:,x'])assert.equal(safeLink(url),'');
});
test('Chỉ lấy bài mua còn thời hạn, loại bài trùng, người bán, thùng rác và danh sách chặn',t=>{
  const {x,n,add}=fixture(t);
  add('a');add('b',{days:30});add('c',{intent:'BAN'});add('d',{dup:'a'});add('e',{own:1});add('f',{status:'xoa'});add('g');add('h');
  x.exec("INSERT INTO authors(akey,list) VALUES ('g','black'),('h','dealer')");
  n.sync([],now);
  assert.equal(n.run('list').total,1);
  n.sync([],now+30*DAY);
  assert.equal(n.run('list').total,0);
});
test('Gộp cùng tài khoản và nhu cầu, tách tên trùng, ẩn danh và model khác',t=>{
  const {n,add}=fixture(t);
  add('a',{person:'123456',days:2});add('b',{person:'123456'});
  add('c',{person:'123456',text:'Cần mua Predator P3'});
  add('d',{person:''});add('e',{person:''});add('f',{anon:1,person:'123456'});
  n.sync([],now);
  assert.equal(n.run('list').total,5);
  const a=n.run('get',{postId:'a'});
  assert.equal(a.count,2);assert.equal(a.postId,'b');
  assert.equal(a.contactUrl,'https://www.facebook.com/123456');
  assert.equal(n.run('get',{postId:'f'}).contactUrl,'');
});
test('Ba mức khớp, không phát báo giả khi mở app lần đầu, không nhầm PS05 với PS06',t=>{
  const {n,add,stock}=fixture(t);
  add('a',{text:'Tìm Peri PS05 5-8 triệu'});
  stock('ok','Peri PS05',6000000);stock('near','Peri PS05',8400000);
  stock('other','Peri PS06',7000000);
  n.sync([],now);
  const r=n.run('get',{postId:'a'});
  assert.equal(r.model,'PS05');
  assert.deepEqual(r.items.map(m=>[m.id,m.level]),[['ok','A'],['near','B'],['other','C']]);
  assert.equal(n.summary(now).new,0);
});
test('Hàng mới và hạ giá vào ngân sách, đã xem không lặp sau khi mở lại',t=>{
  const {n,add,x,stock,engine}=fixture(t);
  add('a');stock('old','Mezz EC9',12000000);n.sync([],now);
  stock('new');stock('z','Mezz EC9',13500000);
  x.exec("UPDATE items SET price=9800000 WHERE id='old'");
  n.sync(['stock'],now);
  assert.deepEqual(n.summary(now),{new:1,drop:1,due:0});
  assert.equal(n.run('list',{filter:'newStock'}).rows[0].items[0].id,'new');
  assert.equal(n.list({filter:'newStock',item:'old'},now).total,0);
  assert.equal(n.list({filter:'drop',item:'new'},now).total,0);
  assert.equal(n.list({filter:'drop',item:'old'},now).total,1);
  const {id}=n.run('get',{postId:'a'});
  n.run('seen',{id,item:'old'});
  const reopened=engine();reopened.sync([],now+1);
  assert.deepEqual(reopened.summary(now),{new:1,drop:0,due:0});
  x.exec("UPDATE items SET price=9000000 WHERE id='old'; UPDATE items SET status='Đã bán' WHERE id='new'");
  reopened.sync(['stock'],now+2);
  assert.deepEqual(reopened.summary(now),{new:0,drop:0,due:0});
  assert.deepEqual(reopened.counts(),{old:1,z:1});
});
test('Nhắc lại đúng mốc 90 ngày khi giảm vào ngân sách sau khi mở lại',t=>{
  const {n,x,stock,engine}=fixture(t);
  n.sync([],now);
  const {id}=n.run('save',{name:'Khách mẫu',brand:'Mezz',model:'EC9',max:'10tr',forever:true},now);
  stock('m');
  n.sync(['stock'],now+1);
  assert.equal(n.summary(now+1).new,1);
  n.run('seen',{id,item:'m'},now+2);

  const price=x.prepare("UPDATE items SET price=? WHERE id='m'");
  price.run(12000000);
  n.sync(['stock'],now+3);
  price.run(9000000);
  n.sync(['stock'],now+89*DAY);
  assert.equal(n.summary(now+89*DAY).drop,0);
  price.run(12000000);
  n.sync(['stock'],now+90*DAY);
  price.run(9000000);
  const reopened=engine(), at=now+90*DAY+1;
  reopened.sync([],at);
  assert.deepEqual(reopened.summary(at),{new:0,drop:1,due:0});
  assert.equal(reopened.list({filter:'drop',item:'m'},at).rows[0].id,id);
  reopened.sync([],at+90*DAY);
  assert.equal(reopened.summary(at+90*DAY).drop,0);
});
test('Món giữ cọc, thư mục Đã Bán, hàng ký gửi dừng hoặc đóng bị loại',t=>{
  const {n,add,x,stock}=fixture(t);
  add('a');stock('a');stock('b');
  x.exec(`INSERT INTO sales_lead(name,stage,itemId,createdAt,updatedAt) VALUES('Mẫu','deposit','a',0,0);
    INSERT INTO itemdir(itemId,dir) VALUES('b','b'); INSERT INTO drivedirs(dir,place) VALUES('b','ban');
    INSERT INTO pjob(id,title,price,kind,status,active) VALUES(51,'Mezz EC9',9000000,'kygui','dang',1),(52,'Mezz EC9',9000000,'kygui','dang',0)`);
  n.sync([],now);assert.deepEqual(n.counts(),{'kg:51':1});
  x.exec("INSERT INTO kg_item(name,owner,dir,state,job) VALUES('Mẫu','Mẫu','a','sold',51)");
  n.sync(['stock'],now);assert.deepEqual(n.counts(),{});
});
test('Ghim 90 ngày, hẹn, giữ sửa tay, đóng và xóa, chống ghi đè phiên khác',t=>{
  const {n,x,add,stock,engine}=fixture(t);
  add('a');add('b');stock('m');n.sync([],now);
  const {id,rev}=n.run('get',{postId:'b'});
  n.run('save',{id,rev,pin:true,name:'Khách cần nhớ',remind:3,note:'Muốn màu xanh',status:'waiting'},now);
  assert.throws(()=>n.run('save',{id,rev,status:'sent'},now),{http:409});
  x.exec("UPDATE posts SET text='Mezz EC9 11 triệu' WHERE id='b'");
  n.sync(['p:b'],now);
  const r=n.run('list').rows[0];
  assert.equal(r.name,'Khách cần nhớ');assert.equal(r.max,10000000);
  assert.equal(r.untilAt,now+90*DAY);
  const reopened=engine();reopened.sync([],now+31*DAY);
  assert.equal(reopened.summary(now+31*DAY).due,1);
  assert.equal(reopened.list({filter:'due'},now+31*DAY).rows[0].note,'Muốn màu xanh');
  reopened.run('save',{id,rev:r.rev,status:'won'},now+31*DAY);
  assert.deepEqual(reopened.counts(),{}); assert.equal(reopened.summary(now+31*DAY).due,0);
  reopened.run('save',{id,rev:r.rev+1,remove:true},now+31*DAY);
  assert.equal(reopened.list({filter:'all'},now+31*DAY).total,0);
});
test('Nhập khách thủ công, bộ lọc và ưu tiên khách chưa có món khớp',t=>{
  const {n,add,stock}=fixture(t);add('a');stock('m');n.sync([],now);
  const data={source:'Zalo',name:'Khách mẫu',brand:'Predator',model:'P3',min:'8tr',max:'9.000.000',forever:true};
  assert.throws(()=>n.run('save',{...data,max:'7tr'}),{http:400});
  assert.throws(()=>n.run('save',{...data,min:'abc'}),{http:400});
  assert.throws(()=>n.run('save',{...data,remind:8}),{http:400});
  const {id}=n.run('save',data,now);
  assert.equal(n.stats()[0].unmet,1);assert.equal(n.stats()[0].stock,0);
  const r=n.list({filter:'pinned',q:'khach mau'},now).rows[0];
  assert.equal(r.id,id); assert.equal(r.max,9000000); assert.equal(r.untilAt,0);
  n.sync([],now+95*DAY);
  assert.equal(n.rows.size,1);
});
test('Đã nhắn và hoàn tác trong Radar, cập nhật lịch sử, không nhắc lại ngay',t=>{
  const {n,add,stock,db}=fixture(t);add('a');n.sync([],now);
  db.setStatus('a','xong');n.sync(['p:a'],now);
  assert.equal(n.run('get',{postId:'a'}).status,'sent');
  stock('m');n.sync(['stock'],now);assert.equal(n.summary(now).new,0);
  db.setStatus('a','');n.sync(['p:a'],now);
  const r=n.run('get',{postId:'a'});assert.equal(r.status,'new');
  n.run('save',{id:r.id,rev:0,contacted:true,remind:1},now);
  assert.equal(n.summary(now+DAY).due,1);
  n.run('save',{id:r.id,rev:1,contacted:true},now+DAY);
  assert.equal(n.summary(now+DAY).due,0);
  assert.equal(n.run('get',{id:r.id}).history.length,2);
});
test('Luồng riêng nhận thay đổi đã commit, bỏ rollback, giữ dữ liệu nguồn nguyên vẹn',async t=>{
  const {x,db,add,stock}=fixture(t,path.join(dir,'source.db'));
  const service=customerNeeds(db,dir);
  try {
    add('a');assert.equal((await service.run('list')).total,1);
    x.exec('BEGIN');stock('bad');x.exec('ROLLBACK');
    assert.deepEqual(await service.run('counts'),{});
    stock('good');
    assert.equal((await service.run('summary')).new,1);
    const {id}=await service.run('save',{name:'PRIVATE_NAME',brand:'Mezz',note:'PRIVATE_NOTE',contact:'PRIVATE_CONTACT'});
    assert.doesNotMatch(JSON.stringify(await service.run('summary')),/PRIVATE_/);
    assert.equal(x.prepare('SELECT COUNT(*) n FROM sales_lead').get().n,0);
    assert.equal(x.prepare('SELECT COUNT(*) n FROM posts').get().n,1);
    assert.ok((await service.run('get',{id})).pinned);
    x.exec("UPDATE posts SET status='xoa'");
    assert.equal((await service.run('list')).total,1);
  } finally {await service.close();}
});

test('Một khách khớp hai nhu cầu chỉ đếm một lần, bỏ lần lượt từng nhu cầu',t=>{
  const {n,stock,add}=fixture(t);
  add('a',{person:'demo-person'});
  add('b',{person:'demo-person',text:'Tìm Mezz tầm 10 triệu'});
  stock('m');n.sync([],now);
  assert.equal(n.run('list',{item:'m'}).total,2);
  assert.deepEqual(n.counts(),{m:1});
  for(const p of ['a','b']) {
    const r=n.run('get',{postId:p});
    n.run('save',{id:r.id,rev:r.rev,status:'lost'},now);
    assert.deepEqual(n.counts(),p==='a'?{m:1}:{});
  }
});
test('Ghim mặc định 90 ngày rồi hết hạn, xóa không tự xuất hiện lại khi còn bài gốc',t=>{
  const {n,add,engine}=fixture(t);
  add('a');n.sync([],now);
  const a=n.run('get',{postId:'a'});
  n.run('save',{id:a.id,rev:a.rev,remove:true},now);
  const reopened=engine();reopened.sync([],now+1);
  assert.equal(reopened.rows.size,0);
  reopened.run('save',{name:'Khách ưu tiên',brand:'Mezz'},now);
  reopened.sync([],now+89*DAY);assert.equal(reopened.rows.size,1);
  reopened.sync([],now+90*DAY);assert.equal(reopened.rows.size,0);
  assert.equal(reopened.db.prepare('SELECT COUNT(*) n FROM saved').get().n,0);
});
test('Không nhắc món khác loại hoặc bài không biết ngân sách. Món mới chờ nhập giá vẫn được nhắc',t=>{
  const {n,x,add,stock}=fixture(t);
  add('a');add('b',{text:'Cần mua Mezz EC9'});add('c',{text:'Cần mua ngọn carbon Mezz EC9 8-10 triệu'});
  stock('m','Mezz EC9',null);n.sync([],now);
  x.exec("UPDATE items SET price=9500000 WHERE id='m'");
  n.sync(['stock'],now);
  assert.equal(n.summary(now).new,1);
  assert.equal(n.list({filter:'newStock'},now).rows[0].postId,'a');
});
