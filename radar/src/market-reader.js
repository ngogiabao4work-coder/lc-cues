'use strict';
const {Worker,workerData,parentPort,isMainThread}=require('node:worker_threads');
const {DatabaseSync}=require('node:sqlite');
const {DB}=require('./db');

function compute(db,kind,args) {
  if (kind==='insights') return require('./item-insights').report(db.db,args[0],Date.now(),db.cdict());
  if (kind==='trend') return db.trend(...args);
  if (kind==='stats') return db.stats(...args);
  if (kind==='market2') return require('./market').market(db,args[0]);
  if (kind==='skip') {
    const s=db.getSettings(), hidden=db.skipHidden(7), day=Date.now()-86400e3;
    return {list:s.skipModels||[],cats:s.skipCats||[],words:s.skipWords||[],budgetOn:!!s.skipBudgetOn,
      budgetMax:s.skipBudgetMax,candidates:db.skipCandidates(30),stats:db.skipCatStats(30),
      hidden,today:hidden.filter(r=>r.capturedAt>day).length};
  }
  throw new Error('Báo cáo không hợp lệ');
}

if (!isMainThread && workerData?.marketFile) {
  // Không chạy constructor DB (khởi tạo, nâng cấp, ghi dữ liệu) ở luồng đọc.
  const x=new DatabaseSync(workerData.marketFile,{readOnly:true});
  x.exec('PRAGMA cache_size=-24000; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON; PRAGMA busy_timeout=1000');
  const meter=require('./lag').lagMeter();
  meter.close();
  meter.observe(x);
  const reader=Object.create(DB.prototype);
  reader.db=x;
  reader.cdict=()=>reader.dictionary;
  parentPort.on('message',({id,kind,args,dictionary,dealers,stock})=>{
    if (dictionary) reader.dictionary=require('./core').compileTaxonomy(dictionary);
    reader.dealerSet=()=>dealers;
    reader.itemsInStock=()=>stock;
    try {
      x.exec('BEGIN');
      const data=compute(reader,kind,args);
      x.exec('COMMIT');
      parentPort.postMessage({id,data,sql:meter.flushSQL()});
    } catch {
      if (x.isTransaction) x.exec('ROLLBACK');
      parentPort.postMessage({id,failed:true});
    }
  });
}

function marketReader(db,revisions,{meter,idleMs=45000,spawn=file=>new Worker(__filename,{workerData:{marketFile:file}})}={}) {
  const file=db.db.prepare('PRAGMA database_list').all().find(r=>r.name==='main')?.file;
  let worker, dictionary, idle, serial=0, closed=false, disabled=!file || process.env.LCR_REPORT_WORKER==='0';
  const pending=new Map();
  function stop(failed) {
    const old=worker;
    clearTimeout(idle);
    worker=dictionary=null;
    if (failed && !disabled) {
      disabled=true;
      if (!closed) db.log('warn','Luồng đọc báo cáo bị ngắt. Radar chuyển sang đọc trực tiếp.');
    }
    for (const p of pending.values()) {clearTimeout(p.timer);p.reject(new Error('Luồng đọc đã dừng'));}
    pending.clear();
    return old?.terminate();
  }
  function start() {
    const current=worker=spawn(file);
    current.on('error',()=>{if(worker===current) void stop(true);});
    current.on('exit',()=>{if(worker===current) void stop(true);});
    current.on('message',({id,data,failed,sql})=>{
      const p=pending.get(id);
      if (!p || worker!==current) return;
      if (failed) return void stop(true);
      if (sql) meter?.workerSQL(sql);
      clearTimeout(p.timer);
      pending.delete(id);
      p.resolve(data);
      if (!pending.size) {
        idle=setTimeout(()=>stop(false),idleMs);
        idle.unref();
      }
    });
  }
  function ask(message) {
    if (pending.size>=8) return Promise.reject(new Error('Đang tính nhiều báo cáo. Vui lòng thử lại.'));
    return new Promise((resolve,reject)=>{
      clearTimeout(idle);
      const id=++serial;
      pending.set(id,{resolve,reject,timer:setTimeout(()=>stop(true),12000)});
      try {
        if (!worker) start();
        const current=db.cdict();
        worker.postMessage({...message,id,dictionary:dictionary===current?null:db.getDict()});
        dictionary=current;
      } catch { void stop(true); }
    });
  }
  const version=kind=>kind==='insights'?[revisions.planVer,revisions.waitVer,revisions.insightVer,new Date().toDateString()].join('/'):[revisions.marketVer,kind==='skip'?revisions.skipVer:0,kind==='market2'?revisions.scanVer:0].join('/');
  async function run(kind,args) {
    for (let i=0;i<2 && !disabled && !closed;i++) {
      // dealerSet có thể ghi nhãn. Việc này và xác nhận hàng còn bán luôn ở luồng chính.
      const dealers=kind==='skip'||kind==='insights'?null:db.dealerSet();
      const stock=kind==='trend'?db.itemsInStock().map(({name})=>({name})):null;
      const stamp=version(kind);
      try {
        const result=await ask({kind,args,dealers,stock});
        // Các báo cáo mở theo yêu cầu dùng một ảnh chụp nhất quán trong giao dịch đọc.
        // Lượt đăng đang chạy có thể đổi planVer liên tục, tránh tính lại trên luồng chính.
        if (kind==='insights' && ['outcomes','caption:single','caption:bundle','bundle-options'].includes(args[0].key)) return result;
        if (version(kind)===stamp) return result;
      } catch (err) { if (!disabled || closed) throw err; }
    }
    if (closed) throw new Error('Radar đang đóng');
    // Dữ liệu liên tục thay đổi hoặc worker lỗi. Đọc nhất quán bằng đường cũ.
    return compute(db,kind,args);
  }
  const insights=new Map();
  function read(kind,args=[]) {
    const key=JSON.stringify([kind,kind==='insights'?[args[0].days,args[0].key]:args,version(kind)]);
    if (kind==='insights') {
      const old=insights.get(key);
      if(old && old.until>Date.now() && !args[0].refresh) return old.promise;
      const promise=run(kind,args);
      insights.set(key,{promise,until:Date.now()+30000});
      if(insights.size>10) insights.delete(insights.keys().next().value);
      promise.catch(()=>{if(insights.get(key)?.promise===promise)insights.delete(key);});
      return promise;
    }
    return revisions.market(key,()=>db.timed?db.timed(kind==='skip'?'tools.read':'market.read',()=>run(kind,args)):run(kind,args));
  }
  return {read,close(){closed=true;return stop(false);},get running(){return !!worker;}};
}
module.exports={marketReader,compute};
