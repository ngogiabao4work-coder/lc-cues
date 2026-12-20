'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createPocketLauncher}=require('../src/pocket');

test('Sổ Pocket giữ hồ sơ qua lần mở lại, đồng bộ COD và khóa QR khi hủy đúng đơn',async t=>{
  const dataDir=await fs.mkdtemp(join(tmpdir(),'pocket-book-'));
  const folder=join(dataDir,'pocket-standalone');
  const unitKey=require('node:crypto').createHash('sha256').update('lc-cues:unit:item-demo').digest('hex').slice(0,32);
  const product={name:'Cơ mẫu',code:'001',unitKey,status:'ban',photo:'/images/'+'a'.repeat(24)+'.webp'};
  const order={id:27,itemId:'item-demo',itemName:product.name,unified:true,cancelledAt:0,notionState:'sent',
    date:'2026-12-19',amount:4000000,deposit:500000,payment:{ref:'o:27',revision:1,ship:30000,
      delivery:'shipping',method:'cod',receivedAt:0,received:500000,left:3530000}};
  await fs.mkdir(join(folder,'public','images'),{recursive:true});
  await fs.writeFile(join(folder,'public',product.photo),'sample');
  const save=products=>fs.writeFile(join(folder,'catalog.json'),JSON.stringify({asOf:Date.now(),products}));
  await save([product]);
  let launcher;
  t.after(async()=>{
    await launcher?.close();
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  async function open(){
    launcher=createPocketLauncher({dataDir,book:true,readOrder:id=>id===27?order:null});
    const {entry}=await launcher.open();
    const {origin,hash}=new URL(entry);
    const headers={origin,'content-type':'application/json'};
    const api=(path,data)=>fetch(origin+'/api/'+path,{headers,method:data?'POST':'GET',body:JSON.stringify(data)});
    assert.equal((await api('book/preview',{id:27})).status,401);
    const login=await api('login',{key:hash.slice(7)});
    headers.cookie=login.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await api('context')).json()).book,true);
    return api;
  }
  let api=await open();
  const preview=async()=> (await api('book/preview',{id:27})).json();
  const old=await preview();
  assert.equal(old.due,3530000);
  assert.equal(old.itemId,undefined);
  order.payment.revision++;
  assert.equal((await api('book/save',{id:27,stamp:old.stamp})).status,409);
  const request={id:27,stamp:(await preview()).stamp};
  const [first,second]=await Promise.all([api('book/save',request),api('book/save',request)]);
  const {id}=await first.json();
  assert.ok(id);
  assert.equal((await second.json()).id,id);
  const record=async()=> (await api('record/'+id)).json();
  const before=await record();
  assert.equal(before.receipt.due,3530000);
  await launcher.close();
  await save([]);
  api=await open();
  Object.assign(order.payment,{revision:3,received:4030000,receivedAt:Date.now(),left:0});
  const check=()=>api('book/check',{recordId:id});
  assert.equal((await check()).status,200);
  const after=await record();
  assert.equal(after.receipt.due,0);
  assert.equal(after.token,before.token);
  assert.equal((await (await api('book/backup',{})).json()).images,1);
  order.itemId='different';
  order.cancelledAt=Date.now();
  assert.equal((await check()).status,409);
  assert.equal((await record()).token,before.token);
  order.itemId='item-demo';
  assert.equal((await (await check()).json()).voided,true);
  assert.equal((await api('profile',{access:before.token})).status,404);
  assert.equal((await (await api('records')).json()).rows.length,0);
});

test('Radar chỉ khởi động Pocket khi mở, dùng lại phiên và khóa đường dẫn sau khi đăng nhập',async t=>{
  const dataDir=await fs.mkdtemp(join(tmpdir(),'radar-pocket-'));
  let reads=0;
  const products=[{code:'001',name:'Cơ thử',displayPrice:3000000,status:'ban',
    photos:[{thumb:'/img/'+'b'.repeat(64)+'-600.webp'}]}];
  const launcher=createPocketLauncher({
    dataDir,
    sources:async()=>{reads++;return {radar:{products},web:{products},status:null}},
    cacheImages:async(dir,images)=>{
      await fs.mkdir(join(dir,'public','images'),{recursive:true});
      for(const name of images.keys())await fs.writeFile(join(dir,'public',name),'image-test');
    }
  });
  t.after(async()=>{
    await launcher.close();
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  });
  assert.equal(reads,0);
  const [first,second]=await Promise.all([launcher.open(),launcher.open()]);
  const url=new URL(first.entry);
  const base=url.origin;
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(new URL(second.entry).origin,base);
  assert.notEqual(first.entry,second.entry);
  const login=entry=>fetch(base+'/api/login',{method:'POST',headers:{origin:base,'content-type':'application/json'},
    body:JSON.stringify({key:entry.split('#login/')[1]})});
  const owner=await login(first.entry);
  assert.equal(owner.status,200);
  assert.equal((await login(first.entry)).status,401);
  assert.equal((await login(second.entry)).status,200);
  const headers={cookie:owner.headers.get('set-cookie').split(';')[0]};
  assert.equal((await fetch(base+'/api/web')).status,401);
  const context=await (await fetch(base+'/api/context',{headers})).json();
  assert(context.owner&&context.web&&context.demo&&context.sync&&!context.wifi);
  for(let i=0;i<100;i++){
    const status=await (await fetch(base+'/api/sync',{headers})).json();
    if(!status.busy)break;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  const catalog=await (await fetch(base+'/api/catalog')).json();
  assert.equal(catalog.products.length,1);
  assert.equal(await (await fetch(base+catalog.products[0].photo)).text(),'image-test');
  assert.equal((await fetch(base+'/fonts/archivo.css')).status,200);
  assert.equal((await fetch(base+'/private/inventory-v1.json')).status,404);
  assert.equal((await fetch(base+'/api/order-demo',{headers})).status,200);
  assert.equal(reads,1);
  await launcher.close();
  await assert.rejects(launcher.open(),/đang đóng/);
  await assert.rejects(fetch(base+'/api/context'));
});
