'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
const C=require('./core');
const {Needs}=require('./needs');
const {readDict}=require('./dict-file');

if(!isMainThread && workerData?.needsFile) {
  const x=new DatabaseSync(workerData.source,{readOnly:true});
  const local=new DatabaseSync(workerData.needsFile);
  x.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=800');
  let engine,stamp;
  parentPort.on('message',({id,changes,action,body})=>{
    if(id===undefined && action==='close'){ x.close();local.close();parentPort.close();return; }
    try {
      const dictFile=workerData.dict;
      const mtime=fs.statSync(dictFile,{throwIfNoEntry:false})?.mtimeMs;
      if(!engine||mtime!==stamp) {
        const dict=mtime?readDict(dictFile):require('./taxonomy.default.json');
        engine=new Needs(x,local,C.compileTaxonomy(dict));
        stamp=mtime;
      }
      engine.sync(changes);
      const data=engine.run(action,body);
      parentPort.postMessage({id,data});
    } catch(e) {
      // Không chuyển câu SQL hay nội dung bài về nhật ký chung.
      if(!e.http)engine=null;
      parentPort.postMessage({id,error:e.http?e.message:'Chưa đọc được danh sách nhu cầu. Thử lại sau.',http:e.http||503});
    }
  });
}

// Chỉ ghi mã đã đổi vào bảng tạm trong giao dịch nguồn. Rollback cũng hủy dấu.
// Không gửi bản ghi người mua qua các tuyến đồng bộ kho hoặc website.
function customerNeeds(db,dataDir) {
  const sql=db.db,source=sql.prepare('PRAGMA database_list').all().find(r=>r.name==='main')?.file;
  let worker,serial=0,closed=false,timer,first,nextSweep=0;
  const pending=new Map();
  sql.exec('CREATE TEMP TABLE needs_dirty(k TEXT PRIMARY KEY) WITHOUT ROWID');
  for(const [table,columns] of Object.entries({
    posts:'text,intent,author,authorId,anon,akey,own,dupOf,status,statusAt,link,brand,model,ptype,price,sold,postedApprox,region',
    authors:'list,akey',items:'status,name,price',pjob:'price,title,active,archivedAt,status,kind',
    sales_order:'itemId,cancelledAt',sales_lead:'itemId,stage',item_sold_local:'itemId',
    itemdir:'dir',drivedirs:'place',kg_item:'job,state'
  })) {
    for(const event of ['INSERT','DELETE','UPDATE']) {
      const old=event==='DELETE', pre=old?'OLD':'NEW';
      const condition=table==='posts'?"intent='MUA'":table==='pjob'?"kind='kygui'":'';
      const when=condition?' WHEN '+pre+'.'+condition+(event==='UPDATE'?' OR OLD.'+condition:''):'';
      const k=table==='posts'?"'p:'||"+pre+'.id':table==='authors'?"'*'":"'stock'";
      sql.exec(`CREATE TEMP TRIGGER nd_${table}_${event} AFTER ${event}${event==='UPDATE'?' OF '+columns:''} ON ${table}${when}
        BEGIN INSERT INTO needs_dirty VALUES(${k}) ON CONFLICT DO NOTHING; END;`);
    }
  }
  // Chỉ các cột dùng trong báo cáo mới làm mất bộ nhớ đệm. Ghi thống kê
  // tài khoản hoặc nhật ký lúc quét không buộc đọc lại hàng nghìn bài.
  for(const [table,columns] of Object.entries({
    posts:'intent,own,dupOf,status,sold,text,price,priceRaw,author,authorId,anon,akey,link,brand,model,ptype,region,postedApprox,capturedAt',
    sales_order:'itemId,itemName,amount,at,cancelledAt,notionState',item_sold_local:'itemId,orderId,soldAt,saleDate,price',
    items:'name,stt,status,cost,soldPrice,saleDate',item_entry:'ref,entered'
  })) {
    for(const event of ['INSERT','DELETE','UPDATE']) {
      const check=event==='UPDATE'?"OLD.intent='BAN' OR NEW.intent='BAN'":event==='DELETE'?"OLD.intent='BAN'":"NEW.intent='BAN'";
      const offers=table==='posts';
      sql.exec(`CREATE TEMP TRIGGER market_${table}_${event} AFTER ${event}${event==='UPDATE'?' OF '+columns:''}
        ON ${table}${offers?' WHEN '+check:''}
        BEGIN INSERT INTO needs_dirty VALUES('${offers?'offers':'sales'}') ON CONFLICT DO NOTHING; END;`);
    }
  }
  const read=sql.prepare('SELECT k FROM needs_dirty LIMIT 501'),clear=sql.prepare('DELETE FROM needs_dirty');
  const failure=()=>Object.assign(Error('Chưa kết nối được mục Đã ghi nhớ. Thử lại sau.'),{http:503});
  function fail(w) {
    if(worker!==w)return;
    worker=null;
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(failure());}
    pending.clear();
  }
  function start() {
    const w=worker=new Worker(__filename,{workerData:{source,needsFile:source+'.needs.sqlite',dict:path.join(dataDir,'taxonomy.json')}});
    w.on('error',()=>fail(w));
    w.on('exit',()=>fail(w));
    w.on('message',m=>{
      const p=pending.get(m.id);
      if(!p)return;
      clearTimeout(p.timer);
      pending.delete(m.id);
      if(m.error)p.reject(Object.assign(Error(m.error),{http:m.http}));
      else p.resolve(m.data);
    });
    w.unref();
    return w;
  }
  async function run(action,body={}) {
    if(!source||closed)throw failure();
    const changes=read.all().map(r=>r.k);
    if(!changes.length && action==='sync' && worker && Date.now()<nextSweep)return;
    nextSweep=Date.now()+60000;
    const w=worker||start();
    if(changes.length)clear.run();
    const id=++serial;
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{
        if(worker===w){fail(w);void w.terminate();}
      },30000);
      pending.set(id,{resolve,reject,timer:timeout});
      w.postMessage({id,changes:changes.length>500?['*']:changes,action,body});
    });
  }
  function pulse() {
    if(!closed&&!pending.size)void run('sync').catch(()=>{});
  }
  // Khởi tạo sau khi máy chủ đã giữ cổng. Không chạy cho lần mở app thứ hai.
  function listen() {
    first=setTimeout(pulse,900);first.unref();
    timer=setInterval(pulse,5000);timer.unref();
  }
  async function close() {
    clearTimeout(first);clearInterval(timer);closed=true;
    const w=worker;
    if(!w)return;
    await new Promise(resolve=>{
      const t=setTimeout(()=>{void w.terminate();resolve();},1200);
      w.once('exit',()=>{clearTimeout(t);resolve();});
      w.postMessage({action:'close'});
    });
  }
  return {run,listen,close};
}
module.exports={customerNeeds};
