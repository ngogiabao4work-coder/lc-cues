'use strict';
// v5.32.2: lượt ký gửi chưa tới suất đổi sang hàng nhà; Chrome bị đóng giữa phiên thì mở lại
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-5322-'));
const {DB}=require('../src/db');
const {PostEngine,AccountRunner}=require('../src/poster');
function setup(t){
  const db=new DB(':memory:'),poster=new PostEngine(db,{recover:false});
  clearInterval(poster.timer);
  t.after(()=>db.db.close());
  db.saveSettings({driveRoot:'',postAuto:false,postGroupDayMax:3});
  return {db,poster,store:poster.store,x:db.db};
}
test('ownSubstitute chọn món hàng nhà tới hạn đúng nhóm, bỏ món ký gửi, món acc khác và cặp đã có trong phiên',t=>{
  const {db,store,x}=setup(t);
  const list=store.saveList({name:'L',groups:[{url:'https://www.facebook.com/groups/s1'},{url:'https://www.facebook.com/groups/s2'}]});
  db.upsertItems([{id:'i1',name:'i1',status:'Còn hàng',price:1500000},{id:'i2',name:'i2',status:'Còn hàng',price:1500000},{id:'i3',name:'i3',status:'Còn hàng',price:1500000}]);
  const base={acc:'ba',active:true,groupMode:'list',lists:[list],timeMode:'auto',captions:{ba:'Mẫu'}};
  const kg=store.saveJob({...base,title:'KG',kind:'kygui',srcDir:'Ký Gửi/A/B',price:2000000});
  const a=store.saveJob({...base,title:'A',itemId:'i1'});
  const b=store.saveJob({...base,title:'B',itemId:'i2'});
  store.saveJob({...base,title:'Khác',itemId:'i3',acc:'gb',captions:{gb:'Mẫu'}});
  // A đăng vào s1 8 giờ trước: qua khoảng nghỉ nhóm nhưng chưa đủ giờ đăng lại → B tới hạn
  x.prepare("INSERT INTO plog (runId,jobId,acc,gid,url,name,status,msg,text,t) VALUES (0,?,?,?,?,?,?,?,?,?)").run(a,'ba','s1','','','ok','','',Date.now()-8*3600e3);
  const own=store.ownSubstitute('ba','s1');
  assert.equal(own.j.id,b); assert.equal(own.g.gid,'s1');
  assert.notEqual(own.j.id,kg);
  assert.equal(store.ownSubstitute('ba','s1',new Set([b+'|s1'])),null);
  assert.equal(store.ownSubstitute('er','s1'),null);
});
test('launch lấy lại tab khi tab đăng bị đóng, mở lại Chrome khi trình duyệt đã chết',async t=>{
  const {db,store}=setup(t);
  const runner=new AccountRunner({db,store},{id:'ba',name:'Bá Long'});
  const closed={isClosed:()=>true}, live={isClosed:()=>false};
  runner.ctx={pages:()=>[closed,live],newPage:async()=>{throw new Error('x');}};
  runner.page=null;
  await runner.launch();
  assert.equal(runner.page,live);
  // Trình duyệt đã chết: không lấy được tab → bỏ ctx cũ để lần sau mở Chrome mới (không chạy tiếp với page = null)
  let closedCtx=0;
  runner.ctx={pages:()=>[],newPage:async()=>{throw new Error('Target closed');},close:async()=>{closedCtx++;}};
  runner.page=closed;
  // Giả lập Chrome mới để kiểm thử cả trên máy đã có trình duyệt mà không mở hồ sơ thật.
  const {chromium}=require('playwright-core');
  const replacement={pages:()=>[live],on(){}};
  const launch=t.mock.method(chromium,'launchPersistentContext',async()=>replacement);
  t.mock.method(runner,'placeWindow',async()=>{});
  await runner.launch();
  assert.equal(closedCtx,1);
  assert.equal(launch.mock.callCount(),1);
  assert.equal(runner.ctx,replacement);
  assert.equal(runner.page,live);
});
