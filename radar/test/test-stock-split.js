'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const { randomUUID } = require('node:crypto');
const tmp = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(tmp, 'lcr-split-test-'));
process.env.LCR_DATA_DIR = data;
after(() => { if (path.dirname(fs.realpathSync(data)) === tmp) fs.rmSync(data, { recursive:true, force:true }); });

const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { SalesStore } = require('../src/sales');
const { PostStore } = require('../src/poster');
const { InventorySync } = require('../src/inventory-sync');
const { ItemRemover } = require('../src/item-remove');
const { Consign } = require('../src/consign');
const { StockSplit } = require('../src/stock-split');
const { createFreshCheck } = require('../src/fresh-item');
const finance = require('../src/order-finance');
const M = require('../src/match');
const { Settings } = require('../src/web/settings');
const { createWeb } = require('../src/web/routes');
const { orderInvoice } = require('../src/web/invoice');
const { mockNotionSale, INVENTORY, CSKH, ITEM, RELATION } = require('./notion-sale-fixture');

const database = '1'.repeat(32), sourceDir = 'Kho/Ngọn/Ngọn Mẫu';
const customer = { buyer:'Khách Thử', facebookLink:'https://www.facebook.com/profile.php?id=10002131' };
const dropped = () => new Error('Notion không trả lời');
const title = name => ({ type:'title', title:[{ plain_text:name }] });

function fixture(t, qty = 3) {
  const root = fs.mkdtempSync(path.join(data, 'run-'));
  fs.mkdirSync(path.join(root, sourceDir), { recursive:true });
  fs.writeFileSync(path.join(root, sourceDir, 'test.jpg'), 'Ảnh thử');
  const mock = mockNotionSale(), f = { mock, now:Date.now(), fail:null, made:0 };
  const page = mock.pages[ITEM];
  Object.assign(page.properties, { 'Tên':title('Ngọn Mẫu'), 'Số lượng':{ type:'number', number:qty }, 'Giá Thu':{ type:'number', number:1000000 },
    'Giá up':{ type:'number', number:null }, 'Hãng':{ type:'select', select:{ id:'x', name:'Hãng Mẫu', color:'red' } },
    STT:{ type:'unique_id', unique_id:{ number:12 } }, 'Full cây':{ type:'checkbox', checkbox:true }, 'Tiền lời ':{ type:'formula', formula:{ number:5 } } });
  function notion(token, url, method = 'GET', body) {
    if (url === '/v1/pages' && method === 'POST' && body.parent.data_source_id === INVENTORY) {
      mock.calls.push({ path:url, method, body });
      const id = 'd' + String(++f.made).padStart(31, '0'), created = mock.makeStock(id);
      created.created_time = new Date(f.now).toISOString();
      created.url = 'https://www.notion.so/' + id;
      created.properties.STT = { type:'unique_id', unique_id:{ number:40 + f.made } };
      for (const [name, value] of Object.entries(body.properties)) {
        const type = Object.keys(value)[0];
        created.properties[name] = { type, ...structuredClone(value) };
      }
      created.properties['Tên'] = title(body.properties['Tên'].title.map(p => p.text.content).join(''));
      return structuredClone(created);
    }
    if (url === '/v1/data_sources/' + INVENTORY + '/query') {
      mock.calls.push({ path:url, method, body });
      return { results:structuredClone(Object.values(mock.pages).filter(p => p.parent.data_source_id === INVENTORY && p.id !== ITEM)) };
    }
    return mock.request(token, url, method, body);
  }
  const request = async (...args) => f.fail ? f.fail(notion, ...args) : notion(...args);
  const db = new DB(':memory:'), drive = new DriveLink(db), sales = new SalesStore(db, drive), st = new PostStore(db);
  const inventory = new InventorySync(db, drive, { sales,
    markAvailable:(token, id, scope, guard, _, sale) => M.notionRestoreStock(token, id, scope, guard, request, sale),
    fetchInventory:async () => ({ sourceId:INVENTORY, items:[] }) });
  const consign = new Consign({ poster:{ store:st }, drive });
  st.dirSold = id => drive.dirSold(id);
  st.salesStockIssue = id => sales.activeOrder(id) ? 'Món đã chốt trên LC Radar' : sales.hold(id) ? 'Món đang được giữ cọc' : '';
  const split = new StockSplit({ db, sales, inventory, request, now:() => f.now });
  const remover = new ItemRemover({ db, drive, sales, inventory, poster:{ store:st }, split,
    sell:(token, id, scope, info) => M.notionSellItem(token, id, scope, info, request) });
  inventory.saleWorkflow = remover;
  t.after(() => { inventory.stop(); db.db.close(); });
  db.upsertItems([{ id:ITEM, name:'Ngọn Mẫu', status:'Còn hàng', price:4200000, cost:1000000, stt:12, qty }], { replace:true, notion:true });
  db.saveSettings({ notionToken:'secret_mock', notionDb:database, notionSource:INVENTORY,
    notionSyncedKey:database + ':' + INVENTORY, notionSyncedSource:INVENTORY, driveRoot:root });
  drive.sync();
  drive.setLink(ITEM, sourceDir);
  db.db.prepare('INSERT OR REPLACE INTO item_entry(ref,entered) VALUES(?,?)').run('i:' + ITEM, '2026-11-01');
  const x = db.db;
  Object.assign(f, { db, x, drive, consign, sales, st, inventory, remover, split, request, root, page,
    body:(more = {}) => ({ itemId:ITEM, ...customer, date:'2026-12-10', price:'3m8', confirm:true, recordKey:randomUUID(), ...more }),
    sell:async body => remover.record(await remover.takeOne(body)),
    row:id => x.prepare('SELECT * FROM items WHERE id=?').get(id),
    splits:() => x.prepare('SELECT * FROM stock_split').all(),
    posts:() => mock.calls.filter(c => c.path === '/v1/pages' && c.method === 'POST' && c.body.parent.data_source_id === INVENTORY),
    left:() => page.properties['Số lượng'].number });
  return f;
}

