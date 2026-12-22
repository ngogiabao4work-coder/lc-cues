'use strict';

const { atomic, validPoint } = require('./update-resume');
const HOUR = 3600000;
const post = q => q && (q.kind === 'run' || q.kind === 'plan');
const conflict = msg => Object.assign(Error(msg), {http:409});
const day = ms => new Date(ms).toDateString();

// SQLite dùng NORMAL cho tác vụ khác. Chỉ đồng bộ xuống đĩa tại điểm bàn giao
// và khi cam kết sắp gửi. Hàm fn luôn đồng bộ, không giữ giao dịch qua await.
function durable(x,fn) {
  if (x.isTransaction) return fn();
  const prior = x.prepare('PRAGMA synchronous').get().synchronous;
  if (prior < 2) x.exec('PRAGMA synchronous=FULL');
  try { return fn(); }
  finally { if (prior < 2) x.exec('PRAGMA synchronous='+prior); }
}

class Recovery {
  constructor(engine) {
    this.engine = engine;
    this.x = engine.store.x;
    this.x.exec(`CREATE TABLE IF NOT EXISTS preshift(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, acc TEXT NOT NULL, kind TEXT NOT NULL, ref INTEGER NOT NULL,
      saved INTEGER NOT NULL, data TEXT NOT NULL, sent INTEGER DEFAULT 0, UNIQUE(acc,kind,ref));
      CREATE TABLE IF NOT EXISTS phold(acc TEXT PRIMARY KEY, type TEXT NOT NULL, since INTEGER NOT NULL, wake INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS precovery_log(at INTEGER, event TEXT);`);
  }
  prefs() {
    const s = this.engine.db.getSettings();
    return {automatic:s.postRecoveryAuto !== false, seconds:s.postRecoverySeconds || 30, hours:s.postRecoveryHours || 2};
  }
  log(event) {
    this.x.prepare('INSERT INTO precovery_log VALUES(?,?)').run(Date.now(),event);
    this.x.prepare('DELETE FROM precovery_log WHERE at<?').run(Date.now()-30*24*HOUR);
    this.engine.db.log('info','[Vòng đời app] '+event);
  }
  history() {
    return this.x.prepare('SELECT at,event FROM precovery_log WHERE at>=? ORDER BY rowid DESC LIMIT 60').all(Date.now()-30*24*HOUR);
  }
  queued(acc,q) {
    if (!post(q)) return;
    durable(this.x,()=>this.x.prepare('INSERT OR IGNORE INTO preshift(acc,kind,ref,saved,data) VALUES(?,?,?,?,?)')
      .run(acc,q.kind,q.id,Date.now(),JSON.stringify({dry:q.dry})));
  }
  forget(acc,q) {
    if (post(q)) this.x.prepare('DELETE FROM preshift WHERE acc=? AND kind=? AND ref=?').run(acc,q.kind,q.id);
  }
  point(r,p) {
    const q=r.work;
    if (!post(q) || r.stopFlag) return;
    const base=this.x.prepare('SELECT ok,pending,uncertain,fail FROM prun WHERE id=?').get(p.runId);
    const logId=this.x.prepare('SELECT COALESCE(max(id),0) id FROM plog').get().id;
    const data=JSON.stringify({dry:q.dry,resume:p,base,logId});
    durable(this.x,()=>this.x.prepare(`INSERT INTO preshift(acc,kind,ref,saved,data) VALUES(?,?,?,?,?)
      ON CONFLICT(acc,kind,ref) DO UPDATE SET data=excluded.data,saved=excluded.saved,sent=0`)
      .run(r.acc.id,q.kind,q.id,Date.now(),data));
    r.savedPoint=p;
  }
  // Gọi trong cùng giao dịch tạo ppost, ngay trước thao tác gửi thực tế.
  sending(r,id) {
    const q=r.work;
    if (!post(q)) return;
    if (!this.x.prepare('UPDATE preshift SET sent=?, saved=? WHERE acc=? AND kind=? AND ref=?')
      .run(id,Date.now(),r.acc.id,q.kind,q.id).changes) throw Error('Chưa lưu được lượt, dừng trước khi gửi');
  }
  // Ghi đè bộ đếm từ mốc trước lượt hiện tại, không cộng hai lần nếu mất điện
  // giữa lúc ghi ppost, plog, prun và pplan.
  reconcile(row,data) {
    const {resume:p,base,logId}=data, x=this.x;
    if (!p) return !row.sent;
    if (!Number.isSafeInteger(p.runId) || !Number.isSafeInteger(logId) || !Number.isSafeInteger(p.streak)) return false;
    const run=x.prepare("SELECT * FROM prun WHERE id=? AND acc=? AND status='dang' AND hiddenAt=0").get(p.runId,row.acc);
    const plan=row.kind==='plan' && x.prepare("SELECT * FROM pplan WHERE id=? AND acc=? AND status='dang' AND hiddenAt=0 AND userDel=0").get(row.ref,row.acc);
    if (!run || (row.kind==='plan' ? !plan : run.id!==row.ref)) return false;
    if (!base || !['ok','pending','uncertain','fail'].every(k=>Number.isSafeInteger(base[k]) && base[k]>=0)) return false;
    const done=base.ok+base.pending+base.uncertain+base.fail;
    if (!validPoint(p,{...run,...base},plan && {...plan,done})) return false;
    const t=p.tasks[p.next];
    const pub=row.sent && x.prepare('SELECT * FROM ppost WHERE id=? AND jobId=? AND gid=? AND acc=?').get(row.sent,t.jobId,t.gid,row.acc);
    if (row.sent && !pub) return false;
    const log=x.prepare('SELECT status FROM plog WHERE id>? AND runId=? AND jobId=? AND gid=? ORDER BY id DESC LIMIT 1')
      .get(logId,p.runId,t.jobId,t.gid);
    if (!pub && !log) return validPoint(p,run,plan);
    let status=pub ? pub.status : log.status;
    if (status==='gui' || (status==='ok' && !pub?.link)) status='khong_ro';
    if (status==='dung' || status==='chan') return false;
    if (!log) this.engine.store.log({runId:p.runId,jobId:t.jobId,gid:t.gid,acc:row.acc,status,
      publicationId:row.sent,msg:'Đối chiếu sau gián đoạn, không gửi lại'});
    const skipped=plan && !pub && status==='bo' && plan.done===done;
    if (skipped) p.skipped++;
    else base[status==='ok'||status==='thu'?'ok':status==='cho_duyet'?'pending':status==='khong_ro'?'uncertain':'fail']++;
    p.next++;
    p.streak=status==='loi'?p.streak+1:0;
    // Nếu chưa kịp tính mốc nghỉ, đặt lại một khoảng thận trọng.
    p.until=Math.max(p.until,Date.now()+this.engine.recoveryGap(row.acc));
    const ended=p.next===p.tasks.length || p.streak>=3;
    const final=p.streak>=3?'dung':ended?'xong':'dang';
    x.prepare('UPDATE prun SET ok=?,pending=?,uncertain=?,fail=?,status=?,endedAt=?,msg=? WHERE id=?')
      .run(base.ok,base.pending,base.uncertain,base.fail,final,ended?Date.now():null,'Đã đối chiếu sau gián đoạn',run.id);
    if (plan) x.prepare('UPDATE pplan SET done=?,status=? WHERE id=?').run(done+Number(!skipped),final==='dung'?'bo':final,plan.id);
    if (ended) this.log('Đã đối chiếu lượt cuối phiên #'+run.id+' sau gián đoạn');
    return !ended;
  }
  // Bàn giao có chủ đích của 5.18 được ưu tiên. Nếu không có, đưa các
  // điểm dừng liên tục qua cùng bộ kiểm tra mã việc, tài khoản và tiến độ.
  prepare(now) {
    const x=this.x;
    const update=!!x.prepare('SELECT 1 FROM pupdate_work LIMIT 1').get();
    const rows=x.prepare('SELECT * FROM preshift ORDER BY seq').all();
    const times=new Map();
    if (!update) for (const row of rows) {
      let data;
      try { data=JSON.parse(row.data); } catch { data=null; }
      const plan=row.kind==='plan';
      if (!data || !this.reconcile(row,data)) {
        if (plan) x.prepare("UPDATE pplan SET status='bo',msg='Kiểm tra phiên gián đoạn' WHERE id=? AND status='cho'").run(row.ref);
        this.forget(row.acc,{kind:row.kind,id:row.ref});
        continue;
      }
      x.prepare('INSERT INTO pupdate_work(acc,pos,kind,ref,runId,planId,payload) VALUES(?,?,?,?,?,?,?)')
        .run(row.acc,row.seq,row.kind,String(row.ref),plan?data.resume?.runId||null:row.ref,plan?row.ref:null,
          JSON.stringify({dry:data.dry,resume:data.resume,recovered:true}));
      times.set(row.acc,Math.min(times.get(row.acc)??now,row.saved));
    }
    return {times,update};
  }
  // Phiên đứt do app tắt / mất điện mà đã sang ngày khác hoặc quá hạn: đóng phiên cũ,
  // không giữ tài khoản đứng im cả ngày. Phiên do Long bấm Tạm dừng thì vẫn giữ.
  expired(h,now) { return h.type==='crash' && (now-h.since>this.prefs().hours*HOUR || day(h.since)!==day(now)); }
  close(acc,items) {
    const msg='App tắt giữa chừng, phiên đã quá hạn', now=Date.now();
    for (const q of items) {
      this.x.prepare("UPDATE prun SET status='dung',msg=?,endedAt=? WHERE id=? AND status IN ('cho','dang')")
        .run(msg,now,q.kind==='run'?q.id:q.resume?.runId||0);
      if (q.kind==='plan') this.x.prepare("UPDATE pplan SET status='bo',msg=? WHERE id=? AND status IN ('cho','dang')").run(msg,q.id);
      this.forget(acc,q);
    }
    this.log('Đóng '+items.length+' phiên cũ của '+this.engine.runner(acc).acc.name+' vì đã quá hạn, tài khoản chạy tiếp lịch mới');
    this.engine.markReplan();
  }
  accept(work,context,now) {
    const x=this.x, prefs=this.prefs();
    const holds=new Map(x.prepare('SELECT * FROM phold').all().map(h=>[h.acc,h]));
    x.exec('DELETE FROM preshift; DELETE FROM phold');
    const accepted=new Map();
    for (const {acc,q} of work) {
      if (!post(q)) continue;
      const r=this.engine.runner(acc);
      this.queued(acc,q);
      if (q.resume) this.point({acc:r.acc,work:q},q.resume);
      const previous=holds.get(acc);
      if (!context.update || previous) {
        q.recovered=true;
        if (!accepted.has(acc)) {
          const since=previous?.since ?? context.times.get(acc) ?? now;
          const type=previous?.type || 'crash';
          let wake=previous?.wake??(now+prefs.seconds*1000);
          if (type==='crash') {
            if (!prefs.automatic || !this.engine.store.settings().on) wake=0;
            else if (wake) wake=now+prefs.seconds*1000;
          }
          accepted.set(acc,{type,since,wake});
        }
      }
    }
    for (const [acc,h] of accepted) {
      if (!this.expired(h,now)) continue;
      accepted.delete(acc);
      this.close(acc,work.filter(w=>w.acc===acc && post(w.q)).map(w=>w.q));
      for (let i=work.length;i--;) if (work[i].acc===acc && post(work[i].q)) work.splice(i,1);
    }
    for (const [acc,h] of accepted) this.setHold(this.engine.runner(acc),h);
    if (accepted.size) this.log('Giữ phiên sau khi mở lại · '+accepted.size+' tài khoản');
  }
  setHold(r,h) {
    if (h) this.x.prepare('INSERT OR REPLACE INTO phold VALUES(?,?,?,?)').run(r.acc.id,h.type,h.since,h.wake);
    else this.x.prepare('DELETE FROM phold WHERE acc=?').run(r.acc.id);
    r.hold=h;
  }
  suspend(r,p) {
    if (!r.hold || r.stopFlag) return false;
    this.point(r,p);
    r.queue.unshift({...r.work,resume:p,recovered:true});
    r.suspended=true;
    return true;
  }
  pending(r) { return post(r.work) || r.queue.some(post); }
  windowIssue(r,now) {
    const s=this.engine.store.settings(),d=new Date(now);
    if (this.engine.store.paused(r.acc.id,s)) return 'Tài khoản đang tạm nghỉ';
    const m=d.getHours()*60+d.getMinutes();
    if (m<s.win[0] || m>s.win[1]) return 'Đang ngoài giờ đăng';
    return this.engine.recoveryBlocked?.() || '';
  }
  // Giờ nghỉ có thể kết thúc sau khi qua ngày, ngoài khung hoặc mất đồng bộ.
  gate(r,q,now=Date.now()) {
    if (r.hold) return true;
    if (!q?.recovered || r.stopFlag) return false;
    const since=q.resumedAt||now;
    if (day(since)===day(now) && !this.windowIssue(r,now)) return false;
    this.setHold(r,{type:'manual',since,wake:0});
    return true;
  }
  block(r,now,manual=false) {
    const h=r.hold,s=this.engine.store.settings();
    if (r.busy) return 'Chờ lượt hiện tại kết thúc';
    if (!this.pending(r)) return 'Đã hết lượt';
    if (!manual && day(h.since)!==day(now)) return 'Phiên ngày trước, cần xác nhận';
    if (!manual && h.type==='crash' && now-h.since>this.prefs().hours*HOUR) return 'Đã quá hạn tự tiếp tục';
    if (!s.on && (!manual || r.queue.some(q=>q.kind==='plan'||(q.kind==='run' && this.x.prepare("SELECT 1 FROM prun WHERE id=? AND kind='lich'").get(q.id)))))
      return 'Cần bật tự chạy';
    return this.windowIssue(r,now);
  }
  targets(acc) {
    return Object.values(this.engine.runners).filter(r=>r.acc && (acc==='*'||acc===r.acc.id) && this.pending(r) && !r.stopFlag);
  }
  pause(acc,wake=0) {
    const now=Date.now(), list=this.targets(acc);
    if (!list.length) throw conflict('Không còn phiên đăng');
    if (!Number.isSafeInteger(wake) || (wake && (wake<=now || wake>now+24*HOUR))) throw conflict('Chọn thời điểm trong 24 giờ tới');
    durable(this.x,()=>atomic(this.x,()=>{
      for (const r of list) this.setHold(r,{type:'manual',since:r.hold?.since||now,wake});
      this.log('Tạm dừng đăng · '+list.length+' tài khoản');
    }));
  }
  resume(acc,manual=true,now=Date.now()) {
    const list=this.targets(acc).filter(r=>r.hold);
    if (!list.length) throw conflict('Không có phiên đang tạm dừng');
    for (const r of list) {
      const why=this.block(r,now,manual);
      if (why) throw conflict(why);
    }
    for (const r of list) {
      for (const q of r.queue) if (post(q)) { q.recovered=true; q.resumedAt=now; }
      this.setHold(r,null);
      r.pump();
    }
    this.log('Tiếp tục đăng · '+list.length+' tài khoản');
  }
  poll(now=Date.now()) {
    if (this.engine.draining) return;
    for (const r of Object.values(this.engine.runners)) {
      if (!r.hold) {
        if (this.pending(r) && now-(r.lastRecoveryPulse||0)>=30000) {
          this.x.prepare('UPDATE preshift SET saved=? WHERE acc=?').run(now,r.acc.id);
          r.lastRecoveryPulse=now;
        }
        continue;
      }
      if (!this.pending(r)) { this.setHold(r,null); continue; }
      if (!r.busy && this.expired(r.hold,now)) {
        durable(this.x,()=>atomic(this.x,()=>this.close(r.acc.id,r.queue.filter(post))));
        r.queue=r.queue.filter(q=>!post(q));
        this.setHold(r,null);
        continue;
      }
      if (r.hold.wake && r.hold.wake<=now && !this.block(r,now)) this.resume(r.acc.id,false,now);
    }
  }
  view() {
    const now=Date.now();
    return this.targets('*').map(r=>{
      const first=r.queue.find(post),p=r.busy?r.savedPoint:first?.resume;
      const h=r.hold;
      return {acc:r.acc.id,name:r.acc.name,queued:Math.max(0,r.queue.filter(post).length-Number(!r.busy&&!!first?.resume)),done:p?.next||0,total:p?.tasks.length||r.cur?.n||0,
        type:h?.type||'',wake:h?.wake||0,why:h?this.block(r,now):'',since:h?.since||0};
    });
  }
}

module.exports={Recovery,durable};
