'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createPocketLauncher}=require('../src/pocket');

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
