'use strict';
// Đọc bài Facebook: giá, ý mua bán, đã bán, bài sửa, bài đăng lại, ghép link, nhóm không đọc được. Mọi tên và số đều bịa.
const assert = require('node:assert/strict'), { test, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-reading-'));
const { DB } = require('../src/db'), C = require('../src/core');
const { salePrice, budget } = require('../src/price-text');
const Refresh = require('../src/post-refresh'), Skip = require('../src/scan-skip');
const { newBuyersText } = require('../src/comment-replies'), Match = require('../src/needs-match');
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
const HOUR = 3600e3, DAY = 24 * HOUR;

test('Giá bán: tách tiền cọc, ship, giá mới, quà tặng, số điện thoại, đường kính và chữ "cũ"', () => {
  for (const [text, want] of [
    ['Pass chuôi giá 3,500k gdtt', 3.5e6], ['Pass ngọn giá 3500 gdtt', 3.5e6], ['Pass chuôi 3tr500 ship cod', 3.5e6], ['Pass ngọn giá 3 củ rưỡi', 3.5e6], ['Pass chuôi 7đ5 bao test', 7.5e6],
    ['Mua mới 12tr, nay pass lại 8tr', 8e6], ['Cọc 1tr giữ cây, giá 9tr', 9e6], ['Bán ngọn 5tr, kèm nối 1tr2', 5e6], ['Bán gậy 28tr, tặng bao 3x5 trị giá 1tr5', 28e6], ['Bao 3x5 800k ship 30k', 8e5],
    ['Pass ngọn Predator 314 cũ, ib giá', null], ['Pass gậy phá BK3 cũ giá 4tr', 4e6], ['Bán ngọn 12.4 zin, lh 098.' + '765.4321', null], ['Bán gậy nhảy dài 1m05 nặng 9oz giá 2tr', 2e6],
    ['1. Revo 12.4 - 6tr\n2. Chuôi P3 - 14tr', 6e6], ['ngon ps05 cu gia 4cu', 4e6], ['2tr hơn', null], ['pass 5tr 1 ngọn', 5e6]
  ]) assert.equal(salePrice(text).value, want, text);
  for (const [text, want] of [['tài chính 4', 4e6], ['7 xị', 7e5], ['1 củ rưỡi tìm ngọn', 1.5e6], ['tầm 1tr5-2tr', 2e6], ['Tìm mua BK Rush, có bán lại cây BK3 4tr', null], ['cần tìm ngọn 12.4', null]]) assert.equal(budget(text), want, text);
});

test('Người mua nói hạng H, hỏi "ai cần bán" vẫn là người mua; bài tổ chức giải vẫn bị loại', () => {
  const read = t => C.classify(t, 0, { brand: 'Predator', model: '', type: '' });
  for (const t of ['Em đánh hạng H, cần mua cơ phá tầm 4tr', 'Rank I cần tìm ngọn Revo 12.4 hcm', 'Cần tìm chuôi để đi giải đấu sắp tới, tầm 14tr', 'Ai cần bán ngọn Revo 12.4 ib em mua',
    'Bác nào cần bán chuôi P3 thì ib em nhé', 'Ae bán lại em cây phá tầm 3tr với', 'Có bác nào bán ngọn Cynergy 12.5 không', 'Cần ngọn Revo 12.4 hcm']) assert.equal(read(t).intent, 'MUA', t);
  for (const t of ['Pass lại em Revo 12.4 giá 7tr', 'Ai mua ngọn Revo 12.4 không, 7tr', 'Cần tiền nên bán lại em nó 7tr', 'Pass ngọn mới đánh 1 giải đấu, giá 7tr', 'Chuôi hoạ tiết hoa hồng, giá 12tr, pass']) assert.equal(read(t).intent, 'BAN', t);
  for (const t of ['Giải đấu 9 bi hạng H tại CLB Mẫu, lệ phí 300k, cơ cấu giải thưởng 1 cây Predator', 'Giải 9 bi rank H-I, còn slot, vào bán kết nhận quà']) {
    const c = read(t); assert.equal(c.off, 'giai', t); assert.equal(c.event, true, t);
  }
  assert.equal(read('Đã tìm được cây P3 rồi ạ, cảm ơn anh em').intent, 'KHAC');
});

test('Đã bán: nhận "chốt rồi", "hết hàng"; không nhầm "đã bán 100 cây", "kẻo hết hàng", "còn ngọn"', () => {
  const sold = t => C.classify(t, 2, null).sold;
  for (const t of ['ĐÃ BÁN. Ngọn Revo 7tr', 'Chốt rồi nha ae, ngọn Revo 7tr', 'Hết hàng ạ. Pass ngọn 7tr', 'Sold out ngọn Revo', 'da ban ngon revo 7tr', 'Em đã bán cây này']) assert.equal(sold(t), true, t);
  for (const t of ['Pass ngọn 7tr, chưa bán', 'Đã bán 100 cây uy tín, pass ngọn 5tr', 'Pass ngọn 7tr, nhanh kẻo hết hàng', 'Đã bán chuôi, còn ngọn 6tr', 'Bán ngọn Revo 7tr']) assert.equal(sold(t), false, t);
});

const G = 'https://www.facebook.com/groups/';
function store(t) {
  const db = new DB(':memory:'); t.after(() => db.db.close());
  db.importGroups([{ id: '500500', name: 'Nhóm A', url: G + '500500' }, { id: '600600', name: 'Nhóm B', url: G + '600600' }]);
  const save = (id, gid, authorId, text, o = {}) => db.savePost({ id: gid + '_' + id, link: G + gid + '/posts/' + id + '/', linkHow: 'link', groupId: gid, author: 'Người ' + authorId, authorId, text, images: 1,
    capturedAt: Date.now(), postedApprox: Date.now() - (o.age || 0), origin: 'nhom', ...o }, db.getSettings());
  return { db, save, get: id => db.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) };
}

