'use strict';
if (!require('./has-browser')()) return;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-drive-import-ui-'));
let base, child, browser;

test.before(async () => {
  const socket = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', `
    const db = new (require('./src/db').DB)();
    db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:''});
    db.db.close();
    require('./server').server.once('listening', () => process.send('ready'));
  `], {
    cwd: path.join(__dirname, '..'), windowsHide:true, stdio:['ignore','ignore','inherit','ipc'],
    env:{...process.env, LCR_TEST:'1', LCR_DB:'', LCR_DATA_DIR:dir, LCR_HEADLESS:'1', LCR_NO_OPEN:'1', PORT:String(port)}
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

async function open(t, width) {
  const page = await browser.newPage({viewport:{width,height:810}, colorScheme:width === 640 ? 'dark' : 'light'});
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.setDefaultTimeout(8000);
  const candidate = {
    dir:'Kho/Bao/Bao thử', title:'Bao thử', photos:2, reason:'Có tên gần giống',
    revision:'rev-1', kind:'review', canCreate:true, canIgnore:true,
    matches:[{name:'Bao <img src=x>',stt:9,status:'Còn hàng'}]
  };
  const data = {
    busy:false, enabled:false, recent:[],
    rows:[candidate,{title:'Món thử B',dir:'Kho/Ngọn/' + 'x'.repeat(70),photos:1,kind:'uncertain'}]
  };
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (url.pathname !== '/api/stock/import') return route.continue();
    const body = request.postDataJSON();
    requests.push(body);
    switch (body?.action) {
      case 'toggle': data.enabled = body.enabled; break;
      case 'ignore':
        Object.assign(candidate,{kind:'ignored',canCreate:false,canIgnore:false});
        break;
      case 'restore':
        Object.assign(candidate,{kind:'review',canCreate:true,canIgnore:true,revision:'rev-2'});
        break;
      case 'create':
        data.rows.shift();
        data.recent.push({title:candidate.title,stt:11,at:Date.now()});
        if (width === 640) return route.abort();
        break;
    }
    return route.fulfill({json:data});
  });
  await page.goto(base + '/#home');
  await page.click('#navMoreBtn');
  await page.click('#nav [data-t=ctl]');
  await page.locator('#ctl.on').getByRole('button',{name:'Thư mục ảnh ở Kho'}).waitFor();
  assert.equal(await page.locator('#nav [data-t=stock]').count(), 0);
  assert.equal(requests.length, 0);
  // Kho → Thêm → Thêm món từ thư mục ảnh.
  await page.click('#nav [data-t=warehouse]');
  await page.click('#wh_more summary');
  await page.click('#wh_more [data-wh=folders]');
  await page.waitForURL('**/#warehouse/folders');
  await page.locator('#stockImportList article').first().waitFor();
  assert.equal(await page.locator('#stockImportList img').count(), 0);
  assert.match(await page.innerText('#stockImportList'), /#009 · Bao <img src=x>/);
  assert.match(await page.innerText('#stockImportList'), /Chưa rõ Notion/);
  assert.equal(await page.locator('#stockImportList [data-action=create]').count(), 1);
  assert.ok(await page.locator('#driveControls').evaluate(el => el.scrollWidth <= el.clientWidth+1));
  return {page,requests};
}

test('Duyệt trong Điều khiển, bật tự động, hoàn tác bỏ qua và xác nhận trước khi ghi',async t => {
  const {page,requests} = await open(t, 1280);
  page.once('dialog',d => d.accept());
  await page.click('#stockImportAuto');
  await page.waitForFunction(() => document.querySelector('#stockImportAuto').checked);
  assert.deepEqual(requests.at(-1), {action:'toggle',enabled:true});
  await page.click('#stockImportList [data-action=ignore]');
  await page.click('#stockImportList [data-ignored] summary');
  await page.click('#stockImportList [data-action=restore]');
  const create = page.locator('#stockImportList [data-action=create]');
  page.once('dialog',d => d.dismiss());
  await create.click();
  assert.equal(requests.at(-1).action,'restore');
  let message;
  page.once('dialog',d => { message = d.message(); return d.accept(); });
  await create.click();
  await page.getByText('Đã tạo gần đây', {exact:false}).click();
  assert.match(message,/lccues\.com/);
  assert.match(message,/tương tự/);
  assert.deepEqual(requests.at(-1), {action:'create',dir:'Kho/Bao/Bao thử',revision:'rev-2'});
  assert.match(await page.innerText('#stockImportList'), /#011 · Bao thử/);
  assert.equal(await page.isChecked('#stockImportAuto'),true);
  assert.equal(await page.getAttribute('#stockImportBtn','aria-expanded'),'true');
});

test('Màn hình hẹp và mất phản hồi khi tạo, đối chiếu lại mà không gửi lần hai',async t => {
  const {page,requests} = await open(t,640);
  page.once('dialog',d => d.accept());
  await page.click('#stockImportList [data-action=create]');
  await page.getByText('Chưa xác nhận tạo món', {exact:false}).waitFor();
  assert.ok(await page.locator('#stockImportList').evaluate(list => list.inert));
  await page.click('#stockImportRefresh');
  await page.getByText('Đã tạo gần đây', {exact:false}).waitFor();
  assert.deepEqual(requests.map(b => b?.action), [undefined,'create','refresh']);
  await page.click('#stockImportBtn');
  assert.equal(await page.locator('#stockImport').isVisible(), false);
});
