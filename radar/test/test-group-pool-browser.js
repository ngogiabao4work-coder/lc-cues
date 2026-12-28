'use strict';
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const test = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(temp, 'lcr-pool-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
let child, base, browser;

test.before(async () => {
  const db = new DB(), st = new PostStore(db), x = db.db;
  for (const l of st.lists()) st.delList(l.id);
  [['1', 'Hội Mua Bán Predator', 40, 'Điểm dưới 5'], ['2', 'Hội Mua Bán Mezz', 40, ''], ['3', 'Chợ gậy bida <b>Sài Gòn</b>', 40, 'Điểm dưới 5'], ['4', 'Cơ thủ giao lưu', 1, ''], ['5', 'Giải đấu phong trào', 0, '']].forEach(([id, name, ban, removed]) => {
    x.prepare('INSERT INTO groups (id, name, url, active, removed) VALUES (?, ?, ?, 1, ?)').run(id, name, '', removed);
    x.prepare("INSERT INTO groupstats (day, gid, visits, uniq, mua, ban) VALUES ('2026-12-01', ?, 5, ?, 0, ?)").run(id, id === '4' ? 10 : 80, ban);
  });
  const list = st.saveList({ name: 'Danh sách cũ', groups: [{ gid: '1', name: 'Hội Mua Bán Predator' }] });
  x.prepare("INSERT INTO items (id, name, status, price) VALUES ('i1', 'Predator SP2', 'Còn hàng', 1000000)").run();
  st.saveJob({ itemId: 'i1', title: 'Predator SP2', acc: 'ba', captions: { ba: 'x' }, images: [], active: true, timeMode: 'auto', groupMode: 'list', lists: [list] });
  st.setGstate('gb', '3', 'chua_vao', 72);
  db.saveSettings({ postAuto: false, commentBg: false, notionToken: '', driveRoot: '' });
  x.close();
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), LCR_HEADLESS: '1' }, stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 70; i++) {
    if (await fetch(base + '/api/health', { signal: AbortSignal.timeout(500) }).then(r => r.ok).catch(() => false)) break;
    if (i === 69 || child.exitCode !== null) throw new Error('Máy chủ giả lập không khởi động');
    await wait(150);
  }
  browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined });
});
test.after(async () => {
  await browser?.close();
  if (child?.exitCode === null) {
    const exited = once(child, 'exit');
    await fetch(base + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(1600) }).catch(() => {});
    await Promise.race([exited, wait(2000)]);
    if (child.exitCode === null) { child.kill(); await exited; }
  }
  if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true });
});

test('chia nhóm theo hãng: xem trước, dùng, đổi loại, nhập nhóm, quay lại', { timeout: 60000 }, async t => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/#post/lists');
  const stats = () => page.locator('.pg-stats b').allInnerTexts(), heads = () => page.locator('#po_lists h3').allInnerTexts();
  const names = () => page.locator('#po_lists .po-list-toggle b:visible').allInnerTexts();

  // Chưa bật: danh sách cũ vẫn là danh sách đang dùng, phần mới chỉ là xem trước.
  await page.locator('[data-pg=apply]').waitFor();
  assert.deepEqual(await stats(), ['5', '3', '1', '0']);
  assert.deepEqual(await heads(), ['Danh sách đang dùng', 'Nhóm chưa dùng']);
  assert.deepEqual(await names(), ['Danh sách cũ', 'Cần em xem', 'Không đăng']);
  const preview = page.locator('#po_lists details');
  assert.match(await preview.locator('summary').innerText(), /Xem trước cách chia mới\s*3 danh sách · 3 nhóm/);
  await preview.locator('summary').click();
  assert.deepEqual(await names(), ['Danh sách cũ', 'Chung · chợ gậy', 'Riêng · Mezz', 'Riêng · Predator', 'Cần em xem', 'Không đăng']);
  await page.evaluate(() => postGroups.draw());
  assert.equal(await preview.evaluate(el => el.open), true, 'cập nhật nền không gập lại phần đang xem');
  await preview.locator('summary').click();
  await page.locator('#po_groupFind').fill('mezz');
  assert.equal(await preview.evaluate(el => el.open), true, 'đang tìm thì mở phần xem trước');
  await page.locator('#po_groupFind').fill('');
  assert.equal(await preview.evaluate(el => el.open), false);
  assert.equal(await page.locator('[data-pg=sort]').count(), 0);
  assert.match(await page.locator('#pg_top').innerText(), /Thêm khoá AI trong Cài đặt/);
  await page.locator('.pg-join summary').click();
  assert.match(await page.locator('.pg-join').innerText(), /Gia Bảo[\s\S]*Chợ gậy bida <b>Sài Gòn<\/b>/);

  await page.locator('[data-pg=apply]').click();
  await page.locator('[data-pg=undo]').waitFor();
  assert.deepEqual(await stats(), ['5', '3', '2', '0']);   // riêng Predator và chợ gậy
  assert.deepEqual(await names(), ['Chung · chợ gậy', 'Riêng · Mezz', 'Riêng · Predator', 'Cần em xem', 'Không đăng']);

  // Em tự xếp nhóm chưa rõ.
  await page.locator('[data-id=ask]').click();
  await page.locator('[data-pg-kind="4"]').selectOption('cho');
  await page.waitForFunction(() => document.querySelectorAll('.pg-stats b')[2].textContent === '3');
  assert.equal(await page.locator('[data-id=ask]').count(), 0);
  await page.locator('[data-id=cho]').click();
  assert.match(await page.locator('[data-list-row=cho]').innerText(), /Cơ thủ giao lưu\s+Chưa đăng · Em xếp/);

  // Đổi nhịp đăng của một nhóm.
  assert.match(await page.locator('#pg_top').innerText(), /2 nhóm đăng thường xuyên, 2 nhóm thỉnh thoảng/);
  const pace = page.locator('[data-pg-tier="4"]'), other = await pace.inputValue() === 'often' ? 'rare' : 'often';
  await pace.selectOption(other);
  await page.waitForFunction(v => { const s = document.querySelector('[data-pg-tier="4"]'); return !s.disabled && s.value === v && s.options.length === 3; }, other);

  // Tìm theo tên nhóm, bỏ dấu cũng ra.
  await page.locator('#po_groupFind').fill('hoi mua ban mezz');
  assert.deepEqual(await names(), ['Riêng · Mezz']);
  await page.locator('#po_groupFind').fill('không có nhóm này');
  await page.locator('#po_groupEmpty').waitFor();
  await page.locator('#po_groupFind').fill('');

  // Nhóm mới nhập tự vào đúng hãng.
  await page.locator('#po_importLists').click();
  await page.locator('#pi_name').fill('Mới nhập');
  await page.locator('#pi_txt').fill('Predator Cues Fans\nhttps://www.facebook.com/groups/777');
  await page.locator('[data-pg=parse]').click();
  await page.locator('[data-pg=saveImport]').click();
  await page.waitForFunction(() => document.querySelectorAll('.pg-stats b')[0].textContent === '6');
  assert.equal(await page.locator('#po_imp').isVisible(), false);
  assert.match(await page.locator('[data-list-row="hang:Predator"]').innerText(), /2 nhóm/);

  // Bài chọn danh sách bằng tay cũng có sẵn riêng và chung.
  assert.equal((await page.evaluate(() => postGroups.pick({ title: 'Mezz EX' }))).length, 2);

  await page.setViewportSize({ width: 640, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('[data-pg=undo]').click();
  await page.locator('[data-pg=apply]').waitFor();
  assert.ok((await names()).includes('Danh sách cũ'));
});
