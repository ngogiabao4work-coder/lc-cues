'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,until,dayKey}=require('./recovery-fixture');
const {durable}=require('../src/post-recovery');

function restart(f) {
  f.x.close();
  const b=f.boot();
  b.e.recoverInterrupted();
  return b;
}
function freeze() { return new Promise(()=>{}); }

test('mất tiến trình giữa khoảng nghỉ, giữ mốc nghỉ và đúng thứ tự sau hai lần mở lại',async t=>{
  const f=fixture(t);
  f.db.saveSettings({postShuffle:true});
  const plan=f.plan(f.job());
  const wake=Date.now()+10*60e3;
  f.ba.gapBetween=async(i,n,label,stop,snapshot)=>{
    f.e.recovery.point(f.ba,snapshot(i+1,wake));
    return freeze();
  };
  f.ba.enqueue(plan);
  await until(()=>f.ba.savedPoint?.next===1);
  const point=f.ba.savedPoint;
  const b=restart(f);
  assert.equal(b.ba.hold.type,'crash');
  assert.equal(b.ba.queue[0].resume.until,wake);
  assert.equal(b.ba.busy,false);
  const c=restart(b);
  let next;
  c.ba.waitGap=async at=>{next=at;};
  c.e.recovery.poll(c.ba.hold.wake-1);
  assert.equal(c.sent.length,1);
  c.e.recovery.poll(c.ba.hold.wake);
  await until(()=>!c.ba.busy);
  assert.equal(next,wake);
  assert.deepEqual(c.sent,point.tasks.map(t=>['ba',point.runId,t.gid]));
  assert.equal(c.x.prepare('SELECT done FROM pplan').get().done,3);
  assert.equal(c.x.prepare('SELECT count(*) n FROM preshift').get().n,0);
});

for(const state of ['gui','cho_duyet','ok']) test('mất điện sau khi gửi, kết quả '+state+' chỉ tính một lần',async t=>{
  const f=fixture(t), q=f.run(f.job());
  f.ba.postOne=async(j,g)=>{
    const id=durable(f.x,()=>f.st.beginPublication(j,g,'ba','test',id=>f.e.recovery.sending(f.ba,id)));
    assert.ok(id);
    if (state!=='gui') f.x.prepare('UPDATE ppost SET status=?,link=? WHERE id=?').run(state,state==='ok'?'fixture':'',id);
    if (state==='ok') f.x.prepare('UPDATE prun SET ok=1 WHERE id=?').run(q.id);
    return freeze();
  };
  f.ba.enqueue(q);
  await until(()=>f.x.prepare('SELECT sent FROM preshift').get()?.sent);
  const b=restart(f);
  const row=b.x.prepare('SELECT * FROM prun').get();
  assert.equal(row.ok+row.pending+row.uncertain,1);
  assert.equal(b.x.prepare('SELECT status FROM ppost').get().status,state==='gui'?'khong_ro':state);
  assert.equal(b.x.prepare('SELECT count(*) n FROM plog').get().n,1);
  assert.equal(b.ba.queue[0].resume.next,1);
  b.ba.waitGap=async()=>{};
  b.e.recovery.resume('ba');
  await until(()=>!b.ba.busy);
  assert.deepEqual(b.sent.map(s=>s[2]),f.gids.slice(1));
  assert.equal(b.x.prepare('SELECT ok+pending+uncertain n FROM prun').get().n,3);
});

test('lỗi lưu trước bấm gửi phải hoàn tác cả ppost', t=>{
  const f=fixture(t), j=f.job(), g=f.st.groupsOf(j)[0];
  const before=f.x.prepare('PRAGMA synchronous').get().synchronous;
  assert.throws(()=>durable(f.x,()=>f.st.beginPublication(j,g,'ba','test',()=>{
    throw Error('full');
  })),/full/);
  assert.equal(f.x.prepare('PRAGMA synchronous').get().synchronous,before);
  assert.equal(f.x.prepare('SELECT count(*) n FROM ppost').get().n,0);
});

