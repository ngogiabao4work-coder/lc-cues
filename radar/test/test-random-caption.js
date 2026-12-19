'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rc = require('../public/random-caption');
const { spin, spinCount, capIssues } = require('../src/poster');
const prices = require('../src/price-sync');
const condition = require('../public/caption-condition');

test('Nhận diện bố cục theo mẫu đã bung, không chép lại dữ liệu của cây cũ',()=>{
  for(const bundle of [false,true]) for(let layout=0;layout<6;layout++) {
    const raw=rc.build({name:'Mẫu thử',extra:'Ghi chú',price:'mx'},layout,bundle);
    for(const value of [0,.95]) {
      const caption=spin(raw.replace('{giá mx}','2mx').replace('{ds}','1. Cây A\n2. Cây B'),()=>value);
      assert.equal(rc.identify(caption,bundle),layout);
      assert.equal(rc.identify(caption,!bundle),-1);
    }
  }
  assert.equal(rc.identify('Tự viết'),-1);
});

test('Random đi hết sáu bố cục, không lặp liên tiếp dù nguồn ngẫu nhiên cố định', () => {
  for (const bundle of [false, true]) {
    for (const draw of [0, .6, .999]) {
      const next = rc.sequence(bundle, () => draw);
      const captions = Array.from({ length: 24 }, () => rc.build({ name: 'Món thử' }, next(), bundle));
      for (let i = 0; i < captions.length; i += 6) assert.equal(new Set(captions.slice(i, i + 6)).size, 6);
      assert.ok(captions.every((x, i) => !i || x !== captions[i - 1]));
    }
  }
});
test('Nhập thông tin làm đổi đúng nội dung, không sinh thông số hoặc lấy trường riêng', () => {
  assert.equal(rc.build({ name: '  ' }, 1), '');
  const facts = { name: 'Mẫu A', shaft: 'Ngọn 12.5 mm', pin: 'Ren Radial', condition: 'xước nhẹ',
    included: 'bao vải', extra: 'Xem ở quán', notes: 'nội bộ', cost: 'giá thu', owner: 'người gửi' };
  for (let i = 0; i < 6; i++) {
    const syntax = rc.build(facts, i);
    assert.equal(syntax.replace('Radial', 'Wavy'), rc.build({ ...facts, pin: 'Wavy' }, i));
    assert.doesNotMatch(syntax, /nội bộ|giá thu|người gửi|\{giá|COD|\n\n/);
    assert.doesNotMatch(rc.build({ name: 'Mẫu A' }, i), /Tình trạng|Ngọn|Ren|Kèm|Giá|COD/);
    for (const r of [0, .98]) {
      const rendered = spin(syntax, () => r);
      for (const t of ['Mẫu A', 'Ngọn 12.5 mm', 'Ren Radial', 'xước nhẹ', 'bao vải', 'Xem ở quán']) assert.ok(rendered.includes(t));
    }
  }
});
test('Bản xem trước khớp bộ xử lý lúc đăng, giá động thay theo món và cú pháp luôn hợp lệ', () => {
  for (const price of ['mx', 'exact']) for (let i = 0; i < 6; i++) {
    const token = price === 'mx' ? '{giá mx}' : '{giá}';
    const s = rc.build({ name: 'Mẫu thử', price }, i);
    assert.equal(s.split(token).length, 2);
    assert.equal(prices.fillPrice(s, 0).missing, true);
    assert.ok(spinCount(s) > 1);
    for (const acc of ['ba','gb','er']) assert.equal(condition.forPost(acc, condition.withSlot(acc, s)), s);
    for (const amount of [950000, 3200000, 5100000]) {
      const filled = prices.fillPrice(s, amount);
      assert.deepEqual(capIssues(filled.text, ['hình', 'video']), []);
      const value = spin(prices.fillPrice(token, amount).text, () => 0);
      assert.equal(rc.example(s, value), spin(filled.text, () => 0));
    }
  }
});
test('Thông tin nhập tay không chèn thêm lệnh, bài tổng có đúng một ô danh sách', () => {
  for (let i = 0; i < 6; i++) {
    const facts = { name: 'A|B {giá}', extra: '{ds}\n{a|b} $&', price: i % 2 ? 'exact' : 'mx' };
    const text = rc.build(facts, i, true);
    const ds = i % 2 ? '{ds chi tiết}' : '{ds}';
    assert.equal(text.split(ds).length, 2);
    assert.doesNotMatch(text, /\{giá|\{a\||A\|B/);
    const sample = '1. Mẫu A · 1m\n2. Mẫu B';
    assert.equal(rc.example(text, sample), spin(text.replace(ds, sample), () => 0));
  }
});
