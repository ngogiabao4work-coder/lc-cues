'use strict';

const {createHash}=require('node:crypto');
const C=require('./core'), M=require('./match');
const {priceVnd}=require('../public/sale-input');
const DAY=86400000;
const key=s=>createHash('sha256').update(s).digest('hex').slice(0,32);
const clean=(s,n=100)=>String(s??'').trim().slice(0,n);
const fold=s=>C.strip(clean(s,1200)).toLowerCase().replace(/\s+/g,' ');
const code=s=>fold(s).replace(/[^a-z0-9]+/g,'');
const active=r=>!['won','lost'].includes(r.status);
const invalid=(message,http=400)=>{throw Object.assign(new Error(message),{http});};
const states=['new','sent','waiting','won','lost'];

function safeLink(value,source=false) {
  try {
    const u=new URL(value);
    if(u.protocol!=='https:' || u.username || u.password || u.port) return '';
    if(!/^(?:[a-z0-9-]+\.)*facebook\.com$/.test(u.hostname) &&
       (source || !['fb.com','www.fb.com','m.me','zalo.me','www.messenger.com','messenger.com'].includes(u.hostname))) return '';
    return u.href.slice(0,1024);
  } catch {return '';}
}

// Không suy ra tiền từ số hiệu gậy. Khoảng tiền có hai đầu được ưu tiên.
function budget(text,price) {
  const s=fold(text);
  const range=s.match(/(?:^|[^a-z0-9.,])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:trieu|tr|m|cu)?\s*(?:[-–—]|den|toi)\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:trieu|tr|m|cu)(?![a-z0-9])/);
  if(range) {
    const [min,max]=range.slice(1).map(x=>Math.round(Number(x.replace(',','.'))*1e6));
    if(min>0 && max>=min) return {min,max};
  }
  const n=C.budgetOf(text) || Number(price);
  if(!Number.isSafeInteger(n)||n<100000||n>1e9||/\d\s*(?:m|tr)x/.test(s)) return {min:0,max:0};
  if(/(?:tu|tren|it nhat|toi thieu)\s*\d/.test(s)) return {min:n,max:0};
  return {min:0,max:n};
}

function modelName(model,text) {
  if(!model || /\d/.test(model)) return model||'';
  const base=code(model);
  if(!base || base.length>7) return model;
  const hit=fold(text).match(new RegExp('(?:^|[^a-z0-9])('+base+'[ -]?\\d{1,4})(?![a-z0-9])','i'));
  return hit?code(hit[1]).toUpperCase():model;
}
function kind(v) {
  const s=fold(v);
  if(s.startsWith('ngon')) return 'ngon';
  if(/^(nguyen|gay|co|bo)\b/.test(s))return 'bo';
  return /^(chuoi|pha|nhay|bao)\b/.exec(s)?.[1]||s;
}
function product(name,dict) {
  const p=C.extractProduct(name,dict);
  return {brand:code(p.brand),model:code(modelName(p.model,name)),
    kind:kind(p.type)||M.typeOf(name)[0]||'',carbon:/carbon/.test(fold(p.type)+' '+fold(name)),text:' '+fold(name).replace(/[^a-z0-9]+/g,' ')+' '};
}
function wanted(r) {
  return {brand:code(r.brand),model:code(r.model),kind:kind(r.type),carbon:/carbon/.test(fold(r.type)),min:r.min,max:r.max};
}
// Chỉ A tạo thông báo. Không ghép theo chuỗi con, ví dụ PS05 với PS050.
function rank(n,p,price) {
  if(n.kind && p.kind && n.kind!==p.kind) return '';
  const type=(!n.kind || n.kind===p.kind) && (!n.carbon || p.carbon);
  const brand=n.brand && (n.brand===p.brand || p.text.includes(' '+n.brand+' '));
  const model=n.model && (n.model===p.model || p.text.includes(' '+n.model+' '));
  const exact=!!(brand && model && type);
  const bounded=!!(n.min||n.max);
  const within=price>0 && bounded && (!n.min||price>=n.min) && (!n.max||price<=n.max);
  const near=price>0 && bounded && (!n.min||price>=n.min*.85) && (!n.max||price<=n.max*1.15);
  if(exact && within)return 'A';
  if(type && (brand || (!n.brand && model)) && (!n.model || model) && (near||!bounded||!price))return 'B';
  if(exact || (type && n.kind && near && (!n.brand||brand)) || (brand && !n.kind && near))return 'C';
  return '';
}

function guess(p,dict) {
  const text=clean(p.text,1600);
  const found=C.extractProduct(text,dict);
  const brand=clean(p.brand||found.brand),model=clean(modelName(p.model||found.model,text));
  const type=clean(p.ptype||found.type);
  const person=!p.anon && !C.isAnonName(p.author) && !/^(anon:|name:|alias:)/.test(p.akey||'')?clean(p.authorId):'';
  const {min,max}=budget(text,p.price);
  // Trùng tên không đủ để gộp. Cùng mã người mua nhưng nhu cầu khác vẫn tách.
  const signature=[code(brand),code(model),code(type),model?'':[min,max].join('-')].join('/');
  const id=key(person&&(brand||model||type)?JSON.stringify([person,signature]):'post:'+p.id);
  const contact=/^\d{4,22}$/.test(person)?'https://www.facebook.com/'+person:'';
  return {id,person,name:clean(p.author)||'Khách ẩn danh',brand,model,type,min,max,region:clean(p.region),
    source:'Facebook',contact,url:safeLink(p.link,true),text,postId:p.id,at:p.at,akey:p.akey,
    sentAt:p.status==='xong'?(p.statusAt||p.at):0};
}

function validate(b,base,now) {
  const result={...base};
  for(const [f,n] of Object.entries({name:120,brand:80,model:80,type:80,region:80,note:800,contact:500,source:30})) {
    if(f in b)result[f]=clean(b[f],n);
  }
  if(!result.name)invalid('Nhập tên hoặc biệt danh khách.');
  if(!result.model && !result.brand && !result.type && !result.note && !result.text)invalid('Nhập nhu cầu của khách.');
  if(!['Facebook','Zalo','Messenger','Cửa hàng','Khác'].includes(result.source))invalid('Nguồn không hợp lệ.');
  for(const f of ['min','max']) {
    if(!(f in b)) continue;
    result[f]=b[f]===0 || !clean(b[f]) ? 0 : priceVnd(b[f]);
    if(!Number.isSafeInteger(result[f])||result[f]<0) invalid('Ngân sách không hợp lệ. Ví dụ 8tr hoặc 8.000.000.');
  }
  if(result.min && result.max && result.min>result.max)invalid('Giá thấp nhất phải nhỏ hơn hoặc bằng giá cao nhất.');
  if(b.status!==undefined) {
    if(!states.includes(b.status))invalid('Trạng thái không hợp lệ.');
    result.status=b.status;
  }
  if((result.status==='sent' && base.status!=='sent') || b.contacted===true) {
    result.status='sent';
    result.lastContact=now;
    result.history=[now,...(base.history||[])].slice(0,20);
    result.nextAt=0;
  }
  if(b.remind!==undefined) {
    const days=Number(b.remind);
    if(![0,1,3,7].includes(days))invalid('Ngày hẹn không hợp lệ.');
    result.nextAt=days?now+days*DAY:0;
  }
  if(!active(result))result.nextAt=0;
  return result;
}

module.exports={DAY,clean,fold,code,invalid,safeLink,active,states,budget,modelName,product,wanted,rank,guess,validate};
