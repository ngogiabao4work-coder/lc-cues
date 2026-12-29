'use strict';
if (!require('./has-browser')()) return;
/* Kênh Facebook, đường từ món tới bài: số món chờ thấy ngay, chọn món là có caption nháp mà không đè chữ em gõ,
   Chờ lên bài vẽ ít thẻ nhưng tìm đủ món, tìm bài theo mã kho, hàng nút soạn bài gọn. */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const { test, before, after } = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(temp, 'lcr-compose-'));
process.env.LCR_DATA_DIR = data;
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { Consign } = require('../src/consign');
let child, base, browser;

before(async () => {
  const db = new DB(), store = new PostStore(db);
  new Consign({ poster: { store } });
  db.saveSettings({ driveRoot: '', notionToken: '', aiKey: '', postAuto: false, commentBg: false, autoStart: false, postFirstDelay: [20, 45] });
  const items = Array.from({ length: 30 }, (_, i) => ({ id: 'm' + (i + 1), stt: i + 1, name: `Ngọn ${i % 2 ? 'Cuetec' : 'Peri'} mẫu ${i + 1}`, status: 'Còn hàng', price: 2000000 + i * 100000 }));
  db.upsertItems([...items, { id: 'ban', stt: 77, name: 'Chuôi đã bán', status: 'Đã bán', price: 3000000 }], { replace: true });
  const job = (extra) => store.saveJob({ acc: 'ba', active: true, captions: { ba: 'Bán {giá}' }, ...extra });
  job({ itemId: 'm1', title: 'Ngọn Peri mẫu 1' });
  job({ itemId: 'm9', title: 'Ngọn Peri mẫu 9', active: false });
  job({ itemId: 'ban', title: 'Chuôi đã bán', active: false });
  const kg = job({ kind: 'kygui', title: 'Ngọn ký gửi', srcDir: 'SGC/2. Ngọn/K03 Ngọn ký gửi', price: 2000000, active: false });
  db.db.prepare('INSERT INTO kg_item(id,owner,dir,name,job) VALUES(12,?,?,?,?)').run('Chủ mẫu', 'SGC/2. Ngọn/K03 Ngọn ký gửi', 'Ngọn ký gửi', kg);
  db.db.close();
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

async function open(t, hash, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'vi-VN', timezoneId: 'Asia/Bangkok' }), errors = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/' + hash);
  await page.waitForFunction(() => PO);
  return page;
}

test('mở Lịch đăng là thấy ngay số món chờ lên bài, chưa cần mở mục đó', async t => {
  const page = await open(t, '#post/cal');
  const count = page.locator('#po_subWait');
  await count.waitFor();
  assert.equal(await count.innerText(), '29');
  await page.locator('#po_sub [data-p=wait]').click();
  await page.locator('#pw_list .pw-card').first().waitFor();
  assert.equal(await page.locator('#pw_chips [data-k=can] .n').innerText(), '29');
});

test('Tạo bài: chọn món là có caption nháp, đổi món chỉ thay phần chưa sửa tay', async t => {
  const page = await open(t, '#post/jobs');
  await page.locator('#po_new').click();
  const cap = page.locator('#pe_cap'), title = page.locator('#pe_title'), hint = page.locator('#pe_draft_hint');
  const tab = n => page.locator('#pe_capTabs button').nth(n);
  await page.locator('#pe_item').selectOption('m2');
  await hint.getByText('3 caption theo thông tin kho đã điền sẵn.', { exact: false }).waitFor();
  assert.match(await cap.inputValue(), /Cuetec mẫu 2/);
  assert.equal(await title.inputValue(), 'Ngọn Cuetec mẫu 2');
  assert.deepEqual(await page.locator('#pe_capTabs button').allInnerTexts().then(all => all.map(s => s.trim()[0])), ['●', '●', '●']);

  // Sửa tay ở acc đầu, hai acc kia để nguyên.
  await cap.fill('Chữ em tự gõ');
  await page.locator('#pe_item').selectOption('m3');
  await hint.getByText(/Em vừa đổi món\. Soát lại các caption đã sửa.*2 caption theo thông tin kho/).waitFor();
  assert.equal(await cap.inputValue(), 'Chữ em tự gõ');
  assert.equal(await title.inputValue(), 'Ngọn Peri mẫu 3');
  await tab(1).click();
  assert.match(await cap.inputValue(), /Peri mẫu 3/);
  assert.doesNotMatch(await cap.inputValue(), /Cuetec/);

  // Tên món em tự đặt thì giữ, bỏ chọn món thì phần máy điền cũng rút đi.
  await title.fill('Tên em đặt');
  await page.locator('#pe_item').selectOption('');
  assert.equal(await cap.inputValue(), '');
  assert.equal(await title.inputValue(), 'Tên em đặt');
});

