'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const { randomUUID } = require('node:crypto');
const tmp = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(tmp, 'lcr-sale-test-'));
process.env.LCR_DATA_DIR = data;
after(() => { if (path.dirname(fs.realpathSync(data)) === tmp) fs.rmSync(data, { recursive:true, force:true }); });

const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { SalesStore } = require('../src/sales');
const { PostStore } = require('../src/poster');
const { InventorySync } = require('../src/inventory-sync');
const { ItemRemover } = require('../src/item-remove');
const M = require('../src/match');
const { mockNotionSale, INVENTORY, ITEM, CLOSED, RELATION } = require('./notion-sale-fixture');

test('giá hiển thị dùng m và k, giữ phần lẻ đến đồng', () => {
  const { formatPrice } = require('../public/sale-input');
  for (const [amount, text] of [
    [1800000, '1m8'], [2500000, '2m5'], [1000000, '1m'], [2501000, '2m501'],
    [1000001, '1m000001'], [1999999, '1m999999'], ['950000', '950k'], [950500, '950,5k'],
    [500, '500đ'], [0, ''], [null, ''], [Infinity, ''],
  ]) assert.equal(formatPrice(amount), text);
});

const otherId = 'b'.repeat(32);
const database = '1'.repeat(32);
const settings = { notionToken: 'secret_mock', notionDb:database, notionSource:INVENTORY,
  notionSyncedKey:database + ':' + INVENTORY, notionSyncedSource:INVENTORY };
const item = { id:ITEM, name:'Ngọn Revo 12.4', status:'Còn hàng', price:4200000 };
const customer = { buyer:'Minh Nguyễn', facebookLink:'https://www.facebook.com/profile.php?id=10002131' };
const date = '2026-12-10';
const sourceDir = 'Kho/Ngọn/' + item.name, soldDir = 'Đã Bán/Ngọn/' + item.name;

function fixture(t, { persistent = false } = {}) {
  const root = fs.mkdtempSync(path.join(data, 'run-'));
  const source = path.join(root, sourceDir), dest = path.join(root, soldDir);
  fs.mkdirSync(source, { recursive:true });
  fs.writeFileSync(path.join(source, 'test.jpg'), 'Ảnh thử');
  const mock = mockNotionSale(), dbPath = persistent ? path.join(root, 'sales.sqlite') : ':memory:';
  const f = { root, mock, source, dest, fail: null };
  const request = (...args) => {
    if (f.fail) return f.fail(mock.request, ...args);
    return mock.request(...args);
  };
  function open() {
    const db = new DB(dbPath), drive = new DriveLink(db), sales = new SalesStore(db, drive), st = new PostStore(db);
    const inventory = new InventorySync(db, drive, {
      sales, markAvailable: (token, id, scope, guard, _, sale) => M.notionRestoreStock(token, id, scope, guard, request, sale),
      fetchInventory: async () => ({ sourceId:INVENTORY, items:[item] })
    });
    st.dirSold = id => drive.dirSold(id);
    st.salesStockIssue = id => sales.activeOrder(id) ? 'Món đã chốt trên LC Radar' : '';
    const remover = new ItemRemover({ db, drive, sales, inventory, poster:{ store:st },
      sell: (token, id, scope, info) => M.notionSellItem(token, id, scope, info, request) });
    inventory.saleWorkflow = remover;
    Object.assign(f, { db, drive, sales, st, inventory, remover });
  }
  const close = () => { f.inventory.stop(); f.db.db.close(); };
  f.reopen = () => { close(); open(); };
  open();
  t.after(close);
  f.db.upsertItems([item, { ...item, id:otherId, name:'Món thứ hai' }], { replace:true, notion:true });
  f.db.saveSettings({ ...settings, driveRoot:root });
  f.drive.sync();
  f.drive.setLink(ITEM, sourceDir);
  f.job = f.st.saveJob({ itemId:ITEM, title:item.name, acc:'ba', active:true, captions:{ ba:'Bán Revo' } });
  f.body = { itemId:ITEM, ...customer, date, price:'3m8', note:'Giao tại quán', confirm:true, recordKey:randomUUID() };
  f.addLead = (personId = '10002131', itemId = ITEM) => Number(f.db.db.prepare(`INSERT INTO sales_lead
    (name,personId,stage,itemId,quote,nextAt,createdAt,updatedAt) VALUES(?,?,'quoted',?,?,?,1,1)`)
    .run(customer.buyer, personId, itemId, 3900000, Date.now() + 3600e3).lastInsertRowid);
  f.local = () => f.db.db.prepare('SELECT status,price FROM items WHERE id=?').get(ITEM);
  f.created = () => mock.calls.filter(call => call.path === '/v1/pages' && call.method === 'POST');
  f.patches = () => mock.calls.filter(call => call.path === '/v1/pages/' + ITEM && call.method === 'PATCH');
  return f;
}

