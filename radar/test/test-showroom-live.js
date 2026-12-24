'use strict';
// Showroom đọc kho từ web đang chạy, tính hạn mức theo từng khách, báo số yêu cầu mới về Trang chủ.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createShowroom } = require('../src/showroom/server');
const { liveCatalog } = require('../src/showroom/live-catalog');
const { waitingCount } = require('../src/showroom-inbox');

const catalog = (...codes) => JSON.stringify({products:codes.map(code => ({code,status:'ban'})),sold:[]});
// Đóng máy chủ thử rồi mới xoá thư mục: Windows không cho xoá file SQLite đang mở.
const temp = (t, close = () => {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'showroom-live-'));
  t.after(async () => { await close(); fs.rmSync(dir,{recursive:true,force:true}); });
  return dir;
};
const codes = snapshot => [...snapshot.available.keys()];

test('Kho đọc từ web, không đổi thì không tải lại, lỗi mạng hoặc dữ liệu hỏng thì giữ bản trước', async t => {
  t.mock.method(console,'error',() => {});
  let body = catalog('001'), status = 200;
  const asked = [];
  const live = liveCatalog({url:'https://web.test/catalog.json',dir:path.join(temp(t),'live'),get:async (_,options) => {
    asked.push(options.headers['If-None-Match']);
    if (status === 200 && options.headers['If-None-Match'] === '"' + body.length + '"') return new Response(null,{status:304});
    return new Response(body,{status,headers:{etag:'"' + body.length + '"'}});
  }});
  t.after(() => live.stop());
  await live.refresh();
  const first = live.read();
  assert.deepEqual(codes(first),['001']);
  await live.refresh();
  assert.equal(live.read(),first,'cùng nội dung thì cùng một bản đọc');
  assert.deepEqual(asked,[undefined,'"' + body.length + '"']);
  body = catalog('001','002');
  await live.refresh();
  assert.deepEqual(codes(live.read()),['001','002']);
  for (const [text,code] of [['<html>',200],['{"products":1}',200],['',503]]) {
    [body,status] = [text,code];
    await live.refresh();
    assert.deepEqual(codes(live.read()),['001','002']);
  }
});

async function server(t, options = {}) {
  let service;
  const dir = temp(t,() => service.close()), publicDir = path.join(dir,'public');
  fs.mkdirSync(publicDir);
  fs.writeFileSync(path.join(publicDir,'catalog.json'),catalog('009'));
  service = createShowroom({publicDir,dataDir:path.join(dir,'private'),adminToken:'a'.repeat(40),...options});
  service.server.listen(0,'127.0.0.1');
  await once(service.server,'listening');
  const base = 'http://127.0.0.1:' + service.server.address().port + '/api/showroom';
  const send = visitor => fetch(base + '/requests',{method:'POST',headers:{'Content-Type':'application/json',...(visitor && {'X-LC-Visitor':visitor})},
    body:JSON.stringify({requestId:randomUUID(),kind:'hunt',message:'Tìm cơ',name:'Khách',consent:true,contact:'demo ' + randomUUID()})}).then(r => r.status);
  return {service,send,admin:async () => (await (await fetch(base + '/admin/catalog',{headers:{Authorization:'Bearer ' + 'a'.repeat(40)}})).json()).products.map(p => p.code)};
}

test('Máy chủ dùng kho trên web, web chưa đọc được thì dùng bản đi kèm', async t => {
  t.mock.method(console,'error',() => {});
  let up = false;
  const {service,admin} = await server(t,{catalogUrl:'https://web.test/catalog.json',
    get:async () => { if (!up) throw Error('mất mạng'); return new Response(catalog('001','002')); }});
  await service.live.refresh();
  assert.deepEqual(await admin(),['009']);
  up = true;
  await service.live.refresh();
  assert.deepEqual(await admin(),['001','002']);
});

test('Một khách gửi quá nhiều không chặn khách khác đi chung đường chuyển của web', async t => {
  const {send} = await server(t);
  for (let i = 0; i < 20; i++) assert.equal(await send('203.0.113.5'),201);
  assert.equal(await send('203.0.113.5'),429);
  assert.equal(await send('203.0.113.6'),201);
  assert.equal(await send('2001:db8::7'),201);
  // Dòng địa chỉ sai thì tính như không có, không mở thêm hạn mức.
  for (let i = 0; i < 20; i++) assert.equal(await send(i % 2 ? 'khong-phai-ip' : ''),201);
  assert.equal(await send('linh tinh'),429);
});

test('Trang chuyển của web gửi kèm địa chỉ khách', () => {
  const php = fs.readFileSync(path.join(__dirname,'../src/web/template/lc-showroom.php'),'utf8');
  assert.match(php,/'X-LC-Visitor: ' \. \(\$_SERVER\['REMOTE_ADDR'\] \?\? ''\)/);
});

test('Số yêu cầu mới trả ngay, hỏi lại ở nền, chưa cấu hình thì im lặng', async () => {
  let at = 1e12, calls = 0, reply = async () => ({byStatus:{new:3,reviewing:5}});
  const count = waitingCount(async ({action}) => { assert.equal(action,'stats'); calls++; return reply(); },() => at);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  assert.equal(count(),0);
  await settle();
  assert.deepEqual([count(),calls],[3,1]);
  at += 6*60000;
  reply = async () => { throw Error('mất mạng'); };
  assert.equal(count(),3);
  await settle();
  assert.deepEqual([count(),calls],[0,2]);
  at += 30*60000;
  count(); await settle();
  assert.equal(calls,2);
  at += 31*60000;
  count(); await settle();
  assert.equal(calls,3);
});
