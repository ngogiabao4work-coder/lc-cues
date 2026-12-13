// Test v4.3.14: món MỚI trên Notion → tự tạo thư mục Kho/<loại>/<tên món> trên Drive và nối luôn
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr4314-'));
process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const { DB } = require('../src/db');
const D = require('../src/drive');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

const root = path.join(tmp, '03_Gay-co');
const mk = rel => fs.mkdirSync(path.join(root, ...rel.split('/')), { recursive: true });
mk('Kho/1. Ngọn/Ngọn Revo 12.4'); mk('Kho/2. Chuôi'); mk('Kho/3. Phá'); mk('Kho/5. Phá nhảy'); mk('Kho/6. Bao'); mk('Đã Bán/1. Ngọn');
const exists = rel => fs.existsSync(path.join(root, ...rel.split('/')));

const db = new DB(path.join(tmp, 't.db'));
db.saveSettings({ driveRoot: root });
const base = [{ id: 'old1', name: 'Ngọn Revo 12.4', status: 'Còn hàng' }, { id: 'old2', name: 'Chuôi Cũ Không Thư Mục', status: 'Còn hàng' }];
const put = list => db.upsertItems(list.map(i => ({ cost: null, price: null, url: '', ...i })), { replace: true });
put(base);
const dl = new D.DriveLink(db); dl.sync();
const T0 = Date.now();

ok(dl.autoCreate(T0) === 0 && !exists('Kho/2. Chuôi/Chuôi Cũ Không Thư Mục'), 'lần đầu: chỉ ghi nhận món cũ, không tạo bù thư mục cho món cũ');

const now = [...base,
  { id: 'n1', name: 'Ngọn Phá BKR thay phíp', status: 'Còn hàng' },
  { id: 'n2', name: 'Chuôi Peri PS04: Keng?', status: 'Còn hàng' },
  { id: 'n3', name: 'Phá nhảy Mezz', status: 'Còn hàng' },
  { id: 'n4', name: 'Cây Mit full set', status: 'Còn hàng' },
  { id: 'n5', name: 'Bao Peri 2x4', status: 'Đã bán' }];
put(now); dl.sync();
dl.autoCreate(T0 + 1000);
ok(!exists('Kho/3. Phá/Ngọn Phá BKR thay phíp'), 'món vừa thấy: chờ tên đứng yên, chưa tạo ngay (đang gõ dở trên Notion)');

put(now.map(i => i.id === 'n3' ? { ...i, name: 'Phá nhảy Mezz Power Break' } : i)); dl.sync();
const made = dl.autoCreate(T0 + 4 * 60e3);
ok(exists('Kho/3. Phá/Ngọn Phá BKR thay phíp'), 'Ngọn phá… → tạo trong "3. Phá" (Long chốt 11/12)');
ok(exists('Kho/2. Chuôi/Chuôi Peri PS04 Keng'), 'tên có ký tự Windows cấm (: ?) → bỏ ký tự, vẫn tạo được');
ok(!exists('Kho/5. Phá nhảy/Phá nhảy Mezz Power Break') && !exists('Kho/5. Phá nhảy/Phá nhảy Mezz'), 'vừa đổi tên → chờ thêm, không tạo theo tên cũ');
ok(!fs.readdirSync(path.join(root, 'Kho')).some(n => /Mit/.test(n)) && db.db.prepare("SELECT state FROM drive_auto WHERE itemId='n4'").get().state === 'need_cat', 'không đoán được loại → không tạo, đánh dấu cần chọn loại');
ok(!exists('Kho/6. Bao/Bao Peri 2x4'), 'món tạo ra đã ở trạng thái Đã bán → không tạo trong Kho');
ok(made === 2, 'đếm đúng số thư mục vừa tạo: ' + made);
const lk = db.db.prepare("SELECT dir, manual FROM itemdir WHERE itemId='n1'").get();
ok(lk && lk.dir === 'Kho/3. Phá/Ngọn Phá BKR thay phíp' && lk.manual === 1, 'thư mục vừa tạo được nối chắc với món');

dl.autoCreate(T0 + 8 * 60e3);
ok(exists('Kho/5. Phá nhảy/Phá nhảy Mezz Power Break'), 'tên đứng yên đủ lâu → tạo theo tên mới (loại 2 chữ "Phá nhảy")');

const r = dl.createFor('n4', '6. Bao');
ok(r.ok && exists('Kho/6. Bao/Cây Mit full set'), 'em chọn loại → tạo đúng chỗ');
const r2 = dl.createFor('n4');
ok(r2.needCat || (r2.ok && !r2.created), 'bấm lại → không tạo trùng');
let e1 = ''; try { dl.createFor('n5'); } catch (e) { e1 = e.message; } ok(/đã bán/i.test(e1), 'món đã bán: chặn tạo trong Kho');
ok(dl.createFor('n1').created === false, 'thư mục có sẵn → chỉ nối, không tạo lại');

const before = fs.readdirSync(path.join(root, 'Kho', '3. Phá')).length;
put(now.map(i => i.id === 'n1' ? { ...i, name: 'Ngọn Phá BKR đổi tên' } : i)); dl.sync(); dl.autoCreate(T0 + 20 * 60e3); dl.autoCreate(T0 + 30 * 60e3);
ok(fs.readdirSync(path.join(root, 'Kho', '1. Ngọn')).length === before && exists('Kho/3. Phá/Ngọn Phá BKR thay phíp'), 'đổi tên món trên Notion sau này → không tạo thêm, không đổi tên / xoá thư mục cũ');

db.saveSettings({ driveAutoCreate: false });
put([...now, { id: 'n6', name: 'Ngọn Tắt Tính Năng', status: 'Còn hàng' }]); dl.sync(); dl.autoCreate(T0 + 40 * 60e3); dl.autoCreate(T0 + 50 * 60e3);
ok(!exists('Kho/1. Ngọn/Ngọn Tắt Tính Năng'), 'tắt tính năng → không tạo');
ok(D.safeName('a/b\\c:d*e?f"g<h>i|j. ') === 'a b c d e f g h i j', 'safeName bỏ ký tự cấm và dấu chấm cuối');

console.log(`\nv4.3.14 tự tạo thư mục: ${pass}/${pass + fail} đạt`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
process.exit(fail ? 1 : 0);
