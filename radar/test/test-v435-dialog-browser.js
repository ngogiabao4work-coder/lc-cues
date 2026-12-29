'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright-core');
const { ITEM, INVENTORY } = require('./notion-sale-fixture');

const temp = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(temp, 'lc435-dialog-'));
process.env.LCR_DATA_DIR = dir;
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { DriveLink } = require('../src/drive');
const { SalesStore } = require('../src/sales');
const { DatabaseSync } = require('node:sqlite');
const dbFile = path.join(dir, 'radar.db');
const stock = { id: ITEM, name: 'Ngọn Revo 12.4', status: 'Còn hàng', price: 2000000 };
const other = { id:'a'.repeat(31) + '2', name:'Chuôi thử chốt từ khách', status:'Còn hàng', price:4600000 };
const published = { id:'published', name:'Chuôi thử đã lên', status:'Còn hàng', price:2900000 };
const stockRows = [stock, other, published];
const root = path.join(dir, 'drive'), folder = 'Kho/Ngọn/Revo 12.4';
const missing = 'CSKH chưa có cột Facebook (URL) hoặc chưa chia sẻ cho app – thêm rồi bấm Thử lại';
const profile = 'https://www.facebook.com/quang.nguyen.123';
let child, base, browser, leadId;

before(async () => {
  fs.mkdirSync(path.join(root, ...folder.split('/')), { recursive: true });
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yWioAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(path.join(root, ...folder.split('/'), 'photo.png'), pixel);
  const db = new DB(), st = new PostStore(db), drive = new DriveLink(db);
  new SalesStore(db, drive);
  leadId = Number(db.db.prepare(`INSERT INTO sales_lead (name,personId,stage,itemId,quote,createdAt,updatedAt)
    VALUES ('Lê Minh','10002132','quoted',?,4450000,1,1)`).run(other.id).lastInsertRowid);
  db.upsertItems(stockRows, { replace:true });
  db.saveSettings({ driveRoot: root, notionToken: 'secret_fixture', notionDb: '1'.repeat(32), notionSource: INVENTORY,
    notionSyncedKey: '1'.repeat(32) + ':' + INVENTORY, notionSyncedSource: INVENTORY,
    notionSyncAt: Date.now(), postAuto: false, commentBg: false, autoStart: false, aiKey: '', postWaitLater:{[other.id]:{reason:'Chờ chụp lại',at:Date.now()}} });
  drive.sync();
  drive.setLink(ITEM, folder);
  st.saveJob({ title: stock.name, itemId: ITEM, acc: 'ba', active: true, captions: { ba: 'Ngọn thử' } });
  const publishedJob = st.saveJob({ title: 'Chuôi thử đã lên', itemId: 'published', acc: 'ba', active: true, captions: { ba: 'Chuôi thử' } });
  db.db.prepare("INSERT INTO ppost (jobId,itemId,acc,gid,status,link,postedAt) VALUES (?,'published','ba','sample','ok','https://www.facebook.com/groups/sample/posts/1',?)").run(publishedJob, Date.now());
  db.db.close();

  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  base = 'http://127.0.0.1:' + port;
  const entry = [
    "const M = require('./src/match');",
    "const {mockNotionSale, INVENTORY, CSKH, RELATION} = require('./test/notion-sale-fixture');",
    "const fake = mockNotionSale();",
    "const stocks = " + JSON.stringify(stockRows) + ";",
    "fake.makeStock(stocks[1].id);",
    "const {notionSaleSchema, notionSellItem, fetchNotionCustomer, notionRestoreStock} = M;",
    "M.notionRestoreStock = (t,i,s,guard) => notionRestoreStock(t,i,s,guard,fake.request);",
    "M.notionSaleSchema = (t, s) => notionSaleSchema(t, s, fake.request);",
    "M.notionSellItem = (t, i, s, o) => notionSellItem(t, i, s, o, fake.request);",
    "M.fetchNotionCustomer = (t, i, s) => fetchNotionCustomer(t, i, s, fake.request);",
    "M.fetchNotionInventory = async () => ({sourceId: INVENTORY, customerSource: CSKH, items: stocks.map(s => { const page = fake.pages[s.id]; return page ? {...s,status:page.properties['Trạng Thái'].select.name,customerIds:page.properties[RELATION].relation.map(v=>v.id)} : s; })});",
    "M.notionSetDate = async () => { throw new Error('Ghi ngày đăng ngoài phạm vi kiểm thử'); };",
    "process.on('message', missing => { if (missing) delete fake.customers.Facebook; else fake.customers.Facebook = {type:'url'}; process.send('schema'); });",
    "require('./server').server.on('listening', () => process.send('ready'));"
  ].join('\n');
  child = spawn(process.execPath, ['-e', entry], { cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), LCR_TEST: '1', LCR_HEADLESS: '1' },
    stdio: ['ignore','ignore','inherit','ipc'], windowsHide: true });
  assert.equal((await once(child, 'message', { signal: AbortSignal.timeout(15000) }))[0], 'ready');
  browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined });
});

