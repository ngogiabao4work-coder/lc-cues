import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Workshop,today,token} from '../src/store.js';
import {createPocket} from '../src/http.js';

const products=Array.from({length:104},(_,i)=>({
  code:String(i+1).padStart(3,'0'),status:'ban',photo:'/images/demo.webp',
  name:i===0?'Chuôi Đỏ':'Chuôi gỗ'
}));
function seedLeads(db) {
  db.create({key:token(),name:'Đặng Hòa',note:'Cơ riêng',remind:today()},[],true);
  const closed=db.create({key:token(),note:'Đã xong',remind:today()},[],true);
  db.editLead(closed.id,{revision:1,stage:'closed'});
  db.create({key:token(),kind:'trade',contact:'Bác An',intent:'swap',condition:'unknown'},[Buffer.from('image')]);
  for(let i=0;i<103;i++)db.create({key:token(),note:'Ngọn mẫu'},[],true);
}
function sell(db,product){
  return db.issue({code:product.code,reference:'HD-'+product.code,day:today(),price:500000,deposit:0,shipping:0});
}

test('Lọc cả sổ trước khi chia trang, ưu tiên đến hẹn, giữ thứ tự API cũ',t=>{
  const db=new Workshop(':memory:',{products});
  t.after(()=>db.close());
  seedLeads(db);
  assert.equal(db.listLeads().rows[0].id,106);
  assert.equal(db.listLeads(0,{stage:'active'}).rows[0].id,1);
  for(const [stage,id] of [['due',1],['closed',2],['trade',3]]){
    const page=db.listLeads(0,{stage});
    assert.deepEqual(page.rows.map(r=>r.id),[id]);
    assert.equal(page.more,false);
  }
  for(const q of ['dang hoa','ĐẶNG HÒA','#001','001','co rieng']){
    assert.deepEqual(db.listLeads(0,{q}).rows.map(r=>r.id),[1]);
  }
  assert.equal(db.listLeads(0,{q:'%'}).rows.length,0);
  assert.equal(db.listLeads(0,{q:'#002',stage:'active'}).rows.length,0);
  const pages=[0,50,100].map(offset=>db.listLeads(offset,{stage:'find',q:'ngon mau'}));
  assert.deepEqual(pages.map(page=>page.more),[true,true,false]);
  assert.deepEqual(pages.flatMap(page=>page.rows.map(r=>r.id)),Array.from({length:103},(_,i)=>106-i));
});

test('Hồ sơ tìm theo mã cây, phiếu và tên lúc bán kể cả trang cuối, loại phiếu đã hủy',t=>{
  const db=new Workshop(':memory:',{products});
  t.after(()=>db.close());
  for(const p of products)sell(db,p);
  for(const q of ['hd-001','chuoi do','#001']){
    assert.deepEqual(db.records(0,{q}).rows.map(r=>r.id),[1]);
  }
  assert.deepEqual(db.records(100,{q:'CHUOI'}).rows.map(r=>r.id),[4,3,2,1]);
  db.editRecord(1,{action:'void',revision:1});
  assert.deepEqual(db.records(0,{q:'HD-001'}),{rows:[],more:false});
});

test('Sổ cũ được bổ sung nội dung tìm kiếm khi mở lại, giữ nguyên dữ liệu',t=>{
  const folder=mkdtempSync(join(tmpdir(),'lc-pocket-old-'));
  const path=join(folder,'pocket.sqlite');
  let db=new Workshop(path,{products});
  t.after(()=>{
    db.close();
    rmSync(folder,{recursive:true,force:true,maxRetries:3});
  });
  db.create({key:token(),note:'Cơ cũ'},[],true);
  const row=sell(db,products[0]);
  db.db.exec('ALTER TABLE leads DROP COLUMN search; ALTER TABLE records DROP COLUMN search;');
  db.close();
  db=new Workshop(path,{products:[]});
  assert.equal(db.listLeads(0,{q:'co cu'}).rows[0].notes,'Cơ cũ');
  assert.deepEqual(db.records(0,{q:'chuoi do'}).rows,[row]);
});

test('API truyền đúng điều kiện, nhận biết danh sách đổi giữa hai trang',async t=>{
  const app=createPocket({file:':memory:',catalog:{products},demo:true});
  t.after(()=>app.close());
  seedLeads(app.db);
  sell(app.db,products[0]);
  const {base,entry}=await app.listen();
  const auth=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},
    body:JSON.stringify({key:entry.split('/').at(-1)})});
  const headers={Cookie:auth.headers.get('set-cookie').split(';')[0]};
  const req=path=>fetch(base+'/api/'+path,{headers});
  const read=async path=>(await req(path)).json();
  const first=await read('inbox?q=&stage=active');
  assert.equal(first.rows[0].id,1);
  assert.equal(first.version,(await read('inbox?q=&stage=active&offset=50')).version);
  app.db.create({key:token(),note:'Mới'},[],true);
  assert.notEqual(first.version,(await read('inbox?q=&stage=active&offset=50')).version);
  assert.equal((await read('inbox?stage=due&q=%23001')).rows.length,1);
  assert.equal((await read('records?q=chuoi+do')).rows.length,1);
  assert.equal((await req('inbox?stage=bad')).status,400);
  assert.equal((await req('records?q='+'a'.repeat(201))).status,400);
});
