'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const root = fs.realpathSync(os.tmpdir());
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(root,'lc-update-'));
test.after(() => {
  if (path.dirname(fs.realpathSync(dir)) === root) fs.rmSync(dir, {recursive:true, force:true});
});
const { DB } = require('../src/db');
const { PostEngine, dayKey } = require('../src/poster');
const { createAppExit } = require('../src/app-exit');

async function until(condition) {
  for (let i=0; i<200; i++) {
    if (condition()) return;
    await sleep(10);
  }
  assert.fail('Hết thời gian chờ ' + condition);
}

function fixture(t) {
  const file = path.join(dir, Math.random().toString(36).slice(2)+'.db');
  const sent = [];
  function boot() {
    const db = new DB(file);
    const e = new PostEngine(db, {recover:false});
    clearInterval(e.timer);
    const st = e.store, x = st.x;
    t.after(() => { if (x.isOpen) x.close(); });
    const exits = [];
    let clock = Date.now();
    const exit = createAppExit({poster:e, db, shutdown:code=>exits.push(code), version:'test', now:()=>clock});
    function poll() { clock+=500; exit.poll(); }
    const ba = e.runner('ba'), gb = e.runner('gb');
    for (const r of [ba,gb]) {
      r.launch = async () => {};
      r.postOne = async (j,g,{runId,dry}) => {
        assert.ok(g.url);
        sent.push([r.acc.id, runId, g.gid]);
        return {status:dry?'thu':'ok'};
      };
      r.gapBetween = async () => {};
    }
    return {db,e,x,st,ba,gb,exit,poll,exits,sent,boot};
  }
  const f = boot();
  const {db,x,st} = f;
  db.saveSettings({postAuto:true,postShuffle:false,postSkipDead:false,postWindow:['00:00','23:59']});
  db.upsertItems([{id:'stock',name:'Món thử',price:8000000,status:'Còn hàng'}], {replace:true});
  const gids = ['a','b','c'].map(s=>'test-'+s);
  const list = st.saveList({name:'Test', groups:gids.map(gid=>({gid,name:gid,url:'https://www.facebook.com/groups/'+gid}))});
  function job(acc='ba') {
    return st.job(st.saveJob({itemId:'stock', title:'Món thử', acc, captions:{[acc]:'Caption riêng'},
      lists:[list], groupMode:'list', timeMode:'auto'}));
  }
  function run(j,kind='ngay') {
    const id = Number(x.prepare("INSERT INTO prun(jobId,acc,kind,status,createdAt) VALUES(?,?,?,'cho',?)")
      .run(j.id,j.acc,kind,Date.now()).lastInsertRowid);
    return {kind:'run',id};
  }
  function plan(j) {
    const id = Number(x.prepare("INSERT INTO pplan(acc,day,at,size,status,tasks) VALUES(?,?,?,3,'cho',?)")
      .run(j.acc,dayKey(Date.now()),Date.now(),JSON.stringify(gids.map(gid=>({jobId:j.id,gid})))).lastInsertRowid);
    return {kind:'plan',id};
  }
  return {...f,job,run,plan,gids};
}

