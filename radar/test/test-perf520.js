'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { DatabaseSync }=require('node:sqlite');
const {lagMeter}=require('../src/lag');

test('chẩn đoán chỉ giữ 60 giây, giới hạn mẫu, bỏ nội dung nhập và SQL',t=>{
  let at=10000;
  const m=lagMeter(()=>at), x=new DatabaseSync(':memory:');
  t.after(()=>{m.close();x.close()});
  const restore=m.observe(x);
  x.function('pauseTest',()=>{ const end=performance.now()+22; while(performance.now()<end){} return 1; });
  m.job('poster.tick',10);
  at+=61000;
  for(let i=0;i<500;i++)m.api('/api/post/state',i);
  m.job('private',222);
  assert.equal(x.prepare("SELECT pauseTest() AS value, 'private'").get().value,1);
  assert.throws(()=>x.prepare('not valid'));
  const s=m.snapshot([{name:'private',tab:'private',at,ms:80},{name:'tab',tab:'post',ms:12,at,text:'private'},{name:'key',at:2,ms:23}]);
  assert.equal(s.api.length,360);
  assert.equal(s.sql.length,1);
  assert.equal(s.job.length,1);
  assert.equal(s.ui.length,2);
  assert.equal(s.ui[1].tab,'post');
  const menu=['home','stock','who'];
  assert.deepEqual(m.snapshot(menu.map(tab=>({name:'tab',tab,at,ms:5}))).ui.map(row=>row.tab),menu);
  assert.doesNotMatch(JSON.stringify(s),/private|SELECT|pauseTest/);
  restore();
});

const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'radar-perf-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
process.env.LCR_DB='';
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const { DB }=require('../src/db');
test('dọn theo lô không bỏ sót, giữ nhãn, không xoá bài mới hoặc chạy chồng',async t=>{
  const db=new DB(':memory:'),x=db.db;
  t.after(()=>x.close());
  db.saveSettings({cleanDays:30,junkDays:3});
  const put=x.prepare('INSERT INTO posts(id,source,intent,status,capturedAt,dupOf) VALUES(?,?,?,?,?,?)');
  for(let i=0;i<600;i++)put.run('t'+i,'rule','OFF','',1,null);
  put.run('a','em_sua','OFF','',1,null);
  put.run('b','rule','OFF','saved',1,null);
  put.run('c','rule','BAN','',1,'a');
  put.run('d','rule','BAN','',1,null);
  put.run('e','rule','SKIP','',Date.now(),null);
  let steps=0;
  const a=db.cleanupAsync(false,async()=>{
    if(++steps===1)put.run('f','rule','OFF','',1,null);
    assert.equal(x.isTransaction,false);
  });
  assert.deepEqual(await Promise.all([a,db.cleanupAsync()]),[601,601]);
  assert.ok(steps>=3);
  assert.deepEqual(x.prepare('SELECT id FROM posts ORDER BY id').all().map(r=>r.id),['a','b','d','e','f']);
  assert.equal(db.cleanup(),0);
  assert.equal(db.cleanup(true),1);
});

function fixture(t,file=':memory:'){
  const db=new DB(file),x=db.db;
  const engine=new (require('../src/poster').PostEngine)(db,{recover:false});
  clearInterval(engine.timer);
  new (require('../src/sales').SalesStore)(db,new (require('../src/drive').DriveLink)(db));
  t.after(()=>x.close());
  db.saveSettings({driveRoot:'',postAuto:false});
  const revisions=new (require('../src/perf').ViewRevisions)(x);
  return {db,x,engine,revisions};
}
test('lượt nhìn lại cập nhật Radar, không tính lại thống kê nếu chỉ thay số lần xem',t=>{
  const {x,revisions:r}=fixture(t);
  x.exec("INSERT INTO posts(id,link) VALUES('demo','test')");
  let n=0;
  const get=()=>r.market('x',()=>++n);
  const old=r.postsVer;
  assert.equal(get(),1);
  x.exec("UPDATE posts SET seen=seen+1,groupsSeen='[]',link=link");
  assert.notEqual(old,r.postsVer);
  assert.equal(get(),1);
  for(const change of ["link='new'","status='xoa'","intent='BAN'","price=1","text='new'"]) {
    const before=n;
    x.exec("UPDATE posts SET seen=seen+1,"+change);
    assert.equal(get(),before+1);
  }
});
test('đổi tiến độ giữ danh sách tối đa 8 giây, đổi giá hoặc bán phải tính lại ngay',t=>{
  const {x,db,engine,revisions}=fixture(t);
  db.upsertItems([{id:'demo',name:'Mẫu thử',status:'Còn hàng',price:1230000}]);
  engine.store.saveJob({title:'Bài thử',itemId:'demo',acc:'ba',captions:{ba:'Giá {giá}'}});
  let at=Date.now();
  const read=require('../src/post-state').stateReader(engine,()=>0,revisions,()=>at);
  const get=()=>read(null,new URL('http://localhost/api/post/state?v=1'));
  const a=get();
  engine.runner('ba').phase='Mới';
  const b=get();
  assert.equal(a.jobs,b.jobs);
  assert.equal(b.accs.find(r=>r.id==='ba').phase,'Mới');
  at+=8001;
  assert.notEqual(get().jobs,a.jobs);
  x.exec('UPDATE items SET price=2340000');
  assert.equal(get().jobs[0].item.price,2340000);
  x.exec("UPDATE items SET status='Đã bán'");
  assert.equal(get().jobs[0].item,null);
  assert.ok(get().jobs[0].manualIssue);
});

