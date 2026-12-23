'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createShowroom } = require('../src/showroom/server');
const legacyRequest = require('./showroom-legacy-fixture');
const { RequestStore } = require('../src/showroom/store');
const { catalogReader } = require('../src/showroom/public');
const { listing } = require('../src/showroom/signals');

const cue = (code, displayPrice, extra={}) => ({
  status:'ban', code, displayPrice, name:'Chuôi Peri PS05', brand:'Peri', type:'Chuôi',
  photos:[{src:'a.webp'}, {src:'b.webp'}], ...extra
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'lc-test-signals-'));
  const publicDir = path.join(root,'public');
  const dataDir = path.join(root,'data');
  const adminToken = randomBytes(32).toString('hex');
  let time = Date.parse('2026-10-10T02:00:00Z');
  let origin, service;
  await fs.mkdir(publicDir);
  async function publish(products, sold=[]) {
    time += 100;
    const stage = path.join(root,'catalog.tmp');
    await fs.writeFile(stage, JSON.stringify({products,sold}));
    await fs.rename(stage, path.join(publicDir,'catalog.json'));
    return time;
  }

  async function start() {
    if (service) await service.close();
    service = createShowroom({publicDir, dataDir, adminToken, now:()=>time});
    service.server.listen(0,'127.0.0.1');
    await once(service.server, 'listening');
    origin = 'http://127.0.0.1:' + service.server.address().port;
  }
  async function api(route, {token, body, status=200}={}) {
    const response = await fetch(origin + '/api/showroom/' + route, {
      method:body ? 'POST' : 'GET', body:body && JSON.stringify(body),
      headers:{'Content-Type':'application/json', ...token && {Authorization:'Bearer ' + token}}
    });
    const data = await response.json();
    assert.equal(response.status, status, route + ' ' + (data.error || ''));
    return data;
  }

  const submit = (kind, fields={}) => {
    const body = {kind, requestId:randomUUID(), contact:'demo@example.test', name:'Người thử', consent:true, ...fields};
    if (kind === 'hold') return legacyRequest(dataDir, publicDir, ()=>time, body);
    return api('requests',{status:201,body});
  };
  await publish([]);
  await start();
  const store = new RequestStore(dataDir, catalogReader(publicDir), ()=>time);
  t.after(async () => {
    store.close();
    await service.close();
    await fs.rm(root,{recursive:true,force:true});
  });
  return {
    publish, start, submit, api, advance:ms=>{time+=ms;},
    history(code='064',status=200) {
      if (status === 200) return structuredClone(store.history(code));
      assert.throws(()=>store.history(code),{status});
    },
    detail:row=>api('admin/requests/'+row.id,{token:adminToken}),
    list:()=>api('admin/requests',{token:adminToken}),
    track:row=>api('track',{token:row.token}),
    cancel:row=>api('cancel',{token:row.token,body:{}})
  };
}

test('Giá web theo từng mã, đổi bìa, khởi động lại và ngừng công khai giá', async t => {
  const {publish,history,start,api} = await fixture(t);
  const extra = {cost:732211, webPrice:888822, customerName:'PRIVATE'};
  const first = await publish([cue('064',3900000,extra),cue('068',5400000)]);
  assert.deepEqual(await history(),{points:[{at:first,price:3900000}]});
  await publish([cue('064',3900000,{photos:cue('064').photos.reverse()}),cue('068',5400000)]);
  await start();
  assert.deepEqual(await history(),{points:[{at:first,price:3900000}]});
  const second = await publish([cue('064',3800000),cue('068',5400000)]);
  assert.deepEqual(await history(),{points:[{at:first,price:3900000},{at:second,price:3800000}]});
  assert.deepEqual(await history('068'),{points:[{at:first,price:5400000}]});
  await publish([cue('064',null,extra)]);
  assert.deepEqual(await history(),{points:[]});
  await history('068',404);
  await api('history?code=064',{status:404});
  const third = await publish([cue('064',2200000)]);
  assert.deepEqual(await history(),{points:[{at:third,price:2200000}]});
});

test('Đổi chủng loại, thay bộ ảnh, ẩn hoặc bán thì xóa giá cũ, kho hỏng tạm thời vẫn giữ', async t => {
  const {publish,history} = await fixture(t);
  const first = await publish([cue('064',2200000)]);
  await history();
  await publish([cue('064',2000000),cue('064',3200000)]);
  await history('064',503);
  await publish([cue('064',2200000)]);
  assert.deepEqual(await history(),{points:[{at:first,price:2200000}]});
  const another = await publish([cue('064',1400000,{name:'Chuôi Mezz'})]);
  assert.deepEqual(await history(),{points:[{at:another,price:1400000}]});
  const changed = await publish([cue('064',1350000,{name:'Chuôi Mezz',photos:[{src:'c'}]})]);
  assert.deepEqual(await history(),{points:[{at:changed,price:1350000}]});
  await publish([cue('064',1350000,{hidden:true})]);
  await history('064',404);
  const back = await publish([cue('064',1350000,{name:'Chuôi Mezz',photos:[{src:'c'}]})]);
  assert.deepEqual(await history(),{points:[{at:back,price:1350000}]});
  await publish([],[{code:'064'}]);
  await history('064',404);
});

