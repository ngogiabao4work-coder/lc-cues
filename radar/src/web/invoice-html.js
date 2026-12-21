'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TEMPLATES = {
  'bien-nhan':'A · Kem xanh có ảnh',
  chuan:'B · Tối giản',
  'the-san-pham':'C · Đen vàng có ảnh'
};
const styles = { 'bien-nhan':'A', chuan:'B', 'the-san-pham':'C' };
const assets = path.join(__dirname, 'template/assets');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const money = n => Number(n || 0).toLocaleString('vi-VN') + ' đ';
const PAY = { ck: 'Chuyển khoản đủ', coc: 'Đặt cọc, còn lại COD', cod: 'COD toàn bộ', tm: 'Tiền mặt', received:'Đã nhận đủ', settled:'Đã nhận COD' };

// Nạp tài nguyên ngay trên máy, chỉ nhúng phông và logo dùng trong mẫu đã chọn.
const stylesheets = new Map();
function stylesheet(style) {
  if (stylesheets.has(style)) return stylesheets.get(style);
  const file = (dir,name) => fs.readFileSync(path.join(dir,name)).toString('base64');
  const ranges = {
    vietnamese:'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
    'latin-ext':'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0',
    latin:'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
  };
  function font(name,dir,prefix,variant,weights) {
    return Object.entries(ranges).map(([subset,range])=>{
      const data = file(dir,prefix+'-'+subset+'-wght-'+variant+'.woff2');
      return `@font-face{font-family:"${name}";font-weight:${weights};font-style:${variant};
        src:url(data:font/woff2;base64,${data}) format('woff2');unicode-range:${range}}`;
    }).join('\n');
  }
  let css = font('Inter',path.join(__dirname,'../../public/fonts'),'inter','normal','100 900');
  if (style==='A') {
    css += font('Playfair Display',path.join(assets,'fonts/playfair-display'),'playfair-display','italic','400 900');
  }
  const img = path.join(assets,'img');
  const logo = style==='B' ? 'webp;base64,'+file(img,'mark-51-dark.webp') : 'png;base64,'+file(img,'logo-41-dark.png');
  css += '.logo,.mark{mask-image:url(data:image/'+logo+')}';
  css += fs.readFileSync(path.join(__dirname,'invoice.css'),'utf8');
  stylesheets.set(style,css);
  return css;
}

function payment({ price, ship = 0, deposit = 0, mode = 'ck', trade = 0, discount = 0 }) {
  if (!Object.hasOwn(PAY,mode)) throw Error('Chọn hình thức thanh toán');
  ship = Math.max(0, Math.round(Number(ship) || 0)); deposit = Math.max(0, Math.round(Number(deposit) || 0));
  if (!Number.isSafeInteger(trade) || trade<0 || trade>price) throw Error('Kiểm tra giá nhận đổi');
  if (!Number.isSafeInteger(discount) || discount < 0) throw Error('Nhập chiết khấu bằng đồng, ví dụ 200k.');
  const total = price + ship - trade - discount;
  if (total < 0) throw Error('Chiết khấu lớn hơn tổng đơn.');
  if (mode === 'coc' && !(deposit > 0)) throw Error('Nhập số tiền khách đã cọc');
  if (mode === 'cod' && deposit > 0) throw Error('Khách đã cọc. Chọn “Đặt cọc, còn lại COD” hoặc xóa tiền cọc.');
  if (deposit > total) throw Error('Tiền cọc lớn hơn tổng đơn');
  const paid = mode === 'coc' ? deposit : mode === 'cod' ? 0 : total;
  const left = total - paid;
  const status = left <= 0 ? 'Đã thanh toán đủ' : paid > 0 ? 'Đã cọc · còn thu COD khi nhận hàng' : 'Thu COD khi nhận hàng';
  return { mode, modeName: PAY[mode], price, ship, total, paid, left, status, trade, discount, deposit };
}

/* các dòng tiền dùng chung cho cả 3 mẫu */
function moneyRows(p) {
  const rows = [['Tiền hàng', money(p.price)]];
  if (p.ship) rows.push(['Phí vận chuyển', money(p.ship)]);
  if (p.discount) rows.push(['Chiết khấu', '−' + money(p.discount)]);
  if (p.trade) rows.push(['Cây nhận đổi', '− ' + money(p.trade)]);
  if (p.ship || p.trade || p.discount) rows.push([p.trade ? 'Tiền bù' : 'Tổng đơn', money(p.total)]);
  if (p.mode === 'coc') rows.push(['Đã cọc', '− ' + money(p.paid)]);
  else if (p.deposit > 0 && p.paid>=p.deposit) {
    rows.push(['Đã cọc', money(p.deposit)]);
    if (p.paid>p.deposit) rows.push(['Thu sau cọc', money(p.paid-p.deposit)]);
  } else if (p.paid > 0) rows.push(['Đã thanh toán', money(p.paid)]);
  return rows;
}