test('tạm dừng mọi tài khoản, lưu và thoát, mở lại tiếp tục riêng hoặc huỷ toàn bộ',async t=>{
  const f=fixture(t), j=f.job(), j2=f.job('gb');
  f.ba.enqueue(f.plan(j)); f.gb.enqueue(f.run(j2)); f.ba.enqueue(f.run(j,'thu'));
  f.e.recovery.pause('*');
  await until(()=>!f.ba.busy&&!f.gb.busy);
  assert.equal(f.sent.length,0);
  assert.equal(f.ba.queue.length,2);
  f.exit.request('quit','test');
  f.poll();
  assert.deepEqual(f.exits,[0]);
  const b=restart(f);
  assert.equal(b.ba.hold.type,'manual');
  assert.equal(b.gb.hold.wake,0);
  b.e.recovery.poll(Date.now()+60000);
  assert.equal(b.sent.length,0);
  b.e.recovery.resume('gb');
  await until(()=>!b.gb.busy);
  assert.equal(b.sent.length,3);
  b.e.stop('ba');
  const c=restart(b);
  assert.deepEqual(c.e.recovery.view(),[]);
  assert.equal(c.x.prepare('SELECT status FROM pplan').get().status,'bo');
  assert.equal(c.x.prepare("SELECT count(*) n FROM prun WHERE status='dung'").get().n,2);
});

test('tạm dừng khi đang gửi, giữ giờ nghỉ và không huỷ lượt vừa gửi',async t=>{
  const f=fixture(t), q=f.run(f.job());
  let finish;
  f.ba.postOne=async()=>new Promise(resolve=>{finish=resolve;});
  f.ba.gapBetween=Object.getPrototypeOf(f.ba).gapBetween;
  f.ba.enqueue(q);
  await until(()=>finish);
  const wake=Date.now()+15*60000;
  f.e.recovery.pause('ba',wake);
  assert.ok(f.ba.busy);
  finish({status:'cho_duyet'});
  await until(()=>!f.ba.busy);
  assert.equal(f.ba.queue[0].resume.next,1);
  assert.ok(f.ba.queue[0].resume.until>Date.now());
  const b=restart(f);
  assert.equal(b.ba.hold.wake,wake);
  b.e.recoveryBlocked=()=> 'Kho chưa đồng bộ';
  b.e.recovery.poll(wake);
  assert.equal(b.sent.length,0);
  assert.throws(()=>b.e.recovery.resume('ba'),/Kho chưa đồng bộ/);
  b.e.recoveryBlocked=()=>'';
  b.ba.waitGap=async()=>{};
  b.e.recovery.poll(wake);
  if (b.ba.hold) b.e.recovery.resume('ba'); // khi bộ test chạy qua nửa đêm
  await until(()=>!b.ba.busy);
  assert.equal(b.sent.length,2);
});

for (const reason of ['tắt tự chạy','tắt tự khôi phục']) {
  test('không tự khởi động lại khi '+reason,async t=>{
    const f=fixture(t);
    f.ba.launch=freeze;
    f.ba.enqueue(f.run(f.job(),'lich'));
    if (reason==='tắt tự chạy') f.db.saveSettings({postAuto:false});
    if (reason==='tắt tự khôi phục') f.db.saveSettings({postRecoveryAuto:false});
    const b=restart(f);
    assert.equal(b.ba.hold.wake,0);
    b.e.recovery.poll(Date.now()+60000);
    assert.equal(b.sent.length,0);
    if (reason==='tắt tự chạy') assert.throws(()=>b.e.recovery.resume('ba'),/bật tự chạy/);
    b.e.stop('ba');
    assert.deepEqual(restart(b).e.recovery.view(),[]);
  });
}

test('tạm dừng sống qua cập nhật, món đã bán không được đăng lại',async t=>{
  const f=fixture(t),j=f.job();
  f.ba.enqueue(f.run(j));
  f.e.recovery.pause('ba');
  await until(()=>!f.ba.busy);
  f.exit.request('restart','test');
  f.poll();
  assert.deepEqual(f.exits,[75]);
  const b=restart(f);
  assert.equal(b.ba.hold.type,'manual');
  b.st.setSold(j.id,true);
  b.e.recovery.resume('ba');
  await until(()=>!b.ba.busy);
  assert.equal(b.sent.length,0);
  assert.equal(b.x.prepare('SELECT status FROM prun').get().status,'bo');
});

