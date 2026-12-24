// Test v4.3.17: đánh STT + sắp xếp lại thư mục Kho / Đã Bán / SGC (xem trước → làm → hoàn tác), nối lại món theo STT
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr4317-'));
process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const { DB } = require('../src/db');
const D = require('../src/drive');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

const root = path.join(tmp, '03_Gay-co');
const J = (...p) => path.join(root, ...p);
const mk = (rel, files = ['IMG_1.JPG']) => { fs.mkdirSync(J(...rel.split('/')), { recursive: true }); for (const f of files) fs.writeFileSync(J(...rel.split('/'), f), 'x'); };
for (const c of ['1. Ngọn', '2. Chuôi', '3. Phá', '4. Nhảy', '5. Phá nhảy', '6. Bao']) { fs.mkdirSync(J('Kho', c), { recursive: true }); fs.mkdirSync(J('Đã Bán', c), { recursive: true }); }
mk('Kho/1. Ngọn/Ngọn Kbeta'); mk('Kho/2. Chuôi/How M6'); mk('Kho/2. Chuôi/Peri PS05 (1) + (2)', ['a.JPG', 'b.JPG']);
mk('Kho/3. Phá/Ngọn Phá BKR thay phíp'); mk('Kho/6. Bao/Roadline 2x4 30 Ani'); mk('Kho/1. Ngọn/Ngọn Lạ không có trên Notion');
mk('Kho/Linh tinh', ['IMG_6172.JPG']); fs.writeFileSync(J('Kho', '03_Gay-co.lnk'), 'x');
mk('Đã Bán/2. Chuôi/Chuôi PD05');
mk('SGC/Chuôi/Sycamore tay trơn', ['IMG_6500.jpg', 'IMG_6510.jpg']); mk('SGC/Nhảy', ['IMG_6479.jpg', 'IMG_6484.jpg']);

const db = new DB(path.join(tmp, 't.db'));
db.saveSettings({ driveRoot: root });
const items = [
  { id: 'kbeta', stt: 35, name: 'Ngọn Kbeta', status: 'Còn hàng' },
  { id: 'm6', stt: 82, name: 'Chuôi How M6 Bocote', status: 'Còn hàng' },
  { id: 'ps05', stt: 64, name: 'Peri PS05', status: 'Còn hàng' },
  { id: 'cps05', stt: 68, name: 'Chuôi Peri PS05', status: 'Còn hàng' },
  { id: 'bkr', stt: 12, name: 'Ngọn Phá BKR thay phíp', status: 'Còn hàng' },
  { id: 'ani', stt: 81, name: 'Bao Roadline 2x4 Ani', status: 'Còn hàng' },
  { id: 'pd05', stt: 63, name: 'Chuôi PD05', status: 'Đã bán' },
  { id: 'darius', stt: 87, name: 'Ngọn Darius Phan uni phá', status: 'Còn hàng' },
  { id: 'crack', stt: 90, name: 'The Crack 2025 Bạc', status: 'Còn hàng' },
  { id: 'mystery', stt: 91, name: 'Peri gì đó', status: 'Còn hàng' }];
db.upsertItems(items.map(i => ({ cost: null, price: null, url: '', ...i })), { replace: true });
ok(db.db.prepare("SELECT stt FROM items WHERE id='darius'").get().stt === 87, 'lưu STT từ Notion vào kho của app');
const dl = new D.DriveLink(db);
// Liên kết theo tên mà bản cũ đã tự nối.
for (const [id, dir] of Object.entries({ m6: 'Kho/2. Chuôi/How M6', ani: 'Kho/6. Bao/Roadline 2x4 30 Ani', bkr: 'Kho/3. Phá/Ngọn Phá BKR thay phíp', pd05: 'Đã Bán/2. Chuôi/Chuôi PD05' })) {
  db.db.prepare('INSERT INTO itemdir(itemId,dir,manual) VALUES(?,?,0)').run(id, dir);
}
dl.sync();
dl.setLink('ps05', 'Kho/2. Chuôi/Peri PS05 (1) + (2)'); dl.setLink('cps05', 'Kho/2. Chuôi/Peri PS05 (1) + (2)');
dl.setLink('kbeta', 'Kho/1. Ngọn/Ngọn Kbeta');   // nối tay
const linkOf = id => db.db.prepare('SELECT dir FROM itemdir WHERE itemId = ?').get(id)?.dir;
ok(linkOf('m6') === 'Kho/2. Chuôi/How M6' && linkOf('ani') === 'Kho/6. Bao/Roadline 2x4 30 Ani', 'trước khi xếp: giữ món ↔ thư mục tên lệch đã nối');