test('đang gửi thì đợi kết quả, bỏ qua thời gian chờ khi cập nhật, mở lại giữ đúng giờ và hàng đợi hai tài khoản',async t=>{
  const f=fixture(t), {x,ba,gb,exit,poll,sent,exits} = f;
  const j=f.job(), run=f.run(j,'lich'), next=f.run(j,'thu'), other=f.run(f.job('gb'),'thu');
  const deadline=Date.now()+9*60e3;
  let finish;
  ba.postOne=async (j,g,{runId})=>{
    sent.push(['ba',runId,g.gid]);
    return new Promise(resolve=>{finish=resolve;});
  };
  ba.gapBetween=(i,total,label,halted,snapshot)=>ba.waitGap(deadline,i+1,total,label,halted,snapshot);
  ba.enqueue(run);
  await until(()=>finish);
  ba.enqueue(next);
  gb.queue.push(other);
  exit.request('restart','test');
  poll();
  assert.deepEqual(exits,[]);
  assert.equal(exit.state().queued,2);
  assert.equal(exit.state().parked,0);
  finish({status:'khong_ro'});
  await until(()=>ba.updatePoint);
  assert.equal(exit.state().parked,1);
  poll(); poll();
  assert.deepEqual(exits,[75]);
  const rows=x.prepare('SELECT * FROM pupdate_work ORDER BY acc,pos').all();
  assert.deepEqual(rows.map(r=>r.runId),[run.id,next.id,other.id]);
  assert.doesNotMatch(rows[0].payload,/Caption riêng|facebook|Món thử/);
  const point=JSON.parse(rows[0].payload).resume;
  assert.equal(point.next,1);
  assert.equal(point.until,deadline);
  const order=point.tasks.map(t=>t.gid);
  x.close();
  const b=f.boot();
  let wake;
  b.ba.waitGap=async time=>{wake=time;};
  b.e.recoverInterrupted();
  b.e.recoverInterrupted(); // gọi lại trong cùng tiến trình không được dừng hoặc nhân đôi phiên
  await until(()=>!b.ba.busy && !b.gb.busy);
  assert.equal(wake,deadline);
  await b.ba.pump();
  assert.deepEqual(sent.filter(s=>s[1]===run.id).map(s=>s[2]),order);
  assert.equal(sent.filter(s=>s[1]===next.id).length,1);
  assert.equal(sent.filter(s=>s[1]===other.id).length,1);
  assert.deepEqual({...b.x.prepare('SELECT status,uncertain,ok FROM prun WHERE id=?').get(run.id)},
    {status:'xong',uncertain:1,ok:2});
  assert.equal(b.x.prepare('SELECT count(*) n FROM pupdate_work').get().n,0);
  b.x.close();
  const c=f.boot();
  c.e.recoverInterrupted();
  assert.equal(c.exit.state().busy,false);
  assert.equal(sent.length,5);
});

test('tự xếp giữ thứ tự sau xáo, mã phiên và số đã gửi qua hai lần cập nhật liên tiếp',async t=>{
  const f=fixture(t), {x,ba,sent}=f;
  f.db.saveSettings({postShuffle:true});
  const plan=f.plan(f.job());
  const send=ba.postOne;
  ba.postOne=async (...args)=>{
    await send(...args);
    f.exit.request('restart','test');
    return {status:'cho_duyet'};
  };
  ba.enqueue(plan);
  await until(()=>ba.updatePoint);
  f.poll();
  const point=JSON.parse(x.prepare('SELECT payload FROM pupdate_work').get().payload).resume;
  assert.equal(point.next,1);
  x.close();
  const b=f.boot();
  b.ba.launch=async ()=>{ b.exit.request('restart','test'); };
  b.e.recoverInterrupted();
  await until(()=>b.ba.updatePoint);
  b.poll();
  assert.deepEqual(b.exits,[75]);
  b.x.close();
  const c=f.boot();
  c.e.recoverInterrupted();
  await until(()=>!c.ba.busy);
  assert.deepEqual(sent,point.tasks.map(row=>['ba',point.runId,row.gid]));
  assert.deepEqual({...c.x.prepare('SELECT status,done,runId FROM pplan').get()},{status:'xong',done:3,runId:point.runId});
  assert.deepEqual(c.x.prepare('SELECT status,pending,ok FROM prun').all().map(r=>({...r})),[{status:'xong',pending:1,ok:2}]);
});

for (const mode of ['huỷ cập nhật','lỗi ghi cơ sở dữ liệu','dừng lượt']) {
  test(mode+' khi đã tạm dừng',async t=>{
    const f=fixture(t), {x,ba,exit,sent}=f;
    ba.launch=async ()=>{ exit.request('restart','test'); };
    ba.enqueue(f.run(f.job()));
    await until(()=>ba.updatePoint);
    if(mode==='dừng lượt') f.e.stop('ba');
    else if(mode==='huỷ cập nhật') assert.ok(exit.cancel(exit.state().pending.id,'test').ok);
    else {
      x.exec("CREATE TRIGGER halt BEFORE INSERT ON pupdate_work BEGIN SELECT RAISE(ABORT,'fail'); END");
      f.poll();
    }
    await until(()=>!ba.busy);
    assert.deepEqual(f.exits,[]);
    assert.equal(x.prepare('SELECT COUNT(*) n FROM pupdate_work').get().n,0);
    assert.equal(sent.length,mode==='dừng lượt'?0:3);
    assert.equal(x.prepare('SELECT status FROM prun').get().status,mode==='dừng lượt'?'dung':'xong');
  });
}

