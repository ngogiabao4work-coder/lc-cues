'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lc515-'));
process.env.LCR_DATA_DIR = data;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine, dayKey, capIssues, spinCount } = require('../src/poster');
const { SalesStore } = require('../src/sales');
const { DriveLink } = require('../src/drive');
const { PostSearch } = require('../src/post-search');
const { ViewRevisions, jobTiming } = require('../src/perf');
const { readPostState } = require('../src/post-state');
const { scheduleBackup } = require('../src/backup');
const { startAIWorker } = require('../src/ai');
after(() => fs.rmSync(data, {recursive:true,force:true}));

const DAY = 86400e3;
const now = new Date(2026, 11, 18, 9, 30).getTime();
function fixed(fn) {
  const clock = Date, random = Math.random;
  let seed = 42;
  global.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  try { return fn(); } finally { global.Date = clock; Math.random = random; }
}
function fixture(t) {
  const db = new DB(':memory:'), x = db.db;
  t.after(() => x.close());
  const engine = new PostEngine(db, {recover:false});
  clearInterval(engine.timer);
  const st = engine.store;
  new SalesStore(db, new DriveLink(db));
  db.saveSettings({postDailyTarget:60, postAuto:false, driveRoot:'', postGroupDayMax:3});
  const list = st.saveList({name:'Nhóm thử',groups:Array.from({length:210},(_,i)=>({url:'https://www.facebook.com/groups/demo'+i}))});
  const accs = ['ba','gb','er'];
  for (let i=0;i<24;i++) {
    const id = 'demo-item-'+i, acc=accs[i%3], name='Mẫu '+i;
    db.upsertItems([{id,name,status:'Còn hàng',price:1600000}]);
    st.saveJob({title:name,itemId:id,active:true,acc,captions:{[acc]:'Món thử {giá}'},groupMode:'list',lists:[list],timeMode:'auto'});
  }
  x.prepare("UPDATE pjob SET kind='tong', itemId='', members=? WHERE id=24").run(JSON.stringify([{n:1,itemId:'demo-item-0'},{n:2,itemId:'demo-item-1'}]));
  const pp=x.prepare("INSERT INTO ppost(jobId,acc,gid,status,postedAt,link,buyers) VALUES (?,?,?,?,?,'demo',?)");
  const pl=x.prepare('INSERT INTO plog(jobId,acc,gid,status,t) VALUES (?,?,?,?,?)');
  for (let i=0;i<2700;i++) {
    const a=[1+(i%24),accs[i%3],'demo'+(i%210),['ok','cho_duyet','khong_ro','loi','ok'][i%5],now-(i%12)*DAY-i];
    pp.run(...a,i%4); pl.run(...a);
  }
  return {db,x,engine,st,rev:new ViewRevisions(x)};
}
function rollback(x,fn) {
  x.exec('BEGIN');
  try { return fixed(fn); } finally { x.exec('ROLLBACK'); }
}
// Đường tham chiếu 5.14.1 đọc từng dòng độc lập với truy vấn gom nhóm mới.
function oldDays(st) {
  st.groupDayCount = function(gid,at=Date.now(),sim,acc=null) {
    const start = new Date(at).setHours(0,0,0,0);
    // v5.32.1: có acc thì đếm riêng acc đó
    const posted = acc
      ? this.x.prepare("SELECT COUNT(*) n FROM plog WHERE acc=? AND gid=? AND t>=? AND t<? AND status IN ('ok','cho_duyet','khong_ro')").get(acc,gid,start,start+DAY).n
      : this.x.prepare("SELECT COUNT(*) n FROM plog WHERE gid=? AND t>=? AND t<? AND status IN ('ok','cho_duyet','khong_ro')").get(gid,start,start+DAY).n;
    return posted+((acc ? sim?.g?.get(acc+'|'+gid) : sim?.gd?.get(gid))||[]).filter(t=>t>=start && t<start+DAY).length;
  };
  st.tongClash = function(j,gid,at=Date.now(),sim) {
    const mine=new Set(this.jobItems(j)), start=new Date(at).setHours(0,0,0,0);
    const ids=this.x.prepare("SELECT DISTINCT jobId FROM ppost WHERE gid=? AND jobId!=? AND postedAt>=? AND postedAt<? AND status IN ('ok','cho_duyet','khong_ro')").all(gid,j.id,start,start+DAY).map(r=>r.jobId);
    return [...ids,...(sim?.gj?.get(gid+'|'+dayKey(at))||[])].some(id=>{
      const other=this.job(id);
      return other && other.id!==j.id && this.jobItems(other).some(v=>mine.has(v));
    });
  };
}
function restore(st) { delete st.groupDayCount; delete st.tongClash; st._lr=null; }
test('5.15 · cùng đồng hồ và hạt 42, toàn bộ kế hoạch khớp đường SQL cũ', t => {
  const {x,engine,st}=fixture(t);
  const plan=()=>rollback(x,()=>{
    engine.replan();
    return x.prepare('SELECT acc,day,at,size,tasks FROM pplan ORDER BY acc,day,at,id').all();
  });
  oldDays(st);
  const expected=plan();
  assert.ok(expected.length>0 && expected.some(p=>JSON.parse(p.tasks).length));
  restore(st);
  assert.deepEqual(plan(),expected);
});
test('5.15 · trùng món và giới hạn nhóm với ngày, bài mô phỏng và lưu trữ',t=>{
  const {x,st}=fixture(t);
  const single=st.job(1), bundle=st.job(24), gid='separate', k=gid+'|'+dayKey(now);
  x.prepare("INSERT INTO ppost(jobId,gid,status,postedAt) VALUES (24,?,'ok',?)").run(gid,now);
  x.prepare("INSERT INTO plog(jobId,gid,status,t) VALUES (24,?,'khong_ro',?)").run(gid,now);
  const sim={gj:new Map([[k,[24,24]]]),gd:new Map([[gid,[now,now+DAY]]])};
  function check(job,group,at,extra,expected,n) {
    const run=()=>[st.tongClash(job,group,at,extra),st.groupDayCount(group,at,extra)];
    assert.deepEqual(run(),[expected,n]);
    assert.deepEqual(st.withPlanContext(run),[expected,n]);
  }
  check(single,gid,now,null,true,1);
  check(single,gid,now+DAY,null,false,0);
  check(single,gid,now-DAY,null,false,0);
  check(single,'other',now,null,false,0);
  check(bundle,gid,now,sim,false,2);
  check(st.job(3),gid,now,sim,false,2);
  x.exec("UPDATE ppost SET status='loi' WHERE gid='separate'");
  check(single,gid,now,null,false,1);
  check(single,gid,now,sim,true,2);
  x.exec("UPDATE ppost SET status='cho_duyet' WHERE gid='separate'; UPDATE pjob SET archivedAt=1 WHERE id=24");
  check(single,gid,now,sim,false,2);
});
// JSON của GET /api/post/state trước khi gom truy vấn, bỏ khóa HTTP v.
function originalState(engine,buyerCount) {
  const st=engine.store,x=st.x;
  return st.withPlanContext(()=>{
    const s=st.settings();
    const items=x.prepare("SELECT id,name,status,price,stt FROM items WHERE status!='Đã bán' AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=items.id AND o.cancelledAt=0) ORDER BY name").all();
    const orders=new Map(x.prepare("SELECT itemId,id FROM sales_order WHERE cancelledAt=0 AND recordKey!=''").all().map(o=>[o.itemId,o.id]));
    const jobs=st.jobs().map(j=>{
      const gs=st.groupsOf(j,s),acc=st.accFor(j,s);
      const r=x.prepare("SELECT MAX(postedAt) t,COUNT(*) n,SUM(buyers) b FROM ppost WHERE jobId=? AND status='ok' AND link!=''").get(j.id);
      const manualIssue=st.stockIssue(j,true);
      const stt=x.prepare('SELECT stt FROM items WHERE id=?').get(j.itemId)?.stt;
      return {...j,code:stt?String(stt).padStart(3,'0'):'',priceWarnings:st.priceTextReport(j,s).unsure,nGroups:gs.length,accNow:acc,due:acc&&!manualIssue?st.dueGroups(j,acc,s).length:0,
        manualIssue,setupIssue:j.kind==='tong'?st.tongSetupIssue(j,s):undefined,autoIssue:st.stockIssue(j),refused:st.holdText(j),priceMissing:!!j.itemId&&!st.priceOf(j),saleOrderId:orders.get(j.itemId)||0,
        caps:Object.fromEntries(s.accs.map(a=>{
          const c=st.captionFor(j,a.id);
          return [a.id,{spins:spinCount(c.text),issues:[...capIssues(c.text,s.banned),...(c.missing?['có {giá} nhưng món chưa có giá bán']:[])]}];
        })),item:items.find(i=>i.id===j.itemId)||null,lastAt:r.t||0,posts:r.n||0,buyers:r.b||0};
    });
    const customers=x.prepare('SELECT c.*,p.link,p.groupName,p.acc,j.title FROM pcmt c JOIN ppost p ON p.id=c.postId LEFT JOIN pjob j ON j.id=p.jobId WHERE c.buyer=1 AND c.dismissedAt=0 AND c.verified=? ORDER BY c.seenAt DESC,c.id DESC LIMIT 60');
    return {...engine.status(),settings:{...s,ramp:undefined},jobs,lists:st.lists().map(l=>({...l})),items,customers:customers.all(1),
      unverifiedCustomers:customers.all(0),newBuyers:buyerCount(),reviewCount:st.reviewPublications(1)[0]?.total||0,mixInfo:st.tongMix(),upInfo:st.upSummary(),hourWeights:st.hourWeights()};
  });
}
test('5.15 · toàn bộ JSON /api/post/state và làm mới caption khi giá Kho đổi',t=>{
  const {x,engine,st,rev}=fixture(t);
  const buyers=()=>x.prepare('SELECT COUNT(*) n FROM pcmt WHERE buyer=1 AND handled=0 AND dismissedAt=0 AND verified=1').get().n;
  const json=fn=>rollback(x,()=>JSON.parse(JSON.stringify(fn())));
  oldDays(st);
  const expected=json(()=>originalState(engine,buyers));
  restore(st);
  const state=()=>json(()=>readPostState(engine,buyers,rev.captionVer));
  assert.deepEqual(state(),expected);
  assert.deepEqual(state(),expected);
  const before=rev.captionVer;
  x.exec("UPDATE items SET price=0 WHERE id='demo-item-0'");
  assert.notEqual(rev.captionVer,before);
  const changed=rev.captionVer;
  x.exec("UPDATE items SET priceUp=1550000 WHERE id='demo-item-0'");
  assert.notEqual(rev.captionVer,changed);
  assert.deepEqual(state(),json(()=>originalState(engine,buyers)));
});
test('5.15 · bỏ qua bản mới, đợi nick rảnh và tối đa 30 phút',()=>{
  let clock=now,latest=now-19*3600e3, busy=true, count=0, next;
  scheduleBackup({latest:()=>({at:latest}),busy:()=>busy,run:()=>count++,now:()=>clock,
    later:(fn,ms)=>{next=()=>{clock+=ms;fn();};return {};}});
  next(); assert.equal(count,0);
  next(); assert.equal(count,0);
  busy=false;next();assert.equal(count,1);
  busy=true;next();
  for(let i=0;i<29;i++) next();
  assert.equal(count,1);
  next(); assert.equal(count,2);
});
test('5.15 · needAI nghỉ 60 giây khi rỗng, đổi postsVer thì đọc ngay',async t=>{
  let clock=now, reads=0, tick;
  t.mock.method(Date,'now',()=>clock);
  const rev={postsVer:1};
  startAIWorker({getSettings:()=>({geminiKey:'test',aiDelaySeconds:1,aiMinConfidence:0.6}),
    needAI:()=>{reads++;return []; }},rev,fn=>{tick=fn;});
  await tick();clock+=59999;await tick();assert.equal(reads,1);
  clock++;await tick();assert.equal(reads,2);
  rev.postsVer++;await tick();assert.equal(reads,3);
});
test('5.15 · bộ đếm 30 phút, giới hạn nhật ký, đo cả lỗi bất đồng bộ',async()=>{
  let time=0;const logs=[];
  const {timed,slowJobs}=jobTiming((level,msg)=>logs.push([level,msg]),()=>time);
  assert.equal(timed('a',()=>{time+=200;return 1;}),1);
  assert.deepEqual(slowJobs(),[]);
  timed('a',()=>{time+=250;});
  await assert.rejects(timed('a',async()=>{time+=300;throw Error('test');}));
  assert.deepEqual(slowJobs(),[{name:'a',count:2,max:300}]);
  assert.equal(logs.length,1);
  time+=600000;timed('a',()=>{time+=201;});assert.equal(logs.length,2);
  for(let i=0;i<6;i++)timed('job'+i,()=>{time+=400+i;});
  assert.equal(slowJobs().length,5);
  assert.equal(slowJobs()[0].name,'job5');
  time+=1800000;assert.deepEqual(slowJobs(),[]);
});
test('5.15 · tiếp tục FTS sau khi đóng giữa lượt, sửa, xoá và thêm bài khi tắt',t=>{
  const file=path.join(data,'resume.db');
  let db=new DB(file), x=db.db;
  t.after(()=>x.close());
  x.exec("INSERT INTO posts(id,text) VALUES('a','alpha'),('b','beta'),('c','gamma')");
  let search=new PostSearch(x);
  assert.equal(search.step(2),false);
  x.close();db=new DB(file);x=db.db;
  x.exec("UPDATE posts SET text='delta' WHERE id='a';DELETE FROM posts WHERE id='b';INSERT INTO posts(id,text) VALUES('d','omega')");
  search=new PostSearch(x);assert.equal(search.after,2);
  while(!search.step(1)) {}
  const match=word=>x.prepare('SELECT COUNT(*) n FROM radar_search WHERE radar_search MATCH ?').get(search.match(word)).n;
  for(const word of ['delta','gamma','omega'])assert.equal(match(word),1);
  assert.equal(match('alpha'),0);assert.equal(match('beta'),0);
  x.close();db=new DB(file);x=db.db;
  search=new PostSearch(x);assert.equal(search.step(),true);
  assert.equal(match('delta'),1);
});
test('5.15 · chỉ làm mới điểm khi thay đổi dữ liệu liên quan', t=>{
  const {x,rev}=fixture(t);
  let count=0;const read=()=>rev.scores(()=>++count);
  assert.equal(read(),1);
  x.exec("INSERT INTO posts(id,groupId,akey,intent) VALUES('a','test','abc','OFF')");
  assert.equal(read(),1);
  x.exec("UPDATE posts SET intent='MUA' WHERE id='a'");
  assert.equal(read(),2);
  x.exec("UPDATE posts SET text='demo' WHERE id='a'");
  assert.equal(read(),2);
  x.exec("UPDATE posts SET dupOf='b' WHERE id='a'");
  assert.equal(read(),3);
});

test('5.15 · lịch chỉ gửi ngày đổi, ghép đúng cả ngày bị xoá và sự kiện chuyển ngày',()=>{
  const {calendarDays}=require('../src/calendar-days');
  const {mergeCalendarDays}=require('../public/calendar-days');
  const rows=[0,1,2,3].map(i=>({start:now+i*DAY, id:i}));
  const full={events:rows,now};
  assert.equal(calendarDays(full,null),full);
  const first=mergeCalendarDays(null,calendarDays(full,''));
  const keys=first.parts.map(p=>p.key).join(',');
  const changed={events:[rows[0],{...rows[1],start:now+2*DAY-1000},rows[2]],now:now+1};
  const patch=calendarDays(changed,keys);
  assert.equal(patch.events.length,2);
  first.events.splice(1,1);
  assert.deepEqual(mergeCalendarDays(first,patch).events,changed.events);
  const empty=calendarDays({events:[]},keys);
  assert.deepEqual(mergeCalendarDays(first,empty).events,[]);
  assert.equal(calendarDays(full,keys).events.length,0);
});
