'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { test, before, after } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp, 'lcr-drive-photos-'));
process.env.LCR_DATA_DIR = data;
const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { PostStore } = require('../src/poster');
const root = path.join(data, 'drive');
const exact = 'Kho/4. Nhảy/057 Món tên trên Drive';
const decoy = 'Kho/4. Nhảy/Nhảy Peri để bán';
const empty = 'Kho/4. Nhảy/058 Kho chưa có ảnh';
const mobileFolder = 'Kho/4. Nhảy/059 Ảnh chuẩn bị';
const consign = 'SGC/Ngọn/K03 Ngọn ký gửi';
const items = [
  { id: 'curated', name: 'Nhảy Peri để bán', status: 'Còn hàng', price: 2700000 },
  { id: 'empty', name: 'Nhảy chưa có ảnh', status: 'Còn hàng', price: 2300000 },
  { id: 'unlinked', name: 'Ngọn chưa nối', status: 'Còn hàng', price: 1800000 },
  { id: 'rc-item', name: 'Ngọn carbon thử', status: 'Còn hàng', price: 1800000 },
  { id: 'mobile', name: 'Nhảy thử trên màn nhỏ', status: 'Còn hàng', price: 2500000 },
  { id: 'saved', name: 'Bao ảnh lưu trong app', status: 'Còn hàng', price: 850000 },
  { id: 'no-price', name: 'Bao nâu chưa nhập giá', status: 'Còn hàng', price: 0 }
];
const first = 'Ảnh 2 & vân gỗ #.png', second = 'Ảnh 10.png', newPhoto = 'Ảnh 20.png';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYmeUCAANHAWg/dUUlAAAAAElFTkSuQmCC';
const png2 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwrssCAAIDARw2VokvAAAAAElFTkSuQmCC';
const absolute = (dir, ...parts) => path.join(root, ...dir.split('/'), ...parts);
const write = (dir, name, pixels = png) => fs.writeFileSync(absolute(dir, name), Buffer.from(pixels, 'base64'));
let child, base, browser, consignId;

before(async () => {
  for (const dir of [exact, decoy, empty, mobileFolder, consign]) fs.mkdirSync(absolute(dir), { recursive: true });
  write(exact, first);
  write(exact, second, png2);
  write(decoy, 'Ảnh nhầm món.png');
  write(mobileFolder, 'Bìa món.png');
  write(consign, 'Ký gửi.png');
  const kg='Ký Gửi/Nguồn thử/Mẫu mới hoàn về 2tr';
  fs.mkdirSync(absolute(kg),{recursive:true});
  write(kg,'Ảnh thử.png');
  const db = new DB(), drive = new DriveLink(db), store = new PostStore(db);
  db.saveSettings({ driveRoot: root, notionToken: '', aiKey: '', postAuto: false, commentBg: false, autoStart: false });
  db.upsertItems(items, { replace: true });
  drive.sync();
  drive.setLink('curated', exact);
  drive.setLink('empty', empty);
  drive.setLink('mobile', mobileFolder);
  const saved = store.saveJob({ title: 'Bao ảnh lưu trong app', itemId: 'saved', acc: 'ba', active: false });
  store.addImages(saved, [{ name: 'Ảnh bìa.png', data: 'data:image/png;base64,' + png }]);
  consignId = store.saveJob({ title: 'Ngọn ký gửi', acc: 'ba', kind: 'kygui', srcDir: consign, active: false });
  db.db.close();

  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.on('listening', () => process.send('ready'))"], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true
  });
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
  if (path.dirname(fs.realpathSync(data)) === temp) fs.rmSync(data, { recursive: true, force: true });
});

async function open(t, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'vi-VN', timezoneId: 'Asia/Bangkok',
    colorScheme: width < 500 ? 'dark' : 'light' });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.addInitScript(() => localStorage.setItem('lcr_posub', 'wait'));
  await page.goto(base + '/#post');
  await page.locator('#po_sub [data-p="wait"]').click();
  return page;
}

async function jobs() { return (await (await fetch(base + '/api/post/state')).json()).jobs; }