test('Bài sửa thành ĐÃ BÁN thì kho cập nhật; bài mới thấy phần đầu thì giữ chữ cũ; nhãn em sửa không bị đổi', t => {
  const { db, save, get } = store(t);
  const text = 'Bán ngọn Revo 12.9 giá 7tr, còn 98%, bao test thoải mái cho anh em ở HCM, giao dịch trực tiếp';
  save('1111111', '500500', '100001', text);
  assert.deepEqual([get('500500_1111111').sold, get('500500_1111111').price], [0, 7e6]);
  assert.equal(save('1111111', '500500', '100001', text.slice(0, 70) + ' Xem thêm', { cut: true }), 'known');
  assert.equal(get('500500_1111111').text, text);
  save('1111111', '500500', '100001', 'ĐÃ BÁN. ' + text.replace('7tr', '6tr5'));
  assert.deepEqual([get('500500_1111111').sold, get('500500_1111111').price], [1, 6.5e6]);
  save('2222222', '500500', '100002', 'Bán chuôi Mezz giá 9tr');
  db.setLabel('500500_2222222', 'MUA');
  save('2222222', '500500', '100002', 'Bán chuôi Mezz giá 8tr nhé anh em');
  assert.deepEqual([get('500500_2222222').intent, get('500500_2222222').price], ['MUA', 8e6]);
});

test('Đăng lại món cũ: mở bài mới, theo ngày mới, giữ ngày đầu; người khác chép lời thì không đổi', t => {
  const { save, get } = store(t);
  const text = 'Em cần tìm ngọn Revo 12.4 radial, tầm 6tr, ưu tiên HCM gặp trực tiếp';
  save('3333333', '500500', '100003', text, { age: 5 * DAY });
  const first = get('500500_3333333').postedApprox;
  assert.equal(save('4444444', '600600', '100003', text, { age: HOUR }), 'dup');
  const now = get('500500_3333333');
  assert.match(now.link, /600600\/posts\/4444444/); assert.equal(now.groupName, 'Nhóm B'); assert.equal(now.firstPosted, first); assert.ok(now.postedApprox > first + 4 * DAY);
  save('5555555', '500500', '100009', text, { age: 0 });
  assert.match(get('500500_3333333').link, /4444444/);
});

test('Bản đầu thiếu link thì mượn link của bản sao', t => {
  const { save, get } = store(t);
  const text = 'Cần tìm chuôi Predator P3 đen, tầm 14tr, ở HCM càng tốt ạ';
  save('6666666', '500500', '100004', text, { link: '', id: 'h_mau', age: HOUR });
  save('6666666', '500500', '100004', text, { age: HOUR });
  assert.match(get('h_mau').link, /6666666/);
});

test('Chỉ tự chặn người đăng giải, không đè danh sách tin cậy; đọc lại bài cũ thì gỡ người bị chặn oan', async t => {
  const { db, save, get } = store(t);
  const list = id => db.db.prepare('SELECT list FROM authors WHERE akey LIKE ?').get('%' + id)?.list || '';
  save('7000001', '500500', '100010', 'Em đánh hạng H, cần mua cơ phá tầm 4tr hcm');
  assert.equal(list('100010'), ''); assert.equal(get('500500_7000001').intent, 'MUA');
  const event = 'Giải đấu 9 bi hạng H tại CLB Mẫu, lệ phí 300k, cơ cấu giải thưởng 1 cây Predator';
  save('7000002', '500500', '100011', event); assert.equal(list('100011'), 'black');
  save('7000003', '500500', '100012', 'Bán ngọn Mezz 4tr'); const key = get('500500_7000003').akey;
  db.setAuthor(key, 'white', 'Quen'); save('7000004', '500500', '100012', event); assert.equal(list('100012'), 'white');
  // Kho cũ: người mua bị chặn nhầm, giá đọc sai.
  db.setAuthor(get('500500_7000001').akey, 'black', 'Oan', 'Đăng giải đấu');
  db.db.exec("UPDATE posts SET intent = 'OFF', off = 'blacklist', price = 1 WHERE id = '500500_7000001'");
  db.saveSettings({ readRules: 0, cleanDays: 30 });
  const r = await Refresh.reread(db);
  assert.equal(r.freed, 1); assert.equal(list('100010'), ''); assert.equal(list('100011'), 'black');
  assert.deepEqual([get('500500_7000001').intent, get('500500_7000001').price], ['MUA', 4e6]);
  assert.equal(db.getSettings().cleanDays, 7);
  assert.equal(await Refresh.reread(db), null);
});

