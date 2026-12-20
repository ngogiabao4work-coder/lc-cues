'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {RequestStore} = require('../src/showroom/store');
const {listing} = require('../src/showroom/signals');
const {requestFields} = require('../src/showroom/validation');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'showroom-demand-'));
  const available = new Map(['001','002'].map(code=>[code,listing({
    code, name:'Chuôi Peri PS05',type:'Chuôi',brand:'Peri',displayPrice:5_000_000
  })]));
  const references = new Map([['003',{type:'Chuôi',brand:'Peri',name:'Peri PS05'}]]);
  let snapshot = {available,references};
  let now = Date.now();
  const store = new RequestStore(dir,()=>snapshot,()=>++now);
  t.after(()=>{
    store.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const submit = (contact,message,extra={}) => {
    const requestId = randomUUID();
    const data = requestFields({kind:'hunt',requestId,contact,message,consent:true,...extra});
    return store.create(requestId,data,[],[]).body;
  };
  return {store, submit, offline:()=>{ snapshot=null; },
    summary:()=>store.transaction((at,items)=>store.stats(items).overview)};
}

test('Đếm theo liên hệ, đối chiếu kho thực, loại cây đang giữ và không trộn lượt theo dõi vào hàng cần tìm', t=>{
  const {store,submit,summary} = fixture(t);
  submit('test-a','Tìm chuôi Peri PS05 tối đa 4 triệu');
  submit('TEST-A','chuoi peri ps 05',{budget:4_500_000});
  const match = submit('test-b','Chuôi Peri PS05',{budget:6_000_000});
  submit('test-c','Báo khi giảm giá #001, #002',{kind:'alert'});
  submit('test-d','Đã chọn',{kind:'hold',code:'001'});
  submit('test-e','Chuôi Peri PS05',{kind:'inquiry'});
  const report = summary();
  assert.equal(summary(),report);
  assert.equal(report.count,3);
  assert.equal(report.waiting,1);
  const group = report.topics.find(g=>g.dimension==='model' && g.label==='PS05');
  assert.equal(group.count,3);
  assert.equal(group.waiting,1);
  assert.equal(group.minBudget,4_000_000);
  assert.equal(group.maxBudget,6_000_000);
  assert.deepEqual(group.codes,['002']);
  assert.equal(group.examples.length,3);
  assert.equal(report.topics.filter(g=>g.dimension==='code').length,2);
  assert.equal(report.topics.find(g=>g.dimension==='brand').label,'Peri');
  assert.equal(report.topics.find(g=>g.dimension==='type').label,'Chuôi');
  assert.doesNotMatch(JSON.stringify(report),/test-[a-z]|Báo khi/i);
  submit('test-f','Giữ',{kind:'hold',code:'002'});
  assert.equal(summary().waiting,2);
  store.track(match.token,true);
  assert.equal(summary().waiting,1);
  assert.equal(summary().count,2);
});

test('Săn cây tương tự từ trang đã bán, bỏ qua tiêu chí mơ hồ và không kết luận thiếu khi kho lỗi',t=>{
  const {submit,summary,offline} = fixture(t);
  submit('test-a','Mình tìm cây tương tự #003',{code:'003'});
  submit('test-b','Mình chưa biết muốn mua gì');
  submit('test-c','Ngọn Mezz WX700');
  const report = summary();
  assert.equal(report.count,3);
  assert.equal(report.waiting,1);
  assert.equal(report.topics.find(g=>g.dimension==='model').label,'WX700');
  assert.deepEqual(report.topics.find(g=>g.label==='#003').codes,['001','002']);
  offline();
  assert.equal(summary().hasCatalog,false);
  assert.equal(summary().waiting,0);
  assert(summary().topics.every(g=>g.codes.length===0));
});
