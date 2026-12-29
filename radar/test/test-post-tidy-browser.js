'use strict';
if (!require('./has-browser')()) return;
/* Bài đăng: bật bài tự gắn ảnh, lưu lỗi thì công tắc về chỗ cũ, tên dài không đẩy nút, thiếu giá báo đúng việc,
   Đối soát cuộn đúng chỗ, cập nhật xong không mất chữ đang gõ, panel xoá bài quá 1 tháng. */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp, 'lcr-tidy-'));
process.env.LCR_DATA_DIR = data;
const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { PostStore } = require('../src/poster');
const H = 3600e3, DAY = 24 * H;
const root = path.join(data, 'drive'), full = 'Kho/Nhảy/057 Có ảnh', bare = 'Kho/Nhảy/058 Trống ảnh';
const LONG = 'Ngọn carbon mẫu tên rất dài để thử bảng bài đăng không đẩy nút Sửa ra ngoài màn hình khi mở nửa cửa sổ';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYmeUCAANHAWg/dUUlAAAAAElFTkSuQmCC', 'base64');
let child, base, browser;

before(async () => {
  for (const dir of [full, bare]) fs.mkdirSync(path.join(root, dir), { recursive: true });
  for (const name of ['1.png', '2.png', '3.png']) fs.writeFileSync(path.join(root, full, name), png);
  const db = new DB(), drive = new DriveLink(db), store = new PostStore(db), x = db.db;
  db.saveSettings({ driveRoot: root, notionToken: '', aiKey: '', postAuto: false, commentBg: false, autoStart: false });
  db.upsertItems([['du', 'Nhảy có ảnh', 2700000], ['trong', 'Nhảy trống ảnh', 2300000], ['dai', LONG, 1800000], ['gia', 'Bao chưa có giá', 0]]
    .map(([id, name, price]) => ({ id, name, price, status: 'Còn hàng' })), { replace: true });
  drive.sync(); drive.setLink('du', full); drive.setLink('trong', bare);
  const job = (itemId, title, active, extra = {}) => store.saveJob({ itemId, title, acc: 'ba', active, captions: { ba: 'Bán {giá}' }, ...extra });
  job('du', 'Nhảy có ảnh', false); job('trong', 'Nhảy trống ảnh', false);
  for (const id of [job('dai', LONG, true), job('gia', 'Bao chưa có giá', true)]) store.addImages(id, [{ name: 'a.png', data: png }]);
  const add = x.prepare("INSERT INTO ppost(jobId,itemId,acc,gid,groupName,title,text,status,link,postedAt,reviewNote) VALUES(1,'du','ba',?,?,?,'Bán cây mẫu',?,?,?,'')");
  for (let i = 0; i < 40; i++) add.run('g' + i, 'Nhóm ' + i, 'Lượt gửi ' + i, 'khong_ro', '', Date.now() - 5 * H - i * 60e3);
  for (let i = 0; i < 12; i++) add.run('o' + i, 'Nhóm cũ ' + i, 'Bài cũ <b>' + i, 'ok', `https://www.facebook.com/groups/o${i}/posts/9${i}`, Date.now() - (40 + i) * DAY);
  x.close();
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.on('listening', () => process.send('ready'))"], {
    cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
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

async function open(t, hash = '#post/jobs', width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'vi-VN', timezoneId: 'Asia/Bangkok' }), errors = [], asked = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  page.asked = asked; page.reply = true;
  page.on('dialog', d => { asked.push(d.message()); return page.reply ? d.accept() : d.dismiss(); });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/' + hash);
  // Trang chủ không tải dữ liệu đăng bài, nên từ đó bấm sang là lúc PO còn trống.
  await page.waitForFunction(home => home ? document.querySelector('#home.on') : PO, hash === '#home');
  return page;
}
const jobs = async () => (await (await fetch(base + '/api/post/state')).json()).jobs;
const jobOf = async itemId => (await jobs()).find(j => j.itemId === itemId);
const shot = async (page, name) => { if (process.env.LCR_SHOT) await page.screenshot({ path: path.join(process.env.LCR_SHOT, name + '.png') }); };

