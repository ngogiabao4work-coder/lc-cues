'use strict';
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const tmp = fs.realpathSync(os.tmpdir());
const data=fs.mkdtempSync(path.join(tmp,'lc436-test-'));
process.env.LCR_DATA_DIR=data;
process.env.LCR_TEST='1';
const { DB }=require('../src/db');
const { PostEngine }=require('../src/poster');
const { DatabaseSync }=require('node:sqlite');
const versioned=['/api/posts?status=new&days=3','/api/post/calendar','/api/post/state','/api/post/waiting'];
after(()=>{if(path.dirname(fs.realpathSync(data))===tmp)fs.rmSync(data,{recursive:true,force:true});});

function seed(db) {
  const engine = new PostEngine(db,{recover:false});
  clearInterval(engine.timer);
  const st=engine.store;
  db.saveSettings({postDailyTarget:35,postAuto:false,driveRoot:'', notionToken:'', aiOn:false});
  const list=st.saveList({name:'Danh sách thử',groups:Array.from({length:24},(_,i)=>({url:'https://www.facebook.com/groups/test'+i}))});
  for(const [id,acc] of [['A','ba'],['B','gb'],['C','er']]){
    db.upsertItems([{id,name:'Ngọn '+id,status:'Còn hàng',price:1500000}]);
    st.saveJob({title:'Ngọn '+id,itemId:id,active:true,acc,captions:{[acc]:'Ngọn thử'},groupMode:'list',lists:[list],timeMode:'auto'});
  }
  db.db.prepare("INSERT INTO ppost (jobId,itemId,gid,acc,status,postedAt,link) VALUES (1,'A','test2','ba','cho_duyet',?,'')").run(Date.now()-3600e3);
  db.db.prepare("INSERT INTO plog(jobId,acc,gid,status,t) VALUES (2,'gb','test3','ok',?)").run(Date.now()-1800e3);
  st.setGstate('er','test4','blocked',24);
  return engine;
}

function fixed(fn) {
  const Clock=Date, random=Math.random, at=Clock.parse('2026-12-09T09:15:00+07:00');
  let state=189321;
  global.Date=class extends Clock {
    constructor(...args){super(...(args.length?args:[at]));}
    static now(){return at;}
  };
  Math.random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
  try{return fn();}finally{global.Date=Clock;Math.random=random;}
}

test('xếp các phiên theo đúng thứ tự, giờ và nhóm của đường đọc SQLite cũ',()=>{
  const variant=process.env.LCR_436_BASELINE;
  const old=variant?require(path.join(variant,'src/poster')).PostEngine:PostEngine;
  const source=process.env.LCR_436_COPY_DB;
  function run(Engine, legacy) {
    const file=source?path.join(data,legacy?'legacy.db':'optimized.db'):':memory:';
    if(source) fs.copyFileSync(source,file);
    const db = new DB(file);
    let engine;
    try {
      engine=source?new Engine(db,{recover:false}):seed(db);
      clearInterval(engine.timer);
      if(!source&&legacy&&variant) engine = new Engine(db,{recover:false});
      clearInterval(engine.timer);
      if(legacy&&!variant) engine.store.withPlanContext=fn=>fn();
      const report=engine.replan(undefined,{fresh:true});
      const initial=db.db.prepare('SELECT * FROM pplan ORDER BY id').all();
      const again=engine.replan(undefined,{fresh:false});
      const kept=db.db.prepare('SELECT * FROM pplan ORDER BY id').all();
      return {report,initial,again,kept};
    } finally { db.db.close(); }
  }
  const current=fixed(()=>run(PostEngine,false));
  const previous=fixed(()=>run(old,true));
  assert.ok(current.initial.some(p=>JSON.parse(p.tasks||'[]').length>0));
  assert.deepEqual(current,previous);
});

test('gom 10 lần báo lịch bẩn trong một kỳ và xếp lại thủ công ngay',()=>{
  const db=new DB(':memory:');
  try {
    fixed(()=>{
      const engine=seed(db), now=Date.now();
      let calls=0;
      const replan=engine.replan.bind(engine);
      engine.replan=(...params)=>{calls++;return replan(...params)};
      for(let i=0;i<10;i++)engine.markReplan();
      assert.equal(engine.flushReplan(now),true);
      assert.equal(calls,1);
      for(let i=0;i<10;i++)engine.markReplan();
      assert.equal(engine.flushReplan(now+119999),false);
      assert.equal(calls,1);
      assert.equal(engine.flushReplan(now+120000),true);
      assert.equal(calls,2);
      engine.markReplan();
      engine.replan(undefined,{fresh:true});
      assert.equal(calls,3);
      assert.equal(engine.flushReplan(now+240000),false);
      assert.equal(calls,3);
    });
  } finally { db.db.close(); }
});

test('Radar khớp bài xa phiên kế tiếp thì đợi tới kỳ xếp gộp',()=>{
  const db=new DB(':memory:');
  try {
    fixed(()=>{
      const engine=seed(db), now=Date.now();
      engine.markReplan(undefined,{radar:true});
      assert.equal(engine.flushReplan(now),false);
      assert.equal(engine.flushReplan(now+119999),false);
      assert.equal(engine.flushReplan(now+120000),true);
    });
  } finally {db.db.close();}
});