test('một lần chốt khóa tồn, lưu hồ sơ và ghi đủ dữ liệu ở cả Notion và Drive', async t => {
  const f = fixture(t), leadId = f.addLead(), old = 'e'.repeat(32);
  f.mock.makeStock(ITEM, INVENTORY, [old]);
  const preview = f.remover.recordPreview(ITEM, leadId);
  assert.equal(preview.facebookLink, customer.facebookLink);
  assert.equal(preview.buyer, customer.buyer);
  assert.equal(preview.price, 3900000);
  const body = { ...f.body, leadId, revision:preview.revision };
  const order = f.remover.record(body);
  assert.equal(f.sales.lead(leadId).stage, 'won');
  assert.equal(f.sales.lead(leadId).nextAt, 0);
  assert.equal(f.sales.detail(leadId).order.buyer, body.buyer);
  assert.deepEqual({ ...f.local() }, { status:'Đã bán', price:3800000 });
  assert.match(f.st.stockIssue(f.st.job(f.job)), /đã chốt/);
  assert.equal(f.db.itemsInStock().some(row => row.id === ITEM), false);
  assert.equal(f.mock.calls.length, 0);
  assert.equal(f.remover.record(body).id, order.id);
  assert.equal(f.remover.record({ ...f.body, recordKey:randomUUID() }).id, order.id);
  assert.throws(() => f.remover.record({ ...body, price:4000000 }), /đã có giao dịch/);
  assert.equal(f.remover.recordPreview(ITEM).order.id, order.id);
  await assert.rejects(f.remover.remove({ itemId:ITEM, reason:'nham', confirm:true, drive:true, notion:true }), /đã ghi bán/);
  f.remover.photos.push();
  await f.inventory.pushOne();
  const result = f.sales.orderSync(order.id);
  const record = f.sales.recordedSale(result);
  const notion = f.mock.pages[ITEM].properties;
  assert.equal(result.notionState, 'sent');
  assert.equal(result.driveState, 'sent', result.driveError);
  assert.equal(f.created().length, 1);
  assert.equal(f.mock.pages[record.notionCustomerId].properties['Khách Hàng'].title[0].plain_text, body.buyer);
  assert.equal(f.mock.pages[record.notionCustomerId].properties[CLOSED].date.start, date);
  assert.equal(notion['Trạng Thái'].select.name, 'Đã bán');
  assert.equal(notion['Giá Bán'].number, 3800000);
  assert.equal(notion['Ngày Bán'].date.start, date);
  assert.deepEqual(notion[RELATION].relation.map(row => row.id), [old, record.notionCustomerId]);
  assert.equal(record.note, body.note);
  assert.equal(fs.readFileSync(path.join(f.dest, 'test.jpg'), 'utf8'), 'Ảnh thử');
  assert.equal(fs.existsSync(f.source), false);
  assert.equal(f.drive.dirSold(ITEM), true);
  assert.equal(f.st.job(f.job).active, 1);
});

test('Ghi bán mới chỉ tạo khoá bắt buộc của đơn, không sao chép người mua hoặc thêm nguồn và sự kiện', t=>{
  const f = fixture(t);
  const order = f.remover.record(f.body);
  const row = f.sales.lead(order.leadId);
  assert.equal(row.name,'');
  assert.equal(row.personId,'');
  for (const table of ['sales_event','sales_source']) {
    assert.equal(f.db.db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0);
  }
});