after(async () => {
  await browser?.close();
  if (child?.exitCode === null) {
    const exited = once(child, 'exit');
    await fetch(base + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(1600) }).catch(() => {});
    await Promise.race([exited, wait(2000)]);
    if (child.exitCode === null) { child.kill(); await exited; }
  }
  if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true });
});

async function pageAt(t, width) {
  const page = await browser.newPage({ viewport: { width, height: width === 640 ? 844 : 900 }, locale: 'vi-VN', timezoneId: 'Asia/Bangkok' });
  t.after(() => page.close());
  await page.route('**/*', request => new URL(request.request().url()).origin === base ? request.continue() : request.abort());
  await page.addInitScript(() => localStorage.setItem('lcr_posub', 'wait'));
  await page.goto(base + '/#post');
  await page.locator('#po_sub [data-p=wait]').click();
  return page;
}

async function schema(missing) {
  const response = once(child, 'message', { signal: AbortSignal.timeout(5000) });
  child.send(missing);
  assert.equal((await response)[0], 'schema');
}

test('màn Đã bán hiển thị giá và link đúng ở 1280px và 640px', async t => {
  const shots = process.env.LCR_435_SCREENSHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  for (const width of [1280, 640]) {
    const page = await pageAt(t, width), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.locator('#pw_chips [data-k=can]').waitFor({ timeout: 5000 });
    assert.equal(await page.locator('#pw_chips [data-k=posted]').count(), 0, 'món đã bật đăng chỉ nằm ở Bài đăng');
    assert.equal(await page.locator('#pw_chips [data-k=caption]').count(),0);
    const waiting = await (await page.request.get(base+'/api/post/waiting')).json();
    assert.deepEqual(waiting.rows.filter(r=>r.live).map(r=>r.id),[published.id]);
    assert.doesNotMatch(await page.locator('#pw_list').innerText(), /Chuôi thử đã lên/);
    await page.locator('#po_sub [data-p=jobs]').click();
    const card = page.locator('#po_jobs tr').filter({ hasText: stock.name });
    const more = card.locator('.po-job-more');
    await more.click();
    const trigger = card.getByRole('button', { name:'Ghi bán', exact:true });
    await trigger.click();
    const sale = page.locator('#sale_record'), submit = sale.getByRole('button', { name:'Lưu đơn', exact:true });
    await sale.locator('[name=buyer]').fill('Quang Nguyễn');
    await sale.locator('[name=price]').fill('1m8');
    await sale.locator('[name=facebookLink]').fill('https://zalo.me/123', { timeout: 3000 });
    await submit.click();
    assert.match(await sale.locator('#sr_facebookLink_error').innerText(), /link trang cá nhân/);
    await sale.locator('[name=facebookLink]').fill('https://m.facebook.com/quang.nguyen.123?mibextid=abc');
    assert.equal(await sale.locator('#sr_facebookLink_error').isHidden(), true);
    const priceField = sale.locator('[name=price]');
    const priceHint = sale.locator('#sr_price_hint');
    assert.equal(await priceHint.innerText(), '1m8');
    await priceField.fill('1.805.000');
    assert.equal(await priceHint.innerText(), '1m805');
    await priceField.fill('950k');
    assert.equal(await priceHint.innerText(), '950k');
    await priceField.fill('1m8');
    await sale.getByText('Thêm ghi chú').click();
    await sale.locator('[name=note]').fill('Hẹn lấy tại cửa hàng');
    await sale.locator('[name=note]').blur();
    await submit.scrollIntoViewIfNeeded();
    const box = await submit.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= (width === 640 ? 844 : 900), JSON.stringify(box));
    assert.equal(await sale.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.deepEqual(errors, []);
    if (shots) await page.screenshot({ path: path.join(shots, 'da-ban-' + width + '.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await sale.waitFor({ state:'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('.po-job-more'));
  }
});

test('Đăng bài khóa tồn và chuyển ảnh, mở lại đơn rồi thử riêng bước Notion', async t => {
  await schema(true);
  const page = await pageAt(t, 1280), sent = [];
  await page.locator('#po_sub [data-p=jobs]').click();
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().startsWith(base + '/api/sales/record')) sent.push(request.postDataJSON());
  });
  await page.locator('#po_jobs tr').filter({ hasText:stock.name }).locator('.po-job-more').click();
  await page.locator('#po_jobs tr').filter({ hasText:stock.name }).getByRole('button', { name:'Ghi bán', exact:true }).click({ timeout:5000 });
  const sale = page.locator('#sale_record'), submit = sale.getByRole('button', { name:'Lưu đơn', exact:true });
  await sale.locator('[name=buyer]').fill('Quang Nguyễn');
  await sale.locator('[name=price]').fill('950k');
  await sale.locator('[name=facebookLink]').fill('fb.com/quang.nguyen.123');
  await sale.locator('[name=date]').fill('2026-12-09');
  await sale.getByText('Thêm ghi chú').click();
  await sale.locator('[name=note]').fill('Giao tại cửa hàng');
  await submit.click();
  const retry = sale.getByRole('button', { name:'Thử lại bước đang vướng' });
  await retry.waitFor({ timeout:12000 });
  assert.equal(sent[0].price, 950000);
  assert.equal(sent[0].date, '2026-12-09');
  assert.equal(sent[0].facebookLink, profile);
  assert.ok((await sale.locator('#sr_notion').innerText()).includes(missing));
  assert.match(await sale.locator('#sr_stock').innerText(), /Đã bán/);
  assert.match(await sale.locator('#sr_drive').innerText(), /Đã chuyển sang Đã Bán/);
  assert.equal(await sale.locator('[data-step="notion"]').getAttribute('data-tone'), 'warning');
  assert.equal(await sale.locator('[data-step="drive"]').getAttribute('data-tone'), 'done');
  assert.ok(fs.existsSync(path.join(root, 'Đã Bán', 'Ngọn', 'Revo 12.4', 'photo.png')));
  if (process.env.LCR_435_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.LCR_435_SCREENSHOTS, 'ket-qua-cho-notion.png'), animations: 'disabled' });
  }
  await sale.getByRole('button', { name:'Đóng', exact:true }).click();
  await page.reload();
  await page.locator('#po_sub [data-p=jobs]').click();
  const job = page.locator('#po_jobs tr').filter({ hasText:stock.name });
  await job.waitFor({ state:'attached' });
  assert.equal(await job.isVisible(), false, 'món đã bán không còn nằm trong danh sách đang bán');
  await page.locator('#po_filter').selectOption('sold');
  await job.locator('.po-job-more').click();
  await job.getByRole('button', { name:'Xem đơn bán' }).click();
  await retry.waitFor();
  await schema(false);
  await retry.click();
  await sale.locator('#sr_notion').getByText('Đã xác nhận', { exact:true }).waitFor({ timeout:12000 });
  assert.match(await sale.locator('#sr_notion').innerText(), /Giá, ngày bán và khách/);
  assert.deepEqual(Object.keys(sent[1]), ['id']);
  assert.equal(sent.length, 2);
  assert.equal(await sale.locator('#sr_lead').count(),0);
  const result = sale.locator('#sr_steps');
  assert.deepEqual(await result.locator('[data-tone]').evaluateAll(rows => rows.map(row => row.dataset.tone)), ['done', 'done', 'done', '']);
  // Web lấy từ số Kho đang so: chưa rõ, còn hiện (đăng lại được ngay tại đây), rồi đã gỡ.
  const web = result.locator('[data-step=web]'), close = sale.getByRole('button', { name:'Đóng', exact:true });
  await web.getByText('Chưa kiểm tra được').waitFor();
  let state = { publishedAt:1, gone:[{ code:'321', name:'x' }], checking:false, busy:false, auto:false, error:'' }, code = '321';
  await page.route('**/api/warehouse', r => r.fulfill({ json:{ rows:[], web:state } }));
  await page.route('**/api/sales/order-sync?*', async r => { const res = await r.fetch(); await r.fulfill({ json:{ ...await res.json(), code } }); });
  const reopen = async () => { await close.click(); await page.evaluate(id => saleRecord.view(id), sent[1].id); };
  await reopen();
  await web.getByText('Còn hiện, chờ đăng lại').waitFor();
  await page.evaluate(() => { window.deployed = 0; warehouse.deploy = async b => { if (b.matches('[data-sr-deploy]')) deployed++; }; });
  state = { ...state, gone:[] };
  await web.getByRole('button', { name:'Đăng web' }).click();
  await web.getByText('Đã gỡ', { exact:true }).waitFor();
  assert.equal(await page.evaluate(() => deployed), 1);
  assert.equal(await web.locator('button').count(), 0);
  code = '';
  await reopen();
  await web.getByText('Món chưa có mã').waitFor();
  code = '321'; state = { ...state, error:'Không đọc được thư mục ảnh.' };
  await reopen();
  await web.getByText('Không đọc được thư mục ảnh.').waitFor();
  assert.match(await web.innerText(), /Chưa kiểm tra được/);
  state = { ...state, error:'', gone:[{ code:'321', name:'x' }] };
  await reopen();
  await page.evaluate(() => { delete warehouse.deploy; });
  await web.getByRole('button', { name:'Đăng web' }).click();
  await page.locator('#warehouse.on').waitFor();
  const x = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const row = x.prepare('SELECT orderId,notionCustomerId,saleDate,saleNote FROM item_sold_local WHERE itemId=?').get(ITEM);
    assert.ok(row.notionCustomerId);
    assert.equal(row.saleDate,'2026-12-09');
    assert.equal(row.saleNote,'Giao tại cửa hàng');
    for (const table of ['sales_event','sales_source']) assert.equal(x.prepare('SELECT COUNT(*) AS n FROM '+table).get().n,0);
    assert.equal(row.orderId, sent[1].id);
  } finally { x.close(); }
});

