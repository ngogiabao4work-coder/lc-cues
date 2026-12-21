'use strict';

/* v5.1.0: đồng bộ giá Kho Notion → đăng bài.
   Giá đăng bài (giá up mặc định): cột "Giá bán đề xuất" trong Kho Notion → items.price (đồng bộ sẵn ở inventory-sync).
   Caption, bình luận đầu, câu up dùng ô giá, điền lúc ĐĂNG chứ không lúc lưu:
     {giá}    → giá kiểu Long viết thẳng: 2m5, 1m8, 10m, 950k (giống bình luận đầu xưa nay)
     {giá mx} → giá ẩn số lẻ kiểu chợ gậy: {1mx nhỏ|1mx bé|…}, {1mx|1mx trung|…}, {9xxk|chưa tới 1m|…}
   Không bao giờ đọc hay trả giá thu (cost). */

const { priceLong } = require('./match');
const { priceSpin } = require('./caption-draft');

const SLOT_RE = /\{\s*gi[aá](?:\s+([^{}|]+?))?\s*\}/giu;
const SLOT_TEST = new RegExp(SLOT_RE.source,'iu');
const STALE_DAYS = 30;

const nfc = text => String(text || '').normalize('NFC');
const validPrice = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

function hasPriceSlot(text) {
  return SLOT_TEST.test(nfc(text));
}

/* giá ẩn số lẻ = priceSpin của bản nháp, thêm "chưa tới 1m" cho món 900k–999k */
function priceMx(value) {
  const price = validPrice(value);
  if(price>=1e6 && price%1e6>0 && price%1e6<1e5)return '{'+Math.floor(price/1e6)+'mx|'+Math.floor(price/1e6)+'.x triệu}';
  const group = priceSpin(price);
  if (price >= 9e5 && price < 1e6) return group.replace(/\}$/, '|chưa tới 1m}');
  return group || priceLong(price);
}

/* Điền giá vào mọi ô {giá} / {giá mx}. missing = có ô giá mà món chưa có giá bán. */
function extraPrices(input = []) {
  const bad = () => { throw Object.assign(Error('Kiểm tra tên và giá phụ. Tên từ 1 đến 20 ký tự, không trùng nhau.'),{http:400}); };
  if (!Array.isArray(input)) bad();
  const seen = new Set(['mx','up']);
  return input.map(entry=>{
    const key=nfc(entry?.key).trim().toLowerCase(), price=require('../public/sale-input').priceVnd(entry?.price);
    if (!price || !key || Array.from(key).length>20 || /[{}|\r\n]|\smx$/u.test(key) || seen.has(key)) bad();
    seen.add(key);
    return {key,price};
  });
}
function fillPrices(text,{main,extra=[],up}={}) {
  const source=nfc(text);
  if (!hasPriceSlot(source)) return {text:String(text||''),missing:false,used:false};
  let missing=false;
  const filled=source.replace(SLOT_RE,(whole,raw='')=>{
    const label=raw.trim().toLowerCase(), mx=/(^|\s)mx$/u.test(label);
    const key=mx ? label.slice(0,-2).trim() : label;
    const amount=validPrice(!key ? main : key==='up' ? up || main : extra.find(e=>e.key===key)?.price);
    if(!amount){missing=true;return whole;}
    return mx ? priceMx(amount) : exactLabel(amount);
  });
  return {text:filled,missing,used:true};
}
function exactLabel(value) {
  const price=validPrice(value);
  if(!price)return '';
  if(price%1000)return price.toLocaleString('vi-VN')+'đ';
  return require('../public/sale-input').formatPrice(price);
}
function fillPrice(text, value) { return fillPrices(text,{main:value}); }

/* ---------- đọc giá gõ tay ---------- */
const UNIT = '(?:m|tr|triệu|trieu)';
const END = '(?![\\p{L}\\p{N}])';
const START = '(?<![\\p{L}\\p{N}.,])';
const EXACT_RE = new RegExp(`${START}(?:\\d{1,3}\\s?${UNIT}\\s?\\d?${END}|\\d{1,3}[.,]\\d\\s?${UNIT}${END}|\\d{1,3}(?:[.,]\\d{3}){1,2}\\s?(?:đ|vnd|₫)?${END}|\\d{3,5}\\s?k${END})`, 'giu');
const VAGUE_RE = new RegExp(`${START}(?:\\d{1,3}\\s?(?:mx|\\.x\\s?triệu|,x\\s?triệu|xtr)|\\dxxk|\\d\\s?trăm\\s?xx|\\dxx\\s?nghìn)${END}`, 'giu');

