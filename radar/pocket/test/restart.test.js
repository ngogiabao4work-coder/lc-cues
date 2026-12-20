import assert from 'node:assert/strict';
import test from 'node:test';
import {randomBytes,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import sharp from 'sharp';
import radar from '../vendor/showroom.cjs';
import {labSubmit,toShowroom} from '../src/lab.js';
import {createShowroom} from '../src/showroom.js';

async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'lc-retry-'));
  const publicDir=join(root,'public');
  const dataDir=join(root,'data');
  const attempts=join(root,'attempts.sqlite');
  let server;
  const connections=new Set();
  async function stop(){
    for(const db of connections)db.close();
    connections.clear();
    await server?.close();
    server=null;
  }
  t.after(async()=>{
    await stop();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  });
  await mkdir(publicDir);
  await writeFile(join(publicDir,'catalog.json'),JSON.stringify({products:[],sold:[]}));
  async function start(){
    const token=randomBytes(32).toString('hex');
    server=radar.createShowroom({publicDir,dataDir,adminToken:token});
    server.server.listen(0,'127.0.0.1');
    await once(server.server,'listening');
    const url='http://127.0.0.1:'+server.server.address().port;
    const client=createShowroom({url,token});
    const inbox=radar.createInbox({LC_SHOWROOM_URL:url,LC_SHOWROOM_ADMIN_TOKEN:token},publicDir);
    return {client,inbox,token};
  }
  function open(){
    const db=new DatabaseSync(attempts);
    connections.add(db);
    return db;
  }
  return {start,stop,open,attempts};
}

test('Ký gửi mất phản hồi, khởi động lại showroom và Pocket, hai cửa sổ vẫn chỉ một phiếu và một ảnh',async t=>{
  const f=await fixture(t);
  const {client,token}=await f.start();
  const jpeg=await sharp({create:{width:32,height:32,channels:3,background:'#f8f3e8'}}).jpeg().toBuffer();
  const photo='data:image/jpeg;base64,'+jpeg.toString('base64');
  const request=()=>toShowroom({key:randomUUID(),consent:true,contact:'Khach-lab-271',
    kind:'trade',intent:'consign',model:'Mau-rieng-031',condition:'unknown',photos:[photo]});
  let original;
  const loseResponse=labSubmit({async submit(input){
    original=await client.submit(input);
    throw Object.assign(Error('Mất phản hồi sau khi lưu'),{status:502});
  }},f.open());
  await assert.rejects(loseResponse(request()),{status:502});
  await f.stop();
  const raw=await readFile(f.attempts);
  for(const secret of ['Khach-lab-271','Mau-rieng-031',photo,token])assert(!raw.includes(secret));
  const next=await f.start();
  assert.notEqual(next.token,token);
  const left=labSubmit(next.client,f.open());
  const right=labSubmit(next.client,f.open());
  const receipts=await Promise.all([left(request()),right(request())]);
  assert(receipts.every(r=>r.id===original.id));
  const result=await next.inbox.handle({action:'list'});
  assert.equal(result.total,1);
  assert.equal(result.items[0].photoCount,1);
  assert.equal(result.items[0].id,original.id);
  assert((await next.inbox.photo(new URLSearchParams({id:original.id,index:'0'}))).length>0);
  await f.stop();
  const cached=labSubmit({submit(){assert.fail('Đã nhận phiếu, không gửi lại ảnh')}},f.open());
  assert.equal((await cached(request())).id,original.id);
});

test('Phiếu mới sau hạn nhận mã mới, nội dung đổi cùng mã bị showroom từ chối',async t=>{
  const f=await fixture(t);
  const {client}=await f.start();
  const db=f.open();
  const send=labSubmit(client,db);
  const input=toShowroom({key:randomUUID(),consent:true,contact:'Khách thử',kind:'find',codes:[],need:'Tìm mẫu A'});
  const first=await send(input);
  await assert.rejects(send({...input,message:'Mẫu B'}),{status:409});
  assert.equal((await client.list()).total,1);
  const revised=await send({...input,message:'Mẫu B',requestId:randomUUID()});
  assert.notEqual(first.id,revised.id);
  db.exec('UPDATE attempts SET expires=0');
  const next=await send({...input,requestId:randomUUID()});
  assert.notEqual(first.id,next.id);
  assert.equal((await client.list()).total,3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n,1);
});