test('đi từ Đăng bài dùng đúng hồ sơ chưa gắn món và không bán món đang cọc cho người khác', t => {
  const f = fixture(t), other = f.addLead('10002132'), leadId = f.addLead('10002131', '');
  f.sales.save(other, 1, { itemId:ITEM, stage:'deposit', quote:3000000, deposit:480000, name:'Khách giữ cọc' });
  assert.throws(() => f.remover.record(f.body), /giữ cọc/);
  f.sales.save(other, 2, { itemId:ITEM, stage:'quoted', quote:3000000, name:'Khách khác' });
  const result = f.remover.record(f.body);
  assert.equal(result.leadId, leadId);
  assert.equal(f.sales.lead(leadId).itemId, ITEM);
  assert.equal(f.db.db.prepare('SELECT COUNT(*) AS n FROM sales_lead').get().n, 2);
});

test('từ chối dữ liệu sai, giá thấp hơn cọc và phiên hồ sơ cũ trước khi ghi bán', t => {
  const f = fixture(t), leadId = f.addLead();
  f.sales.save(leadId, 1, { itemId:ITEM, stage:'deposit', quote:3900000, deposit:900000 });
  const body = { ...f.body, leadId, revision:2 };
  for (const [changes, message] of [
    [{ buyer:'  ' }, /Nhập tên khách/], [{ date:'2026-02-30' }, /Nhập ngày/],
    [{ price:'850k' }, /lớn hơn tiền cọc/], [{ price:'1.25' }, /Nhập giá/],
    [{ facebookLink:'facebook.com/groups/55/permalink/76' }, /Nhập link Facebook/],
    [{ facebookLink:'facebook.com/10002132' }, /khác tài khoản/],
    [{ revision:1 }, /vừa được cập nhật/]
  ]) assert.throws(() => f.remover.record({ ...body, ...changes }), message);
  assert.equal(f.sales.activeOrder(ITEM), undefined);
  assert.equal(f.local().status, 'Còn hàng');
  assert.equal(f.mock.calls.length, 0);
  assert.ok(fs.existsSync(f.source));
});

