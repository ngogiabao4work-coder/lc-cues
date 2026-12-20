import {test} from 'node:test';
import assert from 'node:assert/strict';
import {request,Server} from 'node:http';
import QRCode from 'qrcode';
import {createPocket} from '../src/http.js';

const options={demo:true,file:':memory:',catalog:{products:[]},port:0};
const wifi={...options,host:'0.0.0.0',lanAddress:'192.168.1.23'};

// Both the desktop and simulated phone connect only through ephemeral loopback sockets.
// Keep the advertised Host and Origin headers to exercise the normal request checks.
async function start(t,config=wifi){
  const listen=Server.prototype.listen;
  const addresses=[];
  const mock=t.mock.method(Server.prototype,'listen',function(port,address,ready){
    addresses.push(address);
    return listen.call(this,0,'127.0.0.1',ready);
  });
  const encode = QRCode.toDataURL;
  t.mock.method(QRCode, 'toDataURL', async (url,options) => {
    const qr = await encode(url,options);
    encoded.set(qr,url);
    return qr;
  });
  const shop=createPocket(config);
  t.after(()=>shop.close());
  const {base,entry}=await shop.listen();
  mock.mock.restore();
  assert.deepEqual(addresses,config.lanAddress?['127.0.0.1',config.lanAddress]:['127.0.0.1']);
  return {shop,base,entry,desktop:new URL(entry).origin};
}

function call(origin,path,body,cookie=''){
  const {host,port}=new URL(origin);
  const headers={host,origin,cookie,'Content-Type':'application/json'};
  const method=body===undefined?'GET':'POST';
  return new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,headers,method},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>{
        const type=res.headers['content-type'];
        const data=Buffer.concat(chunks);
        const payload=type.includes('json')?JSON.parse(data.toString()):data;
        const cookie=res.headers['set-cookie']?.[0].split(';')[0];
        resolve({status:res.statusCode,payload,cookie,headers:res.headers});
      });
    });
    req.on('error',reject);
    req.end(JSON.stringify(body));
  });
}

function login(origin,link){
  return call(origin,'/api/login',{key:new URL(link).hash.split('/').at(-1)});
}

const encoded = new Map();
async function scan(desktop,cookie){
  const result=await call(desktop,'/api/pair',{},cookie);
  assert.equal(result.status,200);
  const link=encoded.get(result.payload.qr);
  assert.ok(link);
  return link;
}

test('Wi-Fi chỉ nhận bản thử trong bộ nhớ và địa chỉ IPv4 nội bộ',()=>{
  for(const config of [{demo:false},{file:''},{lanAddress:'8.8.8.8'},{lanAddress:'10.invalid'}]){
    assert.throws(()=>createPocket({...wifi,...config}),/Wi-Fi/);
  }
});

test('Đóng cổng máy tính khi không thể mở cổng Wi-Fi',async t=>{
  const listen=Server.prototype.listen;
  let desktop;
  t.mock.method(Server.prototype,'listen',function(port,address,ready){
    if(address==='127.0.0.1'){
      desktop=this;
      return listen.call(this,0,address,ready);
    }
    throw Object.assign(new Error('Cổng đã được dùng.'),{code:'EADDRINUSE'});
  });
  const shop=createPocket(wifi);
  t.after(()=>shop.close());
  await assert.rejects(shop.listen(),{code:'EADDRINUSE'});
  assert.equal(desktop.listening,false);
  await shop.close();
});

test('Mã chủ cửa hàng và QR iPhone chỉ dùng một lần, đúng thiết bị',async t=>{
  const {desktop,entry,base}=await start(t);
  assert.equal((await call(desktop,'/api/connection')).status,401);
  assert.equal((await login(base,entry)).status,401);
  const pc=await login(desktop,entry);
  assert.equal(pc.status,200);
  assert.deepEqual((await call(desktop,'/api/connection',undefined,pc.cookie)).payload,{base});
  const guest=await call(desktop,'/api/connection?guest=1',undefined,pc.cookie);
  assert.equal(encoded.get(guest.payload.qr),base+'/#gui');
  assert.equal((await call(base,'/api/inbox',undefined,pc.cookie)).status,401);
  const old=await scan(desktop,pc.cookie);
  const link=await scan(desktop,pc.cookie);
  assert.equal(new URL(link).origin,base);
  assert.match(new URL(link).hash,/^#login\/[\w-]{32}$/);
  assert.equal((await login(base,old)).status,401);
  assert.equal((await login(desktop,link)).status,401);
  const attempts=await Promise.all([login(base,link),login(base,link)]);
  assert.deepEqual(attempts.map(a=>a.status).sort(),[200,401]);
  const phone=attempts.find(a=>a.status===200);
  assert.match(phone.headers['set-cookie'][0],/Max-Age=43200; HttpOnly; SameSite=Strict; Path=\//);
  const mobile=(path,body)=>call(base,path,body,phone.cookie);
  const context=(await mobile('/api/context')).payload;
  assert.ok(context.owner&&context.demo&&context.wifi&&!context.local);
  assert.equal((await call(desktop,'/api/inbox',undefined,phone.cookie)).status,401);
  assert.equal((await mobile('/api/pair',{})).status,403);
  assert.equal((await mobile('/api/connection')).status,403);
  const manifest=(await mobile('/pocket.webmanifest')).payload;
  assert.equal(manifest.start_url,'/#pocket');
  assert.equal((await mobile(new URL(manifest.start_url,base).pathname)).status,200);
  for(const {src} of manifest.icons)assert.equal((await mobile(src)).status,200);
  for(const path of ['/fit.js','/voice.js'])assert.equal((await mobile(path)).status,200);
  const lead={key:'lead-on-phone-001',name:'An',note:'Tìm ngọn'};
  const created=await mobile('/api/quick',lead);
  assert.equal(created.status,200);
  assert.deepEqual((await mobile('/api/quick',lead)).payload,created.payload);
  const {rows}=(await call(desktop,'/api/inbox',undefined,pc.cookie)).payload;
  assert.deepEqual(rows.map(row=>row.id),[created.payload.id]);
  await mobile('/api/logout',{});
  assert.equal((await mobile('/api/inbox')).status,401);
  const unused=await scan(desktop,pc.cookie);
  await call(desktop,'/api/logout',{},pc.cookie);
  assert.equal((await login(base,unused)).status,401);
});

test('Enter thay mã cũ, mã hết hạn sau 5 phút và đóng máy chủ được nhiều lần',async t=>{
  const {desktop,entry,shop}=await start(t,options);
  const again=shop.entry();
  assert.equal((await login(desktop,entry)).status,401);
  const {cookie}=await login(desktop,again);
  assert.deepEqual((await call(desktop,'/api/connection',undefined,cookie)).payload,{base:desktop});
  assert.equal((await call(desktop,'/api/pair',{},cookie)).status,403);
  const expired=shop.entry();
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+300_001);
  assert.equal((await login(desktop,expired)).status,401);
  assert.equal((await call(desktop,'/api/context',undefined,cookie)).payload.owner,true);
  await Promise.all([shop.close(),shop.close()]);
  assert.throws(()=>shop.entry());
});
