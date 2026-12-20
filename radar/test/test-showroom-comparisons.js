'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { comparisonPages } = require('../src/web/comparisons');

const token = 'b'.repeat(32);
const link = { token, items:[{id:'first',code:'064'}, {id:'second',code:'068'}] };
const rows = link.items.map(item => ({...item, photos:['demo.png'], prefs:{}}));
const products = rows.map((row,i) => ({
  code:row.code, name:'Cây <b>mẫu</b>', joint:'Radial', jointVerified:i === 1,
  profile:{weightG:510.5, accessories:'Bao & lơ', privateText:'DO_NOT_EXPORT'},
  displayPrice:i ? 4200000 : null, photos:[{src:'/img/shared.webp',thumb:'/img/shared-small.webp'}]
}));
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const render = entries => comparisonPages([link], entries, products, escape)[0].html;

test('Trang riêng giữ đúng mã và thông số xác nhận cho hai cây dùng chung ảnh', () => {
  const html = render(rows);
  assert.equal((html.match(/<article>/g) || []).length,2);
  assert.match(html,/Radial · Cần kiểm tra<\/td><td>Radial<\/td>/);
  assert.match(html,/Cây &lt;b&gt;mẫu&lt;\/b&gt;/);
  assert.match(html,/Bao &amp; lơ/);
  assert.match(html,/510,5 g/);
  assert.match(html,/4\.200\.000 đ/);
  assert.match(html,/href="\.\.\/\.\.\/p\/064\/"/);
  assert.match(html,/href="\.\.\/\.\.\/p\/068\/"/);
  assert.match(html,/no-referrer/);
  assert.doesNotMatch(html,/DO_NOT_EXPORT|<b>mẫu|first|second/);
  assert.ok(!html.includes(token));
});
test('Tạo lại không giữ món đã bán, ẩn, đổi chủ mã hoặc link bị thu hồi', () => {
  assert.doesNotMatch(render([{...rows[0],sold:true}, rows[1]]), /#064/);
  assert.match(render([{...rows[0],prefs:{hidden:true}}, {...rows[1],id:'other'}]), /ngừng bán/);
  assert.equal(comparisonPages([{...link,revoked:true}],rows,products,escape).length,0);
});
