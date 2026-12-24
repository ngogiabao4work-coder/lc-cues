// Test v3.7: thư mục ảnh Drive ↔ Notion (quét, nối tên, cảnh báo lệch, chọn tay, tin thư mục khi đăng, chặn đường dẫn ảnh, ghi Ngày đăng)
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path'), https = require('https');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr37-'));
process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const { DB } = require('../src/db');
const D = require('../src/drive');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

const root = path.join(tmp, '03_Gay-co');
const mk = (rel, n = 0, extra = []) => { const p = path.join(root, ...rel.split('/')); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'desktop.ini'), '');
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(p, `IMG_${4000 + i}.JPG`), Buffer.from([0xff, 0xd8, 0xff])); for (const f of extra) fs.writeFileSync(path.join(p, f), ''); };
mk('Kho/1. Ngọn/Ngọn Revo 12.4 Radial', 5);
mk('Kho/1. Ngọn/Ngọn Dvlm CLS cũ', 2); mk('Kho/1. Ngọn/Ngọn DVLM CLS mới', 3);
mk('Kho/1. Ngọn/Ngọn P20s', 0); mk('Kho/1. Ngọn/Ngọn Cyn 12.5 Radial cũ tẩy zan', 2, ['IMG_4918.MOV']);
mk('Kho/2. Chuôi/Peri PS05 (1) + (2)', 4); mk('Kho/2. Chuôi/How M6', 3);
mk('Kho/6. Bao/Bao Peri', 1, ['IMG_9.HEIC']);
mk('Kho/5. Phá nhảy/Phá nhảy Khỉ Trắng', 4);
mk('Đã Bán/2. Chuôi/Chuôi PD05', 2, ['IMG_4000.HEIC']);
mk('Đã Bán/1. Ngọn/Ngọn Kbeta', 3);
fs.mkdirSync(path.join(root, 'File để Edit'), { recursive: true }); fs.writeFileSync(path.join(root, 'secret.txt'), 'x');

const items = [
  { id: 'a1', name: 'Ngọn Revo 12.4 Radial', status: 'Còn hàng', price: 10500000 },
  { id: 'a2', name: 'Ngọn Dvlm CLS cũ', status: 'Còn hàng' }, { id: 'a3', name: 'Ngọn DVLM CLS mới', status: 'Còn hàng' },
  { id: 'a4', name: 'Ngọn P20s tẩy How', status: 'Còn hàng' },
  { id: 'a5', name: 'Chuôi Peri PS05', status: 'Còn hàng' }, { id: 'a6', name: 'Peri PS05 (1) – ngọn P20S Pilot', status: 'Còn hàng' },
  { id: 'a7', name: 'Bao Peri', status: 'Còn hàng' },
  { id: 'a8', name: 'Phá nhảy Khỉ Trắng', status: 'Đã bán' },
  { id: 'a9', name: 'Ngọn Kbeta', status: 'Còn hàng' },
  { id: 'b1', name: 'Ngọn Cyn 12.5 full nhám 1 vết', status: 'Còn hàng' },
  { id: 'b2', name: 'Chuôi PD05', status: 'Đã bán' }, { id: 'b3', name: 'Peri PS05 ', status: 'Đã bán' }
];

console.log('Quét thư mục');
const fl = D.scan(root);
const by = Object.fromEntries(fl.map(f => [f.name, f]));
ok(fl.length === 11, 'đủ 11 thư mục món (bỏ File để Edit, file lẻ): ' + fl.length);
ok(by['Ngọn Revo 12.4 Radial'].photos.length === 5 && by['Ngọn Revo 12.4 Radial'].where === 'kho' && by['Ngọn Revo 12.4 Radial'].cat === 'ngon', 'ảnh, Kho, loại ngọn');
ok(by['Ngọn Cyn 12.5 Radial cũ tẩy zan'].photos.length === 2 && by['Ngọn Cyn 12.5 Radial cũ tẩy zan'].videos === 1, 'bỏ video MOV khỏi ảnh');
ok(by['Bao Peri'].heic === 1 && by['Chuôi PD05'].heic === 0 && by['Chuôi PD05'].where === 'ban', 'đếm HEIC (bỏ HEIC đã có bản JPG); thư mục Đã Bán');
ok(by['Phá nhảy Khỉ Trắng'].cat === 'pha nhay', 'loại phá nhảy');
let err = ''; try { D.scan(path.join(tmp, 'khongco')); } catch (e) { err = e.message; } ok(/Google Drive/.test(err), 'thư mục không có → báo dễ hiểu');