test('lỗi ghi SQLite hoàn tác hồ sơ mới, giao dịch và bước khóa tồn cùng lúc', t => {
  const f = fixture(t);
  f.db.db.exec(`CREATE TRIGGER fail_sale BEFORE UPDATE OF status ON items WHEN NEW.status='Đã bán'
    BEGIN SELECT RAISE(ABORT, 'lỗi đĩa giả'); END`);
  assert.throws(() => f.remover.record(f.body), /lỗi đĩa giả/);
  for (const table of ['sales_lead', 'sales_order', 'item_sold_local']) {
    assert.equal(f.db.db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  }
  assert.equal(f.local().status, 'Còn hàng');
  assert.equal(f.mock.calls.length, 0);
  assert.ok(fs.existsSync(f.source));
});

test('khôi phục sau khi đổi tên thư mục và Notion đã ghi nhưng mất xác nhận', async t => {
  const f = fixture(t, { persistent:true }), order = f.remover.record(f.body);
  f.db.db.exec(`CREATE TRIGGER fail_relink BEFORE UPDATE OF dir ON itemdir WHEN NEW.dir LIKE 'Đã Bán/%'
    BEGIN SELECT RAISE(ABORT, 'lỗi lưu liên kết giả'); END`);
  f.fail = (request, ...args) => {
    const response = request(...args);
    if (args[1] === '/v1/pages/' + ITEM && args[2] === 'PATCH') throw new Error('mất kết nối sau khi Notion ghi');
    return response;
  };
  f.remover.photos.push();
  await f.inventory.pushOne();
  const partial = f.sales.orderSync(order.id);
  assert.equal(partial.driveState, 'queued');
  assert.match(partial.driveError, /lỗi lưu liên kết giả/);
  assert.equal(partial.notionState, 'queued');
  assert.equal(partial.canCancel, false);
  assert.equal(f.patches().length, 1);
  assert.equal(f.created().length, 1);
  assert.ok(fs.existsSync(f.dest));
  assert.equal(fs.existsSync(f.source), false);
  f.reopen();
  f.db.db.exec('DROP TRIGGER fail_relink');
  f.fail = null;
  f.remover.retryRecord(order.id);
  f.remover.photos.push();
  await f.inventory.pushOne();
  const complete = f.sales.orderSync(order.id);
  assert.equal(complete.driveState, 'sent');
  assert.equal(complete.notionState, 'sent');
  assert.equal(complete.date, date);
  assert.equal(f.created().length, 1);
  assert.equal(f.patches().length, 1);
  assert.equal(f.drive.photosOf(ITEM).dir, soldDir);
  assert.equal(fs.existsSync(f.dest + ' (2)'), false);
});

test('Drive dùng chung chặn riêng bước ảnh, thử lại tránh thư mục đích đã có', async t => {
  const f = fixture(t);
  f.drive.setLink(otherId, sourceDir);
  const order = f.remover.record(f.body);
  f.remover.photos.push();
  await f.inventory.pushOne();
  assert.match(f.sales.orderSync(order.id).driveError, /dùng chung/);
  assert.throws(() => f.remover.linkRecordPhotos(order.id, ITEM, sourceDir), /dành riêng/);
  assert.throws(() => f.remover.linkRecordPhotos(order.id, otherId, sourceDir), /Đơn đang xử lý/);
  assert.equal(f.sales.orderSync(order.id).notionState, 'sent');
  f.drive.setLink(otherId, '');
  fs.mkdirSync(f.dest, { recursive:true });
  fs.writeFileSync(path.join(f.dest, 'test.jpg'), 'Tệp từ trước');
  const calls = f.mock.calls.length;
  f.remover.retryRecord(order.id);
  f.remover.photos.push();
  await f.inventory.pushOne();
  const complete = f.sales.orderSync(order.id);
  assert.equal(complete.driveState, 'sent', complete.driveError);
  assert.equal(complete.canLinkPhotos, false);
  assert.equal(f.mock.calls.length, calls);
  assert.equal(fs.readFileSync(path.join(f.dest, 'test.jpg'), 'utf8'), 'Tệp từ trước');
  assert.equal(fs.readFileSync(path.join(f.dest + ' (2)', 'test.jpg'), 'utf8'), 'Ảnh thử');
});

test('chưa kết nối Notion vẫn khóa tồn và xử lý Drive, đổi sang nguồn khác bị chặn', async t => {
  const f = fixture(t);
  f.db.saveSettings({ notionToken:'' });
  f.drive.setLink(ITEM, '');
  const order = f.remover.record(f.body);
  f.remover.photos.push();
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).driveState, 'skipped');
  assert.deepEqual(f.mock.calls, []);
  f.db.saveSettings(settings);
  const otherScope = 'f'.repeat(32);
  f.db.db.prepare("UPDATE sales_order SET notionScope=? WHERE id=?").run(otherScope, order.id);
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionState, 'blocked');
  assert.deepEqual(f.mock.calls, []);
  f.db.db.prepare("UPDATE sales_order SET notionScope='' WHERE id=?").run(order.id);
  f.remover.retryRecord(order.id);
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionState, 'sent');
});

test('trang Notion có giao dịch khác giữ nguyên và báo bước chưa ghi', async t => {
  const f = fixture(t);
  const remote = f.mock.pages[ITEM].properties;
  remote['Trạng Thái'].select.name = 'Đã bán';
  remote['Giá Bán'].number = 2500000;
  const order = f.remover.record(f.body);
  await f.inventory.pushOne();
  const status = f.sales.orderSync(order.id);
  assert.equal(status.notionState, 'blocked');
  assert.match(status.notionError, /thông tin bán khác/);
  assert.equal(f.created().length, 0);
  assert.equal(f.patches().length, 0);
  assert.equal(remote['Giá Bán'].number, 2500000);
  assert.equal(f.local().status, 'Đã bán');
});

