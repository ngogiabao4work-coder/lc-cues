'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {shareCard, priceLabel} = require('../src/web/share-card');
const {productPage} = require('../src/web/build');

const product = {name:'Chuôi gỗ óc chó <mẫu> & vàng',code:'K07',status:'ban',displayPrice:4550000,
  photos:[{src:'/img/cover.webp'}],brand:'Mẫu'};
const source = (width,height) => sharp({create:{width,height,channels:3,background:'#304e3f'}}).webp().toBuffer();

test('Ảnh chia sẻ đúng cỡ, đổi theo mã và giá web, ẩn giá sau bán',async()=>{
  const photo = await source(300,500);
  const card = await shareCard(product,photo);
  const meta = await sharp(card).metadata();
  assert.deepEqual([meta.format,meta.width,meta.height],['jpeg',1200,630]);
  assert.deepEqual(await shareCard({...product,cost:898989,buyer:'khách thử'},photo),card);
  assert.notDeepEqual(await shareCard({...product,code:'K08'},photo),card);
  assert.notDeepEqual(await shareCard({...product,displayPrice:4555000},photo),card);
  const sold = {...product,status:'daban'};
  assert.equal(priceLabel(sold),'Đã bán');
  assert.deepEqual(await shareCard(sold,photo),await shareCard({...sold,displayPrice:null},photo));
  assert.equal(priceLabel({...product,displayPrice:null}),'Hỏi giá');
});

test('Ảnh ngang, tên dài, xuống dòng, ký tự markup đều dựng được JPEG',async()=>{
  const photo = await source(900,320);
  const card = await shareCard({...product,name:'\n<đỏ> & "ấ"\0' + 'Đen'.repeat(80)},photo);
  const meta = await sharp(card).metadata();
  assert.equal(meta.width,1200);
});

test('Đường dẫn tuyệt đối, mã sửa ảnh, thẻ mạng xã hội và thông tin dự phòng khi tắt JS',()=>{
  const html = productPage(product,{messenger:'https://m.me/example',zalo:'1234'},'abc123');
  const image = 'https://lccues.com/assets/og/K07.jpg?v=abc123';
  for (const property of ['og:image','og:image:secure_url','twitter:image']) {
    assert(html.includes(`"${property}" content="${image}"`));
  }
  assert(html.includes('content="summary_large_image"'));
  assert(html.includes('content="image/jpeg"'));
  assert.doesNotMatch(html,/location\.replace/);
  const fallback = html.split('<body>')[1];
  assert(fallback.includes('Chuôi gỗ óc chó &lt;mẫu&gt; &amp; vàng'));
  assert(fallback.includes('href="https://m.me/example"'));
  assert(fallback.includes('href="https://zalo.me/1234"'));
  assert(fallback.includes('<img src="../../img/cover.webp"'));
  assert(fallback.includes('4.550.000đ'));
  const sold = productPage({...product,status:'daban'});
  assert.doesNotMatch(sold,/4\.550\.000|4550000/);
  assert(sold.includes('Đã bán'));
  assert.throws(()=>productPage({...product,code:"'"}),/không hợp lệ/);
});