async function startApp(t) {
  const dir=fs.mkdtempSync(path.join(data,'http-'));
  const db=new DB(path.join(dir,'radar.db'));
  seed(db);
  db.db.close();
  const socket=net.createServer();
  socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const base='http://127.0.0.1:'+port;
  const entry=[
    "const {server,db}=require('./server');",
    "server.on('listening',()=>process.send('ready'));",
    "process.on('message',kind=>{",
    "if(kind==='insert')db.db.prepare(\"INSERT INTO posts(id,link,author,intent,own,capturedAt,status) VALUES('v436','https://www.facebook.com/example','Khách mẫu','MUA',0,?,'')\").run(Date.now());",
    "if(kind==='plan')db.db.prepare(\"INSERT INTO prun(jobId,acc,slot,kind,status,createdAt) VALUES(1,'ba','v436','ngay','xong',?)\").run(Date.now());",
    "if(kind==='wait')db.db.prepare(\"UPDATE items SET status='Đã bán' WHERE id='A'\").run();",
    "process.send('changed');});"
  ].join('\n');
  const proc=spawn(process.execPath,['-e',entry],{cwd:path.join(__dirname,'..'),windowsHide:true,
    env:{...process.env,PORT:String(port),LCR_DB:'',LCR_DATA_DIR:dir,LCR_HEADLESS:'1'},
    stdio:['ignore','ignore','inherit','ipc']});
  t.after(async()=>{
    if(proc.exitCode!==null)return;
    const exit=once(proc,'exit');
    await fetch(base+'/api/quit',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1800)}).catch(()=>{});
    let timer;
    await Promise.race([exit,new Promise(r=>{timer=setTimeout(r,2000);})]);clearTimeout(timer);
    if(proc.exitCode===null){proc.kill();await exit;}
  });
  assert.equal((await once(proc,'message',{signal:AbortSignal.timeout(12000)}))[0],'ready');
  const request=async(u,body)=>{
    const r=await fetch(base+u,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    assert.equal(r.status,200,u);
    return r.json();
  };
  const modify=async(kind)=>{const response=once(proc,'message',{signal:AbortSignal.timeout(5000)});proc.send(kind);await response;};
  return {request,modify,dir};
}
const version=(url,v)=>url+(url.includes('?')?'&':'?')+'v='+v;

test('bốn route trả same đúng bộ lọc và tải lại sau thay đổi SQLite',async t=>{
  const {request,modify}=await startApp(t);
  // Khởi tạo giới hạn tài khoản trước khi chụp phiên bản danh sách chờ.
  await request('/api/post/state');
  const a=await Promise.all(versioned.map(u=>request(u)));
  const state=a[2];
  assert.deepEqual(await request('/api/post/badges'),{
    newBuyers:state.newBuyers, busy:state.accs.some(account=>account.busy)
  });
  for(let i=0;i<versioned.length;i++){
    assert.ok(Number.isSafeInteger(a[i].v),versioned[i]);
    assert.deepEqual(await request(version(versioned[i],a[i].v)),{same:true,v:a[i].v});
  }
  assert.equal((await request(version(versioned[0]+'&region=HCM',a[0].v))).same,undefined);
  await modify('insert');
  let posts=await request(version(versioned[0],a[0].v));
  assert.ok(posts.rows.some(p=>p.id==='v436'));
  await request('/api/posts/status',{ids:['v436'],status:'xoa'});
  posts=await request(version(versioned[0],posts.v));
  assert.ok(posts.rows.every(p=>p.id!=='v436'));
  await modify('plan');
  assert.notEqual((await request(version(versioned[1],a[1].v))).v,a[1].v);
  assert.notEqual((await request(version(versioned[2],a[2].v))).v,a[2].v);
  await modify('wait');
  const waiting=await request(version(versioned[3],a[3].v));
  assert.ok(waiting.rows.every(p=>p.id!=='A'));
  const {lag}=await request('/api/status');
  assert.deepEqual(Object.keys(lag).sort(),['max','p50','p99']);
});

test('hai lượt bấm Xếp lại liên tiếp đều tạo phiên ngay',async t=>{
  const {request,dir}=await startApp(t);
  const ids=()=>{
    const db=new DatabaseSync(path.join(dir,'radar.db'),{readOnly:true});
    try{return db.prepare("SELECT id FROM pplan WHERE status='cho'").all().map(p=>p.id);}finally{db.close();}
  };
  await request('/api/post/replan',{});
  const first=ids();
  assert.ok(first.length>0);
  await request('/api/post/replan',{});
  const second=ids();
  assert.ok(second.length>0&&!second.some(id=>first.includes(id)));
});

test('Số trên menu khớp danh sách bình luận, bỏ bài đã xử lý và giữ trần 5.000',()=>{
  const db=new DB(':memory:');
  try {
    const now=Date.now();
    db.db.prepare('INSERT INTO posts(id,text,capturedAt,status) VALUES(?,?,?,?)').run('p','Mẫu',now,'');
    const add=db.db.prepare('INSERT INTO comments(id,postId,kind,capturedAt,status) VALUES(?,?,?,?,?)');
    add.run('1','p','MUA',now,'');
    add.run('2','p','MUA',now,'xong');
    add.run('3','p','MUA',now-4*86400e3,'');
    add.run('4','p','KHAC',now,'');
    const count=()=>db.commentQuery({totalOnly:true}).total;
    assert.equal(count(),db.commentQuery().total);
    assert.equal(count(),1);
    db.db.exec("UPDATE posts SET status='xong'");
    assert.equal(count(),0);
    db.db.exec("UPDATE posts SET status=''");
    for(let i=5;i<=5010;i++) add.run(String(i),'p','MUA',now,'');
    assert.equal(count(),5000);
  } finally {db.db.close();}
});