test('Zalo và cửa hàng chặn đơn Notion trùng giá và ngày có trước lần gửi đầu tiên', async t => {
  for (const channel of ['zalo', 'store']) {
    const f = fixture(t);
    const order = f.remover.record({ ...f.body, channel, contact:'zalo-mau', price:'4m' });
    const remote = f.mock.pages[ITEM].properties;
    remote['Trạng Thái'].select.name = 'Đã bán';
    remote['Giá Bán'].number = 4000000;
    remote['Ngày Bán'].date = { start:date };
    await f.inventory.pushOne();
    assert.equal(f.sales.orderSync(order.id).notionState, 'blocked');
    assert.equal(f.sales.orderSync(order.id).notionWriteUncertain, 0);
    f.remover.retryRecord(order.id);
    await f.inventory.pushOne();
    assert.equal(f.sales.orderSync(order.id).notionState, 'blocked');
    assert.equal(f.patches().length, 0);
  }
});

test('Notion từ chối ghi tại quầy rồi có người bán cùng giá và ngày thì vẫn chặn khi thử lại', async t => {
  const f = fixture(t);
  const order = f.remover.record({ ...f.body, channel:'store' });
  f.fail = (request, ...args) => {
    if (args[2] === 'PATCH') throw Object.assign(new Error('Từ chối ghi'), { status:403 });
    return request(...args);
  };
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionWriteUncertain, 0);
  f.fail = null;
  const remote = f.mock.pages[ITEM].properties;
  remote['Trạng Thái'].select.name = 'Đã bán';
  remote['Giá Bán'].number = 3800000;
  remote['Ngày Bán'].date = { start:date };
  f.remover.retryRecord(order.id);
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionState, 'blocked');
  assert.equal(f.patches().length, 0);
});

test('đơn Zalo mất phản hồi sau khi ghi được xác nhận lại, không ghi hai lần', async t => {
  const f = fixture(t, { persistent:true });
  const order = f.remover.record({ ...f.body, channel:'zalo', contact:'zalo-mau' });
  f.fail = (request, ...args) => {
    const response = request(...args);
    if (args[2] === 'PATCH') throw new Error('Mất kết nối');
    return response;
  };
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionWriteUncertain, 1);
  f.reopen();
  f.fail = null;
  f.remover.retryRecord(order.id);
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionState, 'sent');
  assert.equal(f.patches().length, 1);
});

test('hoàn tác dừng trước khi trả tồn và ảnh nếu giá, ngày hoặc khách trên Notion đã đổi', async t => {
  for (const [channel, field, value] of [
    ['store', 'Giá Bán', { number:5300000 }],
    ['zalo', 'Ngày Bán', { date:{ start:'2026-12-11' } }],
    ['facebook', RELATION, { relation:[{ id:otherId }] }]
  ]) {
    const f = fixture(t);
    const order = f.remover.record({ ...f.body, channel, contact:'zalo-mau', price:'4m' });
    f.remover.photos.push();
    await f.inventory.pushOne();
    const lead = f.sales.lead(order.leadId);
    f.sales.requestNotionUndo(lead.id, lead.revision, 'Trả hàng', f.inventory.writableScope());
    const remote = f.mock.pages[ITEM].properties;
    Object.assign(remote[field], value);
    await f.inventory.pushOne();
    const blocked = f.sales.orderSync(order.id);
    assert.equal(blocked.notionState, 'undo_blocked', field);
    assert.equal(blocked.cancelledAt, 0);
    assert.equal(f.patches().length, 1);
    assert.equal(remote['Trạng Thái'].select.name, 'Đã bán');
    assert.equal(f.local().status, 'Đã bán');
    assert.ok(fs.existsSync(f.dest));
  }
});

