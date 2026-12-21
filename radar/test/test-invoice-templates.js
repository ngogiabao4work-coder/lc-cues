'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const H = require('../src/web/invoice-html');
const { invoice } = require('../src/web/invoice');
const chrome = process.env.LCR_CHROME && fs.existsSync(process.env.LCR_CHROME);
const row = { id: 'x1', code: '095', name: 'Ngọn P20s tẩy zan', specs: { type: 'Ngọn', condition: 98, joint: 'Uniloc' }, photos: [], dir: '' };
const base = { buyer: 'Anh Minh', price: '2500000', facebookLink: 'https://facebook.com/minh', date: '2026-12-18' };
const cfg = { returns: 'Đổi trong 3 ngày nếu không đúng mô tả.', qr: '', site: { contact: { zalo: '0123456789', area: 'Thủ Đức – Dĩ An' } } };

test('thanh toán: chuyển khoản đủ, đặt cọc + COD, COD toàn bộ, có ship', () => {
  assert.deepEqual(['total', 'paid', 'left'].map(k => H.payment({ price: 2.5e6, mode: 'ck' })[k]), [2.5e6, 2.5e6, 0]);
  const c = H.payment({ price: 2.5e6, ship: 30000, deposit: 500000, mode: 'coc' });
  assert.equal(c.total, 2530000); assert.equal(c.paid, 500000); assert.equal(c.left, 2030000); assert.match(c.status, /cọc/);
  const d = H.payment({ price: 2.5e6, ship: 30000, mode: 'cod' });
  assert.equal(d.paid, 0); assert.equal(d.left, 2530000);
  assert.throws(() => H.payment({ price: 2.5e6, mode: 'coc' }), /cọc/);
  assert.throws(() => H.payment({ price: 1e6, deposit: 2e6, mode: 'coc' }), /lớn hơn/);
  assert.throws(() => H.payment({ price: 1e6, mode: 'xx' }), /hình thức/);
});

test('che giá: không còn con số tiền nào trên hóa đơn, chỉ còn trạng thái', () => {
  for (const t of Object.keys(H.TEMPLATES)) {
    const html = H.page(t, { code: '095', name: 'Ngọn', specs: [], buyer: 'A', contact: 'c', date: '18/12/2026', no: 'LC-1', pay: H.payment({ price: 2.5e6, deposit: 5e5, mode: 'coc' }),
      hidePrice: true, returns: '', qr: 'data:image/png;base64,AA', photo: '', logoDark: '', logoLight: '', zalo: '', area: '' });
    assert.ok(!/2\.500\.000|500\.000/.test(html), t + ' còn lộ giá');
    assert.match(html, /Đã cọc · còn thu COD/);
    assert.ok(!html.includes('alt="QR chuyển khoản"'), 'che giá thì không hiện QR');
  }
});

test('chữ người dùng nhập được thoát HTML', () => {
  const html = H.page('chuan', { code: '095', name: '<img src=x onerror=1>', specs: [], buyer: '"><script>', contact: 'c', date: '18/12/2026', no: 'LC-1',
    pay: H.payment({ price: 1e6 }), hidePrice: false, returns: '', qr: '', photo: '', logoDark: '', logoLight: '', zalo: '', area: '' });
  assert.ok(!html.includes('<script>') && !html.includes('<img src=x'));
});

test('Mẫu đơn giản tính phí giao và cọc như biên nhận, che giá cả trong tin nhắn', async () => {
  const bill = { ...base, template:'', payMode:'coc', deposit:'500000', ship:'30000' };
  const simple = await invoice(row, bill, cfg);
  const standard = await invoice(row, {...bill, template:'bien-nhan'}, cfg, {render:async () => Buffer.from('png')});
  assert.match(simple.message, /Đã cọc 500\.000 đ, còn lại 2\.030\.000 đ thu COD/);
  assert.deepEqual(simple.pay, standard.pay);
  assert.equal(simple.message, standard.message);
  const hidden = await invoice(row, {...bill, hidePrice:true}, cfg);
  assert.match(hidden.message, /Đã cọc · còn thu COD/);
  assert.doesNotMatch(hidden.message, /2\.500\.000|500\.000|2\.030\.000/);
  assert.equal(hidden.sale.price, 2500000);
});

test('Chrome lỗi → dùng mẫu đơn giản và báo lại', async () => {
  const r = await invoice(row, { ...base, template: 'chuan' }, cfg, { render: async () => { throw Error('không có Chrome'); } });
  assert.match(r.note, /mẫu đơn giản/); assert.match(r.image, /^data:image\/png;base64,/);
});

test('tin nhắn kèm trạng thái thanh toán; che giá thì không ghi số tiền', async () => {
  const fake = async () => Buffer.from('png');
  const a = await invoice(row, { ...base, template: 'bien-nhan', payMode: 'coc', deposit: '500000', ship: '30000' }, cfg, { render: fake });
  assert.match(a.message, /Đã cọc 500\.000 đ, còn lại 2\.030\.000 đ thu COD/);
  const b = await invoice(row, { ...base, template: 'bien-nhan', hidePrice: true }, cfg, { render: fake });
  assert.ok(!/\d\.\d{3}\.\d{3}/.test(b.message)); assert.equal(b.sale.price, 2500000, 'CSKH vẫn ghi giá thật');
});

test('vẽ thật 3 mẫu ra PNG 1080 px (cần Chrome)', { skip: !chrome && 'chưa có LCR_CHROME' }, async () => {
  const sharp = require('sharp');
  for (const t of Object.keys(H.TEMPLATES)) {
    const r = await invoice(row, { ...base, template: t, payMode: 'coc', deposit: '500000', ship: '30000' }, cfg);
    assert.equal(r.note, '');
    const m = await sharp(Buffer.from(r.image.split(',')[1], 'base64')).metadata();
    assert.equal(m.width, 1080); assert.ok(m.height > 1000);
    if (process.env.LCR_SHOT_DIR) fs.writeFileSync(require('node:path').join(process.env.LCR_SHOT_DIR, t + '.png'), Buffer.from(r.image.split(',')[1], 'base64'));
  }
});

test('Cả ba mẫu và mẫu dự phòng in đủ món, ẩn giá từng dòng cùng tổng và QR', async () => {
  const lines=[{...row,price:2500000},{code:'KG002',name:'Bao & ngọn',price:340000},{name:'Phấn <x>',price:50000}];
  for(const template of Object.keys(H.TEMPLATES)) {
    for(const hidePrice of [true,false]) {
      let output;
      const r=await invoice(lines,{...base,template,payMode:'cod',ship:'30k',hidePrice},cfg,{
        render:async html=>{output=html;return Buffer.from('png');}
      });
      assert.match(output,/KG002/);
      assert.match(output,/Bao &amp; ngọn/);
      assert.match(output,/Phấn &lt;x&gt;/);
      assert.ok(!output.includes('undefined'));
      assert.equal(r.pay.total,2920000);
      for(const text of [output,r.message]) {
        for(const amount of ['2.500.000','340.000','50.000','2.920.000']) {
          assert.equal(text.includes(amount),!hidePrice);
        }
      }
    }
  }
  const bill=await invoice(lines,{...base,template:'chuan',payMode:'ck'},cfg,{render:async()=>{throw Error('offline');}});
  assert.match(bill.note,/đơn giản/);
  assert.match(bill.message,/KG002/);
  assert.match(bill.message,/Phấn/);
  assert.match(bill.image,/^data:image\/png/);
});