console.log('Nối tên');
const fresh = D.link(items, fl);
ok(![...fresh.values()].some(l => l.dir), 'thư mục không mang STT: chỉ giống tên thì không tự nối');
{
  const twin = [{ id: 'x', name: 'Ngọn Mẫu', stt: 12, status: 'Còn hàng' }, { id: 'y', name: 'Ngọn Mẫu', stt: 30, status: 'Còn hàng' }];
  const dir = (name, where = 'kho') => ({ dir: `Kho/1. Ngọn/${name}`, name, catName: '1. Ngọn', cat: 'ngon', where, photos: ['a.jpg'], heic: 0, videos: 0 });
  const both = [dir('030 Ngọn Mẫu'), dir('012 Ngọn Mẫu')], links = D.link(twin, both);
  ok(links.get('x').dir.includes('012') && links.get('y').dir.includes('030'), 'hai cây trùng tên: đúng STT nào thư mục nấy');
  ok(!D.link(twin, [both[0]]).get('x').dir, 'thư mục mang số cây khác thì không lấy');
  const plain = [dir('Ngọn Mẫu')], none = D.link([twin[0]], plain);
  ok(!none.get('x').dir && D.report([twin[0]], plain, none).warns.some(w => w.kind === 'nodir' && w.suggest === plain[0].dir), 'trùng tên không số: gợi ý, không tự nối');
}
// Bản cũ đã tự nối theo tên thì giữ nguyên các món đang chạy.
const before = new Map(Object.entries({ a1: 'Kho/1. Ngọn/Ngọn Revo 12.4 Radial', a2: 'Kho/1. Ngọn/Ngọn Dvlm CLS cũ', a3: 'Kho/1. Ngọn/Ngọn DVLM CLS mới',
  a4: 'Kho/1. Ngọn/Ngọn P20s', a5: 'Kho/2. Chuôi/Peri PS05 (1) + (2)', a6: 'Kho/2. Chuôi/Peri PS05 (1) + (2)', a7: 'Kho/6. Bao/Bao Peri',
  a8: 'Kho/5. Phá nhảy/Phá nhảy Khỉ Trắng', a9: 'Kho/1. Ngọn/Ngọn Kbeta', b2: 'Đã Bán/2. Chuôi/Chuôi PD05', b3: 'Kho/2. Chuôi/Peri PS05 (1) + (2)' }));
const L = D.link(items, fl, new Map(), before);
const dirOf = id => (L.get(id).dir || '').split('/').pop();
ok(dirOf('a1') === 'Ngọn Revo 12.4 Radial', 'trùng tên');
ok(dirOf('a2') === 'Ngọn Dvlm CLS cũ' && dirOf('a3') === 'Ngọn DVLM CLS mới', 'cũ / mới không bị tráo');
ok(dirOf('a4') === 'Ngọn P20s', 'tên Notion dài hơn tên thư mục');
ok(dirOf('a5') === 'Peri PS05 (1) + (2)' && dirOf('a6') === 'Peri PS05 (1) + (2)' && L.get('a6').shared, '2 món dùng chung thư mục PS05');
ok(dirOf('a7') === 'Bao Peri', 'Bao Peri không nhầm sang chuôi Peri');
ok(dirOf('b1') === '', 'Cyn 12.5 full nhám: không nối bừa');
ok(D.score('Bao Peri', by['Peri PS05 (1) + (2)']) === 0, 'khác loại → 0 điểm');

