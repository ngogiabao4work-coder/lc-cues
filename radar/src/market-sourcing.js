'use strict';

// Chỉ gọi trong luồng Đã ghi nhớ. Nguồn Radar chỉ đọc, dấu đã xem nằm
// trong tệp nhu cầu. Không tải báo cáo khi Radar quét hoặc khi mở Tổng quan.
const C=require('./core');
const {DAY,active,clean,code,invalid,safeLink}=require('./needs-match');
const {product,compatible,readOffers,comparisons,offerView,compareView}=require('./market-offers');
const {sales,valuations,capital}=require('./market-capital');

const PAGE=15;
function page(rows,b,render=r=>r) {
  const offset=Math.max(0,Math.trunc(Number(b.offset)||0));
  return {total:rows.length,offset,limit:PAGE,rows:rows.slice(offset,offset+PAGE).map(render)};
}
function liveNeeds(engine,scope,now) {
  const rows=[];
  for(const r of engine.rows.values()) {
    if(!active(r) || (r.untilAt && r.untilAt<=now))continue;
    if(scope.days && !r.pinned && r.at<=now-scope.days*DAY)continue;
    if(scope.region && r.region!==scope.region && C.regionOf(r.region)!==scope.region)continue;
    const item=product({brand:r.brand,model:r.model,ptype:r.type,text:r.text||r.model},engine.dict);
    if(scope.ptype && C.catGroup(item.type)!==scope.ptype)continue;
    rows.push({item,customer:r.person?'fb:'+r.person:r.id,id:r.id,name:r.name,source:r.source,
      min:r.min,max:r.max,url:r.url,at:r.at,pinned:r.pinned});
  }
  return rows;
}

function hunt(offers,needs,seen,b) {
  const wanted=new Map(),buyers=new Map();
  for(const n of needs) {
    if(!n.item.sku)continue;
    if(!wanted.has(n.item.sku))wanted.set(n.item.sku,[]);
    wanted.get(n.item.sku).push(n);
  }
  const matches=[];
  for(const row of offers) {
    if(!row.url || row.contacted || !wanted.has(row.item.sku))continue;
    if(seen.has(row.token)!==(b.seen===true))continue;
    if(b.token && row.token!==b.token)continue;
    if(!buyers.has(row.item.key)) {
      const unique=new Map();
      const choices=wanted.get(row.item.sku).filter(n=>compatible(n.item,row.item))
        .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.max-a.max||b.at-a.at);
      for(const n of choices)if(!unique.has(n.customer))unique.set(n.customer,n);
      buyers.set(row.item.key,unique);
    }
    const people=buyers.get(row.item.key);
    const exclude='fb:'+row.seller;
    const count=people.size-Number(people.has(exclude));
    if(count)matches.push({row,people,count,exclude});
  }
  return page(matches,b,({row,people,count,exclude})=>{
    const customers=[];
    const start=Math.max(0,Math.trunc(Number(b.buyerOffset)||0));
    let index=0;
    for(const [key,n] of people) {
      if(key===exclude || index++<start)continue;
      customers.push({id:n.id,name:n.name,source:n.source,min:n.min,max:n.max,url:safeLink(n.url,true),
        gap:n.max && row.price ? n.max-row.price : null});
      if(customers.length===5)break;
    }
    return {...offerView(row),count,customers};
  });
}

class MarketSourcing {
  constructor(engine) {
    this.engine=engine;
    this.x=engine.x;
    this.db=engine.db;
    this.db.exec('CREATE TABLE IF NOT EXISTS hunt_seen(token TEXT PRIMARY KEY,seenAt INTEGER NOT NULL)');
    this.changes=this.x.prepare('SELECT total_changes() writes');
  }

  invalidate(changes) {
    if(changes.includes('*')||changes.includes('offers'))this.cache=null;
    if(changes.includes('*')||changes.includes('sales'))this.history=null;
  }

  snapshot(scope,now) {
    const key=JSON.stringify([scope,this.changes.get().writes]);
    if(this.cache?.key===key && now<this.cache.until)return this.cache;
    const offers=readOffers(this.x,this.engine.dict,this.engine.blocked,scope,now);
    const expiry=offers.length?offers.at(-1).at+scope.days*DAY:Infinity;
    this.cache={key,offers,until:Math.min(now+60000,expiry)};
    return this.cache;
  }

  read(action,b,now) {
    this.at=now;
    const hunting=action==='hunt'||action==='huntSeen';
    const days=Number(b.days);
    const scope=hunting ? {days:7,region:'',ptype:''} : {
      days:[1,3,7,14,30].includes(days)?days:7,
      region:b.region==='HCM'?'HCM':'',
      ptype:clean(b.ptype,40)
    };
    const cache=this.snapshot(scope,now);
    const {offers}=cache;
    if(action==='huntSeen') {
      const token=clean(b.token);
      if(!offers.some(r=>r.token===token))invalid('Bài đã thay đổi hoặc hết hạn. Tải lại danh sách.',409);
      this.db.prepare('INSERT OR IGNORE INTO hunt_seen VALUES(?,?)').run(token,now);
      return {ok:true};
    }
    if(action==='hunt') {
      this.db.prepare('DELETE FROM hunt_seen WHERE seenAt<=?').run(now-30*DAY);
      const seen=new Set(this.db.prepare('SELECT token FROM hunt_seen').all().map(r=>r.token));
      return hunt(offers,liveNeeds(this.engine,{},now),seen,b);
    }
    const query=code(clean(b.q,80));
    if(action==='offers') {
      cache.compared??=comparisons(offers);
      const rows=cache.compared.filter(({low,warning,row})=>{
        if(b.filter==='low' && !low)return false;
        if(b.filter==='uncertain' && !warning)return false;
        const {brand,model,variant}=row.item;
        return !query || code(brand+model+variant).includes(query);
      });
      return page(rows,b,compareView);
    }
    const needs=liveNeeds(this.engine,scope,now);
    const key=JSON.stringify([scope.ptype,this.changes.get().writes]);
    if(this.history?.key!==key || now>=this.history.until) {
      this.history={key,sold:sales(this.x,this.engine.dict,scope.ptype,now),until:now+60000};
    }
    const result=action==='valuation' ? {rows:valuations(offers,this.history.sold,needs)} :
      capital(offers,this.history.sold,needs,b.dimension);
    const rows=result.rows.filter(r=>!query || code(r.label).includes(query));
    return {...page(rows,b),missing:result.missing||0};
  }
}

module.exports={MarketSourcing};
