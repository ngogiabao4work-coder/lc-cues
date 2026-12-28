'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
// Windows CI có thể trả tên 8.3 (RUNNER~1). Cấu hình sao lưu luôn dùng đường dẫn thực.
const data=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'kg516-'));
process.env.LCR_DATA_DIR=data;
process.env.LCR_TEST='1';
const {DB}=require('../src/db');
const {PostEngine,dayKey}=require('../src/poster');
const {Consign}=require('../src/consign');
const {mix,room,reserve}=require('../src/consign-mix');
const {createPrices}=require('../src/item-prices');
after(()=>fs.rmSync(data,{recursive:true,force:true}));
function setup(t) {
  const db=new DB(':memory:'),x=db.db,root=fs.mkdtempSync(path.join(data,'drive-'));
  const poster=new PostEngine(db,{recover:false});
  clearInterval(poster.timer);
  const store=poster.store;
  const kg=new Consign({poster,drive:{root:()=>root},mediaDir:path.join(root,'media')});
  t.after(()=>{clearTimeout(kg.timer);x.close();});
  const add=dir=>{
    fs.mkdirSync(path.join(root,dir),{recursive:true});
    fs.writeFileSync(path.join(root,dir,'abc.jpg'),'demo');
  };
  return {x,db,store,kg,add,root,poster};
}
test('Drive hai cấu trúc, chuyển bài cũ, đổi tên, không tự đăng, tách giá nội bộ',async t=>{
  const {kg,store,root,add,x}=setup(t);
  const srcDir='SGC/2. Loại/K01 Mẫu',dir='Ký Gửi/'+srcDir;
  const job=store.saveJob({title:'K01 Mẫu',kind:'kygui',acc:'ba',srcDir,price:1900000,active:true});
  add(dir);
  const sample='Ký Gửi/B/Mẫu mới hoàn về 2tr';
  add(sample);
  fs.mkdirSync(path.join(root,'Ký Gửi','C '),{recursive:true});
  await kg.sync();await kg.sync();
  const view=kg.view();
  assert.equal(view.owners.length,3);
  assert.equal(view.rows.length,2);
  assert.equal(view.rows[0].job.id,job);
  assert.equal(store.job(job).srcDir,dir);
  assert.equal(store.job(job).active,1);
  const r=view.rows[1];
  assert.equal(r.name,'Mẫu mới');
  assert.equal(r.suggested,2000000);
  assert.equal(r.due,null);
  kg.change({action:'edit',id:r.id,rev:r.rev,name:r.name,price:'2tr5',due:'2tr',note:'bí mật'});
  const [a,b]=await Promise.all([kg.create(r.id),kg.create(r.id)]);
  assert.deepEqual(a,b);
  const j=store.job(a.id);
  assert.equal(j.price,2500000);
  assert.equal(j.active,0);
  assert.equal(j.images.length,1);
  assert.equal(j.title,r.name);
  assert.equal(j.itemId,'');
  assert.doesNotMatch(j.caption+j.title+JSON.stringify(j.captions),/hoàn|bí mật|2tr/);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM items').get().n,0);
  fs.renameSync(path.join(root,sample),path.join(root,'Ký Gửi/B/Tên mới'));
  await kg.sync();
  assert.equal(kg.view().rows.length,2);
  assert.equal(store.job(a.id).srcDir,'Ký Gửi/B/Tên mới');
  assert.equal(kg.view().rows[1].due,2000000);
});
test('Ghi nhận giá chốt và công nợ một lần, chặn thay đổi từ màn hình cũ',async t=>{
  const {kg,x,store,add}=setup(t);
  add('Ký Gửi/A/B');await kg.sync();
  const {id}=await kg.create(1);
  const read=()=>kg.view().rows[0];
  const body=action=>({action,id:1,rev:read().rev,expected:read().price});
  assert.throws(()=>kg.change({...body('sell'),final:'3tr'}),/hoàn về/);
  const edit={...body('edit'),name:'Mẫu',due:'2tr5'};
  kg.change(edit);
  assert.throws(()=>kg.change(edit),/thay đổi/);
  store.setJobActive(id,true);
  kg.change({...body('sell'),final:'2tr9'});
  assert.equal(read().final-read().due,400000);
  assert.equal(store.job(id).active,0);
  assert.ok(store.stockIssue(store.job(id)));
  assert.throws(()=>kg.guard(id,'active',{on:true}),/công nợ/);
  x.prepare('UPDATE pjob SET archivedAt=1 WHERE id=?').run(id);   // bài đã cất vẫn ghi trả chủ được
  kg.change(body('paid'));
  assert.ok(read().paidAt);
  assert.throws(()=>kg.change(body('paid')),/thanh toán/);
  await kg.sync();assert.equal(read().state,'sold');
});
test('Hạ giá món đã có bài chỉ đi một đường, giá up riêng vẫn thấy và sổ ký gửi theo kịp',async t=>{
  const {kg,db,x,store,add}=setup(t),prices=createPrices({db});
  add('Ký Gửi/A/B');await kg.sync();
  const read=()=>kg.view().rows[0];
  const body=extra=>({action:'edit',id:1,rev:read().rev,expected:read().price,updatedAt:read().job?.updatedAt,name:'B',due:'2tr',...extra});
  const asking=()=>x.prepare('SELECT asking FROM kg_item WHERE id=1').get().asking;
  kg.change(body({price:'3tr'}));
  assert.equal(asking(),3000000,'chưa có bài thì giữ ô giá dự kiến');
  const {id}=await kg.create(1),item='kg:'+id;
  const set=(dang,up)=>{ const {dang:a,up:b,web}=prices.detail(item); return prices.setItemPrices(item,{dang,up},{expected:{dang:a,up:b,web}}); };
  await set('3tr','2tr9');
  // Màn Chi tiết cũ từng ghi thẳng giá ở đây, để giá up 2tr9 cao hơn giá đăng 2tr5 mà không ai hay.
  assert.throws(()=>kg.change(body({price:'2tr5'})),e=>e.http===409 && /ô Giá/.test(e.message));
  assert.throws(()=>kg.change(body({action:'sell',price:'2tr5',final:'2tr5'})),/ô Giá/);
  assert.deepEqual([store.job(id).price,store.job(id).priceUp,read().state],[3000000,2900000,'open']);
  await set('2tr5','');
  assert.deepEqual([store.job(id).price,store.job(id).priceUp,asking(),read().price],[2500000,null,2500000,2500000]);
  assert.deepEqual(x.prepare("SELECT kind,newPrice FROM item_price_log WHERE itemId=? ORDER BY id DESC LIMIT 2").all(item).map(r=>({...r})),
    [{kind:'up',newPrice:0},{kind:'dang',newPrice:2500000}]);
  // Sửa tên, tiền chủ và ghi chú không đụng tới giá. Trình soạn bài cũng không chèn giá cũ vào.
  kg.change(body({name:'Tên mới',due:'2tr1',note:'riêng'}));
  assert.deepEqual([store.job(id).title,store.job(id).price,asking(),read().due],['Tên mới',2500000,2500000,2100000]);
  const edit={id,kind:'kygui',title:'Tên mới',price:1,priceUp:1,active:false};
  kg.guard(id,'edit',edit);
  assert.ok(!('price' in edit) && !('priceUp' in edit));
  // Dữ liệu cũ đã lệch thì lần đọc Drive kế tiếp chỉnh lại sổ.
  x.prepare('UPDATE kg_item SET asking=9 WHERE id=1').run();
  await kg.sync();
  assert.equal(asking(),2500000);
  // Notion đã báo bán: khung giá không mở được nữa, màn Chi tiết chỉ ghi giá.
  assert.equal(read().job.sold,false);
  store.setSold(id,true);
  assert.equal(read().job.sold,true);
  kg.change(body({action:'sell',final:'2tr4'}));
  assert.deepEqual([read().state,read().final,read().due],['sold',2400000,2000000]);
});
test('Trả chủ giữ ảnh, không tạo nợ, không hiện lại sau đồng bộ',async t=>{
  const {kg,root,add}=setup(t);
  const dir='Ký Gửi/A/B';
  add(dir);await kg.sync();
  kg.change({id:1,action:'return',rev:0});
  await kg.sync();
  const r=kg.view().rows[0];
  assert.equal(r.state,'returned');
  assert.equal(r.final,null);
  assert.ok(fs.existsSync(path.join(root,dir,'abc.jpg')));
  await assert.rejects(kg.create(1),/đóng/);
});
test('Sao lưu tối thiểu ở thư mục xác nhận, không ghi vào Drive ảnh hoặc thư mục thay thế',async t=>{
  const {kg,root,add}=setup(t);
  add('Ký Gửi/A/B');await kg.sync();
  kg.dataDir=fs.mkdtempSync(path.join(data,'config-'));
  const target=fs.mkdtempSync(path.join(data,'private-'));
  const config=(folder,identity)=>{
    const s=fs.statSync(folder,{bigint:true});
    fs.writeFileSync(path.join(kg.dataDir,'kg-private.json'),JSON.stringify({folder,identity:identity||[s.dev,s.ino,s.birthtimeMs].join(':')}));
  };
  config(root);await kg.saveBackup();assert.ok(kg.backup.err);
  config(target,'wrong');await kg.saveBackup();assert.equal(fs.readdirSync(target).length,0);
  config(target);await kg.saveBackup();assert.ok(kg.backup.at);
  const body=fs.readFileSync(path.join(target,fs.readdirSync(target)[0]),'utf8');
  assert.equal(JSON.parse(body).items[0].name,'B');
  assert.doesNotMatch(body,/notionToken|driveRoot|cookie/i);
});
const history=()=>({past:0,total:0,kg:0,byOwner:new Map(),byJob:new Map()});
const choices=n=>Array.from({length:n},(_,i)=>[1,2,3,4].map(id=>({
  j:{id,kind:id===4?'':'kygui',srcDir:'Ký Gửi/'+(id===1?'A':'B')+'/'+id},g:{gid:String(i)}
}))).flat();
test('1/8 toàn lịch, không trùng nhóm, chia đều người gửi và luân phiên món',()=>{
  const h=history();
  const tasks=mix(choices(80),h,null,'a','a');
  assert.equal(tasks.length,80);
  assert.equal(new Set(tasks.map(t=>t.g.gid)).size,80);
  const kg=tasks.filter(t=>t.j.kind);
  assert.equal(kg.length,10);
  assert.equal(kg.filter(t=>t.j.id===1).length,5);
  assert.equal(kg.filter(t=>t.j.id===2).length,3);
  assert.equal(mix(choices(7),h,null,'a','a').filter(t=>t.j.kind).length,0);
  assert.equal(mix(choices(80).filter(t=>!t.j.kind),h,null,'a','a').length,80);
});
test('Tính chỗ đã giữ, bỏ ngày sau, mang phần lẻ sang ngày mai',()=>{
  const sim={};
  for(let i=0;i<6;i++)reserve(sim,'a',0,4);
  reserve(sim,'c',0,1,'Ký Gửi/A/X');
  const h=history();h.total=1;
  assert.ok(mix(choices(1),h,sim.mix,'b','a')[0].j.kind);
  reserve(sim,'b',1,2,'Ký Gửi/B/Y');
  assert.ok(!mix(choices(1),h,sim.mix,'b','a')[0].j.kind);
  assert.equal(room({total:7,kg:0,past:0}),1);
});
test('Kiểm tra lại khi gửi đồng thời, loại lỗi và bài thử',t=>{
  const {store,x}=setup(t);
  const id=store.saveJob({title:'Mẫu',kind:'kygui',acc:'ba',price:2000000});
  const put=x.prepare('INSERT INTO ppost(jobId,status,acc,postedAt) VALUES(?,?,?,?)');
  for(const status of ['loi','bo','thu','chua_vao','dung'])put.run(id,status,'ba',Date.now());
  const j=store.job(id);
  assert.equal(store.beginPublication(j,{gid:'g0'},'ba','demo'),0);
  for(let i=0;i<7;i++)put.run(0,'ok',i%2?'ba':'gb',Date.now());
  assert.ok(store.beginPublication(j,{gid:'g1'},'ba','demo'));
  assert.equal(store.beginPublication(j,{gid:'g2'},'gb','demo'),0);
  assert.equal(store.consignHistory().total,8);
});
test('Ba tài khoản, chỉ một tài khoản có hàng ký gửi, lịch vẫn đạt 1/8',t=>{
  const {store,db,poster,x}=setup(t);
  db.saveSettings({postDailyTarget:72,postAuto:false,postGroupDayMax:3,driveRoot:''});
  const list=store.saveList({name:'Mẫu',groups:Array.from({length:120},(_,i)=>({url:'https://www.facebook.com/groups/demo'+i}))});
  for(const acc of ['ba','gb','er']){
    const itemId='test-'+acc;
    db.upsertItems([{id:itemId,name:itemId,status:'Còn hàng',price:1900000}]);
    const b={title:'Mẫu',acc,itemId,active:true,groupMode:'list',lists:[list],timeMode:'auto',captions:{[acc]:'Mẫu'}};
    store.saveJob(b);
    if(acc==='ba')store.saveJob({...b,kind:'kygui',itemId:'',srcDir:'Ký Gửi/A/B',price:2000000});
  }
  const date=new Date();date.setDate(date.getDate()+1);date.setHours(0,0,0,0);
  poster.planning(()=>poster.planAccounts(date));
  const rows=x.prepare('SELECT tasks,acc FROM pplan WHERE day=?').all(dayKey(date));
  const tasks=rows.flatMap(r=>JSON.parse(r.tasks));
  assert.ok(tasks.length>=24 && tasks.length<=72);
  assert.equal(tasks.filter(t=>store.job(t.jobId).kind==='kygui').length,Math.floor(tasks.length/8));
  x.prepare('DELETE FROM pplan WHERE day=?').run(dayKey(date));
  poster.planning(()=>poster.planAccounts(date,store.settings(),32));
  assert.ok(x.prepare('SELECT SUM(size) n FROM pplan WHERE day=?').get(dayKey(date)).n<=32);
});
test('Bù chỗ ký gửi giữ nguyên nhóm, giờ, phiên khoá và bỏ lượt em đã xoá',t=>{
  const {store,x,poster,db}=setup(t);
  db.saveSettings({driveRoot:'',postGroupDayMax:3,postAuto:false});
  const list=store.saveList({name:'Danh sách',groups:Array.from({length:32},(_,i)=>({url:'https://www.facebook.com/groups/sim'+i}))});
  const acc='ba', base={title:'Mẫu',acc,active:true,groupMode:'list',lists:[list],timeMode:'auto',captions:{[acc]:'Mẫu'}};
  const id=store.saveJob({...base,kind:'kygui',srcDir:'Ký Gửi/A/C',price:2000000});
  const other=store.saveJob({...base,itemId:'abc'});
  const date=new Date();date.setDate(date.getDate()+1);date.setHours(9,0,0,0);
  const day=dayKey(date);
  const insert=x.prepare('INSERT INTO pplan(day,acc,at,tasks,size,locked,userDel) VALUES(?,?,?,?,?,?,?)');
  for(let i=0;i<4;i++) {
    const tasks=Array.from({length:8},(_,k)=>({gid:'sim'+(i*8+k),jobId:other}));
    insert.run(day,acc,+date+i*3600000,JSON.stringify(tasks),8,i===0?1:0,0);
  }
  insert.run(day,acc,+date,JSON.stringify([{gid:'sim8',jobId:id}]),1,0,1);
  const plan=()=>x.prepare('SELECT id,at,tasks FROM pplan WHERE userDel=0 ORDER BY at').all().map(p=>({...p,tasks:JSON.parse(p.tasks)}));
  const before=plan(), shape=ps=>ps.map(p=>[p.at,p.tasks.map(t=>t.gid)]);
  const balance=()=>poster.planning(()=>require('../src/consign-mix').balance(poster,day,dayKey(Date.now()),store.settings()));
  balance();balance();
  const after=plan();
  assert.deepEqual(shape(before),shape(after));
  assert.deepEqual(before[0],after[0]);
  const changed=after.flatMap(p=>p.tasks.filter(t=>t.jobId===id));
  assert.equal(changed.length,4);
  assert.ok(changed.every(t=>t.gid!=='sim8'));
});
test('Drive ngoại tuyến không mất công nợ hoặc liên hệ người gửi',async t=>{
  const {kg,add}=setup(t);add('Ký Gửi/Nguồn 1/Món');
  await kg.sync();
  kg.change({action:'owner',owner:'Nguồn 1',alias:'Đối tác',note:'Riêng',rev:0});
  kg.change({action:'sell',id:1,rev:0,price:'3tr',final:'2tr8',due:'2tr',name:'Món'});
  kg.drive.root=()=>'';
  await kg.sync();
  const data=kg.view();
  assert.ok(data.err);
  assert.equal(data.owners[0].alias,'Đối tác');
  assert.equal(data.rows[0].due,2000000);
  assert.equal(data.rows[0].paidAt,null);
});
