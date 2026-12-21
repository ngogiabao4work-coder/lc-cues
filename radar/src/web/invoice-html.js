'use strict';
/* v5.14.0 – HÓA ĐƠN 3 MẪU (Long chốt 18/12/2026): Biên nhận · Thẻ sản phẩm · Hóa đơn chuẩn.
   Dựng HTML (font Be Vietnam Pro có sẵn trong template web) rồi chụp bằng Chrome không giao diện → PNG 1080 px.
   Không tải gì từ mạng: font, logo, ảnh cây, QR đều nhúng thẳng (data:). Trang chạy với JavaScript tắt. */
const fs = require('node:fs');
const path = require('node:path');

const TEMPLATES = { 'bien-nhan': 'Biên nhận', 'the-san-pham': 'Thẻ sản phẩm', 'chuan': 'Hóa đơn chuẩn' };
const PAY = { ck: 'Chuyển khoản đủ', coc: 'Đặt cọc, còn lại COD', cod: 'COD toàn bộ', tm: 'Tiền mặt', received:'Đã nhận đủ', settled:'Đã nhận COD' };
const ASSETS = path.join(__dirname, 'template', 'assets');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => Number(n || 0).toLocaleString('vi-VN') + ' đ';

let fontCss = null;
function fonts() {
  if (fontCss !== null) return fontCss;
  const css = fs.readFileSync(path.join(ASSETS, 'fonts', 'be-vietnam-pro.css'), 'utf8');
  fontCss = css.replace(/url\(([^)]+\.woff2)\)/g, (_, f) => 'url(data:font/woff2;base64,' + fs.readFileSync(path.join(ASSETS, 'fonts', f)).toString('base64') + ')');
  return fontCss;
}
const dataUrl = (buf, type = 'image/png') => 'data:' + type + ';base64,' + buf.toString('base64');

/* tiền: tổng = giá + ship; đã trả theo hình thức; còn lại = tổng − đã trả */
function payment({ price, ship = 0, deposit = 0, mode = 'ck', trade = 0 }) {
  if (!Object.hasOwn(PAY,mode)) throw Error('Chọn hình thức thanh toán');
  ship = Math.max(0, Math.round(Number(ship) || 0)); deposit = Math.max(0, Math.round(Number(deposit) || 0));
  if (!Number.isSafeInteger(trade) || trade<0 || trade>price) throw Error('Kiểm tra giá nhận đổi');
  const total = price + ship - trade;
  if (mode === 'coc' && !(deposit > 0)) throw Error('Nhập số tiền khách đã cọc');
  if (mode === 'cod' && deposit > 0) throw Error('Khách đã cọc. Chọn “Đặt cọc, còn lại COD” hoặc xóa tiền cọc.');
  if (deposit > total) throw Error('Tiền cọc lớn hơn tổng đơn');
  const paid = mode === 'coc' ? deposit : mode === 'cod' ? 0 : total;
  const left = total - paid;
  const status = left <= 0 ? 'Đã thanh toán đủ' : paid > 0 ? 'Đã cọc · còn thu COD khi nhận hàng' : 'Thu COD khi nhận hàng';
  return { mode, modeName: PAY[mode], price, ship, total, paid, left, status, trade, deposit };
}

/* các dòng tiền dùng chung cho cả 3 mẫu */
function moneyRows(p) {
  const rows = [['Giá chốt', money(p.price)]];
  if (p.ship) rows.push(['Phí ship', money(p.ship)]);
  if (p.trade) rows.push(['Cây nhận đổi', '− ' + money(p.trade)]);
  if (p.ship || p.trade) rows.push([p.trade ? 'Tiền bù' : 'Tổng đơn', money(p.total)]);
  if (p.mode === 'coc') rows.push(['Đã cọc', '− ' + money(p.paid)]);
  else if (p.deposit > 0 && p.paid>=p.deposit) {
    rows.push(['Đã cọc', money(p.deposit)]);
    if (p.paid>p.deposit) rows.push(['Thu sau cọc', money(p.paid-p.deposit)]);
  } else if (p.paid > 0) rows.push(['Đã thanh toán', money(p.paid)]);
  return rows;
}
function big(p) {   // ô nổi bật cuối: còn phải thu hay đã đủ
  return p.left > 0 ? { label: 'Còn lại thu COD', value: money(p.left) } : { label: 'Đã thanh toán đủ', value: money(p.total) };
}

