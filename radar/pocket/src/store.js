import {DatabaseSync} from 'node:sqlite';
import {randomBytes, createHash} from 'node:crypto';
import {normalizeLead} from './queue.js';
import {quote} from './trade.js';
import {receipt, publicProfile} from './record.js';

export const token = () => randomBytes(24).toString('base64url');
export function fail(message,status=400) {
  throw Object.assign(new Error(message),{status});
}
export const requireText = (input,max=300,optional=false) => {
  if(typeof input!=='string'||input.trim().length>max||(!optional&&!input.trim())) fail('Kiểm tra lại nội dung đã nhập.');
  return input.trim();
};
function validated(fn){
  try {return fn()}
  catch(e){if (e instanceof TypeError) fail('Dữ liệu gửi lên chưa đúng định dạng.');fail(e.message)}
}
function dayOrEmpty(value) {
  if(!value)return '';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0,10)!==value) fail('Kiểm tra lại ngày hẹn.');
  return value;
}
export const today = () => new Date(Date.now()+7*3600000).toISOString().slice(0,10);
function manualLead(input) {
  const note = requireText(input.note??'',1500,true);
  const model = requireText(input.model??'',120,true);
  if(!model&&!note)fail('Nhập nhu cầu hoặc ghi chú của khách.');
  const min = Number(input.min||0), max = Number(input.max||0);
  if(![min,max].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1e10) || (max&&min>max))fail('Kiểm tra khoảng ngân sách.');
  return {kind:'find',source:'pocket',name:requireText(input.name||'Khách mới',80),model,need:model,
    notes:note,contact:requireText(input.contact??'',120,true),region:requireText(input.region??'',90,true),
    min,budget:max,remind:dayOrEmpty(input.remind),codes:[]};
}
function addExpiry(item) {
  return {...item, overdue:!!(item.remind&&item.remind<=today()&&item.stage!=='closed')};
}
const leadFromRow = row => addExpiry({...JSON.parse(row.fields),id:row.id,created:row.created,updated:row.updated,revision:row.rev});
function fullRecord(row) {
  if(!row)fail('Hồ sơ đã được đóng hoặc mã đã đổi.',404);
  return {id:row.id,revision:row.rev,token:row.access,receipt:JSON.parse(row.payload),services:JSON.parse(row.services)};
}
function checkPublicCare(text) {
  if(text.length>450)fail('Điều kiện hỗ trợ chỉ được dài tối đa 450 ký tự.');
  const normalized=text.normalize('NFKC');
  if(normalized.includes('@') || /\p{Nd}(?:[\s\p{P}\p{Cf}+]*\p{Nd}){5}/u.test(normalized)){
    fail('Điều kiện hỗ trợ hiển thị trên mã QR. Hãy bỏ số điện thoại, email và các dãy số riêng tư.');
  }
}
const staleLead=()=>fail('Phiếu vừa thay đổi. Tải lại rồi thử lại.',409);
const staleRecord=()=>fail('Hồ sơ đã đổi. Tải lại trước khi sửa.',409);
const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d').trim();
const leadText = l => fold([l.name,l.contact,l.region,l.model,l.need,l.notes,...l.codes].join(' '));
const receiptText = r => fold([r.code,r.reference,r.product.name].join(' '));

// Normalize once, including on existing books, rather than parsing every JSON row per keystroke.
function addSearchColumn(db,table,column,normalize) {
  if(db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name==='search'))return;
  db.exec('ALTER TABLE '+table+' ADD COLUMN search TEXT');
  const read=db.prepare('SELECT id,'+column+' AS data FROM '+table+' WHERE id>? ORDER BY id LIMIT 200');
  const write=db.prepare('UPDATE '+table+' SET search=? WHERE id=?');
  let id=0;
  for(;;){
    const rows=read.all(id);
    if(!rows.length)return;
    for(const row of rows){
      write.run(normalize(JSON.parse(row.data)),row.id);
      id=row.id;
    }
  }
}

