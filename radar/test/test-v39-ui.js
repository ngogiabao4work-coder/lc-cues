'use strict';
/* Test v3.9: nhãn phụ gom +N, menu Thêm, bảng gọn / thoáng, Radar trống có hướng dẫn. Chạy: node test/test-v39-ui.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
const H = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const checks = []; const ok = (n, v) => checks.push([n, !!v]);
const a = H.indexOf('/*capTags*/'), z = H.indexOf('/*/capTags*/');
ok('có hàm gom nhãn', a >= 0 && z > a);
const ctx = {}; vm.runInNewContext(H.slice(a + 11, z) + ';this.cap = capTags;', ctx); const cap = ctx.cap;
const one = 'An<span class="anon">ẩn danh</span><div class="mut">Nhóm</div>';
ok('1 nhãn → giữ nguyên', cap(one) === one);
const o3 = cap('An<span class="anon">ẩn danh</span><span class="anon">👤 trang cá nhân</span><span class="tag">Dealer</span><div class="mut">Nhóm A</div>');
ok('3 nhãn → Dealer hiện, 2 nhãn gom thành +2', o3.includes('<span class="tag">Dealer</span>') && o3.split('xtag').length - 1 === 2 && o3.includes('>+2</span>') && o3.indexOf('+2') < o3.indexOf('<div class="mut">'));
ok('dòng tên nhóm vẫn giữ nguyên', o3.endsWith('<div class="mut">Nhóm A</div>'));
const o2 = cap('B<span class="anon">ẩn danh</span><span class="anon" title="x">trùng tên Dealer?</span><div class="mut">G</div>');
ok('trùng tên Dealer được ưu tiên hơn ẩn danh', o2.includes('<span class="anon" title="x">trùng tên Dealer?</span>') && o2.includes('<span class="anon xtag">ẩn danh</span>') && o2.includes('>+1</span>'));
const nav = H.slice(H.indexOf('<nav id="nav">'), H.indexOf('</nav>'));
const order = [...nav.matchAll(/data-t="([a-z]+)"/g)].map(x => x[1]).join(',');
ok('menu đúng thứ tự (' + order + ')', order === 'home,inbox,radar,warehouse,post,web,mkt,grp,ctl,set');
const more = nav.slice(nav.indexOf('id="navMore"'));
ok('menu chính còn 6 mục, phần còn lại nằm trong mục Thêm', ['mkt', 'grp', 'ctl', 'set'].every(t => more.includes('data-t="' + t + '"')) && !['home', 'inbox', 'radar', 'warehouse', 'post', 'web'].some(t => more.includes('data-t="' + t + '"')));
ok('nút Thêm có aria-expanded', nav.includes('id="navMoreBtn" aria-expanded='));
const secs = [...H.matchAll(/<section id="([a-z]+)"/g)].map(x => x[1]);
ok('mọi trang đều có nút trên menu hoặc là tab con của Radar (' + secs.length + ')', secs.length >= 10 && secs.every(s => nav.includes('data-t="' + s + '"') || ['who', 'tools', 'raw'].includes(s) && H.includes('data-r="' + s + '"')));
ok('nút Bảng gọn / thoáng + nhớ lựa chọn', H.includes('id="denseTable"') && H.includes("'lcr_dense'") && H.includes('body.dense'));
ok('Radar trống có hướng dẫn', H.includes('function rEmpty') && !H.includes('Không còn bài nào chưa duyệt.'));
ok('không còn nhãn DEALER viết hoa', !H.includes('<span class="tag">DEALER</span>'));
ok('UI_VERSION khớp package', H.includes("UI_VERSION = '" + require('../package.json').version + "'"));
let bad = 0; for (const [nm, v] of checks) { console.log((v ? '✓ ' : '✗ ') + nm); if (!v) bad++; }
console.log(`\n${checks.length - bad} đúng / ${bad} sai`); process.exit(bad ? 1 : 0);