function page(t, d) {
  const p = d.pay, hide = d.hidePrice;
  const items = d.items || [{...d,price:p.price}];
  const single = items.length===1 ? items[0] : null;
  const specs = single?.specs.filter(Boolean) || [];
  const qr = d.qr && (!hide && p.left > 0) ? d.qr : '';   // chỉ hiện QR khi còn tiền phải chuyển
  const head = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>${fonts()}
    *{box-sizing:border-box}body{margin:0;background:#fff}
    #inv{width:1080px;font-family:'Be Vietnam Pro',Arial,sans-serif;color:#141414;font-variant-numeric:tabular-nums}
    #inv{overflow-wrap:anywhere}
    .product{display:flex;align-items:center;gap:24px;padding:24px 0}
    .product+.product{border-top:2px solid #d8d5cd}
    .product img{width:144px;height:120px;object-fit:cover;border-radius:12px}
    .product strong{font-size:32px;white-space:nowrap}
    .product small{font-size:23px}
    .mut{color:#5E5D5A}.b{font-weight:700}</style></head><body>`;
  const rowsHtml = (rows, size = 28) => rows.map(([a, b]) => `<div style="display:flex;justify-content:space-between;gap:24px;font-size:${size}px;padding:6px 0"><span class="mut">${esc(a)}</span><span class="b">${esc(b)}</span></div>`).join('');
  const hidden = `<div style="font-size:30px;font-weight:700">${esc(p.status)}</div><div class="mut" style="font-size:24px;margin-top:6px">${esc(p.modeName)}</div>`;
  const returns = d.returns ? `<div class="mut" style="font-size:26px;line-height:1.5;margin-top:12px">${esc(d.returns)}</div>` : '';
  const footer = (bg, fg, strong) => `<div style="display:flex;justify-content:space-between;font-size:24px;padding:28px 0 0;color:${fg};${bg}"><span style="color:${strong};font-weight:700">lccues.com</span>${d.zalo ? `<span>Zalo ${esc(d.zalo)}</span>` : ''}${d.area ? `<span>${esc(d.area)}</span>` : ''}</div>`;
  const qrBox = (w) => qr ? `<img src="${qr}" alt="QR chuyển khoản" style="width:${w}px;max-height:${Math.round(w * 1.7)}px;object-fit:contain;border-radius:16px;flex:none;background:#fff">` : '';
  const b = big(p);
  const code = item => item.code ? '#' + esc(item.code) : '';
  const productRows = () => items.map(item => `<div class="product">
    ${item.photo ? `<img src="${item.photo}" alt="">` : ''}
    <div style="flex:1;min-width:0">
      ${item.code ? `<small class="mut b">${code(item)}</small>` : ''}
      <div class="b" style="font-size:36px">${esc(item.name)}</div>
      ${item.specs.length ? `<small class="mut">${esc(item.specs.join(' · '))}</small>` : ''}
    </div>
    ${hide ? '' : `<strong>${esc(money(item.price))}</strong>`}
  </div>`).join('');

  if (t === 'the-san-pham') {
    return head + `<div id="inv" style="background:#F8F3E8">
      <div style="background:#0E0E0D;color:#FFFCF5;padding:44px 72px;display:flex;justify-content:space-between;align-items:center">
        <img src="${d.logoLight}" alt="LC Cues" style="width:170px;height:131px;object-fit:contain">
        <div style="text-align:right"><div style="font-size:32px;font-weight:700">Hóa đơn</div><div style="font-size:24px;color:#B5B2AC;margin-top:8px">${esc(d.no)} · ${esc(d.date)}</div></div></div>
      ${single?.photo ? `<img src="${single.photo}" alt="" style="display:block;width:1080px;height:620px;object-fit:cover">` : ''}
      <div style="padding:52px 72px 0">
        ${!single ? productRows() : `<div style="display:flex;flex-wrap:wrap;gap:12px">
          ${single.code ? `<span style="border:2px solid #141414;font-size:24px;font-weight:700;padding:4px 14px;border-radius:999px">${code(single)}</span>` : ''}
          ${specs.map(s => `<span style="background:#E5E3DF;font-size:24px;font-weight:700;padding:6px 16px;border-radius:999px">${esc(s)}</span>`).join('')}</div>
        <div style="font-size:72px;line-height:1.08;font-weight:700;letter-spacing:-1.5px;margin-top:20px">${esc(single.name)}</div>`}
        <div style="border-top:3px solid #141414;margin-top:36px;padding-top:24px">
          ${hide ? hidden : `${rowsHtml(moneyRows(p), 28)}
          <div class="mut" style="font-size:24px;margin-top:18px;font-weight:700">${esc(b.label)}</div>
          <div style="font-size:${b.value.length>14 ? 70 : 96}px;line-height:1.05;font-weight:700;letter-spacing:-2px">${esc(b.value)}</div>
          <div class="mut" style="font-size:24px;margin-top:6px">${esc(p.modeName)}</div>`}</div>
        <div style="display:flex;gap:36px;align-items:center;margin-top:40px">
          <div style="flex:1;background:#FFFCF5;border-radius:20px;padding:30px 34px">
            <div class="mut" style="font-size:22px;font-weight:700">Khách hàng</div>
            <div style="font-size:38px;font-weight:700;margin-top:6px">${esc(d.buyer)}</div>
            <div class="mut" style="font-size:24px;margin-top:4px;word-break:break-all">${esc(d.contact)}</div>
            <div style="font-size:26px;margin-top:16px;font-weight:700">Cảm ơn bác đã ủng hộ LC&nbsp;Cues.</div>${returns}</div>
          ${qrBox(300)}</div></div>
      <div style="background:#0E0E0D;padding:0 72px 28px;margin-top:48px">${footer('', '#B5B2AC', '#FFFCF5')}</div></div></body></html>`;
  }

  if (t === 'chuan') {
    return head + `<div id="inv" style="background:#fff;padding:80px 88px 64px">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:4px solid #141414;padding-bottom:34px">
        <img src="${d.logoDark}" alt="LC Cues" style="width:170px;height:131px;object-fit:contain">
        <div style="text-align:right"><div style="font-size:52px;font-weight:700;letter-spacing:-1px">Hóa đơn bán hàng</div>
          <div style="font-size:24px;margin-top:10px"><span class="mut">Số</span> <b>${esc(d.no)}</b></div><div style="font-size:24px;margin-top:4px"><span class="mut">Ngày</span> <b>${esc(d.date)}</b></div></div></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:48px;margin-top:40px">
        <div><div class="mut b" style="font-size:22px">Bên bán</div><div style="font-size:32px;font-weight:700;margin-top:6px">LC Cues</div>
          <div style="font-size:24px;line-height:1.5;margin-top:4px">lccues.com${d.zalo ? '<br>Zalo ' + esc(d.zalo) : ''}${d.area ? '<br>' + esc(d.area) : ''}</div></div>
        <div><div class="mut b" style="font-size:22px">Khách hàng</div><div style="font-size:32px;font-weight:700;margin-top:6px">${esc(d.buyer)}</div>
          <div style="font-size:24px;line-height:1.5;margin-top:4px;word-break:break-all">${esc(d.contact)}</div></div></div>
      <table style="width:100%;border-collapse:collapse;font-size:26px;margin-top:40px">
        <tr style="background:#F3F1EC"><th style="text-align:left;padding:18px 20px;font-size:22px;color:#5E5D5A;width:110px">Mã</th><th style="text-align:left;padding:18px 20px;font-size:22px;color:#5E5D5A">Món</th>
          ${hide ? '' : '<th style="text-align:right;padding:18px 20px;font-size:22px;color:#5E5D5A;width:240px">Thành tiền</th>'}</tr>
        ${items.map(item=>`<tr style="border-bottom:2px solid #E5E3DF"><td style="padding:24px 16px;font-weight:700;vertical-align:top;white-space:nowrap">${code(item) || '—'}</td>
          <td style="padding:24px 20px"><div class="b">${esc(item.name)}</div>${item.specs.length ? `<div class="mut" style="font-size:22px;margin-top:6px">${esc(item.specs.join(' · '))}</div>` : ''}</td>
          ${hide ? '' : `<td style="padding:24px 16px;text-align:right;font-weight:700;vertical-align:top;white-space:nowrap">${esc(money(item.price))}</td>`}</tr>`).join('')}</table>
      <div style="display:flex;justify-content:flex-end;margin-top:28px"><div style="width:710px">
        ${hide ? `<div style="background:#141414;color:#fff;border-radius:14px;padding:24px 28px">${hidden.replace(/class="mut"/g, 'style="color:#C9C6BF"')}</div>` : `${rowsHtml(moneyRows(p).slice(single ? 1 : 0), 26)}
        <div style="display:flex;justify-content:space-between;align-items:center;gap:20px;background:#141414;color:#fff;border-radius:14px;padding:22px 28px;margin-top:10px">
          <span style="font-weight:700;white-space:nowrap;font-size:26px">${esc(b.label)}</span><span style="font-size:42px;font-weight:700;white-space:nowrap">${esc(b.value)}</span></div>
        <div class="mut" style="font-size:22px;text-align:right;margin-top:10px">${esc(p.modeName)}</div>`}</div></div>
      ${qr || d.returns ? `<div style="display:flex;gap:44px;align-items:flex-start;border-top:2px solid #E5E3DF;margin-top:40px;padding-top:40px">${qrBox(320)}
        <div>${qr ? '<div style="font-size:26px;font-weight:700">Chuyển khoản phần còn lại</div>' : ''}${d.returns ? `<div style="font-size:26px;font-weight:700;margin-top:${qr ? 20 : 0}px">Đổi trả và bảo hành</div>${returns}` : ''}</div></div>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:56px">
        <span style="font-size:30px;font-weight:700">Cảm ơn bác đã ủng hộ LC&nbsp;Cues.</span>
        <div style="text-align:center;width:260px"><div class="mut" style="font-size:22px">Người bán</div><div style="border-bottom:2px solid #141414;height:56px"></div><div style="font-size:24px;font-weight:700;margin-top:10px">LC Cues</div></div></div></div></body></html>`;
  }

  // mặc định: bien-nhan
  return head + `<div id="inv" style="background:#FFFCF5;padding:88px 96px 64px;position:relative">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <img src="${d.logoDark}" alt="LC Cues" style="width:210px;height:162px;object-fit:contain">
      <div style="text-align:right;padding-top:8px"><div style="font-size:64px;line-height:1;font-weight:700;letter-spacing:-1px">Hóa đơn</div>
        <div class="mut" style="font-size:26px;margin-top:12px">Số ${esc(d.no)}</div><div class="mut" style="font-size:26px;margin-top:6px">Ngày ${esc(d.date)}</div></div></div>
    <div style="border-top:3px dashed #CFCAC0;margin:40px 0"></div>
    <div style="max-width:620px"><div class="mut b" style="font-size:24px">Khách hàng</div><div style="font-size:44px;font-weight:700;margin-top:6px">${esc(d.buyer)}</div>
      <div class="mut" style="font-size:28px;margin-top:6px;word-break:break-all">${esc(d.contact)}</div></div>
    <div style="border-top:3px dashed #CFCAC0;margin:40px 0"></div>
    ${!single ? productRows() : `<div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap">
      ${single.code ? `<span style="background:#141414;color:#FFFCF5;font-size:26px;font-weight:700;padding:6px 16px;border-radius:8px">${code(single)}</span>` : ''}
      <span style="font-size:42px;font-weight:700">${esc(single.name)}</span></div>
    ${specs.length ? `<div class="mut" style="font-size:28px;margin-top:12px">${esc(specs.join(' · '))}</div>` : ''}`}
    <div style="margin-top:24px">${hide ? '' : rowsHtml(moneyRows(p), 30)}</div>
    <div style="background:#141414;color:#FFFCF5;border-radius:20px;padding:34px 44px;margin-top:28px;display:flex;justify-content:space-between;align-items:center;gap:24px">
      ${hide ? `<span style="font-size:36px;font-weight:700">${esc(p.status)}</span><span style="font-size:24px;color:#C9C6BF">${esc(p.modeName)}</span>`
        : `<span style="font-size:30px;font-weight:700">${esc(b.label)}</span><span style="font-size:${b.value.length>14 ? 53 : 70}px;font-weight:700;letter-spacing:-2px;white-space:nowrap">${esc(b.value)}</span>`}</div>
    ${hide ? '' : `<div class="mut" style="font-size:24px;text-align:right;margin-top:10px">${esc(p.modeName)}</div>`}
    <div style="border-top:3px dashed #CFCAC0;margin:40px 0"></div>
    <div style="display:flex;gap:44px;align-items:center">${qrBox(340)}
      <div><div style="font-size:36px;font-weight:700;line-height:1.25">Cảm ơn bác đã ủng hộ LC&nbsp;Cues.</div>${returns}</div></div>
    ${footer('border-top:2px solid #E5E3DF;margin-top:48px;', '#5E5D5A', '#141414')}
    <div style="position:absolute;top:300px;right:120px;width:210px;height:210px;border:6px solid #141414;border-radius:50%;transform:rotate(-12deg);display:flex;flex-direction:column;align-items:center;justify-content:center;opacity:.88">
      <span style="font-size:${p.left > 0 ? 34 : 38}px;font-weight:700">${p.left > 0 ? 'ĐÃ CHỐT' : 'ĐÃ TRẢ ĐỦ'}</span><span style="font-size:22px;font-weight:700">${esc(d.date.slice(0, 6) + d.date.slice(8))}</span></div>
  </div></body></html>`;
}

/* chụp HTML thành PNG bằng Chrome/Edge có sẵn trên máy (playwright-core) */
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
    const ctx = await browser.newContext({ viewport: { width: 1080, height: 800 }, deviceScaleFactor: 1, javaScriptEnabled: false });
    await ctx.route('**/*', r => r.request().url().startsWith('data:') ? r.continue() : r.abort());
    const pg = await ctx.newPage();
    await pg.setContent(html, { waitUntil: 'load', timeout: 20000 });
    await pg.evaluate(() => document.fonts && document.fonts.ready).catch(() => {});
    return await pg.locator('#inv').screenshot({ type: 'png', timeout: 20000 });
  } finally { await browser.close().catch(() => {}); }
}

module.exports = { TEMPLATES, PAY, payment, page, renderPng, moneyRows, money };
