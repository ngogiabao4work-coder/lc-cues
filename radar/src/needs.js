'use strict';
const {randomUUID}=require('node:crypto');
const {DAY,clean,fold,code,invalid,safeLink,active,product,wanted,rank,guess,validate}=require('./needs-match');

const stockQuery=`SELECT i.id,i.name,i.price FROM items i WHERE i.status='Còn hàng'
  AND NOT EXISTS (SELECT 1 FROM item_sold_local l WHERE l.itemId=i.id)
  AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0)
  AND (i.qty>1 OR NOT EXISTS (SELECT 1 FROM sales_lead l WHERE l.itemId=i.id AND l.stage='deposit'))
  AND NOT EXISTS (SELECT 1 FROM itemdir f JOIN drivedirs d ON f.dir=d.dir WHERE f.itemId=i.id AND d.place='ban')
  UNION ALL SELECT 'kg:'||j.id,j.title,j.price FROM pjob j
  WHERE j.kind='kygui' AND j.archivedAt=0 AND j.active=1 AND j.status='dang'
    AND NOT EXISTS(SELECT 1 FROM kg_item k WHERE k.job=j.id AND k.state!='open')`;
const postFields=`SELECT id,author,authorId,anon,akey,text,link,brand,model,ptype,price,region,status,statusAt,
  COALESCE(postedApprox,capturedAt) at FROM posts WHERE intent='MUA' AND own=0 AND COALESCE(dupOf,'')=''
  AND COALESCE(status,'')!='xoa' AND COALESCE(sold,0)=0 AND COALESCE(postedApprox,capturedAt)>?`;
const due=(r,now)=>active(r)&&r.nextAt>0&&r.nextAt<=now;
const customer=r=>r.person?'fb:'+r.person:r.id;

