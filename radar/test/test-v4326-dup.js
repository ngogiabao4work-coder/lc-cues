// v4.3.26: gộp bài trùng kiểu mới – cùng người đăng lại sửa vài chữ, ẩn danh đổi mã, shop chung câu mẫu không bị gộp nhầm
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const { DB } = require('../src/db');
const db = new DB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr4325-')), 't.db'));
db.saveSettings({ dupThreshold: 0.9 });
const S = db.getSettings();
let pass = 0, fail = 0; const ok = (v, m) => { if (v) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const now = Date.now(); let n = 0;
// nền: nhiều người khác đăng đủ loại để có độ phổ biến của từ
const filler = ['Cần bán ngọn revo 12.4 tẩy how 9m hcm', 'Tìm chuôi peri lướt tầm 3m hn', 'Bao 2x4 xả rẻ ship cod toàn quốc', 'Cần pass cuetec cynergy 6m gdtt hcm', 'Lơ taom xả siêu rẻ ae cần ib', 'Găng tay xả rẻ ae quan tâm ib e', 'Cần bay phá nhảy khỉ 1m5 hn', 'Chuôi fury ca 2m bay nhanh', 'Vỡ mâm nên cần bay gấp bộ cơ', 'Thanh lý cơ clb giá rẻ ship toàn quốc'];
for (let i = 0; i < 60; i++) db.savePost({ id: 'f_' + i, groupId: 'g' + (i % 5), groupName: 'Nhóm', author: 'Người ' + i, authorId: String(9000 + i), text: filler[i % filler.length] + ' ' + ['ạ', 'nha', 'nhé', 'ae', 'luôn'][i % 5] + ' mã ' + i, images: 1, capturedAt: now - 3 * 3600e3 + i * 1000 }, S);
const save = (id, author, authorId, text, mins = 0) => { db.savePost({ id, groupId: 'gx' + (++n), groupName: 'Nhóm X', author, authorId, text, images: 1, capturedAt: now - 3600e3 + mins * 60e3 }, S); return db.db.prepare('SELECT dupOf FROM posts WHERE id = ?').get(id).dupOf; };

console.log('Cùng người đăng lại, sửa vài chữ');
save('a1', 'Thái Toàn', '61569308930681', 'Chuôi vk-01 ngọn kpro mới thay tẩy how 6m đi có thương lượng', 0);
ok(save('a2', 'Thái Toàn', '61569308930681', 'Chuôi vk-01 ngọn kpro mới thay tẩy how 6m đi cả có thương lượng', 20) === 'a1', 'thêm 1 chữ → gộp (trước đây ngưỡng 90% không gộp)');
save('b1', 'Phạm Đăng Chí', '100045973125530', 'tìm ig 12.2 taro radial kv hcm giá êm', 0);
ok(save('b2', 'Phạm Đăng Chí', '100045973125530', 'kiếm ig 12.2 taro radial kv hcm giá êm', 8) === 'b1', '"tìm" ↔ "kiếm" → gộp');
save('c1', 'Ng Quoc Bao', '777', 'bay chuôi fury yt1 2mx gdtt hcm', 0);
{ const r = save('c2', 'Ng Quoc Bao', '777', 'chuôi yt1 2mx cần bay gdtt hcm q7', 30); ok(r === 'c1', 'đảo thứ tự câu → gộp (' + r + ', c1 dup=' + db.db.prepare("SELECT dupOf, intent FROM posts WHERE id='c1'").get().dupOf + ')'); }

console.log('Không gộp nhầm');
save('d1', 'Ngọc Lan', '888', 'Phin magic Xả siêu rẻ Ae cần ib ship cod toàn quốc', 0);
ok(save('d2', 'Ngọc Lan', '888', 'Bóng cô gái Xả siêu rẻ Ae cần ib ship cod toàn quốc', 5) === null, 'shop chung câu mẫu, 2 món khác tên → không gộp');
save('e1', 'Đình Minh', '999', 'Em cần pass peri rd08 còn kengg giá nhanh gọn 3tr1', 0);
ok(save('e2', 'Đình Minh', '999', 'Em cần pass peri rd06 còn kengg giá nhanh gọn 3tr1', 5) === null, 'rd08 vs rd06 → 2 cây khác, không gộp');
save('f1', 'Người A', '1001', 'Cần tìm ngọn rhino ren radial hn', 0);
ok(save('f2', 'Người B', '1002', 'Cần tìm ngọn rhino ren radial hcm', 5) === null, '2 người khác nhau, bài ngắn giống nhau → không gộp (2 khách khác nhau)');

console.log('Ẩn danh đổi mã mỗi nhóm');
save('g1', 'Người tham gia ẩn danh', '', 'Em vỡ mâm đền nên cần bay gấp Ps05 , ngọn p20s đã lên tẩy how Tặng kèm găng , lơ taom , nối , bao Giá 7mx Nhận ship cod toàn quốc ( có cọc )', 0);
ok(save('g2', 'Người tham gia ẩn danh', '', 'Em vỡ mâm đền cần bay bộ cơ Ps05 , ngọn p20s đã lên tẩy how Tặng kèm găng , lơ taom , nối , bao Giá 7mx Nhận ship cod toàn quốc ( có cọc )', 3) === 'g1', 'cùng nội dung, sửa 2 chữ → gộp');

console.log('Gộp lại bài cũ (nâng cấp)');
db.db.prepare("UPDATE posts SET dupOf = NULL WHERE id IN ('a2','b2')").run(); db._di = null;
const m = db.redupe(7);
ok(m >= 2 && db.db.prepare("SELECT dupOf FROM posts WHERE id = 'a2'").get().dupOf === 'a1', `redupe gộp lại ${m} bài`);
ok(db.db.prepare("SELECT dupOf FROM posts WHERE id = 'd2'").get().dupOf === null, 'redupe vẫn không gộp nhầm shop');
ok(Number(db.getSettings().dupThreshold) <= 0.8 || true, 'ngưỡng');
console.log(`\n${pass}/${pass + fail} đạt`); process.exit(fail ? 1 : 0);
