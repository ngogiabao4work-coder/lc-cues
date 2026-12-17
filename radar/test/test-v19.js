'use strict';
const demoPhone = '09' + '0'.repeat(8);
/* Test v1.9: lọc rác Trang cá nhân (chấm điểm) · khu vực HCM · phân loại bình luận · lưu / đọc bình luận. Chạy: PW_PATH=... node test/test-v19.js */
const fs = require('fs'), os = require('os'), path = require('path');
const C = require('../src/core');
const { DB } = require('../src/db');
const checks = [];
const ok = (name, v) => checks.push([name, !!v]);

// 1. chấm điểm bài Trang cá nhân
const keep = ['Em tìm chuôi fury yt ạ', 'Tìm phá + bao 2x4 dưới 3m ở hà nội', 'Pass rhino mộc đẹp kèm nối 1m gdtt hcm', 'revo 12.4 radia , cần bán ạ', 'Dạ e pass tarik sakura 2m3 gdtt tphcm q7 ạ',
  'Bán ngọn Jf24 kèm bao cơ 2x4 giá 3m5', 'Tìm gậy rhino lướt kv hcm', 'Cần mua cây carbon dưới 3m', 'Em Sale cây Cuetec Cynergy tẩy Kamui'];
const junk = ['PC chơi game Main Z590 Ram 16GB i5 11400f bán lẻ', 'BÁNH BAO TƯƠI DIMSUM giao tận nơi', 'GHẸ XANH SỐNG BAO ĂN BAO NGON 330k/kg', 'LỚP IELTS BAO ĐẦU RA lộ trình riêng',
  'Pháo tàu PT 306 (AK630 Việt Nam) Z173 sản xuất 2026', 'Tuyển mẫu ảnh Prewedding nam nữ tại Hà Nội', '[FULL] Đêm tân hôn, Đổng Trừng vén khăn voan', 'Bán 2pn2wc Bcons Plaza giá 2ty160 bao thuế phí',
  'Ship xôi bánh mì bánh bao nóng hổi KTX khu B', 'iPad Air M3 11in 128Gb 99% còn hộp', 'In THE VOID Little Fiora leagueoflegends clips'];
keep.forEach(t => ok('giữ: ' + t.slice(0, 40), C.cueRelevant(t, null)));
junk.forEach(t => ok('bỏ: ' + t.slice(0, 40), !C.cueRelevant(t, null)));
// "Bao" / "Phá" đoán từ chữ thường không còn đủ để giữ bài
ok('product type "Bao" một mình không đủ giữ bài', !C.cueRelevant('Em có 2 hộp sầu riêng bao ăn, giá 150k/kg', { type: 'Bao' }));

// 2. khu vực
ok('Biên Hòa tính là vùng HCM', C.regionOf('cần bán ở Biên Hòa') === 'HCM');
ok('Dĩ An / Thuận An là HCM', C.regionOf('gdtt dĩ an') === 'HCM' && C.regionOf('thuận an bình dương') === 'HCM');
ok('Hà Nội là khu vực khác', C.regionOf('kv hà nội') === 'KHAC');
ok('Q7 là HCM', C.regionOf('gdtt q7') === 'HCM');