test('Tạo bài: caption nháp về muộn không đè chữ đang gõ', async t => {
  const page = await open(t, '#post/jobs');
  await page.locator('#po_new').click();
  const asked = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/post/draft?itemId=m4', async route => { asked.resolve(); await release.promise; await route.continue(); });
  await page.locator('#pe_item').selectOption('m4');
  await asked.promise;
  await page.locator('#pe_cap').pressSequentially('Đang gõ');
  release.resolve();
  await page.locator('#pe_draft_hint').getByText(/^2 caption theo thông tin kho/).waitFor();
  assert.equal(await page.locator('#pe_cap').inputValue(), 'Đang gõ');
  assert.equal(await page.locator('#pe_cap').evaluate(el => el === document.activeElement), true);
});

test('khung xem trước ghi đúng khoảng giờ bình luận đầu, tắt bình luận đầu thì ẩn', async t => {
  const page = await open(t, '#post/wait');
  await page.locator('#pw_find').fill('#2');
  await page.locator('[data-new=m2]').click();
  await page.locator('#pe_fb').getByText('Sẽ bình luận sau 20–45 phút').waitFor();
  await page.locator('#po_mix [data-mix=first]').uncheck({ force: true });
  await page.waitForFunction(() => PO.settings.firstOn === false);
  await page.locator('#pe_fb [data-fb=theme]').click();
  assert.equal(await page.locator('#pe_fb .fb-comment').count(), 0);
  assert.equal(await page.locator('#pe_fb').getByText(/Sẽ bình luận/).count(), 0);
});

test('Chờ lên bài vẽ 12 thẻ, tìm trên mọi món theo mã và tên, Xem thêm ra phần còn lại', async t => {
  const page = await open(t, '#post/wait'), cards = page.locator('#pw_list .pw-card'), rest = page.locator('#pw_rest'), find = page.locator('#pw_find');
  await rest.waitFor();
  assert.equal(await cards.count(), 12);
  assert.equal(await rest.innerText(), 'Xem thêm 17 món');
  const names = async () => (await cards.locator('.pw-h b').allInnerTexts()).sort();
  for (const query of ['#28', '028', 'mau 28 cuetec', 'CUETEC mẫu 28']) {
    await find.fill(query);
    assert.deepEqual(await names(), ['Ngọn Cuetec mẫu 28'], query);
    assert.equal(await rest.isVisible(), false);
  }
  await find.fill('không có món này');
  await page.locator('#pw_empty').waitFor();
  assert.equal(await cards.count(), 0);
  await find.fill('');
  assert.equal(await cards.count(), 12);
  await rest.click();
  assert.equal(await cards.count(), 29);
  assert.equal(await rest.isVisible(), false);
  assert.equal(await cards.nth(12).evaluate(el => el.contains(document.activeElement)), true, 'con trỏ đi tiếp ở thẻ vừa hiện');

  // Món chưa có bài ghi Soạn bài, cả màn chỉ còn một nút chính.
  assert.equal(await cards.filter({ has: page.locator('[data-new=m2]') }).locator('.pw-primary').innerText(), 'Soạn bài');
  assert.equal(await cards.filter({ has: page.locator('[data-item=m9]') }).locator('.pw-primary').innerText(), 'Bổ sung caption');
  assert.deepEqual(await page.locator('#post .btn.pri:visible').allInnerTexts(), ['Tạo bài']);

  // Mở từ màn khác tới món nằm sau nút Xem thêm vẫn tới đúng thẻ.
  await page.locator('#pw_chips [data-k=can]').click();
  assert.equal(await cards.count(), 12);
  const hidden = await page.evaluate(() => { const drawn = new Set([...document.querySelectorAll('#pw_list [data-match-stock]')].map(el => el.dataset.matchStock));
    return PO.items.map(i => i.id).find(id => id !== 'm1' && !drawn.has(id)); });
  await page.evaluate(id => pwOpenMatch(id), hidden);
  await page.waitForFunction(id => document.activeElement?.dataset.matchStock === id, hidden);
});