test('bật bài chưa có ảnh: thư mục có ảnh thì tự gắn, thư mục trống thì hỏi, lưu lỗi thì công tắc về chỗ cũ', async t => {
  const page = await open(t), box = title => page.getByRole('checkbox', { name: 'Bật đăng ' + title });
  await box('Nhảy có ảnh').check();
  await page.getByText('Đã gắn 3 ảnh từ thư mục của món').waitFor();
  let job = await jobOf('du');
  assert.deepEqual([job.active, job.images.length, page.asked.length], [1, 3, 0]);

  page.reply = false;
  await box('Nhảy trống ảnh').click();
  await page.waitForFunction(() => !document.querySelector('#po_jobs [data-state=off] input').disabled);
  assert.match(page.asked[0], /chưa có ảnh/);
  assert.deepEqual([await box('Nhảy trống ảnh').isChecked(), (await jobOf('trong')).active], [false, 0]);

  await page.route('**/api/post/job/active', r => r.fulfill({ status: 500, json: { error: 'Ổ đĩa đầy' } }));
  await box('Nhảy có ảnh').click();
  await page.getByText(/Chưa lưu được/).waitFor();
  assert.equal(await box('Nhảy có ảnh').isChecked(), true, 'lưu lỗi thì vẫn hiện đang bật');
  await page.unroute('**/api/post/job/active');

  page.reply = true;
  await box('Nhảy trống ảnh').click();
  const row = page.locator('#po_jobs tr', { hasText: 'Nhảy trống ảnh' });
  await row.getByText('Chưa gắn ảnh vào bài').waitFor();
  assert.equal((await jobOf('trong')).active, 1);
  // Bỏ ảnh vào thư mục rồi bấm gắn ngay tại dòng.
  fs.writeFileSync(path.join(root, bare, 'moi.png'), png);
  await row.getByRole('button', { name: 'Gắn ảnh từ thư mục' }).click();
  await row.getByText('Chưa gắn ảnh vào bài').waitFor({ state: 'detached' });
  assert.equal((await jobOf('trong')).images.length, 1);
});

test('tạo bài rồi bấm Bật đăng cũng tự gắn ảnh, không gửi bài trống', async t => {
  const res = await fetch(base + '/api/post/job', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itemId: 'du', title: 'Bài hai', acc: 'ba', active: true, captions: { ba: 'Bán' }, lists: [], times: [], days: [] }) });
  const r = await res.json();
  assert.deepEqual([r.photosAdded, r.images.length], [3, 3]);
  assert.equal((await jobs()).find(j => j.id === r.id).active, 1);
  const page = await open(t, '#post/jobs/' + r.id);
  await page.locator('#pe_imgs img').first().waitFor();
  assert.equal(await page.locator('#pe_imgs img').count(), 3);
});

test('tên món dài xuống dòng, nút Sửa còn trong màn hình; món thiếu giá báo nhập giá', async t => {
  for (const width of [1280, 1000, 640]) {
    const page = await open(t, '#post/jobs', width);
    const edit = await page.getByRole('button', { name: 'Sửa bài ' + LONG }).boundingBox();
    assert.ok(edit.x >= 0 && edit.x + edit.width <= width, width + ': ' + JSON.stringify(edit));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#po_jobs').scrollWidth <= document.querySelector('#po_jobs').clientWidth + 1), 'không tràn ngang ở ' + width);
    await shot(page, 'bai-dang-' + width);
  }
  const page = await open(t), badges = await page.evaluate(() => PO.jobs.filter(j => j.active).map(j => [j.itemId, captionPrices.badge(j)]));
  assert.match(badges.find(b => b[0] === 'gia')[1], /Món chưa có giá .*data-price-id="gia".*Nhập giá/);
  assert.equal(badges.find(b => b[0] === 'dai')[1], '');
});

