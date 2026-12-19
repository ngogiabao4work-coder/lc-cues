'use strict';

const {createHash}=require('node:crypto');
const C=require('./core');
const {DAY,clean,fold,code,safeLink,modelName}=require('./needs-match');
const {priceVnd}=require('../public/sale-input');

const hash=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
const version=/\b(gen(?:eration)?|v(?:er(?:sion)?)?|doi|(?:phien )?ban|the he)\s*[-.:]?\s*(\d{1,4}(?:\.\d+)?[a-z]?|ii|iii|iv)\b/g;
const special=/\b(limited|premium|special edition|standard|pro|max|plus)\b/g;

function product({brand,model,ptype,text},dict) {
  // Dùng cột Radar đã nhận diện. Chỉ phân tích lại tên món kho và bài cũ thiếu cột.
  const found=brand==null || model==null ? C.extractProduct(text,dict) : {};
  brand=clean(brand||found.brand);
  const source=fold(text);
  model=clean(modelName(model||found.model,source));
  // Ô Model nhập tay có thể đã bao gồm "Gen 2" hoặc "V2".
  const suffixVersion=fold(model).match(/\s+(?:gen(?:eration)?|v(?:er(?:sion)?)?|doi|the he|phien ban|ban)\s*[-.:]?\s*(?:\d{1,4}(?:\.\d+)?[a-z]?|ii|iii|iv)$/);
  const variantText=suffixVersion?fold(model):source;
  if(suffixVersion)model=model.slice(0,-suffixVersion[0].length).trim();
  // Cây sản phẩm gom một số mã con vào chung một dòng, ví dụ EC9P → EC9.
  if(model && /\d/.test(model)) {
    const base=code(model);
    const suffix=source.match(new RegExp('\\b'+base+'(-[a-z0-9]{1,5}|[a-z]{1,3})\\b'));
    if(suffix)model+=suffix[1].toUpperCase();
  }
  const type=clean(ptype||found.type);
  const brandCode=code(brand),modelCode=code(model);
  const sku=brandCode && modelCode ? brandCode+'/'+modelCode : '';
  const variants=new Set();
  for(const [,label,n] of variantText.matchAll(version)) {
    // "Bán 8 triệu" và "cần bán 1 cây" không phải phiên bản.
    if(label==='ban' && !suffixVersion && !new RegExp('bản\\s*[-.:]?\\s*'+n+'\\b','i').test(text))continue;
    const prefix=label.startsWith('v')?'V':label==='doi'?'Đời ':label.includes('ban')?'Bản ':'Gen ';
    variants.add(prefix+n.toUpperCase());
  }
  for(const [tag] of source.matchAll(special))if(!fold(model).includes(tag))variants.add(tag.toUpperCase());
  const variant=[...variants].sort().join(' ');
  return {brand,model,type,variant,sku,key:sku+'/'+code(type)+'/'+code(variant)};
}

function compatible(need,item) {
  if(!need.sku || need.sku!==item.sku || (need.variant && need.variant!==item.variant))return false;
  if(!need.type)return true;
  if(code(need.type)==='ngon')return code(item.type).startsWith('ngon');
  return code(need.type)===code(item.type);
}

function conditionOf(raw) {
  const text=fold(raw);
  if(/\b(?:nut|cong|me|vo|sua chua|da sua|loi|tray nang|xuoc nang)\b/.test(text))return '';
  const percents=new Set([...text.matchAll(/\b(100|[5-9]\d)\s*%/g)].map(m=>m[1]));
  if(percents.size>1 || /\d\s*[-–]\s*\d+\s*%/.test(text))return '';
  if(percents.size)return [...percents][0]+'%';
  if(/\b(?:likenew|like new|nhu moi|luot)\b/.test(text))return 'Lướt';
  if(/\b(?:moi nguyen|moi tinh|nguyen seal|brand new|new|chua su dung)\b/.test(text))return '100%';
  if(/(?:^|\s)mới(?:$|\s*(?:giá|[,.;:]))/iu.test(raw))return 'Mới';
  if(/(?:^|\s)cũ(?:$|\s|[,.;:])/iu.test(raw))return 'Đã dùng';
  if(/\b(?:da qua su dung|da su dung|hang cu|used)\b/.test(text))return 'Đã dùng';
  return '';
}