test('việc nền chờ có giới hạn, phân biệt thời gian đang chờ và đã hoàn tất',async t=>{
  const {whenQuiet,jobTiming}=require('../src/perf');
  let at=1000,starts=0;
  const m=lagMeter(()=>at);
  t.after(()=>m.close());
  const timing=jobTiming(()=>{},()=>at,m);
  const p=timing.timed('inventory.pulse',async()=>{});
  m.touch();
  const later=(fn,ms)=>{at+=ms;fn();return {};};
  whenQuiet(m.active,()=>starts++,750,later);
  assert.equal(at,1750);
  assert.equal(starts,1);
  assert.deepEqual(m.snapshot().inProgress,[{name:'inventory.pulse',elapsed:750}]);
  await p;
  assert.deepEqual(m.snapshot().inProgress,[]);
  whenQuiet(m.active,()=>starts++,8000,later);
  assert.ok(at<3200);
  assert.equal(starts,2);
});

const {marketReader,compute}=require('../src/market-reader');
test('một luồng chỉ đọc, kết quả trùng đường cũ, bỏ lần tính cũ, tự giải phóng',async t=>{
  const {x,db,revisions:r}=fixture(t,path.join(dir,'reports.db'));
  const {Worker}=require('node:worker_threads');
  let starts=0,messages=0;
  const reader=marketReader(db,r,{idleMs:120,spawn(file){
    ++starts;
    const w=new Worker(require.resolve('../src/market-reader'),{workerData:{marketFile:file}});
    w.on('message',()=>{
      if (++messages===1) x.exec("UPDATE posts SET intent='BAN'");
    });
    return w;
  }});
  try {
    x.prepare("INSERT INTO posts(id,own,intent,text,capturedAt) VALUES('demo',0,'MUA','mẫu thử',?)").run(Date.now());
    const first=reader.read('skip');
    assert.equal(reader.read('skip'),first);
    assert.equal((await first).stats.total,0);
    assert.equal(messages,2);
    for (const [name,args] of Object.entries({trend:[7],stats:[7],market2:[{days:7,zone:'tong'}],skip:[]})) {
      const old=compute(db,name,args);
      assert.equal(JSON.stringify(await reader.read(name,args)),JSON.stringify(old));
    }
    assert.equal(starts,1);
    assert.equal(reader.running,true);
    await new Promise(resolve=>setTimeout(resolve,250));
    assert.equal(reader.running,false);
  } finally {await reader.close();}
});
test('lỗi khởi tạo chỉ thử một lần, giữ kết quả đọc trực tiếp',async t=>{
  const {db,revisions:r}=fixture(t,path.join(dir,'failure.db'));
  let calls=0;
  const reader=marketReader(db,r,{spawn(){calls++;throw Error('lỗi thử')}});
  try {
    for(const kind of ['skip','trend']) assert.equal(JSON.stringify(await reader.read(kind)),JSON.stringify(compute(db,kind,[])));
    assert.equal(calls,1);
  } finally {await reader.close();}
});

test('mở lại trong lúc ghi ngắn, trả thời gian chờ SQLite về mặc định sau khởi tạo',async()=>{
  const {Worker}=require('node:worker_threads'),{once}=require('node:events');
  const file=path.join(dir,'busy.db');
  const initial=new DB(file);
  const timeout=initial.db.prepare('PRAGMA busy_timeout').get().timeout;
  initial.db.close();
  const writer=new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    const x=new (require('node:sqlite').DatabaseSync)(workerData);
    x.exec('BEGIN IMMEDIATE');
    parentPort.postMessage('locked');
    setTimeout(()=>{x.exec('COMMIT');x.close();},120);
  `,{eval:true,workerData:file});
  try {
    await once(writer,'message');
    const next=new DB(file);
    try { assert.equal(next.db.prepare('PRAGMA busy_timeout').get().timeout,timeout); }
    finally { next.db.close(); }
  } finally {await writer.terminate();}
});
