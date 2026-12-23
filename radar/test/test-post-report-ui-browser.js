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

async function waitForCount(page, id, value) {
  await page.waitForFunction(([key,n]) => document.getElementById(key).textContent === n, [id, String(value)]);
}

for (const width of [1280, 390]) {
  test(`lọc ngày và mở đúng danh sách đối soát ở ${width}px`, async t => {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'vi-VN', timezoneId: 'America/Los_Angeles', colorScheme: width === 390 ? 'dark' : 'light' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    await page.route('**/*', r => {
      const req = r.request();
      return req.method() === 'GET' && new URL(req.url()).origin === base ? r.continue() : r.abort();
    });
    await page.addInitScript(() => localStorage.setItem('lcr_posub', 'rep'));
    await page.goto(base + '/#post');
    await page.locator('#po_sub [data-p="rep"]').click();
    const periods = page.locator('#po_rdays'), review = page.locator('#po_reportReview');
    const matching = page.locator('#po_reportMatching');
    const ids = () => page.locator('#po_rep tr[data-attempt-id]').evaluateAll(rows => rows.map(row => +row.dataset.attemptId));
    await waitForCount(page, 'po_reportSent', 106);
    assert.equal(await page.locator('#po_reportPeriod').innerText(), '12/12/2026');
    assert.equal(await periods.getByRole('button', { name: 'Hôm nay', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#po_controlsDetails').evaluate(e => e.open), false);

    await periods.getByRole('button', { name: 'Hôm qua', exact: true }).click();
    await waitForCount(page, 'po_reportSent', 40);
    assert.equal(await page.locator('#po_reportPeriod').innerText(), '11/12/2026');
    assert.equal(await page.locator('#po_reportLive').innerText(), '3');
    assert.equal(await page.locator('#po_reportPending').innerText(), '2');
    assert.match(await page.locator('#po_reportMeta').innerText(), /4 bài từng lên/);
    assert.match(await page.locator('#po_linkRate').innerText(), /7,5\s*%/);
    assert.equal(await page.locator('#po_reportGroups').count(), 0);
    // Danh sách nằm trong mục thu gọn. Mở trước khi kiểm tra phần chữ và kích thước.
    const list = page.locator('#po_reportList');
    if (!await list.evaluate(el => el.open)) await list.locator(':scope > summary').click();
    assert.equal(await matching.innerText(), '40 lượt');
    assert.equal((await ids()).length, 30);
    const layout = await page.locator('#po_reportReview').evaluate(button => {
      const table = document.querySelector('#po_rep .po-report-table');
      return { visible: button.getBoundingClientRect().bottom <= innerHeight, fits: table.scrollWidth <= table.clientWidth };
    });
    assert.deepEqual(layout, { visible: true, fits: true });
    const shots = process.env.LCR_UI1_SCREENSHOTS;
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, 'report-' + width + '.png'), animations: 'disabled' });
    }

    if (width === 390) await review.press('Enter'); else await review.click();
    await page.getByText('34 lượt · Cần đối soát', { exact: true }).waitFor();
    assert.equal(await page.locator('#po_repStatus').inputValue(), 'review');
    assert.equal(await review.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await ids(), yesterdayReview.slice(0, 30));
    await page.getByRole('button', { name: 'Trang sau' }).click();
    await page.getByText('31–34 / 34', { exact: true }).waitFor();
    assert.deepEqual(await ids(), yesterdayReview.slice(30));

    await page.getByRole('button', { name: 'Xem biểu đồ' }).click();
    const totals = page.locator('#po_dailyChartTotals');
    await totals.waitFor();
    assert.match(await totals.innerText(), /^40 lượt · 3 đã lên có link \(7,5\s*%\)$/);
    const day = page.locator('[data-report-day="2026-12-11"] title');
    assert.match(await day.textContent(), /40 lượt · Đã lên có link 3 · Chờ duyệt 2 · Không lên \/ gỡ \/ mất link 1 · Cần đối soát 34/);
    if (shots) await page.screenshot({ path: path.join(shots, 'charts-' + width + '.png'), animations: 'disabled' });

    const expected = yesterdayReview[30];
    await page.locator('#po_rep').getByRole('button', { name: 'Đối soát', exact: true }).first().click();
    await page.waitForFunction(id => document.getElementById('po-review-' + id)?.open === true, expected);
    assert.equal(await page.locator('#po-review-' + expected + ' form').getAttribute('data-review-id'), String(expected));

    await periods.getByRole('button', { name: 'Hôm nay', exact: true }).click();
    await waitForCount(page, 'po_reportSent', 106);
    assert.equal(await matching.innerText(), '105 lượt · Cần đối soát');
    assert.ok((await ids()).every(id => !yesterdayReview.includes(id)));
    await page.locator('#po_reportPending').click();
    await page.getByText('Kỳ này chưa có lượt gửi thuộc trạng thái đã chọn.', { exact: true }).waitFor();
    assert.deepEqual(await ids(), []);
    assert.equal(await matching.innerText(), '0 lượt · Chờ duyệt');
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