// Giá Radar có thể là trung điểm ước tính của "8mx". Chỉ dùng số tiền rõ ràng,
// không tự chọn giữa các giá, mức bù, tiền cọc, giá bộ hay khoảng giá.
const amount=/(?<![\p{L}\d.,])(?:\d{1,3}(?:[.,]\d{3}){1,2}(?:\s*(?:đ|vnd|đồng))?|\d{1,3}(?:[.,]\d{1,2})?\s*(?:triệu|trieu|tr|củ|m)\d{0,3}|\d{2,4}\s*k|[1-9]\d{5,8}(?:\s*(?:đ|vnd|đồng))?)(?![\p{L}\d])/giu;
function asking(p) {
  const raw=C.lower(p.text);
  const text=C.strip(raw+' '+(p.priceRaw||''));
  const uncertain={price:null,problem:'Giá mơ hồ, xem lại bài'};
  if(/\b(?:combo|tron bo|ca bo|nhieu cay|[2-9]\s*cay|tra gop|bu them|doi bu|coc)\b/.test(text))
    return {price:null,problem:'Có thể là giá bộ, đổi bù hoặc tiền cọc'};
  if(/\b(?:gia goc|gia niem yet|mua moi|mua luc|mua gia|gia\s*:?\s*(?:ib|inbox|lien he))\b/.test(text))return uncertain;
  if(/\d\s*(?:(?:m|tr|trieu|cu)\s*)?x+|\bx+\d*(?:m|tr|k)\b|\b(?:tam|khoang|hon|duoi|tren|tu)\s*[:~]?\s*\d|(?:m|tr|trieu|cu)\s*(?:may|ruoi|hon|nho|trung|lon)\b|\d\s*(?:[-–—~]|den|toi)\s*\d+(?:[.,]\d+)?\s*(?:m|trieu|tr|k|cu)\b/.test(text))
    return uncertain;
  const tokens=[...raw.matchAll(amount)];
  if(tokens.length>1)return uncertain;
  const token=tokens[0]?.[0];
  const plain=token?.replace(/\s+/g,'').replace(/(?:đồng|đ|vnd)$/i,'').replace(/(?:củ|triệu|trieu)/i,'m');
  let price;
  if(!plain) {
    // Một số bản ghi cũ chỉ có cột giá. Không cứu số tự đoán từ “PS05 cũ”.
    if(p.priceRaw || /\b(?:ib|inbox|lien he|xin gia|thuong luong)\b/.test(text))return uncertain;
    price=priceVnd(p.price);
  } else if(/^\d+[.,]\d{1,2}(?:m|tr)$/.test(plain)) {
    price=Math.round(parseFloat(plain.replace(',','.'))*1e6);
  } else {
    price=priceVnd(plain);
  }
  if(!price || price<50000 || (p.price && price!==p.price))
    return {price:null,problem:price || p.price ? uncertain.problem : 'Chưa ghi giá'};
  return {price,problem:''};
}

