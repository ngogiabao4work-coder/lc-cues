'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');
const sharp = require('sharp');

async function localRadar(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-story-'));
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const boot = `
    require('./src/db').DEFAULT_SETTINGS.driveRoot = '';
    const { db, server } = require('./server');
    db.saveSettings({driveRoot:process.env.LCR_DATA_DIR, notionToken:'', aiKey:'', postAuto:false, autoStart:false, commentBg:false});
    server.once('listening', () => process.send('ready'));
  `;
  const child = spawn(process.execPath, ['-e', boot], {
    cwd: path.join(__dirname, '..'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, PORT: String(port), LCR_DATA_DIR: dir, LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1', LCR_NO_OPEN: '1' },
  });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  return 'http://127.0.0.1:' + port;
}

async function editorFixture(t) {
  const base = await localRadar(t);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  context.setDefaultTimeout(8000);
  const errors = [];
  context.on('weberror', e => errors.push(e.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/app/update') return route.fulfill({ json: {} });
    return route.continue();
  });
  return {context, base, errors};
}

test('Story · mở từ Đăng bài, kéo giá, lưu mẫu, đổi món, tải JPEG và mở lại nháp', async t => {
  const {context, base, errors} = await editorFixture(t);
  const radar = await context.newPage();
  await radar.goto(base + '/#post/cal');
  const [page] = await Promise.all([
    context.waitForEvent('page'),
    radar.locator('.po-shortcuts a[href="/story-day.html"]').click(),
  ]);
  await page.click('a[href="/story.html"]');
  const ready = async () => {
    await page.locator('#preview:enabled, #problem:visible').waitFor();
    assert.equal(await page.locator('#problem').isVisible(), false, await page.textContent('#problem'));
  };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const price = page.locator('#selection');
  const top = async () => (await price.boundingBox()).y;
  await ready();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
  assert.equal(await overflow(), 0);
  assert.equal(await page.inputValue('#field'), 'price');
  assert.equal(await page.inputValue('#bound'), '6.800.000 đ');
  const { x, y, width, height } = await price.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2 + 50, { steps: 5 });
  await page.mouse.up();
  const dragged = await top();
  assert.ok(Math.abs(dragged - y - 50) < 2);
  await page.click('#undo');
  assert.ok(Math.abs(await top() - y) < 1);
  await page.click('#redo');
  assert.ok(Math.abs(await top() - dragged) < 1);

  await page.click('#save');
  await page.fill('#templateName', 'Giá phía dưới');
  await page.click('#saveDialog button[type=submit]');
  await page.click('[data-tool=text]');
  await page.click('#bold');
  await page.selectOption('#product', 'maple');
  await page.click('[data-tool=layout]');
  await page.click('[data-layout=collage]');
  await page.locator('#templates button').first().click();
  await page.click('[data-tool=text]');
  assert.equal(await page.inputValue('#bound'), '4.200.000 đ');
  assert.equal(await page.getAttribute('#bold', 'aria-pressed'), 'false', 'sửa riêng không làm thay đổi mẫu');
  assert.ok(Math.abs(await top() - dragged) < 1);
  await page.locator('#status').filter({ hasText: 'Đã lưu nháp' }).waitFor({ state: 'attached' });

  await page.click('#preview');
  const picture = page.locator('#viewer img');
  await page.locator('#viewer[open]').waitFor();   // ảnh xuất xong khung mới mở
  await picture.evaluate(img => img.decode());
  const original = await picture.getAttribute('src');
  await page.click('#showZones');
  assert.equal(await picture.getAttribute('src'), original, 'lớp gợi ý vùng che chỉ nằm trên giao diện');
  assert.equal(await picture.getAttribute('src'), await page.getAttribute('#viewer a', 'href'));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#viewer a')]);
  const jpg = await sharp(await download.path()).metadata();
  assert.deepEqual([jpg.format, jpg.width, jpg.height], ['jpeg', 1080, 1920]);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload();
  await ready();
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  assert.equal(await page.inputValue('#product'), 'maple');
  assert.equal(await page.inputValue('#bound'), '4.200.000 đ');
  assert.equal(await overflow(), 0);
  await page.click('[data-tool=layout]');
  assert.equal(await page.locator('#templates button').first().innerText(), 'Giá phía dưới');
  assert.equal(await overflow(), 0);
  await page.click('[data-tool=text]');
  await page.selectOption('#field', 'custom');
  const note = 'Cận cảnh vân gỗ';
  await page.fill('textarea', note);
  await page.locator('#status').filter({ hasText: 'Đã lưu nháp' }).waitFor({ state: 'attached' });
  await page.reload();
  await ready();
  await page.click('[data-tool=layout]');
  await page.click('[data-layout=collage]');
  await page.click('[data-tool=text]');
  assert.equal(await page.inputValue('#field'), 'name');
  await page.selectOption('#field', 'custom');
  assert.equal(await page.inputValue('textarea'), note);
  await page.selectOption('#product', 'ebony');
  await page.selectOption('#field', 'custom');
  assert.equal(await page.inputValue('textarea'), '', 'chữ riêng không đi theo món mới');
  assert.deepEqual(errors, []);
});