// 3. phân loại bình luận
const cm = (t, o) => C.classifyComment(t, o).kind;
ok('"Còn không bạn" = khách', cm('Còn không bạn') === 'MUA');
ok('"Giá sao ạ" = khách', cm('Giá sao ạ') === 'MUA');
ok('"ib mình nhé" = khách', cm('quan tâm, ib mình nhé') === 'MUA');
ok('"Em lấy ạ" = khách', cm('Em lấy ạ') === 'MUA');
ok('"bên em nhận làm tẩy" = thợ', cm('bên em có nhận làm tẩy, ib em') === 'THO');
ok('số điện thoại = thợ', cm('Liên hệ ' + demoPhone + ' nhé') === 'THO');
ok('"up" / "+1" = đẩy bài', cm('up') === 'UP' && cm('+1') === 'UP');
ok('Dealer hỏi giá vẫn là người mua, Dealer nói chuyện không rõ = thợ', cm('Còn không bạn', { tho: true }) === 'MUA' && cm('Chúc c sinh nhật vui vẻ', { tho: true }) === 'THO');
ok('dưới bài tìm mua: nêu hàng / giá = nguồn hàng', cm('có chuôi m6 3m2', { postIntent: 'MUA' }) === 'NGUON' && cm('P3 kẹp revo nha bạn', { postIntent: 'MUA' }) === 'NGUON');
ok('"lẻ bao k ạ", "Cả bộ bnhiu" = khách', cm('lẻ bao k ạ') === 'MUA' && cm('Cả bộ bnhiu sop') === 'MUA');
ok('khen ngắn = đẩy bài', cm('Wow là đẹp') === 'UP');
ok('gắn thẻ bạn = khác', cm('@Nguyễn Văn A xem này') === 'KHAC');
// v1.9.1: theo bài gốc
ok('"Theo dõi" = đẩy bài, không phải thợ', cm('Theo dõi') === 'UP');
ok('"Ib e có" = nguồn hàng', cm('Ib e có cả 2', { postIntent: 'MUA' }) === 'NGUON' && cm('Ib em có đủ', { postIntent: 'BAN' }) === 'NGUON');
ok('"ib" dưới bài BÁN = khách, dưới bài MUA = nguồn hàng', cm('ib', { postIntent: 'BAN' }) === 'MUA' && cm('ib mìh nhé', { postIntent: 'MUA' }) === 'NGUON');
ok('"Ké cần bay…" = nguồn hàng, "Ké tìm…" = khách', cm('Ké cần bay ngọn A2 giá 1đ4') === 'NGUON' && cm('Ké cần tìm ngọn A2') === 'MUA');
ok('trả giá "4tr inb m" dưới bài BÁN = khách', cm('4tr inb m', { postIntent: 'BAN' }) === 'MUA');

// 4. lưu bình luận
const db = new DB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr19-')), 't.db'));
const S = db.getSettings();
db.savePost({ id: 'p1', groupId: 'g1', link: 'https://www.facebook.com/groups/g1/posts/1/', author: 'Chủ Bài', authorId: '900', text: 'Pass ngọn Revo 12.4 radial 3m5 gdtt hcm tp hcm giá fix', images: 2, capturedAt: Date.now() }, S);
const post = db.db.prepare('SELECT id, intent, region FROM posts').get();
ok('bài mẫu: BÁN + HCM', post.intent === 'BAN' && post.region === 'HCM');
ok('bài BÁN HCM nằm trong hàng đợi đọc bình luận', db.commentQueue(5).some(x => x.id === post.id));
const r1 = db.saveComments(post.id, [
  { author: 'Khách A', authorId: '111', text: 'Còn không bạn ơi, giá sao ạ', time: '2 giờ' },
  { author: 'Thợ B', authorId: '222', text: 'Bên em nhận làm tẩy, liên hệ ' + demoPhone, time: '1 giờ' },
  { author: 'Chủ Bài', authorId: '900', text: 'còn nha', time: '1 giờ' },
  { author: 'C', authorId: '333', text: 'up', time: '5 phút' }]);