// Nguồn chính chỉ đọc. Tệp nội bộ lưu phần chỉnh tay, lịch nhắc, mốc kho và
// thông báo. Danh sách tự động dựng từ bài gốc, không sao chép cả kho bài.
class Needs {
  constructor(source,local,dict) {
    this.x=source;
    this.db=local;
    this.dict=dict;
    local.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=1200; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS saved (id TEXT PRIMARY KEY, value TEXT NOT NULL, untilAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS stock (id TEXT PRIMARY KEY,name TEXT,price INTEGER);
      CREATE TABLE IF NOT EXISTS notices (id TEXT,item TEXT,kind TEXT,at INTEGER,seen INTEGER DEFAULT 0,
        PRIMARY KEY(id,item));
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER);`);
    this.saved=new Map(local.prepare('SELECT value FROM saved').all().map(r=>{const v=JSON.parse(r.value);return [v.id,v];}));
    this.stock=new Map(local.prepare('SELECT * FROM stock').all().map(r=>[r.id,r]));
    this.ready=!!local.prepare("SELECT 1 FROM meta WHERE k='ready'").get();
    this.posts=new Map();
    this.groups=new Map();
    this.rows=new Map();
    // Một khách có thể có nhiều nhu cầu cùng khớp một món. Giữ số liên kết
    // để thay hoặc bỏ một nhu cầu không làm mất khách ở các nhu cầu còn lại.
    this.byItem=new Map();
    this.nextExpiry=0;
  }

  readPosts(changes,now) {
    const since=now-30*DAY, dirty=new Set();
    const full=!this.started||changes.includes('*');
    if(full) {
      for(const id of this.groups.keys())dirty.add(id);
      this.posts.clear(); this.groups.clear();
      this.blocked=new Set(this.x.prepare("SELECT akey FROM authors WHERE list IN ('black','dealer')").all().map(r=>r.akey));
    }
    const remove=id=>{
      const p=this.posts.get(id);
      if(!p)return;
      this.posts.delete(id);
      const group=this.groups.get(p.id);
      group.delete(id);
      if(!group.size)this.groups.delete(p.id);
      dirty.add(p.id);
    };
    const add=p=>{
      if(this.blocked.has(p.akey)||!(p.link||p.authorId)||p.at>now+DAY)return;
      const n=guess(p,this.dict);
      if(!n.url&&!n.contact)return;
      this.posts.set(p.id,n);
      if(!this.groups.has(n.id))this.groups.set(n.id,new Map());
      this.groups.get(n.id).set(p.id,n);
      dirty.add(n.id);
      this.nextExpiry=Math.min(this.nextExpiry,n.at+30*DAY);
    };
    if(full || now>=this.nextExpiry) {
      this.nextExpiry=now+60000;
      for(const [id,p] of this.posts) {
        if(p.at<=since)remove(id);
        else this.nextExpiry=Math.min(this.nextExpiry,p.at+30*DAY);
      }
      for(const [id,r] of this.saved) {
        if(r.untilAt && r.untilAt<=now) {
          this.saved.delete(id);
          this.db.prepare('DELETE FROM saved WHERE id=?').run(id);
          dirty.add(id);
        } else if(r.untilAt)this.nextExpiry=Math.min(this.nextExpiry,r.untilAt);
        if(full)dirty.add(id);
      }
    }
    if(full) {
      for(const row of this.x.prepare(postFields).iterate(since))add(row);
    } else {
      const find=this.x.prepare(postFields+' AND id=?');
      for(const k of changes)if(k.startsWith('p:')) {
        const id=k.slice(2);
        remove(id);
        const p=find.get(since,id);
        if(p)add(p);
      }
    }
    return dirty;
  }

  materialize(id) {
    const old=this.rows.get(id);
    if(old)for(const item of old.matches.keys())this.unlink(old,item);
    const saved=this.saved.get(id), group=this.groups.get(id);
    let newest=null,last=0;
    if(group) for(const n of group.values()) {
      if(!newest||n.at>newest.at)newest=n;
      last=Math.max(last,n.sentAt);
    }
    if(saved?.deleted || (!newest && !saved?.pinned) || (saved?.akey && this.blocked.has(saved.akey))) {
      this.rows.delete(id);
      return;
    }
    const r={...newest,...saved,id};
    r.at=Math.max(newest?.at||0,saved?.at||0);
    r.count=group?.size||1;
    r.pinned=!!saved?.pinned;
    r.untilAt=r.pinned?saved.untilAt:r.at+30*DAY;
    r.status=saved?.status || (last?'sent':'new');
    r.lastContact=Math.max(saved?.lastContact||0,last);
    if(last && (!saved?.updated||last>saved.updated) && active(r)) {
      r.status='sent';r.nextAt=0;
    }
    // Bấm Đã nhắn ở bảng ghi nhớ thì ghi cả hai nơi, cách nhau vài mili giây. Đó là một lần nhắn.
    const twice=saved?.history?.some(t=>Math.abs(t-last)<60000);
    r.history=[...new Set([twice?0:last,...(saved?.history||[])].filter(Boolean))].sort((a,b)=>b-a).slice(0,20);
    r.rev=saved?.rev||0;
    r.matches=new Map();
    r.wanted=wanted(r);
    r.search=fold([r.name,r.brand,r.model,r.type,r.region,r.note,r.contact].join(' '));
    this.rows.set(id,r);
    for(const item of this.stock.values())this.match(r,item);
  }

  unlink(r,item) {
    if(!r.matches.delete(item))return;
    const counts=this.byItem.get(item), k=customer(r), n=counts.get(k);
    if(n>1)counts.set(k,n-1);
    else counts.delete(k);
    if(!counts.size)this.byItem.delete(item);
  }

  match(r,item) {
    if(!active(r))return;
    const level=rank(r.wanted,item.info,item.price);
    if(!level)return this.unlink(r,item.id);
    if(!r.matches.has(item.id)) {
      if(!this.byItem.has(item.id))this.byItem.set(item.id,new Map());
      const counts=this.byItem.get(item.id), k=customer(r);
      counts.set(k,(counts.get(k)||0)+1);
    }
    r.matches.set(item.id,level);
  }

  updateStock(now) {
    const next=new Map(this.x.prepare(stockQuery).all().map(r=>[r.id,r]));
    const set=this.db.prepare('INSERT OR REPLACE INTO stock VALUES(?,?,?)');
    const add=this.db.prepare('INSERT OR IGNORE INTO notices(id,item,kind,at) VALUES(?,?,?,?)');
    for(const id of this.stock.keys())if(!next.has(id)) {
      for(const r of this.rows.values())r.matches.delete(id);
      this.byItem.delete(id);
      this.db.prepare('DELETE FROM stock WHERE id=?').run(id);
    }
    for(const item of next.values()) {
      const old=this.stock.get(item.id);
      if(old && old.name===item.name && old.price===item.price && old.info) {item.info=old.info;continue;}
      item.info=product(item.name,this.dict);
      set.run(item.id,item.name,item.price);
      const reason=!old || !old.price?'new':item.price>0 && old.price>item.price?'drop':'';
      for(const r of this.rows.values()) {
        const was=r.matches.get(item.id);
        this.match(r,item);
        if(this.ready && reason && was!=='A' && r.matches.get(item.id)==='A' &&
           (!r.lastContact || now-r.lastContact>=DAY))add.run(r.id,item.id,reason,now);
      }
    }
    this.stock=next;
    if(!this.ready)this.db.exec("INSERT OR REPLACE INTO meta VALUES('ready',1)");
    this.ready=true;
  }

  sync(changes=[],now=Date.now()) {
    if(this.market && now-this.market.at>=60000)this.market=null;
    this.market?.invalidate(changes);
    if(this.customers?.directory && now-this.customers.at>=60000)this.customers=null;
    const full=!this.started||changes.includes('*');
    const changedStock=full||changes.includes('stock');
    const sweep=now>=this.nextExpiry;
    if(!changes.length && this.started && !sweep)return;
    this.db.exec('BEGIN');
    try {
      if(!this.started)for(const item of this.stock.values())item.info=product(item.name,this.dict);
      const dirty=this.readPosts(changes,now);
      for(const id of dirty)this.materialize(id);
      // Dọn trước khi ghép kho để khóa (nhu cầu, món) hết hạn cho phép nhắc lại.
      if(changedStock||sweep)this.db.prepare('DELETE FROM notices WHERE at<=?').run(now-90*DAY);
      if(changedStock)this.updateStock(now);
      if(dirty.size||changedStock) {
        const seen=this.db.prepare('UPDATE notices SET seen=1 WHERE id=? AND item=?');
        for(const n of this.db.prepare('SELECT id,item FROM notices WHERE seen=0').all()) {
          const r=this.rows.get(n.id);
          if(!r || r.matches.get(n.item)!=='A' || !active(r) || (r.lastContact && now-r.lastContact<DAY))seen.run(n.id,n.item);
        }
      }
      this.db.exec('COMMIT');
      this.started=true;
    } catch(e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  notifications() {
    const map=new Map();
    for(const a of this.db.prepare('SELECT * FROM notices WHERE seen=0 ORDER BY at DESC').all()) {
      if(this.rows.get(a.id)?.matches.get(a.item)!=='A')continue;
      if(!map.has(a.id))map.set(a.id,new Map());
      map.get(a.id).set(a.item,a.kind);
    }
    return map;
  }

  summary(now) {
    const alerts=this.notifications();
    const groups={new:new Set(),drop:new Set(),due:new Set()};
    for(const [id,items] of alerts)for(const event of items.values())groups[event].add(customer(this.rows.get(id)));
    for(const r of this.rows.values())if(due(r,now))groups.due.add(customer(r));
    return {new:groups.new.size,drop:groups.drop.size,due:groups.due.size};
  }

  counts() {
    return Object.fromEntries([...this.byItem].map(([id,people])=>[id,people.size]));
  }

  stats() {
    const by=new Map();
    for(const r of this.rows.values()) {
      if(!active(r))continue;
      const label=[r.brand,r.model,r.type].filter(Boolean).join(' ');
      if(!label)continue;
      const k=code(label);
      if(!by.has(k))by.set(k,{label,customers:new Set(),items:new Set(),unmet:new Set()});
      const g=by.get(k);
      g.customers.add(customer(r));
      let fit=false;
      for(const [item,level] of r.matches)if(level==='A') {g.items.add(item);fit=true;}
      if(!fit)g.unmet.add(customer(r));
    }
    return [...by.values()].map(g=>({label:g.label,count:g.customers.size,unmet:g.unmet.size,stock:g.items.size}))
      .sort((a,b)=>b.unmet-a.unmet||b.count-a.count).slice(0,50);
  }

  view(r,alerts,item='',filter='') {
    const {wanted,search,person,akey,sentAt,matches,contactSources,...data}=r;
    const flags=alerts.get(r.id);
    const results=[...matches].filter(([k])=>!item||k===item)
      .filter(([k])=>!['newStock','drop'].includes(filter)||flags?.get(k)===(filter==='drop'?'drop':'new'))
      .map(([k,level])=>{
        const {id,name,price}=this.stock.get(k);
        return {id,name,price,level,reason:flags?.get(k)||''};
      }).sort((a,b)=>Number(!!b.reason)-Number(!!a.reason)||a.level.localeCompare(b.level));
    return {...data,contactUrl:safeLink(r.contact),items:results};
  }

  list(b,now) {
    const q=fold(b.q),filter=b.filter||'active',item=clean(b.item,200);
    const alerts=this.notifications(),rows=[];
    for(const r of this.rows.values()) {
      if(item&&!r.matches.has(item))continue;
      if(q && !r.search.includes(q))continue;
      if(filter==='due' && !due(r,now))continue;
      if(filter==='pinned' && !r.pinned)continue;
      if(filter==='active' && !active(r))continue;
      if(filter==='closed' && active(r))continue;
      if(filter==='newStock'||filter==='drop') {
        const flags=alerts.get(r.id), reason=filter==='drop'?'drop':'new';
        if(!flags || (item?flags.get(item)!==reason:![...flags.values()].includes(reason)))continue;
      }
      if(['new','sent','waiting','won','lost'].includes(filter)&&r.status!==filter)continue;
      if(['A','B','C'].includes(filter) && (item?r.matches.get(item)!==filter:![...r.matches.values()].includes(filter)))continue;
      rows.push(r);
    }
    rows.sort((a,b)=>Number(b.pinned)-Number(a.pinned)||Number(due(b,now))-Number(due(a,now))||
      (item?a.matches.get(item).localeCompare(b.matches.get(item)):0)||b.at-a.at||a.id.localeCompare(b.id));
    const offset=Math.max(0,Math.floor(Number(b.offset)||0));
    return {total:rows.length,itemName:this.stock.get(item)?.name||'',
      rows:rows.slice(offset,offset+20).map(r=>this.view(r,alerts,item,filter))};
  }

  save(b,now) {
    const id=clean(b.id)||randomUUID(), r=this.rows.get(id);
    if(b.id && (!r || r.rev!==b.rev))invalid('Nhu cầu đã thay đổi hoặc hết hạn. Mở lại để kiểm tra.',409);
    let v;
    if(b.remove && r) {
      // Lưu dấu ẩn tối thiểu để không thấy lại bài khi khởi động lại.
      v={id,deleted:true,untilAt:now+30*DAY};
    } else {
      const {search,wanted,matches,...base}=r||{id,source:'Cửa hàng',status:'new',at:now,min:0,max:0};
      v=validate(b,base,now);
      // Đổi nguồn sau này không làm đổi kênh của lần đánh dấu trước.
      if(v.lastContact===now && v.history?.[0]===now) {
        v.contactSources=[{at:now,channel:v.source},...(base.contactSources||[])].slice(0,20);
      }
      v.pinned=!r || !!b.pin || r.pinned || !!b.remind;
      v.rev=(r?.rev||0)+1;
      v.updated=now;
      v.untilAt=v.pinned?(b.forever===true || (b.forever===undefined && r?.untilAt===0)?0:now+90*DAY):r.at+30*DAY;
    }
    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT OR REPLACE INTO saved VALUES(?,?,?)').run(id,JSON.stringify(v),v.untilAt);
      if(b.remove || !active(v) || v.lastContact===now)this.db.prepare('UPDATE notices SET seen=1 WHERE id=?').run(id);
      this.db.exec('COMMIT');
    } catch(e) {this.db.exec('ROLLBACK');throw e;}
    this.saved.set(id,v);
    this.materialize(id);
    if(v.untilAt)this.nextExpiry=Math.min(this.nextExpiry,v.untilAt);
    return {id};
  }

  run(action,b={},now=Date.now()) {
    switch(action) {
      case 'customers':
      case 'profile':
      case 'care':
      case 'careDue':
        this.customers??=new (require('./customers').Customers)(this);
        return this.customers.run(action,b,now);
      case 'ask':return require('./assistant').answer(this,b,now);
      case 'hunt':
      case 'huntSeen':
      case 'offers':
      case 'valuation':
      case 'capital':
        this.market??=new (require('./market-sourcing').MarketSourcing)(this);
        return this.market.read(action,b,now);
      case 'summary': {
        const counts=this.summary(now);
        const {count}=this.run('careDue',{},now);
        if(count) counts.care=count;
        return counts;
      }
      case 'counts':return this.counts();
      case 'stats':return this.stats();
      case 'list':return this.list(b,now);
      case 'save':return this.save(b,now);
      case 'seen':
        this.db.prepare('UPDATE notices SET seen=1 WHERE id=? AND item=?').run(clean(b.id),clean(b.item,200));
        return {ok:true};
      case 'get': {
        const id=b.postId?this.posts.get(clean(b.postId,300))?.id:clean(b.id);
        const r=this.rows.get(id);
        if(!r)invalid('Bài không còn đủ điều kiện hoặc nhu cầu đã bị xóa.',404);
        return this.view(r,this.notifications());
      }
      case 'sync':return {ok:true};
      default:invalid('Thao tác không hợp lệ.');
    }
  }
}
module.exports={Needs};