function exactValue(token) {
  const t = nfc(token).toLowerCase().replace(/\s+/g, '');
  let m;
  if ((m = t.match(/^(\d{1,3})(?:m|tr|triệu|trieu)(\d)?$/u))) return Number(m[1]) * 1e6 + Number(m[2] || 0) * 1e5;
  if ((m = t.match(/^(\d{1,3})[.,](\d)(?:m|tr|triệu|trieu)$/u))) return Number(m[1]) * 1e6 + Number(m[2]) * 1e5;
  if ((m = t.match(/^(\d{1,3}(?:[.,]\d{3}){1,2})(?:đ|vnd|₫)?$/u))) return Number(m[1].replace(/[.,]/g, ''));
  if ((m = t.match(/^(\d{3,5})k$/u))) return Number(m[1]) * 1000;
  return 0;
}

/* khoảng giá mà một chữ ẩn số lẻ chỉ tới: "2mx" → [2tr, 3tr), "9xxk" → [900k, 1tr) */
function vagueRange(token) {
  const t = nfc(token).toLowerCase();
  const m = t.match(/\d+/)?.[0];
  if (!m) return null;
  if (/xxk|trăm|nghìn/u.test(t)) return [Number(m) * 1e5, (Number(m) + 1) * 1e5];
  return [Number(m) * 1e6, (Number(m) + 1) * 1e6];
}
const inRange = (range, price) => !!range && price >= range[0] && price < range[1];

/* nhóm spintax chỉ gồm cách nói giá ẩn (do bản nháp tạo): trả giá trị mẫu nếu khớp priceSpin/priceMx của một mức giá */
function priceGroupValue(group) {
  const first = group.slice(1).match(/\d+/)?.[0];
  if (!first) return 0;
  const n = Number(first);
  const candidates = /xxk|trăm xx|xx nghìn/u.test(group)
    ? Array.from({ length: 10 }, (_, t) => n * 1e5 + t * 1e4)
    : Array.from({ length: 10 }, (_, x) => n * 1e6 + x * 1e5);
  return candidates.find(v => priceSpin(v) === group || priceMx(v) === group) || 0;
}

/* Hiện giá dễ đọc cho Long trong cảnh báo */
const show = value => priceLong(value) || String(value);

/* Đổi giá gõ tay sang ô giá. Chỉ đổi chỗ CHẮC CHẮN đúng giá Kho hiện tại; chỗ khác giá → unsure để Long tự xem. */
function convertText(text,value) {
  const source=nfc(text), out={text:source,changed:0,unsure:[]};
  const ctx=typeof value==='object'&&value ? value : {main:value};
  const main=validPrice(ctx.main), up=validPrice(ctx.up);
  const prices=[{key:'',price:main},...(ctx.extra||[])];
  if(up && up!==main)prices.push({key:'up',price:up});
  const valid=prices.filter(e=>e.price>0);
  if(!source.trim() || !valid.length && typeof value!=='object')return out;
  const ignored=new Set(ctx.ignored||[]);
  const spans=[];
  function mark(token,index,match,mx,label=token) {
    if(ignored.has(token.trim()))return;
    const hits=valid.filter(e=>match(e.price));
    const reason=hits.length>1?'khớp nhiều giá':'khác giá hiện tại '+(main?show(main):'chưa đặt');
    const slot=hits.length===1 ? '{giá'+(hits[0].key?' '+hits[0].key:'')+(mx?' mx':'')+'}' : null;
    spans.push({index,end:index+token.length,token,slot,label,reason});
  }
  const skip=[];
  for(const m of source.matchAll(/\{[^{}]*\}/gu)){
    const g=m[0], value=priceGroupValue(g);
    if(hasPriceSlot(g))skip.push([m.index,m.index+g.length]);
    else if(value){
      const range=vagueRange(g);
      mark(g,m.index,p=>inRange(range,p),true,g.slice(1).split('|')[0]);
      skip.push([m.index,m.index+g.length]);
    }else if(g.includes('|')){
      const parts=g.slice(1,-1).split('|');
      const ranges=parts.map(v=>new RegExp('^(?:'+VAGUE_RE.source+')$','iu').test(v.trim())?vagueRange(v):null);
      if(ranges.every(r=>r&&r[0]===ranges[0][0])){
        mark(g,m.index,p=>inRange(ranges[0],p),true);
        skip.push([m.index,m.index+g.length]);
      }
    }
  }
  for(const [pattern,mx] of [[EXACT_RE,false],[VAGUE_RE,true]]){
    pattern.lastIndex=0;
    for(const m of source.matchAll(pattern)){
      if(skip.some(([a,b])=>m.index>=a&&m.index<b))continue;
      const token=m[0].trim(), v=exactValue(token);
      if(!mx && v<1e5)continue;
      if(v===1e6&&/chưa tới\s*$/iu.test(source.slice(0,m.index))&&valid.some(e=>e.price>=9e5&&e.price<1e6))continue;
      mark(token,m.index,p=>mx?inRange(vagueRange(token),p):v===p,mx);
    }
  }
  let pos=0,s='';
  for(const part of spans.sort((a,b)=>a.index-b.index)){
    if(part.index<pos)continue;
    s+=source.slice(pos,part.index);
    if(part.slot){s+=part.slot;out.changed++;}
    else{
      out.unsure.push({text:part.label,token:part.token,index:part.index,why:part.reason});
      s+=part.token;
    }
    pos=part.end;
  }
  out.text=s+source.slice(pos);
  return out;
}