test('Hai bài mở đầu giống nhau không lấy nhầm link và người đăng', () => {
  const index = new C.StoryIndex(), say = (postId, groupId, authorId, text) => ({ postId, groupId, authorId, author: '', text, key: C.textKey(text), url: G + groupId + '/posts/' + postId, createdAt: 1 });
  const head = 'Em cần tìm ngọn Revo 12.4 radial ae nào có để lại cho em với, ';
  index.add([say('1', '500500', '1005', head + 'tầm 6tr hcm'), say('2', '600600', '1006', head + 'ngân sách 7tr Hà Nội')]);
  assert.equal(index.match(head + 'ngân sách 7tr Hà Nội 🙏').postId, '2');
  assert.equal(index.match(head + 'tầm 5tr Đà Nẵng'), null);
  assert.equal(index.match(head + 'tầm 6tr hcm', { groupId: '600600' }), null);
  const same = 'Pass ngọn Revo 12.4 radial giá 7tr bao test hcm';
  index.add([say('3', '500500', '1007', same), say('4', '500500', '1008', same)]);
  assert.equal(index.match(same), null);
  assert.equal(index.match(same, { authorId: '1008' }).postId, '4');
  const long = 'Pass chuôi Predator P3 đen còn 98 phần trăm, đủ hộp, đủ phụ kiện, bao kiểm tra tại chỗ, gặp ở HCM hoặc gửi cho anh em ở xa';
  index.add([say('5', '500500', '1009', long)]);
  assert.equal(index.match(long.slice(0, 90) + '… Xem thêm').postId, '5');
});

test('Acc vào nhóm nào cũng 0 bài thì không bỏ nhóm nào; một nhóm riêng lẻ thì bỏ 7 ngày', () => {
  const db = new DB(':memory:'), now = Date.now();
  db.importGroups(Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, name: 'Nhóm ' + i, url: G + 'n' + i })));
  let last = '';
  for (let round = 0; round < 4; round++) for (let i = 0; i < 12; i++) last = Skip.noteRead(db, 'a1', 'n' + i, '', 0, now + round * HOUR + i * 60e3);
  assert.equal(last, 'blind'); assert.equal(Skip.skippedGroups(db, 'a1', now + 5 * HOUR).size, 0);
  for (let round = 0; round < 3; round++) { Skip.noteRead(db, 'a2', 'n1', '', 9, now + round * HOUR); last = Skip.noteRead(db, 'a2', 'n0', '', 0, now + round * HOUR + 60e3); }
  assert.equal(last, 'skip'); assert.deepEqual([...Skip.skippedGroups(db, 'a2', now + DAY)], ['n0']);
  const only = Skip.usable(db, 'a2', [{ id: 'n0' }], now + DAY);
  assert.deepEqual([only.retried, only.skip.size], [1, 0]);
  db.db.close();
});

test('Báo đủ số khách hỏi trong một lượt; carbon Revo, Cynergy trong kho không cần ghi chữ carbon', () => {
  assert.equal(newBuyersText([], 'P3', 'Nhóm A'), null);
  const one = newBuyersText([{ author: 'An', authorId: '1', text: 'giá sao' }], 'P3', 'Nhóm A');
  assert.equal(one.title, '💬 Khách hỏi: P3'); assert.equal(one.body, 'An: giá sao · Nhóm A');
  const many = newBuyersText([{ author: 'An', authorId: '1', text: 'giá sao' }, { author: 'Bình', authorId: '2', text: 'còn không' }, { author: 'An', authorId: '1', text: 'ship không' }], 'P3', 'Nhóm A');
  assert.equal(many.title, '💬 2 khách hỏi: P3'); assert.equal(many.body, 'Bình: còn không\nAn: ship không');
  const dict = C.compileTaxonomy(require('../src/taxonomy.default.json'));
  const want = Match.wanted(Match.guess({ id: 'x', text: 'Cần tìm ngọn Revo 12.4 tầm 8tr hcm', author: 'An', authorId: '1' }, dict));
  assert.equal(want.carbon, true);
  assert.equal(Match.rank(want, Match.product('Ngọn Revo 12.4 Radial', dict), 7e6), 'A');
});
