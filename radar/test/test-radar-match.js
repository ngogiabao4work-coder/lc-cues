'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-stock-'));
const {DB}=require('../src/db'),{PostStore}=require('../src/poster'),C=require('../src/core');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
const item=(id,name,price)=>({id,name,price,status:'Còn hàng'});
function setup(t) {
  const db=new DB(':memory:'), x=db.db;
  t.after(()=>x.close());
  const insert=x.prepare('INSERT INTO posts(id,text,brand,model,ptype,price,own,dupOf,akey,region,capturedAt,intent,link) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const post=(id,text,o={})=>{
    const p=C.extractProduct(text,db.cdict());
    insert.run(id,text,p.brand,p.model,p.type,o.price??null,o.own??0,o.dup??null,id,o.region||'',Date.now()-(o.age||0),o.intent||'MUA','demo');
  };
  const query=opts=>db.query({status:'all',match:true,...opts});
  return {db,x,post,query};
}
test('Sao lưu và nhập lại Kho gốc giữ bộ lọc, người đăng và nguồn chép, chỉ đếm bài mới',t=>{
  const source=setup(t), target=setup(t);
  source.post('a','Tìm ngọn Revo 12.4 tại HCM',{region:'HCM'});
  source.post('b','Tìm ngọn Revo 12.4 tại Hà Nội');
  // Hai bài trong cùng lần quét có thể trùng cả mili giây.
  source.x.exec(`UPDATE posts SET capturedAt=(SELECT MAX(capturedAt) FROM posts);
    UPDATE posts SET authorId='123456',akey='123456',author='Khách thử',origin='canhan',
    cmtCnt=5,aiBy='test',copyOf='nguồn',note='Mã 001' WHERE id='a';
    UPDATE posts SET akey='anon:b',author='Thành viên ẩn danh',anon=1,hn=1 WHERE id='b'`);
  const rows=JSON.parse(JSON.stringify(source.db.exportAll()));
  target.db.dupIndex();
  assert.equal(target.db.importRows([...rows,rows[0]]),2);
  assert.deepEqual(target.db.exportAll(),source.db.exportAll());
  assert.equal(target.db.dupIndex().meta.size,2);
  assert.equal(target.db.query({region:'HCM',noHN:true}).total,1);
  target.db.setAuthor('123456','black');
  assert.equal(target.db.query({region:'HCM'}).total,0);
  target.x.exec("UPDATE posts SET note='Giữ bản hiện tại' WHERE id='a'");
  assert.equal(target.db.importRows(rows),0);
  assert.equal(target.x.prepare("SELECT note FROM posts WHERE id='a'").get().note,'Giữ bản hiện tại');
});
test('Kho gốc nhận bản cũ thiếu mã người đăng, hủy cả lần nhập nếu gặp dòng hỏng',t=>{
  const {db}=setup(t);
  const row={id:'cu',text:'Tìm ngọn Peri ở Hà Nội',authorId:'654321',author:'Khách thử',intent:'MUA',capturedAt:Date.now()};
  assert.throws(()=>db.importRows([row,{...row,id:'loi',price:{}}]),{http:400,message:/2/});
  assert.equal(db.exportAll().length,0);
  assert.throws(()=>db.importRows({}),{http:400});
  assert.equal(db.importRows([row]),1);
  const saved=db.exportAll()[0];
  assert.equal(saved.akey,'654321');
  assert.equal(saved.hn,1);
  assert.equal(saved.origin,'nhom');
});
test('Khớp hàng · A, B, C theo thứ tự, đúng biên giá, từ khoá và số trên nút',t=>{
  const {db,post,query}=setup(t);
  db.upsertItems([item('a','Ngọn Revo 12.4',900),item('b','Chuôi Peri PS05',800),item('c','Chuôi Peri PS06',1150),
    item('d','Chuôi Peri PS07',799),item('e','Chuôi Peri PS08',1151)]);
  post('A','tìm ngọn revo 12.4',{age:100000});
  post('B','tìm chuôi peri',{region:'HCM'});
  post('C','tìm chuôi',{price:1000});
  post('D','tìm chuôi');
  post('E','tìm chuôi peri ps05',{region:'KHAC'});
  const all=db.query({withMatch:true}), d=query();
  assert.equal(all.all,5);
  assert.equal(all.byIntent.MATCH,4);
  assert.equal(d.total,d.rows.length);
  assert.deepEqual(d.rows.map(r=>r.matchLevel),['A','A','B','C']);
  assert.deepEqual(d.rows.at(-1).matchItems.map(it=>it.id),['b','c']);
  assert.equal(d.rows[0].matchItems.filter(it=>it.level==='A').length,1);
  const hcm=query({region:'HCM'});
  assert.equal(hcm.all,1);
  assert.equal(hcm.total,3);
  assert.equal(hcm.byIntent.MATCH,3);
  assert.equal(query({keywords:'peri',region:'HCM'}).total,1);
  assert.equal(query({limit:1,offset:1}).rows[0].id,'A');
  db.setItemKeys('b',['đặc biệt']);
  post('F','tìm chuôi peri đặc biệt');
  assert.equal(query().rows.find(r=>r.id==='F').matchLevel,'A');
});
test('Radar · xếp bài khớp trước giới hạn trang, giữ đúng bộ lọc, từ khóa và mốc 1 giờ', t => {
  const {db,post}=setup(t);
  const hour = 3600e3;
  db.upsertItems([item('stock','Ngọn Revo 12.4',900)]);
  post('old','tìm ngọn revo 12.4',{age:2*hour,region:'HCM'});
  post('new','tìm ngọn revo 12.4',{age:hour/2});
  post('dealer','tìm ngọn revo 12.4',{age:200});
  db.setAuthor('dealer','dealer');
  post('other','tìm ngọn',{age:100});
  post('sell','bán ngọn revo 12.4',{intent:'BAN'});
  post('hidden','hỏi ngọn',{intent:'HOI'});
  const radar = options => db.query({status:'new',intents:['MUA','BAN'],days:3,prioritizeMatches:true,...options});
  assert.deepEqual(radar({limit:2}).rows.map(r=>r.id),['new','old']);
  assert.deepEqual(radar({offset:1,limit:2,keywords:'ngọn'}).rows.map(r=>r.id),['old','sell']);
  assert.deepEqual(radar({days:1/24}).rows.map(r=>r.id),['new','sell','other']);
  assert.deepEqual(radar({region:'HCM'}).rows.map(r=>r.id),['old']);
  assert.deepEqual(radar({pick:['BAN']}).rows.map(r=>r.id),['sell']);
  assert.deepEqual(radar({pick:['BAN']}).byIntent,{MUA:3,BAN:1});
  for (const keywords of ['', 'ngon']) {
    const rows = radar({keywords,includeDealer:true}).rows;
    assert.deepEqual(rows.slice(0,2).map(r=>r.id),['new','old']);
    assert.equal(rows.find(r=>r.id==='dealer').matchLevel,undefined);
  }
  db.setStatus(['old','other','sell'],'xong',undefined,['old','sell','new']);
  assert.deepEqual(db.db.prepare('SELECT postId FROM radar_contact').all().map(r=>r.postId),['old']);
  db.setStatus(['old','other','sell'],'');
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM radar_contact').get().n,0);
  db.upsertItems([{...item('stock','Ngọn Revo 12.4',900),status:'Đã bán'}]);
  assert.equal(radar({limit:1}).rows[0].id,'sell');
  assert.ok(radar().rows.every(r=>!r.matchItems));
});
test('Khớp hàng · luôn loại bài của mình, trùng, Dealer, black list, bài bán, đơn chưa hủy',t=>{
  const {db,x,post,query}=setup(t);
  db.upsertItems([item('a','Ngọn Revo 12.4',900)]);
  x.exec('CREATE TABLE sales_order(itemId TEXT,cancelledAt INTEGER)');
  for(const [id,opt] of Object.entries({own:{own:1},dup:{dup:'x'},dealer:{},black:{},sale:{intent:'BAN'},ok:{}}))
    post(id,'tìm ngọn revo 12.4',opt);
  db.setAuthor('dealer','dealer'); db.setAuthor('black','black');
  assert.deepEqual(query({includeDealer:true,includeDup:true,includeOwn:true}).rows.map(r=>r.id),['ok']);
  x.exec("INSERT INTO sales_order VALUES('a',0)");
  assert.equal(query().total,0);
  x.exec('UPDATE sales_order SET cancelledAt=1');
  assert.equal(query().total,1);
  db.setStatus('ok','xong',undefined,true);
  assert.equal(query().contacted,1);
  db.setStatus('ok','');
  assert.equal(query().contacted,0);
});
test('Khớp hàng · nhập, bán, xoá, ký gửi, đổi nhãn và cập nhật bài mới',t=>{
  const {db,x,post,query}=setup(t);
  const store=new PostStore(db);
  post('b','tìm chuôi peri');
  assert.equal(query().total,0);
  const it=item('b','Chuôi Peri PS05',800);
  db.upsertItems([it]);
  assert.equal(query().total,1);
  db.upsertItems([{...it,status:'Đã bán'}]);
  assert.equal(query().total,0);
  db.upsertItems([it]);
  assert.equal(query().total,1);
  db.upsertItems([],{replace:true});
  assert.equal(query().total,0);
  const id=store.saveJob({kind:'kygui',active:true,title:it.name,price:it.price});
  assert.equal(query().rows[0].matchItems[0].jobId,id);
  new (require('../src/consign').Consign)({poster:{store}});
  x.prepare("INSERT INTO kg_item(owner,name,dir,job,state) VALUES('A','Mẫu','Mẫu',?,'returned')").run(id);
  assert.equal(query().total,0);
  x.exec("UPDATE kg_item SET state='open'");
  assert.equal(query().total,1);
  x.prepare("UPDATE pjob SET status='daban' WHERE id=?").run(id);
  assert.equal(query().total,0);
  db.upsertItems([it]);
  db.setLabel('b','BAN');
  assert.equal(query().total,0);
  db.savePost({id:'new',author:'Thử',text:'Cần mua chuôi Peri PS05 tại HCM',capturedAt:Date.now()},db.getSettings());
  assert.equal(query().rows[0].id,'new');
});