function products(items,style,hide) {
  const lines = items.map(item => {
    const image = style!=='B' && item.photo ? `<img class="product-img" alt="" src="${esc(item.photo)}">` : '';
    const code = item.code ? `<small>#${esc(item.code)}</small>` : '';
    const specs = items.length===1 && item.specs?.length ? `<small>${esc(item.specs.join(' · '))}</small>` : '';
    const price = hide ? '' : `<span class="price">${money(item.price)}</span>`;
    return `<div class="line">${image}<div class="product-title"><b>${esc(item.name)}</b>${code}${specs}</div>${price}</div>`;
  });
  const headings = style==='A' ? `<div class="columns"><span>Sản phẩm</span>${hide?'':'<span>Thành tiền</span>'}</div>` : '';
  return headings + '<div class="products">'+lines.join('')+'</div>';
}

function breakdown(pay) {
  const rows = moneyRows(pay).map(([label,value]) => {
    let kind = '';
    if (label==='Chiết khấu') kind='discount';
    if (label==='Tổng đơn' || label==='Tiền bù') kind='total';
    return `<div class="${kind}"><span>${label}</span><span>${value}</span></div>`;
  });
  return `<div class="breakdown">${rows.join('')}</div>`;
}

function remaining(pay,hide) {
  if (hide) return `<b class="payment-status">${esc(pay.status)}</b>`;
  const left = pay.left;
  const amount = left || pay.total;
  const label = left ? 'Còn thanh toán' : 'Đã thanh toán đủ';
  const size = amount>=1e10 ? 'wide' : amount>=1e8 ? 'medium' : '';
  return `<div class="remaining"><span>${label}</span><strong class="${size}">${money(amount)}</strong></div>`;
}

function page(template, d) {
  const style = styles[template] || 'A';
  const hide = d.hidePrice;
  const items = d.items || [{...d,price:d.pay.price}];
  const title = `<div class="heading"><span>Hóa đơn</span><small>${esc(d.no)}</small></div>`;
  const day = `<time>${esc(d.date)}</time>`;
  const buyer = `<b>${esc(d.buyer)}</b>`;
  const contact = d.contact ? `<small class="contact">${esc(d.contact)}</small>` : '';
  const notes = d.returns ? `<div class="policy">${esc(d.returns)}</div>` : '';
  const address = '<span class="address">lccues.com</span>';
  const qr = d.qr && !hide && d.pay.left > 0 ? `<img class="qr" src="${esc(d.qr)}" alt="QR chuyển khoản">` : '';
  const lines = products(items,style,hide) + (hide ? '' : breakdown(d.pay)) + notes;
  const due = remaining(d.pay,hide);
  let body;
  if (style==='B') {
    body = `<header><div class="wordmark"><span class="mark"></span>LC Cues</div>${day}</header>
      <div class="pay-first"><div>${due}<p>Khách hàng ${buyer}</p>${contact}</div>${qr}</div>
      ${title}${lines}
      <footer><span>Cảm ơn bạn đã chọn LC Cues.</span>${address}</footer>`;
  } else {
    const who = style==='A'
      ? `<div class="inlay"><i></i></div>
        <div class="client"><div><small>Khách hàng</small>${buyer}${contact}</div>
        <div><small>Ngày lập</small><b>${day}</b></div></div>`
      : `<div class="who"><div>${buyer}${contact}</div>${day}</div>`;
    body = `<header><span class="logo"></span>${title}</header>${who}${lines}
      <footer><div>${due}${address}</div>${qr}</footer>`;
  }
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>${stylesheet(style)}</style></head>
    <body><main id="inv" class="paper style-${style}">${body}</main></body></html>`;
}

async function renderPng(html, { channel } = {}) {
  const { chromium } = require('playwright-core');
  const channels = process.env.LCR_CHROME ? [undefined] : [channel, 'chrome', 'msedge'].filter((v, i, a) => v && a.indexOf(v) === i);
  let browser, last;
  for (const ch of channels) {
    try { browser = await chromium.launch({ headless: true, channel: ch, ...(process.env.LCR_CHROME ? { executablePath: process.env.LCR_CHROME } : {}), args: ['--no-sandbox'] }); break; }
    catch (e) { last = e; }
  }
  if (!browser) throw Error('Không mở được Chrome để vẽ hóa đơn: ' + (last && last.message || ''));
  try {
    const ctx = await browser.newContext({ viewport: { width: 432, height: 760 }, deviceScaleFactor: 2.5, javaScriptEnabled: false });
    await ctx.route('**/*', r => r.request().url().startsWith('data:') ? r.continue() : r.abort());
    const pg = await ctx.newPage();
    await pg.setContent(html, { waitUntil: 'load', timeout: 20000 });
    await pg.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    return await pg.locator('#inv').screenshot({ type: 'png', timeout: 20000 });
  } finally { await browser.close().catch(() => {}); }
}

module.exports = { TEMPLATES, PAY, payment, page, renderPng, moneyRows, money };
