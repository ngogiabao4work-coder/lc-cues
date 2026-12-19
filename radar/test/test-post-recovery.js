'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,until}=require('./recovery-fixture');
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

for (const reason of ['quá hạn','ngày trước','tắt tự chạy','tắt tự khôi phục']) {
  test('không tự khởi động lại khi '+reason,async t=>{
    const f=fixture(t);
    f.ba.launch=freeze;
    f.ba.enqueue(f.run(f.job(),'lich'));
    if (reason==='tắt tự chạy') f.db.saveSettings({postAuto:false});
    if (reason==='tắt tự khôi phục') f.db.saveSettings({postRecoveryAuto:false});
    if (reason==='quá hạn'||reason==='ngày trước') f.x.prepare('UPDATE preshift SET saved=?').run(Date.now()-(reason==='quá hạn'?3:24)*3600000);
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
