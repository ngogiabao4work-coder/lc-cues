'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

// Runs in the isolated Radar process. Only the local showroom uses real HTTP.
function startRadar() {
  const db = new (require('./src/db').DB)();
  db.saveSettings({
    driveRoot:'', autoStart:false, driveAutoCreate:false, commentBg:false,
    postAuto:false, notionToken:'', webAuto:false
  });
  db.db.close();
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input.url || input);
    if (url.href === 'https://lccues.com/catalog.json' ||
        url.href === 'http://127.0.0.1:' + process.env.PORT + '/web-preview/catalog.json') {
      return Response.json({products:[], sold:[]});
    }
    if (url.href === 'https://lccues.com/api/showroom/status') {
      return Response.json({ok:true, held:[]});
    }
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' &&
        url.port !== '5177' && url.pathname.startsWith('/api/showroom/')) {
      return originalFetch(input, options);
    }
    throw Error('Yêu cầu ngoài phạm vi kiểm thử Pocket.');
  };
  require('./server').server.once('listening', () => process.send('ready'));
  process.once('message', () => process.emit('SIGTERM'));
}

test('Bán hàng → LC Pocket mở tab riêng, đăng nhập một lần, vào Kho cơ và Web', async t => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const dir = await mkdtemp(join(tmpdir(), 'lcr-pocket-browser-'));
  const child = spawn(process.execPath, ['-e', '(' + startRadar.toString() + ')()'], {
    cwd:join(__dirname, '..'), windowsHide:true, stdio:['ignore','ignore','inherit','ipc'],
    env:{...process.env, PORT:String(port), LCR_TEST:'1', LCR_NO_OPEN:'1', LCR_HEADLESS:'1',
      LCR_DB:'', LCR_DATA_DIR:dir, TEMP:dir, TMP:dir, TMPDIR:dir}
  });
  let browser;
  t.after(async () => {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      const fallback = setTimeout(() => child.kill(), 5000);
      if (child.connected) child.send('stop');
      await done;
      clearTimeout(fallback);
    }
    await rm(dir, {recursive:true, force:true, maxRetries:5});
  });
  await once(child, 'message', {signal:AbortSignal.timeout(20000)});
  browser = await chromium.launch({headless:true, executablePath:process.env.LCR_CHROME});
  const context = await browser.newContext({viewport:{width:1440, height:900}, locale:'vi-VN'});
  context.setDefaultTimeout(12000);
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1' && url.protocol === 'http:' && url.port !== '5177') {
      return route.continue();
    }
    return route.abort();
  });

  const radar = await context.newPage();
  await radar.goto(base);
  const menu = radar.locator('#nav').getByRole('button', {name:'LC Pocket', exact:true});
  const [pocket, response] = await Promise.all([
    context.waitForEvent('page'),
    radar.waitForResponse(r => r.url() === base + '/api/pocket/open' && r.request().method() === 'POST'),
    menu.click()
  ]);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['cache-control'], 'no-store');
  const {entry} = await response.json();
  assert(/^http:\/\/127\.0\.0\.1:\d+\/#login\/[\w-]{32}$/.test(entry), 'Sai định dạng liên kết một lần');
  const origin = new URL(entry).origin;
  assert.notEqual(origin, base);
  await pocket.locator('#rows').waitFor();
  assert.equal(pocket.url(), origin + '/#pocket');
  assert(await pocket.evaluate(() => window.opener === null));
  assert(await menu.isEnabled());
  const replay = await context.request.post(origin + '/api/login', {
    headers:{origin}, data:{key:entry.split('#login/')[1]}
  });
  assert.equal(replay.status(), 401);
  await pocket.locator('.tabs a[href="#kho"]').click();
  await pocket.locator('#inventory-sync #sync-now').waitFor();
  assert.equal(pocket.url(), origin + '/#kho');
  await pocket.locator('.tabs a[href="#web"]').click();
  await pocket.locator('#web-filter').waitFor();
  await pocket.locator('#web-count').getByText('Chưa có phiếu phù hợp.').waitFor();
  assert.equal(pocket.url(), origin + '/#web');
  assert.equal(new URL(radar.url()).origin, base);
  const [book] = await Promise.all([
    context.waitForEvent('page'),
    radar.locator('#openPocketBook').click()
  ]);
  await book.getByRole('heading',{name:'Sổ Pocket',exact:true}).waitFor();
  await book.locator('.tabs a[href="#kho"]').click();
  await book.locator('#backup-book').waitFor();
  await book.locator('.tabs a[href="#hoso"]').click();
  await book.getByLabel('Số đơn Radar').fill('27');
  await book.getByRole('button',{name:'Xem đơn'}).click();
  await book.locator('#radar-order .error').waitFor();
  assert.notEqual(new URL(book.url()).origin,origin);
  assert.deepEqual(errors, []);
});
