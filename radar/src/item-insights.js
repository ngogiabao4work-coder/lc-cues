'use strict';
const {consignCode}=require('./consign-stock');
// Ngày nhập lưu trên máy, đồng bộ kho không ghi đè.
const DAY=86400000;
const day=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,10);
const span=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/DAY);
const valid=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(Date.parse(s)).toISOString().slice(0,10)===s;
function saveDate(x,{key,date}={},now=Date.now()) {
  const reject=message=>{throw Object.assign(new Error(message),{http:400});};
  if(typeof key!=='string'||!key||typeof date!=='string'||(date && (!valid(date)||date<'2000-01-01'||date>day(now))))
    reject('Chọn ngày nhập hợp lệ, không quá hôm nay.');
  const row=inventory(x,now).find(r=>r.key===key);
  if(!row || row.kind==='bundle') reject('Món không còn trong kho.');
  if(date && row.end && date>row.end) reject('Ngày nhập phải trước hoặc trùng ngày bán hay trả.');
  if(date) x.prepare('INSERT INTO item_entry(ref,entered) VALUES(?,?) ON CONFLICT(ref) DO UPDATE SET entered=excluded.entered').run(key,date);
  else x.prepare('DELETE FROM item_entry WHERE ref=?').run(key);
  return {ok:true};
}
function inventory(x,now) {
  const dates=new Map(x.prepare('SELECT ref,entered FROM item_entry').all().map(r=>[r.ref,r.entered]));
  const rows=[];
  function add(key,kind,name,code,price,state,end,priceKey,job=null) {
    const entered=dates.get(key)||'', until=end||(['available','held'].includes(state)?day(now):'');
    const age=entered&&until&&until>=entered?span(entered,until):null;
    rows.push({key,kind,name,code,price,state,end,entered,age,priceKey,job});
  }
  const owned=x.prepare(`SELECT i.id,i.stt,i.name,i.price,i.status,i.saleDate,
    l.saleDate localDate,l.soldAt,o.at,COALESCE(l.price,o.amount,i.soldPrice) soldPrice,
    i.qty<2 AND EXISTS(SELECT 1 FROM sales_lead s WHERE s.itemId=i.id AND s.stage='deposit') held,
    EXISTS(SELECT 1 FROM itemdir m JOIN drivedirs d ON m.dir=d.dir WHERE m.itemId=i.id AND d.place='ban') moved
    FROM items i LEFT JOIN item_sold_local l ON l.itemId=i.id
    LEFT JOIN sales_order o ON o.itemId=i.id AND o.cancelledAt=0`).all();
  for(const i of owned) {
    const sold=i.status==='Đã bán'||i.soldAt||i.at||i.moved;
    const end=sold && ([i.localDate,i.saleDate].find(valid)||((i.soldAt||i.at)&&day(i.soldAt||i.at)))||'';
    add('i:'+i.id,'own',i.name,i.stt?String(i.stt).padStart(3,'0'):'',
      sold?i.soldPrice:i.price,sold?'sold':i.status!=='Còn hàng'?'other':i.held?'held':'available',end,i.id);
  }
  for(const k of x.prepare(`SELECT k.id,k.job,k.name,k.asking,k.final,k.state,k.closedAt,j.price
    FROM kg_item k LEFT JOIN pjob j ON j.id=k.job`).all()) {
    add('k:'+k.id,'kg',k.name,consignCode(k.id),k.final||k.price||k.asking,k.state==='open'?'available':k.state,
      k.closedAt?day(k.closedAt):'',k.job?'kg:'+k.job:null,k.job);
  }
  for(const j of x.prepare(`SELECT j.id,j.kind,j.title,j.price,j.status,j.archivedAt FROM pjob j
    LEFT JOIN kg_item k ON k.job=j.id WHERE j.kind='tong' OR (j.kind='kygui' AND k.id IS NULL)`).all()) {
    const bundle=j.kind==='tong';
    add((bundle?'b:':'j:')+j.id,bundle?'bundle':'kg',j.title,(bundle?'T':'KG')+j.id,j.price,
      j.status==='daban'?'sold':j.archivedAt?'other':'available','',bundle?null:'kg:'+j.id,j.id);
  }
  return rows;
}
const LIVE="p.status='ok' AND COALESCE(p.link,'')!=''";
function metric(){
  return {sends:0,live:0,pending:0,failed:0,engaged:0,asks:0,unknown:0,people:new Set()};
}
function count(m,p) {
  if(p.id!==m.last) {
    m.last=p.id; m.sends++;
    if(p.live)m.live++;
    if(p.status==='cho_duyet')m.pending++;
    if(['tu_choi','khong_len'].includes(p.status))m.failed++;
  }
  if(p.live && p.comment) {
    if(m.asked!==p.id){m.asked=p.id;m.engaged++;}
    m.asks++;
    const person=p.authorId?.trim();
    if(person)m.people.add(person);
    else m.unknown++;
  }
}
function finish({people,last,asked,...m}) {
  return {...m,buyers:people.size};
}
function report(x,{days=30,key=''}={},now=Date.now(),dict) {
  const from=days?new Date(new Date(now).setHours(0,0,0,0)).setDate(new Date(now).getDate()-days+1):0;
  if (key==='outcomes') return require('./post-outcomes').outcomes(x,from,now,day,breakdown(true));
  if (key==='caption:single' || key==='caption:bundle') return captionSuggestion(x,from,now,key==='caption:bundle');
  if (key==='bundle-options') return bundleOptions(x,dict);
  const all=inventory(x,now), selected=key?all.filter(r=>r.key===key):all;
  if(key&&!selected.length) return {missing:true};
  const map=new Map(selected.map(r=>[r.key,metric()]));
  // Không duyệt cả lịch sử cho một cây. Tách món kho khỏi bài tổng và ký gửi.
  const jobs=new Map(selected.filter(r=>r.job).map(r=>[r.job,r.key]));
  const history=new Map();
  const compare=key?breakdown():null;
  for(const own of [true,false]){
    if(key && own!==(selected[0].kind==='own'))continue;
    if(!own&&!jobs.size)continue;
    const field=own?'itemId':'jobId';
    const ref=val=>own?'i:'+val:jobs.get(val);
    const where=(own?'':"p.itemId='' AND ")+(key?'p.'+field+'=?':own?"p.itemId!=''":'1');
    const args=key?[own?key.slice(2):selected[0].job]:[];
    const id='p.'+field;
    const summary=x.prepare(`SELECT ${id} ref,MIN(p.postedAt) firstAt,MAX(p.postedAt) lastAt
      FROM ppost p WHERE p.postedAt>0 AND ${where} GROUP BY ${id}`);
    for(const h of summary.iterate(...args))history.set(ref(h.ref),h);
    const fields=key?'p.gid,p.groupName,p.acc,p.text,p.coverInfo,p.priceAt,':'';
    const query=x.prepare(`SELECT ${fields}p.id,${id} ref,p.status,(${LIVE}) live,c.id comment,c.authorId
      FROM ppost p LEFT JOIN pcmt c ON c.postId=p.id AND c.buyer=1 AND c.verified=1 AND c.dismissedAt=0
      WHERE p.postedAt BETWEEN ? AND ? AND ${where} ORDER BY p.postedAt,p.id`);
    for(const p of query.iterate(from,now,...args)) {
      const m=map.get(ref(p.ref));
      if(m)count(m,p);
      if(compare)compare.add(p);
    }
  }
  const rows=selected.map(({priceKey,job,...r})=>{
    const h=history.get(r.key);
    return {...r,...finish(map.get(r.key)),first:h?.firstAt||0,last:h?.lastAt||0};
  });
  const wanted=demand(x,rows,now,dict);
  for(const r of rows){
    r.demand=wanted.get(r.key)??null;
    r.advice=assess(r);
    r.priority=r.state==='available' && r.kind!=='bundle' && r.advice.type==='check' && (r.price>=10000000||r.age>30);
  }
  if(!key)return {at:now,today:day(now),rows};
  const prices=selected[0].priceKey?x.prepare(`SELECT at,oldPrice,newPrice,kind FROM item_price_log
    WHERE itemId=? AND kind IN ('dang','web','up') ORDER BY at DESC,id DESC LIMIT 100`).all(selected[0].priceKey):[];
  return {at:now,today:day(now),row:rows[0],prices,details:compare.finish()};
}
module.exports={report,saveDate,day,inventory,valid};

