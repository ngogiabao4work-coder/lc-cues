'use strict';

const {createHash}=require('node:crypto');
const {isAnonName}=require('./core');
const {clean,fold,invalid,safeLink}=require('./needs-match');
const {facebookProfile}=require('../public/sale-input');
const {CustomerCare,orderKey}=require('./customer-care');

// Danh sách chỉ giữ mã của từng nguồn. Nội dung bài, liên hệ và bản nháp
// chỉ được đọc khi mở đúng hồ sơ, qua worker cục bộ của Đã ghi nhớ.
const sources={
  radar:{
    list:`SELECT id,author name,authorId personId,anon,akey,product,
      COALESCE(postedApprox,capturedAt) at,status='xong' marked,statusAt
      FROM posts WHERE intent='MUA' AND own=0 AND COALESCE(dupOf,'')='' AND COALESCE(status,'')<>'xoa'`,
    detail:'SELECT text,groupName,link FROM posts WHERE id=?'
  },
  comment:{
    list:`SELECT c.id,c.cAuthor name,c.cAuthorId personId,c.akey,c.capturedAt at,c.status='xong' marked,p.product
      FROM comments c LEFT JOIN posts p ON p.id=c.postId
      WHERE c.kind='MUA' AND COALESCE(c.status,'')<>'xoa'`,
    detail:'SELECT c.text,p.groupName,p.link FROM comments c LEFT JOIN posts p ON p.id=c.postId WHERE c.id=?'
  },
  publication:{
    list:`SELECT c.id,c.author name,c.authorId personId,c.seenAt at,c.replied,
      COALESCE(NULLIF(p.title,''),j.title) product FROM pcmt c JOIN ppost p ON p.id=c.postId
      LEFT JOIN pjob j ON j.id=p.jobId WHERE c.verified=1 AND c.buyer=1 AND c.dismissedAt=0`,
    detail:'SELECT c.text,p.groupName,p.link FROM pcmt c JOIN ppost p ON p.id=c.postId WHERE c.id=?'
  }
};

