'use strict';
// Tạo bài tổng từ đầu đến cuối trên trình duyệt: món thiếu ảnh, thiếu nhóm, lưu, và bài cũ không đăng được.
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict'), { test, before, after } = require('node:test'), { once } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp, 'lcr-tong-ui-')), root = path.join(data, 'drive');
process.env.LCR_DATA_DIR = data;
const { DB } = require('../src/db'), { DriveLink } = require('../src/drive'), { PostStore } = require('../src/poster');
const names = ['Ngọn Một', 'Ngọn Hai', 'Ngọn Ba', 'Ngọn Trống', 'Ngọn HEIC', 'Ngọn Bốn', 'Ngọn Năm', 'Ngọn Sáu', 'Ngọn Bảy'];
let child, base, browser, oldId;

before(async () => {
  const items = names.map((name, i) => ({ id: 'm' + (i + 1), name, status: 'Còn hàng', price: 1000000 * (i + 1) }));
  items.push({ id: 'cho', name: 'Ngọn Chờ kiểm tra', status: 'Đang nhập', price: 1000000 });
  for (const [i, it] of items.entries()) {
    const dir = path.join(root, 'Kho/1. Ngọn', String(i + 1).padStart(3, '0') + ' ' + it.name);
    fs.mkdirSync(dir, { recursive: true });
    if (it.id === 'm4') continue;
    if (it.id === 'm5') { fs.writeFileSync(path.join(dir, 'IMG_1.HEIC'), 'x'); continue; }
    for (let k = 1; k <= 5; k++) await sharp({ create: { width: 1200, height: 1600, channels: 3, background: { r: 40 * k, g: 20 * i, b: 90 } } }).jpeg().toFile(path.join(dir, `IMG_${k}.jpg`));
  }
  const db = new DB(), drive = new DriveLink(db), st = new PostStore(db);
  db.saveSettings({ driveRoot: root, notionToken: '', aiKey: '', postAuto: false, commentBg: false, autoStart: false });
  db.upsertItems(items, { replace: true });
  drive.sync();
  for (const [i, it] of items.entries()) drive.setLink(it.id, 'Kho/1. Ngọn/' + String(i + 1).padStart(3, '0') + ' ' + it.name);
  for (const l of st.lists()) st.delList(l.id);
  for (const n of [1, 2]) st.saveList({ name: 'Danh sách ' + n, groups: [{ url: 'https://www.facebook.com/groups/900' + n, name: 'Nhóm ' + n }] });
  oldId = await st.saveTong({ title: 'Bài cũ thiếu nhóm', acc: 'ba', captions: { ba: '{ds}' }, frames: 1, timeMode: 'auto',
    members: [{ itemId: 'm1', photos: ['Kho/1. Ngọn/001 Ngọn Một/IMG_1.jpg'] }] }, root);
  db.db.close();
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(done => socket.close(done));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.on('listening', () => process.send('ready'))"], { cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined });
});
after(async () => {
  await browser?.close();
  if (child?.exitCode === null) { const gone = once(child, 'exit'); child.kill(); await gone; }
  if (path.dirname(data) === temp) fs.rmSync(data, { recursive: true, force: true });
});
async function open(t, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'vi-VN' });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/#post');
  await page.locator('#po_sub [data-p=tong]').click();
  return page;
}
const jobs = async () => (await (await fetch(base + '/api/post/state')).json()).jobs.filter(j => j.kind === 'tong');
const add = (page, ...ids) => ids.reduce((p, id) => p.then(() => page.locator(`[data-pt-add="${id}"]`).click()), Promise.resolve());
const message = (page, text) => page.locator('#pt_msg').filter({ hasText: text }).waitFor();