console.log('Cảnh báo lệch (tin thư mục)');
const R = D.report(items, fl, L);
const row = id => R.rows.find(r => r.id === id); const W = k => R.warns.filter(w => w.kind === k);
ok(row('a9').sold && W('notion').some(w => w.itemId === 'a9'), 'thư mục ở Đã Bán, Notion còn hàng → coi đã bán + báo sửa Notion');
ok(W('move').some(w => w.itemId === 'a8'), 'Notion đã bán, thư mục còn trong Kho → nhắc chuyển thư mục');
ok(!W('move').some(w => w.itemId === 'b3'), 'PS05 đã bán dùng chung thư mục với món còn hàng → không nhắc chuyển');
ok(W('nodir').some(w => w.itemId === 'b1'), 'món còn hàng chưa có thư mục');
ok(W('nophoto').some(w => w.itemId === 'a4'), 'thư mục trống ảnh');
ok(W('orphan').some(w => /How M6/.test(w.text)), 'thư mục trong Kho chưa có trên Notion');
ok(!row('a1').sold && row('a1').photos.length === 5, 'món bình thường: còn hàng, 5 ảnh');

console.log('Đường dẫn ảnh an toàn');
ok(D.photoPath(root, 'Kho/1. Ngọn/Ngọn Revo 12.4 Radial', 'IMG_4000.JPG').endsWith('IMG_4000.JPG'), 'ảnh hợp lệ');
let bad = 0; for (const [d, f] of [['..', 'x.jpg'], ['Kho/../..', 'a.jpg'], ['Kho', '../../secret.txt'], ['', 'secret.txt']]) { try { const p = D.photoPath(root, d, f); if (!p.startsWith(root + path.sep) || !/\.jpe?g$/i.test(p)) bad++; } catch { } }
ok(bad === 0, 'không đọc được file ngoài thư mục gốc / không phải ảnh');

console.log('Lưu DB + chọn tay + đăng bài tin thư mục');
const db = new DB(path.join(tmp, 't.db'));
db.saveSettings({ driveRoot: root });
db.upsertItems(items.map(i => ({ cost: null, price: null, url: '', ...i })), { replace: true });
const dl = new D.DriveLink(db);
for (const [id, dir] of before) db.db.prepare('INSERT INTO itemdir(itemId,dir,manual) VALUES(?,?,0)').run(id, dir);
ok(dl.sync() === 11 && db.getSettings().driveScanAt > 0, 'quét + lưu');
ok(dl.photosOf('a1').photos.length === 5, 'ảnh của món');
ok(dl.dirSold('a9') && !dl.dirSold('a1'), 'dirSold theo thư mục');
dl.setLink('b1', 'Kho/1. Ngọn/Ngọn Cyn 12.5 Radial cũ tẩy zan'); dl.sync();
let st = dl.state(); ok(st.rows.find(r => r.id === 'b1').manual && st.rows.find(r => r.id === 'b1').dir.endsWith('tẩy zan'), 'chọn tay được nhớ sau khi quét lại');
ok(!st.warns.some(w => w.itemId === 'b1' && w.kind === 'nodir'), 'hết cảnh báo chưa có thư mục');
dl.setLink('a7', ''); st = dl.state(); ok(st.rows.find(r => r.id === 'a7').dir === '' && !st.warns.some(w => w.itemId === 'a7' && w.kind === 'nodir'), '"không có thư mục" chọn tay: không cảnh báo');
dl.setLink('a7', null); st = dl.state(); ok(!st.rows.find(r => r.id === 'a7').dir && st.warns.some(w => w.itemId === 'a7' && w.suggest === 'Kho/6. Bao/Bao Peri'), 'bỏ chọn tay → app gợi ý thư mục giống tên');
let e2 = ''; try { dl.setLink('a1', 'Kho/khong-co'); } catch (e) { e2 = e.message; } ok(/Quét lại/.test(e2), 'chọn thư mục không có → báo lỗi');
fs.renameSync(path.join(root, 'Kho/1. Ngọn/Ngọn Cyn 12.5 Radial cũ tẩy zan'), path.join(root, 'Kho/1. Ngọn/Ngọn Cyn 12.5 đổi tên')); dl.sync();
st = dl.state(); ok(st.warns.some(w => w.kind === 'lost' && w.itemId === 'b1'), 'thư mục chọn tay bị đổi tên → nhắc chọn lại');
// đổi gốc sai → giữ kết quả cũ, báo lỗi
db.saveSettings({ driveRoot: path.join(tmp, 'nope') }); let e3 = ''; try { dl.sync(); } catch (e) { e3 = e.message; }
ok(e3 && dl.folders().length === 11 && dl.state().err, 'Drive chưa chạy → giữ kết quả cũ + báo lỗi');
db.saveSettings({ driveRoot: root }); dl.sync();