test('Cây sản phẩm sai hoặc phân loại dở giữ nguyên file và nhãn cũ',t=>{
  const {db,x,post}=setup(t);
  post('one','Bán ngọn Mezz EC9 9tr tại HCM');
  const old=db.getDict();
  const save=tx=>db.saveDict(tx,{reclassify:true});
  for(const invalid of [
    {types:[{name:'Ngọn',words:'ngọn'}]}, {materials:{carbon:3}},
    {brands:[{name:'Mẫu',aliases:'sai'}]}, {brands:[{name:'  '}]},
    {brands:[{name:'Mẫu',models:[{name:'M1',aliases:'một'}]}]}
  ]) assert.throws(()=>save({...old,...invalid}));
  const next=structuredClone(old);
  next.brands.unshift({name:'Mẫu',aliases:['mẫu'],models:[]});
  const row=()=>x.prepare("SELECT * FROM posts WHERE id='one'").get();
  const before=row();
  x.exec("CREATE TRIGGER stop_update BEFORE UPDATE ON posts BEGIN SELECT RAISE(ABORT,'dừng'); END");
  assert.throws(()=>save(next),/dừng/);
  x.exec('DROP TRIGGER stop_update');
  assert.deepEqual(db.getDict(),old);
  x.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE pending_ref(id TEXT REFERENCES posts(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER stop_commit AFTER UPDATE ON posts BEGIN INSERT INTO pending_ref VALUES ('missing'); END`);
  assert.throws(()=>save(next),/FOREIGN KEY/);
  x.exec('DROP TRIGGER stop_commit');
  assert.deepEqual(db.getDict(),old);
  assert.deepEqual(row(),before);
  const rename=fs.renameSync;
  const busy=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===path.join(dir,'taxonomy.json'))throw Error('tệp bận');
    return rename(from,to);
  });
  assert.throws(()=>save(next),/tệp bận/);
  busy.mock.restore();
  assert.deepEqual(row(),before);
  assert.deepEqual(db.getDict(),old);
  assert.equal(fs.readdirSync(dir).some(n=>n.endsWith('.tmp')),false);
  assert.equal(save(next),1);
  assert.deepEqual(db.getDict(),next);
  assert.ok(db.cdict().brands.some(b=>b.name==='Mẫu'));
  db.saveDict(old);
});
