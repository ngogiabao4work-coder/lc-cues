'use strict';
const sharp = require('sharp');
const path = require('node:path');
const { validSaleDate, priceVnd } = require('../../public/sale-input');
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const trim = (x,n) => String(x || '').replace(/\s+/g,' ').trim().slice(0,n);
function wrap(s,n) {
  const lines = [];
  while (s) {
    let i = s.length > n ? s.lastIndexOf(' ',n) : s.length;
    if (i <= 0) i = n;
    lines.push(s.slice(0,i)); s = s.slice(i).trim();
  }
  return lines;
}
async function invoice(row, b, config) {
  const date = b.date || new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const buyer = trim(b.buyer,80), price = priceVnd(b.price), facebookLink = trim(b.facebookLink,300);
  const contact = trim(b.contact || facebookLink,120);
  if (!row.code || !buyer || !price || !validSaleDate(date) || !contact) throw Error('Kiểm tra mã cây, ngày, tên khách, liên hệ và giá chốt');
  const sale = {date, buyer, price, facebookLink, itemId:row.id};
  const amount = price.toLocaleString('vi-VN') + ' đ', when = date.split('-').reverse().join('/');
  const parts = [], layers = [];
  let y = 230;
  const line = (s,size=30,weight=400,color='#191b19',x=64,at=y) =>
    parts.push('<text x="'+x+'" y="'+at+'" font-size="'+size+'" font-family="Arial, sans-serif" fill="'+color+'" font-weight="'+weight+'">'+esc(s)+'</text>');
  const block = (s, size, length, weight=400) => {
    for (const text of wrap(s,length)) { line(text,size,weight); y += size + 14; }
  };
  const rule = () => { parts.push('<path d="M64 '+y+' H1016" stroke="#cccac4" stroke-width="2"/>'); y += 56; };
  const logo = await sharp(path.join(__dirname,'template/assets/img/logo-41-dark.png')).resize(162,124,{fit:'contain',background:'#ffffff'}).png().toBuffer();
  layers.push({input:logo,top:34,left:52});
  line('HÓA ĐƠN',45,700,'#191b19',726,93);
  line(when,27,400,'#555851',726,139);
  rule();
  line('KHÁCH HÀNG',23,700,'#66665f'); y += 50;
  block(buyer,37,26,700); block(contact,29,35); y += 22;
  rule(); block('#'+row.code+'   '+trim(row.name,130),38,26,700);
  y += 24; line('GIÁ CHỐT',23,700,'#66665f'); y += 72;
  line(amount,58,700); y += 58; rule();
  const thanks = 'Cảm ơn bác đã ủng hộ LC Cues.';
  const note = trim(config.returns,380);
  if (!note.startsWith(thanks)) block(thanks,31,37,700);
  block(note,29,43);
  if (config.qr) {
    const qr = Buffer.from(config.qr.split(',')[1], 'base64');
    const image = sharp(qr,{limitInputPixels:16000000});
    if (!['png','jpeg','webp'].includes((await image.metadata()).format)) throw Error('Ảnh QR không hợp lệ');
    const input = await image.resize(400,400,{fit:'contain',background:'white',kernel:'nearest'}).png().toBuffer();
    layers.push({input,top:y,left:340}); y += 445;
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+(y+34)+'"><rect width="100%" height="100%" fill="white"/>'+parts.join('')+'</svg>';
  const png = await sharp(Buffer.from(svg)).composite(layers).png().toBuffer();
  const message = 'Em gửi bác hóa đơn #'+row.code+' '+row.name+', giá chốt '+amount+'. '+thanks;
  return {sale, image:'data:image/png;base64,'+png.toString('base64'), message};
}
module.exports = { invoice };