// máy đăng bài: món có thư mục ở Đã Bán → ngừng
const { AccountRunner, PostEngine } = require('../src/poster');
const pe = new PostEngine(db); pe.store.dirSold = id => dl.dirSold(id);
const x = db.db;
x.prepare(`INSERT INTO pjob(title, itemId, acc, caption, images, lists, active, status) VALUES('Kbeta', 'a9', '', '', '[]', '[]', 1, 'dang')`).run();
const jid = x.prepare('SELECT MAX(id) id FROM pjob').get().id;
x.prepare(`INSERT INTO prun(jobId, acc, slot, kind, status, createdAt) VALUES(?, 'acc1', 'x', 'tay', 'cho', ?)`).run(jid, Date.now());
const rid = x.prepare('SELECT MAX(id) id FROM prun').get().id;
const runner = new AccountRunner(pe, { id: 'acc1', name: 'Tài khoản thử' });
runner.launch = async () => { throw new Error('Món đã bán không được mở trình duyệt'); };
(async () => {
  await runner.execRun(rid);
  const r = x.prepare('SELECT status, msg FROM prun WHERE id = ?').get(rid); const j = x.prepare('SELECT status FROM pjob WHERE id = ?').get(jid);
  ok(r.status === 'bo' && /Đã Bán/.test(r.msg) && j.status === 'daban', 'lượt đăng bị huỷ + bài chuyển "đã bán": ' + r.msg);

  console.log('Ghi "Ngày đăng" lên Notion');
  const M = require('../src/match'); const origReq = https.request; let sent = null;
  https.request = (o, cb) => { const { EventEmitter } = require('events'); const rq = new EventEmitter(); rq.end = b => { sent = { o, b: JSON.parse(b) }; const rs = new EventEmitter(); rs.statusCode = 200; cb(rs); rs.emit('data', '{"object":"page"}'); rs.emit('end'); }; rq.destroy = () => { }; return rq; };
  await M.notionSetDate('tok', 'a1b2', 'Ngày đăng', '2026-12-05');
  ok(sent && sent.o.method === 'PATCH' && sent.o.path === '/v1/pages/a1b2' && sent.b.properties['Ngày đăng'].date.start === '2026-12-05', 'PATCH đúng cột Ngày đăng');
  https.request = (o, cb) => { const { EventEmitter } = require('events'); const rq = new EventEmitter(); rq.end = () => { const rs = new EventEmitter(); rs.statusCode = 403; cb(rs); rs.emit('data', '{"message":"Insufficient permissions"}'); rs.emit('end'); }; rq.destroy = () => { }; return rq; };
  let e4 = ''; try { await M.notionSetDate('tok', 'x', 'Ngày đăng', '2026-12-05'); } catch (e) { e4 = e.message; } ok(/permission/i.test(e4), 'khoá thiếu quyền → báo lỗi');
  https.request = origReq;

  console.log(`\n${pass} đạt, ${fail} lỗi`); process.exit(fail ? 1 : 0);
})();
