'use strict';
// Chạy riêng bằng node scripts/bench-needs.js. Toàn bộ nguồn và lịch thử nằm trong TEMP.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {performance,monitorEventLoopDelay}=require('node:perf_hooks');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-needs-bench-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');
const {DriveLink}=require('../src/drive');
const {SalesStore}=require('../src/sales');
const {Consign}=require('../src/consign');
const {customerNeeds}=require('../src/needs-worker');
const db=new DB(),x=db.db;
const ms=n=>Number(n.toFixed(2));
async function measure(name,run,count=30) {
  const times=[];
  for(let i=0;i<count;i++) {
    const begin=performance.now();
    await run(i);
    times.push(performance.now()-begin);
  }
  times.sort((a,b)=>a-b);
  console.log(name,{n:count,p50:ms(times[Math.ceil(count*.5)-1]),p95:ms(times[Math.ceil(count*.95)-1])});
}
async function bench() {
  new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const feed=x.prepare(`INSERT INTO posts(id,author,authorId,akey,link,text,capturedAt,intent,own)
    VALUES(?,'Mẫu',?,?,'https://www.facebook.com/groups/test/posts/1',?,?,?,0)`);
  const item=x.prepare("INSERT INTO items(id,name,price,status) VALUES(?,?,?,'Còn hàng')");
  const now=Date.now(), models=['Mezz EC9','Predator P3','Peri PS05','Ngọn carbon'];
  x.exec('BEGIN');
  for(let i=0;i<100000;i++){
    const id='sample'+i;
    feed.run(id,id,id,'Tìm '+models[i%4]+' 6-9 triệu',now-i*20000,i<5000?'MUA':'BAN');
  }
  for(let i=0;i<120;i++)item.run('item'+i,models[i%4],7200000);
  x.exec('COMMIT');
  const service=customerNeeds(db,dir);
  const delay=monitorEventLoopDelay({resolution:10});
  try {
    delay.enable();
    const start=performance.now();
    const initial=await service.run('list',{});
    console.log('first',{ms:ms(performance.now()-start),total:initial.total,bytes:Buffer.byteLength(JSON.stringify(initial))});
    await measure('summary',()=>service.run('summary'));
    await measure('counts',()=>service.run('counts'));
    await measure('list',()=>service.run('list'));
    await measure('one post',async i=>{
      feed.run('new'+i,'new'+i,'new'+i,'Tìm Mezz EC9 8 triệu',Date.now(),'MUA');
      await service.run('summary');
    });
    const price=x.prepare('UPDATE items SET price=? WHERE id=?');
    await measure('one price',async i=>{
      price.run(7300000,'item'+i);
      await service.run('counts');
    });
    console.log('main loop ms (resolution 10 ms)',{p95:ms(delay.percentile(95)/1e6),max:ms(delay.max/1e6)});
  } finally {delay.disable();await service.close();}
}
bench().finally(()=>{x.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});}).catch(e=>{console.error(e);process.exitCode=1;});
