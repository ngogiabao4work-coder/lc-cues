'use strict';
/* Test v1.8.1: gộp trùng kiểu mới + Dealer theo biệt danh ẩn danh. Chạy: node test/test-dup.js */
const fs = require('fs'), os = require('os'), path = require('path');
const { DB } = require('../src/db');
const db = new DB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcrd-')), 't.db'));
const S = db.getSettings();
let n = 0;
const save = (o) => db.savePost({ id: 'g' + (++n) + '_' + n, groupId: 'g' + n, text: '', images: 1, capturedAt: Date.now() - 1000 * (100 - n), ...o }, S);
const T1 = 'Mình lên đời dư ngọn JF24 nguyên nhám như mới. Tẩy chưa bo. Ren radial, giá 3m2 có thương lượng cho ae thiện chí, gdtt hcm';
const checks = [];
// Từ v5.11.0, hai tài khoản thật cùng tên và cùng caption vẫn có thể bán hai cây khác nhau.
save({ author: 'Hùng Phạm', authorId: '1001', text: T1 });
const copied = save({ author: 'Hùng Phạm', authorId: '2002', text: T1 });
const relation = db.db.prepare("SELECT copyOf, dupOf FROM posts WHERE authorId = '2002'").get();
checks.push(['khác tài khoản thật, trùng tên và caption → giữ riêng, ghi nguồn',
  copied === 'new' && relation?.copyOf === 'g1_1' && relation.dupOf === null]);
// 2. bài bị cắt "Xem thêm" (ngắn hơn) → trùng
checks.push(['bài bị cắt "Xem thêm" → trùng', save({ author: 'Hùng Phạm', authorId: '1001', text: T1.slice(0, 80), cut: 1 }) === 'dup']);
// 3. AI đổi tên sản phẩm bài gốc → bài đăng lại y hệt vẫn gộp
const T2 = 'Pass gậy Vintage 1 xíu với chiếc đá xanh khảm siêu đẹp, cond 98 99, ren 3/8, giá 4m5 bao test ship toàn quốc';
save({ author: 'Ly Nguyễn', authorId: '3003', text: T2 });
db.db.prepare("UPDATE posts SET product = 'Ngọn Vintage' WHERE text = ?").run(T2);
checks.push(['AI đổi tên sản phẩm bài cũ vẫn gộp được', save({ author: 'Ly Nguyễn', authorId: '3003', text: T2 }) === 'dup']);
// 4. cùng người, thêm vài chữ đầu → trùng (≥ 0.6)
checks.push(['cùng người thêm chữ đầu bài → trùng', save({ author: 'Ly Nguyễn', authorId: '3003', text: 'Up lại: bể mâm cần ra đi. ' + T2 }) === 'dup']);
// 5. hai bài KHÁC nhau của cùng người → không gộp
checks.push(['bài khác hẳn của cùng người → không gộp', save({ author: 'Ly Nguyễn', authorId: '3003', text: 'Cần tìm chuôi Predator SP2 revo, tài chính 6m đổ lại, ae có ib em nhé' }) === 'new']);
// 6. biệt danh ẩn danh: mã đổi mỗi bài, đánh Dealer theo biệt danh → bài sau bị ẩn
save({ author: 'VibrantPhoenix3041', authorId: '9001', text: 'Bán ngọn Peri 12.4 ren uniloc giá 2m5 fix nhẹ ib' });
const k = db.db.prepare("SELECT akey FROM posts WHERE author = 'VibrantPhoenix3041'").get().akey;
checks.push(['biệt danh ẩn danh có mã riêng alias:', k === 'alias:VibrantPhoenix3041']);
db.setAuthor(k, 'dealer', 'VibrantPhoenix3041', 'test');
save({ author: 'VibrantPhoenix3041', authorId: '9002', text: 'Thanh lý chuôi Mezz WD700 đẹp keng giá 6m ib em' });
const vis = db.query({ status: 'new', days: 3, limit: 100 }).rows.filter(r => r.author === 'VibrantPhoenix3041');
checks.push(['Dealer theo biệt danh: bài mới (mã khác) bị ẩn', vis.length === 0]);
// 7. "Người tham gia ẩn danh" mỗi bài 1 mã
save({ author: 'Người tham gia ẩn danh', authorId: '7001', text: 'Cần mua ngọn carbon dưới 3m ren radial' });
save({ author: 'Người tham gia ẩn danh', authorId: '7001', text: 'Cần bán chuôi Cuetec 1m2 ib' });
checks.push(['"Người tham gia ẩn danh" không gộp thành 1 người', new Set(db.db.prepare("SELECT akey FROM posts WHERE author = 'Người tham gia ẩn danh'").all().map(r => r.akey)).size === 2]);
let ok = 0; for (const [nm, v] of checks) { console.log(v ? '✓' : '✗', nm); if (v) ok++; }
console.log(`${ok}/${checks.length} kiểm tra đạt`);
process.exit(ok === checks.length ? 0 : 1);
