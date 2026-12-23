'use strict';
(()=>{
function priceLong(v) {
  v = Number(v);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v < 1e6) return Math.round(v / 1000) + 'k';
  const units = Math.round(v / 1e5);
  const m = Math.floor(units / 10), r = units % 10;
  return r ? `${m}m${r}` : `${m}m`;
}

function choices(...options) {
  return `{${options.join('|')}}`;
}

/* v4.3.18: giá ẩn số lẻ kiểu chợ gậy (lấy từ bài thật Radar đọc được: "1mx tiểu học", "5mx bé xíu", "2mx bé tí có x là bay"…).
   Số lẻ x < 5 → nói khéo cho người đọc thấy rẻ; x ≥ 5 → để "mx"/".x triệu"; tròn triệu → ghi thẳng. Trả về 1 nhóm spintax. */
function priceSpin(price) {
  if (!(price > 0)) return '';
  if (price >= 1e6) {
    const m = Math.floor(price / 1e6), x = Math.floor((price % 1e6) / 1e5);
    if (x === 0) return choices(`${m}m`, `${m} triệu`, `${m}m chẵn`);
    if (x < 5) return choices(`${m}mx nhỏ`, `${m}mx bé`, `${m}mx bé xíu`, `${m}mx bé tí`, `${m}mx tiểu học`, `${m}mx (x mầm non)`, `${m}.x triệu (x bé tí ti)`, `${m}mx nhỏ xíu`, `${m}xtr x bé`);
    if (x < 7) return choices(`${m}mx`, `${m}.x triệu`, `${m}mx trung`, `${m},x triệu`);
    return choices(`${m}mx`, `${m}.x triệu`, `${m},x triệu`);
  }
  if (price >= 1e5) {
    const h = Math.floor(price / 1e5), t = Math.floor((price % 1e5) / 1e4);
    return t < 5 ? choices(`${h}xxk`, `${h}xxk nhỏ`, `${h} trăm xx nhỏ`, `${h}xx nghìn`) : choices(`${h}xxk`, `${h}xx nghìn`);
  }
  return price >= 1e4 ? choices('xxk', 'xx nghìn') : '';
}

/* Năm kiểu viết giá ẩn số lẻ cho bài nhiều món: cùng số thứ tự kiểu thì mọi món viết giống nhau. */
const styles = [
  {unit:'mx', round:'m', small:'xxk'}, {unit:'.x triệu', round:' triệu', small:'xx nghìn'}, {unit:',x triệu', round:' triệu', small:'xx nghìn'},
  {unit:'mx', round:'m', small:'xxk', low:' nhỏ'}, {unit:'mx', round:'m', small:'xxk', low:' bé'}
];
function priceAs(value, index) {
  const p = validPrice(value), s = styles[index];
  if (p < 1e4) return priceLong(p);
  const step = p >= 1e6 ? 1e6 : 1e5;
  if (p >= 1e6 && p % 1e6 === 0) return p / 1e6 + s.round;
  return (Math.floor(p / step) || '') + (p >= 1e6 ? s.unit : s.small) + (p >= 1e5 && p % step < step / 2 ? s.low || '' : '');
}

const validPrice = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/* giá ẩn số lẻ = priceSpin của bản nháp, thêm "chưa tới 1m" cho món 900k–999k */
function priceMx(value) {
  const price = validPrice(value);
  if(price>=1e6 && price%1e6>0 && price%1e6<1e5)return '{'+Math.floor(price/1e6)+'mx|'+Math.floor(price/1e6)+'.x triệu}';
  const group = priceSpin(price);
  if (price >= 9e5 && price < 1e6) return group.replace(/\}$/, '|chưa tới 1m}');
  return group || priceLong(price);
}

function exactLabel(value) {
  const price=validPrice(value);
  if(!price)return '';
  if(price%1000)return price.toLocaleString('vi-VN')+'đ';
  return (typeof module==='object' ? require('./sale-input') : window.saleInput).formatPrice(price);
}

const api={choices,priceSpin,priceLong,validPrice,priceMx,priceAs,styles,exactLabel};
if(typeof module==='object') module.exports=api;
else window.priceLabels=api;
})();