ok('lưu 3 bình luận (bỏ bình luận của chủ bài)', r1.added === 3);
ok('bài đã đọc không còn trong hàng đợi (đọc lại sau 6 giờ)', !db.commentQueue(5).some(x => x.id === post.id));
let q = db.commentQuery({ kind: 'MUA', days: 3 });
ok('tab Bình luận: 1 khách hỏi mua', q.total === 1 && q.rows[0].cAuthor === 'Khách A' && q.rows[0].product);
ok('bình luận "up" không hiện', db.commentQuery({ kind: '', days: 3 }).total === 2);
ok('bài có số bình luận 0 trên bảng tin không bị mở', (() => { db.savePost({ id: 'p0', groupId: 'g1', link: 'https://www.facebook.com/groups/g1/posts/2/', author: 'X', authorId: '901', text: 'Pass ngọn Peri Exa ren radial 4m2 gdtt hcm fix nhẹ', images: 2, cmts: 0, capturedAt: Date.now() }, S); return !db.commentQueue(9).some(x => x.id === 'p0'); })());
ok('lọc HCM giữ bài HCM', db.commentQuery({ kind: 'MUA', days: 3, region: 'HCM' }).total === 1 && db.commentQuery({ kind: 'MUA', days: 3, region: 'KHAC' }).total === 0);
db.saveComments(post.id, [{ author: 'Khách A', authorId: '111', text: 'Còn không bạn ơi, giá sao ạ', time: '2 giờ' }]);
ok('đọc lại không nhân đôi bình luận', db.commentQuery({ kind: 'MUA', days: 3 }).total === 1);
db.setCommentTho('111', 'Khách A');
ok('Dealer ẩn khỏi danh sách, giữ phân loại ban đầu', db.commentQuery({ kind: 'MUA', days: 3 }).total === 0 && db.authorList('dealer').has('111'));
db.setCommentStatus([q.rows[0].id], 'tiemnang');
ok('lưu khách: chuyển khỏi mục chưa xem', db.commentQuery({ kind: 'MUA', days: 3, includeDealer:true, status: 'tiemnang' }).total === 1);

// 5. đọc bình luận từ trang (Chrome thật, trang giả lập)
(async () => {
  let pw; try { pw = require(process.env.PW_PATH || 'playwright-core'); } catch { pw = null; }
  if (pw && require('./has-browser')()) {
    const b = await pw.chromium.launch({executablePath:process.env.LCR_CHROME}); const page = await b.newPage();
    await page.setContent(`<div role="main"><div role="article"><div dir="auto">Bài gốc: pass ngọn revo 12.4</div>
      <div role="article" aria-label="Bình luận của Nguyễn Văn An cách đây 2 giờ"><a href="https://www.facebook.com/user/12345/">Nguyễn Văn An</a><div dir="auto">Còn không bạn ơi</div><a href="#">2 giờ</a></div>
      <div role="article" aria-label="Bình luận của Trần Thợ Bida cách đây 1 giờ"><a href="https://www.facebook.com/tran.tho/">Trần Thợ Bida</a><div dir="auto">Bên em nhận làm tẩy, ib em</div><a href="#">1 giờ</a></div>
      <div role="article" aria-label="Bình luận dưới tên Trần Quốc Trung vào 2 phút trước"><a aria-hidden="true" href="/groups/1/user/100033629522511/"><svg></svg></a><a href="/groups/1/user/100033629522511/?x=1"><span dir="auto">Trần Quốc Trung</span></a><a aria-label="Thứ Hai lúc 09:58" href="https://www.facebook.com/groups/x/posts/1/?comment_id=2"><span dir="auto">2 phút</span></a><div role="button"><span dir="auto">Theo dõi</span></div><span dir="auto" lang="vi-VN"><div><div dir="auto">ib e nha</div></div></span></div>
      <div role="article" aria-label="Phản hồi bình luận của Lê Hoa"><a href="https://www.facebook.com/profile.php?id=777">Lê Hoa</a><div dir="auto">ib giá giúp mình</div></div></div></div>`);
    const list = await require('../src/comments').readComments(page, { wait: 1000 });
    ok('đọc được 4 bình luận từ trang', list.length === 4);
    const tq = list.find(x => x.authorId === '100033629522511');
    ok('trang thật: tên không dính "dưới tên", nội dung không phải nút "Theo dõi"', tq && tq.author === 'Trần Quốc Trung' && tq.text === 'ib e nha');
    ok('lấy đúng tên + mã + nội dung', list[0].author === 'Nguyễn Văn An' && list[0].authorId === '12345' && list[0].text === 'Còn không bạn ơi');
    ok('lấy được bình luận có nhãn "Phản hồi"', list.some(x => x.author === 'Lê Hoa' && x.authorId === '777'));
    await b.close();
  } else console.log('(bỏ qua phần đọc trang: không có playwright)');
  let pass = 0; for (const [n, v] of checks) { if (v) pass++; else console.log('  ✗', n); }
  console.log(`${pass}/${checks.length} kiểm tra đạt`); process.exit(pass === checks.length ? 0 : 1);
})();
