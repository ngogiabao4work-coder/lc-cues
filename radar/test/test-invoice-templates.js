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

async function sampleQr() {
  const sharp = require('sharp');
  const png = await require('qrcode').toBuffer('LC Cues - Ma kiem thu 533', {width:390});
  const caption = Buffer.from('<svg width="400" height="40"><text x="20" y="28" font-size="26" fill="#E00000">THONG TIN MAU</text></svg>');
  const card = await sharp({create:{width:690,height:960,channels:3,background:'#e09898'}})
    .composite([{input:png,left:105,top:180},{input:caption,left:105,top:594}]).png().toBuffer();
  return 'data:image/png;base64,'+card.toString('base64');
}

async function scan(png) {
  const {data,info} = await require('sharp')(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  return require('jsqr')(new Uint8ClampedArray(data),info.width,info.height)?.data;
}

test('QR xoay 15°, 30°, 45° chỉ còn mã, logo và lề trắng, đọc lại được sau khi lưu', async () => {
  const {invoiceQr} = require('../src/web/invoice-qr');
  const sharp = require('sharp');
  const card = Buffer.from((await sampleQr()).split(',')[1],'base64');
  const logo = Buffer.from('<svg width="42" height="42"><circle cx="21" cy="21" r="20" fill="blue"/></svg>');
  const label = Buffer.from('<svg width="290" height="30"><text y="22" font-size="21" fill="red">1234 5678 THONG TIN MAU</text></svg>');
  const original = await sharp(card).composite([
    {input:logo,left:279,top:354}, {input:label,left:154,top:538}
  ]).png().toBuffer();
  for (const angle of [15,30,45]) {
    const rotated = await sharp(original).rotate(angle,{background:'white'}).png().toBuffer();
    const saved = await invoiceQr('data:image/png;base64,'+rotated.toString('base64'));
    assert.ok(saved, 'Không đọc được ảnh xoay '+angle);
    const cropped = Buffer.from(saved.split(',')[1],'base64');
    const {data,info} = await sharp(cropped).removeAlpha().raw().toBuffer({resolveWithObject:true});
    assert.deepEqual([info.width,info.height],[540,540]);
    const center = 3*(270*540+270);
    assert.deepEqual([...data.subarray(center,center+3)],[0,0,255], 'Mất logo');
    const pad = Math.ceil(540*4/(25+8)); // Mã mẫu có 25 ô mỗi cạnh.
    for (let i=0; i<data.length; i+=3) {
      const x = i/3%540, y = Math.floor(i/3/540);
      if (data[i] !== data[i+1]) assert.fail('Lộ chữ đỏ hoặc nền thẻ ở góc '+angle);
      if (x<pad || x>=540-pad || y<pad || y>=540-pad) {
        if (data[i] !== 255 || data[i+2] !== 255) assert.fail('Mất lề trắng');
      }
    }
    const reprocessed = await invoiceQr(saved);
    assert.ok(reprocessed);
    const printed = await sharp(Buffer.from(reprocessed.split(',')[1],'base64')).resize(270).png().toBuffer();
    assert.equal(await scan(printed),'LC Cues - Ma kiem thu 533');
  }
});

test('QR có kích thước ô lẻ trong ảnh nguồn quét được cả ở cỡ lưu và cỡ in', async () => {
  const {invoiceQr} = require('../src/web/invoice-qr');
  const sharp = require('sharp');
  const payload = 'exampleexampleex';
  const png = await require('qrcode').toBuffer(payload,{width:370});
  const saved = await invoiceQr('data:image/png;base64,'+png.toString('base64'));
  assert.ok(saved);
  const image = Buffer.from(saved.split(',')[1],'base64');
  assert.equal(await scan(image),payload);
  assert.equal(await scan(await sharp(image).resize(270).png().toBuffer()),payload);
});

test('Từ chối ảnh có hai mã QR đọc được', async () => {
  const {invoiceQr} = require('../src/web/invoice-qr');
  const sharp = require('sharp');
  const qrcode = require('qrcode');
  const first = await qrcode.toBuffer('LC Cues - Ma kiem thu 533',{width:390});
  const second = await qrcode.toBuffer('SECOND',{width:240});
  const pair = await sharp({create:{width:1000,height:520,channels:3,background:'white'}})
    .composite([{input:first,left:20,top:20},{input:second,left:550,top:40}]).png().toBuffer();
  assert.ok(await scan(pair));
  assert.equal(await invoiceQr('data:image/png;base64,'+pair.toString('base64')),'');
});

test('Cắt QR lệch tâm, bỏ chữ và nền thẻ, mã lỗi được bỏ qua, che giá và đã thu đủ ẩn mã', async()=>{
  const {invoiceQr} = require('../src/web/invoice-qr');
  const qr = await sampleQr();
  const cropped = Buffer.from((await invoiceQr(qr)).split(',')[1],'base64');
  const sharp = require('sharp');
  const meta = await sharp(cropped).metadata();
  assert.equal(meta.width,meta.height);
  assert.equal(await scan(cropped),'LC Cues - Ma kiem thu 533');
  const channels = (await sharp(cropped).stats()).channels;
  assert.equal(channels[0].sum,channels[1].sum);
  for (const patch of [{hidePrice:true,payMode:'cod'},{payMode:'ck'},{payMode:'coc',deposit:'2m5'}]) {
    let html;
    await invoice(row,{...base,template:'bien-nhan',...patch},{qr},{render:async source=>{
      html=source;
      return Buffer.from('png');
    }});
    assert.doesNotMatch(html,/QR chuyển khoản/);
    assert.ok(!html.includes(qr));
  }
  const bad = 'data:image/png;base64,QUJD';
  const result=await invoice(row,{...base,template:'chuan',payMode:'cod'},{qr:bad},{
    render:async html=>{
      assert.doesNotMatch(html,/QR chuyển khoản/);
      assert.ok(!html.includes(bad));
      return Buffer.from('png');
    }
  });
  assert.match(result.note,/QR/);
});

test('A và C lấy đúng ảnh từng món, B gọn, QR trên PNG quét lại đúng sau chiết khấu',
  {skip:!chrome && 'chưa có LCR_CHROME'},async t=>{
    const path=require('node:path');
    const sharp=require('sharp');
    const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bill-photos-'));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const dir='Kho/Co/Test';
    fs.mkdirSync(path.join(root,dir),{recursive:true});
    for(const color of ['red','green']) {
      await sharp({create:{width:210,height:180,channels:3,background:color}}).jpeg().toFile(path.join(root,dir,color+'.jpg'));
    }
    const lines=[
      {...row,price:3500000,dir,photos:['missing.jpg','red.jpg']},
      {code:'KG001',name:'Ngọn mẫu',price:2000000,dir,photos:['green.jpg'],photoRoot:root},
      {name:'Phấn',price:50000}
    ];
    const qr=await sampleQr();
    for (const template of Object.keys(H.TEMPLATES)) {
      let markup;
      const r=await invoice(lines,{...base,template,payMode:'coc',deposit:'500k',ship:'30k',discount:'200k'},
        {qr,driveRoot:root},{render:async html=>{
          markup=html;
          return H.renderPng(html);
        }});
      const imgs=[...markup.matchAll(/<img class="product-img" alt="" src="([^"]+)"/g)];
      assert.equal(imgs.length,template==='chuan' ? 0 : 2);
      if(imgs.length) assert.notEqual(imgs[0][1],imgs[1][1]);
      assert.ok(!markup.includes(qr));
      assert.equal(r.note,'');
      assert.equal(r.pay.left,4880000);
      assert.equal(r.sale.price,5350000);
      for(const text of [markup,r.message]) {
        assert.match(text,/Chiết khấu/);
        assert.match(text,/5\.380\.000/);
        assert.match(text,/4\.880\.000/);
      }
      const png=Buffer.from(r.image.split(',')[1],'base64');
      assert.equal((await sharp(png).metadata()).width,1080);
      assert.equal(await scan(png),'LC Cues - Ma kiem thu 533',template);
    }
  });
