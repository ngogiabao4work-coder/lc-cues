'use strict';
if (!require('./has-browser')()) return;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

let base, child, browser;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-drive-sold-ui-'));

test.before(async () => {
  const socket = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', `
    const db = new (require('./src/db').DB)();
    db.saveSettings({driveRoot:'',driveAutoCreate:false,notionToken:'',autoStart:false,postAuto:false,commentBg:false});
    db.db.close();
    require('./server').server.once('listening', () => process.send('ready'));
  `], {
    cwd:path.join(__dirname, '..'), windowsHide:true, stdio:['ignore','ignore','inherit','ipc'],
    env:{...process.env,LCR_DB:'',LCR_TEST:'1',LCR_DATA_DIR:dir,LCR_HEADLESS:'1',LCR_NO_OPEN:'1',PORT:String(port)}
  });
  await once(child, 'message', {signal:AbortSignal.timeout(30000)});
  browser = await chromium.launch({headless:true, executablePath:process.env.LCR_CHROME});
});

test.after(async () => {
  await browser?.close();
  if (child?.exitCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  fs.rmSync(dir, {recursive:true, force:true, maxRetries:5});
});

async function open(t, width, kind = 'review') {
  const page = await browser.newPage({viewport:{width,height:860}, colorScheme:width === 640 ? 'dark' : 'light'});
  const errors = [], calls = [];
  page.on('pageerror', err => errors.push(err.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(7000);
  const row = {
    dir:'Đã Bán/Nguyên bộ/Bộ mẫu ' + 'x'.repeat(50), date:'2026-12-20', revision:'v1',
    kind, reason:'Dùng chung <img src=x>', items:[
      {id:'first', code:'012', name:'Chuôi thử'},
      {id:'second', code:'013', name:'Ngọn <img src=x>'}
    ]
  };
  const sold = {enabled:false, error:'', rows:[row]};
  const data = {busy:false, enabled:true, rows:[], recent:[], sold};
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/stock/import') return route.fulfill({json:data});
    if (url.pathname !== '/api/stock/sold') return route.continue();
    const body = request.postDataJSON();
    calls.push(body);
    if (body.action === 'enable') sold.enabled = body.enabled;
    else if (body.action === 'enableReturn') sold.returnEnabled = body.enabled;
    else sold.rows = [];
    if (width === 640 && body.action === 'approve') return route.abort();
    return route.fulfill({json:data});
  });
  await page.goto(base + (width === 640 ? '/#stock' : '/#ctl'));
  if (width !== 640) await page.locator('#ctl').getByRole('button',{name:'Thư mục ảnh ở Kho'}).click();
  await page.waitForURL('**/#warehouse/folders');
  await page.locator('#stockSoldList article').waitFor();
  assert.ok(await page.locator('#driveControls').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.equal(await page.locator('#stockSoldList img').count(), 0);
  assert.match(await page.innerText('#stockSoldList'), /20\/12\/2026/);
  return {page, row, calls, sold};
}

test('Bật trả kho, duyệt đúng một mã và phân biệt đơn cần xử lý riêng',async t=>{
  const {page,row,sold,calls} = await open(t,1024);
  assert.ok(await page.isDisabled('#stockReturnAuto'));
  sold.enabled = true;
  const back = {direction:'return',kind:'review',items:[row.items[0]],reason:'Đã có giá chốt',
    dir:'Kho/6. Bao/012 Mẫu',revision:'return1'};
  sold.rows = [back,{...back,items:[row.items[1]],revision:'return2',orderId:7,blocked:true}];
  await page.click('#stockImportRefresh');
  await page.locator('[data-revision=return1]').waitFor();
  page.once('dialog',d=>d.accept());
  await page.click('#stockReturnAuto');
  await page.waitForFunction(()=>document.querySelector('#stockReturnAuto').checked);
  assert.deepEqual(calls,[{action:'enableReturn',enabled:true}]);
  assert.equal(await page.locator('#stockSoldList img').count(),0);
  const order = page.locator('[data-revision=return2]');
  assert.equal(await order.locator('[data-action=approve]').count(),0);
  assert.match(await order.innerText(),/Xem đơn #7/);
  const approve=page.locator('#stockSoldList [data-action=approve]');
  let message;
  page.once('dialog',d=>{message=d.message(); return d.dismiss();});
  await approve.click();
  assert.match(message,/#012/);
  assert.match(message,/Giá bán, ngày bán và khách của lần bán này sẽ được gỡ/);
  assert.doesNotMatch(message,/#013/);
  assert.equal(calls.length,1);
  page.once('dialog',d=>d.accept());
  await approve.click();
  await approve.waitFor({state:'detached'});
  assert.deepEqual(calls.at(-1),{action:'approve',direction:'return',dir:back.dir,revision:'return1',itemId:'first',confirm:true});
});

test('Duyệt đúng mã, xác nhận ngày, hủy rồi chọn lại bằng bàn phím', async t => {
  const {page, row, calls} = await open(t,1280);
  assert.match(await page.innerText('#stockImportBtn'), /1 cần duyệt/);
  assert.equal(await page.isChecked('#stockImportAuto'), true);
  assert.equal(await page.isChecked('#stockSoldAuto'), false);
  page.once('dialog', d => d.accept());
  await page.click('#stockSoldAuto');
  await page.waitForFunction(() => document.querySelector('#stockSoldAuto').checked);
  assert.deepEqual(calls, [{action:'enable', enabled:true}]);
  assert.equal(await page.isChecked('#stockImportAuto'), true);
  page.once('dialog', d => d.dismiss());
  await page.click('#stockSoldAuto');
  assert.equal(await page.isChecked('#stockSoldAuto'), true);
  assert.equal(calls.length,1);
  const boxes = page.locator('#stockSoldList input');
  const approve = page.locator('#stockSoldList [data-action=approve]');
  assert.ok(await approve.isDisabled());
  assert.equal(await boxes.count(),2);
  await boxes.nth(1).press('Space');
  let prompt;
  page.once('dialog', d => { prompt = d.message(); return d.dismiss(); });
  await approve.press('Enter');
  assert.match(prompt, /20\/12\/2026/);
  assert.match(prompt, /#013/);
  assert.doesNotMatch(prompt, /#012/);
  assert.equal(calls.length,1);
  await boxes.nth(0).press('Space');
  assert.equal(await approve.innerText(), 'Ghi trạng thái Đã bán (2)');
  page.once('dialog', d => d.accept());
  await approve.press('Enter');
  await approve.waitFor({state:'detached'});
  assert.deepEqual(calls.at(-1), {action:'approve', dir:row.dir, revision:'v1', itemIds:['first','second']});
  assert.equal(await page.innerText('#stockImportBtn'), 'Drive → Notion');
  await page.click('#stockSoldMissing');
  await page.waitForURL('**/#post/wait');
});

test('Màn hình hẹp, chỉ duyệt mã thứ hai, mất phản hồi thì đối chiếu lại trước khi ghi', async t => {
  const {page, row, calls} = await open(t,640);
  await page.locator('#stockSoldList input').nth(1).check();
  page.once('dialog', d => d.accept());
  await page.click('#stockSoldList [data-action=approve]');
  await page.getByText('Chưa xác nhận được kết quả', {exact:false}).waitFor();
  assert.ok(await page.locator('#stockSold').evaluate(el => el.inert));
  assert.ok(await page.locator('#stockImportRefresh').evaluate(el => el === document.activeElement));
  await page.click('#stockImportRefresh');
  await page.locator('#stockSoldList article').waitFor({state:'detached'});
  assert.deepEqual(calls,[{action:'approve', dir:row.dir, revision:'v1', itemIds:['second']}]);
});

test('Đối chiếu giữ lựa chọn đúng lần chuyển và đặt lại khi dữ liệu đổi', async t => {
  const {page, row} = await open(t,820);
  const first = page.locator('#stockSoldList input').first();
  await first.check();
  await page.click('#stockImportRefresh');
  await page.waitForFunction(() => !document.querySelector('#stockSold').inert);
  assert.ok(await first.isChecked());
  row.revision = 'v2';
  await page.click('#stockImportRefresh');
  await page.locator('#stockSoldList [data-revision=v2]').waitFor();
  assert.equal(await first.isChecked(),false);
  assert.ok(await page.locator('#stockSoldList [data-action=approve]').isDisabled());
});

test('Chờ, thử lại hoặc bỏ qua dùng đúng lần chuyển thư mục', async t => {
  const {page, row, calls, sold} = await open(t,1024,'waiting');
  assert.equal(await page.locator('#stockSoldList button').count(),0);
  row.kind = 'error';
  row.revision = 'v2';
  sold.error = 'Chưa đọc được trạng thái';
  await page.click('#stockImportRefresh');
  await page.getByText(sold.error).waitFor();
  await page.click('#stockSoldList [data-action=retry]');
  await page.locator('#stockSoldList article').waitFor({state:'detached'});
  assert.deepEqual(calls,[{action:'retry',dir:row.dir,revision:'v2',itemIds:[]}]);
  sold.error = '';
  sold.rows = [{...row,kind:'review',revision:'v3'}];
  await page.click('#stockImportRefresh');
  page.once('dialog', d => d.accept());
  await page.click('#stockSoldList [data-action=ignore]');
  await page.locator('#stockSoldList article').waitFor({state:'detached'});
  assert.deepEqual(calls.at(-1),{action:'ignore',dir:row.dir,revision:'v3',itemIds:[]});
});