function captionSuggestion(x,from,now,bundle) {
  const {identify}=require('../public/random-caption');
  const samples=new Map();
  const query=x.prepare(`SELECT p.id,p.text,1 live,c.id comment,c.authorId
    FROM ppost p LEFT JOIN pcmt c ON c.postId=p.id AND c.buyer=1 AND c.verified=1 AND c.dismissedAt=0
    WHERE ${LIVE} AND p.postedAt BETWEEN ? AND ? ORDER BY p.postedAt,p.id`);
  let last,layout;
  for(const p of query.iterate(from,now)) {
    if(last!==p.id) {
      last=p.id;
      layout=identify(p.text,bundle);
    }
    if(layout<0)continue;
    if(!samples.has(layout))samples.set(layout,{...metric(),layout});
    count(samples.get(layout),p);
  }
  const eligible=Array.from(samples.values(),finish).filter(r=>r.live>=5 && r.buyers>=2 && r.engaged>=2);
  eligible.sort((a,b)=>b.engaged/b.live-a.engaged/a.live || b.buyers-a.buyers || b.live-a.live);
  return {suggestion:eligible[0]||null};
}

function bundleOptions(x,dict) {
  const {extractProduct}=require('./core');
  const brands=new Map(),bands=new Map();
  const add=(map,label,id)=>{
    if(!map.has(label))map.set(label,[]);
    map.get(label).push(id);
  };
  const rows=x.prepare(`SELECT i.id,i.name,i.price,i.webSpec FROM items i WHERE i.status='Còn hàng'
    AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0)
    AND (i.qty>1 OR NOT EXISTS (SELECT 1 FROM sales_lead l WHERE l.itemId=i.id AND l.stage='deposit'))
    AND NOT EXISTS (SELECT 1 FROM itemdir m JOIN drivedirs d ON d.dir=m.dir WHERE m.itemId=i.id AND d.place='ban')
    ORDER BY i.price,i.name`);
  for(const r of rows.iterate()) {
    let brand;
    try {brand=JSON.parse(r.webSpec||'{}')?.brand;} catch { /* Dữ liệu cũ chỉ có tên. */ }
    if(typeof brand!=='string' || !brand.trim())brand=dict && extractProduct(r.name,dict).brand;
    if(brand)add(brands,brand.trim(),r.id);
    if(r.price>0) {
      const label=r.price<2e6?'Dưới 2 triệu':r.price<5e6?'2 đến dưới 5 triệu':r.price<1e7?'5 đến dưới 10 triệu':'Từ 10 triệu';
      add(bands,label,r.id);
    }
  }
  const options=map=>Array.from(map,([label,ids])=>({label,ids})).filter(g=>g.ids.length>1);
  return {groups:[...options(brands).sort((a,b)=>a.label.localeCompare(b.label,'vi')),...options(bands)]};
}