test('tạo bài: món thiếu ảnh bỏ một lần bấm, thiếu nhóm thì báo đúng chỗ, lưu xong có nhóm để đăng', async t => {
  const page = await open(t), loaded = [];
  page.on('request', r => { if (/\/drive-(photo|thumb)\?/.test(r.url())) loaded.push(r.url()); });
  await page.locator('[data-pt-new]').click();
  assert.match(await page.locator('[data-pt-cap=ba]').inputValue(), /\{ds\}/);
  assert.equal(await page.locator('#pt_lists input:checked').count(), 0, 'có nhiều danh sách thì phải tự chọn');
  assert.equal(await page.locator('[data-pt-add=cho]').count(), 0, 'món chưa còn hàng không nằm trong danh sách chọn');
  await page.locator('[data-pt-save]').click();
  await message(page, 'Chưa chọn món');
  await add(page, 'm1', 'm4', 'm2', 'm5', 'm3');
  await page.locator('.pt-card').filter({ hasText: 'Ngọn Trống' }).getByText('Thư mục Drive chưa có ảnh.').waitFor();
  await page.locator('.pt-card').filter({ hasText: 'Ngọn HEIC' }).getByText(/1 ảnh HEIC/).waitFor();
  await page.locator('[data-pt-save]').click();
  await message(page, /Món 2 \(Ngọn Trống\).+và 1 món nữa/);
  assert.equal((await jobs()).length, 1);
  await page.locator('[data-pt-drop]').click();
  assert.equal(await page.locator('.pt-card').count(), 3);
  assert.equal(await page.locator('#pt_drop').isVisible(), false);
  await page.locator('[data-pt-save]').click();
  await message(page, 'Chưa chọn nhóm đăng');
  await page.waitForFunction(() => document.activeElement === document.querySelector('#pt_lists input'));   // con trỏ nhảy tới chỗ thiếu

  // Sửa xong chỗ thiếu là hết báo. Xoá caption hoặc dùng chữ cấm thì vẫn chặn.
  await page.locator('#pt_lists input').first().check();
  assert.equal(await page.locator('#pt_msg').innerText(), '');
  const cap = page.locator('[data-pt-cap=ba]'), good = await cap.inputValue();
  await cap.fill('');
  await page.locator('[data-pt-save]').click();
  await message(page, 'Bá Long chưa có caption');
  await cap.fill('{ds} xem www.example.test');
  await page.locator('[data-pt-save]').click();
  await message(page, 'có link');
  await cap.fill(good);
  assert.equal(await page.locator('#pt_dlg').evaluate(d => d.open), true);

  // Tick ảnh và đổi thứ tự không vẽ lại thẻ, không tải lại ảnh nào.
  await page.waitForFunction(() => [...document.querySelectorAll('#pt_members img')].every(i => i.complete));
  await page.locator('.pt-card').first().evaluate(el => { window.firstCard = el; window.firstImage = el.querySelector('img'); });
  const before = loaded.length, photos = page.locator('.pt-card').first().locator('[data-pt-photo]');
  for (const i of [1, 2, 3]) await photos.nth(i).check();
  await photos.nth(4).click();
  assert.equal(await photos.nth(4).isChecked(), false);
  await page.locator('.pt-card').first().getByText(/tối đa 4 ảnh/).waitFor();
  await page.locator('.pt-card').first().locator('[data-d="1"]').click();
  assert.deepEqual(await page.locator('.pt-name b').allInnerTexts(), ['Ngọn Hai', 'Ngọn Một', 'Ngọn Ba']);
  assert.equal(await page.evaluate(() => window.firstCard === document.querySelectorAll('.pt-card')[1] && window.firstImage.isConnected), true);
  assert.equal(loaded.length, before);
  assert.deepEqual(loaded.filter(u => !u.includes('/drive-thumb?')), [], 'hộp thoại không tải ảnh gốc');

  await page.locator('[data-pt-save]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  const saved = (await jobs()).find(j => j.id !== oldId);
  assert.deepEqual(saved.members.map(m => [m.itemId, m.photos.length]), [['m2', 1], ['m1', 4], ['m3', 1]]);
  assert.deepEqual([saved.active, saved.nGroups, saved.setupIssue, saved.collage.frames], [1, 1, '', 2]);
  assert.deepEqual([saved.collage.style, saved.images.length], ['luoi', 5], 'mặc định Lưới kín, sáu ảnh thành hai khung, thêm ba ảnh riêng');
});

test('Kho chọn nhiều món theo thứ tự, giữ lựa chọn khi lọc và mở Bài tổng', async t => {
  const page = await open(t, 390);
  await page.click('#salesNav [data-page=warehouse]');
  await page.fill('#wh_query','ngon hai');
  await page.click('[data-item=m2] [data-wh=pick]');
  await page.fill('#wh_query','ngon mot');
  await page.click('[data-item=m1] [data-wh=pick]');
  await page.click('[data-wh=bundle]');
  await page.waitForSelector('#pt_dlg [data-pt-cell]');
  assert.deepEqual(await page.locator('#pt_members .pt-card').evaluateAll(cards=>cards.map(c=>c.dataset.ptMember)), ['m2','m1']);
  await page.click('[data-pt-jump=pt-text]');
  assert.ok(await page.locator('#pt_cap_main textarea').first().isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.fill('#pt_title','Bài từ kho');
  await page.click('[data-pt-draft]');
  await page.waitForSelector('#pt_dlg',{state:'hidden'});
  assert.equal(await page.locator('#po_drafts').count(),0);
  await page.click('#po_sub [data-p=tong]');
  await page.locator('.pt-row').filter({hasText:'Bài từ kho'}).getByRole('button',{name:'Sửa',exact:true}).click();
  await page.waitForSelector('#pt_dlg[open]');
  assert.equal(await page.inputValue('#pt_title'),'Bài từ kho');
});

test('bài cũ không đăng được hiện lý do, sửa xong thì hết', async t => {
  const page = await open(t), row = page.locator('.pt-row').filter({ hasText: 'Bài cũ thiếu nhóm' });
  assert.match(await row.innerText(), /Không đăng được[\s\S]+Chưa chọn danh sách nhóm đăng/);
  await row.getByRole('button', { name: 'Sửa' }).click();
  await message(page, 'Chưa chọn nhóm đăng');
  await page.locator('#pt_lists input').first().check();
  await page.locator('[data-pt-save]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  await row.getByText('Chờ bật tự chạy').waitFor();
  assert.equal((await jobs()).find(j => j.id === oldId).setupIssue, '');
});

test('số khung tự chia theo mật độ cho bài mới, báo ảnh nhỏ, tăng khung một lần bấm, xem đúng cỡ đăng', async t => {
  const page = await open(t);
  await page.locator('[data-pt-new]').click();
  await add(page, 'm1', 'm2', 'm3', 'm6', 'm7', 'm8', 'm9');
  await page.locator('#pt_sizes').getByText(/Ảnh nhỏ nhất trong khung \d+ × \d+ px/).waitFor();
  assert.equal(await page.locator('#pt_frames').inputValue(), '2', 'bốn ảnh một khung');
  await page.locator('#pt_own').uncheck();
  await page.locator('#pt_frames').selectOption('1');
  for (const card of await page.locator('.pt-card').all()) for (const i of [1, 2, 3]) await card.locator('[data-pt-photo]').nth(i).check();
  await page.locator('#pt_sizes.pt-tiny').waitFor();
  assert.equal(await page.locator('#pt_frames').inputValue(), '1', 'Long đã chọn thì app không đổi nữa');
  await page.locator('[data-pt-frames]').click();
  const frames = +await page.locator('#pt_frames').inputValue();
  assert.ok(frames > 1);
  await page.locator('[data-pt-prev]').click();
  const box = page.locator('.fb-lightbox');
  await box.getByText(new RegExp(`Ảnh 1/${frames} · \\d+ × \\d+ px`)).waitFor();
  assert.deepEqual(await box.locator('img').evaluate(async img => { await img.decode(); return [Math.max(img.naturalWidth, img.naturalHeight), new URL(img.src).protocol]; }), [2048, 'http:']);
  await box.locator('img').click();
  assert.equal(await box.locator('img').evaluate(img => img.clientWidth === img.naturalWidth), true);
  await box.getByRole('button', { name: 'Đóng' }).click();
  let asked = 0;
  page.on('dialog', d => { asked++; return asked === 1 ? d.dismiss() : d.accept(); });
  await page.locator('[data-pt-close]').click();
  assert.equal(await page.locator('#pt_dlg').isVisible(), true, 'chưa lưu thì hỏi trước khi đóng');
  await page.locator('[data-pt-close]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  assert.equal(asked, 2);
});

test('chọn Cây chủ lực, cây chính, ảnh riêng: đếm đúng, xem trước đúng số ảnh, mở lại còn nguyên', async t => {
  const page = await open(t), set = page.locator('#pt_set');
  await page.locator('[data-pt-new]').click();
  assert.equal(await page.locator('#pt_own').isChecked(), true);
  await add(page, 'm1', 'm2', 'm3', 'm6');
  await page.locator('.pt-own').nth(3).waitFor();
  assert.equal(await set.innerText(), '1 khung + 4 ảnh riêng');
  assert.equal(await page.locator('#pt_hero').isVisible(), false);
  await page.locator('.pt-styles label').filter({ hasText: 'Cây chủ lực' }).click();
  await page.locator('#pt_hero').selectOption('m3');
  const shown = page.waitForResponse(async r => r.url().endsWith('/fb-preview') && r.request().postDataJSON().hero === 'm3' && (await r.json()).images.length === 5);
  await page.locator('#pt_title').fill('Bài chủ lực');
  await page.locator('#pt_lists input').first().check();
  await shown;
  // Ảnh riêng là ảnh đang tick đầu tiên. Bỏ tick thì dấu chuyển sang ảnh kế.
  const first = page.locator('.pt-card').first();
  await first.locator('[data-pt-photo]').nth(2).check();
  await first.locator('[data-pt-photo]').nth(0).uncheck();
  assert.equal(await first.locator('.pt-own input').getAttribute('aria-label'), 'Ảnh 3');
  await page.locator('.pt-card').nth(2).locator('[data-d="-1"]').click();
  assert.equal(await page.locator('#pt_hero option:checked').innerText(), '2. Ngọn Ba', 'đổi chỗ thì cây chính vẫn là cây đó');
  await page.locator('[data-pt-save]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  const job = (await jobs()).find(j => j.title === 'Bài chủ lực');
  assert.deepEqual([job.collage.style, job.collage.hero, job.images.length], ['chuluc', 'm3', 5]);
  const row = page.locator('.pt-row').filter({ hasText: 'Bài chủ lực' });
  await row.getByText('1 khung + 4 ảnh riêng').waitFor();
  await row.getByRole('button', { name: 'Sửa' }).click();
  await page.locator('#pt_dlg[open]').waitFor();
  assert.deepEqual(await page.evaluate(() => [$('[name=pt_style]:checked').value, $('#pt_hero').value, $('#pt_own').checked]), ['chuluc', 'm3', true]);
  await page.locator('#pt_own').uncheck();
  assert.equal(await set.innerText(), '1 khung');
  await page.locator('[data-pt-save]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  assert.equal((await jobs()).find(j => j.id === job.id).images.length, 1);
});

test('Drive tắt, mất mạng và màn hẹp', async t => {
  const page = await open(t, 390);
  await page.locator('[data-pt-new]').click();
  const url = '**/api/post/drive-photos?itemId=m1';
  await page.route(url, r => r.fulfill({ json: { dir: '', photos: [], v: [], heic: 0, state: 'offline', issue: '' } }));
  await add(page, 'm1');
  await page.locator('.pt-card').getByText(/Chưa mở được Google Drive/).waitFor();
  assert.equal(await page.locator('#pt_drop').isVisible(), false, 'Drive tắt thì không rủ bỏ món');
  await page.unroute(url);
  await page.locator('[data-pt-reload]').click();
  await page.locator('.pt-card [data-pt-photo]:checked').waitFor();
  await page.locator('#pt_lists input').first().check();
  await page.route('**/api/post/job', r => r.abort());
  const n = (await jobs()).length;
  await page.locator('[data-pt-save]').click();
  await message(page, /Không nối được với LC Radar/);
  await page.unroute('**/api/post/job');
  assert.equal(await page.locator('#pt_dlg').evaluate(el => el.scrollWidth <= el.clientWidth), true);
  for (const s of ['[data-pt-save]', '[data-pt-close]']) assert.ok(await page.locator(s).evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; }));
  await page.locator('[data-pt-draft]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  assert.equal((await jobs()).length, n + 1);
});

test('Kéo đổi số, ghi chú và ẩn giá hiện ngay trên dòng, lưu rồi mở lại còn nguyên', async t => {
  const page = await open(t);
  await page.locator('[data-pt-new]').click();
  await add(page, 'm1');
  await add(page, 'm2');
  const cards = page.locator('.pt-card');
  await page.locator('.pt-card [data-pt-photo]:checked').nth(1).waitFor();
  await cards.nth(1).locator('.pt-card-head').dragTo(cards.nth(0));
  assert.equal(await cards.nth(0).getAttribute('data-pt-member'), 'm2');
  await cards.nth(0).locator('[data-pt-memo]').fill('Còn 95%');
  await cards.nth(0).locator('[data-pt-price]').uncheck();
  assert.equal(await cards.nth(0).locator('output').textContent(), '1. Ngọn Hai — Còn 95%');
  if (process.env.LCR_SHOT) await page.screenshot({ path: process.env.LCR_SHOT });
  await page.locator('[data-pt-draft]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  const saved = (await jobs()).sort((a, b) => b.id - a.id)[0];
  assert.deepEqual(saved.members.map(m => [m.itemId, m.note, m.showPrice]), [['m2', 'Còn 95%', false], ['m1', undefined, undefined]]);
  await page.locator(`[data-pt-edit="${saved.id}"]`).click();
  assert.equal(await cards.nth(0).locator('[data-pt-memo]').inputValue(), 'Còn 95%');
});

test('bấm vào ô trong khung để đổi ảnh, đổi ảnh riêng, đổi thứ tự; máy chọn xong thì ảnh riêng khác ảnh khung', async t => {
  const svg = body => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="#16181a"/>${body}</svg>`)).jpeg();
  const dir = path.join(root, 'Kho/1. Ngọn/001 Ngọn Một');
  await svg('<rect x="425" y="120" width="50" height="960" fill="#b98a55" transform="rotate(30 450 600)"/>').toFile(path.join(dir, 'IMG_2.jpg'));
  await svg('<rect x="330" y="-600" width="240" height="2400" fill="#b98a55" transform="rotate(35 450 600)"/>').toFile(path.join(dir, 'IMG_3.jpg'));
  const page = await open(t), ready = page.locator('#pt_shots:not([inert]) [data-pt-cell]'), swap = page.locator('#pt_swap');
  await page.locator('[data-pt-new]').click();
  await page.locator('#pt_own').check();   // app nhớ kiểu ảnh của bài lưu trước
  await add(page, 'm1', 'm2', 'm3');
  const card = page.locator('.pt-card').first();
  await card.locator('.pt-own [aria-label="Ảnh 2"]').waitFor();
  assert.equal(await card.locator('[data-pt-photo]:checked').getAttribute('aria-label'), 'Ảnh 3');
  await ready.nth(2).waitFor();
  const settle = () => page.waitForFunction(() => { const b = document.querySelector('#pt_shots'); return !b.inert && b.children.length; });
  await settle();
  await page.locator('[data-pt-cell="0:0"]').click();
  assert.match(await swap.innerText(), /1\. Ngọn Một/);
  await swap.locator('[aria-label="Ảnh 5"]').click();
  assert.equal(await swap.locator('.pt-swap-photos [aria-pressed=true]').getAttribute('aria-label'), 'Ảnh 5');
  await swap.getByRole('button', { name: 'Ảnh riêng' }).click();
  assert.equal(await swap.locator('.pt-swap-photos [aria-pressed=true]').getAttribute('aria-label'), 'Ảnh 2', 'đổi ô không đổi ảnh riêng');
  await swap.locator('[aria-label="Ảnh 4"]').click();
  await swap.getByRole('button', { name: 'Ra sau' }).click();
  assert.match(await swap.innerText(), /2\. Ngọn Một/);
  await swap.getByRole('button', { name: 'Xong' }).click();
  assert.equal(await page.locator('#pt_dlg').evaluate(d => d.open), true);
  await page.locator('#pt_title').fill('Đổi trong khung');
  await page.locator('[data-pt-draft]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  const job = (await jobs()).find(j => j.title === 'Đổi trong khung'), at = n => 'Kho/1. Ngọn/001 Ngọn Một/IMG_' + n + '.jpg';
  assert.deepEqual([job.members[1].itemId, job.members[1].photos, job.members[1].own], ['m1', [at(5)], at(4)]);
});

test('loại bài lọc món và đổi caption, sửa từng dòng, tắt số, chỉnh viền; lưu mẫu và nhớ kiểu ảnh cho bài sau', async t => {
  const page = await open(t), cap = page.locator('[data-pt-cap=ba]'), type = key => page.locator(`[data-pt-type="${key}"]`);
  await page.locator('[data-pt-new]').click();
  assert.deepEqual(await page.locator('[data-pt-type]').evaluateAll(b => b.map(x => x.dataset.ptType)), ['all', 'ngon']);
  await type('ngon').click();
  assert.match(await cap.inputValue(), /^Ngọn đang có sẵn\n/);
  await cap.fill('Ngọn đẹp về thêm\n{ds}');
  await type('all').click();
  assert.equal(await cap.inputValue(), 'Ngọn đẹp về thêm\n{ds}', 'caption đã sửa thì không bị thay');
  await type('ngon').click();
  await page.locator('[data-pt-keep]').click();
  await page.locator('[data-pt-forget]').waitFor();
  await add(page, 'm1', 'm2');
  const line = page.locator('[data-pt-line=m2]'), out = page.locator('.pt-card').nth(1).locator('output');
  assert.equal(await line.inputValue(), '{số}. Ngọn Hai · {giá mx}');
  await line.fill('{số}. Cây Hai zin, {giá mx} có bớt');
  assert.match(await out.textContent(), /^2\. Cây Hai zin, 2.* có bớt$/);
  await line.fill('{số}. Cây Hai 1m8');
  await page.locator('#pt_msg').filter({ hasText: 'dòng món 2 có giá gõ tay' }).waitFor();
  await line.fill('{số}. Cây Hai zin, {giá mx} có bớt');
  await page.locator('.pt-card').nth(1).locator('[data-d="-1"]').click();
  assert.match(await page.locator('.pt-card').first().locator('output').textContent(), /^1\. Cây Hai zin/);
  await page.locator('#pt_numbers').uncheck();
  assert.equal(await page.locator('#pt_tone').isChecked(), true, 'bài mới bật sẵn');
  await page.locator('.pt-card').first().locator('[data-pt-tone]').check();
  await page.locator('#pt_edge').fill('30');
  await page.locator('#pt_tint').selectOption('trang');
  await page.locator('#pt_title').fill('Bài ngọn');
  await page.locator('[data-pt-draft]').click();
  await page.locator('#pt_dlg').waitFor({ state: 'hidden' });
  const job = (await jobs()).find(j => j.title === 'Bài ngọn');
  assert.deepEqual([job.collage.numbers, job.collage.edge, job.collage.tint, job.members[0].line, job.collage.tone, job.members[0].keepTone], [false, 30, 'trang', '{số}. Cây Hai zin, {giá mx} có bớt', true, true]);
  await page.locator('[data-pt-new]').click();
  assert.deepEqual([await page.locator('#pt_edge').inputValue(), await page.locator('#pt_numbers').isChecked(), await page.locator('#pt_tint').inputValue()], ['30', false, 'trang']);
  await type('ngon').click();
  assert.equal(await cap.inputValue(), 'Ngọn đẹp về thêm\n{ds}');
});
