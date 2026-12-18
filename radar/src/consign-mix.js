'use strict';
// Lượt thực tính theo ppost, gồm cả lượt đang gửi/chưa rõ để 2 tài khoản
// không cùng lấy một chỗ. Giữ phần lẻ qua ngày, không dồn nợ khi thiếu hàng.
const valid = "p.status NOT IN ('loi','bo','chua_vao','dung','thu')";
const SHARE = 8;
function history(x, midnight) {
  const rows = x.prepare(`SELECT p.jobId, COUNT(*) n, SUM(p.postedAt>=?) today, MAX(p.postedAt) last,
      j.kind='kygui' kg, j.srcDir FROM ppost p LEFT JOIN pjob j ON j.id=p.jobId
      WHERE ${valid} GROUP BY p.jobId`).all(midnight);
  let past=0, total=0, kg=0;
  const byJob=new Map(), byOwner=new Map();
  for (const r of rows) {
    past+=r.n-r.today;
    total+=r.today;
    if (!r.kg) continue;
    kg+=r.today;
    byJob.set(r.jobId,{n:r.today,last:r.last});
    const key=owner(r.srcDir);
    byOwner.set(key,(byOwner.get(key)||0)+r.today);
  }
  return {past,total,kg,byJob,byOwner};
}
function owner(dir='') {
  const parts=String(dir||'').split('/');
  return parts[0]==='SGC'?'SGC':parts[1]||'';
}
function room({past,total,kg}) { return Math.max(0, Math.floor((past%SHARE+total+1)/SHARE)-kg); }

function mix(tasks, hist, reserved, day, today, budget=0) {
  const own=tasks.filter(t=>t.j.kind!=='kygui'), consigned=tasks.filter(t=>t.j.kind==='kygui');
  let {past,total,kg}=hist;
  const jobs=new Map(hist.byJob), owners=new Map(hist.byOwner);
  if(day!==today){past+=total;total=kg=0;owners.clear();jobs.clear();}
  for(const [date,r] of reserved||[]) {
    if (date<today || date>day) continue;
    if(date<day){past+=r.total;continue;}
    total+=r.total;
    kg+=r.kg;
    for(const [id,info] of r.jobs) {
      jobs.set(id,{n:(jobs.get(id)?.n||0)+info.n,last:info.at});
      owners.set(info.owner,(owners.get(info.owner)||0)+info.n);
    }
  }
  const index=new Map();
  for(const t of consigned) {
    if(!index.has(t.j.id)) index.set(t.j.id,{id:t.j.id,owner:owner(t.j.srcDir),list:[],i:0});
    index.get(t.j.id).list.push(t);
  }
  const candidates=[...index.values()], used=new Set(), out=[];
  let cursor=0;
  // Các tài khoản được xếp lần lượt. Chia đều phần còn thiếu vào các
  // phiên của tài khoản có hàng ký gửi thay vì dồn vào phiên đầu.
  const target=Math.max(0,Math.floor((past%SHARE+total+budget)/SHARE)-kg);
  const gap=target ? Math.max(1,Math.floor(budget/target)) : SHARE;
  let next=budget && target ? gap-1 : 0;
  const count=c=>jobs.get(c.id)?.n||0, last=c=>jobs.get(c.id)?.last||0;
  const sent=c=>owners.get(c.owner)||0;
  while(true) {
    while(cursor<own.length && used.has(own[cursor].g.gid)) cursor++;
    const due=room({past,total:total+out.length,kg});
    let t;
    if(due && (out.length>=next || cursor===own.length)) {
      candidates.sort((a,b)=>sent(a)-sent(b)||count(a)-count(b)||last(a)-last(b)||a.id-b.id);
      for(const c of candidates) {
        while(c.i<c.list.length && used.has(c.list[c.i].g.gid)) c.i++;
        if(c.i>=c.list.length) continue;
        t=c.list[c.i++];
        jobs.set(c.id,{n:count(c)+1,last:Infinity});
        owners.set(c.owner,sent(c)+1);
        kg++; next=out.length+gap; break;
      }
    }
    if(!t) t=own[cursor++];
    if(!t) break;
    used.add(t.g.gid);
    out.push(t);
  }
  return out;
}
function reserve(sim,day,at,jobId,dir) {
  sim.mix ||= new Map();
  if(!sim.mix.has(day)) sim.mix.set(day,{total:0,kg:0,jobs:new Map()});
  const r=sim.mix.get(day); r.total++;
  if(dir===undefined)return;
  r.kg++;
  r.jobs.set(jobId,{n:(r.jobs.get(jobId)?.n||0)+1,at,owner:owner(dir)});
}
module.exports={history,room,mix,reserve};