ok(D.catOf('Ngọn Darius Phan uni phá') === 'pha' && D.catOf('Chuôi phá bk4 SW') === 'pha' && D.catOf('Ngọn Phá BKR') === 'pha', 'ngọn phá / chuôi phá → Phá (Long chốt)');
ok(D.catOf('Phá nhảy Khỉ Trắng') === 'pha nhay' && D.catOf('The Crack 2025 Bạc') === 'pha' && D.catOf('Nguyên bộ Peri') === 'nguyen bo' && D.catOf('Peri gì đó') === '', 'Phá nhảy / tên hãng phá / Nguyên bộ / không đoán bừa');

const plan = dl.reorgPlan();
const to = from => plan.ops.find(o => o.from === from)?.to;
ok(to('Kho/1. Ngọn/Ngọn Kbeta') === 'Kho/1. Ngọn/035 Ngọn Kbeta', 'thêm STT 3 số vào đầu tên');
ok(to('Kho/2. Chuôi/How M6') === 'Kho/2. Chuôi/082 Chuôi How M6 Bocote', 'tên thư mục lệch → đổi theo tên Notion + STT');
ok(to('Kho/2. Chuôi/Peri PS05 (1) + (2)') === 'Kho/7. Nguyên bộ/064 Peri PS05 (1) + (2)', 'thư mục dùng chung cho cây bán nguyên bộ → 7. Nguyên bộ, STT nhỏ nhất');
ok(to('Kho/3. Phá/Ngọn Phá BKR thay phíp') === 'Kho/3. Phá/012 Ngọn Phá BKR thay phíp', 'ngọn phá vẫn ở Phá');
ok(to('Đã Bán/2. Chuôi/Chuôi PD05') === 'Đã Bán/2. Chuôi/063 Chuôi PD05', 'Đã Bán cũng đánh số');
ok(plan.ops.some(o => o.op === 'mkdir' && o.to === 'Kho/7. Nguyên bộ') && plan.ops.some(o => o.op === 'mkdir' && o.to === 'Đã Bán/7. Nguyên bộ'), 'tạo 7. Nguyên bộ cho Kho và Đã Bán');
ok(plan.ops.some(o => o.op === 'mkdir' && o.to === 'Kho/3. Phá/087 Ngọn Darius Phan uni phá') && plan.ops.some(o => o.op === 'mkdir' && o.to === 'Kho/3. Phá/090 The Crack 2025 Bạc'), 'món còn hàng chưa có thư mục → tạo sẵn đúng loại, có số');
ok(plan.notes.some(n => /Peri gì đó/.test(n.text)) && plan.notes.some(n => /Ngọn Lạ/.test(n.text)), 'không đoán được loại / thư mục lạ → để nguyên và báo');
ok(to('SGC/Chuôi') === 'SGC/2. Chuôi' && to('SGC/2. Chuôi/Sycamore tay trơn') === 'SGC/2. Chuôi/K01 Sycamore tay trơn', 'SGC: đánh số loại + K01');
ok(plan.ops.some(o => o.op === 'mkdir' && /^SGC\/4\. Nhảy\/K0\d Nhảy ký gửi$/.test(o.to)) && plan.ops.filter(o => o.file).length === 2, 'SGC: ảnh để thẳng trong thư mục loại → gom vào thư mục con');
ok(!plan.ops.some(o => /Linh tinh|\.lnk/.test(o.from || o.to || '')), 'không đụng Linh tinh và file lạ');