const ref=(source,id)=>source+':'+id;
const pageStart=value=>Number.isSafeInteger(value)&&value>0?value:0;
const anonymous=r=>r.anon || isAnonName(r.name) || /^(?:anon|alias|name):/i.test(r.akey||'');
function facebook(value) {
  const profile=facebookProfile(value);
  if(!profile)return '';
  const u=new URL(profile.url);
  const id=u.searchParams.get('id')||u.pathname.slice(1);
  return /^(?:0+|null|undefined|unknown|anonymous|me)$/i.test(id)?'':'fb:'+id;
}
function person(r) {
  const id=String(r.personId??'').trim();
  if(!id || anonymous(r) || !/^[a-z\d][a-z\d._-]{0,119}$/i.test(id))return '';
  if(/^[1-9]\d*$/.test(id))return 'fb:'+id;
  return facebook('facebook.com/'+id);
}
function zalo(contact) {
  // Chỉ nối số di động đầy đủ, cùng kênh. Tên hiển thị Zalo có thể trùng.
  const phone=String(contact||'').trim().replace(/^https:\/\/zalo\.me\/([^/?#]+)\/?$/i,'$1')
    .replace(/[ .()-]/g,'').replace(/^\+?84/,'0');
  return /^0[35789]\d{8}$/.test(phone)?'zalo:'+phone:'';
}
function identity(key) {
  if(key.startsWith('fb:'))return {label:'Facebook · '+key.slice(3),url:facebookProfile('facebook.com/'+key.slice(3)).url};
  if(key.startsWith('zalo:'))return {label:'Zalo · '+key.slice(-4),url:'https://zalo.me/'+key.slice(5)};
  return {label:'Hồ sơ riêng',url:''};
}

class Directory {
  constructor(needs,care) {
    this.needs=needs;
    this.x=needs.x;
    this.care=care;
    this.people=new Map();
    this.bySource=new Map();
    this.byId=new Map();
    this.readSources();
    this.readNeeds();
    this.readSales();
    this.rows=[...this.people.values()].sort((a,b)=>b.at-a.at || a.id.localeCompare(b.id));
  }

  customer(key,name,at,product='') {
    let profile=this.people.get(key);
    if(!profile) {
      const id=createHash('sha256').update(key).digest('hex').slice(0,32);
      profile={id,key,name:'Khách chưa rõ tên',at:0,search:fold(key),sources:new Set(),events:[],orders:[],
        marked:false,replied:false,purchases:0,dueAt:0};
      this.people.set(key,profile);
      this.byId.set(id,profile);
    }
    if(name && (!profile.at || at>=profile.at || profile.name==='Khách chưa rõ tên'))profile.name=clean(name,160);
    profile.at=Math.max(profile.at,at||0);
    profile.search+=' '+fold([name,product].join(' '));
    return profile;
  }

  readSources() {
    const leads=new Map();
    for(const row of this.x.prepare('SELECT id,name,personId,stage,updatedAt FROM sales_lead').iterate()) {
      if(!row.name && !row.personId)continue; // Khóa tạm do Ghi bán tạo.
      const key=person(row)||ref('lead',row.id);
      leads.set(row.id,key);
      const profile=this.customer(key,row.name,row.updatedAt);
      profile.events.push({source:'lead',id:row.id,stage:row.stage,at:row.updatedAt});
      profile.sources.add('lead');
    }
    const activity=this.x.prepare(`SELECT leadId,at,json_extract(details,'$.stage') stage,
      json_extract(details,'$.itemName') product FROM sales_event
      WHERE kind='update' AND json_valid(details) AND json_extract(details,'$.from')<>json_extract(details,'$.stage')`);
    for(const row of activity.iterate()) {
      const profile=this.people.get(leads.get(row.leadId));
      if(!profile || profile.events.some(e=>e.id===row.leadId && e.at===row.at && e.stage===row.stage))continue;
      profile.events.push({source:'lead',id:row.leadId,stage:row.stage,at:row.at,product:row.product});
    }
    const captured=new Map();
    for(const row of this.x.prepare(`SELECT s.source,s.sourceId id,s.leadId,s.name,s.personId,s.seenAt at,s.product,
      CASE s.source WHEN 'radar' THEN EXISTS(SELECT 1 FROM posts WHERE id=s.sourceId)
        WHEN 'comment' THEN EXISTS(SELECT 1 FROM comments WHERE id=s.sourceId)
        WHEN 'publication' THEN EXISTS(SELECT 1 FROM pcmt WHERE id=s.sourceId) END present FROM sales_source s`).iterate()) {
      if(!Object.hasOwn(sources,row.source))continue;
      captured.set(ref(row.source,row.id),row);
    }
    const add=(source,r,archived=false)=>{
      const code=ref(source,r.id);
      const saved=captured.get(code);
      if(this.needs.blocked.has(r.akey) || this.needs.blocked.has(r.personId))return;
      const key=person(r) || (!anonymous(r) && saved && leads.get(saved.leadId)) || code;
      const markedAt=r.marked?r.statusAt||0:0;
      const profile=this.customer(key,r.name,Math.max(markedAt,r.at||0),r.product);
      this.bySource.set(code,profile);
      profile.sources.add(source);
      profile.marked ||= !!r.marked;
      profile.replied ||= r.replied===1;
      profile.events.push({source,id:r.id,at:r.at,name:r.name,product:r.product,marked:!!r.marked,markedAt,replied:r.replied,archived});
    };
    for(const [source,spec] of Object.entries(sources)) {
      for(const row of this.x.prepare(spec.list).iterate())add(source,row);
    }
    // Nếu bản ghi gốc vẫn có nhưng đã bị ẩn, không phục hồi từ bản chụp.
    for(const row of captured.values())if(!row.present)add(row.source,row,true);
  }

  readNeeds() {
    for(const id of this.needs.saved.keys()) {
      const r=this.needs.rows.get(id);
      if(!r)continue;
      const radar=r.postId && this.bySource.get(ref('radar',r.postId));
      const manual=r.source==='Zalo'?zalo(r.contact):['Facebook','Messenger'].includes(r.source)?facebook(r.contact):'';
      const key=radar?.key || (r.postId?person({...r,personId:r.person}):manual) || ref('need',id);
      const product=[r.brand,r.model,r.type].filter(Boolean).join(' ');
      const profile=this.customer(key,r.name,Math.max(r.at,r.updated||0),product);
      this.bySource.set(ref('need',id),profile);
      profile.sources.add('need');
      profile.events.push({source:'need',id,name:r.name,product,at:r.at,channel:r.source,status:r.status});
      for(const at of r.history||[]) {
        const channel=r.contactSources?.find(entry=>entry.at===at)?.channel;
        if(!channel && profile.events.some(event=>event.source==='radar' && event.markedAt===at))continue;
        profile.events.push({source:'need',id,name:r.name,product,at,channel,marked:true,markedAt:at});
        profile.marked=true;
      }
    }
  }

  readSales() {
    const next=new Map(this.needs.db.prepare(`SELECT ref,MIN(dueAt) dueAt FROM customer_care
      WHERE dueAt>0 AND doneAt=0 GROUP BY ref`).all().map(r=>[r.ref,r.dueAt]));
    const add=order=>{
      const account=order.channel==='facebook'?facebook(order.facebookLink)||person(order):
        order.channel==='zalo'?zalo(order.contact):'';
      const fallback=order.leadId && (person(order) || ref('lead',order.leadId));
      const key=account || fallback || ref('sale',order.itemId);
      const profile=this.customer(key,order.name,order.at,order.itemName);
      profile.sources.add('order');
      profile.orders.push(order);
      if(order.id)this.bySource.set(ref('order',order.id),profile);
      if(!this.care.eligible(order))return;
      profile.purchases++;
      const at=next.get(orderKey(order));
      if(at && (!profile.dueAt || at<profile.dueAt))profile.dueAt=at;
    };
    for(const row of this.x.prepare(this.care.orders+' ORDER BY o.at DESC,o.id DESC').iterate())add(row);
    const past=this.x.prepare(`SELECT s.itemId,i.name itemName,s.price amount,s.soldAt at,s.saleDate,
      s.customerName name,s.facebookLink,'facebook' channel,'' notionState
      FROM item_sold_local s LEFT JOIN items i ON i.id=s.itemId WHERE s.orderId=0
      AND (s.customerName!='' OR s.facebookLink!='')
      AND NOT EXISTS(SELECT 1 FROM sales_order o WHERE o.itemId=s.itemId AND o.cancelledAt=0)`);
    for(const row of past.iterate())add(row);
  }

  summary(profile) {
    const {id,key,name,at,sources,marked,replied,purchases,dueAt}=profile;
    return {id,name,at,sources:[...sources],marked,replied,purchases,dueAt,label:identity(key).label};
  }

  list(b,now) {
    const query=fold(b.q), offset=pageStart(b.offset);
    const rows=this.rows.filter(p=>{
      if(query && !p.search.includes(query))return false;
      if(b.filter==='marked')return p.marked;
      if(b.filter==='replied')return p.replied;
      if(b.filter==='purchased')return p.purchases>0;
      if(b.filter==='due')return p.dueAt && p.dueAt<=now;
      if(b.filter==='planned')return p.dueAt>0;
      return !b.filter || b.filter==='all' || p.sources.has(b.filter);
    });
    if(['due','planned'].includes(b.filter))rows.sort((a,b)=>a.dueAt-b.dueAt);
    return {total:rows.length,rows:rows.slice(offset,offset+20).map(p=>this.summary(p))};
  }

  event(row) {
    if(row.source==='lead')return row;
    if(row.source==='need') {
      const r=this.needs.rows.get(row.id);
      return {...row,contact:row.marked?'':r.contact,link:safeLink(r.url,true)};
    }
    const info=row.archived
      ? this.x.prepare('SELECT text,groupName,link FROM sales_source WHERE source=? AND sourceId=?').get(row.source,row.id)
      : this.x.prepare(sources[row.source].detail).get(row.id);
    return {...row,text:clean(info?.text,1200),groupName:clean(info?.groupName,200),link:safeLink(info?.link,true)};
  }

  detail(b) {
    const profile=b.source?this.bySource.get(ref(b.source,b.sourceId)):this.byId.get(b.id);
    if(!profile)invalid('Nguồn khách đã thay đổi. Mở lại danh sách.',404);
    const offset=pageStart(b.offset);
    const events=profile.events.sort((a,b)=>(b.markedAt||b.at)-(a.markedAt||a.at));
    const orders=profile.orders.map(order=>{
      const {id,itemName,amount,at,saleDate,channel,contact,delivery,cancelledAt}=order;
      const eligible=this.care.eligible(order);
      return {id,itemName,amount,at,saleDate,channel,contact,delivery,cancelledAt,eligible,
        ...(eligible && id?this.care.tasks(order):{})};
    });
    return {...this.summary(profile),url:identity(profile.key).url,orders,total:events.length,
      events:events.slice(offset,offset+25).map(event=>this.event(event))};
  }
}

class Customers {
  constructor(needs) {
    this.needs=needs;
    this.care=new CustomerCare(needs.x,needs.db);
    const version='SELECT total_changes() writes,data_version rev FROM pragma_data_version';
    this.sourceVersion=needs.x.prepare(version);
    this.localVersion=needs.db.prepare(version);
  }

  run(action,b,now) {
    const {x}=this.needs;
    if(action!=='careDue')this.at=now;
    x.exec('BEGIN');
    try {
      if(action==='careDue')return this.care.due(now);
      if(action==='care')return this.care.save(b,now);
      // data_version theo dõi các kết nối khác. total_changes bao gồm thao
      // tác trong cùng kết nối và các lịch hẹn lưu riêng trên máy.
      const stamp=JSON.stringify([this.sourceVersion.get(),this.localVersion.get()]);
      if(stamp!==this.stamp) {
        this.directory=new Directory(this.needs,this.care);
        this.stamp=stamp;
      }
      return action==='customers'?this.directory.list(b,now):this.directory.detail(b);
    } finally {x.exec('ROLLBACK');}
  }
}

module.exports={Customers,person,facebook,zalo};