test('Story · giữ cỡ chữ, khung trên điện thoại, góc đã chỉnh và phím tắt khi đổi món', async t => {
  const {context, base, errors} = await editorFixture(t);
  const page = await context.newPage();
  const read = async () => (await (await page.request.get(base + '/api/post/story')).json()).draft.doc;
  const saved = () => page.locator('#status').filter({hasText:'Đã lưu nháp'}).waitFor({state:'attached'});
  await page.goto(base + '/story.html');
  await page.waitForSelector('#preview:enabled');
  await page.fill('input[type=number]', '123');
  await page.locator('#stage').click({position:{x:50, y:260}});
  await saved();
  assert.equal((await read()).price.size, 123);

  await page.setViewportSize({width:390, height:844});
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:2});
  const art = await page.locator('#stage').boundingBox();
  const touch = (type, offsets) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: offsets.map((offset,id) => ({id, x:art.x + art.width/2 + offset, y:art.y + art.height/2})),
  });
  await touch('touchStart', [-25,25]);
  await touch('touchMove', [-50,50]);
  await touch('touchEnd', []);
  await saved();
  const [photo] = (await read()).photos;
  assert.ok(Math.abs(photo.zoom - 2) < .05);
  assert.equal(photo.x, 0);
  await page.click('#undo');
  await saved();
  assert.equal((await read()).photos[0].zoom, 1);
  await page.click('[data-photo-index="2"]');
  await saved();
  assert.equal((await read()).photos[0].fit, 'contain');
  await page.click('[data-fit=cover]');
  assert.equal(await page.isVisible('#crop'), true);
  await page.click('#resetPhoto');
  assert.equal(await page.isVisible('#crop'), false);
  await page.click('[data-tool=layout]');
  await page.click('[data-layout=collage]');
  await page.click('[data-tool=photo]');
  await page.selectOption('#slot','photo1');
  await page.locator('[data-field=angle]').press('ArrowRight');
  await page.locator('#center').scrollIntoViewIfNeeded();
  const frame = await page.locator('#stage').boundingBox();
  assert.ok(frame.y >= 0 && frame.y + frame.height < 844);
  await page.click('[data-photo-index="1"]');
  await saved();
  assert.deepEqual((await read()).photos.map(p => [p.index,p.angle]), [[2,1],[1,0],[3,0]]);
  await page.selectOption('#product', 'maple');
  await page.locator('#product').press('Control+z');
  assert.equal(await page.inputValue('#product'), 'ebony');
  await saved();
  assert.equal((await read()).photos[0].angle, 1);
  assert.deepEqual(errors, []);
});

test('Story · lỗi ảnh riêng, mất phản hồi lúc lưu và hai cửa sổ cùng sửa', async t => {
  const {context, base, errors} = await editorFixture(t);
  const page = await context.newPage();
  const api = base + '/api/post/story';
  await page.route('**/story-media/maple-2.webp', route => route.abort());
  await page.goto(base + '/story.html');
  await page.waitForSelector('#preview:enabled');
  await page.selectOption('#product','maple');
  assert.equal(await page.isDisabled('#preview'), true);
  await page.click('[data-photo-index="0"]');
  assert.equal(await page.isEnabled('#preview'), true);
  await page.locator('#status').filter({hasText:'Đã lưu nháp'}).waitFor();

  const stale = await context.newPage();
  await stale.goto(base + '/story.html');
  await stale.waitForSelector('#preview:enabled');
  await page.route(api, async route => {
    await route.fetch();
    await route.abort();
  }, {times:1});
  await page.click('[data-tool=text]');
  await page.click('#bold');
  await page.click('#problem button');
  await page.locator('#status').filter({hasText:'Đã lưu nháp'}).waitFor();
  const state = await (await page.request.get(api)).json();
  assert.equal(state.draft.doc.price.bold, true);
  await stale.click('[data-step="4"]');
  await stale.waitForSelector('#problem:visible');
  assert.equal(await stale.isDisabled('#save'), true);
  assert.equal(await stale.isEnabled('#preview'), true);
  assert.equal((await (await page.request.get(api)).json()).version, state.version);
  assert.deepEqual(errors, []);
});