const before = fs.readdirSync(root, { recursive: true }).filter(f => /\.(jpe?g)$/i.test(f)).length;
const r = dl.reorgApply(path.join(tmp, 'data'));
ok(!r.error && r.done === r.total && r.total > 0, `làm hết ${r.done}/${r.total} thao tác`);
const after = fs.readdirSync(root, { recursive: true }).filter(f => /\.(jpe?g)$/i.test(f)).length;
ok(after === before, `không mất ảnh nào (${before} → ${after})`);
ok(fs.existsSync(J('Kho', '7. Nguyên bộ', '064 Peri PS05 (1) + (2)', 'a.JPG')) && fs.existsSync(J('SGC', '4. Nhảy')) && fs.readdirSync(J('SGC', '4. Nhảy')).every(n => !/\.jpg$/i.test(n)), 'thư mục và ảnh nằm đúng chỗ mới');
ok(linkOf('kbeta') === 'Kho/1. Ngọn/035 Ngọn Kbeta' && linkOf('ps05') === 'Kho/7. Nguyên bộ/064 Peri PS05 (1) + (2)' && linkOf('cps05') === linkOf('ps05'), 'nối tay đi theo thư mục mới');
ok(linkOf('m6') === 'Kho/2. Chuôi/082 Chuôi How M6 Bocote' && linkOf('darius') === 'Kho/3. Phá/087 Ngọn Darius Phan uni phá' && linkOf('pd05') === 'Đã Bán/2. Chuôi/063 Chuôi PD05', 'mọi món nối đúng thư mục mới (kể cả thư mục vừa tạo)');
ok(dl.reorgPlan().ops.length === 0, 'chạy lại: không còn gì cần xếp');

// đổi tên tay về kiểu cũ ngoài app (STT sai món) → không nối nhầm
fs.mkdirSync(J('Kho', '1. Ngọn', '012 Ngọn Kbeta'));
dl.sync();
ok(linkOf('kbeta') === 'Kho/1. Ngọn/035 Ngọn Kbeta', 'thư mục mang STT của món khác không cướp được món');
fs.rmdirSync(J('Kho', '1. Ngọn', '012 Ngọn Kbeta')); dl.sync();

// món mới: tên có STT ngay khi tạo
db.upsertItems([...items, { id: 'new', stt: 92, name: 'Chuôi Mezz WD700', status: 'Còn hàng' }].map(i => ({ cost: null, price: null, url: '', ...i })), { replace: true });
const c = dl.createFor('new');
ok(c.dir === 'Kho/2. Chuôi/092 Chuôi Mezz WD700', 'món mới tự tạo thư mục có STT: ' + c.dir);
fs.rmdirSync(J('Kho', '2. Chuôi', '092 Chuôi Mezz WD700')); dl.sync();

const u = dl.reorgUndo(path.join(tmp, 'data'), r.log);
ok(!u.error && u.undone === r.done, `hoàn tác ${u.undone}/${u.total}`);
ok(fs.existsSync(J('Kho', '2. Chuôi', 'How M6', 'IMG_1.JPG')) && fs.existsSync(J('SGC', 'Nhảy', 'IMG_6479.jpg')) && fs.existsSync(J('SGC', 'Chuôi', 'Sycamore tay trơn')), 'hoàn tác: tên và ảnh về như cũ');
ok(linkOf('kbeta') === 'Kho/1. Ngọn/Ngọn Kbeta' && linkOf('ps05') === 'Kho/2. Chuôi/Peri PS05 (1) + (2)', 'hoàn tác: nối món cũng về như cũ');
ok(!fs.existsSync(J('Kho', '7. Nguyên bộ')), 'hoàn tác: xoá thư mục vừa tạo khi còn trống');

console.log(`\nv4.3.17 sắp xếp thư mục: ${pass}/${pass + fail} đạt`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
process.exit(fail ? 1 : 0);