test('ghi bán Zalo, xuất hóa đơn từ đơn đã bán, đối chiếu COD và hoàn', async t => {
  const page = await pageAt(t,1280), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.locator('#pw_chips [data-k=later]').click();
  await page.locator('.pw-card').filter({ hasText:other.name }).locator('.pw-more').click();
  await page.locator('[data-record-sale="'+other.id+'"]').click();
  const sale=page.locator('#sale_record');
  await sale.locator('[name=channel]').selectOption('zalo');
  assert.ok(await sale.locator('[name=facebookLink]').isHidden());
  await sale.locator('[name=buyer]').fill('Khách thử Zalo');
  await sale.locator('[name=contact]').fill('zalo-mau');
  await sale.locator('[name=deposit]').fill('500k');
  await sale.getByText('Phí giao và đổi bù').click();
  await sale.locator('[name=tradeName]').fill('Ngọn mẫu đổi');
  await sale.locator('[name=tradeValue]').fill('1m');
  await sale.locator('[name=resale]').fill('1m2');
  assert.match(await sale.locator('#sr_balance').innerText(),/3.100.000/);
  await sale.locator('#sr_save').click();
  await sale.locator('#sr_notion').getByText('Đã xác nhận',{exact:true}).waitFor();
  const action = key=>sale.locator('[data-finance="'+key+'"]').click();
  await action('invoice');
  await sale.locator('#sf_receipt img').waitFor({timeout:25000});
  assert.match(await sale.locator('#sf_receipt').innerText(),/3\.100\.000 đ thu COD/);
  await sale.locator('[name=hidePrice]').check();
  assert.equal(await sale.locator('#sf_receipt img').count(),0);
  await action('ship');
  await sale.locator('#sr_finance b').getByText(/Đang giao/).waitFor();
  await action('deliver');
  await sale.locator('#sr_finance b').getByText(/Đã giao/).waitFor();
  page.on('dialog',d=>d.accept(d.type()==='prompt'?'Hoàn đơn mẫu':undefined));
  await action('receive');
  await sale.getByText(/Đã nhận đủ/).waitFor();
  assert.equal(await page.locator('#pw_root').getByText('Đơn và dòng tiền').count(),0);
  await action('return');
  await sale.getByText(/Đã hoàn tác đơn/).waitFor({timeout:18000});
  await sale.locator('#sr_close').click();
  assert.deepEqual(errors,[]);
});