test('Tạo bài mở đúng thư mục đã nối, thấy ảnh mới, và chỉ lưu ảnh được chọn', async t => {
  const page = await open(t);
  await page.locator('[data-new="curated"]').click();
  const choose = page.getByRole('button', { name: 'Chọn ảnh', exact: true });
  write(exact, newPhoto);
  await choose.click();
  await page.getByText(exact, { exact: true }).waitFor();
  assert.deepEqual(await page.locator('#pe_photo_list span').allTextContents(), [first, second, newPhoto]);
  assert.equal((await jobs()).some(job => job.itemId === 'curated'), false);
  await page.locator('#pe_photo_list img').first().evaluate(img => img.decode());
  await page.getByRole('checkbox', { name: first, exact: true }).check();
  await page.getByRole('checkbox', { name: second, exact: true }).check();
  await page.getByRole('button', { name: 'Thêm 2 ảnh' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#pe_imgs img').length === 2);
  assert.equal(await choose.evaluate(button => button === document.activeElement), true);
  const job = (await jobs()).find(job => job.itemId === 'curated');
  assert.equal(job.active, 0);
  assert.deepEqual(job.images.map(name => fs.readFileSync(path.join(data, 'media', String(job.id), name), 'base64')), [png, png2]);
  assert.deepEqual(fs.readdirSync(absolute(exact)).sort(), [first, second, newPhoto].sort());

  await choose.click();
  await page.getByRole('checkbox', { name: newPhoto, exact: true }).check();
  const db = new DatabaseSync(path.join(data, 'radar.db'));
  const relink = db.prepare('UPDATE itemdir SET dir = ? WHERE itemId = ?');
  try {
    await page.route('**/api/post/images', async route => {
      relink.run(decoy, 'curated');
      await route.continue();
    }, { times: 1 });
    await page.getByRole('button', { name: 'Thêm 1 ảnh' }).click();
    await page.locator('#pe_photo_status').getByText(/Thư mục của món vừa thay đổi/).waitFor();
    assert.deepEqual((await jobs()).find(j => j.id === job.id).images, job.images);
  } finally {
    relink.run(exact, 'curated');
    db.close();
  }
});

test('Trên màn hình hẹp, đổi món bỏ kết quả cũ, hiện thư mục trống và vẫn chọn được ảnh từ máy', async t => {
  const page = await open(t, 390);
  await page.locator('[data-new="empty"]').click();
  const choose = page.getByRole('button', { name: 'Chọn ảnh', exact: true });
  const item = page.locator('#pe_item');
  await choose.click();
  await page.getByText(empty, { exact: true }).waitFor();
  assert.match(await page.locator('#pe_photo_status').innerText(), /chưa có ảnh/);
  assert.equal(await page.locator('#pe_photo_add').isVisible(), false);
  await page.getByRole('button', { name: 'Đóng thư mục' }).press('Escape');
  assert.equal(await choose.evaluate(b => document.activeElement === b), true);

  const observed = Promise.withResolvers(), release = Promise.withResolvers(), served = Promise.withResolvers();
  await page.route('**/api/post/drive-photos?itemId=curated', async route => {
    observed.resolve();
    await release.promise;
    await route.continue();
    served.resolve();
  });
  await item.selectOption('curated');
  await choose.click();
  await observed.promise;
  await item.selectOption('unlinked');
  await choose.click();
  await page.getByText(/Món này chưa nối thư mục ảnh/).waitFor();
  release.resolve();
  await served.promise;
  assert.equal(await page.getByText(exact, { exact: true }).isVisible(), false);
  assert.equal(await page.locator('#pe_photo_list input').count(), 0);
  const fileChooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Chọn từ máy' }).click();
  await (await fileChooser).setFiles({ name: 'Ảnh máy.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.waitForFunction(() => document.querySelectorAll('#pe_imgs img').length === 1);
  assert.equal(await page.getByRole('button', { name: 'Bật đăng', exact: true }).isEnabled(), true);
  assert.equal((await jobs()).find(j => j.itemId === 'unlinked').active, 0);
  assert.equal(await page.locator('#pe_imgs').getByText('Bìa', { exact: true }).isVisible(), true);
});

test('Một bài ký gửi mở đúng thư mục SGC đã lưu', async t => {
  const page = await open(t, 390);
  await page.locator('#pw_side [data-s="kg"]').click();
  const card = page.locator('#pw_kg .pw-card').filter({ has: page.locator('[data-kged="' + consignId + '"]') });
  assert.match(await card.innerText(), /Thiếu giá/);
  assert.match(await card.innerText(), /Chưa có caption/);
  await card.getByRole('button', { name: 'Sửa bài' }).click();
  // Ký gửi chờ tải lại danh sách món trước khi mở trình soạn bài.
  await page.locator('#po_ed').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#pe_priceRow').isVisible(), true);
  assert.equal(await page.locator('#pe_itemRow').isVisible(), false);
  await page.getByRole('button', { name: 'Chọn ảnh', exact: true }).click();
  await page.getByText(consign, { exact: true }).waitFor();
  assert.deepEqual(await page.locator('#pe_photo_list span').allTextContents(), ['Ký gửi.png']);
  assert.equal(await page.locator('#pe_photo_picker').evaluate(el => el.getBoundingClientRect().right <= innerWidth), true);
  if (process.env.LCR_PHOTO_SCREENSHOT) {
    await page.locator('#pe_drop').screenshot({ path: process.env.LCR_PHOTO_SCREENSHOT, animations: 'disabled' });
  }
});

for (const width of [1280, 390]) {
  test(`thẻ món, Caption và Ảnh, lưu nháp và bật đăng tách biệt ở ${width}px`, async t => {
    const page = await open(t, width), itemId = width === 390 ? 'mobile' : 'empty';
    const card = id => page.locator('#pw_list .pw-card').filter({ has: page.locator('[data-new="' + id + '"], [data-item="' + id + '"]') });
    const visible = card(itemId);
    await visible.waitFor();
    assert.equal(await visible.locator('[data-remove]').isVisible(),false);
    await visible.locator('.pw-more').click();
    await visible.getByRole('button',{name:'Ẩn',exact:true}).click();
    await visible.waitFor({state:'detached'});
    await page.locator('#pw_chips [data-k=later]').click();
    await visible.locator('.pw-more').click();
    await visible.getByRole('button',{name:'Hiện lại',exact:true}).click();
    await visible.waitFor({state:'detached'});
    await page.locator('#pw_chips [data-k=can]').click();
    assert.match(await visible.innerText(), width === 390 ? /2m5/ : /2m3/);
    assert.match(await visible.getByRole('list', { name: 'Việc còn thiếu' }).innerText(), /Thiếu \d+ caption/);
    if (width === 390) {
      const photo = visible.locator('.pw-ph img');
      await photo.scrollIntoViewIfNeeded();
      await photo.evaluate(img => img.decode());
    } else assert.match(await visible.innerText(), /Thư mục chưa có ảnh/);
    const noPrice = await card('no-price').innerText();
    assert.match(noPrice, /Thiếu giá/);
    assert.doesNotMatch(noPrice, /Chưa có bài/);
    const pick = card('no-price').getByRole('button',{name:'Chọn thư mục ảnh'});
    await pick.click();
    await page.locator('#pw_q:focus').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await pick.evaluate(b=>b===document.activeElement),true);
    await page.fill('#pw_find','Ghi bán');
    assert.equal(await card('no-price').isVisible(),false);
    await page.fill('#pw_find','');
    const savedLocally = card('saved').locator('.pw-ph img');
    assert.match(await savedLocally.getAttribute('src'), /^\/media\//);
    await savedLocally.scrollIntoViewIfNeeded();
    await savedLocally.evaluate(img => img.decode());

    const shots = process.env.LCR_UI2_SCREENSHOTS;
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await visible.screenshot({ path: path.join(shots, 'waiting-' + width + '.png'), animations: 'disabled' });
    }
    await visible.locator('[data-new]').click();
    const editor = page.locator('#po_ed'), cap = editor.locator('#pe_cap'), message = editor.locator('#pe_msg');
    await cap.fill('');
    assert.equal(await editor.locator('#pe_priceRow').isVisible(), false);
    assert.equal(await editor.locator('#pe_itemRow').isVisible(), true);
    const gap = await cap.evaluate(el => document.querySelector('#pe_drop').getBoundingClientRect().top - el.getBoundingClientRect().bottom);
    assert.ok(gap >= 0 && gap < 165, 'Khoảng cách từ Caption tới Ảnh là ' + gap);
    assert.equal(await editor.locator('#pe_cmt').evaluate(el => el.open), false);
    await editor.locator('#pe_choose').scrollIntoViewIfNeeded();
    if (shots) await page.screenshot({ path: path.join(shots, 'editor-' + width + '.png'), animations: 'disabled' });
    assert.equal(await editor.locator('#pe_save').evaluate(button => {
      const b = button.getBoundingClientRect();
      return b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth;
    }), true);

    const prompt = page.waitForEvent('dialog');
    const enable = editor.getByRole('button', { name: 'Bật đăng', exact: true }).click();
    const warning = await prompt;
    assert.match(warning.message(), /chưa có caption/);
    await warning.dismiss();
    await enable;
    assert.equal((await jobs()).some(j => j.itemId === itemId), false);
    await editor.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
    await message.getByText('Đã lưu nháp', { exact: true }).waitFor();
    let saved = (await jobs()).find(j => j.itemId === itemId);
    assert.equal(saved.active, 0);
    const id = saved.id;

    await cap.fill('Caption thử bật đăng');
    await editor.getByRole('button', { name: 'Bật đăng', exact: true }).click();
    await message.getByText('Đã lưu và bật đăng', { exact: true }).waitFor();
    assert.equal((await jobs()).find(j => j.id === id).active, 1);
    await cap.fill('Caption thử lưu chỉnh sửa');
    await editor.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await message.getByText('Đã lưu thay đổi', { exact: true }).waitFor();
    saved = (await jobs()).find(j => j.id === id);
    assert.equal(saved.active, 1);
    assert.match(saved.captions.ba, /Caption thử lưu chỉnh sửa/);
    const stop = editor.getByRole('button', { name: 'Lưu nháp và tắt đăng', exact: true });
    const cancel = page.waitForEvent('dialog');
    const cancelled = stop.click();
    const confirmation = await cancel;
    assert.match(confirmation.message(), /tắt đăng món này/);
    await confirmation.dismiss();
    await cancelled;
    assert.equal((await jobs()).find(j => j.id === id).active, 1, 'Huỷ thì món vẫn đang bật đăng');
    page.once('dialog', dialog => dialog.accept());
    await stop.click();
    await message.getByText('Đã lưu nháp và tắt đăng', { exact: true }).waitFor();
    assert.deepEqual((await jobs()).filter(j => j.itemId === itemId).map(j => [j.id,j.active]), [[id,0]]);
    if (width === 390) {
      await page.locator('#po_sub [data-p=wait]').click();
      await card(itemId).getByText('Chưa gắn ảnh vào bài', { exact: true }).waitFor();
    }
  });
}
test('Ký gửi trong Chờ lên bài → kiểm tra thư mục, hủy bỏ món, nhập giá, soạn bài và bán',async t=>{
  const page=await open(t);
  assert.equal(await page.locator('#po_sub [data-p=kg]').count(),0);
  await page.locator('#pw_side [data-s=kg]').click();
  const panel=page.locator('#pw_kg');
  const row=panel.locator('.kg-product').filter({hasText:'Mẫu mới'});
  assert.equal(await row.locator('.kg-main b').innerText(),'Mẫu mới');
  if(process.env.LCR_KG_SHOT)await page.screenshot({path:process.env.LCR_KG_SHOT});
  await page.setViewportSize({width:390,height:820});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  assert.doesNotMatch(await panel.innerText(),/Đối soát|Người gửi/);
  const posted=[];
  page.on('request',req=>{
    if (req.method()==='POST' && req.url().endsWith('/api/consign/remove')) posted.push(req.postDataJSON());
  });
  await row.getByText('Bỏ món').click();
  const dlg=page.locator('.kg-dialog');
  assert.match(await dlg.locator('.kg-folder').innerText(), /Mẫu mới/);
  assert.ok(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await dlg.getByText('Hủy').click();
  assert.equal(posted.length,0);
  await row.getByText('Bỏ món').click();
  await dlg.getByText('Chuyển vào Thùng rác',{exact:true}).click();
  await dlg.locator('[role=alert]').waitFor();
  assert.match(await dlg.locator('[role=alert]').innerText(), /Google Drive/);
  assert.equal(posted.length,1);
  assert.ok(posted[0].confirm && posted[0].token && posted[0].id);
  assert.equal(posted[0].dir,undefined);
  await dlg.getByText('Hủy').click();
  await panel.locator('[data-id=posted]').click();
  assert.equal(await row.count(),0);
  await panel.locator('[data-id=wait]').click();
  await page.setViewportSize({width:1280,height:900});
  await row.getByText('Chi tiết').click();
  await dlg.locator('[name=price]').fill('2tr5');
  await dlg.locator('[data-kg=suggest]').click();
  assert.equal(await dlg.locator('[name=due]').inputValue(),'2000000');
  await dlg.locator('[type=submit]').click();
  await dlg.waitFor({state:'hidden'});
  await row.getByText('Tạo bài').click();
  await page.locator('#pe_title').waitFor();
  const j=(await jobs()).find(i=>i.title==='Mẫu mới');
  assert.equal(j.price,2500000);
  assert.equal(j.images.length,1);
  assert.ok(!j.active);
  await page.locator('#po_sub [data-p=wait]').click();
  await row.getByText('Chi tiết').click();
  page.on('dialog',d=>d.type()==='prompt'?d.accept('2tr4'):d.accept());
  await dlg.locator('[data-kg=sell]').click();
  await dlg.waitFor({state:'hidden'});
  await row.waitFor({state:'detached'});
  assert.equal((await jobs()).find(i=>i.id===j.id).status,'daban');
  await page.setViewportSize({width:390,height:820});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
});

test('Random caption cập nhật ngay, giữ cú pháp đúng tài khoản, hỗ trợ hoàn tác và lưu nháp', async t => {
  const page = await open(t);
  await page.locator('[data-new="rc-item"]').click();
  const cap = page.locator('#pe_cap'), preview = page.locator('#rc_preview');
  await cap.fill('Nội dung tự viết');
  await page.locator('#pe_random').click();
  assert.equal(await page.locator('#rc_name').inputValue(), 'Ngọn carbon thử');
  await page.locator('#rc_price').selectOption('exact');
  await preview.getByText(/1m8/).waitFor();
  let newRequests = 0;
  page.on('request', req => { if (req.url().endsWith('/api/post/preview') && req.postDataJSON().caption === '{giá}') newRequests++; });
  await page.locator('#rc_condition').fill('Xước ở đuôi');
  await page.locator('#rc_pin').fill('Radial');
  assert.match(await preview.innerText(), /Xước ở đuôi/);
  const before = await preview.innerText();
  await page.locator('#rc_pin').fill('Wavy');
  assert.equal(await preview.innerText(), before.replace('Radial', 'Wavy'));
  const shots = process.env.LCR_UI2_SCREENSHOTS;
  if (shots) await page.locator('#rc_dialog').screenshot({ path: path.join(shots, 'random.png') });
  await page.locator('#rc_random').click();
  assert.notEqual(await preview.innerText(), before.replace('Radial', 'Wavy'));
  await page.locator('#rc_syntax').click();
  assert.match(await preview.innerText(), /\{giá\}/);
  assert.equal(newRequests, 0);
  assert.equal(await cap.inputValue(), 'Nội dung tự viết');
  await page.keyboard.press('Escape');
  assert.equal(await cap.inputValue(), 'Nội dung tự viết');
  await page.locator('#pe_random').click();
  await page.locator('#rc_use').click();
  assert.match(await cap.inputValue(), /Wavy/);
  await page.locator('#pe_random').click();
  await page.locator('#rc_undo').click();
  assert.equal(await cap.inputValue(), 'Nội dung tự viết');
  await page.locator('#pe_capTabs button').nth(1).click();
  await page.locator('#pe_random').click();
  await page.locator('#rc_use').click();
  const written = await cap.inputValue();
  assert.match(written, /\{giá\}/);
  await page.locator('#pe_capTabs button').first().click();
  assert.equal(await cap.inputValue(), 'Nội dung tự viết');
  await page.locator('#pe_save').click();
  await page.locator('#pe_msg').getByText(/Đã lưu nháp/).waitFor();
  const job = (await jobs()).find(j => j.itemId === 'rc-item');
  assert.equal(job.active, 0);
  assert.equal(job.captions.gb, written);
  await page.evaluate(id => poEdit(id), job.id);
  await page.locator('#pe_random').click();
  assert.equal(await page.locator('#rc_pin').inputValue(), 'Wavy');
  await page.locator('#rc_close').click();
  await page.locator('#pe_item').selectOption('no-price');
  await page.locator('#pe_random').click();
  assert.equal(await page.locator('#rc_pin').inputValue(), '');
  assert.equal(await page.locator('#rc_price').inputValue(), 'none');
  assert.doesNotMatch(await preview.innerText(), /1m8|Wavy/);
});

test('Random nhanh trên màn hẹp và ký gửi không lấy tiêu đề nội bộ', async t => {
  const page = await open(t, 390);
  await page.locator('#po_sub [data-p=jobs]').click();
  await page.locator('#po_random').click();
  assert.ok(await page.locator('#rc_use').isDisabled());
  await page.locator('#rc_name').fill('Gậy thử');
  await page.locator('#rc_manual').fill('2m5');
  assert.match(await page.locator('#rc_preview').innerText(), /2m5/);
  assert.ok(await page.locator('#rc_dialog .rc-body').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await page.locator('#rc_use').click();
  assert.match(await page.locator('#pe_cap').inputValue(), /2m5/);
  assert.equal(await page.locator('#pe_title').inputValue(), 'Gậy thử');
  page.once('dialog', d => d.dismiss());
  assert.equal(await page.evaluate(id => poEdit(id), consignId),false);
  assert.equal(await page.locator('#pe_title').inputValue(), 'Gậy thử');
  assert.match(await page.locator('#pe_cap').inputValue(), /2m5/);
  page.once('dialog', d => d.accept());
  await page.evaluate(id => poEdit(id), consignId);
  await page.locator('#pe_random').click();
  assert.equal(await page.locator('#rc_name').inputValue(), '');
  assert.ok(await page.locator('#rc_manual').isHidden());
  await page.locator('#rc_name').fill('Ngọn mẫu');
  await page.locator('#rc_syntax').click();
  assert.doesNotMatch(await page.locator('#rc_preview').innerText(), /K03|SGC|Ký gửi|giá/);
});

test('Random bài tổng xem đúng danh sách và chèn riêng cho tài khoản được chọn', async t => {
  const page = await open(t);
  await page.locator('#po_sub [data-p=tong]').click();
  await page.locator('#po_quickCreate').waitFor({state:'hidden'});
  await page.locator('[data-pt-new]').click();
  await page.locator('[data-pt-groups]').click();
  const range=page.locator('#pt_group option').filter({hasText:'2 đến dưới 5 triệu'});
  await range.waitFor({state:'attached'});
  await page.locator('#pt_group').selectOption(await range.getAttribute('value'));
  assert.equal(await page.locator('[data-pt-add=saved]').count(),0);
  assert.equal(await page.locator('#pt_members input').count(),0);
  await page.locator('[data-pt-add=curated]').click();
  await page.locator('[data-pt-add=mobile]').click();
  await page.locator('[data-pt-random=gb]').click();
  await page.locator('#rc_suggest').click();
  await page.locator('#rc_results').getByText(/Chưa có mẫu đủ/).waitFor();
  await page.locator('#rc_price').selectOption('exact');
  await page.locator('#rc_preview').getByText(/2\. Nhảy thử trên màn nhỏ · 2m5/).waitFor();
  await page.locator('#rc_use').click();
  assert.match(await page.locator('[data-pt-cap=gb]').inputValue(), /\{ds chi tiết\}/);
  assert.equal(await page.locator('[data-pt-cap=ba]').inputValue(), '');
  const before=await page.locator('#pt_members .stat').count();
  await page.locator('[data-pt-add-group]').click();
  assert.ok(await page.locator('#pt_members .stat').count()>before);
  assert.equal(await page.locator('[data-pt-add-group]').count(),0);
  assert.match(await page.locator('[data-pt-cap=gb]').inputValue(), /\{ds chi tiết\}/);
});

test('Random bỏ kết quả giá về muộn và sao chép đúng chế độ đang xem', async t => {
  const page = await open(t);
  await page.locator('#po_sub [data-p=jobs]').click();
  await page.locator('#po_new').click();
  await page.locator('#pe_item').selectOption('mobile');
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/post/preview', async route => {
    if (route.request().postDataJSON().caption !== '{giá mx}') return route.continue();
    pending.resolve();
    await release.promise;
    await route.continue();
  });
  await page.locator('#pe_random').click();
  await pending.promise;
  await page.locator('#rc_price').selectOption('exact');
  const preview = page.locator('#rc_preview');
  await preview.getByText(/2m5/).waitFor();
  const done = page.waitForResponse(r => r.url().endsWith('/api/post/preview') && r.request().postDataJSON().caption === '{giá mx}');
  release.resolve();
  await done;
  await page.locator('#rc_extra').fill('<b>Chỉ là chữ</b>');
  assert.equal(await preview.locator('b').count(), 0);
  assert.match(await preview.innerText(), /2m5/);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.testCopy = text; } }
  }));
  for (const view of ['plain','syntax']) {
    await page.locator('#rc_' + view).click();
    await page.locator('#rc_copy').click();
    assert.equal(await page.evaluate(() => window.testCopy), await preview.innerText());
  }
  assert.equal(await page.locator('#pe_cap').inputValue(), '');
});