// Lịch được tạo theo từng tài khoản. Sau khi biết tổng thật của cả ngày,
// bù phần còn thiếu ngay trong những chỗ đã xếp. Không đổi tài khoản,
// nhóm, giờ, phiên đang chạy, phiên khoá hay tăng tổng lượng đăng.
function balance(engine,day,today,settings) {
  const st=engine.store,x=st.x;
  const jobs=st.jobs().filter(j=>j.kind==='kygui' && j.timeMode==='auto' && !st.stockIssue(j));
  if(!jobs.length)return;
  const sim=engine.simFrom(), current=sim.mix?.get(day);
  if(!current?.total)return;
  const hist=st.consignHistory();
  const prior=[...sim.mix].reduce((n,[k,v])=>n+(k>=today && k<day?v.total:0),0);
  const start=(hist.past+(day>today?hist.total:0)+prior)%SHARE;
  const total=start+(day===today?hist.total:0);
  const sent=day===today?hist.kg:0;
  let left=Math.floor((total+current.total)/SHARE)-sent-current.kg;
  if(left<=0)return;
  const counts=new Map(),owners=new Map();
  const accs=new Map();
  for(const j of jobs){
    const acc=st.accFor(j,settings);
    if(!accs.has(acc))accs.set(acc,[]);
    accs.get(acc).push(j);
    const n=(current.jobs.get(j.id)?.n||0)+(day===today?hist.byJob.get(j.id)?.n||0:0);
    counts.set(j.id,n);
    const key=owner(j.srcDir);owners.set(key,(owners.get(key)||0)+n);
  }
  const plans=x.prepare("SELECT id,acc,at,locked,userDel,tasks,status,done FROM pplan WHERE day=? AND hiddenAt=0 AND (status IN ('cho','dang') OR userDel=1) ORDER BY at,id").all(day);
  const excluded=new Set(), options=[];
  let order=total,placed=sent;
  for(const p of plans) {
    p.list=JSON.parse(p.tasks||'[]');
    if(p.userDel) {for(const t of p.list)excluded.add(t.jobId+'|'+t.gid);continue;}
    const candidates=accs.get(p.acc);
    const allowed=new Map();
    if(candidates && !p.locked && p.status==='cho' && p.at>Date.now()){
      for(const j of candidates) {
        // Giờ và nhóm của lượt cũ giữ nguyên: chỉ kiểm tra lại ràng buộc riêng cho món thay vào.
        for(const g of st.dueGroups(j,p.acc,settings,p.at)){
          if(!allowed.has(g.gid))allowed.set(g.gid,[]);
          allowed.get(g.gid).push({j,g});
        }
      }
    }
    for(let i=p.done||0;i<p.list.length;i++){
      const t=p.list[i]; order++;
      if(st.consignDir(t.jobId)!==undefined)placed++;
      else if(allowed.has(t.gid)) options.push({p,i,choices:allowed.get(t.gid),credit:Math.floor(order/SHARE)-placed});
    }
  }
  const dirty=new Set();
  let used=0;
  function assign({p,i,choices,credit},fallback) {
    if(!left || st.consignDir(p.list[i].jobId)!==undefined) return;
    if(!fallback && credit<=used)return;
    const ok=choices.filter(({j,g})=>{
      const key=j.id+'|'+g.gid;
      return !excluded.has(key) && !(sim.jg.get(key)||[]).some(t=>Math.abs(t-p.at)<settings.repostMin*3600000);
    });
    const score=j=>owners.get(owner(j.srcDir));
    ok.sort((a,b)=>score(a.j)-score(b.j)||counts.get(a.j.id)-counts.get(b.j.id)||
      (hist.byJob.get(a.j.id)?.last||0)-(hist.byJob.get(b.j.id)?.last||0));
    if(!ok.length)return;
    const {j,g}=ok[0];
    p.list[i]={jobId:j.id,title:j.title,gid:g.gid,name:g.name||'',url:g.url};
    const key=j.id+'|'+g.gid;
    sim.jg.set(key,[...(sim.jg.get(key)||[]),p.at]);
    counts.set(j.id,counts.get(j.id)+1);
    owners.set(owner(j.srcDir),score(j)+1);
    dirty.add(p);used++;left--;
  }
  // Khi lượt thứ 8 thuộc tài khoản không có caption phù hợp, chọn chỗ trống
  // gần cuối nhất. Lúc gửi thật vẫn kiểm tra lại tổng lượt tại giao dịch SQLite.
  for(const option of options)assign(option,false);
  for(let i=options.length-1;left && i>=0;i--)assign(options[i],true);
  const save=x.prepare("UPDATE pplan SET tasks=? WHERE id=? AND locked=0 AND status='cho' AND userDel=0");
  for(const p of dirty)save.run(JSON.stringify(p.list),p.id);
}
module.exports.balance=balance;