test('ghi bán một trong ba cây: tách dòng riêng, dòng gốc còn hai và bài vẫn đăng', async t => {
  const f = fixture(t), job = f.st.saveJob({ itemId:ITEM, title:'Ngọn Mẫu', acc:'ba', active:true, captions:{ ba:'Bán ngọn' } });
  assert.equal(f.remover.recordPreview(ITEM).qty, 3);
  const body = f.body(), order = await f.sell(body), id = order.itemId;
  assert.notEqual(id, ITEM);
  assert.equal(order.left, 2);
  assert.equal(order.sourceId, ITEM);
  assert.equal(f.left(), 2);
  assert.deepEqual([f.row(ITEM).status, f.row(ITEM).qty, f.row(ITEM).price], ['Còn hàng', 2, 4200000]);
  const sold = f.row(id);
  assert.deepEqual([sold.status, sold.qty, sold.cost, sold.stt], ['Đã bán', 1, 1000000, 41]);
  assert.equal(f.x.prepare('SELECT entered FROM item_entry WHERE ref=?').get('i:' + id).entered, '2026-11-01');
  assert.equal(f.st.stockIssue(f.st.job(job)), '');

  const sent = f.posts()[0].body.properties;
  assert.deepEqual(Object.keys(sent).sort(), ['Full cây','Giá Thu','Hãng','Số lượng','Trạng Thái','Tên'].sort());
  assert.deepEqual(sent['Hãng'], { select:{ name:'Hãng Mẫu' } });
  assert.deepEqual(sent['Số lượng'], { number:1 });

  assert.equal((await f.sell(body)).id, order.id);
  assert.equal(f.posts().length, 1);
  f.remover.photos.push();
  await f.inventory.pushOne();
  const done = f.sales.orderSync(order.id);
  assert.deepEqual([done.notionState, done.driveState], ['sent', 'skipped']);
  const saved = f.mock.pages[id].properties;
  assert.deepEqual([saved['Trạng Thái'].select.name, saved['Giá Bán'].number, saved[RELATION].relation.length], ['Đã bán', 3800000, 1]);
  assert.equal(f.page.properties['Trạng Thái'].select.name, 'Còn hàng');
  assert.equal(f.page.properties['Giá Bán'].number, null);
  assert.ok(fs.existsSync(path.join(f.root, sourceDir, 'test.jpg')));
});