test('hoàn tác trước khi gửi Notion và sau khi Notion xác nhận đều khôi phục giá tồn và ảnh', async t => {
  for (const written of [false, true]) {
    const f = fixture(t), order = f.remover.record(f.body);
    const restore = row => f.remover.photos.giveBack(row);
    f.remover.photos.push();
    const moved = f.sales.orderSync(order.id);
    assert.equal(moved.driveState, 'sent', moved.driveError);
    const lead = f.sales.lead(order.leadId);
    if (written) {
      await f.inventory.pushOne();
      f.sales.requestNotionUndo(lead.id, lead.revision, 'Khách đổi ý', f.inventory.writableScope());
      await f.inventory.pushOne();
      assert.equal(f.mock.pages[ITEM].properties['Trạng Thái'].select.name, 'Còn hàng');
    } else {
      f.sales.cancelOrder(lead.id, lead.revision, 'Khách đổi ý', restore);
      f.remover.photos.push();
      await f.inventory.pushOne();
      assert.equal(f.mock.calls.length, 0);
    }
    f.inventory.refreshDrive();
    assert.ok(f.sales.orderSync(order.id).cancelledAt);
    assert.deepEqual({ ...f.local() }, { status:'Còn hàng', price:item.price });
    assert.equal(f.sales.lead(lead.id).stage, 'contacted');
    assert.equal(fs.readFileSync(path.join(f.source, 'test.jpg'), 'utf8'), 'Ảnh thử');
    assert.equal(fs.existsSync(f.dest), false);
    assert.equal(f.st.stockIssue(f.st.job(f.job)), '');
    assert.throws(() => f.remover.record(f.body), /đã được hoàn tác/);
  }
});

test('hoàn đơn khi thư mục ảnh đang bị khoá: tiền và kho xong ngay, ảnh tự trả sau', async t => {
  const f = fixture(t), order = f.remover.record(f.body), { photos } = f.remover;
  photos.push();
  await f.inventory.pushOne();
  const lead = f.sales.lead(order.leadId);
  f.sales.requestNotionUndo(lead.id, lead.revision, 'Khách trả', f.inventory.writableScope());
  const rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error('EBUSY: thư mục đang mở'), { code:'EBUSY' }); };
  try { await f.inventory.pushOne(); } finally { fs.renameSync = rename; }

  f.inventory.refreshDrive();
  const undone = f.sales.orderSync(order.id);
  assert.ok(undone.cancelledAt);
  assert.match(undone.photoReturn.error, /EBUSY/);
  assert.deepEqual({ ...f.local() }, { status:'Còn hàng', price:item.price });
  assert.equal(f.drive.dirSold(ITEM), false);
  assert.equal(f.sales.stockIssue(ITEM), '');
  assert.ok(fs.existsSync(f.dest));

  photos.pushReturns();
  assert.ok(fs.existsSync(f.dest), 'chưa tới giờ thử lại');
  photos.now = () => Date.now() + 700000;
  photos.pushReturns();
  assert.ok(fs.existsSync(path.join(f.source, 'test.jpg')));
  assert.equal(f.sales.orderSync(order.id).photoReturn, undefined);
  assert.equal(f.drive.dirSold(ITEM), false);
});

test('Drive cấp số mới cho thư mục sau khi bán vẫn hoàn đơn và trả ảnh về Kho', async t => {
  const f = fixture(t), order = f.remover.record(f.body);
  f.remover.photos.push();
  await f.inventory.pushOne();
  // Không dùng fs.cpSync: Node 22 trên Windows sập khi đường dẫn có dấu.
  fs.mkdirSync(f.dest + '.moi');
  for (const name of fs.readdirSync(f.dest)) fs.copyFileSync(path.join(f.dest, name), path.join(f.dest + '.moi', name));
  fs.rmSync(f.dest, { recursive:true });
  fs.renameSync(f.dest + '.moi', f.dest);
  const lead = f.sales.lead(order.leadId);
  f.sales.requestNotionUndo(lead.id, lead.revision, 'Khách trả', f.inventory.writableScope());
  await f.inventory.pushOne();
  assert.ok(f.sales.orderSync(order.id).cancelledAt);
  assert.ok(fs.existsSync(path.join(f.source, 'test.jpg')));
  assert.equal(fs.existsSync(f.dest), false);
});

test('thư mục bị khoá lúc bán thì đợi lâu dần, quá số lần mới nhờ xử lý', async t => {
  const f = fixture(t), order = f.remover.record(f.body), { photos } = f.remover;
  let now = Date.now(), tries = 0;
  photos.now = () => now;
  const rename = fs.renameSync;
  fs.renameSync = () => { tries++; throw Object.assign(new Error('EPERM'), { code:'EPERM' }); };
  try {
    photos.push(); photos.push();
    assert.equal(tries, 1);
    assert.equal(f.sales.orderSync(order.id).driveState, 'queued');
    while (f.sales.orderSync(order.id).driveState === 'queued' && tries < 20) { now += 600000; photos.push(); }
  } finally { fs.renameSync = rename; }
  assert.equal(tries, 8);
  assert.equal(f.sales.orderSync(order.id).driveState, 'blocked');
  f.remover.retryRecord(order.id);
  photos.push();
  assert.equal(f.sales.orderSync(order.id).driveState, 'sent');
});

