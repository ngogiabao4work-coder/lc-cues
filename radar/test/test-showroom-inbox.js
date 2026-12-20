'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const sharp = require('sharp');
const { createInbox, createDesktopInbox } = require('../src/showroom-inbox');
const { createShowroom } = require('../src/showroom/server');

async function serve(server) {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:' + server.address().port;
}
const secret = randomBytes(32).toString('base64url');
const inboxAt = url => createInbox({LC_SHOWROOM_URL:url,LC_SHOWROOM_ADMIN_TOKEN:secret});

test('Hộp thư Windows sau cập nhật chỉ nạp một lần khi dùng, tới đúng dịch vụ', async t => {
  let reads = 0;
  const key = randomBytes(32).toString('hex');
  const read = async () => ++reads === 1 ? '' : key;
  const fetches = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    fetches.push([url, options.headers.Authorization === 'Bearer ' + key]);
    return Response.json({total:0});
  });
  for (const env of [{PORT:'8888'}, {LCR_DATA_DIR:'demo'}, {LCR_TEST:'1'}, {NODE_TEST_CONTEXT:'child'},
    {LC_SHOWROOM_URL:'https://other.invalid'}, {LC_SHOWROOM_ADMIN_TOKEN:secret}]) {
    const isolated = createDesktopInbox(env, undefined, 'win32', read);
    await assert.rejects(isolated.handle({action:'stats'}), {http:503});
  }
  await assert.rejects(createDesktopInbox({}, undefined, 'linux', read).handle({action:'stats'}), {http:503});
  const inbox = createDesktopInbox({}, undefined, 'win32', read);
  assert.equal(reads, 0);
  await assert.rejects(inbox.handle({action:'stats'}), {http:503});
  await Promise.all([inbox.handle({action:'stats'}), inbox.handle({action:'list'})]);
  assert.equal(reads, 2);
  assert.deepEqual(fetches, [
    ['https://showroom.lccues.com/api/showroom/admin/stats', true],
    ['https://showroom.lccues.com/api/showroom/admin/requests?', true]
  ]);
});

test('Hộp thư chỉ kết nối HTTPS hay máy cục bộ, chặn chuyển hướng và khóa sai', async t => {
  for (const url of ['', 'http://test.invalid','https://test.invalid/x','https://user@example.org']) {
    await assert.rejects(inboxAt(url).handle({action:'list'}),{http:503});
  }
  let sent = 0;
  const server = createServer((req,res) => {
    sent++;
    if (req.url.endsWith('stats')) res.writeHead(302,{Location:'/other'});
    else res.writeHead(401);
    res.end(secret);
  });
  const inbox = inboxAt(await serve(server));
  t.after(()=>server.close());
  await assert.rejects(inbox.handle({action:'stats'}),e=>e.http===502 && !e.message.includes(secret));
  await assert.rejects(inbox.handle({action:'list'}),e=>e.http===401 && !e.message.includes(secret));
  await assert.rejects(inbox.handle({action:'detail',id:'../stats'}),{http:400});
  await assert.rejects(inbox.handle({action:'update',id:randomUUID(),status:'confirmed'}),{http:400});
  await assert.rejects(inbox.handle({action:'list',limit:500}),{http:400});
  assert.equal(sent,2);
});

test('Đối chiếu bản dựng với máy chủ theo từng cây, giá và tên chỉ khi bấm xem',async t=>{
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'inbox-sync-'));
  const publicDir = path.join(temp,'public');
  const local = path.join(temp,'preview');
  for (const dir of [publicDir,local]) fs.mkdirSync(dir);
  const cue = {code:'004',name:'Mẫu',status:'ban',displayPrice:2000000,unitKey:'a'.repeat(32)};
  const publish = (dir,products) => fs.writeFileSync(path.join(dir,'catalog.json'),JSON.stringify({products}));
  publish(publicDir,[cue,{...cue,code:'002'}]);
  const service = createShowroom({publicDir,dataDir:path.join(temp,'private'),adminToken:secret});
  t.after(async () => {
    await service.close();
    fs.rmSync(temp,{recursive:true,force:true});
  });
  const url = await serve(service.server);
  assert.equal((await fetch(url+'/api/showroom/admin/catalog')).status,401);
  const inbox = createInbox({LC_SHOWROOM_URL:url,LC_SHOWROOM_ADMIN_TOKEN:secret},local);
  const compare = () => inbox.handle({action:'compare'});
  await assert.rejects(compare(),{http:503});
  publish(local,[cue,{...cue,code:'002'}]);
  assert.deepEqual(await compare(),{local:2,remote:2,rows:[]});
  publish(local,[{...cue,unitKey:'b'.repeat(32),name:'Mẫu mới',displayPrice:null},{...cue,code:'009'}]);
  const result = await compare();
  assert.deepEqual(result.rows.map(r=>[r.code,...r.reasons]),[
    ['002','Chỉ có trên máy chủ'],['004','Khác cây','Khác giá','Khác tên'],['009','Chỉ có trên máy']
  ]);
  assert.equal(result.rows[1].remote.price,2000000);
  assert.equal(result.rows[1].local.price,null);
  assert(!JSON.stringify(result).includes(cue.unitKey));
  publish(publicDir,[cue,cue]);
  await assert.rejects(compare(),{http:503});
});

test('Từ yêu cầu và ảnh đến Radar, cập nhật đồng thời, khách tra lại', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'inbox-'));
  const publicDir = path.join(temp,'public');
  fs.mkdirSync(publicDir);
  fs.writeFileSync(path.join(publicDir,'catalog.json'),JSON.stringify({products:[{code:'007',status:'ban'}]}));
  const service = createShowroom({publicDir,dataDir:path.join(temp,'private'),adminToken:secret});
  t.after(async () => {
    await service.close();
    fs.rmSync(temp,{recursive:true,force:true});
  });
  const url = await serve(service.server);
  const inbox = inboxAt(url);
  const pic = await sharp({create:{width:20,height:20,channels:3,background:'#156492'}}).jpeg().toBuffer();
  const result = await fetch(url+'/api/showroom/requests',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({requestId:randomUUID(),kind:'hunt',message:'Tìm cơ',name:'Tân',
      code:'007',consent:true,contact:'demo',photos:['data:image/jpeg;base64,'+pic.toString('base64')]})
  });
  assert.equal(result.status,201);
  const {id,token} = await result.json();
  const list = await inbox.handle({action:'list',kind:'hunt',status:'active',code:'007',q:'tan'});
  assert.equal(list.total,1);
  assert.equal(list.items[0].photoCount,1);
  assert(!JSON.stringify(list).includes(token));
  assert(!JSON.stringify(list).includes(secret));
  const bytes = await inbox.photo(new URLSearchParams({id,index:'0'}));
  assert.equal((await sharp(bytes).metadata()).format,'jpeg');
  const {updatedAt} = await inbox.handle({action:'detail',id});
  const stats = await inbox.handle({action:'stats'});
  assert.equal(stats.demand[0].code,'007');
  const patch = {action:'update',id,status:'confirmed',reply:'Đã tiếp nhận',updatedAt};
  const changed = await inbox.handle(patch);
  assert(changed.updatedAt > updatedAt);
  await assert.rejects(inbox.handle(patch),{http:409});
  const tracked = await fetch(url+'/api/showroom/track',{headers:{Authorization:'Bearer '+token}});
  assert.equal((await tracked.json()).reply,patch.reply);
});