test('Bài đăng tìm theo mã kho kể cả món đã bán, món ký gửi theo mã K và KG, không đọc lại Drive', async t => {
  const page = await open(t, '#post/jobs'), asked = [];
  page.on('request', r => { if (new URL(r.url()).pathname === '/api/drive') asked.push(r.url()); });
  await page.locator('#po_jobs tr[data-job-row]').first().waitFor();
  const shown = () => page.locator('#po_jobs tr[data-job-row]:visible .po-job-name').allInnerTexts();
  const find = page.locator('#po_find');
  for (const [query, name] of [['#9', 'Ngọn Peri mẫu 9'], ['009', 'Ngọn Peri mẫu 9'], ['peri 9', 'Ngọn Peri mẫu 9'], ['K03', 'Ngọn ký gửi'], ['kg012', 'Ngọn ký gửi']]) {
    await find.fill(query);
    const rows = await shown();
    assert.equal(rows.length, 1, query + ' → ' + rows);
    assert.match(rows[0], new RegExp(name));
  }
  await find.fill('077');
  assert.match((await shown()).join(), /Chuôi đã bán/);
  assert.deepEqual(asked, []);
});

test('Tuần: bấm ô trống vẫn mở bài với giờ cố định, thanh Hôm nay không còn nút Tạo lịch trùng', async t => {
  const page = await open(t, '#post/cal');
  assert.equal(await page.locator('#pc_add').count(), 0);
  await page.locator('#pc_view [data-view=week]').click();
  await page.locator('#pc_next').click();
  const col = page.locator('#pc_grid .pc-col').nth(2);
  await col.waitFor();
  const day = await col.evaluate(el => {
    const r = el.getBoundingClientRect(), box = document.querySelector('#pc_scroller').getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 5, clientY: Math.max(r.top, box.top) + 200 }));
    return poEd && { mode: poEd.timeMode, groups: poEd.groupMode, times: poEd.times, days: poEd.days };
  });
  assert.equal(day.mode, 'manual');
  assert.equal(day.groups, 'list');
  assert.equal(day.times.length, 1);
  assert.match(day.times[0], /^\d\d:(00|15|30|45)$/);
  assert.deepEqual(day.days, [3]);
});

test('Đối soát hiện số lượt cần xem, Tài khoản chỉ nói về up khi có lượt bị bỏ', async t => {
  const page = await open(t, '#post/cal');
  assert.equal(await page.locator('#po_reviewBtn').count(), 0);
  const cards = await page.evaluate(() => {
    postLayout.status({ ...PO, reviewCount: 7 });
    const id = PO.accs[0].id, box = document.querySelector('#po_controlsDetails'), read = up => {
      PO.upInfo = { ...PO.upInfo, today: { [id]: up } };
      accHealth.draw();
      return document.querySelector('.ah-card .ah-run').innerText;
    };
    box.open = true;
    return [read({ done: 3, full: 0, hot: 0 }), read({ done: 3, full: 2, hot: 1 })];
  });
  assert.doesNotMatch(cards[0], /bỏ vì/);
  assert.match(cards[1], /2 lượt up bỏ vì hết lượt · 1 lượt up bỏ vì bài tự nổi/);
  await page.locator('#po_moreTabs').click();
  assert.equal(await page.locator('#po_advanced #po_subRep').innerText(), '7');
});

for (const width of [1280, 390]) {
  test(`Soạn bài: nút Thêm gom bốn thao tác caption, vẫn dùng được cả bốn ở ${width}px`, async t => {
    const page = await open(t, '#post/jobs', width);
    await page.locator('#po_new').click();
    const more = page.locator('#pe_capMore'), menu = page.locator('#pe_capMenu'), cap = page.locator('#pe_cap');
    const pick = async name => { await more.click(); await menu.getByRole('button', { name, exact: true }).click(); await menu.waitFor({ state: 'hidden' }); };
    await more.click();
    assert.deepEqual(await menu.locator('button').allInnerTexts(), ['Mẫu spintax', 'Chép sang acc trống', 'Nạp caption từ Drive', 'Cách viết caption']);
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width, JSON.stringify(box));
    assert.equal(await menu.locator('#pe_note_load').isDisabled(), true, 'chưa gắn món thì chưa nạp được');
    await page.keyboard.press('Escape');
    await pick('Cách viết caption');
    await page.locator('#pe_howto').getByText('Soạn riêng cho từng tài khoản').waitFor();
    await pick('Cách viết caption');
    assert.equal(await page.locator('#pe_howto').isVisible(), false);
    await pick('Mẫu spintax');
    assert.match(await cap.inputValue(), /Pass\|Để lại/);
    await pick('Chép sang acc trống');
    await page.locator('#pe_capTabs button').nth(1).click();
    assert.match(await cap.inputValue(), /Pass\|Để lại/);
    await page.locator('#pe_item').selectOption('m5');
    await pick('Nạp caption từ Drive');
    await page.locator('#pe_note').waitFor();
    await page.locator('#pe_note_close').click();
    assert.equal(await more.evaluate(el => el === document.activeElement), true);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });
}
