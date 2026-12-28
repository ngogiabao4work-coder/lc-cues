'use strict';
if (!require('./has-browser')()) return;
// Kênh Facebook: thanh up / bình luận đầu trên đầu trang, ba mức đăng, thanh lưu cài đặt.
const { test, before, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { once } = require('node:events'), { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-post-settings-'));
const { DB } = require('../src/db'), { PostStore } = require('../src/poster');
let base, child, browser;

before(async () => {
  const db = new DB(), st = new PostStore(db);
  db.saveSettings({ driveRoot: '', notionToken: '', aiKey: '', autoStart: false, commentBg: false, postAuto: false, postAccounts: [{ id: 'a', name: 'Acc A' }, { id: 'b', name: 'Acc B' }],
    postRampMax: 100, postAccTargets: { a: 100 }, postFirstOn: true, postUpOn: true, postUpPerDay: 3, postUpShare: 0.6 });
  for (const kind of ['up', 'up', 'first', 'reply']) st.x.prepare('INSERT INTO pact (acc, kind, t) VALUES (?, ?, ?)').run('a', kind, Date.now());
  st.onWarn('b', { kind: 'facebook', text: 'chúng tôi giới hạn tần suất', hours: 20 });
  st.unpause('b');
  db.db.close();
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.once('listening', () => process.send('ready'))"], { cwd: path.join(__dirname, '..'), windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, PORT: String(port), LCR_DB: '', LCR_TEST: '1', LCR_HEADLESS: '1' } });
  await once(child, 'message', { signal: AbortSignal.timeout(20000) });
  browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined });
});
after(async () => {
  await browser?.close();
  if (child?.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
});

const state = async () => (await fetch(base + '/api/post/state')).json();
const saved = page => page.waitForResponse(r => r.url().endsWith('/api/post/settings') && r.ok());
async function open(t, hash, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'vi-VN' }), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/' + hash);
  await page.locator('#po_mix [data-mix=share]').waitFor();
  return page;
}

test('thanh trên đầu trang: thấy ở mọi tab con, chỉnh là lưu ngay, tắt một bên thì khoá tỷ lệ', async t => {
  const page = await open(t, '#post/cal'), mix = page.locator('#po_mix'), share = mix.locator('[data-mix=share]');
  assert.equal(await page.locator('#nav [data-t=post]').innerText(), 'Kênh Facebook');
  assert.match(await mix.innerText(), /Up 60%[\s\S]*Bình luận đầu 40%[\s\S]*Hôm nay 2 up, 1 bình luận đầu, 1 trả lời khách\. Acc B đang chạy nhẹ nên chưa up/);
  await Promise.all([saved(page), share.fill('30')]);
  assert.equal((await state()).settings.upShare, 0.3);
  await mix.getByText('70%').waitFor();
  await Promise.all([saved(page), mix.locator('[data-mix=perDay]').selectOption('5')]);
  assert.equal((await state()).settings.upPerDay, 5);

  const up = mix.locator('[data-mix=up]');
  await up.focus();
  await Promise.all([saved(page), page.keyboard.press('Space')]);
  await mix.locator('[data-mix=share]:disabled').waitFor();
  assert.equal((await state()).settings.upOn, false);
  assert.match(await mix.innerText(), /Up 0%[\s\S]*Bình luận đầu 100%/);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.mix), 'up', 'bàn phím vẫn ở đúng công tắc');
  await Promise.all([saved(page), page.keyboard.press('Space')]);
  await mix.locator('[data-mix=share]:enabled').waitFor();
  await page.locator('#po_sub [data-p=jobs]').click();
  assert.equal(await mix.isVisible(), true);
});

for (const width of [1280, 390]) {
  test(`cài đặt ở ${width}px: chọn mức, chỉnh riêng, lưu và bỏ thay đổi`, async t => {
    const page = await open(t, '#post/cfg', width), level = id => page.locator(`#pl_levels [data-level=${id}]`), bar = page.locator('#po_saveBar');
    const asked = [];
    let accept = true;
    page.on('dialog', d => { asked.push(d.message()); return accept ? d.accept() : d.dismiss(); });
    await level('an-toan').click();
    await page.locator('#pl_levels [data-level=an-toan][aria-pressed=true]').waitFor();
    let s = await state();
    assert.deepEqual([s.level, s.settings.rampMax, s.settings.accTargets.a, s.settings.extraSafe], ['an-toan', 30, 30, true]);
    assert.equal(await page.locator('#pc_rm').inputValue(), '30');
    assert.deepEqual(asked, []);

    // Mức rủi ro phải hỏi lại.
    accept = false;
    await level('nhieu').click();
    assert.match(asked.at(-1), /dễ bị Facebook giới hạn/);
    assert.equal((await state()).level, 'an-toan');

    // Bỏ thay đổi trả lại số cũ, không lưu gì.
    await page.locator('#pc_rm').fill('44');
    assert.equal(await bar.isVisible(), true);
    await page.locator('#po_undoSettings').click();
    assert.equal(await page.locator('#pc_rm').inputValue(), '30');
    assert.equal(await bar.isVisible(), false);

    // Còn thay đổi chưa lưu mà bấm mức khác thì hỏi trước.
    await page.locator('#pc_rm').fill('45');
    await level('vua').click();
    assert.match(asked.at(-1), /chưa lưu/);
    assert.equal((await state()).level, 'an-toan');
    await page.locator('#pb_ease').focus();
    await page.keyboard.press('Space');
    const box = await bar.boundingBox();
    assert.ok(box.y + box.height <= 844, 'thanh lưu luôn nằm trong màn hình');
    await Promise.all([saved(page), page.locator('#po_saveSettings').click()]);
    await page.locator('#pc_msg .up').waitFor();
    s = await state();
    assert.deepEqual([s.level, s.settings.rampMax, s.settings.easeOn], ['', 45, false]);
    assert.equal(s.settings.upPerDay, 1, 'lưu trang này không đụng số lần up ở thanh đầu trang');
    await page.getByText('Em đang chỉnh riêng, tối đa 45 nhóm mỗi ngày.', { exact: false }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await fetch(base + '/api/post/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ postEase: true }) });
  });
}

test('mức lạ bị từ chối', async () => {
  const r = await fetch(base + '/api/post/level', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"level":"x"}' });
  assert.equal(r.status, 400);
});