test('Story ngày · duyệt cả ngày, đổi giá một món và chặn ZIP đã cũ ở cửa sổ khác', async t => {
  const {context, base, errors} = await editorFixture(t);
  const openDay = async () => {
    const page = await context.newPage();
    await page.goto(base + '/story-day.html');
    await page.waitForSelector('body:not(.busy) .tile img', {timeout: 30000});
    return page;
  };
  const page = await openDay();
  assert.equal(await page.locator('.profile').count(), 2);
  assert.equal(await page.locator('.tile img').count(), 10);
  await page.check('#strict');
  assert.equal(await page.isDisabled('#zip'), true);
  await page.click('#review');
  assert.equal(await page.locator('#proofs img').count(), 10);
  await page.click('#yes');
  await page.waitForSelector('#zip:enabled');
  const stale = await openDay();
  await page.click('[data-id="long-2"]');
  await page.click('#demoTest summary');
  await page.fill('#price', '7654321');
  await page.click('#demoTest button');
  await page.waitForSelector('body:not(.busy) #review:enabled');
  assert.equal(await page.locator('.tile .ok').count(), 9);
  assert.equal(await page.locator('[data-id="long-2"] .warn').count(), 1);
  assert.equal(await page.isDisabled('#zip'), true);
  const downloads = [];
  stale.on('download', file => downloads.push(file));
  await stale.click('#zip');
  await stale.waitForSelector('body:not(.busy) #zip:disabled');
  assert.equal(await stale.locator('.tile .ok').count(), 9);
  assert.deepEqual(downloads, []);
  await page.click('#review');
  assert.equal(await page.locator('#proofs img').count(), 1);
  await page.click('#yes');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#zip')]);
  assert.match(file.suggestedFilename(), /\.zip$/);
  const zip = fs.readFileSync(await file.path());
  assert.equal(zip.readUInt32LE(), 0x04034b50);
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'));
  assert.ok(end > 0);
  assert.equal(zip.readUInt16LE(end + 10), 10, 'ZIP có đủ 10 ảnh đã duyệt');
  const updated = await page.locator('[data-id="long-2"] img').evaluate(async img =>
    Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
  assert.ok(zip.includes(Buffer.from(updated)), 'ảnh trong ZIP phải đúng từng byte với ảnh có giá mới');
  assert.deepEqual(errors, []);
});

test('Story ngày · chỉnh ảnh riêng không ghi đè nháp, thay giờ và tăng số tin cho một hồ sơ', async t => {
  const {context, base, errors} = await editorFixture(t);
  const page = await context.newPage();
  const draft = async () => (await page.request.get(base + '/api/post/story')).json();
  await page.goto(base + '/story.html');
  await page.waitForSelector('#preview:enabled');
  await page.selectOption('#product', 'maple');
  await page.locator('#status').filter({hasText:'Đã lưu nháp'}).waitFor();
  const before = await draft();
  await page.click('#today');
  await page.waitForSelector('body:not(.busy) .tile img', {timeout: 30000});
  await page.click('[data-id="long-1"]');
  await page.click('#edit');
  const editor = page.frameLocator('#editor iframe');
  await editor.locator('#save:enabled').waitFor();
  assert.equal(await editor.locator('#product').isDisabled(), true);
  await editor.locator('[data-tool=layout]').click();
  await editor.locator('[data-layout=price]').click();
  await editor.locator('#preview').click();
  assert.equal(await editor.locator('#download').isVisible(), false);
  await editor.locator('#viewer [data-close]').click();
  await editor.locator('#save').click();
  await page.click('#apply');
  await page.locator('[data-id="long-1"]').filter({hasText:'Tên và giá'}).waitFor();
  assert.deepEqual(await draft(), before);
  await page.locator('.info button').first().click();
  await page.fill('#settings [name=max]', '12');
  const times = await page.locator('#times input').evaluateAll(inputs => inputs.map(i => i.value));
  assert.equal(times.length, 12);
  assert.ok(times.every((t, i) => t && (!i || t > times[i-1])));
  await page.fill('#settings [name=max]', '7');
  await page.locator('#times input').first().fill('06:30');
  await page.click('#settings .primary');
  await page.waitForSelector('[data-id="long-7"] img');
  await page.setViewportSize({width:390, height:844});
  await page.emulateMedia({colorScheme:'dark'});
  await page.reload();
  await page.waitForSelector('body:not(.busy) .tile img', {timeout: 30000});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.equal(await page.locator('.tile img').count(), 12);
  assert.match(await page.textContent('[data-id="long-1"]'), /06:30.*Tên và giá/);
  assert.equal(await page.locator('[data-id="eric-6"]').count(), 0);
  assert.deepEqual(errors, []);
});
