import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readOrder, verifyOrder} from '../src/orders.js';
import {Workshop} from '../src/store.js';

const product = {code:'064', name:'Cơ mẫu', photo:'/images/demo.webp', status:'ban'};
const sample = {
  id:27, itemId:'item-demo', itemName:product.name, date:'2026-12-19', amount:4000000, deposit:500000,
  unified:true, cancelledAt:0, notionState:'sent', notionWriteUncertain:0, buyer:'Khách mẫu',
  payment:{
    ref:'o:27', revision:3, ship:30000, delivery:'shipping', method:'cod', receivedAt:0,
    received:500000, left:3530000, expense:50000, contact:'Liên hệ riêng'
  }
};

async function fixture(t) {
  const data = {raw:structuredClone(sample), requests:[]};
  const server = createServer((req,res) => {
    data.requests.push([req.method, req.url]);
    if (data.redirect) {
      res.writeHead(302, {Location:'/redirected'}).end();
      return;
    }
    res.writeHead(data.status || 200, {'Content-Type':data.type || 'application/json; charset=utf-8'});
    res.end(JSON.stringify(data.raw));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  data.url = 'http://127.0.0.1:' + server.address().port;
  return data;
}

test('Chỉ đọc đơn COD, tách cọc và loại thông tin riêng. Cấp lại cùng đơn chỉ có một phiếu.', async t => {
  const source = await fixture(t);
  const order = await readOrder(source.url, '27');
  assert.deepEqual(source.requests, [['GET','/api/sales/order-sync?id=27']]);
  assert.deepEqual(order, {
    id:27, itemId:'item-demo', itemName:'Cơ mẫu', day:'2026-12-19', amount:4000000,
    deposit:500000, shipping:30000, paid:0, due:3530000, revision:3
  });
  const db = new Workshop(':memory:', {products:[product]});
  t.after(() => db.close());
  const first = db.issue(verifyOrder(order, product, 'item-demo'));
  assert.equal(first.receipt.due, 3530000);
  assert.equal(first.receipt.reference, 'RADAR-27');
  const second = db.issue(verifyOrder(await readOrder(source.url,27), product, 'item-demo'));
  assert.equal(second.id, first.id);
  assert.equal(db.records().rows.length, 1);
});

test('Đã thu đủ gồm phí giao và cọc. Bản sửa thanh toán không tự ghi đè phiếu cũ.', async t => {
  const source = await fixture(t);
  const db = new Workshop(':memory:', {products:[product]});
  t.after(() => db.close());
  const pending = await readOrder(source.url, 27);
  db.issue(verifyOrder(pending, product, 'item-demo'));
  Object.assign(source.raw.payment, {receivedAt:1797600000000, received:4030000, left:0, revision:4});
  for (const method of ['ck','tm','cod','unknown']) {
    source.raw.payment.method = method;
    const order = await readOrder(source.url, 27);
    assert.equal(order.paid, 3530000);
    assert.equal(order.due, 0);
    assert.equal(order.revision, 4);
    const payload = verifyOrder(order, product, 'item-demo');
    assert.throws(() => db.issue(payload), {status:409});
    assert.equal(db.records().rows.length, 1);
  }
});

test('Chặn đơn hủy, hoàn tác, chưa rõ, thanh toán sai số, khác mã hoặc cây đổi bù', async t => {
  const source = await fixture(t);
  const changes = [
    {id:28}, {unified:false}, {cancelledAt:1}, {cancelledAt:undefined}, {notionState:'cancelled'},
    {notionState:'undo_queued'}, {notionState:'undo_writing'}, {notionState:'undo_blocked'},
    {notionState:'blocked'}, {notionState:'writing'}, {notionState:'queued'}, {notionState:'none'},
    {notionWriteUncertain:1}, {itemName:''}, {date:'2026-02-30'}, {amount:'4000000'}, {deposit:-1},
    {payment:null}, ...[
      {trade:{value:1000}}, {ref:'o:28'}, {revision:0}, {receivedAt:1}, {delivery:'returned'},
      {method:'unknown'}, {method:'ck'}, {ship:30001}, {received:0}, {received:'500000'}, {left:0}
    ].map(change=>({payment:{...sample.payment,...change}}))
  ];
  for (const change of changes) {
    source.raw = {...sample,...change};
    await assert.rejects(readOrder(source.url, 27), {status:409}, JSON.stringify(change));
  }
});

test('Liên kết cần đúng ID đã xác lập và đúng tên ở cả hai đầu', async t => {
  const source = await fixture(t);
  const order = await readOrder(source.url, 27);
  for (const id of [undefined, null, '', 'item-other', '064']) {
    assert.throws(()=>verifyOrder(order, product, id), {status:409});
  }
  for (const changed of [{name:'Cây mới'}, {itemId:'id-khac'}, {id:'id-khac'}]) {
    assert.throws(()=>verifyOrder(order, {...product,...changed},'item-demo'), {status:409});
  }
  assert.equal(verifyOrder(order, {...product,name:product.name.normalize('NFD')},'item-demo').code,'064');
});

test('Giới hạn nguồn đọc, từ chối chuyển hướng và làm sạch lỗi máy chủ', async t => {
  const source = await fixture(t);
  for (const url of ['https://example.invalid', 'http://127.0.0.1:80@localhost:1234', source.url+'/data', 'http://0.0.0.0:12']) {
    await assert.rejects(readOrder(url,27), {status:400});
  }
  for (const id of ['27/1','27&extra=1', -1,0,1.5,Number.MAX_SAFE_INTEGER+1]) {
    await assert.rejects(readOrder(source.url,id), {status:400});
  }
  assert.deepEqual(source.requests, []);
  source.redirect = true;
  await assert.rejects(readOrder(source.url,27), {status:503});
  assert.equal(source.requests.length,1);
  source.redirect = false;
  source.status = 404;
  source.raw = {error:'Thông tin riêng'};
  await assert.rejects(readOrder(source.url,27), err=>err.status===404&&!err.message.includes('riêng'));
  source.status = 200;
  source.type = 'text/html';
  await assert.rejects(readOrder(source.url,27), {status:502});
  source.type = 'application/json';
  source.raw = 'a'.repeat(65537);
  await assert.rejects(readOrder(source.url,27), {status:502});
});
