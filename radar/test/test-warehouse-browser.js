'use strict';
// Màn Kho trên trình duyệt. /api/warehouse và các lệnh web đều là dữ liệu giả theo đúng hợp đồng.
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict'), { test, before, after } = require('node:test'), { once } = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const temp = fs.realpathSync(os.tmpdir()), dir = fs.mkdtempSync(path.join(temp, 'lcr-warehouse-ui-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
let child, base, browser;
const pictures = [];

before(async () => {
  const db = new DB();
  db.saveSettings({ postAuto: false, commentBg: false, notionToken: '', aiKey: '', driveRoot: '' });
  db.db.close();
  for (const [wood, back] of [['#8a5a34', '#dfe3e8'], ['#2f3437', '#e9dfcf'], ['#b98348', '#3b4636'], ['#5b2f22', '#cfd6cf']]) {
    pictures.push(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="${back}"/>
      <g transform="rotate(28 240 320)"><rect x="222" y="-60" width="26" height="760" rx="8" fill="${wood}"/><rect x="220" y="330" width="30" height="120" fill="#1c1c1c"/><rect x="222" y="318" width="26" height="8" fill="#d8c48a"/></g></svg>`)).jpeg().toBuffer());
  }
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(done => socket.close(done));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.on('listening', () => process.send('ready'))"], { cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), LCR_DB: '', LCR_HEADLESS: '1' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined });
});
after(async () => {
  await browser?.close();
  if (child?.exitCode === null) { const gone = once(child, 'exit'); child.kill(); await gone; }
  if (path.dirname(dir) === temp) fs.rmSync(dir, { recursive: true, force: true });
});

const DAY = 86400e3;
const KINDS = { 'Chuôi': 'chuoi', 'Ngọn': 'ngon', 'Bao': 'bao', 'Cơ nguyên cây': 'nguyen bo', 'Phá': 'pha' };
const item = (code, name, type, price, web, posts, more = {}) => ({ id: 'm' + code, kg: false, code, name, price, priceUp: null, priceWeb: null, displayPrice: price && Math.ceil(price * 1.03 / 50000) * 50000,
  sold: false, specs: { type, brand: '' }, updatedAt: 1, prefs: { hidden: web.state === 'hidden', gridCover: '' }, photos: ['1.jpg', '2.jpg', '3.jpg'], dir: 'Kho/' + type + '/' + code, clips: [], missing: [], category: KINDS[type], at: 0,
  web: { live: null, next: null, why: '', ...web }, posts: { active: 0, jobs: [], groups: 0, lastAt: 0, ...posts }, ...more });
const on = (n = 1) => ({ active: n, jobs: Array.from({ length: n }, (_, i) => ({ id: i + 1, title: 'Bài ' + i, kind: '', acc: 'a1', active: true })), groups: 12, lastAt: Date.now() - DAY });
const live = price => ({ state: 'live', live: price, next: price });
const DATA = () => ({
  rows: [
    item('045', 'Chuôi Mẫu Đen', 'Chuôi', 6800000, live(7050000), on(2)),
    item('012', 'Ngọn Mẫu Một', 'Ngọn', 3200000, { state: 'changed', live: 3650000, next: 3300000, why: 'Giá 3.650.000 → 3.300.000' }, on(), { specs: { type: 'Ngọn', brand: 'Acme Nhật' } }),
    item('013', 'Ngọn Mẫu Hai tên dài để thử xuống hàng', 'Ngọn', 2700000, { state: 'new' }, {}),
    item('031', 'Bao Thử <img src=x onerror=boom()>', 'Bao', 950000, live(1000000), {}, { priceWeb: 1000000, displayPrice: 1000000 }),
    item('007', 'Cơ Mẫu Ẩn', 'Cơ nguyên cây', 12500000, { state: 'hidden' }, on()),
    item('008', 'Cơ Mẫu Ẩn còn trên web', 'Cơ nguyên cây', 9000000, { state: 'hidden', live: 9300000, why: 'Đã ẩn, web còn hiện' }, on()),
    item('050', 'Ngọn Chưa Ảnh', 'Ngọn', null, { state: 'blocked', why: 'Thiếu ảnh' }, {}, { photos: [], displayPrice: null, missing: ['Giá', 'Ảnh'] }),
    item('020', 'Phá Giữ Cọc', 'Phá', null, live(0), {}, { held: true, displayPrice: null, missing: ['Giá'] }),
    { id: 'kg:12', kg: true, code: 'KG12', name: 'Ngọn Gửi Bán', category: 'ngon', price: 4100000, priceUp: null, cover: '/api/web/photo?dir=kg&f=1.jpg', missing: [], photos: [], specs: { type: 'Ngọn' }, at: 0, web: { state: 'none', live: null, next: null, why: '' }, posts: on() }
  ],
  web: { connected: true, busy: false, auto: false, publishedAt: Date.now() - DAY, pending: 4, counts: { changed: 1, new: 1, hidden: 1, gone: 1 }, gone: [{ code: '003', name: 'Chuôi Đã Đi' }], error: '' },
  comparisons: [], featured: ['045']
});

async function open(t, state = {}, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'vi-VN', reducedMotion: 'reduce', ...options });
  const mock = Object.assign({ data: DATA(), calls: [], reads: 0, photos: [], reply: {}, gate: null }, state), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.route('**/warehouse-item.*', r => r.fulfill(r.request().url().endsWith('.js') ? { contentType: 'text/javascript', body: 'window.opened=[];window.itemPanel={open:(...a)=>opened.push(a),close(){},unsaved:()=>false};' } : { contentType: 'text/css', body: '' }));
  await page.route('**/api/web/photo?*', r => {
    const url = new URL(r.request().url());
    mock.photos.push(url.search);
    if (mock.lost) return r.fulfill({ status: 404, body: '' });
    return r.fulfill({ contentType: 'image/jpeg', headers: { 'Cache-Control': 'no-store' }, body: pictures[Number(url.searchParams.get('dir').at(-1).charCodeAt()) % pictures.length] });
  });
  await page.route('**/api/stock/import', r => r.fulfill({ json: { rows: [{ kind: 'new', canCreate: true }, { kind: 'blocked', canCreate: false }, { kind: 'ignored', canCreate: false }], sold: { rows: [] } } }));
  await page.route('**/api/prices', r => r.fulfill({ json: mock.prices || [] }));
  await page.route('**/api/warehouse', async r => {
    mock.reads++;
    const data = structuredClone(mock.data), status = mock.status || 200;
    if (mock.gate) await mock.gate;
    return r.fulfill({ status, json: status === 200 ? data : { error: 'lỗi thử' } });
  });
  for (const name of ['deploy', 'visibility', 'compare', 'compare/revoke', 'build', 'refresh']) {
    await page.route('**/api/web/' + name, async r => {
      const body = r.request().postDataJSON();
      mock.calls.push([name, body]);
      const answer = await mock.reply[name]?.(body, mock) || { json: { ok: true } };
      return r.fulfill(answer);
    });
  }
  mock.asked = [];
  mock.accept = true;
  page.on('dialog', d => { mock.asked.push(d.message()); return mock.accept ? d.accept() : d.dismiss(); });
  await page.goto(base + '/#warehouse');
  if (!state.status) await page.locator('#wh_grid article').first().waitFor();
  return { page, mock };
}
const more = page => page.locator('#wh_more summary');
const codes = page => page.locator('#wh_grid article').evaluateAll(list => list.map(el => el.dataset.item));
const card = (page, id) => page.locator(`[data-item="${id}"]`);
const oneLine = async locator => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const shot = (page, name, options) => process.env.LCR_SHOTS ? page.screenshot({ path: path.join(process.env.LCR_SHOTS, 'B-' + name + '.png'), ...options }) : null;

test('mỗi thẻ chỉ mở hồ sơ và chọn món, tối đa một việc theo thứ tự ưu tiên', async t => {
  const { page } = await open(t);
  assert.deepEqual(await codes(page), ['m045', 'm012', 'm013', 'm031', 'm007', 'm008', 'm020', 'm050', 'kg:12']);
  assert.deepEqual(await page.locator('#wh_grid article').evaluateAll(cards => cards.map(c => c.querySelectorAll('button').length)), [2, 2, 2, 2, 2, 2, 2, 2, 1]);
  assert.equal(await oneLine(card(page, 'm045').locator('.wh-body')), '#045 · Chuôi Chuôi Mẫu Đen 6.800.000 ₫');
  assert.equal(await oneLine(card(page, 'm012').locator('.wh-line')), 'Web khác Kho: 3.650.000 → 3.300.000');
  assert.deepEqual(await card(page, 'm013').locator('.wh-line').allInnerTexts(), ['Chưa lên web']);
  assert.match(await oneLine(card(page, 'm031')), /Bao Thử <img src=x onerror=boom\(\)>.+950\.000 ₫ Chưa đăng bài$/);
  assert.equal(await card(page, 'm007').locator('.wh-line').count(), 0);
  assert.equal(await card(page, 'm008').locator('.wh-line').innerText(), 'Đã ẩn, web còn hiện');
  assert.match(await oneLine(card(page, 'm050')), /Thiếu ảnh và giá$/);
  assert.match(await oneLine(card(page, 'm020')), /Đang giữ cọc Phá Giữ Cọc$/);
  // Ký gửi không lên web nên không có dấu cộng và không có dòng web.
  assert.equal(await card(page, 'kg:12').locator('.wh-pick').count(), 0);
  assert.equal(await card(page, 'kg:12').locator('.wh-line').count(), 0);
  assert.match(await card(page, 'kg:12').locator('img').getAttribute('src'), /dir=kg/);

  await card(page, 'm012').locator('.wh-photo').click();
  await card(page, 'm012').locator('.wh-name').click();
  await card(page, 'm012').locator('.wh-price').click();
  await card(page, 'm012').locator('.wh-line').click();
  await card(page, 'm031').getByText('Chưa đăng bài').click();
  await card(page, 'kg:12').getByRole('button').press('Enter');
  await card(page, 'm045').locator('[data-wh=detail]').press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  assert.equal(await card(page, 'm045').locator('.wh-pick').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => opened), [['m012'], ['m012'], ['m012'], ['m012'], ['m031'], ['kg:12'], ['m045']]);
});

test('thiếu ảnh hoặc giá trước web khác Kho, web khác Kho trước chưa đăng bài', async t => {
  const data = DATA();
  const changed = data.rows[1].web;
  data.rows.push(item('101', 'Chuôi thiếu giá', 'Chuôi', null, changed, {}));
  data.rows.push(item('102', 'Chuôi thiếu ảnh', 'Chuôi', 6500000, changed, {}, { photos: [] }));
  data.rows.push(item('103', 'Chuôi đổi', 'Chuôi', 6500000, changed, {}));
  const { page } = await open(t, { data });
  assert.equal(await card(page, 'm101').locator('.wh-line').innerText(), 'Thiếu giá');
  assert.equal(await card(page, 'm102').locator('.wh-line').innerText(), 'Thiếu ảnh');
  assert.match(await card(page, 'm103').locator('.wh-line').innerText(), /^Web khác Kho/);
});

test('tìm không dấu theo mã, tên, hãng, loại; sắp xếp; bộ lọc và chỗ cuộn còn nguyên khi quay lại', async t => {
  const { page, mock } = await open(t);
  const find = async text => { await page.fill('#wh_query', text); return codes(page); };
  assert.deepEqual(await find('mot ngon'), ['m012'], 'từng từ, không cần đúng thứ tự');
  assert.deepEqual(await find('nhat acme'), ['m012']);
  assert.deepEqual(await find('#12'), ['m012']);
  assert.deepEqual(await find('co nguyen'), ['m007', 'm008']);
  await page.selectOption('#wh_state', 'nopost');
  assert.deepEqual(await find('mau den'), []);
  assert.match(await page.locator('#wh_msg').innerText(), /còn 1 món khớp ở mục khác/);
  await page.getByRole('button', { name: 'Bỏ lọc' }).click();
  assert.equal(await page.inputValue('#wh_query'), '');
  assert.equal(await page.locator('#wh_count').innerText(), '9 món');

  assert.deepEqual(await page.locator('#wh_state option').allInnerTexts(), ['Tất cả món', 'Đang bật trên web · 5', 'Chưa lên web · 2', 'Chưa đăng bài · 3', 'Đang ẩn trên web · 2']);
  await page.selectOption('#wh_state', 'new');
  assert.deepEqual(await codes(page), ['m013', 'm050']);
  await page.selectOption('#wh_state', '');
  await more(page).click();
  await page.selectOption('#wh_sort', 'new');
  assert.deepEqual((await codes(page)).slice(0, 3), ['m050', 'm045', 'm031']);
  await page.selectOption('#wh_sort', 'low');
  assert.deepEqual(await codes(page), ['m031', 'm013', 'm012', 'kg:12', 'm045', 'm008', 'm007', 'm020', 'm050'], 'món chưa có giá đứng cuối');
  await page.selectOption('#wh_sort', 'high');
  assert.deepEqual((await codes(page)).slice(0, 2), ['m007', 'm008']);
  assert.deepEqual((await codes(page)).slice(-2).sort(), ['m020', 'm050']);

  // Sang trang khác rồi về: cùng bộ lọc, cùng chỗ cuộn, cùng thẻ và ảnh.
  mock.data.rows.push(...Array.from({ length: 30 }, (_, i) => item(String(100 + i), 'Ngọn thêm ' + i, 'Ngọn', 1000000 + i, live(1100000), on())));
  await page.evaluate(() => warehouse.reload());
  await page.selectOption('#wh_type', 'Ngọn');
  await more(page).click();
  const loaded = mock.photos.length;
  const top = await page.evaluate(() => { window.oldImage = document.querySelector('#wh_grid img'); scrollTo(0, 600); return scrollY; });
  assert.equal(top, 600);
  await page.evaluate(() => show('post', 'jobs'));
  await page.evaluate(() => show('warehouse'));
  assert.equal(await page.evaluate(() => scrollY), top);
  assert.match(await more(page).innerText(), /Ngọn/);
  assert.equal(await page.inputValue('#wh_type'), 'ngon');
  assert.equal(await page.inputValue('#wh_sort'), 'high');
  assert.equal(await page.evaluate(() => oldImage.isConnected), true);
  await page.reload();
  await page.locator('#wh_grid article').first().waitFor();
  assert.equal(await page.inputValue('#wh_sort'), 'high', 'cách sắp xếp nhớ qua lần mở sau');
  assert.ok(loaded > 0);
});

test('tải lại không chớp ảnh, không mất món đang chọn, chữ đang gõ và con trỏ', async t => {
  const { page, mock } = await open(t);
  await card(page, 'm045').locator('.wh-pick').click();
  await page.locator('#wh_query').pressSequentially('mau');
  await page.waitForFunction(() => [...document.querySelectorAll('#wh_grid img')].every(i => i.complete));
  const asked = mock.photos.length;
  await page.evaluate(() => { window.kept = [...document.querySelectorAll('#wh_grid img')]; });
  mock.data.rows[0].posts = on(3);
  mock.data.rows[1].web = live(3300000);
  await page.evaluate(() => warehouse.reload());
  assert.equal(await page.evaluate(() => warehouse.find('m045').posts.active), 3);
  assert.equal(await card(page, 'm012').locator('.wh-line').count(), 0);
  assert.equal(await page.evaluate(() => kept.every(i => i.isConnected)), true);
  assert.equal(mock.photos.length, asked, 'không tải lại ảnh nào');
  assert.equal(await card(page, 'm045').locator('.wh-pick').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.value]), ['wh_query', 'mau']);
  await card(page, 'm012').locator('[data-wh=detail]').focus();
  mock.data.rows[1].price = 3100000;
  await page.evaluate(() => warehouse.reload());
  assert.match(await page.evaluate(() => document.activeElement.innerText), /3\.100\.000/, 'con trỏ còn ở thẻ sau khi giá đổi');
  // Mất kết nối thì vẫn xem được dữ liệu cũ.
  mock.status = 500;
  await page.evaluate(() => warehouse.reload());
  assert.match(await page.locator('#wh_msg [role=alert]').innerText(), /đang xem dữ liệu lần trước/);
  assert.ok((await codes(page)).length > 3);
  mock.status = 200;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await page.locator('#wh_msg [role=alert]').waitFor({ state: 'detached' });
  // Ảnh hỏng thì có chữ, lần tải sau tự thử lại.
  mock.lost = true;
  mock.data.rows[1].photos = ['9.jpg'];
  await page.fill('#wh_query', '');
  await page.evaluate(() => warehouse.reload());
  await card(page, 'm012').getByText('Chưa tải được ảnh').waitFor();
  mock.lost = false;
  await page.evaluate(() => warehouse.reload());
  await card(page, 'm012').locator('img').waitFor();
  // Món vừa bán thì rời phần chọn.
  mock.data.rows.shift();
  await page.evaluate(() => warehouse.reload());
  assert.equal(await page.locator('#wh_selection').isVisible(), false);
});

test('lưu giá: thẻ và thanh web đổi ngay, nhiều lần lưu chỉ tải lại một lần, ở Bảng giá thì chưa tải', async t => {
  const { page, mock } = await open(t);
  const save = (id, dang, web = null) => page.evaluate(d => dispatchEvent(new CustomEvent('pricesaved', { detail: d })), { id, dang, up: null, web, kg: id.startsWith('kg:') });
  let reads = mock.reads;
  await save('m045', 6000000);
  assert.match(await oneLine(card(page, 'm045')), /6\.000\.000 ₫ Web khác Kho: 7\.050\.000 → 6\.200\.000/);
  assert.match(await page.locator('#wh_web b').innerText(), /^5 món đổi/);
  assert.equal(mock.reads, reads);
  await save('m031', 900000, 1200000);
  await save('kg:12', 4000000);
  assert.match(await oneLine(card(page, 'kg:12')), /4\.000\.000 ₫/);
  await page.waitForTimeout(700);
  assert.equal(mock.reads, reads + 1);

  await page.evaluate(() => show('warehouse','prices'));
  assert.equal(await page.locator('#wh_list').isVisible(), false);
  assert.equal(await page.locator('#wh_prices').evaluate(el => el.hidden), false);
  assert.equal(await page.locator('.wh-tabs').isVisible() && await page.locator('#wh_web b').isVisible(), true);
  await page.waitForTimeout(100);
  reads = mock.reads;
  await save('m045', 5000000);
  await save('m031', 800000);
  await page.waitForTimeout(600);
  assert.equal(mock.reads, reads);
  await page.evaluate(() => { window.masked = 0; const mask = pricePanel.mask; pricePanel.mask = () => { masked++; mask(); }; });
  await page.locator('[data-wh=catalog]').click();
  await page.locator('#wh_grid').waitFor();
  assert.ok(await page.evaluate(() => masked) > 0, 'rời Bảng giá thì che vốn và lãi');
  await page.waitForTimeout(100);
  assert.equal(mock.reads, reads + 1);
});

test('đăng web: hỏi trước, chặn bấm hai lần, lỗi thì giữ thanh, xong thì hết', async t => {
  let finish;
  const { page, mock } = await open(t, { reply: { deploy: () => new Promise(done => { finish = done; }) } });
  const bar = page.locator('#wh_web'), button = bar.locator('[data-wh=deploy]');
  assert.equal(await oneLine(bar.locator('b')), '4 món đổi, chưa lên web');
  assert.match(await oneLine(bar), /1 đổi · 1 mới · 1 ẩn · 1 đã bán\. Web còn hiện #003 Chuôi Đã Đi\./);
  await bar.getByRole('button', { name: 'Xem 3 món' }).click();
  assert.deepEqual(await codes(page), ['m012', 'm013', 'm008']);
  assert.equal(await page.inputValue('#wh_state'), 'waiting');
  await bar.getByRole('button', { name: 'Xem tất cả' }).click();
  assert.equal((await codes(page)).length, 9);

  mock.accept = false;
  await button.click();
  assert.match(mock.asked[0], /giao diện đã lưu/);
  assert.equal(mock.calls.length, 0);
  mock.accept = true;
  await button.click();
  await bar.getByText('Đang đăng lên lccues.com').waitFor();
  await page.evaluate(() => { document.querySelector('[data-wh=deploy]').click(); document.querySelector('[data-wh=deploy]').click(); });
  assert.equal(mock.calls.length, 1);
  finish({ status: 400, json: { error: 'Máy chưa có Hostinger CLI trong PATH' } });
  await bar.locator('[role=alert]').waitFor();
  assert.match(await oneLine(bar), /4 món đổi, chưa lên web.+Chưa đăng được\. Máy chưa có Hostinger CLI/);
  assert.equal(await button.innerText(), 'Đăng lại');
  await bar.getByRole('button', { name: 'Xem 3 món' }).click();
  await button.click();
  await bar.getByText('Đang đăng lên').waitFor();
  assert.equal(await page.inputValue('#wh_state'), 'waiting');
  Object.assign(mock.data.web, { pending: 0, counts: { changed: 0, new: 0, hidden: 0, gone: 0 }, gone: [] });
  mock.data.rows[1].web = live(3300000);
  mock.data.rows[2].web = live(2800000);
  mock.data.rows[5].web = { state: 'hidden', live: null, next: null, why: '' };
  finish({ json: { message: 'Đã đăng lên lccues.com' } });
  await page.waitForFunction(() => !document.querySelector('#wh_web').innerHTML);
  assert.match(await page.locator('#flash').innerText(), /Đã đăng lên lccues\.com/);
  assert.equal(await page.inputValue('#wh_state'), '', 'hết món chờ thì về Tất cả món');
  assert.equal((await codes(page)).length, 9);
});

test('thanh web khi tự đăng, web bận, chưa rõ web có gì và chỉ còn link chờ', async t => {
  const { page, mock } = await open(t), bar = page.locator('#wh_web');
  const set = async (web, more = {}) => { Object.assign(mock.data.web, web); Object.assign(mock.data, more); await page.evaluate(() => warehouse.reload()); return oneLine(bar); };
  assert.match(await set({ auto: true }), /^4 món đổi, sẽ tự lên web.+Đăng ngay$/);
  assert.equal(await bar.locator('.btn.pri').count(), 0, 'không ép bấm');
  assert.match(await set({ busy: true }), /Đợi việc web đang chạy xong/);
  assert.equal(await bar.locator('[data-wh=deploy]').isDisabled(), true);
  const none = { busy: false, auto: false, pending: 0, counts: { changed: 0, new: 0, hidden: 0, gone: 0 }, gone: [] };
  const quiet = DATA().rows.map(r => ({ ...r, web: r.kg ? r.web : live(1) }));
  assert.equal(await set(none, { rows: quiet }), '');
  const link = { token: 'a'.repeat(32), items: [{ id: 'm045', code: '045' }, { id: 'm012', code: '012' }], createdAt: Date.now(), published: false };
  assert.match(await set({}, { comparisons: [link] }), /^1 link so sánh, chưa lên web/);
  assert.match(await set({}, { comparisons: [], rows: quiet.map(r => ({ ...r, web: { ...r.web, state: r.kg ? 'none' : 'unknown' } })) }), /^Chưa biết web đang có gì Đăng một lần để Kho theo dõi\. Đăng web$/);
  assert.doesNotMatch(await page.locator('#wh_grid').innerText(), /Chưa rõ trên web/);
  const unread = { state: 'unknown', why: 'Chưa đọc được thư mục ảnh' };
  for (const pending of [0, 2]) {
    const text = await set({ error: 'Không đọc được thư mục ảnh.', pending }, { rows: quiet.map(r => ({ ...r, web: r.kg ? r.web : { ...r.web, ...unread } })) });
    assert.match(text, pending ? /^2 món đổi, chưa lên web/ : /^Web cần xem lại Không đọc được thư mục ảnh\./);
    assert.doesNotMatch(text, /Chưa biết web|Đăng một lần/);
  }
  assert.match(await set({ error: 'Không đọc được thư mục ảnh.', pending: 0 }, { rows: quiet }), /^Web cần xem lại Không đọc được thư mục ảnh\./);
  assert.match(await set({ error: '', connected: false }), /^Kho chưa đồng bộ Notion Bấm Thêm → Đồng bộ/);
});

test('đang kiểm ảnh ở nền: tự xem lại sau 5 giây tới khi xong, không vẽ lại khi không đổi, dừng khi rời Kho', async t => {
  const data = DATA();
  data.web.checking = true;
  const { page, mock } = await open(t, { data });
  await page.locator('#wh_web').getByText('Đang kiểm ảnh').waitFor();
  await page.evaluate(() => { window.changes = 0; new MutationObserver(list => { changes += list.length; }).observe(document.querySelector('#wh_main'), { childList: true, subtree: true, attributes: true, characterData: true }); });
  const first = mock.reads;
  await page.waitForTimeout(3500);
  assert.equal(mock.reads, first, 'không hỏi dày hơn 5 giây');
  await page.waitForTimeout(2500);
  assert.equal(mock.reads, first + 1);
  assert.equal(await page.evaluate(() => changes), 0);
  mock.data.web.checking = false;
  await page.locator('#wh_web').getByText('Đang kiểm ảnh').waitFor({ state: 'detached' });
  const done = mock.reads;
  mock.data.web.checking = true;
  await page.evaluate(() => warehouse.reload());
  await page.evaluate(() => show('post', 'jobs'));
  await page.waitForTimeout(5600);
  assert.equal(mock.reads, done + 1, 'rời Kho thì thôi hỏi');
});

test('chọn nhiều: ẩn hiện một lượt, giữ món lỗi để thử lại, web bận thì giữ nguyên', async t => {
  let busy = true;
  const { page, mock } = await open(t, { reply: { visibility: ({ ids }, m) => {
    if (busy) return { status: 400, json: { error: 'Radar đang xử lý Web. Thử lại sau.' } };
    const failed = ids.filter(id => id === 'm013' && !m.fixed).map(id => ({ id, error: 'Món vừa đổi' }));
    for (const r of m.data.rows) if (ids.includes(r.id) && !failed.some(f => f.id === r.id)) r.prefs.hidden = true;
    return { json: { done: ids.filter(id => !failed.some(f => f.id === id)), failed } };
  } } });
  const bar = page.locator('#wh_selection'), more = () => bar.locator('summary').click();
  for (const id of ['m045', 'm012', 'm013', 'm007']) await card(page, id).locator('.wh-pick').click();
  assert.equal(await oneLine(bar.locator('[data-wh=clear]')), '4 món');
  assert.equal(await bar.locator('[data-wh=single]').count(), 0);
  await more();
  assert.match(await bar.locator('[data-wh=compare]').innerText(), /Đang ẩn, thiếu ảnh hoặc mã: #007/);
  assert.equal(await bar.locator('[data-wh=compare]').isDisabled(), true);
  assert.equal(await bar.locator('[data-wh=unhide]').innerText(), 'Hiện trên web · 1');
  await bar.getByRole('button', { name: 'Ẩn trên web · 3' }).click();
  await bar.getByText('Chưa ẩn được món nào. Radar đang xử lý Web.').waitFor();
  assert.equal(await oneLine(bar.locator('[data-wh=clear]')), '4 món');
  busy = false;
  await bar.getByRole('button', { name: 'Thử lại' }).click();
  await bar.getByText('Đã ẩn 2 món. Chưa ẩn được 1 món: #013').waitFor();
  assert.deepEqual(mock.calls.at(-1), ['visibility', { ids: ['m045', 'm012', 'm013'], hidden: true }]);
  assert.equal(await oneLine(bar.locator('[data-wh=clear]')), '1 món');
  mock.fixed = true;
  await bar.getByRole('button', { name: 'Thử lại' }).click();
  await bar.waitFor({ state: 'hidden' });
  assert.deepEqual(mock.calls.at(-1)[1].ids, ['m013']);
  assert.match(await page.locator('#flash').innerText(), /Đã ẩn 1 món/);
  await card(page, 'm045').locator('.wh-pick').click();
  await more();
  await page.keyboard.press('Escape');
  assert.equal(await bar.locator('details').evaluate(d => d.open), false);
});

test('link so sánh: tạo từ món đã chọn, chép khi đã lên web, xem trước, thu hồi', async t => {
  const token = 'b'.repeat(32), old = { token: 'c'.repeat(32), items: [{ id: 'm045', code: '045' }, { id: 'gone', code: '003' }], createdAt: Date.now() - DAY, published: true };
  const { page, mock } = await open(t, { data: { ...DATA(), comparisons: [old] }, reply: {
    compare: ({ ids }, m) => { m.data.comparisons.unshift({ token, items: ids.map(id => ({ id, code: id.slice(1) })), createdAt: Date.now(), published: false }); return { json: { token } }; },
    'compare/revoke': (b, m) => { m.data.comparisons.find(l => l.token === b.token).revoked = true; }
  } });
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
  for (const id of ['m045', 'm012']) await card(page, id).locator('.wh-pick').click();
  await page.locator('#wh_selection summary').click();
  await page.locator('[data-wh=compare]').click();
  const box = page.locator('#wh_links');
  await box.waitFor();
  assert.deepEqual(mock.calls[0], ['compare', { ids: ['m045', 'm012'] }]);
  assert.equal(await page.locator('#wh_selection').isVisible(), false);
  const fresh = box.locator('article').first(), sent = box.locator('article').nth(1);
  assert.match(await oneLine(fresh), /^#045 · #012 Chờ đăng web, khách chưa mở được/);
  assert.equal(await fresh.locator('[data-link=copy]').isDisabled(), true);
  assert.match(await oneLine(sent), /^#045 · #003 \(ẩn\) Đã lên web/);
  await shot(page, 'link-1280');
  await sent.locator('[data-link=copy]').click();
  assert.equal(await page.evaluate(() => copied), 'https://lccues.com/so-sanh/' + old.token + '/');
  await fresh.locator('[data-link=view]').click();
  assert.equal(await box.getByRole('link', { name: 'Mở trang vừa dựng' }).getAttribute('href'), '/web-preview/so-sanh/' + token + '/');
  await sent.locator('[data-link=revoke]').click();
  await sent.getByText('Chờ đăng web để thu hồi').waitFor();
  assert.equal(await sent.locator('button').count(), 0);
  await box.getByRole('button', { name: 'Đóng' }).click();
  await more(page).press('Enter');
  assert.equal(await page.locator('#wh_linkCount').innerText(), '2');
  await page.locator('[data-wh=links]').press('Enter');
  await box.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#wh_more summary:focus').count(), 1);
});

test('Cần kiểm tra, Đồng bộ và Bài đơn', async t => {
  const { page, mock } = await open(t, { reply: { refresh: (_, m) => m.offline ? { status: 400, json: { error: 'Mất mạng' } } : null } });
  await page.locator('[data-wh=issues]').click();
  await page.getByRole('button', { name: 'Thư mục ảnh · 2' }).waitFor();
  assert.deepEqual(await page.locator('#wh_checks button').allInnerTexts(), ['Tất cả · 1', 'Thiếu ảnh · 1', 'Thiếu giá · 1', 'Thư mục ảnh · 2']);
  assert.deepEqual(await codes(page), ['m050']);
  assert.match(await oneLine(card(page, 'm050')), /Cần bổ sung Giá, Ảnh/);
  await page.getByRole('button', { name: 'Thư mục ảnh · 2' }).click();
  await page.locator('#stockImport').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#warehouse/folders');
  assert.ok(await page.locator('#pw_reorg').isVisible());
  assert.equal(await page.locator('.wh-tools').isVisible(), false);
  assert.equal(await page.locator('#wh_todo').textContent(), ' · 1', 'thư mục không cộng vào số việc chặn bán');
  await page.locator('[data-key=all]').click();
  assert.equal(await page.evaluate(() => location.hash), '#warehouse/issues');
  assert.equal(await page.locator('#wh_folders').isVisible(), false);
  await page.evaluate(() => { show('warehouse'); warehouse.openChecks(); });
  assert.deepEqual(await codes(page), ['m050']);
  await page.locator('[data-wh=catalog]').click();
  assert.equal((await codes(page)).length, 9);

  let reads = mock.reads;
  assert.equal(await page.locator('.wh-tools [data-wh=sync]').isVisible(), false);
  await more(page).click();
  await page.locator('.wh-tools [data-wh=sync]').click();
  await page.locator('#flash', { hasText: 'Đã đồng bộ Kho' }).waitFor();
  assert.ok(mock.reads > reads);
  mock.offline = true; reads = mock.reads;
  let scans = 0;
  await page.route('**/api/drive/scan', r => { scans++; return r.fulfill({ json: {} }); });
  await more(page).click();
  await page.locator('.wh-tools [data-wh=sync]').click();
  await page.locator('#flash', { hasText: 'Chưa đồng bộ được Notion. Mất mạng' }).waitFor();
  assert.equal(mock.reads, reads + 1, 'Notion lỗi thì vẫn đọc lại ảnh trên Drive');
  assert.equal(scans, 1, 'Notion lỗi thì vẫn quét lại thư mục cho Đăng bài');

  await page.evaluate(() => { window.pwCompose = async id => { window.composed = id; }; });
  await card(page, 'm012').locator('.wh-pick').click();
  await page.locator('[data-wh=single]').click();
  assert.equal(await page.evaluate(() => composed), 'm012');
});

test('số Cần kiểm tra chỉ đếm việc chặn bán, thiếu thông số nằm ở mục riêng; bài đang tắt có ghi trên thẻ', async t => {
  const data = DATA(), off = { jobs: [{ id: 9, title: 'Bài cũ', kind: '', acc: 'a1', active: false }] };
  data.rows[0].missing = ['Hãng', 'Ren'];
  data.rows[1].missing = ['Loại', 'Hãng'];
  data.rows[2].missing = ['Đầu tẩy'];
  data.rows[3].posts = { ...data.rows[3].posts, ...off };
  const { page } = await open(t, { data });
  assert.equal(await page.locator('#wh_todo').textContent(), ' · 2');
  assert.equal(await card(page, 'm031').locator('.wh-line').innerText(), 'Bài đang tắt');
  await page.selectOption('#wh_state', 'nopost');
  assert.ok((await codes(page)).includes('m031'), 'lọc và thẻ nói cùng một điều');
  await page.locator('[data-wh=issues]').click();
  await page.getByRole('button', { name: 'Thư mục ảnh · 2' }).waitFor();
  assert.deepEqual(await page.locator('#wh_checks button').allInnerTexts(),
    ['Tất cả · 2', 'Thiếu ảnh · 1', 'Thiếu giá · 1', 'Chưa phân loại · 1', 'Thiếu thông số · 3', 'Thư mục ảnh · 2']);
  assert.equal(await card(page, 'm012').locator('.wh-line').innerText(), 'Cần bổ sung Loại');
  await page.locator('[data-key=specs]').click();
  assert.deepEqual((await codes(page)).sort(), ['m012', 'm013', 'm045']);
  assert.equal(await card(page, 'm012').locator('.wh-line').innerText(), 'Cần bổ sung Hãng');
});

test('lưới và Bảng giá giữ chung từ khoá, loại; Bảng giá tìm và gọi loại như Kho', async t => {
  const row = (code, name, category, more) => ({ id: 'm' + code, name, code, category, type: '', brand: '', kg: false, posting: true, dang: 3000000, up: null, web: null, at: 0, legacy: null, cover: '', ...more });
  const prices = [row('012', 'Ngọn Mẫu Một', 'ngon', { brand: 'Acme Nhật' }), row('013', 'Ngọn Mẫu Hai', 'ngon', { posting: false }), row('045', 'Chuôi Mẫu Đen', 'chuoi')];
  const { page } = await open(t, { prices });
  const listed = () => page.locator('#pr_table [data-pr-row]').evaluateAll(list => list.map(el => el.dataset.prRow));
  await more(page).click();
  await page.selectOption('#wh_type', 'Ngọn');
  await page.fill('#wh_query', '#12');
  await page.locator('[data-wh=prices]').click();
  await page.locator('#pr_table [data-pr-row]').first().waitFor();
  assert.deepEqual([await page.inputValue('#pr_find'), await page.inputValue('#pr_type'), await listed()], ['#12', 'ngon', ['m012']]);
  assert.equal(await oneLine(page.locator('#pr_table .pr-product small').first()), '012 · Ngọn');
  for (const text of ['012', 'nhat acme', '12 ngon']) {
    await page.fill('#pr_find', text);
    assert.deepEqual(await listed(), ['m012'], text);
  }
  await page.selectOption('#pr_type', 'chuoi');
  await page.fill('#pr_find', 'den mau');
  await page.locator('[data-wh=catalog]').click();
  assert.deepEqual([await page.inputValue('#wh_query'), await page.inputValue('#wh_type'), await codes(page)], ['den mau', 'chuoi', ['m045']]);
  // Món chỉ có ở tab Chưa đăng thì mở đúng tab đó.
  await page.fill('#wh_query', '');
  await more(page).click();
  await page.selectOption('#wh_type', '');
  await page.fill('#wh_query', '013');
  await page.locator('[data-wh=prices]').click();
  await page.locator('[data-pr-row=m013]').waitFor();
  // Từ Trang chủ vào món thiếu giá, hay từ web vào Cần kiểm tra, thì bỏ từ khoá cũ.
  await page.evaluate(() => { show('home'); pricePanel.fromHome(); });
  assert.deepEqual([await page.inputValue('#pr_find'), await page.inputValue('#pr_filter')], ['', 'missing']);
  await page.fill('#pr_find', 'abc');
  await page.evaluate(() => warehouse.openChecks());
  assert.equal(await page.inputValue('#wh_query'), '');
  assert.deepEqual(await codes(page), ['m050']);
});

test('nơi khác gọi warehouse.deploy: hỏi như cũ, báo lỗi tại chỗ', async t => {
  let bad = true;
  const { page, mock } = await open(t, { reply: { deploy: () => bad ? { status: 400, json: { error: 'Mất mạng' } } : { json: { message: 'Đã đăng lên lccues.com' } } } });
  await page.evaluate(() => { show('home'); const b = document.createElement('button'); b.id = 'thu'; document.body.append(b); });
  const deploy = () => page.evaluate(() => window.warehouse.deploy(document.querySelector('#thu')));
  mock.accept = false;
  assert.equal(await deploy(), false);
  assert.equal(mock.calls.length, 0);
  mock.accept = true;
  assert.equal(await deploy(), false);
  assert.match(await page.locator('#flash').innerText(), /Chưa đăng được\. Mất mạng/);
  bad = false;
  assert.equal(await deploy(), true);
  assert.match(mock.asked.at(-1), /^Đăng bản mới lên lccues\.com\?/);
});

test('Thư mục ảnh: thư mục lệch, ảnh chưa nối kho và Chọn thư mục nằm ở Kho, Chờ lên bài chỉ dẫn sang', async t => {
  const waiting = { v: 'a', rows: [], filters: { can: [], later: [], posted: [] }, dirs: [{ dir: 'Kho/1. Chuôi/Mẫu', where: 'kho', catName: 'Chuôi', name: 'Mẫu', n: 2 }], captionTarget: 1,
    warns: [{ kind: 'nodir', itemId: 'm001', text: 'Chuôi thử chưa có thư mục' }], unlinked: [{ name: 'Bao thử lẻ', dir: 'Kho/3. Bao/Bao thử lẻ', nPhotos: 2, photos: [], captions: [] }] };
  const { page } = await open(t);
  await page.route('**/api/post/waiting*', r => r.fulfill({ json: waiting }));
  await page.evaluate(() => show('post', 'wait'));
  await page.getByRole('button', { name: 'Thư mục ảnh ở Kho · 2' }).click();
  const box = page.locator('#wh_folders');
  await box.getByText('Ảnh chưa nối kho · 1').waitFor();
  assert.match(await box.locator('#pw_drive').innerText(), /Bao thử lẻ/);
  assert.equal(await page.locator('#pw_root').getByText(/chỗ lệch|Bao thử lẻ/).count(), 0);
  if (!await box.locator('[data-pick]').isVisible()) await box.locator('#pw_warn summary').first().click();
  assert.ok(await box.getByRole('button', { name: 'Tạo thư mục' }).isVisible());
  await box.locator('[data-pick]').click();
  await page.locator('#pw_dlg #pw_q').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#pw_dlg').waitFor({ state: 'hidden' });
  await page.reload();
  await box.waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#warehouse/folders');
});

test('Cần kiểm tra chỉ có loại đang có món, về lưới vẫn giữ loại đang lọc', async t => {
  const data = DATA();
  Object.assign(data.rows[0], { photos: [], missing: ['Ảnh'] });
  const { page } = await open(t, { data });
  const kinds = () => page.locator('#wh_type option').allTextContents();
  await more(page).click();
  await page.selectOption('#wh_type', 'Bao');
  await page.locator('[data-wh=issues]').click();
  assert.deepEqual(await kinds(), ['Mọi loại', 'Ngọn', 'Chuôi']);
  assert.deepEqual(await codes(page), ['m045', 'm050']);
  await page.locator('[data-wh=check][data-key=price]').click();
  assert.deepEqual(await kinds(), []);
  assert.deepEqual(await codes(page), ['m050']);
  await page.locator('[data-wh=catalog]').click();
  assert.deepEqual(await codes(page), ['m031']);
});

test('ảnh lưới bản 640, ô tìm một viền, khung hướng dẫn đóng thì không đổ bóng, điện thoại chọn loại trong ô', async t => {
  const { page, mock } = await open(t, {}, { viewport: { width: 640, height: 844 }, hasTouch: true });
  await page.waitForFunction(() => document.querySelector('#wh_grid img')?.complete);
  assert.ok(mock.photos.filter(q => !q.includes('dir=kg')).every(q => new URLSearchParams(q).get('w') === '640' && !q.includes('thumb')));
  assert.equal(await page.locator('#wh_grid img').first().getAttribute('loading'), 'lazy');
  await page.locator('#wh_query').click();
  const style = (sel, key) => page.locator(sel).evaluate((el, k) => getComputedStyle(el)[k], key);
  assert.deepEqual([await style('#wh_query', 'outlineStyle'), await style('#wh_query', 'boxShadow')], ['none', 'none']);
  assert.notEqual(await style('.wh-tools label', 'boxShadow'), 'none');
  assert.equal(await style('#hpane', 'boxShadow'), 'none');
  await page.evaluate(() => helpOpen(true));
  assert.notEqual(await style('#hpane', 'boxShadow'), 'none');
  await page.evaluate(() => helpOpen(false));
  assert.equal(await page.locator('#wh_type').isVisible(), false);
  await more(page).tap();
  await page.selectOption('#wh_type', 'Bao');
  await page.locator('#wh_query').tap();
  assert.equal(await page.locator('#wh_type').isVisible(), false);
  assert.deepEqual(await codes(page), ['m031']);
  assert.equal(await page.locator('#wh_count').innerText(), '1 / 9 món');
  const bar = await page.locator('#wh_web').boundingBox(), grid = await page.locator('#wh_grid').boundingBox();
  assert.ok(grid.y - bar.y - bar.height < 120, 'giữa thanh web và lưới chỉ hai hàng');
});

test('chưa đọc được Kho lần đầu thì có lời và Thử lại', async t => {
  const { page, mock } = await open(t, { status: 500 });
  await page.locator('#wh_msg [role=alert]').waitFor();
  assert.match(await oneLine(page.locator('#wh_msg')), /^Chưa đọc được Kho\. lỗi thử Thử lại$/);
  mock.status = 200;
  await page.getByRole('button', { name: 'Thử lại' }).click();
  await page.locator('#wh_grid article').first().waitFor();
});

test('1280 và 640, sáng và tối: không tràn ngang, thấy cây đầu tiên ngay màn đầu', async t => {
  for (const width of [1280, 640]) for (const theme of ['light', 'dark']) {
    const { page } = await open(t, {}, { viewport: { width, height: width === 640 ? 844 : 900 }, hasTouch: width === 640 });
    await page.evaluate(v => { document.documentElement.dataset.theme = v; }, theme);
    await page.waitForFunction(() => [...document.querySelectorAll('#wh_grid img')].slice(0, 2).every(i => i.complete));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const first = await page.locator('#wh_grid .wh-name').first().boundingBox();
    assert.ok(first.y + first.height < (width === 640 ? 780 : 800), 'tên cây đầu tiên ở ' + first.y);
    await shot(page, width + '-' + theme);
    if (width === 640) await shot(page, '640-' + theme + '-full', { fullPage: true });
    await more(page).press('Enter');
    const panel = await page.locator('#wh_more > div').boundingBox();
    assert.ok(panel.x >= 0 && panel.x + panel.width <= width);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'wh_type');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#wh_more summary:focus').count(), 1);
    assert.equal(await page.locator('#wh_more [data-wh=links]').isVisible(), false);
    for (const id of ['m045', 'm012', 'm013']) await card(page, id).locator('.wh-pick').click();
    await page.locator('#wh_selection summary').click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const menu = await page.locator('#wh_selection details > div').boundingBox();
    assert.ok(menu.x >= 0 && menu.x + menu.width <= width);
    await shot(page, width + '-' + theme + '-chon');
    if (theme === 'light') {
      await page.locator('[data-wh=issues]').click();
      await page.locator('[data-key=folders]').waitFor();
      await page.evaluate(() => scrollTo(0, 0));
      await shot(page, width + '-kiem-tra');
    }
  }
});