test('Chờ lên bài không còn mục Đã đăng; món đã bật mở thẳng dòng ở Bài đăng', async t => {
  const page = await open(t, '#post/wait');
  await page.locator('#pw_chips button').first().waitFor();
  assert.doesNotMatch(await page.innerText('#pw_chips'), /Đã đăng/);
  await page.evaluate(() => pwOpenMatch('dai'));
  await page.waitForFunction(name => document.activeElement?.closest('[data-job-row]')?.textContent.includes(name), LONG);
  assert.equal(await page.evaluate(() => poSub), 'jobs');
});

test('Đối soát lượt gửi cuộn đúng chỗ ngay lần đầu', async t => {
  const page = await open(t, '#home');
  await page.route('**/api/post/report?*', async r => { await wait(400); return r.continue(); });
  await page.evaluate(() => poGoReview());
  await page.waitForFunction(() => document.activeElement?.id === 'po_reviewTitle');
  await wait(300);
  const top = await page.locator('#po_reviewTitle').evaluate(e => e.getBoundingClientRect().top);
  assert.ok(top >= 0 && top < 450, 'tiêu đề ở ' + top);
  const id = await page.locator('.po-review-row').nth(20).evaluate(e => Number(e.id.split('-').at(-1)));
  await page.evaluate(() => show('home'));
  await page.evaluate(id => poGoReview(id), id);
  await page.waitForFunction(id => document.activeElement?.parentElement?.id === 'po-review-' + id, id);
  await wait(300);
  const row = await page.locator('#po-review-' + id + ' summary').boundingBox();
  assert.ok(row.y >= 0 && row.y < 450, 'lượt gửi ở ' + row.y);
});

test('cập nhật xong không tự tải lại khi còn chữ chưa lưu', async t => {
  const page = await open(t, '#home');
  let boot = 1;
  await page.route('**/api/app/version', async r => { const v = await (await r.fetch()).json(); return r.fulfill({ json: { ...v, boot } }); });
  const check = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const settle = async () => { await check(); await wait(300); boot++; await check(); await wait(500); return page.evaluate(() => window.kept === 1); };
  // Cài đặt đã gõ, con trỏ đã rời ô.
  await page.evaluate(() => { window.kept = 1; show('post', 'cfg'); });
  await page.waitForFunction(() => PO);
  await page.evaluate(() => poCfgShow($('#pc_ban')));
  await page.locator('#pc_ban').fill('từ cấm mới');
  await page.locator('#pc_ban').blur();
  assert.equal(await settle(), true);
  assert.match(await page.innerText('.app-update'), /Còn cài đặt chưa lưu/);
  // Không còn gì chưa lưu thì vẫn tự tải lại như trước.
  await page.evaluate(() => { poCfgTouched = false; $('#pc_ban').value = ''; show('home'); });
  boot++;
  await Promise.all([page.waitForEvent('load'), check()]);
  assert.equal(await page.evaluate(() => window.kept), undefined);
});

test('Bài quá 1 tháng: xem trước, hỏi lại rồi mới bật, tắt được', async t => {
  const page = await open(t, '#post/rep'), panel = page.locator('#po_expire');
  await panel.locator('summary').first().click();
  await panel.getByText('12 bài').first().waitFor();
  assert.match(await panel.innerText(), /tối đa 10 bài một ngày[\s\S]*khoảng 2 ngày/);
  await panel.getByText('Các bài sẽ xoá trước').click();
  assert.equal(await panel.locator('details li a').count(), 5);
  assert.match(await panel.locator('details li').first().innerText(), /Bài cũ <b>11/);
  const on = async () => (await (await fetch(base + '/api/post/expire')).json()).on;
  page.reply = false;
  await page.locator('#px_on').click();
  assert.deepEqual([await page.locator('#px_on').isChecked(), await on()], [false, false]);
  assert.match(page.asked[0], /12 bài[\s\S]*không lấy lại được/);
  page.reply = true;
  await page.locator('#px_on').click();
  await panel.getByText('Đang tắt tự chạy').waitFor();
  assert.equal(await on(), true);
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'xoa-bai-cu');
  await page.locator('#px_on').click();
  await panel.getByText('Đang tắt tự chạy').waitFor({ state: 'detached' });
  assert.equal(await on(), false);
});