// Chỉ đếm mức A (hãng và model/từ khóa khớp) của Khớp hàng, không tính gần giá.
function demand(x,rows,now,dict){
  const out=new Map();
  if(!dict)return out;
  const {prepare,matches}=require('./radar-stock');
  const owned=new Map(x.prepare('SELECT id,keys,keysMine FROM items WHERE keysMine=1').all().map(r=>['i:'+r.id,r.keys]));
  const brands=new Map();
  for(const r of rows) {
    if(r.kind==='bundle'||r.state!=='available')continue;
    let keys;
    try{keys=JSON.parse(owned.get(r.key)||'[]');}catch{continue;}
    const it=prepare({id:r.key,name:r.name,price:r.price,keysMine:owned.has(r.key),keys},dict);
    if(!it.brand)continue;
    if(!brands.has(it.brand))brands.set(it.brand,[]);
    brands.get(it.brand).push(it);
    out.set(r.key,0);
  }
  if(!brands.size)return out;
  const q=x.prepare(`SELECT brand,model,ptype,text,intent,own,dupOf FROM posts WHERE intent='MUA' AND own=0
    AND dupOf IS NULL AND COALESCE(status,'')!='xoa' AND COALESCE(postedApprox,capturedAt) BETWEEN ? AND ?`);
  for(const p of q.iterate(now-14*DAY,now)){
    const items=brands.get(p.brand);
    if(items)for(const m of matches(p,items))if(m.level==='A')out.set(m.id,out.get(m.id)+1);
  }
  return out;
}
function assess(r){
  const result=(type,label,why)=>({type,label,why});
  if(r.state!=='available')return result('closed',({held:'Giữ cọc',returned:'Đã trả chủ',sold:'Đã bán'})[r.state]||'Đã tắt','Không đề xuất tăng đăng cho món đã ngừng bán hoặc đang giữ cọc.');
  if(r.kind==='bundle')return result('bundle','Bài tổng','Đánh giá chung cả bài, không gán lượt hỏi cho một cây.');
  if(r.sends>=10 && r.live*2<r.sends)return result('check','Kiểm tra duyệt',`Chỉ ${r.live}/${r.sends} lượt có link. Kiểm tra nhóm, bài đang chờ và các lượt cần đối soát trước khi sửa nội dung.`);
  if(r.buyers>=5 && r.live>=10)return result('follow','Nhiều khách hỏi','Ít nhất 5 khách đã hỏi nhưng cây vẫn đang bán. Xem lại tư vấn, giá và phản hồi của khách.');
  if(r.live>=3 && r.buyers>=2 && r.buyers*4>=r.live)return result('promote','Có tiềm năng','Có ít nhất 2 khách và đạt 1 khách trên 4 bài đã lên. Thử ưu tiên thêm nhóm phù hợp.');
  if(r.demand>=3 && r.live<5)return result('promote','Đang được tìm',`Có ${r.demand} bài tìm mua khớp trong 14 ngày. Thử giới thiệu cho người đang tìm.`);
  if(r.live<10 || (r.buyers<2 && r.unknown>0))return result('wait','Chưa đủ dữ liệu',r.unknown?'Có lượt hỏi chưa xác định được người. Kiểm tra bình luận trước khi đánh giá.':'Cần thêm bài đã lên và thời gian quan sát. Chưa nên kết luận từ ít lượt đăng.');
  if(r.buyers<=1 && r.live>=20 && r.age>30)return result('check','Tồn lâu, ít hỏi','Đã tồn hơn 30 ngày, ít nhất 20 bài lên và tối đa 1 khách có mã. Kiểm tra tin nhắn riêng, so giá và thử đổi ảnh bìa trước khi cân nhắc điều chỉnh giá.');
  if(r.buyers<=1)return result('check','Thử đổi nội dung','Ít nhất 10 bài đã lên nhưng chỉ có tối đa 1 khách có mã. Thử đổi ảnh bìa hoặc câu mở đầu và kiểm tra tin nhắn riêng.');
  return result('normal','Theo dõi','Theo dõi thêm ở cùng nhóm và cùng mức giá để so sánh công bằng.');
}
module.exports.assess=assess;