// Notion sửa tay về Còn hàng sau khi Radar đã ghi bán xong.
async function reopenedFixture(t) {
  const f = fixture(t), { Reopened } = require('../src/reopened'), { SaleCheck } = require('../src/sale-check');
  f.db.saveSettings({ saleCheckBaselineAt:1 });
  const check = f.remover.saleCheck = new SaleCheck({ db:f.db, inventory:f.inventory });
  const reopened = check.reopened = new Reopened({ db:f.db, sales:f.sales, inventory:f.inventory, poster:{ store:f.st } });
  const order = f.remover.record(f.body);
  f.remover.photos.push();
  await f.inventory.pushOne();
  assert.equal(f.sales.orderSync(order.id).notionState, 'sent');
  const sync = status => f.db.upsertItems([{ ...item, status, qty:1 }], { replace:true, notion:true });
  sync('Đã bán');
  assert.equal(check.count(), 0);
  sync('Còn hàng');
  return { ...f, f, check, reopened, order, sync };
}

test('Notion về Còn hàng sau khi bán: khách trả thì bỏ lần bán, dọn Notion và trả ảnh', async t => {
  const { f, check, reopened, order } = await reopenedFixture(t);
  assert.equal(check.count(), 1);
  assert.deepEqual(check.list().reopened.map(r => [r.itemId, r.buyer, r.price]), [[ITEM, customer.buyer, 3800000]]);
  await assert.rejects(reopened.answer({ itemId:ITEM, action:'return' }), { http:400 });
  f.mock.pages[ITEM].properties['Trạng Thái'].select.name = 'Còn hàng';
  await reopened.answer({ itemId:ITEM, action:'return', confirm:true });
  await f.inventory.pushOne();
  assert.ok(f.sales.orderSync(order.id).cancelledAt);
  const page = f.mock.pages[ITEM].properties;
  assert.deepEqual([page['Giá Bán'].number, page['Ngày Bán'].date, page[RELATION].relation], [null, null, []]);
  assert.deepEqual({ ...f.local() }, { status:'Còn hàng', price:item.price });
  assert.ok(fs.existsSync(f.source));
  assert.equal(check.count(), 0);
});

test('Notion về Còn hàng sau khi bán: nhập thêm thì giữ doanh thu cũ, món mở lại như cây mới', async t => {
  const { f, check, reopened, order, sync } = await reopenedFixture(t);
  const revenue = () => f.db.db.prepare('SELECT SUM(amount) n FROM sales_order WHERE cancelledAt=0').get().n;
  await reopened.answer({ itemId:ITEM, action:'restock', confirm:true });
  assert.equal(check.count(), 0);
  assert.equal(revenue(), 3800000);
  const old = f.sales.orderSync(order.id);
  assert.equal(old.itemId, 'trade:cu' + order.id);
  assert.equal(old.buyer, customer.buyer);
  sync('Còn hàng');
  f.inventory.refreshDrive();
  assert.deepEqual({ ...f.local() }, { status:'Còn hàng', price:item.price });
  assert.equal(f.drive.dirSold(ITEM), false);
  assert.equal(f.drive.linkedDir(ITEM), '');
  assert.equal(f.st.job(f.job).active, 0);
  assert.equal(f.sales.stockIssue(ITEM), '');

  // Bán cây mới ở cùng dòng: hai lần bán đứng riêng.
  const next = f.remover.record({ ...f.body, price:'4m', recordKey:randomUUID() });
  assert.notEqual(next.id, order.id);
  assert.equal(revenue(), 7800000);
  await assert.rejects(reopened.answer({ itemId:ITEM, action:'restock', confirm:true }), /đã được xử lý/);
});
