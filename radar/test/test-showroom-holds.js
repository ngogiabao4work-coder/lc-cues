'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const {RequestStore} = require('../src/showroom/store');
const {listing} = require('../src/showroom/signals');
const {requestFields} = require('../src/showroom/validation');

const first = 'a'.repeat(32);
const second = 'b'.repeat(32);
const conflict = {status:409};

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lc-hold-'));
  let now = Date.now();
  let store, snapshot;
  function stock(changes={}) {
    const item = listing({code:'007',name:'Cây thử',unitKey:first,displayPrice:3_000_000,...changes});
    snapshot = {available:new Map([[item.code,item]])};
  }
  function start() {
    store?.close();
    store = new RequestStore(dir,()=>snapshot,()=>++now);
  }
  function hold(data={}) {
    const requestId = data.requestId || randomUUID();
    const input = requestFields({kind:'hold',code:'007',consent:true,contact:'mẫu',requestId,...data});
    return store.create(requestId,input,[],[]).body;
  }
  stock();
  start();
  t.after(()=>{
    store.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  return {stock,start,hold,get store(){ return store; }};
}

test('Giữ theo đúng cây và giá trên trang đang mở, gửi lại giữ nguyên biên nhận',t=>{
  const f = fixture(t);
  assert.throws(()=>f.hold({expectedUnit:second}),conflict);
  assert.throws(()=>f.hold({expectedPrice:2_500_000}),conflict);
  assert.throws(()=>f.hold({expectedPrice:null}),conflict);
  assert.throws(()=>f.hold({expectedPrice:'123'}),{status:400});
  assert.throws(()=>f.hold({expectedUnit:'007'}),{status:400});
  const input = {requestId:randomUUID(),expectedPrice:3_000_000,expectedUnit:first};
  const row = f.hold(input);
  f.stock({displayPrice:4_000_000,name:'Tên sửa',photos:[{src:'new.webp'}]});
  f.start();
  assert.deepEqual(f.hold(input),row);
  assert.throws(()=>f.hold({...input,expectedPrice:4_000_000}),conflict);
  assert.equal(f.store.update(row.id,{status:'confirmed'}).status,'confirmed');
  assert.deepEqual(f.store.status().held,['007']);
});

test('Hộp thư đối chiếu giá lúc giữ dù đã đổi giá, sửa tên hoặc thay cây sau khởi động',t=>{
  const f = fixture(t);
  const row = f.hold();
  const original = {name:'Cây thử',price:3_000_000};
  f.stock({displayPrice:4_000_000,name:'Tên đã sửa'});
  f.start();
  const seen = {...original,state:'same',currentPrice:4_000_000};
  assert.deepEqual(f.store.detail(row.id).hold,seen);
  assert.deepEqual(f.store.update(row.id,{status:'confirmed'}).hold,seen);
  assert.equal(f.store.track(row.token).hold,undefined);
  f.stock({unitKey:second});
  assert.deepEqual(f.store.detail(row.id).hold,{...original,state:'replaced'});
  f.store.update(row.id,{status:'cancelled'});
  f.store.remove(row.id);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM holdReceipts').get().n,0);
});

test('Không ghép lịch sử giá cây mới vào trang cây cũ đang mở',t=>{
  const f = fixture(t);
  const points = f.store.history('007',first).points;
  assert.equal(points[0].price,3_000_000);
  f.stock({unitKey:second,displayPrice:5_000_000});
  assert.throws(()=>f.store.history('007',first),conflict);
  assert.equal(f.store.history('007',second).points[0].price,5_000_000);
});

test('Đổi cây cùng mã khi đang duyệt và khi đợi cập nhật sau bán',t=>{
  const f = fixture(t);
  const pending = f.hold();
  f.store.update(pending.id,{status:'reviewing'});
  f.stock({unitKey:second});
  f.start();
  assert.throws(()=>f.store.update(pending.id,{status:'confirmed'}),conflict);
  assert.equal(f.store.track(pending.token).status,'expired');
  const other = f.hold();
  f.store.update(other.id,{status:'completed'});
  f.stock({unitKey:second,displayPrice:5_000_000,photos:[{src:'other.jpg'}]});
  assert.deepEqual(f.store.status().held,['007']);
  f.stock({unitKey:first});
  f.start();
  assert.deepEqual(f.store.status().held,[]);
  assert.equal(f.hold().status,'new');
});

test('Lượt giao cũ vẫn tra được và hoàn tất độc lập với cây mới cùng mã',t=>{
  const f = fixture(t);
  const old = f.hold();
  f.store.update(old.id,{status:'confirmed'});
  f.store.update(old.id,{status:'shipping'});
  f.stock({unitKey:second});
  f.start();
  assert.deepEqual(f.store.status().held,[]);
  const next = f.hold();
  assert.equal(f.store.track(old.token).status,'shipping');
  assert.equal(f.store.update(old.id,{status:'completed'}).status,'completed');
  assert.equal(f.store.track(next.token).status,'new');
  f.store.track(next.token,true);
  assert.deepEqual(f.store.status().held,[]);
});

test('Dữ liệu cũ không có khóa cây: thay ảnh chưa đủ để nhả hoặc xác nhận chỗ',t=>{
  const f = fixture(t);
  f.stock({unitKey:undefined});
  const row = f.hold();
  f.stock({unitKey:undefined,displayPrice:4_000_000,photos:[{src:'changed.jpg'}]});
  assert.deepEqual(f.store.status().held,['007']);
  assert.throws(()=>f.store.update(row.id,{status:'confirmed'}),conflict);
  f.store.update(row.id,{status:'cancelled'});
  assert.deepEqual(f.store.status().held,[]);
});

test('Nâng SQLite cũ từ dấu nhận diện đã lưu trước khi đổi cây và nạp lại nhiều lần',t=>{
  const f = fixture(t);
  const row = f.hold();
  f.store.db.exec(`
    DROP INDEX oneHold;
    ALTER TABLE requests DROP COLUMN holdUnit;
    ALTER TABLE awaitingCatalog DROP COLUMN holdUnit;
    CREATE UNIQUE INDEX oneHold ON requests(code) WHERE kind='hold' AND status='new';
  `);
  f.stock({unitKey:second});
  f.start();
  f.start();
  assert.equal(f.store.track(row.token).status,'expired');
  assert.equal(f.hold().status,'new');
});