test('cây cuối cùng và ô để trống ghi bán ngay trên dòng gốc', async t => {
  const f = fixture(t, 2);
  await f.sell(f.body());
  assert.equal(f.row(ITEM).qty, 1);
  const last = await f.sell(f.body());
  assert.equal(last.itemId, ITEM);
  assert.equal(last.left, undefined);
  assert.equal(f.row(ITEM).status, 'Đã bán');
  assert.equal(f.posts().length, 1);
  const blank = fixture(t, null);
  assert.equal((await blank.sell(blank.body())).itemId, ITEM);
  assert.equal(blank.posts().length, 0);
});

test('vừa sửa số trên Notion mà máy chưa đồng bộ thì vẫn theo số mới', async t => {
  const f = fixture(t, 1);
  f.page.properties['Số lượng'].number = 4;
  assert.equal((await f.sell(f.body())).left, 3);
  const less = fixture(t, 3);
  less.page.properties['Số lượng'].number = 1;
  assert.equal((await less.sell(less.body())).itemId, ITEM);
  assert.equal(less.posts().length, 0);
});

test('phiếu sai hoặc chưa nối Notion thì không tách và không để lại hồ sơ khách', async t => {
  const f = fixture(t);
  await assert.rejects(f.sell(f.body({ price:'' })), /giá bán/);
  await assert.rejects(f.sell(f.body({ facebookLink:'' })), /Facebook/);
  f.page.properties['Trạng Thái'].select.name = 'Đã bán';
  await assert.rejects(f.sell(f.body()));
  f.page.properties['Trạng Thái'].select.name = 'Còn hàng';
  await f.split.fresh([ITEM]);
  f.db.saveSettings({ notionToken:'' });
  await assert.rejects(f.sell(f.body()), /Đồng bộ Kho Notion/);
  assert.equal(f.posts().length, 0);
  assert.equal(f.splits().length, 0);
  assert.equal(f.x.prepare('SELECT COUNT(*) n FROM sales_lead').get().n, 0);
  assert.equal(f.x.prepare('SELECT COUNT(*) n FROM sales_order').get().n, 0);
});

test('mất phản hồi lúc tạo dòng: chờ, tìm lại dòng đã tạo, không tách hai lần', async t => {
  const f = fixture(t), body = f.body();
  f.fail = (notion, token, url, method, sent) => {
    const result = notion(token, url, method, sent);
    if (url === '/v1/pages' && sent?.parent.data_source_id === INVENTORY) throw dropped();
    return result;
  };
  await assert.rejects(f.sell(body), /Chưa tách được/);
  f.fail = null;
  await assert.rejects(f.sell(body), /Đang chờ Notion/);
  assert.equal(f.left(), 3);
  f.now += 61000;
  const order = await f.sell(body);
  assert.equal(f.posts().length, 1);
  assert.equal(f.left(), 2);
  assert.equal(order.itemId, 'd' + '1'.padStart(31, '0'));
});

test('mất mạng trước khi tới Notion thì tạo lại, Notion từ chối thì thử lại được ngay', async t => {
  const f = fixture(t), body = f.body();
  const blocked = error => (notion, token, url, method, sent) => {
    if (url === '/v1/pages' && sent.parent.data_source_id === INVENTORY) throw error;
    return notion(token, url, method, sent);
  };
  f.fail = blocked(dropped());
  await assert.rejects(f.sell(body), /Chưa tách được/);
  f.fail = null;
  f.now += 61000;
  assert.equal((await f.sell(body)).left, 2);
  assert.equal(f.made, 1);
  const g = fixture(t);
  g.fail = blocked(Object.assign(new Error('sai quyền secret_abc'), { status:403 }));
  await assert.rejects(g.sell(g.body()), e => /sai quyền ••••/.test(e.message));
  g.fail = null;
  assert.equal(g.splits().length, 0);
  assert.equal((await g.sell(g.body())).left, 2);
});

