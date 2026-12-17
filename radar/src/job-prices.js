'use strict';
const P=require('./price-sync');
const column='Giá phụ Radar';
const parsePage=prop=>(prop?.rich_text||[]).map(t=>t.plain_text??t.text?.content??'').join('');
const fail=msg=>{throw Object.assign(Error(msg),{http:409});};
function decode(text) {
  if(!text.trim())return {};
  let rows;
  try{rows=JSON.parse(text);}catch{fail('Cột Giá phụ Radar sai định dạng');}
  if(!rows || Array.isArray(rows) || typeof rows!=='object')fail('Kiểm tra cột Giá phụ Radar');
  return Object.fromEntries(Object.entries(rows).map(([ref,arr])=>{
    if(!/^[a-z0-9-]+$/i.test(ref))fail('Mã bài trong Giá phụ Radar không hợp lệ');
    return [ref,P.extraPrices(arr)];
  }));
}
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function install(x) {
  if(!x.prepare("SELECT 1 FROM pragma_table_info('pjob') WHERE name='extraPrices'").get())
    x.exec("ALTER TABLE pjob ADD COLUMN extraPrices TEXT NOT NULL DEFAULT '[]'; ALTER TABLE pjob ADD COLUMN extraRef TEXT NOT NULL DEFAULT ''; ALTER TABLE pjob ADD COLUMN ignoredPrices TEXT NOT NULL DEFAULT '[]'");
  if(!x.prepare("SELECT 1 FROM pragma_table_info('item_price_log') WHERE name='jobId'").get())
    x.exec('ALTER TABLE item_price_log ADD COLUMN jobId INTEGER NOT NULL DEFAULT 0');
}
function write(x,j,extra,by,ref=j.extraRef) {
  const previous=j.extraPrices||[];
  if(eq(previous,extra)&&ref===j.extraRef)return;
  const at=Date.now(), item=j.itemId||'kg:'+j.id;
  const log=x.prepare('INSERT INTO item_price_log(itemId,oldPrice,newPrice,at,kind,[by],jobId) VALUES(?,?,?,?,?,?,?)');
  for(const key of new Set([...previous,...extra].map(r=>r.key))){
    const a=previous.find(r=>r.key===key)?.price||0,b=extra.find(r=>r.key===key)?.price||0;
    if(a!==b)log.run(item,a,b,at,'phu:'+key,by,j.id);
  }
  x.prepare('UPDATE pjob SET extraPrices=?,extraRef=?,updatedAt=MAX(updatedAt+1,?) WHERE id=?').run(JSON.stringify(extra),ref||'',at,j.id);
}
function pull(x,item,text) {
  if(text==null)return;
  const jobs=x.prepare("SELECT * FROM pjob WHERE itemId=? AND extraRef!='' AND archivedAt=0").all(item);
  if(!jobs.length)return;
  let rows;
  try{rows=decode(text);}catch{ return false; }
  for(const job of jobs){
    const j=unpack(job), next=rows[j.extraRef]||[];
    if(eq(j.extraPrices,next))continue;
    rewrite(x,j,context(x,j));
    write(x,j,next,'notion');
  }
  return true;
}
function unpack(row) {
  const j={...row};
  for(const field of ['captions','firstTexts','upTexts','extraPrices','ignoredPrices','members'])
    j[field]=JSON.parse(j[field] || (field==='captions'?'{}':'[]'));
  return j;
}
function context(x,j,prices) {
  const item=prices || (j.kind==='kygui'?j:j.itemId&&x.prepare('SELECT price,priceUp FROM items WHERE id=?').get(j.itemId))||{};
  const members=(j.kind==='tong' ? j.members||[] : []).map(m=>({key:'món '+m.n,price:x.prepare('SELECT price FROM items WHERE id=?').get(m.itemId)?.price}));
  return {main:item.price,up:item.priceUp||item.price,extra:[...(j.extraPrices||[]),...members],ignored:j.ignoredPrices||[]};
}
function rewrite(x,j,ctx,report={changed:0,unsure:[],details:[]}) {
  const start=report.changed;
  report.unsure=[];
  const one=(t,field)=>{
    const r=P.convertText(t,ctx);
    report.changed+=r.changed;
    for(const u of r.unsure)report.unsure.push({...u,field});
    if(r.changed)report.details.push(field+' · '+t.slice(0,180)+' → '+r.text.slice(0,180));
    return r.text;
  };
  const caps=Object.fromEntries(Object.entries(j.captions).map(([acc,t])=>[acc,one(t,'cap:'+acc)]));
  const first=j.firstTexts.map((t,i)=>one(t,'first:'+i)), up=j.upTexts.map((t,i)=>one(t,'up:'+i));
  if(report.changed>start){
    x.prepare('UPDATE pjob SET captions=?,caption=?,firstTexts=?,upTexts=?,updatedAt=MAX(updatedAt+1,?) WHERE id=?')
     .run(JSON.stringify(caps),caps[j.acc]||Object.values(caps)[0]||'',JSON.stringify(first),JSON.stringify(up),Date.now(),j.id);
    x.prepare("INSERT INTO logs(t,level,msg) VALUES(?,'info',?)").run(Date.now(),'Bài #'+j.id+' · đổi '+(report.changed-start)+' chỗ giá '+(require('./match').priceLong(ctx.main)||'')+' → ô giá');
  }
  return report;
}
function onChange(x,item,before) {
  if(!x.prepare("SELECT 1 FROM pragma_table_info('pjob') WHERE name='extraPrices'").get())return;
  const kg=item.startsWith('kg:');
  for(const row of x.prepare("SELECT * FROM pjob WHERE archivedAt=0 AND status!='daban' AND "+(kg?"kind='kygui' AND id=?":"(itemId=? OR kind='tong')")).all(kg?Number(item.slice(3)):item)){
    const j=unpack(row), ctx=context(x,j,before);
    if(j.kind==='tong'){
      const member=j.members.find(m=>m.itemId===item);
      if(!member)continue;
      ctx.main=ctx.up=0;
      ctx.extra.find(e=>e.key==='món '+member.n).price=before.price;
    }
    rewrite(x,j,ctx);
  }
}
module.exports={column,parsePage,decode,eq,install,write,pull,context,rewrite,onChange,unpack};
