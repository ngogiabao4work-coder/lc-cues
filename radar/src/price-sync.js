'use strict';

/* v5.1.0: đồng bộ giá Kho Notion → đăng bài.
   Giá đăng bài (giá up mặc định): cột "Giá bán đề xuất" trong Kho Notion → items.price (đồng bộ sẵn ở inventory-sync).
   Caption, bình luận đầu, câu up dùng ô giá, điền lúc ĐĂNG chứ không lúc lưu:
     {giá}    → giá kiểu Long viết thẳng: 2m5, 1m8, 10m, 950k (giống bình luận đầu xưa nay)
     {giá mx} → giá ẩn số lẻ kiểu chợ gậy: {1mx nhỏ|1mx bé|…}, {1mx|1mx trung|…}, {9xxk|chưa tới 1m|…}
   Không bao giờ đọc hay trả giá thu (cost). */

const { priceLong } = require('./match');
const { priceSpin } = require('./caption-draft');

const SLOT_RE = /\{\s*gi[aá]\s*(mx)?\s*\}/giu;
const SLOT_TEST = /\{\s*gi[aá]\s*(?:mx)?\s*\}/iu;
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
  const group = priceSpin(price);
  if (price >= 9e5 && price < 1e6) return group.replace(/\}$/, '|chưa tới 1m}');
  return group || priceLong(price);
}

/* Điền giá vào mọi ô {giá} / {giá mx}. missing = có ô giá mà món chưa có giá bán. */
function fillPrice(text, value) {
  const source = nfc(text), price = validPrice(value);
  if (!hasPriceSlot(source)) return { text: String(text || ''), missing: false, used: false };
  if (!price) return { text: source, missing: true, used: true };
  return { text: source.replace(SLOT_RE, (_, mx) => (mx ? priceMx(price) : priceLong(price))), missing: false, used: true };
}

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
function convertText(text, value) {
  const price = validPrice(value);
  const source = nfc(text);
  const out = { text: source, changed: 0, unsure: [] };
  if (!source.trim() || !price) return out;
  const KEEP = [];
  const keep = slot => { KEEP.push(slot); return `\u0003${KEEP.length - 1}\u0003`; };
  let s = source.replace(SLOT_RE, m => keep(m));
  // 1) nhóm giá ẩn của bản nháp: {2mx|2.x triệu|2mx trung|2,x triệu}
  s = s.replace(/\{[^{}]*\}/g, group => {
    const v = priceGroupValue(group);
    if (!v) return group;
    if (priceSpin(v) === priceSpin(price) || priceMx(v) === priceMx(price)) { out.changed++; return keep('{giá mx}'); }
    out.unsure.push({ text: group.slice(1).split('|')[0], why: `khác giá Kho ${show(price)}` });
    return keep(group);
  });
  // 2) giá viết thẳng: 2m5, 2tr5, 2.500.000, 2,5 triệu, 950k
  s = s.replace(EXACT_RE, token => {
    const v = exactValue(token);
    if (v < 1e5) return token;
    if (v === price) { out.changed++; return keep('{giá}'); }
    out.unsure.push({ text: token.trim(), why: `khác giá Kho ${show(price)}` });
    return token;
  });
  // 3) giá ẩn đứng riêng: 2mx, 9xxk
  s = s.replace(VAGUE_RE, token => {
    if (inRange(vagueRange(token), price)) { out.changed++; return keep('{giá mx}'); }
    out.unsure.push({ text: token.trim(), why: `khác giá Kho ${show(price)}` });
    return token;
  });
  out.text = s.replace(/\u0003(\d+)\u0003/g, (_, i) => KEEP[Number(i)]);
  return out;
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

module.exports = { SLOT_RE, STALE_DAYS, hasPriceSlot, priceMx, fillPrice, convertText, exactValue, textHasPrice, postCarriesOldPrice, validPrice };
