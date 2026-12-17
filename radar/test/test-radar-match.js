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
  x.prepare("UPDATE pjob SET status='daban' WHERE id=?").run(id);
  assert.equal(query().total,0);
  db.upsertItems([it]);
  db.setLabel('b','BAN');
  assert.equal(query().total,0);
  db.savePost({id:'new',author:'Thử',text:'Cần mua chuôi Peri PS05 tại HCM',capturedAt:Date.now()},db.getSettings());
  assert.equal(query().rows[0].id,'new');
});
