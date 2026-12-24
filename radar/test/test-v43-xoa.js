'use strict';
// v4.3: Xoá món ở Chờ lên bài – đã bán (Notion Đã bán + giá + ngày, Drive Kho → Đã Bán) / lý do khác (Notion thùng rác, xoá thư mục)
process.env.LCR_TEST = '1';
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr43x-')); process.env.LCR_DATA_DIR = path.join(tmp, 'data');
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const { DriveLink } = require('../src/drive');
const { ItemRemover } = require('../src/item-remove');
const M = require('../src/match');
const { mockNotionSale, INVENTORY } = require('./notion-sale-fixture');
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
(async () => {
  const db = new DB(path.join(tmp, 'radar.db'));
  const eng = new PostEngine(db); clearInterval(eng.timer); const st = eng.store;
  // Drive giả
  const root = path.join(tmp, 'Gay-co');
  for (const [w, c, n] of [['Kho', 'Ngọn', 'Revo 12.4'], ['Kho', 'Chuôi', 'Peri PS05'], ['Kho', 'Bao', 'Bao Crical']]) { fs.mkdirSync(path.join(root, w, c, n), { recursive: true }); fs.writeFileSync(path.join(root, w, c, n, '1.jpg'), 'x'); }
  fs.mkdirSync(path.join(root, 'Đã Bán'), { recursive: true });
  db.saveSettings({ driveRoot: root, notionToken: 'secret_test', notionSyncedSource: INVENTORY });
  const SRC = INVENTORY;
  db.upsertItems([{ id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', name: 'Revo 12.4', status: 'Còn hàng', price: 4500000 }, { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', name: 'Peri PS05', status: 'Còn hàng', price: 6500000 }, { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', name: 'Bao Crical', status: 'Còn hàng', price: 900000 }], { replace: true });
  const drive = new DriveLink(db); drive.sync();
  for (const [id, d] of [['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', 'Kho/Ngọn/Revo 12.4'], ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', 'Kho/Chuôi/Peri PS05'], ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', 'Kho/Bao/Bao Crical']]) drive.setLink(id, d);
  const { pages, calls, request, makeStock } = mockNotionSale();
  const item2 = makeStock('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2');
  delete item2.properties['Giá Bán'];
  makeStock('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', '22222222222222222222222222222222');
  const inventory = { writableScope: () => 'scope', refreshDrive: () => drive.sync() };
  const rm = new ItemRemover({ db, drive, poster: eng, inventory,
    saleSchema: (t, s) => M.notionSaleSchema(t, s, request),
    sell: (t, i, s, o) => M.notionSellItem(t, i, s, o, request),
    trash: (t, i, s) => M.notionTrashItem(t, i, s, request) });
  const L = st.saveList({ name: 'T', groups: [{ url: 'https://www.facebook.com/groups/x1', name: 'x1' }] });
  const j1 = st.saveJob({ title: 'Revo 12.4', itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', acc: 'ba', captions: { ba: 'Pass Revo giá 4m5' }, lists: [L], groupMode: 'list', timeMode: 'auto' });
  const j2 = st.saveJob({ title: 'Peri PS05', itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', acc: 'ba', captions: { ba: 'Pass Peri giá 6m5' }, lists: [L], groupMode: 'list', timeMode: 'auto' });

  console.log('Đã bán');
  const pv = await rm.preview('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1');
  ok(pv.folder?.dir === 'Kho/Ngọn/Revo 12.4' && pv.jobs.length === 1 && pv.notion, 'xem trước: thư mục, bài, Notion sẵn sàng');
  let r = await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', reason: 'ban', confirm: true, notion: true, drive: true, price: 4200000, date: '2026-12-08', buyer: 'Quang Nguyễn', facebookLink: 'https://www.facebook.com/khach.thu' });
  ok(r.ok && r.steps.length === 3, 'cả 3 bước xong: ' + r.steps.map(s => s.msg).join(' | '));
  ok(pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1'].properties['Trạng Thái'].select.name === 'Đã bán' && pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1'].properties['Giá Bán'].number === 4200000 && pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1'].properties['Ngày Bán'].date.start === '2026-12-08', 'Notion: Đã bán + Giá Bán 4.200.000 + Ngày Bán');
  ok(fs.existsSync(path.join(root, 'Đã Bán', 'Ngọn', 'Revo 12.4', '1.jpg')) && !fs.existsSync(path.join(root, 'Kho', 'Ngọn', 'Revo 12.4')), 'Drive: thư mục chuyển Kho → Đã Bán/Ngọn (giữ ảnh)');
  ok(st.job(j1).status === 'daban' && !st.job(j1).active, 'bài ngừng đăng (đã bán)');
  ok(drive.dirSold('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1'), 'app nhận món nằm trong Đã Bán');

  console.log('Đã bán – Notion thiếu cột giá / ngày');
  r = await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', reason: 'ban', confirm: true, notion: true, drive: false, price: 6000000, facebookLink: 'https://www.facebook.com/khach.thu' });
  ok(!r.ok && /thiếu cột Giá Bán/.test(r.steps.find(s => s.key === 'notion').msg) && item2.properties['Trạng Thái'].select.name === 'Còn hàng' && rm.item(item2.id).status === 'Đã bán', 'giữ khóa tồn, báo thiếu cột ở bước Notion');
  ok(fs.existsSync(path.join(root, 'Kho', 'Chuôi', 'Peri PS05')), 'không tick Drive → thư mục giữ nguyên');

  console.log('Lý do khác: xoá thẳng');
  r = await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', reason: 'nham', confirm: true, notion: true, drive: true });
  const ns = r.steps.find(s => s.key === 'notion'), ds = r.steps.find(s => s.key === 'drive');
  ok(!ns.ok && /không thuộc nguồn kho/.test(ns.msg) && !pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3'].in_trash, 'trang ở nguồn Notion khác → KHÔNG xoá, báo lỗi');
  ok(ds.ok && !fs.existsSync(path.join(root, 'Kho', 'Bao', 'Bao Crical')), 'Drive: xoá thư mục');
  pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3'].parent.data_source_id = SRC;
  r = await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', reason: 'nham', confirm: true, notion: true, drive: true, only: ['notion'] });
  ok(r.ok && r.steps.length === 1 && pages['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3'].in_trash, 'Thử lại chỉ bước lỗi → Notion vào thùng rác');
  ok(!calls.some(c => c.method === 'DELETE'), 'không gọi xoá vĩnh viễn Notion');

  console.log('An toàn');
  await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', reason: 'x', confirm: true }).then(() => ok(false, 'lý do sai'), e => ok(/lý do/.test(e.message), 'thiếu lý do → từ chối'));
  await rm.remove({ itemId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', reason: 'tra' }).then(() => ok(false, 'thiếu xác nhận'), e => ok(/xác nhận/.test(e.message), 'thiếu xác nhận → từ chối'));
  let threw = false; try { rm.photos.folderPath('Kho/../../x'); } catch { threw = true; } ok(threw, 'chặn đường dẫn thoát khỏi thư mục gốc');
  console.log(`\n${pass}/${pass + fail} đạt`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
