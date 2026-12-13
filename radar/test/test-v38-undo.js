'use strict';
/* Test v3.8: hoàn tác "Bỏ cả bài" (undoInfo / undoPost) + số đếm bi vàng Radar (CẦN MUA ở HCM chưa duyệt). Chạy: node test/test-v38-undo.js */
const fs = require('fs'), os = require('os'), path = require('path');
const { DB } = require('../src/db');
const db = new DB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr38-')), 't.db'));
const checks = []; const ok = (n, v) => checks.push([n, !!v]);
const now = Date.now(); let n = 0;
const save = (text, o = {}) => { const id = 'p' + (++n); db.savePost({ id, groupId: 'g1', groupName: 'Nhóm test', author: o.author || ('Người ' + n), authorId: String(5000 + n), text: text + ' #' + n, images: 0, link: 'https://www.facebook.com/groups/g1/posts/' + n, capturedAt: now - n * 60e3 }, db.getSettings()); return id; };
// --- bi vàng Radar: chỉ đếm CẦN MUA · HCM · chưa duyệt · có link · 3 ngày
const m1 = save('Cần tìm ngọn revo 12.4 tầm 5tr kv hcm');
const m2 = save('Cần mua cây cuetec cynergy dưới 6tr ở sài gòn');
save('Cần tìm chuôi predator sp2 ở hà nội');
save('Pass ngọn jf24 tẩy zan 2m3 gdtt hcm tình trạng 98%');
const rd = () => db.query({ days: 3, intents: ['MUA'], region: 'HCM', needLink: true, status: 'new', includeDealer: false, limit: 1 }).total;
const r0 = rd();
ok('bi vàng đếm đúng 2 bài CẦN MUA ở HCM (được ' + r0 + ')', r0 === 2);
db.setStatus([m1], 'xoa');
ok('bỏ 1 bài → bi vàng còn 1', rd() === 1);
db.setStatus([m1], '');
ok('hoàn tác bài Radar → bi vàng về 2', rd() === 2);
// --- hoàn tác "Bỏ cả bài" ở tab Bình luận
const b = save('Pass cây mezz wavy tình trạng 95% gdtt quận 7 hcm');
db.saveComments(b, [{ author: 'Khách A', authorId: '901', text: 'Còn không bạn, mình lấy, ib giá nhé' }, { author: 'Khách B', authorId: '902', text: 'Cây này giá bao nhiêu vậy, mình hỏi mua' }, { author: 'Khách C', authorId: '903', text: 'Inbox mình nha, cần mua gấp' }]);
const all = () => db.db.prepare('SELECT id, status FROM comments WHERE postId = ? ORDER BY id').all(b);
const c0 = all();
ok('đã lưu 3 bình luận (được ' + c0.length + ')', c0.length === 3);
db.setCommentStatus([c0[0].id], 'xong');          // 1 bình luận em đã nhắn từ trước
db.setStatus([b], 'tiemnang');                     // bài đang ở trạng thái khác rỗng
const undo = db.undoInfo(b);
ok('undoInfo nhớ trạng thái cũ của bài', undo.status === 'tiemnang');
ok('undoInfo chỉ nhớ 2 bình luận đang hiện', undo.cids.length === 2 && !undo.cids.includes(c0[0].id));
db.postDone(b, 'xoa');
ok('bỏ cả bài → bài + 2 bình luận bị ẩn', db.db.prepare('SELECT status FROM posts WHERE id = ?').get(b).status === 'xoa' && all().filter(r => r.status === 'xoa').length === 2);
const k = db.undoPost(JSON.parse(JSON.stringify(undo)));
const after = Object.fromEntries(all().map(r => [r.id, r.status]));
ok('hoàn tác trả lại 2 bình luận', k === 2 && undo.cids.every(id => after[id] === ''));
ok('bình luận đã nhắn từ trước vẫn giữ "xong"', after[c0[0].id] === 'xong');
ok('bài về đúng trạng thái cũ', db.db.prepare('SELECT status FROM posts WHERE id = ?').get(b).status === 'tiemnang');
ok('undoPost bỏ qua id của bài khác', db.undoPost({ postId: m2, status: '', cids: undo.cids }) === 2 && Object.values(Object.fromEntries(all().map(r => [r.id, r.status]))).filter(s => s === 'xong').length === 1);
ok('undoPost rỗng không lỗi', db.undoPost({}) === 0 && db.undoInfo('').cids.length === 0);
// --- giao diện: đủ các mảnh v3.8
const H = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
for (const [nm, s] of [['bi vàng Radar', 'id="rdCnt"'], ['thanh hoàn tác', 'function undoOffer'], ['phím Z', "!== 'z'"], ['ô lệnh Ctrl K', 'function ckOpen'], ['nút Lệnh', 'id="cmdkBtn"'], ['chặn dữ liệu cũ khi tự cập nhật', 'g0 !== rGen'], ['UI_VERSION khớp package', "UI_VERSION = '" + require('../package.json').version + "'"]]) ok('index.html có ' + nm, H.includes(s));
const S = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
ok('server có route hoàn tác + rdNew', S.includes("'POST /api/comments/post-undo'") && S.includes('_cnt.rdNew'));
let bad = 0; for (const [nm, v] of checks) { console.log((v ? '✓ ' : '✗ ') + nm); if (!v) bad++; }
console.log(`\n${checks.length - bad} đúng / ${bad} sai`); process.exit(bad ? 1 : 0);