test('tải trùng chỉ đọc một lần, giữ ô giá và con trỏ, báo lag không gửi bản nháp',async t=>{
  const page=await open(t);
  await page.locator('#po_sub [data-p="prices"]').click();
  const field=page.locator('#pr_table [data-pr-key="dang"]').first();
  await field.fill('3m999');
  const handle=await field.elementHandle();
  await handle.evaluate(el=>el.setSelectionRange(1,3));
  let reads=0;
  page.on('request',req=>{ if (new URL(req.url()).pathname==='/api/prices') reads++; });
  await page.evaluate(()=>Promise.all([pricePanel.open(),pricePanel.open()]));
  assert.equal(reads,1);
  assert.deepEqual(await handle.evaluate(el=>[el.isConnected,el===document.activeElement,el.value,el.selectionStart,el.selectionEnd]),[true,true,'3m999',1,3]);
  await page.locator('#nav [data-t="ctl"]').click();
  await page.locator('#lagCapture').click();
  await page.locator('#lagDownload').waitFor();
  const report=JSON.parse(fs.readFileSync(path.join(data,'lag-last.json'),'utf8'));
  assert.ok(report.ui.length && report.api.length);
  assert.doesNotMatch(JSON.stringify(report),/3m999|[?]|curated/);
});

test('ảnh Drive đổi cùng tên được đọc lại',async t=>{
  const page=await open(t);
  const url='/drive-photo?'+new URLSearchParams({dir:exact,f:first});
  const photo=()=>page.evaluate(async url=>{
    const res=await fetch(url);
    return btoa(String.fromCharCode(...new Uint8Array(await res.arrayBuffer())));
  },url);
  try {
    write(exact,first,png);
    assert.equal(await photo(),png);
    write(exact,first,png2);
    assert.equal(await photo(),png2);
  } finally {write(exact,first,png);}
});

