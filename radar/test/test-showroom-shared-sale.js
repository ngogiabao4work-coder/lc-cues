'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { mockNotionSale, INVENTORY, ITEM, CSKH } = require('./notion-sale-fixture');

test('Duyệt bán từng mã dùng chung ảnh trên Drive, web và showroom chỉ ẩn giá mã đã bán', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-showroom-shared-sale-'));
  process.env.LCR_DATA_DIR = temp;

  const { DB } = require('../src/db');
  const { SalesStore } = require('../src/sales');
  const { DriveLink, scan } = require('../src/drive');
  const { DriveImport } = require('../src/drive-import');
  const { DriveSold } = require('../src/drive-sold');
  const { InventorySync } = require('../src/inventory-sync');
  const { notionDriveSold, notionDriveReturn } = require('../src/match');
  const { createWeb } = require('../src/web/routes');
  const { catalogReader } = require('../src/showroom/public');

  const driveRoot = path.join(temp, 'drive');
  const folder = '6. Bao/011 Bao Orion';
  const source = path.join(driveRoot, 'Kho', folder);
  const target = path.join(driveRoot, 'Đã Bán', folder);
  await fs.mkdir(source, { recursive:true });
  await fs.mkdir(path.dirname(target), { recursive:true });
  await sharp({ create:{ width:48, height:64, channels:3, background:'#ff0000' } })
    .png().toFile(path.join(source, '1.png'));

  const mock = mockNotionSale();
  const other = 'b'.repeat(32);
  mock.makeStock(other);
  const items = [
    { id:ITEM, stt:11, name:'Bao Orion A', price:2000000, priceWeb:2300000 },
    { id:other, stt:12, name:'Bao Orion B', price:3000000, priceWeb:3500000 }
  ];
  const db = new DB(':memory:');
  db.saveSettings({ driveRoot, driveAutoCreate:false, notionDb:'f'.repeat(32), notionSource:INVENTORY, notionToken:'fixture' });
  const drive = new DriveLink(db);
  const inventory = new InventorySync(db, drive, {
    sales:new SalesStore(db, drive),
    watch:() => ({ on(){}, close(){} }),
    readDrive:async root => scan(root),
    fetchInventory:async () => ({
      sourceId:INVENTORY, customerSource:CSKH,
      items:items.map(item => {
        const page = mock.pages[item.id].properties;
        return { ...item, status:page['Trạng Thái'].select.name, saleDate:page['Ngày Bán'].date?.start || '' };
      })
    })
  });
  t.after(async () => {
    inventory.stop();
    db.db.close();
    await fs.rm(temp, { recursive:true, force:true, maxRetries:3 });
  });
  inventory.driveImport = new DriveImport(inventory, { request:mock.request });
  inventory.driveImport.web.set('config', { driveRoot, auto:false });
  const sales = new DriveSold(inventory, {
    write:(...args) => notionDriveSold(...args, mock.request),
    restore:(...args) => notionDriveReturn(...args, mock.request)
  });
  inventory.driveSold = sales;
  const { routes } = createWeb({ db, inventory, dataDir:temp, request:mock.request });
  const output = path.join(temp, 'web-dist');
  const read = file => fs.readFile(path.join(output, file), 'utf8');
  const showroom = catalogReader(output);

  async function preview(availableCodes, soldCodes) {
    const result = await routes['POST /api/web/build']();
    assert.deepEqual(result.skipped, []);
    const { products, sold } = JSON.parse(await read('catalog.json'));
    assert.deepEqual(products.map(p => p.code).sort(), availableCodes);
    assert.deepEqual(sold.map(p => p.code).sort(), soldCodes);
    assert.doesNotMatch(JSON.stringify(sold), /"(?:price|priceWeb|displayPrice)":/);
    const { available, references } = showroom();
    assert.deepEqual([...available.keys()].sort(), availableCodes);
    assert.deepEqual([...references.keys()].sort(), soldCodes);
    for (const product of products) {
      const listing = available.get(product.code);
      assert.equal(listing.identity, product.unitKey);
      assert.equal(listing.displayPrice, product.displayPrice);
    }
    for (const product of sold) {
      assert.equal(references.get(product.code).name, product.name);
      assert.ok(!Object.hasOwn(references.get(product.code), 'displayPrice'));
      const html = await read('p/' + product.code + '/index.html');
      assert.match(html, /SoldOut/);
      assert.doesNotMatch(html, /2300000|2\.300\.000|3500000|3\.500\.000/);
    }
    return { products, sold };
  }

  async function approve(expectedCodes, id) {
    await inventory.backgroundDrive(true);
    const [row] = sales.view().rows;
    assert.equal(row?.kind, 'review');
    assert.deepEqual(row.items.map(item => item.code), expectedCodes);
    await sales.act({ ...row, action:'approve', itemIds:[id] });
    await sales.pushOne();
    await routes['POST /api/web/refresh']();
  }

  await routes['POST /api/web/refresh']();
  for (const item of items) drive.setLink(item.id, 'Kho/' + folder);
  await sales.act({ action:'enable', enabled:true });
  await fs.rename(source, target);
  // Web có thể quét thấy thư mục mới trước khi Radar kịp đưa hai mã vào hàng chờ.
  const initial = await preview(['011', '012'], []);
  const first = initial.products.find(p => p.code === '011');
  const second = initial.products.find(p => p.code === '012');
  assert.equal(first.displayPrice, 2300000);
  assert.equal(second.displayPrice, 3500000);
  assert.notEqual(first.unitKey, second.unitKey);
  assert.deepEqual(first.photos, second.photos);

  await approve(['011', '012'], ITEM);
  const partial = await preview(['012'], ['011']);
  const [remaining] = partial.products;
  assert.equal(remaining.displayPrice, second.displayPrice);
  assert.equal(remaining.unitKey, second.unitKey);
  assert.deepEqual(remaining.photos, second.photos);
  assert.deepEqual(partial.sold[0].photos, first.photos);
  assert.match(await read('p/012/index.html'), /3\.500\.000đ/);
  const [photo] = remaining.photos;
  for (const file of [photo.src, photo.thumb]) {
    const { channels } = await sharp(await fs.readFile(path.join(output, file))).stats();
    assert.ok(channels[0].mean > 240 && channels[2].mean < 15, 'Mã 012 vẫn xem được ảnh đỏ dùng chung');
  }

  // Lần chuyển tiếp theo chỉ cần duyệt mã còn lại.
  await fs.rename(target, source);
  await inventory.backgroundDrive(true);
  await preview(['012'], ['011']);
  await fs.rename(source, target);
  await approve(['012'], other);
  await preview([], ['011', '012']);
  assert.deepEqual(mock.calls.filter(c => c.method === 'PATCH').map(c => c.path),
    ['/v1/pages/' + ITEM, '/v1/pages/' + other]);

  // Ảnh về trước lần quét tiếp theo. Cả hai mã vẫn ở mục đã bán tới khi duyệt đúng mã.
  await sales.act({action:'enableReturn',enabled:true});
  await fs.rename(target,source);
  await preview([],['011','012']);
  await inventory.backgroundDrive(true);
  const returns = sales.view().rows;
  assert.equal(returns.length,2);
  const row = returns.find(r=>r.items[0].id===ITEM);
  assert.equal(row.kind,'review');
  await sales.act({...row,action:'approve',confirm:true,itemId:ITEM});
  await sales.pushOne();
  await routes['POST /api/web/refresh']();
  const restored = await preview(['011'],['012']);
  assert.equal(restored.products[0].displayPrice,first.displayPrice);
  assert.equal(restored.products[0].unitKey,first.unitKey);
  assert.deepEqual(restored.products[0].photos,first.photos);
  assert.match(await read('p/011/index.html'),/InStock/);
  assert.match(await read('p/011/index.html'),/2\.300\.000đ/);
  assert.equal(mock.calls.filter(c=>c.method==='PATCH').length,3);
});
