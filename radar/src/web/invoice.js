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
async function invoiceSimple(row, b, config, pay) {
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
  const hidden = b.hidePrice === true || b.hidePrice === '1' || b.hidePrice === 'on';
  y += 24;
  if (hidden) block(pay?.status || 'Đã chốt',32,38,700);
  else if (pay) {
    for (const [label,value] of H.moneyRows(pay)) block(label+'  '+value,30,39);
    block(pay.left ? 'Còn thu COD  '+H.money(pay.left) : 'Đã thanh toán đủ',36,35,700);
  } else {
    line('GIÁ CHỐT',23,700,'#66665f'); y += 72;
    line(amount,58,700); y += 58;
  }
  rule();
  const thanks = 'Cảm ơn bác đã ủng hộ LC Cues.';
  const note = trim(config.returns,380);
  if (!note.startsWith(thanks)) block(thanks,31,37,700);
  block(note,29,43);
  if (!hidden && config.qr && (!pay || pay.left>0)) {
    const qr = Buffer.from(config.qr.split(',')[1], 'base64');
    const image = sharp(qr,{limitInputPixels:16000000});
    if (!['png','jpeg','webp'].includes((await image.metadata()).format)) throw Error('Ảnh QR không hợp lệ');
    const input = await image.resize(400,400,{fit:'contain',background:'white',kernel:'nearest'}).png().toBuffer();
    layers.push({input,top:y,left:340}); y += 445;
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+(y+34)+'"><rect width="100%" height="100%" fill="white"/>'+parts.join('')+'</svg>';
  const png = await sharp(Buffer.from(svg)).composite(layers).png().toBuffer();
  const message = 'Em gửi bác hóa đơn #'+row.code+' '+row.name+(hidden ? '' : ', giá chốt '+amount)+'. '+thanks;
  return {sale, image:'data:image/png;base64,'+png.toString('base64'), message};
}

/* v5.14.0: 3 mẫu mới (Biên nhận · Thẻ sản phẩm · Hóa đơn chuẩn), che giá, cọc / ship / COD.
   Vẽ bằng Chrome không giao diện; Chrome lỗi thì dùng mẫu đơn giản cũ và báo lại. */
const H = require('./invoice-html');
let logos = null;
async function logoPair() {
  if (logos) return logos;
  const file = path.join(__dirname,'template/assets/img/logo-41-dark.png');
  const dark = await sharp(file).resize(420,324,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
  const alpha = await sharp(dark).extractChannel('alpha').toBuffer();
  const light = await sharp({create:{width:420,height:324,channels:3,background:'#FFFCF5'}}).joinChannel(alpha).png().toBuffer();
  logos = { dark:'data:image/png;base64,'+dark.toString('base64'), light:'data:image/png;base64,'+light.toString('base64') };
  return logos;
}
async function photoOf(row, config) {
  try {
    if (!row.photos?.length || !row.dir || !config.driveRoot) return '';
    const root = path.resolve(config.driveRoot), file = path.resolve(root, row.dir, row.photos[0]);
    if (!file.startsWith(root + path.sep)) return '';
    const buf = await sharp(file).rotate().resize(1080,620,{fit:'cover'}).jpeg({quality:84}).toBuffer();
    return 'data:image/jpeg;base64,'+buf.toString('base64');
  } catch { return ''; }
}
const zaloText = z => /^\d{10}$/.test(z || '') ? z.slice(0,4)+' '+z.slice(4,7)+' '+z.slice(7) : (z || '');
function specLine(s = {}) {
  return [s.type, s.condition ? 'Tình trạng '+s.condition+'%' : '', s.joint ? 'Ren '+s.joint : '', s.tipMm ? 'Tẩy '+s.tipMm+' mm' : ''].filter(Boolean);
}
async function invoice(row, b, config, opts = {}) {
  const template = Object.hasOwn(H.TEMPLATES,b.template) ? b.template : '';
  if (!template && !b.payMode) return invoiceSimple(row, b, config);
  const date = b.date || new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const buyer = trim(b.buyer,80), price = priceVnd(b.price), facebookLink = trim(b.facebookLink,300);
  const contact = trim(b.contact || facebookLink,120);
  if (!row.code || !buyer || !price || !validSaleDate(date) || !contact) throw Error('Kiểm tra mã cây, ngày, tên khách, liên hệ và giá chốt');
  const ship = b.ship === '' || b.ship == null ? 0 : priceVnd(b.ship), deposit = b.deposit === '' || b.deposit == null ? 0 : priceVnd(b.deposit);
  if ((b.ship && !ship && Number(b.ship) !== 0) || (b.deposit && !deposit && Number(b.deposit) !== 0)) throw Error('Kiểm tra phí ship và tiền cọc');
  const pay = H.payment({ price, ship, deposit, mode: b.payMode || 'ck', trade:opts.trade || 0 });
  const hidePrice = b.hidePrice === true || b.hidePrice === 'on' || b.hidePrice === '1';
  const message = paymentMessage(row, pay, hidePrice);
  if (!template) {
    const simple = await invoiceSimple(row, b, config, pay);
    return {...simple, message, pay};
  }
  const sale = {date, buyer, price, facebookLink, itemId:row.id};
  const when = date.split('-').reverse().join('/');
  const logo = await logoPair(), contactCfg = config.site?.contact || {};
  const data = { code:row.code, name:trim(row.name,130), specs:specLine(row.specs), buyer, contact:contact.replace(/^https?:\/\/(www\.)?/i,''), date:when, no:'LC-'+date.slice(2).replace(/-/g,'')+'-'+row.code,
    pay, hidePrice, returns:trim(config.returns,380), qr:config.qr || '', photo: template === 'the-san-pham' ? await photoOf(row, config) : '',
    logoDark:logo.dark, logoLight:logo.light, zalo:zaloText(contactCfg.zalo), area:trim(contactCfg.area,60) };
  let png, note = '';
  try { png = await (opts.render || H.renderPng)(H.page(template, data), { channel: opts.channel }); }
  catch (e) {
    const old = await invoiceSimple(row, b, config,pay);
    png = Buffer.from(old.image.split(',')[1],'base64');
    note = 'Chưa mở được Chrome để vẽ mẫu mới, tạm dùng mẫu đơn giản. ' + (e.message || '');
  }
  return { sale, image:'data:image/png;base64,'+png.toString('base64'), message, note, pay };
}
function paymentMessage(row, pay, hidePrice) {
  const intro = 'Em gửi bác hóa đơn #' + row.code + ' ' + row.name;
  const thanks = ' Cảm ơn bác đã ủng hộ LC Cues.';
  if (hidePrice) return intro + '. ' + pay.status + '.' + thanks;
  let message = intro + ', giá chốt ' + H.money(pay.price) + '. ';
  if (pay.trade) message += 'Trừ cây đổi ' + H.money(pay.trade) + '. ';
  if (!pay.left) message += 'Đã thanh toán đủ ' + H.money(pay.total) + '.';
  else if (pay.paid) message += 'Đã cọc ' + H.money(pay.paid) + ', còn lại ' + H.money(pay.left) + ' thu COD khi nhận hàng.';
  else message += 'Thu COD ' + H.money(pay.left) + ' khi nhận hàng.';
  return message + thanks;
}
async function orderInvoice(remover, input, config, opts = {}) {
  const order = remover.sales.orderSync(input.id), p = order.payment;
  if (!order.unified || order.cancelledAt || order.notionState.startsWith('undo_') || input.revision!==p.revision) {
    throw Error('Đơn đã thay đổi. Mở lại trước khi xuất hóa đơn.');
  }
  if (p.method==='unknown' && p.left>0) throw Error('Cần xác nhận đã thu tiền hoặc chọn chờ COD.');
  const sale = remover.sales.recordedSale(order);
  const item = remover.db.db.prepare('SELECT stt,webSpec FROM items WHERE id=?').get(order.itemId);
  const code = item?.stt ? String(item.stt).padStart(3,'0') : 'D'+order.id;
  const row = { id:order.itemId, name:order.itemName, code, specs:JSON.parse(item?.webSpec || '{}') };
  const template = Object.hasOwn(H.TEMPLATES,input.template) ? input.template : 'bien-nhan';
  if (template==='the-san-pham') Object.assign(row,remover.drive.photosOf(order.itemId));
  const payMode = p.left ? (order.deposit ? 'coc' : 'cod') :
    p.method==='cod' && order.deposit<p.received ? 'settled' : ['ck','tm'].includes(p.method) ? p.method : 'received';
  const bill = { template, hidePrice:input.hidePrice===true, buyer:order.buyer, price:order.amount, date:order.date,
    contact:trim(input.contact,120) || sale.facebookLink || p.contact || 'Tại cửa hàng', deposit:order.deposit, ship:p.ship, payMode };
  const { image, message, note } = await invoice(row,bill,{...config,driveRoot:remover.drive.root()},
    {...opts, trade:p.trade?.value});
  const latest = remover.sales.orderSync(input.id);
  if (latest.payment.revision!==p.revision || latest.cancelledAt || latest.notionState.startsWith('undo_')) {
    throw Error('Đơn vừa thay đổi, vui lòng xuất lại.');
  }
  return { image,message,note };
}
module.exports = { invoice, invoiceSimple, orderInvoice };
