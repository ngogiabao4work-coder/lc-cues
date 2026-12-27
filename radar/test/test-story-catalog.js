'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const tmp = require('node:fs').mkdtempSync(path.join(os.tmpdir(), 'radar-story-stock-'));
process.env.LCR_DATA_DIR = tmp;
test.after(() => fs.rm(tmp, { recursive:true, force:true, maxRetries:3 }));

const { DB } = require('../src/db');
const { SalesStore } = require('../src/sales');
const { InventorySync } = require('../src/inventory-sync');
const { DriveLink } = require('../src/drive');
const { Settings } = require('../src/web/settings');
const { inventoryRows } = require('../src/web/drive-scan');
const { build } = require('../src/web/build');
const { fileMarks } = require('../src/web/file-marks');
const imprint = require('../src/web/imprint');
const { read, photo } = require('../src/story-catalog');

test('Story dùng đúng ảnh công khai, giá đăng và kiểm tra lại quyền khi đọc ảnh', async t => {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const root = path.join(tmp, 'drive');
  const folder = path.join(root, 'Kho', '1. Ngọn', '011 Ngọn mẫu');
  await fs.mkdir(folder, { recursive:true });
  const original = path.join(folder, 'anh.jpg');
  await sharp({create:{ width:500, height:850, channels:3, background:'#dba' }}).jpeg().toFile(original);
  await fs.copyFile(original, path.join(folder, 'rieng.jpg'));
  const id = 'a'.repeat(32);
  const source = 'b'.repeat(32);
  db.saveSettings({ driveRoot:root, notionToken:'mock', notionDb:source, notionSyncAt:Date.now(),
    notionSyncedSource:source, notionSyncedKey:source + ':' });
  db.upsertItems([{ id, name:'Ngọn mẫu', stt:11, qty:2, status:'Còn hàng',
    price:3456000, priceUp:2345000, priceWeb:4567000, cost:1234000 }], {notion:true});
  const drive = new DriveLink(db);
  const inventory = new InventorySync(db, drive, {sales:new SalesStore(db, drive)});
  drive.sync();
  const web = new Settings(db);
  web.set('config', {driveRoot:root});
  const hidden = {excluded:['rieng.jpg']};
  web.set('item:' + id, hidden);
  const { rows } = await inventoryRows(db, web);
  const generated = await build({dataDir:tmp, config:web.config(), rows});
  const list = () => read(db, inventory.status(), tmp);
  const excluded = async reason => {
    const result = await list();
    assert.equal(result.products.length, 0, reason);
    assert.ok(result.issues.length, reason);
  };
  await excluded('bản web chỉ xem thử');
  web.set('published', {hash:generated.hash});
  imprint.record(web, await imprint.capture(rows, root, fileMarks()), generated.problems);
  const result = await list();
  assert.deepEqual(result.issues, []);
  const planner = require('../src/story-planner')(db, inventory, tmp);
  assert.deepEqual(await planner.routes['GET /api/post/story/catalog'](), result);
  assert.equal(db.db.prepare("SELECT name FROM sqlite_master WHERE name='story_days'").get(), undefined);
  assert.equal(result.products.length, 1);
  const product = result.products[0];
  assert.match(product.id, /^stock-[a-f0-9]{32}$/);
  assert.deepEqual(product, {id:product.id, name:'Ngọn mẫu', code:'011', price:3456000, photos:product.photos});
  assert.equal(product.photos.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /rieng|anh\.jpg|1234000|2345000|4567000|aaaaaaa|drive/);
  const load = (url = product.photos[0]) => photo(db, new URL(url, 'http://localhost').searchParams, inventory.status(), tmp);
  assert.equal((await sharp(await load()).metadata()).format, 'jpeg');
  await assert.rejects(load(product.photos[0] + '&file=other.jpg'), {http:404});

  db.db.exec('UPDATE items SET price=2222000');
  assert.equal((await list()).products[0].price, 2222000);
  for (const [change, reason] of [
    ['UPDATE items SET price=0', 'không lấy giá up hoặc web'],
    ['UPDATE items SET qty=0', 'hết hàng'],
    ['UPDATE items SET updatedAt=1', 'món cũ'],
    ["UPDATE items SET status='Đã bán'", 'đã bán'],
    ["UPDATE items SET notionSaleStatus='Đã bán'", 'Notion vừa đổi trạng thái'],
    ["UPDATE drivedirs SET place='review'", 'thư mục cần kiểm tra'],
    ["INSERT INTO itemdir(itemId,dir) SELECT 'khac',dir FROM itemdir", 'dùng chung thư mục'],
    ["INSERT INTO stock_split(key,itemId,qty,state,at) SELECT 's',id,2,'created',1 FROM items", 'đang tách số lượng'],
    ["INSERT INTO sales_lead(name,itemId,stage,createdAt,updatedAt) SELECT 'Mẫu',id,'deposit',1,1 FROM items", 'một trong hai cây có cọc'],
  ]) {
    db.db.exec('SAVEPOINT demo');
    db.db.exec(change);
    await excluded(reason);
    db.db.exec('ROLLBACK TO demo');
    db.db.exec('RELEASE demo');
  }
  inventory.notions.error = 'mock';
  await excluded('lần đồng bộ gần nhất lỗi');
  inventory.notions.error = '';
  web.set('item:' + id, {...hidden, hidden:true});
  await excluded('ẩn khỏi web');
  await assert.rejects(load(), {http:404});
  web.set('item:' + id, {excluded:['anh.jpg']});
  await excluded('đổi ảnh bị ẩn');
  web.set('item:' + id, hidden);
  assert.equal((await list()).products.length, 1);
  await fs.appendFile(original, 'different');
  await excluded('thay nội dung ảnh cùng tên');
  await assert.rejects(load(), {http:404});
  const webFile = path.join(generated.dir, 'catalog.json');
  const publicImage = JSON.parse(await fs.readFile(webFile, 'utf8')).products[0].photos[0].src;
  await fs.appendFile(path.join(generated.dir, publicImage.slice(1)), 'different');
  imprint.record(web, await imprint.capture(rows, root, fileMarks()));
  await excluded('ảnh web trên máy đổi sau lần kiểm tra đầu');
  await assert.rejects(load(), {http:404});
});