test('đối chiếu nhật ký, không nhận lại phiên huỷ, giữ lượt chưa rõ cho đối soát',async t=>{
  const f=fixture(t), {x,ba,exit,sent}=f;
  const j=f.job(), run=f.run(j), queued=f.run(j,'thu');
  ba.launch=async ()=>{ exit.request('restart','test'); };
  ba.enqueue(run);
  ba.enqueue(queued);
  await until(()=>ba.updatePoint);
  f.poll();
  x.prepare("UPDATE prun SET status='dung' WHERE id=?").run(queued.id);
  f.st.log({runId:run.id,jobId:j.id,acc:'ba',gid:f.gids[0],status:'cho_duyet'});
  x.prepare("INSERT INTO ppost(jobId,acc,gid,status,postedAt) VALUES(?,'ba',?,'gui',?)").run(j.id,f.gids[1],Date.now());
  x.close();
  const b=f.boot();
  b.e.recoverInterrupted();
  await until(()=>!b.ba.busy);
  assert.deepEqual(sent,[['ba',run.id,f.gids[2]]]);
  assert.equal(b.ba.queue.length,0);
  assert.equal(b.x.prepare('SELECT status FROM ppost').get().status,'khong_ro');
});

test('kiểm lại kho khi mở, không gửi tiếp món đã bán hoặc khôi phục việc không bàn giao',async t=>{
  const f=fixture(t), {x,ba,exit}=f;
  const j=f.job();
  ba.launch=async ()=>{ exit.request('restart','test'); };
  ba.enqueue(f.plan(j));
  await until(()=>ba.updatePoint);
  f.poll();
  const orphan=f.run(j);
  f.st.setSold(j.id,true);
  x.close();
  const b=f.boot();
  b.e.recoverInterrupted();
  await until(()=>!b.ba.busy);
  assert.equal(b.sent.length,0);
  assert.equal(b.x.prepare('SELECT status FROM prun WHERE id=?').get(orphan.id).status,'dung');
  assert.equal(b.x.prepare('SELECT COUNT(*) n FROM plog WHERE status=?').get('bo').n,3);
});

test('hai tài khoản lệch điểm dừng, lỗi ghi tài khoản thứ hai phải hoàn tác cả hai',async t=>{
  const f=fixture(t), {ba,gb,x,exit,sent}=f;
  let release;
  gb.launch=()=>new Promise(resolve=>{ release=resolve; });
  gb.enqueue(f.run(f.job('gb')));
  ba.launch=async ()=>{ exit.request('restart','test'); };
  ba.enqueue(f.run(f.job()));
  await until(()=>ba.updatePoint && release);
  f.poll();
  assert.deepEqual(f.exits,[]);
  assert.equal(exit.state().parked,1);
  release();
  await until(()=>gb.updatePoint);
  assert.equal(exit.state().parked,2);
  x.exec("CREATE TRIGGER fail_part BEFORE INSERT ON pupdate_work WHEN NEW.acc='gb' BEGIN SELECT RAISE(ABORT,'fail'); END");
  f.poll();
  await until(()=>!ba.busy && !gb.busy);
  assert.deepEqual(f.exits,[]);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM pupdate_work').get().n,0);
  assert.equal(sent.length,6);
  assert.equal(new Set(sent.map(s=>s.join('/'))).size,6);
});

test('điểm dừng sai so với bộ đếm thì dừng để kiểm tra, không tự gửi',async t=>{
  const f=fixture(t), {x,ba,exit}=f;
  ba.launch=async ()=>{ exit.request('restart','test'); };
  ba.enqueue(f.run(f.job()));
  await until(()=>ba.updatePoint);
  f.poll();
  x.exec("UPDATE pupdate_work SET payload=json_set(payload,'$.resume.next',2)");
  x.close();
  const b=f.boot();
  b.e.recoverInterrupted();
  assert.equal(b.exit.state().busy,false);
  assert.equal(b.sent.length,0);
  assert.equal(b.x.prepare('SELECT status FROM prun').get().status,'dung');
});