function breakdown(withOrders=false){
  const currency=new Intl.NumberFormat('vi-VN');
  const sections={groups:new Map(),accounts:new Map(),captions:new Map(),covers:new Map(),prices:new Map()};
  let last,active;
  function bucket(section,k,label,p,photo=false){
    const map=sections[section];
    if(!map.has(k))map.set(k,{...metric(),label});
    const row=map.get(k);
    if(photo)row.photo=p.id;
    return row;
  }
  function add(p,ordersOnly=false){
    if(last!==p.id){
      last=p.id;
      let cover;
      if(p.coverInfo)try{cover=JSON.parse(p.coverInfo);}catch{}
      const text=(p.text||'').replace(/\s+/g,' ').trim();
      active=[
        bucket('groups',p.gid||p.groupName,p.groupName||p.gid||'Chưa rõ nhóm',p),
        bucket('accounts',p.acc,p.acc||'Chưa rõ tài khoản',p),
        bucket('captions',text,text.slice(0,600)+(text.length>600?'…':'')||'Thiếu nội dung',p),
        bucket('covers',cover?.id?cover.id+'/'+cover.n:cover?.n===0?'none':'unknown',
          cover?.id?'Ảnh đầu · '+cover.n+' ảnh · '+cover.id.slice(0,6):cover?.n===0?'Không ảnh':'Chưa ghi nhận ảnh',p,!!cover?.id),
        bucket('prices',p.priceAt||0,p.priceAt>0?currency.format(p.priceAt)+' ₫':'Chưa rõ giá lúc đăng',p)
      ];
      if(withOrders) for(const row of active) row.orders=(row.orders||0)+p.orders;
    }
    if(!ordersOnly) for(const m of active)count(m,p);
  }
  return {add,finish:()=>Object.fromEntries(Object.entries(sections).map(([key,map])=>{
    const list=Array.from(map.values(),finish);
    list.sort((a,b)=>b.buyers-a.buyers||b.engaged-a.engaged||b.live-a.live||b.sends-a.sends);
    if(withOrders) {
      const inquiries=list.filter(row=>row.buyers||row.unknown).slice(0,30);
      const sales=list.filter(row=>row.orders).sort((a,b)=>b.orders-a.orders).slice(0,30);
      return [key,{total:list.length,rows:[...new Set([...sales,...inquiries,...list.slice(0,30)])]}];
    }
    return [key,{total:list.length,rows:list.slice(0,30)}];
  }))};
}
