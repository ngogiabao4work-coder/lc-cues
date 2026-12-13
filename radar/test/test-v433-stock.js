'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const scratch = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(scratch, 'lcr433-test-'));
process.env.LCR_DATA_DIR = data;
test.after(() => { if (path.dirname(fs.realpathSync(data)) === scratch) fs.rmSync(data, { recursive: true, force: true }); });
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { SalesStore } = require('../src/sales');
const { DriveLink } = require('../src/drive');
const { InventorySync } = require('../src/inventory-sync');
const { ItemRemover } = require('../src/item-remove');

const database = '1'.repeat(32), source = '2'.repeat(32), item = '3'.repeat(32);
function fixture(t) {
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  const drive = new DriveLink(db), sales = new SalesStore(db, drive);
  const stock = [item, 'side-b', 'side-c'].map((id, i) => ({ id, name: ['Món A', 'Món B', 'Món C'][i], status: 'Còn hàng', price: 2400000 }));
  db.upsertItems(stock);
  const itemJob = store.saveJob({ title: 'Món A', itemId: item, acc: 'ba', captions: { ba: 'Bán món A' } });
  db.saveSettings({ notionToken:'fixture', notionDb:database, notionSource:source, driveRoot:'' });
  const inventory = new InventorySync(db, drive, { fetchInventory: async () => ({ sourceId: source, items: stock }), watch: () => { throw new Error('fixture'); } });
  const remover = new ItemRemover({ db, drive, poster:{store}, inventory });
  t.after(() => { inventory.stop(); x.close(); });
  return { db, x, store, drive, sales, stock, inventory, remover, itemJob };
}

test('Đã bán ngay trong app chặn báo giá và không mở tồn khi Notion đọc lại Còn hàng', async t => {
  const f = fixture(t);
  const sold = await f.remover.remove({itemId: item, reason:'ban', confirm:true, notion:false, drive:false, price:2200000, date:'2026-12-08', facebookLink:'https://www.facebook.com/khach.thu'});
  assert.equal(sold.ok,true);
  assert.equal(f.store.job(f.itemJob).status,'daban');
  const stock = () => f.x.prepare('SELECT status,price FROM items WHERE id=?').get(item);
  assert.equal(stock().status,'Đã bán');
  f.x.prepare("INSERT INTO posts(id,author,text,intent,capturedAt) VALUES('want','Khách thử','Tìm mua món A','MUA',?)").run(Date.now());
  const lead = f.sales.capture('radar','want');
  const save = () => f.sales.save(lead.id,1,{stage:'quoted',itemId:item,quote:2100000});
  assert.throws(save,e=>e.http===409);
  await f.inventory.refreshNotion();
  assert.equal(stock().status,'Đã bán');
  assert.equal(stock().price,2200000);
  assert.throws(save,e=>e.http===409);
  f.db.upsertItems(f.stock.slice(1),{replace:true});
  f.db.upsertItems(f.stock,{replace:true});
  assert.equal(stock().status,'Đã bán','Khóa tồn giữ được khi trang biến mất rồi trở lại');
});

for (const reason of ['ban','nham']) test('ba món dùng chung ảnh: chặn thao tác ' + reason + ' và ghi tên món liên quan', async t => {
  const f = fixture(t), dir = 'Kho/Ngọn/Bộ ảnh';
  const tmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'lc433-photos-'));
  t.after(() => { if (path.dirname(fs.realpathSync(root)) === tmp) fs.rmSync(root,{recursive:true,force:true}); });
  const folder = path.join(root,...dir.split('/'));
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'image.jpg'),'mock');
  fs.mkdirSync(path.join(root,'Đã Bán'));
  f.db.saveSettings({ driveRoot:root });
  f.drive.sync();
  for (const {id} of f.stock) f.drive.setLink(id,dir);
  const output = await f.remover.remove({itemId:item,reason,confirm:true,drive:true,notion:false,price:2200000,facebookLink:'https://www.facebook.com/khach.thu'});
  const step = output.steps.find(s=>s.key==='drive');
  assert.equal(step.ok,false);
  assert.match(step.msg,/Thư mục dùng chung với: Món B, Món C – tách ảnh trước/);
  assert.ok(fs.existsSync(path.join(folder,'image.jpg')));
  assert.deepEqual(f.x.prepare("SELECT dir FROM itemdir WHERE itemId IN ('side-b','side-c') ORDER BY itemId").all().map(row=>row.dir),[dir,dir]);
});
