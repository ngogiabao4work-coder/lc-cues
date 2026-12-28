'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {priceVnd} = require('../public/sale-input');
const {drivePhotoFile} = require('./drive');
const {consignCode} = require('./consign-stock');

const fail = (message,http=400)=>{throw Object.assign(Error(message),{http});};
const clean = (v,n=160)=>String(v??'').trim().slice(0,n);
const folded = s=>s.normalize('NFC').trim().toLowerCase();
function money(v) {
  if (v==null || v==='') return null;
  return priceVnd(v) || fail('Giá không hợp lệ. Ví dụ 2tr5 hoặc 2.500.000.');
}
function label(folder) {
  // Chỉ gợi ý trong màn hình nội bộ. Không tự xác nhận khoản phải trả.
  const m=folder.match(/(?:^|\s|[-_(,])(?:hoàn\s*(?:về)?|giá\s*(?:gốc|vốn|net)|trả\s*chủ|hoan\s*ve)\s*[:=-]?\s*(.*)$/iu);
  const name=clean(m ? folder.slice(0,m.index) : folder).replace(/[-,(\s]+$/,'') || 'Món ký gửi';
  return {name,suggested:m ? priceVnd(m[1].split(/\s/)[0].replace(/\)$/,'')) : null};
}
async function scan(root) {
  if(!root) fail('Chưa cấu hình Drive.');
  const dirs=async dir=>(await fs.readdir(path.join(root,dir),{withFileTypes:true}))
    .filter(d=>!d.name.startsWith('.') && !d.isSymbolicLink());
  const partners=new Set(), items=[];
  async function visit(owner,dir,level,legacy) {
    const entries=await dirs(dir);
    const photos=entries.filter(e=>e.isFile() && /\.(jpeg|jpg|png|webp)$/i.test(e.name)).map(e=>e.name).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    const children=entries.filter(e=>e.isDirectory());
    if (photos.length || level===2 && !children.length) {
      const st=await fs.stat(path.join(root,dir),{bigint:true});
      const identity=st.ino ? [st.dev,st.ino,st.birthtimeMs].join(':') : '';
      items.push({owner,dir,photos,identity,legacy,...label(path.posix.basename(dir))});
    }
    if (level<2) for (const d of children) await visit(owner,dir+'/'+d.name,level+1,legacy);
  }
  for(const top of await dirs('')) {
    if(!top.isDirectory())continue;
    const key=folded(top.name);
    if(key==='sgc') {
      partners.add('SGC');
      for(const d of await dirs(top.name)) if(d.isDirectory()) await visit('SGC',top.name+'/'+d.name,1,true);
    }
    if(!['ký gửi','kí gửi','ky gui'].includes(key))continue;
    for(const d of await dirs(top.name)) if(d.isDirectory() && d.name.trim()){
      partners.add(d.name.trim());
      for(const sub of await dirs(top.name+'/'+d.name)) if(sub.isDirectory())
        await visit(d.name.trim(),[top.name,d.name,sub.name].join('/'),1,false);
    }
  }
  return {partners:[...partners],items};
}

function schema(x) {
  x.exec("CREATE TABLE IF NOT EXISTS kg_owner (name TEXT PRIMARY KEY, alias TEXT DEFAULT '', contact TEXT DEFAULT '', note TEXT DEFAULT '', rev INTEGER DEFAULT 0);" +
    "CREATE TABLE IF NOT EXISTS kg_item (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, dir TEXT NOT NULL UNIQUE, identity TEXT DEFAULT '', name TEXT NOT NULL, job INTEGER UNIQUE, asking INTEGER, due INTEGER, note TEXT DEFAULT '', state TEXT DEFAULT 'open', final INTEGER, closedAt INTEGER, paidAt INTEGER, rev INTEGER DEFAULT 0);" +
    "CREATE TABLE IF NOT EXISTS kg_event (id INTEGER PRIMARY KEY, item INTEGER, action TEXT, amount INTEGER, at INTEGER);");
  const columns=new Set(x.prepare('PRAGMA table_info(kg_item)').all().map(c=>c.name));
  if(!columns.has('lastPhotos'))x.exec("ALTER TABLE kg_item ADD COLUMN lastPhotos TEXT NOT NULL DEFAULT '[]'");
  if(!columns.has('goneAt'))x.exec('ALTER TABLE kg_item ADD COLUMN goneAt INTEGER NOT NULL DEFAULT 0');
}
const closed=row=>['sold','returned'].includes(row.state);
// Cùng đường dẫn nhưng là cây khác: thư mục khác, ảnh khác, và từng mất khỏi Drive hoặc không còn tấm ảnh cũ nào.
function reused(row,f) {
  if(!closed(row) || !f.photos.length || row.identity && f.identity && row.identity===f.identity)return false;
  const before=JSON.parse(row.lastPhotos), kept=before.filter(name=>f.photos.includes(name)).length;
  if(before.length && kept===before.length && kept===f.photos.length)return false;
  return before.length>0 && !kept || row.goneAt>0 && !!row.identity && !!f.identity;
}
class Consign {
  constructor({poster,drive,mediaDir,dataDir}) {
    this.poster=poster; this.store=poster.store; this.x=this.store.x;
    Object.assign(this,{drive,mediaDir,dataDir});
    schema(this.x);
    this.folders=new Map();
    this.backup={at:0}; this.creating=new Map();
    this.removing=new Set();
  }
  tx(work) {
    this.x.exec('SAVEPOINT kg');
    try {const result=work(); this.x.exec('RELEASE kg'); return result;}
    catch(e){this.x.exec('ROLLBACK TO kg; RELEASE kg');throw e;}
  }
  sync() {
    if(this.removing.size)return Promise.resolve();
    if(!this.scanning) this.scanning=this.refresh().finally(()=>{this.scanning=null;});
    return this.scanning;
  }
  async refresh() {
    const root=this.drive.root();
    try {
      const {items,partners}=await scan(root);
      if(root!==this.drive.root())return;
      this.tx(()=>{
        const x=this.x;
        const partner=x.prepare('INSERT OR IGNORE INTO kg_owner(name) VALUES (?)');
        for(const name of partners)partner.run(name);
        // Bài cũ đã có lịch sử và ảnh cục bộ. Giữ nguyên id, giá và trạng thái.
        const legacy=x.prepare("SELECT id,srcDir,title,status,soldAt FROM pjob WHERE kind='kygui' AND archivedAt=0 AND srcDir!='' ORDER BY active DESC,id").all();
        for(const j of legacy) {
          const parts=j.srcDir.split('/');
          const owner=parts[0]==='SGC'?'SGC':parts[1]?.trim();
          if(!owner)continue;
          partner.run(owner);
          x.prepare("INSERT OR IGNORE INTO kg_item(owner,dir,name,job,state,closedAt) VALUES(?,?,?,?,?,?)")
            .run(owner,j.srcDir,label(j.title||parts.at(-1)).name,j.id,j.status==='daban'?'sold':'open',j.soldAt||null);
        }
        const current=new Set(items.map(f=>f.dir));
        for(const f of items) {
          let row=x.prepare('SELECT * FROM kg_item WHERE dir=?').get(f.dir);
          if(!row) {
            const prior=f.dir.slice(f.dir.indexOf('/')+1);
            const matches=x.prepare("SELECT * FROM kg_item WHERE state!='trashed' AND owner=? AND ((identity!='' AND identity=?) OR dir=?)")
              .all(f.owner,f.identity,prior).filter(r=>!current.has(r.dir));
            if(matches.length===1) {
              row=matches[0];
              x.prepare('UPDATE kg_item SET dir=?,identity=?,rev=rev+1 WHERE id=?').run(f.dir,f.identity,row.id);
              if(row.job)x.prepare('UPDATE pjob SET srcDir=? WHERE id=? AND kind=\'kygui\'').run(f.dir,row.job);
            } else {
              x.prepare('INSERT INTO kg_item(owner,dir,name,identity) VALUES(?,?,?,?)').run(f.owner,f.dir,f.name,f.identity);
            }
          } else if(reused(row,f)) {
            // Thư mục của món đã đóng được dùng lại cho cây khác: món cũ giữ sổ, cây mới có mã KG riêng.
            const old=row.dir+'#'+row.id;
            x.prepare('UPDATE kg_item SET dir=?,rev=rev+1 WHERE id=?').run(old,row.id);
            if(row.job)x.prepare("UPDATE pjob SET srcDir=? WHERE id=? AND kind='kygui'").run(old,row.job);
            x.prepare('INSERT INTO kg_item(owner,dir,name,identity) VALUES(?,?,?,?)').run(f.owner,f.dir,f.name,f.identity);
          } else {
            if(!row.identity && f.identity) x.prepare('UPDATE kg_item SET identity=? WHERE id=?').run(f.identity,row.id);
            if(closed(row)) x.prepare('UPDATE kg_item SET lastPhotos=?,goneAt=0 WHERE id=?')
              .run(f.photos.length?JSON.stringify(f.photos):row.lastPhotos,row.id);
          }
        }
        for(const row of x.prepare("SELECT id,dir FROM kg_item WHERE state IN ('sold','returned') AND goneAt=0").all())
          if(!current.has(row.dir)) x.prepare('UPDATE kg_item SET goneAt=? WHERE id=?').run(Date.now(),row.id);
        // Sổ ký gửi luôn giữ đúng giá đăng của bài.
        x.exec("UPDATE kg_item SET asking=j.price FROM pjob j WHERE j.id=kg_item.job AND j.archivedAt=0 AND j.price>0 AND kg_item.asking IS NOT j.price");
      });
      this.folders=new Map(items.map(f=>[f.dir,f]));
      this.error=partners.length?'':'Chưa tìm thấy thư mục hàng ký gửi. Kiểm tra Drive rồi đồng bộ lại.';
      this.scanned=Date.now();
    } catch(e) {
      this.error='Chưa đọc được Drive. Đang giữ dữ liệu lần trước. Kiểm tra ổ đĩa rồi đồng bộ lại.';
    }
  }
  all() {
    return this.x.prepare("SELECT i.*,j.active,j.price,j.updatedAt,j.captions,j.images,j.title,j.status,j.archivedAt FROM kg_item i LEFT JOIN pjob j ON i.job=j.id ORDER BY i.id").all();
  }
  view() {
    const stats=this.store.consignHistory();
    const rows=this.all().filter(i=>i.state!=='trashed').map(i=>{
      const f=this.folders.get(i.dir), job=i.job && !i.archivedAt ? {id:i.job,active:!!i.active,sold:i.status==='daban',price:i.price,updatedAt:i.updatedAt,title:i.title,caps:Object.keys(JSON.parse(i.captions||'{}')).length,images:JSON.parse(i.images||'[]').length}:null;
      return {id:i.id,code:consignCode(i.id),owner:i.owner,dir:i.dir,name:i.title||i.name,job,
        price:job?i.price:i.asking,due:i.due,suggested:f?.suggested,rev:i.rev,note:i.note,state:i.state,final:i.final,
        closedAt:i.closedAt,paidAt:i.paidAt,photos:f?.photos.slice(0,4)||[],nPhotos:f?.photos.length||0,
        missing:!f,today:stats.byJob.get(i.job)?.n||0,last:stats.byJob.get(i.job)?.last||0};
    });
    return {rows,owners:this.x.prepare('SELECT * FROM kg_owner ORDER BY name').all(),
      err:this.error,notionErr:this.pages?.problem()||'',at:this.scanned,today:stats.kg,total:stats.total,backup:this.backup};
  }
  get(id) {
    const row=this.x.prepare('SELECT * FROM kg_item WHERE id=?').get(id);
    if(!row)fail('Không tìm thấy món.');
    if(this.removing.has(row.id))fail('Đang chuyển món vào Thùng rác. Hãy tải lại sau.',409);
    return row;
  }
  change(b) {
    const {action,rev}=b;
    this.tx(()=>{
      const x=this.x;
      if(action==='owner'){
        const r=x.prepare('UPDATE kg_owner SET alias=?,contact=?,note=?,rev=rev+1 WHERE name=? AND rev=?')
          .run(clean(b.alias),clean(b.contact),clean(b.note,1000),b.owner,rev);
        if(!r.changes)fail('Người gửi vừa thay đổi. Hãy tải lại.',409);
        return;
      }
      const i=this.get(b.id),j=i.job?this.store.job(i.job):null;
      if(i.rev!==rev || (j?.price||i.asking||0)!==(b.expected||0) || (j && b.updatedAt!=null && j.updatedAt!==b.updatedAt))fail('Dữ liệu vừa thay đổi. Hãy tải lại.',409);
      let amount=null;
      if(action==='paid') {
        if(i.state!=='sold'||i.paidAt||!i.due)fail('Không có khoản cần thanh toán.');
        amount=i.due;
        x.prepare('UPDATE kg_item SET paidAt=? WHERE id=?').run(Date.now(),i.id);
      } else {
        if(i.state!=='open')fail('Món đã đóng.');
        if(action==='edit' || (action==='sell' && b.name!==undefined)) {
          // Món đã có bài: giá đăng và giá up chỉ đổi qua /api/prices, để không sót giá nào.
          if(j && b.price!==undefined)fail('Món đã có bài. Tải lại trang rồi sửa ở ô Giá.',409);
          const price=j ? j.price||null : money(b.price), due=money(b.due);
          const name=label(clean(b.name)).name;
          if(!clean(b.name))fail('Cần tên sản phẩm.');
          x.prepare('UPDATE kg_item SET name=?,asking=?,due=?,note=? WHERE id=?').run(name,price,due,clean(b.note,1000),i.id);
          if(j && j.title!==name) x.prepare('UPDATE pjob SET title=?,updatedAt=MAX(updatedAt+1,?) WHERE id=?').run(name,Date.now(),j.id);
          i.due=due;
        }
        if(action==='sell'||action==='return'){
          const sold=action==='sell';
          amount=sold?money(b.final):null;
          if(sold&&(!amount||!i.due))fail('Nhập giá hoàn về và giá bán thực tế trước khi chốt.');
          x.prepare('UPDATE kg_item SET state=?,final=?,closedAt=? WHERE id=?').run(sold?'sold':'returned',amount,Date.now(),i.id);
          if(j) this.store.setSold(j.id,true);
        } else if(action!=='edit') fail('Thao tác không hợp lệ.');
      }
      x.prepare('UPDATE kg_item SET rev=rev+1 WHERE id=?').run(i.id);
      x.prepare('INSERT INTO kg_event(item,action,amount,at) VALUES(?,?,?,?)').run(i.id,action,amount,Date.now());
    });
    if(['sell','return'].includes(action))this.poster.markReplan();
    if(action!=='owner')this.store.db.invalidateItemCache?.();
    this.queueBackup();
    return {ok:true};
  }
  guard(jobId,action,b={}) {
    const row=this.x.prepare('SELECT * FROM kg_item WHERE job=?').get(jobId);
    if(!row)return;
    if(this.removing.has(row.id))fail('Đang chuyển món vào Thùng rác. Hãy tải lại sau.',409);
    if(row.state!=='open'||!['edit','active','acc'].includes(action)) fail('Quản lý món ở Chờ lên bài → Ký gửi để giữ đúng công nợ.');
    const j=this.store.job(jobId);
    if(action==='edit'){
      if(b.kind!=='kygui'||b.itemId)fail('Không thể đổi nguồn bài ký gửi.');
      b.srcDir=row.dir;
      b.title=label(clean(b.title)).name;
      delete b.price;
      delete b.priceUp;
    }
    if((action==='active'?b.on:b.active!==false) && !j?.price)fail('Cần giá bán trước khi bật đăng.');
  }
  create(id) {
    if(!this.creating.has(id))this.creating.set(id,this.importPhotos(id).finally(()=>this.creating.delete(id)));
    return this.creating.get(id);
  }
  async importPhotos(id) {
    const i=this.get(id);
    if(i.state!=='open')fail('Món đã đóng.');
    if(i.job)return {ok:true,id:i.job};
    const f=this.folders.get(i.dir),root=this.drive.root();
    if(!f?.photos.length || this.error)fail('Chưa đọc được ảnh. Đồng bộ Drive rồi thử lại.');
    await fs.mkdir(this.mediaDir,{recursive:true});
    const staging=await fs.mkdtemp(path.join(this.mediaDir,'kg-'));
    const images=[];
    try {
      for(const name of f.photos.slice(0,30)) {
        const src=await drivePhotoFile(root,i.dir,name);
        if(!src)fail('Ảnh vừa thay đổi. Hãy đồng bộ lại.');
        await fs.copyFile(src,path.join(staging,name));
        images.push(name);
      }
      const jobId=this.tx(()=>{
        const current=this.get(id);
        if(current.rev!==i.rev || current.job || current.dir!==i.dir || root!==this.drive.root())fail('Món vừa thay đổi. Thử lại.',409);
        const acc=this.store.settings().accs[0]?.id||'ba';
        const job=this.store.saveJob({title:i.name,acc,itemId:'',captions:{},lists:[],times:[],days:[0,1,2,3,4,5,6],
          active:false,groupMode:'auto',timeMode:'auto',kind:'kygui',srcDir:i.dir,price:i.asking||0});
        this.x.prepare('UPDATE pjob SET images=?,srcDir=? WHERE id=?').run(JSON.stringify(images),i.dir,job);
        this.x.prepare('UPDATE kg_item SET job=?,rev=rev+1 WHERE id=?').run(job,id);
        require('node:fs').renameSync(staging,path.join(this.mediaDir,String(job)));
        return job;
      });
      this.queueBackup();
      return {ok:true,id:jobId};
    } finally { await fs.rm(staging,{recursive:true,force:true}); }
  }
  queueBackup() {
    if(!this.dataDir||this.timer)return;
    this.timer=setTimeout(()=>{this.timer=null;this.saveBackup();},1000);
    this.timer.unref();
  }
  async saveBackup() {
    if(!this.dataDir)return;
    if(this.writing){this.queueBackup();return;}
    this.writing=true;
    try {
      // Cấu hình riêng trên máy, không nhận đường dẫn từ trình duyệt hoặc thư mục ảnh chia sẻ.
      const config=JSON.parse(await fs.readFile(path.join(this.dataDir,'kg-private.json'),'utf8'));
      const dir=await fs.realpath(config.folder);
      const st=await fs.stat(dir,{bigint:true});
      if(!this.drive.root() || !st.isDirectory() || !st.ino || path.resolve(config.folder)!==dir ||
         config.identity!==[st.dev,st.ino,st.birthtimeMs].join(':') ||
         !path.relative(this.drive.root(),dir).startsWith('..'+path.sep)) fail('Kiểm tra lại thư mục sao lưu.');
      const data={version:1,owners:this.x.prepare('SELECT * FROM kg_owner').all(),
        items:this.all(),events:this.x.prepare('SELECT * FROM kg_event ORDER BY id').all()};
      if(!data.items.length && !data.owners.length)return;
      const body=JSON.stringify(data,null,2);
      const hash=createHash('sha256').update(body).digest('hex');
      const today=require('./poster').dayKey(Date.now());
      const file=path.join(dir,'kg-'+today+'.json');
      if(this.hash!==hash+today || !(await fs.stat(file).catch(()=>null))) {
        const tmp=file+'.'+require('node:crypto').randomUUID()+'.tmp';
        await fs.writeFile(tmp,body,{mode:0o600,flag:'wx'});
        await fs.rename(tmp,file);
        this.hash=hash+today;
      }
      this.backup={at:Date.now()};
    } catch(e) { this.backup={at:this.backup.at,err:'Chưa sao lưu được. Kiểm tra thư mục Drive riêng.'}; }
    finally{this.writing=false;}
  }
  start() {
    if(process.env.LCR_TEST)return;
    const refresh=()=>this.sync().then(()=>this.saveBackup()).catch(()=>{this.error='Chưa đồng bộ được Drive.';});
    refresh();
    setInterval(refresh,5*60*1000).unref();
    // Tính lại phần lịch tự động một lần khi nâng cấp. Giữ phiên khoá, đang chạy và đã nhận.
    if(!this.store.db.getSettings().consign516){
      if(this.store.jobs().some(j=>j.active && j.kind==='kygui'))this.poster.markReplan(undefined,{preserveVolume:true});
      this.store.db.saveSettings({consign516:true});
    }
  }
}
module.exports={Consign,scan,label};