for (const applied of [false, true]) test('mất mạng lúc trừ số, Notion ' + (applied ? 'đã' : 'chưa') + ' ghi: lần sau làm tiếp đúng một lần', async t => {
  const f = fixture(t);
  f.fail = (notion, token, url, method, sent) => {
    if (method !== 'PATCH') return notion(token, url, method, sent);
    if (applied) notion(token, url, method, sent);
    throw dropped();
  };
  await assert.rejects(f.sell(f.body()), /chưa trừ được/);
  f.fail = null;
  const order = await f.sell(f.body());   // đóng khung rồi mở lại nên khoá phiếu đã khác
  assert.equal(order.left, 2);
  assert.equal(f.left(), 2);
  assert.equal(f.made, 1);
  assert.deepEqual(f.splits().map(s => s.state), ['done']);
});

test('tách xong mà chưa ghi được đơn thì lần sau dùng lại cây đã tách', async t => {
  const f = fixture(t), first = await f.remover.takeOne(f.body());
  const order = await f.sell(f.body());
  assert.equal(order.itemId, first.itemId);
  assert.equal(f.made, 1);
  assert.equal(f.left(), 2);
});

test('hai lần bấm cùng lúc chỉ tách một cây', async t => {
  const f = fixture(t), body = f.body();
  const results = await Promise.allSettled([f.sell(body), f.sell(body)]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(f.made, 1);
  assert.equal(f.left(), 2);
});

test('khách giữ cọc một cây: các cây còn lại vẫn bán, chốt khách cọc thì trừ đúng hồ sơ', async t => {
  const f = fixture(t);
  const lead = Number(f.x.prepare(`INSERT INTO sales_lead (name,personId,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES('Khách Thử','10002131','deposit',?,3900000,500000,1,1)`).run(ITEM).lastInsertRowid);
  assert.equal(f.sales.stockIssue(ITEM), '');
  assert.equal(f.db.itemsInStock().length, 1);
  const other = await f.sell(f.body({ buyer:'Khách Khác', facebookLink:'https://www.facebook.com/profile.php?id=10009999' }));
  assert.equal(other.left, 2);
  assert.equal(f.sales.lead(lead).itemId, ITEM);
  const preview = f.remover.recordPreview(ITEM, lead);
  assert.equal(preview.deposit, 500000);
  const order = await f.sell(f.body({ leadId:lead, revision:preview.revision, price:preview.price }));
  assert.equal(order.deposit, 500000);
  assert.deepEqual([f.sales.lead(lead).stage, f.sales.lead(lead).itemId], ['won', order.itemId]);
  assert.equal(f.left(), 1);
  // Còn một cây thì giữ cọc chặn món như trước.
  f.x.prepare("INSERT INTO sales_lead (name,stage,itemId,quote,deposit,createdAt,updatedAt) VALUES('Khách Ba','deposit',?,1,1,1,1)").run(ITEM);
  assert.match(f.sales.stockIssue(ITEM), /giữ cọc/);
});

test('số lượng 0 thì không đăng, không bán; đổi số không báo đổi giá', async t => {
  const f = fixture(t);
  for (const [number, expected] of [[0, 0], [null, 1], [undefined, 1], [2.9, 2], [-1, 0]]) {
    assert.equal(M.stockQty({ properties:{ ' số lượng ':{ number } } }), expected);
  }
  assert.equal(M.stockQty({ properties:{} }), 1);
  assert.equal(M.stockStatus('Ngọn', 'Còn hàng', 0), 'Chưa xác nhận');
  assert.equal(M.stockStatus('Ngọn', 'Đã bán', 0), 'Đã bán');
  const check = createFreshCheck({ db:f.db, request:f.request, ttl:0 });
  const logs = [];
  f.db.log = (_, text) => logs.push(text);
  f.page.properties['Số lượng'].number = 5;
  await check([ITEM]);
  assert.equal(f.row(ITEM).qty, 5);
  assert.deepEqual(logs, []);
  f.page.properties['Số lượng'].number = 0;
  await check([ITEM]);
  assert.equal(f.row(ITEM).status, 'Chưa xác nhận');
  assert.equal(f.db.itemsInStock().length, 0);
});

test('vốn tồn nhân theo số cây, bán bớt thì giảm đúng một cây', async t => {
  const f = fixture(t), capital = () => finance.report(f.x, 'capital');
  assert.equal(capital().totals.capital, 3000000);
  assert.deepEqual([capital().rows[0].name, capital().rows[0].cost], ['Ngọn Mẫu ×3', 3000000]);
  await f.sell(f.body());
  assert.equal(capital().totals.capital, 2000000);
});

test('hoàn đơn trả cây về dòng riêng, dòng gốc giữ nguyên số', async t => {
  for (const written of [false, true]) {
    const f = fixture(t), order = await f.sell(f.body()), scope = f.inventory.writableScope();
    const lead = f.sales.lead(f.x.prepare('SELECT leadId FROM sales_order WHERE id=?').get(order.id).leadId);
    f.remover.photos.push();
    if (written) {
      await f.inventory.pushOne();
      f.sales.requestNotionUndo(lead.id, lead.revision, 'Khách trả lại', scope);
    } else f.sales.cancelOrder(lead.id, lead.revision, 'Khách trả lại', row => f.remover.photos.giveBack(row));
    await f.inventory.pushOne();
    assert.ok(f.sales.orderSync(order.id).cancelledAt);
    assert.deepEqual([f.row(order.itemId).status, f.row(ITEM).qty, f.left()], ['Còn hàng', 2, 2]);
    assert.equal(f.mock.pages[order.itemId].properties['Trạng Thái'].select.name, 'Còn hàng');
    assert.ok(fs.existsSync(path.join(f.root, sourceDir, 'test.jpg')));
  }
});

test('hoá đơn một món và nhiều món đều chỉ trừ một cây, mã và bài đăng theo dòng gốc', async t => {
  const f = fixture(t), post = Number(f.x.prepare(`INSERT INTO ppost(jobId,itemId,acc,gid,groupName,status,link,postedAt,text)
    VALUES(1,?,'ba','g1','Nhóm thử','ok','https://facebook.com/groups/g1/posts/1',?,'Bán ngọn')`).run(ITEM, Date.now() - 1e6).lastInsertRowid);
  new Settings(f.db).save({ driveRoot:f.root });
  f.db.saveSettings({ notionCustomerSource:CSKH });
  const request = async (token, url, method, body) => {
    if (url.endsWith(CSKH)) return { properties:{ 'Giá chốt LC':{ type:'number' } } };
    if (url.endsWith(CSKH + '/query')) return { results:[] };
    if (body?.parent?.data_source_id === CSKH) return { id:'c'.repeat(32) };
    return f.request(token, url, method, body);
  };
  const { routes } = createWeb({ db:f.db, inventory:f.inventory, remover:f.remover, consign:f.consign, request, dataDir:data, runSaleSync() {} });
  const bill = { buyer:'Khách Thử', date:'2026-12-10', facebookLink:customer.facebookLink, template:'', payMode:'ck', ship:'', deposit:'' };
  const single = await routes['POST /api/web/invoice']({ ...bill, id:ITEM, price:'3m8', record:true, sold:true, confirm:true });
  assert.equal(f.left(), 2);
  assert.equal(f.sales.orderSync(single.orderId).sourceId, ITEM);
  const receipt = await orderInvoice(f.remover, { id:single.orderId, revision:f.sales.orderSync(single.orderId).payment.revision, template:'' },
    new Settings(f.db).config(), {});
  assert.match(receipt.image, /^data:image/);
  const { key } = await routes['POST /api/web/invoice']({ ...bill, lines:[{ id:ITEM, price:'3m7' }, { manual:true, name:'Phấn', price:'50k' }] });
  const paid = await routes['POST /api/web/invoice-confirm']({ key, sold:true, confirm:true });
  assert.equal(paid.orderIds.length, 1);
  assert.equal(f.left(), 1);
  assert.equal(f.row(ITEM).status, 'Còn hàng');
  assert.deepEqual(await routes['POST /api/web/invoice-confirm']({ key, sold:true, confirm:true }), paid);
  assert.equal(f.made, 2);

  const outcomes = require('../src/post-outcomes').routes(f.x);
  const options = outcomes['GET /api/post/order-options'](null, new URL('http://local/?id=' + single.orderId));
  assert.equal(options.length, 0);   // ngày chốt trước lúc đăng bài nên chưa nhận
  f.x.prepare('UPDATE ppost SET postedAt=? WHERE id=?').run(Date.parse('2026-12-09T03:00:00Z'), post);
  assert.deepEqual(outcomes['GET /api/post/order-options'](null, new URL('http://local/?id=' + single.orderId)).map(p => p.id), [post]);
});

test('kéo thư mục dòng ba cây sang Đã Bán: phải chọn bán 1 cây hay cả 3', async t => {
  for (const count of ['one', 'all']) {
    const f = fixture(t), soldDir = path.join(f.root, 'Đã Bán/Ngọn/Ngọn Mẫu');
    const { SaleCheck } = require('../src/sale-check');
    f.db.saveSettings({ saleCheckBaselineAt:1 });
    f.remover.saleCheck = new SaleCheck({ db:f.db, inventory:f.inventory, now:() => Date.parse('2026-12-20T05:00:00Z') });
    const job = f.st.saveJob({ itemId:ITEM, title:'Ngọn Mẫu', acc:'ba', active:true, captions:{ ba:'Bán ngọn' } });
    fs.mkdirSync(path.dirname(soldDir), { recursive:true });
    fs.renameSync(path.join(f.root, sourceDir), soldDir);
    f.drive.sync();
    f.st.setSold(job, true);   // server làm việc này khi thấy thư mục đổi chỗ
    f.x.prepare("UPDATE items SET notionSaleStatus='Còn hàng'").run();
    f.remover.saleCheck.scan();
    assert.equal((await f.remover.preview(ITEM, { complete:true })).qty, 3);

    const form = { ...f.body(), reason:'ban', complete:true, notion:true, drive:true };
    await assert.rejects(f.remover.remove(form), /bán 1 cây hay cả 3 cây/);
    assert.equal(f.row(ITEM).status, 'Còn hàng');
    const result = await f.remover.remove({ ...form, count });
    const saved = f.st.job(job);
    if (count === 'one') {
      const order = f.sales.orderSync(result.recordOrderId);
      assert.notEqual(order.itemId, ITEM);
      assert.deepEqual([f.row(ITEM).status, f.row(ITEM).qty, f.left()], ['Còn hàng', 2, 2]);
      assert.deepEqual([saved.status, saved.active, f.st.stockIssue(saved)], ['dang', 1, '']);
      assert.ok(fs.existsSync(path.join(f.root, sourceDir, 'test.jpg')));
      assert.equal(f.remover.saleCheck.count(), 0);
      assert.equal(finance.report(f.x, 'capital').totals.capital, 2000000);
      assert.deepEqual((await f.remover.remove({ ...form, count })).recordOrderId, order.id);   // bấm lại không bán thêm
      assert.equal(f.left(), 2);
    } else {
      assert.equal(result.ok, true, JSON.stringify(result.steps));
      assert.equal(f.row(ITEM).status, 'Đã bán');
      const { sales } = require('../src/market-capital');
      const [row] = sales(f.x, f.db.cdict(), '', Date.parse('2026-12-20T05:00:00Z'));
      assert.deepEqual([row.price, row.cost], [3800000, 3000000]);
    }
  }
});

test('Notion đã ghi cả dòng là Đã bán thì không tách 1 cây được, báo cách sửa', async t => {
  const f = fixture(t);
  f.x.prepare("UPDATE items SET notionSaleStatus='Đã bán',status='Đã bán'").run();
  await assert.rejects(f.remover.remove({ ...f.body(), reason:'ban', complete:true, count:'one' }), /sửa dòng đó về Còn hàng/);
});
