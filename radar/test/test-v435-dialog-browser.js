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
    notionSyncAt: Date.now(), postAuto: false, commentBg: false, autoStart: false, aiKey: '', postWaitHide:[other.id] });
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
    "const {notionSaleSchema, notionSellItem, fetchNotionCustomer} = M;",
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
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'vi-VN', timezoneId: 'Asia/Bangkok' });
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

test('màn Đã bán hiển thị giá và link đúng ở 1280px và 390px', async t => {
  const shots = process.env.LCR_435_SCREENSHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  for (const width of [1280, 390]) {
    const page = await pageAt(t, width), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const live = page.locator('#pw_chips [data-k=live]');
    await live.waitFor({ timeout: 5000 });
    assert.match(await live.innerText(), /Đã lên\s+·\s+1/);
    await live.click();
    assert.match(await page.locator('#pw_list').innerText(), /Chuôi thử đã lên/);
    await page.locator('#pw_chips [data-k=can]').click();
    assert.doesNotMatch(await page.locator('#pw_list').innerText(), /Chuôi thử đã lên/);
    const card = page.locator('.pw-card').filter({ hasText: stock.name });
    await card.getByRole('button', { name:'Xoá', exact:true }).click();
    await page.locator('#pw_rm').waitFor();
    assert.equal(await page.locator('#pw_rm input[value=ban]').count(), 0);
    await page.locator('#pw_rm').getByRole('button', { name:'Huỷ' }).click();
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
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= (width === 390 ? 844 : 900), JSON.stringify(box));
    assert.equal(await sale.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.deepEqual(errors, []);
    if (shots) await page.screenshot({ path: path.join(shots, 'da-ban-' + width + '.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await sale.waitFor({ state:'hidden' });
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-record-sale'));
    if (width === 1280) {
      await page.locator('#po_sub [data-p=jobs]').click();
      await page.locator('#po_jobs tr').filter({ hasText:stock.name }).getByRole('button', { name:'Ghi bán', exact:true }).click();
      await sale.locator('#sr_form').waitFor();
      assert.equal(await sale.locator('[name=price]').inputValue(), '2000000');
      await sale.getByRole('button', { name:'Hủy', exact:true }).click();
    }
  }
});

test('Đăng bài khóa tồn và chuyển ảnh, mở lại đơn rồi thử riêng bước Notion', async t => {
  await schema(true);
  const page = await pageAt(t, 1280), sent = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().startsWith(base + '/api/sales/record')) sent.push(request.postDataJSON());
  });
  await page.locator('.pw-card').filter({ hasText:stock.name }).getByRole('button', { name:'Ghi bán', exact:true }).click({ timeout:5000 });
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
  await job.getByRole('button', { name:'Xem đơn bán' }).click();
  await retry.waitFor();
  await schema(false);
  await retry.click();
  await sale.locator('#sr_notion').getByText('Đã xác nhận', { exact:true }).waitFor({ timeout:12000 });
  assert.match(await sale.locator('#sr_notion').innerText(), /Giá, ngày bán và khách/);
  assert.deepEqual(Object.keys(sent[1]), ['id']);
  assert.equal(sent.length, 2);
  await sale.getByRole('button', { name:'Mở hồ sơ khách' }).click();
  const detail = page.locator('#sl_detail');
  await detail.getByRole('heading', { name:/Quang Nguyễn/ }).waitFor();
  const result = detail.locator('[data-order-sync]');
  assert.deepEqual(await result.locator('dt').allTextContents(), ['Tồn kho', 'Notion', 'Drive']);
  assert.deepEqual(await result.locator('[data-tone]').evaluateAll(rows => rows.map(row => row.dataset.tone)), ['done', 'done', 'done']);
  assert.match(await detail.innerText(), /Ngày bán 09\/12\/2026/);
  assert.match(await detail.innerText(), /Giao tại cửa hàng/);
  const x = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const row = x.prepare('SELECT orderId,notionCustomerId FROM item_sold_local WHERE itemId=?').get(ITEM);
    assert.ok(row.notionCustomerId);
    assert.equal(row.orderId, sent[1].id);
  } finally { x.close(); }
});

test('Khách hàng mở đúng form, điền sẵn thông tin và xem lại đơn trong hồ sơ', async t => {
  const page = await pageAt(t, 390);
  await page.locator('#nav [data-t=sales]').click();
  await page.getByRole('button', { name:'Hồ sơ khách', exact:true }).click();
  await page.locator('#sl_list [data-lead="' + leadId + '"]').click();
  const detail = page.locator('#sl_detail');
  await detail.getByRole('button', { name:'Ghi bán', exact:true }).click();
  const sale = page.locator('#sale_record');
  await sale.locator('#sr_form').waitFor();
  assert.equal(await sale.locator('[name=buyer]').inputValue(), 'Lê Minh');
  assert.equal(await sale.locator('[name=price]').inputValue(), '4450000');
  assert.equal(await sale.locator('[name=facebookLink]').inputValue(), 'https://www.facebook.com/profile.php?id=10002132');
  await sale.locator('[name=price]').fill('4m4');
  await sale.locator('[name=price]').press('Enter');
  await sale.getByRole('heading', { name:/Đã ghi đơn #\d+/ }).waitFor();
  await sale.getByRole('button', { name:'Đóng' }).click();
  const result = detail.locator('[data-order-sync]');
  await result.getByText('Đã bán', { exact:true }).waitFor();
  assert.deepEqual(await result.locator('dt').allTextContents(), ['Tồn kho', 'Notion', 'Drive']);
  assert.equal(await result.evaluate(el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1), true);
  await detail.getByRole('button', { name:'Xem kết quả ghi bán' }).click();
  await sale.locator('#sr_notion').getByText('Đã xác nhận', { exact:true }).waitFor({ timeout:12000 });
  assert.match(await sale.locator('#sr_drive').innerText(), /Chưa nối thư mục ảnh/);
  assert.match(await sale.locator('#sr_item').innerText(), /Chuôi thử chốt từ khách.*Lê Minh.*4m4\b/);
  await sale.getByRole('button', { name:'Chọn thư mục ảnh' }).click();
  await page.locator('#pw_dlg').getByRole('button', { name:'Món này không có thư mục' }).click();
  await sale.getByRole('button', { name:'Thử lại bước đang vướng' }).click();
  await sale.locator('#sr_drive').getByText('Không cần chuyển', { exact:true }).waitFor({ timeout:12000 });
  if (process.env.LCR_435_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.LCR_435_SCREENSHOTS, 'ket-qua-390.png'), animations: 'disabled' });
  }
  await sale.getByRole('button', { name:'Đóng', exact:true }).click();
  await result.getByText('Không cần chuyển', { exact:true }).waitFor();
  assert.equal(await result.locator('[data-step="notion"]').getAttribute('data-tone'), 'done');
});
