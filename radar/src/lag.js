'use strict';
const {performance}=require('node:perf_hooks');
const jobs=new Set(['inventory.pulse','tong.build','tong.upload','poster.tick','scanner.page','pool.minute','post-search.step',
  'ai.worker','deploy.pulse','backup','db.stockMatches','db.cleanup','market.read','tools.read']);
const actions=new Set(['tong.open','tong.add','tong.photo','tong.move','tong.caption','tong.preview','tong.save','button','tab','input','scroll','select','key','click']);
const tabs=new Set(['home','radar','cmt','post','stock','web','mkt','grp','ctl','set','who','tools','raw','other']);
const tables=new Set(['posts','ppost','pjob','items','pplan','plog','prun','pcmt','comments','groups','settings','itemdir','pact','drivedirs','authors','sales_order']);
const round=n=>Math.round(n*10)/10;
const clean=(set,key)=>set.has(key)?key:'other';

// Các tên API lấy từ bảng route cố định của máy chủ, không nhận URL tự do.
// Tách riêng các vòng đệm để một đợt truy vấn không đẩy hết mẫu tài nguyên.
function lagMeter(clock=Date.now) {
  const rows={api:360,sql:120,job:180,host:65,delay:120};
  const buffers=Object.fromEntries(Object.keys(rows).map(k=>[k,[]]));
  let lastAction=-Infinity;
  const running=new Set();
  function add(kind,name,ms,extra={}) {
    const a=buffers[kind];
    if(a.length>=rows[kind])a.shift();
    a.push({at:clock(),name,ms:round(ms),...extra});
  }
  const cpu=process.cpuUsage;
  let previous=cpu(),last=performance.now(),beat=last;
  const timer=setInterval(()=>{
    const now=performance.now(),gap=now-beat-100;beat=now;
    if(gap>=30)add('delay','eventLoop',gap);
    if(now-last<980)return;
    const usage=cpu(),dt=now-last;
    add('host','node',dt,{cpu:round((usage.user+usage.system-previous.user-previous.system)/dt/10),
      rssMB:round(process.memoryUsage.rss()/1048576)});
    last=now;previous=usage;
  },100);
  timer.unref();
  function snapshot(list) {
    const at=clock(),cut=at-60000;
    const ui=Array.isArray(list)?list.slice(-180).filter(v=>v && Number.isSafeInteger(v.at) &&
      v.at>=cut && v.at<=at+100 && Number.isFinite(v.ms) && v.ms>=0 && v.ms<=60000)
      .map(v=>({at:v.at,tab:clean(tabs,v.tab),name:clean(actions,v.name),ms:round(v.ms)})):[];
    const inProgress=Array.from(running,r=>({name:r.name,elapsed:Math.max(0,at-r.start)}));
    return {at,ui,inProgress,...Object.fromEntries(Object.entries(buffers).map(([k,a])=>[k,a.filter(v=>v.at>=cut)]))};
  }
  function observe(x) {
    const prepare=x.prepare;
    x.prepare=function(sql,...args) {
      const st=prepare.call(this,sql,...args);
      for(const op of ['get','all','run']) {
        const fn=st[op];
        st[op]=function(...values){
          const start=performance.now();
          try{return fn.apply(this,values);}
          finally{
            const ms=performance.now()-start;
            if(ms>=15) {
              const table=/\b(?:from|into|update)\s+(\w+)/i.exec(sql)?.[1]?.toLowerCase();
              add('sql',op+'.'+clean(tables,table),ms);
            }
          }
        };
      }
      return st;
    };
    return ()=>{x.prepare=prepare;};
  }
  return {observe,snapshot,close:()=>clearInterval(timer),
    flushSQL() { return buffers.sql.splice(0); },
    workerSQL(rows) {
      for (const r of rows) {
        const [op,table]=String(r.name).split('.');
        if (['get','all','run'].includes(op) && Number.isFinite(r.ms))
          add('sql',op+'.'+clean(tables,table),r.ms,{at:r.at,worker:true});
      }
    },
    begin(key) {
      if (running.size>=32) return;
      const token={name:clean(jobs,key),start:clock()};
      running.add(token);
      return ()=>running.delete(token);
    },
    api:(key,ms)=>add('api',key,ms),
    job:(key,ms)=>add('job',clean(jobs,key),ms),
    touch:()=>{lastAction=clock();}, active:()=>clock()-lastAction<1800};
}
module.exports={lagMeter};