test('đóng ngay sau khi gõ không chạy lại xem trước caption của bài đã đóng',async t=>{
  const page=await open(t);
  await page.locator('#po_sub [data-p="jobs"]').click();
  await page.locator('[data-job-row] button[title="Sửa"]').first().click();
  await page.evaluate(()=>{
    document.querySelector('#pe_cap').value='bản thử {giá}';
    poCapInput();
    poEdClose();
  });
  await wait(400);
  assert.equal(await page.evaluate(()=>poEd),null);
});

test('Bài tổng giữ thẻ khi đổi thứ tự, chỉnh dòng tại chỗ, chỉ ghép thật khi yêu cầu và lưu được',async t=>{
  const page=await open(t,1450);
  const builds=[], originals=[], texts=[];
  page.on('request',request=>{
    const url=new URL(request.url());
    if (url.pathname==='/api/post/collage/preview') builds.push(request.postDataJSON());
    if (url.pathname==='/drive-photo') originals.push(url);
    if (url.pathname==='/api/post/fb-preview') texts.push(request.postDataJSON());
  });
  await page.locator('#po_sub [data-p=tong]').click();
  await page.locator('[data-pt-new]').click();
  for (const key of ['curated','mobile']) await page.locator('[data-pt-add='+key+']').click();
  const cards=page.locator('#pt_members .pt-card');
  await cards.nth(1).locator('[data-pt-photo]:checked').waitFor();
  const firstCard=cards.first();
  await firstCard.locator('[data-pt-photo]:checked').waitFor();
  const old=await firstCard.locator('img').first().elementHandle();
  assert.match(await old.getAttribute('src'),/^\/drive-thumb\?/);
  const tile=firstCard.locator('.pt-photo');
  await tile.nth(1).locator('input').check();
  await tile.nth(1).dragTo(tile.first());
  assert.equal(await tile.nth(1).locator('small').innerText(),'Bìa');
  await firstCard.locator('[data-pt-mv][data-d="1"]').click();
  assert.ok(await old.evaluate(el=>el.isConnected));
  const second=cards.nth(1);
  await second.locator('[data-pt-label]').fill('Ngọn mẫu');
  const note=second.locator('[data-pt-note]');
  await note.fill('1m5');
  await second.locator('.pt-warning').getByText(/Giá gõ tay/).waitFor();
  await note.fill('{lướt|đẹp} 95%');
  await second.locator('[data-pt-price]').uncheck();
  assert.equal(await second.locator('output').innerText(),'2. Ngọn mẫu — lướt 95%');
  await page.locator('#pt_title').fill('Thử mục lục');
  await page.locator('[data-pt-cap=ba]').fill('Thử\n{ds}');
  await page.locator('#pt_mode').selectOption('muc-luc');
  await page.locator('#pt_size').selectOption('vuong');
  await page.waitForFunction(()=>document.querySelector('#pt_fb').dataset.caption?.includes('2. Ngọn mẫu'));
  await page.waitForFunction(()=>document.querySelectorAll('#pt_fb .fb-photos img').length===3);
  assert.equal(builds.length,0);
  assert.equal(originals.length,0);
  assert.ok(texts.length && texts.every(body=>body.textOnly));
  await page.locator('#pt_index').selectOption('1');
  await page.locator('[data-pt-prev]').click();
  await page.waitForFunction(()=>document.querySelector('.pt-zoom img')?.naturalWidth===2048);
  assert.equal(builds.length,1);
  assert.equal(builds[0].index,1);
  await page.locator('.pt-zoom button').click();
  await page.locator('[data-pt-save]').click();
  await page.locator('#pt_dlg').waitFor({state:'hidden'});
  const saved=(await jobs()).find(job=>job.title==='Thử mục lục');
  assert.equal(saved.images.length,3);
  assert.equal(saved.members[1].label,'Ngọn mẫu');
  assert.equal(saved.members[1].showPrice,false);
  assert.equal(saved.members[1].note,'{lướt|đẹp} 95%');
  assert.equal(saved.collage.mode,'muc-luc');
  assert.equal(saved.collage.size,'vuong');
  await page.locator('[data-pt-edit="'+saved.id+'"]').click();
  assert.equal(await page.locator('#pt_limit').inputValue(),'12');
  assert.equal(await note.inputValue(),'{lướt|đẹp} 95%');
});

test('API Drive trả kích thước đã xoay, ảnh nhỏ có ETag và đường dẫn được bảo vệ',async()=>{
  const folder=await (await fetch(base+'/api/post/drive-photos?itemIds=curated,mobile')).json();
  const meta=folder.curated.details[0];
  assert.equal(meta.w,1);
  assert.equal(meta.h,1);
  assert.ok(meta.size>0 && meta.mtimeMs>0);
  const resp=await fetch(base+meta.thumb);
  assert.equal(resp.status,200);
  assert.equal(resp.headers.get('content-type'),'image/jpeg');
  assert.match(resp.headers.get('cache-control'),/private, max-age=31536000, immutable/);
  const tag=resp.headers.get('etag');
  assert.ok(tag);
  await resp.arrayBuffer();
  assert.equal((await fetch(base+meta.thumb,{headers:{'If-None-Match':tag}})).status,304);
  assert.equal((await fetch(base+'/drive-thumb?w=160&dir=..&f=x.jpg')).status,404);
});
