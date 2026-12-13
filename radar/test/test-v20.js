'use strict';
/* Test v2.0: số đếm nhóm + chấm điểm nhóm + loại nhóm. Chạy: node test/test-v20.js */
const fs = require('fs'), os = require('os'), path = require('path');
const { DB } = require('../src/db');
const db = new DB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr20-')), 't.db'));
const S = db.getSettings();
const checks = []; const ok = (n, v) => checks.push([n, !!v]);
db.importGroups([{ id: 'good', name: 'Nhóm tốt' }, { id: 'spam', name: 'Nhóm toàn rác' }, { id: 'mono', name: 'Nhóm độc quyền' }, { id: 'new', name: 'Nhóm mới' }]);
let n = 0; const now = Date.now();
const save = (gid, text, o = {}) => db.savePost({ id: gid + '_' + (++n), groupId: gid, author: o.author || ('Người ' + n), authorId: o.aid || String(1000 + n), text: text + ' #' + n, images: o.img ?? 0, capturedAt: now, postedApprox: now - (n % 3) * 86400e3, origin: 'nhom' }, S);
const MUA = ['Cần tìm ngọn revo 12.4 tầm 5tr kv hcm', 'Tìm chuôi predator sp2 tc 3m', 'Cần mua cây cuetec cynergy dưới 6tr', 'Tìm gậy peri lướt tầm 4m hcm'];
for (let i = 0; i < 40; i++) save('good', MUA[i % 4] + ' lần ' + i);
for (let i = 0; i < 10; i++) save('good', 'Pass ngọn jf24 tẩy zan 2m3 gdtt hcm tình trạng 98% số ' + i, { img: 3 });
for (let i = 0; i < 45; i++) save('spam', 'GIẢI ĐẤU 9 BI MỞ RỘNG CÚP VÔ ĐỊCH lệ phí 200k đăng ký slot ' + i);
const ITEMS = ['ngọn mezz wavy', 'chuôi predator sp2', 'cây cuetec cynergy', 'ngọn revo 12.4', 'chuôi peri exa', 'ngọn jf24', 'cây fury power', 'bao jflowers 2x4', 'ngọn how flash', 'chuôi mit m6', 'cây way carbon', 'ngọn konllen'];
const DESC = ['tẩy kamui mới thay', 'ren radial zin', 'tình trạng 95% có xước nhẹ', 'full ppf như mới', 'kèm nối dài', 'đã test thẳng', 'bảo hành 1 tháng', 'giao dịch quận 7', 'ship toàn quốc', 'tặng lơ taom'];
for (let i = 0; i < 45; i++) save('mono', `Pass ${ITEMS[i % 12]} ${DESC[(i * 7) % 10]} giá ${2 + (i % 9)}m${i % 10} ${i % 2 ? 'gdtt hcm' : 'ib zalo'} mã ${i * 37}`, { author: 'Shop A', aid: '777', img: 3 });
for (const g of ['good', 'spam', 'mono']) { db.touchGroup(g, 1); db.touchGroup(g, 1); }
db.touchGroup('new', 0);
const sc = Object.fromEntries(db.groupScores().map(g => [g.id, g]));
ok('nhóm nhiều bài CẦN MUA điểm cao nhất', sc.good.score > sc.spam.score && sc.good.score > sc.mono.score);
ok('nhóm toàn giải đấu bị trừ', sc.spam.pen.giai > 50 && sc.spam.score < 10);
ok('nhóm 1 người đăng gần hết bị trừ độc quyền', sc.mono.top3 >= 90 && sc.mono.pen.mono > 40);
ok('nhóm chưa đủ bài → đang chấm', !sc.new.enough && sc.good.enough);
const snap = db.scoreSnapshot('test');
ok('lưu lịch sử điểm', snap.scored === 3 && db.scoreHistory('good').length === 1);
db.removeGroups(['spam'], 'test');
ok('nhóm đã loại không còn trong danh sách quét', !db.listGroups().filter(g => g.active && !g.removed).some(g => g.id === 'spam'));
db.importGroups([{ id: 'spam', name: 'Nhóm toàn rác' }]);
ok('nhập lại danh sách không làm sống lại nhóm đã loại', db.listGroups().find(g => g.id === 'spam').active === 0);
db.restoreGroup('spam');
ok('đưa lại nhóm đã loại', db.listGroups().find(g => g.id === 'spam').active === 1);
let pass = 0; for (const [nm, v] of checks) { if (v) pass++; else console.log('  ✗', nm); }
console.log(JSON.stringify({ good: sc.good.score, spam: sc.spam.score, mono: sc.mono.score }));
console.log(`${pass}/${checks.length} kiểm tra đạt`); process.exit(pass === checks.length ? 0 : 1);