test('Giới hạn 30 điểm và 90 ngày. Giữ độc lập cùng bộ ảnh, ngừng nhận tin và đổi mã', async t => {
  const {publish,history,submit,track,cancel,detail,advance} = await fixture(t);
  for (let i=0; i<32; i++) {
    await publish([cue('064',3100000-i),cue('068',4900000)]);
    await history();
  }
  const points = (await history()).points;
  assert.equal(points.length,30);
  assert.equal(points[0].price,3099998);
  const alert = await submit('alert',{message:'Báo khi giảm giá các mã #064, #068'});
  assert.equal((await track(alert)).matches,undefined);
  const hold = await submit('hold',{code:'064'});
  const available = await submit('alert',{code:'064',message:'Báo khi có thể giữ lại cây này.'});
  await publish([cue('064',2100000),cue('068',5100000)]);
  assert.equal((await track(alert)).matches,undefined);
  assert.equal((await track(available)).matches,undefined);
  await cancel(hold);
  const publicRow = await track(alert);
  assert.deepEqual(publicRow.matches,[{code:'064',reason:'Giá đã giảm so với lúc bạn đăng ký.'}]);
  assert.doesNotMatch(JSON.stringify(publicRow),/demo@|Người thử|2100000/);
  assert.deepEqual((await detail(alert)).matches,publicRow.matches);
  assert.match((await track(available)).matches[0].reason,/hết lượt giữ/);
  await cancel(available);
  assert.equal((await track(available)).matches,undefined);
  await publish([cue('064',1200000,{name:'Mẫu khác'})]);
  assert.equal((await track(alert)).matches,undefined);
  advance(91*86400000);
  assert.deepEqual(await history(),{points:[]});
});

test('Săn cơ chỉ gợi ý hàng mới đúng nhu cầu, còn trống và trong ngân sách', async t => {
  const {publish,submit,track,cancel,detail,start} = await fixture(t);
  const stock = [cue('001',3300000)];
  await publish(stock);
  const hunt = await submit('hunt',{message:'muốn tìm chuôi Peri PS05',budget:4500000});
  await start();
  assert.equal((await track(hunt)).matches,undefined);
  stock.push(cue('002',5000000),cue('003',3000000,{name:'Peri PS09'}),cue('004',null),cue('005',4000000));
  await publish(stock);
  const hold = await submit('hold',{code:'005'});
  assert.equal((await track(hunt)).matches,undefined);
  await cancel(hold);
  const matches = (await track(hunt)).matches;
  assert.deepEqual(matches.map(m=>m.code),['005']);
  assert.deepEqual((await detail(hunt)).matches,matches);
  await cancel(hunt);
  assert.equal((await track(hunt)).matches,undefined);
});
test('Săn cây tương tự từ trang đã bán vẫn nhớ dòng cơ khi mã cũ rời catalog', async t => {
  const {publish,submit,track} = await fixture(t);
  await publish([],[{code:'064',name:'Chuôi Peri PS05',type:'Chuôi'}]);
  const hunt = await submit('hunt',{code:'064',message:'Mình tìm cây tương tự #064'});
  await publish([cue('064',1700000,{name:'Mezz EC9',brand:'Mezz'}),cue('078',3300000)]);
  assert.deepEqual((await track(hunt)).matches.map(m=>m.code),['078']);
});

test('Khóa riêng từng cây giữ lịch sử qua đổi ảnh và tránh gán sai khi dùng lại mã', async t => {
  const {publish,history,submit,track,start} = await fixture(t);
  const unitKey = 'a'.repeat(32);
  const first = await publish([cue('064',3500000,{unitKey})]);
  const alert = await submit('alert',{code:'064',message:'Báo giảm giá'});
  const updated = {unitKey,photos:[{src:'new.webp'}],name:'Chuôi đã bổ sung thông số'};
  const second = await publish([cue('064',3300000,updated)]);
  await start();
  assert.deepEqual((await history()).points,[{at:first,price:3500000},{at:second,price:3300000}]);
  assert.equal((await track(alert)).matches[0].code,'064');
  const third = await publish([cue('064',3000000,{...updated,unitKey:'b'.repeat(32)})]);
  assert.deepEqual((await history()).points,[{at:third,price:3000000}]);
  assert.equal((await track(alert)).matches,undefined);
  for (const invalid of [unitKey.toUpperCase(), unitKey + '1', [unitKey], 'x'.repeat(32), null]) {
    const row = listing(cue('064',3000000,{unitKey:invalid}));
    assert.equal(row.unitKey,undefined);
    assert.equal(row.identity,listing(cue('064',3000000)).identity);
  }
});

