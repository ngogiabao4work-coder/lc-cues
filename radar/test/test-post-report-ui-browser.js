'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp, 'lcr-report-ui-'));
process.env.LCR_DATA_DIR = data;
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const midnight = Date.parse('2026-12-12T00:00:00+07:00');
const now = midnight + 3 * 3600000;
const yesterday = midnight - 86400000;
const yesterdayReview = [];
let child, browser, base;

before(async () => {
  const db = new DB(), store = new PostStore(db);
  const driveRoot = path.join(data, 'drive');
  fs.mkdirSync(path.join(driveRoot, 'Kho'), { recursive: true });
  db.saveSettings({ driveRoot, notionToken: '', aiKey: '', postAuto: false, commentBg: false, autoStart: false });
  const insert = store.x.prepare('INSERT INTO ppost (acc,gid,groupName,title,postedAt,status,link,confirmedAt) VALUES (?,?,?,?,?,?,?,?)');
  const save = (at, status, title, confirmed = false) =>
    Number(insert.run('ba', 'sample', 'Nhóm thử', title, at, status,
      confirmed ? 'https://www.facebook.com/groups/sample/posts/17' : '', confirmed ? at : 0).lastInsertRowid);
  for (let i = 0; i < 3; i++) save(yesterday + i, 'ok', 'Bài hôm qua có link ' + i, true);
  for (let i = 0; i < 2; i++) save(yesterday + 60000 + i, 'cho_duyet', 'Bài hôm qua đang chờ ' + i);
  save(yesterday + 120000, 'mat', 'Bài hôm qua từng lên rồi mất link', true);
  for (let i = 0; i < 34; i++) {
    yesterdayReview.unshift(save(yesterday + 3600000 + i, 'khong_ro', 'Bài hôm qua cần đối soát ' + i));
  }
  save(midnight, 'ok', 'Bài hôm nay có link', true);
  for (let i = 0; i < 105; i++) save(midnight + i + 1, 'khong_ro', 'Bài hôm nay cần đối soát ' + i);
  store.x.prepare('UPDATE ppost SET reviewNote = ? WHERE id = ?').run('Sai số thứ tự trong danh sách', save(midnight + 200, 'ok', 'Bài sai chữ', true));
  db.db.close();

  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  base = 'http://127.0.0.1:' + port;
  const entry = 'Date.now = () => ' + now + "; require('./server').server.on('listening', () => process.send('ready'));";
  child = spawn(process.execPath, ['-e', entry], {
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
    await fetch(base + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(1600) }).catch(() => {});
    await Promise.race([exited, wait(2000)]);
    if (child.exitCode === null) { child.kill(); await exited; }
  }
  if (path.dirname(fs.realpathSync(data)) === temp) fs.rmSync(data, { recursive: true, force: true });
});

for (const width of [1280, 640]) {
  test(`đối soát từng lượt, tiến độ và bài cần sửa chữ ở ${width}px`, async t => {
    const page = await browser.newPage({ viewport: { width, height: width === 640 ? 844 : 900 },
      locale: 'vi-VN', timezoneId: 'America/Los_Angeles', colorScheme: width === 640 ? 'dark' : 'light' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    await page.route('**/*', r => {
      const req = r.request();
      return req.method() === 'GET' && new URL(req.url()).origin === base ? r.continue() : r.abort();
    });
    await page.goto(base + '/#post/rep');
    await page.getByText('Đang hiện 100 / 141 lượt chờ xử lý.', { exact: true }).waitFor();
    assert.equal(await page.locator('#po_review .po-review-row').count(), 100);
    assert.equal(await page.locator('#po_runs, #po_rep, #po_history').count(), 0, 'phần Lịch sử gửi đã bỏ');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    // Lượt cũ không nằm trong 100 lượt đầu vẫn mở đúng.
    const old = yesterdayReview.at(-1);
    await page.evaluate(id => poGoReview(id), old);
    await page.waitForFunction(id => document.getElementById('po-review-' + id)?.open === true, old);
    assert.equal(await page.locator('#po-review-' + old + ' form').getAttribute('data-review-id'), String(old));

    // Bài lên rồi mà sai chữ: có lý do, nút chép caption gốc và link mở bài.
    const fix = page.locator('#po_fix');
    assert.equal(await fix.locator('h2').innerText(), 'Bài cần sửa chữ (1)');
    assert.match(await fix.innerText(), /Bài sai chữ[\s\S]*Sai số thứ tự/);
    assert.equal(await fix.getByRole('link', { name: 'Mở bài Facebook' }).getAttribute('href'), 'https://www.facebook.com/groups/sample/posts/17');
    await page.evaluate(() => poGoFix());
    await page.waitForFunction(() => document.activeElement?.id === 'po_fixTitle');

    let done = 1;
    await page.route('**/api/post/review*', route => route.fulfill({json:{
      total:2, rows:[], auto:'còn 12 nhóm chờ, lượt kế khoảng 15:20', bulk:{done, total:4, running:done<4, found:done, missing:0,
        skipped:1, current:['<b>nhóm mẫu</b>'], endedAt:done===4 ? Date.now() : 0}
    }}));
    await page.evaluate(()=>window.poReview());
    const bar = page.getByRole('progressbar',{name:'Tiến độ đối soát'});
    assert.equal(await bar.getAttribute('value'),'1');
    assert.equal(await bar.getAttribute('max'),'4');
    assert.equal(await page.locator('#po_reviewAuto').innerText(),'Tự đối soát: còn 12 nhóm chờ, lượt kế khoảng 15:20');
    assert.match(await page.locator('#po_reviewBulk').innerText(),/1\/4 nhóm · 25%/);
    assert.equal(await page.locator('#po_reviewBulk > b').count(),0);
    assert.equal(await page.locator('#po_reviewAll').isDisabled(),true);
    const more=page.locator('#po_reviewMore'), skip=page.locator('#po_reviewSkip');
    assert.equal(await skip.isVisible(),false);
    await more.click();
    assert.equal(await skip.isDisabled(),true);
    await page.keyboard.press('Escape');
    assert.equal(await skip.isVisible(),false);
    done = 4;
    await page.evaluate(()=>window.poReview());
    assert.equal(await bar.getAttribute('value'),'4');
    assert.match(await page.locator('#po_reviewBulk').innerText(),/4\/4 nhóm · 100%/);
    assert.equal(await page.locator('#po_reviewAll').isEnabled(),true);
    let skipped=0, confirmations=0;
    await page.route('**/api/post/review/skip',route=>{
      skipped++;
      return route.fulfill({json:{n:2}});
    });
    page.on('dialog',async dialog=>{
      confirmations++;
      if (confirmations===1) await dialog.dismiss();
      else await dialog.accept();
    });
    await more.click();
    await skip.click();
    assert.equal(confirmations,1);
    assert.equal(skipped,0);
    assert.equal(await skip.isVisible(),false);
    await more.click();
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/post/review/skip')),skip.click()]);
    assert.equal(confirmations,2);
    assert.equal(skipped,1);
  });
}