function readOffers(x,dict,blocked,{days,region,ptype},now) {
  const query=x.prepare('SELECT id,author,authorId,anon,akey,link,substr(text,1,1600) text,brand,model,ptype,price,priceRaw,region,status,'+
    "COALESCE(postedApprox,capturedAt) at FROM posts WHERE intent='BAN' AND own=0 AND COALESCE(dupOf,'')='' "+
    "AND COALESCE(sold,0)=0 AND COALESCE(status,'')!='xoa' AND COALESCE(postedApprox,capturedAt)>? "+
    'AND COALESCE(postedApprox,capturedAt)<=? ORDER BY COALESCE(postedApprox,capturedAt) DESC, rowid DESC');
  const links=new Set(),tokens=new Set(),rows=[];
  for(const p of query.iterate(now-days*DAY,now)) {
    if(blocked.has(p.akey) || (region && p.region!==region))continue;
    const item=product(p,dict);
    if(ptype && C.catGroup(item.type)!==ptype)continue;
    if(C.skipCatsOf(p.text,item.type,[item.brand]).some(c=>['doi','lip','khac'].includes(c)))continue;
    const url=safeLink(p.link,true);
    if(url) {
      const link=new URL(url);
      const path=link.pathname.replace(/\/$/,'');
      const ref=link.searchParams.get('story_fbid') || link.searchParams.get('multi_permalinks') || path.match(/\/(?:posts|permalink)\/([^/]+)$/)?.[1];
      const unique=ref?'post:'+ref:path+link.search;
      if(links.has(unique))continue;
      links.add(unique);
    }
    const seller=!p.anon && !C.isAnonName(p.author) && !/^(anon:|name:|alias:)/.test(p.akey) ? clean(p.authorId) : '';
    const caption=fold(p.text).replace(/[^a-z0-9]/g,'');
    // Chỉ gộp bài đăng lại của cùng mã người bán. Người khác chép lời vẫn tính riêng.
    const token=hash(seller && caption ? JSON.stringify([seller,item.key,caption]) : 'post:'+p.id);
    if(tokens.has(token))continue;
    tokens.add(token);
    const condition=conditionOf(p.text);
    rows.push({item,token,seller,condition,at:p.at,url,contacted:p.status==='xong',
      author:clean(p.author)||'Ẩn danh',excerpt:clean(p.text,210),...asking(p)});
  }
  return rows;
}

// Mỗi người bán có mã góp tối đa một giá (mới nhất) cho một nhóm đối chiếu.
// Sắp một lần rồi bỏ vị trí của chính người bán khi tính trung vị.
function comparisons(offers) {
  const groups=new Map();
  for(const row of offers) {
    if(!row.item.sku || !row.condition)continue;
    const key=row.item.key+'/'+row.condition;
    if(!groups.has(key))groups.set(key,new Map());
    const group=groups.get(key);
    const owner=row.seller||row.token;
    if(row.price && row.url && !group.has(owner))group.set(owner,row);
  }
  const indexes=new Map();
  for(const [key,group] of groups) {
    const sorted=[...group.values()].sort((a,b)=>a.price-b.price);
    const index=new Map(sorted.map((r,i)=>[r.seller||r.token,i]));
    indexes.set(key,{sorted,index});
  }
  return offers.map(row=>{
    const group=indexes.get(row.item.key+'/'+row.condition);
    const own=group?.index.get(row.seller||row.token);
    const count=(group?.sorted.length||0)-Number(own!==undefined);
    const at=i=>group.sorted[own!==undefined && i>=own?i+1:i].price;
    const median=count?Math.round((at(Math.floor((count-1)/2))+at(Math.floor(count/2)))/2):null;
    const warning=row.problem || (!row.item.sku?'Thiếu hãng hoặc mẫu':!row.condition?'Chưa rõ tình trạng hoặc có dấu hiệu hư hỏng':
      !row.url?'Thiếu liên kết bài gốc':count<3?'Chưa đủ 3 bài đối chiếu':'');
    const discount=median && row.price ? Math.round(100*(median-row.price)/median) : null;
    return {row,warning,count,median,discount,low:!warning && row.price<=median*.85,group,own};
  }).sort((a,b)=>Number(b.low)-Number(a.low)||b.row.at-a.row.at);
}

function offerView({item,token,author,excerpt,url,at,price,problem,condition}) {
  const {brand,model,type,variant}=item;
  return {brand,model,type,variant,token,author,excerpt,url,at,price,problem,condition};
}
function compareView({row,warning,count,median,discount,low,group,own}) {
  const sources=[];
  for(let i=Math.max(0,Math.floor((count-4)/2));i<count && sources.length<4;i++) {
    const {price,url}=group.sorted[own!==undefined && i>=own?i+1:i];
    sources.push({price,url});
  }
  return {...offerView(row),warning,count,median,discount,low,sources};
}
module.exports={product,compatible,asking,readOffers,comparisons,offerView,compareView};