export class Workshop {
  constructor(file,catalog) {
    this.catalog=catalog;
    this.db=new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS leads(
        id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, updated INTEGER NOT NULL,
        request TEXT UNIQUE NOT NULL, digest TEXT NOT NULL, fields TEXT NOT NULL, rev INTEGER DEFAULT 1);
      CREATE INDEX IF NOT EXISTS lead_time ON leads(updated DESC);
      CREATE INDEX IF NOT EXISTS lead_filters ON leads(
        json_extract(fields,'$.remind'),json_extract(fields,'$.stage'),json_extract(fields,'$.kind'),updated DESC,id DESC);
      CREATE TABLE IF NOT EXISTS photos(
        lead INTEGER REFERENCES leads(id) ON DELETE CASCADE, seq INTEGER, data BLOB, PRIMARY KEY(lead,seq));
      CREATE TABLE IF NOT EXISTS records(
        id INTEGER PRIMARY KEY, reference TEXT NOT NULL, code TEXT NOT NULL, payload TEXT NOT NULL,
        access TEXT UNIQUE, services TEXT NOT NULL DEFAULT '[]', rev INTEGER DEFAULT 1, voided INTEGER DEFAULT 0,
        UNIQUE(reference,code));
      CREATE UNIQUE INDEX IF NOT EXISTS active_stock ON records(code) WHERE voided=0;`);
    this.transaction(()=>{
      addSearchColumn(this.db,'leads','fields',leadText);
      addSearchColumn(this.db,'records','payload',receiptText);
    });
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result=fn();
      this.db.exec('COMMIT');
      return result;
    } catch(error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  available(){
    const sold=new Set(this.db.prepare('SELECT code FROM records WHERE voided=0').all().map(r=>r.code));
    return this.catalog.products.filter(p=>p.status==='ban'&&!sold.has(p.code));
  }
  create(input, photos=[], manual=false) {
    if(typeof input?.key!=='string'||!/^[-a-zA-Z0-9_]{16,90}$/.test(input.key)) fail('Hãy mở lại biểu mẫu để gửi.');
    const request=(manual?'desk-':'web-')+input.key;
    const fields=Object.fromEntries(Object.keys(input).sort().map(key=>[key,input[key]]));
    const hash=createHash('sha256').update(JSON.stringify(fields));
    for(const photo of photos) hash.update(':'+photo.length+':').update(photo);
    const digest=hash.digest('hex');
    return this.transaction(()=>{
      const prior=this.db.prepare('SELECT id,digest FROM leads WHERE request=?').get(request);
      if(prior) {
        if(prior.digest!==digest)fail('Đã nhận phiên bản trước. Mở biểu mẫu mới để gửi nội dung khác.',409);
        return {id:prior.id};
      }
      const row=manual?manualLead(input):validated(()=>normalizeLead(input,this.available()));
      if(row.kind==='trade'&&!photos.length)fail('Bác thêm ít nhất một ảnh cơ nhé.');
      if(row.kind==='trade'&&input.angles?.length){
        if(input.angles.length!==photos.length)fail('Kiểm tra lại góc chụp của từng ảnh.');
        row.photoAngles=input.angles;
      }
      if(photos.length>4 || (row.kind!=='trade' && photos.length))fail('Kiểm tra số ảnh đính kèm.');
      const now=Date.now();
      const body={...row,stage:'new',photoCount:photos.length,internal:'',reply:'',remind:row.remind||''};
      const {lastInsertRowid:id}=this.db.prepare('INSERT INTO leads(created,updated,request,digest,fields,search) VALUES(?,?,?,?,?,?)')
        .run(now,now,request,digest,JSON.stringify(body),leadText(body));
      if(photos.length) {
        const insert=this.db.prepare('INSERT INTO photos VALUES(?,?,?)');
        photos.forEach((photo,i)=>insert.run(id,i,photo));
      }
      return {id};
    });
  }
  listVersion() {
    // Include writes by this connection and other windows, plus the local date for reminders.
    const row=this.db.prepare('SELECT total_changes() AS n,data_version FROM pragma_data_version').get();
    return [row.n,row.data_version,today()].join('/');
  }
  listLeads(offset=0,{q='',stage=''}={}) {
    const term=fold(q);
    const where=[];
    const args=[];
    if(/^#\d+$/.test(term)) {
      where.push('id=?');
      args.push(term.slice(1));
    } else if(term){
      where.push("(instr(search,?) OR instr(printf('%03d',id),?))");
      args.push(term,term);
    }
    const active="json_extract(fields,'$.stage')!='closed'";
    const due=active+" AND json_extract(fields,'$.remind') BETWEEN '0001-01-01' AND ?";
    if(stage==='active')where.push(active);
    else if(stage==='due'){
      where.push(due);
      args.push(today());
    } else if(['trade','find'].includes(stage)){
      where.push("json_extract(fields,'$.kind')=?");
      args.push(stage);
    } else if(['new','working','waiting','closed'].includes(stage)){
      where.push("json_extract(fields,'$.stage')=?");
      args.push(stage);
    } else if(stage&&stage!=='all')fail('Chọn lại bộ lọc phiếu.');
    let sql='SELECT id,created,updated,fields,rev FROM leads';
    // Read reminder and stage from the index instead of decoding the whole book on each tab change.
    if(stage&&!term)sql+=' INDEXED BY lead_filters';
    if(where.length)sql+=' WHERE '+where.join(' AND ');
    sql+=' ORDER BY ';
    if(stage&&stage!=='due'&&stage!=='closed'){
      sql+='('+due+') DESC,';
      args.push(today());
    }
    sql+='updated DESC,id DESC LIMIT 51 OFFSET ?';
    const result=this.db.prepare(sql).all(...args,offset);
    return {rows:result.slice(0,50).map(leadFromRow),more:result.length>50};
  }
  lead(id) {
    const row=this.db.prepare('SELECT id,created,updated,fields,rev FROM leads WHERE id=?').get(id);
    if(!row)fail('Phiếu đã được xóa. Mở lại danh sách.',404);
    return leadFromRow(row);
  }
  image(id,seq) {
    const photo=this.db.prepare('SELECT data FROM photos WHERE lead=? AND seq=?').get(id,seq);
    if(!photo)fail('Ảnh đã được xóa.',404);
    return Buffer.from(photo.data);
  }
  editLead(id,input) {
    const current=this.lead(id);
    if(input.revision!==current.revision)staleLead();
    if(input.remove===true){
      const result=this.db.prepare('DELETE FROM leads WHERE id=? AND rev=?').run(id,current.revision);
      if(!result.changes)staleLead();
      return {removed:true};
    }
    const {revision,created,updated,overdue,id:ignore,...next}=current;
    if(input.stage!==undefined) {
      if(!['new','working','waiting','closed'].includes(input.stage))fail('Kiểm tra trạng thái phiếu.');
      next.stage=input.stage;
    }
    if(input.internal!==undefined) next.internal=requireText(input.internal,1200,true);
    if(input.reply!==undefined) next.reply=requireText(input.reply,1500,true);
    if(input.remind!==undefined) next.remind=dayOrEmpty(input.remind);
    if(next.stage==='closed')next.remind='';
    const row=this.db.prepare('UPDATE leads SET fields=?,updated=?,rev=rev+1 WHERE id=? AND rev=? RETURNING id,created,updated,fields,rev')
      .get(JSON.stringify(next),Date.now(),id,revision);
    if(!row)staleLead();
    return leadFromRow(row);
  }
  estimate(id,inputs) {
    const lead=this.lead(id);
    if(lead.kind!=='trade')fail('Chọn phiếu thu cơ.');
    return validated(()=>quote(lead,inputs));
  }
  issue(body) {
    return this.transaction(()=>{
      const old=typeof body?.reference==='string' && typeof body.code==='string'
        ? this.db.prepare('SELECT * FROM records WHERE reference=? AND code=?').get(body.reference.toUpperCase(),body.code)
        : null;
      const products=old?[JSON.parse(old.payload).product]:this.catalog.products;
      const form=validated(()=>receipt(body,products));
      checkPublicCare(form.careText);
      form.reference=form.reference.toUpperCase();
      const payload=JSON.stringify(form);
      if(old) {
        if(old.voided || old.payload!==payload)fail('Mã hóa đơn đã dùng cho cây này. Kiểm tra lại các thông tin.',409);
        return fullRecord(old);
      }
      if(!this.available().some(p=>p.code===form.code))fail('Mã cây này đã được ghi bán. Kiểm tra hồ sơ đang lưu.',409);
      return this.insertReceipt(form);
    });
  }
  insertReceipt(form) {
    const result=this.db.prepare('INSERT INTO records(reference,code,payload,access,search) VALUES(?,?,?,?,?)')
      .run(form.reference,form.code,JSON.stringify(form),token(),receiptText(form));
    return this.record(result.lastInsertRowid);
  }
  records(offset=0,{q=''}={}) {
    const term=fold(q).replace(/^#(?=\d+$)/,'');
    const filter=term?' AND instr(search,?)':'';
    const args=term?[term,offset]:[offset];
    const rows=this.db.prepare('SELECT * FROM records WHERE voided=0'+filter+' ORDER BY id DESC LIMIT 51 OFFSET ?').all(...args);
    return {rows:rows.slice(0,50).map(fullRecord),more:rows.length>50};
  }
  record(id) {
    return fullRecord(this.db.prepare('SELECT * FROM records WHERE id=? AND voided=0').get(id));
  }
  share(access){
    if(!/^[\w-]{32}$/.test(access))fail('Mã hồ sơ không hợp lệ.',404);
    const record=fullRecord(this.db.prepare('SELECT * FROM records WHERE access=? AND voided=0').get(access));
    return publicProfile(record);
  }
  editRecord(id,input) {
    const current=this.record(id);
    if(input.revision!==current.revision)staleRecord();
    let row;
    switch(input.action) {
      case 'void': {
        const result=this.db.prepare('UPDATE records SET voided=1,access=NULL,rev=rev+1 WHERE id=? AND rev=? AND voided=0')
          .run(id,current.revision);
        if(!result.changes)staleRecord();
        return {voided:true};
      }
      case 'revoke':
      case 'renew':
        row=this.db.prepare('UPDATE records SET access=?,rev=rev+1 WHERE id=? AND rev=? AND voided=0 RETURNING *')
          .get(input.action==='renew'?token():null,id,current.revision);
        break;
      case 'service': {
        const day=dayOrEmpty(input.day);
        if(!day||day<current.receipt.day||day>today())fail('Chọn ngày từ lúc giao cây đến hôm nay.');
        if(!['Kiểm tra','Thay đầu tẩy','Vệ sinh','Bảo dưỡng','Đổi ngọn'].includes(input.kind))fail('Chọn loại bảo dưỡng.');
        current.services.unshift({day,kind:input.kind,note:requireText(input.note||'',450,true)});
        current.services.sort((a,b)=>b.day.localeCompare(a.day));
        row=this.db.prepare('UPDATE records SET services=?,rev=rev+1 WHERE id=? AND rev=? AND voided=0 RETURNING *')
          .get(JSON.stringify(current.services),id,current.revision);
        break;
      }
      default:fail('Hãy chọn một thao tác với hồ sơ.');
    }
    if(!row)staleRecord();
    return fullRecord(row);
  }
  close() { this.db.close() }
}