test('Từ chối yêu cầu không thể báo và hoàn tác toàn bộ khi một trong nhiều mã không hợp lệ', async t => {
  const {publish,submit,api,list,cancel,track} = await fixture(t);
  const reject = (status,fields) => api('requests',{status,body:{
    kind:'alert', requestId:randomUUID(), contact:'demo@example.test',consent:true, ...fields
  }});
  const p = cue('064',3000000);
  await publish([p,cue('068',null)]);
  assert.match((await reject(400,{message:'Báo khi giảm giá'})).error,/mã/);
  assert.match((await reject(409,{message:'Giảm giá #064, #077'})).error,/#077/);
  assert.match((await reject(409,{message:'Giảm giá #064, #068',budget:3500000})).error,/#068/);
  await publish([p,p]);
  assert.match((await reject(503,{code:'064',message:'Báo giảm giá'})).error,/Kho/);
  assert.equal((await list()).total,0);
  await publish([p,cue('068',null)]);
  const hold = await submit('hold',{code:'068'});
  const waiting = await submit('alert',{code:'068',message:'Báo khi có thể giữ lại cây này.'});
  await cancel(hold);
  assert.match((await reject(409,{code:'068',message:'Báo khi có thể giữ lại cây này.'})).error,/hết lượt giữ/);
  assert.match((await track(waiting)).matches[0].reason,/hết lượt giữ/);
  assert.equal((await list()).total,2);
});

test('Đối chiếu toàn bộ mốc giá và khóa cây khi đăng ký theo dõi, thử lại giữ biên nhận', async t => {
  const {publish,api,list,track,submit,cancel} = await fixture(t);
  const a = {code:'064',unitKey:'a'.repeat(32),displayPrice:3000000};
  const b = {code:'068',unitKey:'b'.repeat(32),displayPrice:4400000};
  const products = [a,b].map(item => cue(item.code,item.displayPrice,item));
  await publish(products);
  const request = {kind:'alert',requestId:randomUUID(),contact:'demo-test',consent:true,
    message:'Báo khi giảm giá các mã #064, #068',expectedTargets:[a,b]};
  const reject = (status, expectedTargets) => api('requests',{status,body:{...request,expectedTargets}});
  await reject(400,[a]);
  await reject(400,[a,a]);
  await reject(400,[a,{...b,unitKey:'oops'}]);
  await reject(400,[a,{...b,displayPrice:'4400000'}]);
  assert.match((await reject(409,[a,{...b,unitKey:a.unitKey}])).error,/#068.*đổi cây/);
  assert.match((await reject(409,[a,{...b,displayPrice:4200000}])).error,/#068.*thay đổi/);
  assert.equal((await list()).total,0);
  const first = await api('requests',{status:201,body:request});
  products[1].displayPrice = 4000000;
  await publish(products);
  const retry = await api('requests',{body:request});
  assert.equal(retry.token,first.token);
  assert.deepEqual((await track(first)).matches.map(m=>m.unitKey),[b.unitKey]);
  const hold = await submit('hold',{code:a.code});
  const waiting = {...request,requestId:randomUUID(),code:a.code,message:'Báo khi có thể giữ lại cây này.'};
  await api('requests',{status:409,body:{...waiting,expectedTargets:[{...a,unitKey:b.unitKey}]}});
  const alert = await api('requests',{status:201,body:{...waiting,expectedTargets:[a]}});
  await cancel(hold);
  assert.equal((await track(alert)).matches[0].unitKey,a.unitKey);
  assert.equal((await list()).total,3);
});

test('Yêu cầu theo ngân sách khi giá chưa công khai chờ đúng số tiền', async t => {
  const {publish,submit,track} = await fixture(t);
  await publish([cue('064',null)]);
  const alert = await submit('alert',{code:'064',message:'Tìm chuôi PS05',budget:3000000});
  assert.equal((await track(alert)).matches,undefined);
  await publish([cue('064',3300000)]);
  assert.equal((await track(alert)).matches,undefined);
  await publish([cue('064',3000000)]);
  assert.match((await track(alert)).matches[0].reason,/ngân sách/);
});