/* v5.32.4: tự đổi giá gõ tay sang ô giá để caption luôn theo giá Kho.
   Chỉ đổi khi chắc: chưa có ô {giá} nào (có ô rồi thì các giá gõ tay còn lại là giá khác, vd "chuôi lẻ 5m"),
   mọi giá gõ tay trong đoạn cùng chỉ một mức giá, và mức đó gần giá hiện tại (0,5×–2×). */
function tokenRange(token) {
  if (new RegExp('^(?:'+VAGUE_RE.source+')$','iu').test(token.trim())) return vagueRange(token);
  const v = exactValue(token);
  return v >= 1e5 ? [v, v + 1] : null;
}
function priceTokens(text) {
  const out = [];
  for (const re of [EXACT_RE, VAGUE_RE]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const token = m[0].trim(), range = tokenRange(token);
      if (range) out.push({ index: m.index, end: m.index + m[0].length, token, range, mx: re === VAGUE_RE });
    }
  }
  return out.sort((a, b) => a.index - b.index).filter((t, i, a) => !i || t.index >= a[i - 1].end);
}
function autoSlot(text, value) {
  const ctx = typeof value === 'object' && value ? value : { main: value };
  const main = validPrice(ctx.main);
  const source = nfc(text);
  const none = { text: String(text || ''), changed: 0 };
  if (!main || !source.trim() || hasPriceSlot(source) || (ctx.extra || []).length) return none;
  const exact = convertText(source, ctx);
  if (exact.changed) return { text: exact.text, changed: exact.changed };
  const tokens = priceTokens(source);
  if (!tokens.length) return none;
  const lo = Math.max(...tokens.map(t => t.range[0])), hi = Math.min(...tokens.map(t => t.range[1]));
  if (lo >= hi) return none;                                   // nhiều mức giá khác nhau → để Long tự xem
  if (lo > main * 2 || hi <= main / 2) return none;            // quá xa giá hiện tại → có thể là giá món khác
  let changed = 0;
  // nhóm spintax chỉ toàn cách nói giá ("{3mx nhỏ|3mx bé|3.x triệu (x bé tí ti)}") → thay cả nhóm bằng một ô giá
  let out = source.replace(/\{([^{}]*\|[^{}]*)\}/gu, (whole, inner) => {
    const parts = inner.split('|');
    const found = parts.map(part => priceTokens(part));
    // mỗi lựa chọn bắt đầu bằng giá, phía sau chỉ là chữ nói thêm ngắn ("nhỏ", "(x mầm non)")
    const pure = found.every((f, i) => {
      if (f.length !== 1 || parts[i].trimStart().indexOf(f[0].token) !== 0) return false;
      const tail = parts[i].trim().slice(f[0].token.length);
      return tail.length <= 20 && !/[\d:]/u.test(tail) && !/gi[aá]/iu.test(tail);
    });
    if (!pure) return whole;
    changed++;
    return found.some(f => f[0].mx) ? '{giá mx}' : '{giá}';
  });
  const rest = priceTokens(out);
  if (rest.length) {
    let pos = 0, s = '';
    for (const t of rest) { s += out.slice(pos, t.index) + (t.mx ? '{giá mx}' : '{giá}'); pos = t.end; changed++; }
    out = s + out.slice(pos);
  }
  return changed ? { text: out, changed } : none;
}

/* bài đã đăng có ghi giá không (để chỉ cảnh báo bài thật sự mang giá) */
function textHasPrice(text) {
  const s = nfc(text);
  EXACT_RE.lastIndex = 0; VAGUE_RE.lastIndex = 0;
  const exact = [...s.matchAll(EXACT_RE)].some(m => exactValue(m[0]) >= 1e5);
  return exact || VAGUE_RE.test(s);
}

/* giá Kho viết thường (không spintax) cho bài đã lên, so với lúc đăng */
function postCarriesOldPrice(post, price, lastChangeAt) {
  if (!price || !textHasPrice(post.text)) return false;
  if (post.priceAt > 0) return post.priceAt !== price;
  return lastChangeAt > post.postedAt;   // bài đăng trước bản 5.1.0 chưa ghi giá lúc đăng
}

module.exports = { autoSlot, exactLabel, vagueRange, SLOT_RE, STALE_DAYS, hasPriceSlot, priceMx, extraPrices, fillPrices, fillPrice, convertText, exactValue, textHasPrice, postCarriesOldPrice, validPrice };
