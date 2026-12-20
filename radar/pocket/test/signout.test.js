import {test} from 'node:test';
import assert from 'node:assert/strict';
import {request,Server} from 'node:http';
import QRCode from 'qrcode';
import {createPocket} from '../src/http.js';

// Use the advertised host in the request, but direct both sockets exclusively to localhost.
function send(origin,route,cookie='',body){
  const {host,port}=new URL(origin);
  const headers={host,origin,cookie,'Content-Type':'application/json'};
  const method=body===undefined?'GET':'POST';
  return new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,headers,method,path:'/api/'+route},res=>{
      let json='';
      res.setEncoding('utf8');
      res.on('data',chunk=>json+=chunk);
      res.on('error',reject);
      res.on('end',()=>resolve({
        status:res.statusCode,body:JSON.parse(json),cookie:res.headers['set-cookie']?.[0].split(';')[0]
      }));
    });
    req.on('error',reject);
    req.end(JSON.stringify(body));
  });
}

async function setup(t){
  const listen=Server.prototype.listen;
  t.mock.method(Server.prototype,'listen',function(port,address,ready){
    return listen.call(this,0,'127.0.0.1',ready);
  });
  // Real QR decoding is already covered in lan.test.js.
  t.mock.method(QRCode,'toDataURL',async link=>link);
  const shop=createPocket({demo:true,file:':memory:',catalog:{products:[]},host:'0.0.0.0',lanAddress:'192.168.1.23'});
  t.after(()=>shop.close());
  const {entry,base}=await shop.listen();
  const desktop=new URL(entry).origin;
  async function login(url,cookie){
    return send(new URL(url).origin,'login',cookie,{key:url.split('/').at(-1)});
  }
  const owner=(await login(entry)).cookie;
  async function pair(pc=owner){
    const r=await send(desktop,'pair',pc,{});
    assert.equal(r.status,200);
    return r.body.qr;
  }
  async function connect(pc){
    const result=await login(await pair(pc));
    assert.equal(result.status,200);
    return result.cookie;
  }
  return {shop,desktop,base,owner,login,pair,connect};
}

test('Đăng xuất trên máy tính thu hồi các điện thoại và mã chờ của phiên đó',async t=>{
  const {shop,desktop,base,owner,login,pair,connect}=await setup(t);
  const other=(await login(shop.entry())).cookie;
  const unrelated=await connect(other);
  const one=await connect(),two=await connect();
  const unused=await pair();
  assert.equal((await send(desktop,'logout',owner,{})).status,200);
  assert.equal((await login(unused)).status,401);
  assert.equal((await send(base,'context',one)).body.owner,false);
  assert.equal((await send(base,'inbox',two)).status,401);
  assert.equal((await send(base,'inbox',unrelated)).status,200);
  assert.equal((await send(desktop,'inbox',other)).status,200);
});

test('Điện thoại chỉ đăng xuất chính nó, các thiết bị khác và mã chờ vẫn dùng được',async t=>{
  const {desktop,base,owner,login,pair,connect}=await setup(t);
  const one=await connect(),two=await connect();
  const unused=await pair();
  await send(base,'logout',one,{});
  assert.equal((await send(base,'inbox',one)).status,401);
  assert.equal((await send(base,'inbox',two)).status,200);
  assert.equal((await send(desktop,'inbox',owner)).status,200);
  assert.equal((await login(unused)).status,200);
});

test('Enter chỉ cấp mã, đăng nhập lại thành công mới thay phiên và thu hồi quyền cũ',async t=>{
  const {shop,desktop,base,owner,login,pair,connect}=await setup(t);
  const phone=await connect();
  const unused=await pair();
  const old=shop.entry(),next=shop.entry();
  assert.equal((await login(old,owner)).status,401);
  assert.equal((await send(base,'inbox',phone)).status,200);
  const replacement=await login(next,owner);
  assert.equal(replacement.status,200);
  assert.equal((await send(desktop,'inbox',owner)).status,401);
  assert.equal((await send(base,'inbox',phone)).status,401);
  assert.equal((await login(unused)).status,401);
  const fresh=await connect(replacement.cookie);
  assert.equal((await send(base,'inbox',fresh)).status,200);
});

test('Phiên và mã điện thoại hết hiệu lực cùng máy tính kể cả khi vừa quét',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {base,login,pair,connect}=await setup(t);
  now+=12*3600000-1000;
  const phone=await connect();
  const pending=await pair();
  assert.equal((await send(base,'inbox',phone)).status,200);
  now+=1000;
  assert.equal((await send(base,'inbox',phone)).status,401);
  assert.equal((await login(pending)).status,401);
});