for (const [reason,hours] of [['quá hạn',3],['ngày trước',24]]) {
  test('phiên đứt '+reason+' thì đóng, tài khoản không bị treo',async t=>{
    const f=fixture(t), j=f.job();
    f.ba.launch=freeze;
    f.ba.enqueue(f.plan(j)); f.ba.enqueue(f.run(j,'lich'));
    f.x.prepare('UPDATE preshift SET saved=?').run(Date.now()-hours*3600000);
    const b=restart(f);
    assert.equal(b.ba.hold??null,null);
    assert.equal(b.ba.queue.length,0);
    assert.deepEqual(b.e.recovery.view(),[]);
    assert.equal(b.sent.length,0);
    assert.equal(b.x.prepare('SELECT status FROM pplan').get().status,'bo');
    assert.equal(b.x.prepare("SELECT count(*) n FROM prun WHERE status IN ('cho','dang')").get().n,0);
    b.x.exec("UPDATE pplan SET status='cho'");
    b.ba.enqueue({kind:'plan',id:b.x.prepare('SELECT id FROM pplan').get().id});
    await until(()=>b.sent.length===3&&!b.ba.busy);
  });
}

test('phiên theo lịch chạy sát phiên trước phải nghỉ đủ, Đăng ngay thì không',async t=>{
  const f=fixture(t), j=f.job();
  f.st.act('ba','post');
  f.ba.enqueue(f.plan(j));
  assert.equal(f.ba.busy,false);
  assert.match(f.ba.phase,/Nghỉ \d+ phút trước phiên kế tiếp/);
  assert.equal(f.ba.queue.length,1);
  assert.equal(f.ba.restBefore(f.run(j,'ngay')),0);
  assert.ok(f.ba.restBefore(f.run(j,'lich'))>60000);
  f.x.prepare("UPDATE pact SET t=t-86400000").run();
  f.ba.pump();
  await until(()=>f.sent.length===3&&!f.ba.busy);
});

test('phiên quá giờ: ghi nhật ký, xếp lại; phiên hôm trước không giữ chỗ',async t=>{
  const f=fixture(t), j=f.job();
  const late=f.plan(j), old=f.plan(j);
  const now=new Date(); now.setHours(12,0,0,0);
  f.x.prepare('UPDATE pplan SET at=?,day=? WHERE id=?').run(now-3*3600000,dayKey(now),late.id);
  f.x.prepare('UPDATE pplan SET at=?,day=? WHERE id=?').run(now-24*3600000,dayKey(now-24*3600000),old.id);
  f.e._lastReplan=Date.now();
  await f.e.tick(now);
  for(const q of [late,old]) assert.deepEqual({...f.x.prepare('SELECT status,msg FROM pplan WHERE id=?').get(q.id)},{status:'bo',msg:'Quá giờ'});
  assert.ok(f.e._pendingReplan);
  assert.equal(f.x.prepare("SELECT count(*) n FROM logs WHERE msg LIKE '%bỏ 1 phiên (3 nhóm)%'").get().n,1);
});

test('Facebook cảnh báo và lúc hết nghỉ đều xếp lại lịch, không rút ngắn thời gian nghỉ',async t=>{
  const f=fixture(t); f.job();
  f.e._lastReplan=Date.now();
  f.ba.onBlocked('thử');
  assert.ok(f.e._pendingReplan);
  const until=f.st.settings().pausedUntil.ba;
  assert.ok(until-Date.now()>=23.9*3600000);
  f.e._pendingReplan=null;
  await f.e.tick();
  assert.equal(f.e._pendingReplan??null,null);
  assert.equal(f.st.settings().pausedUntil.ba,until);
  f.db.saveSettings({postPausedUntil:{ba:Date.now()-1}});
  await f.e.tick();
  assert.ok(f.e._pendingReplan);
});
