'use strict';
if (!require('./has-browser')()) return;
// Cài đặt, Điều khiển, đầu trang và chân menu: nói đúng trạng thái, tìm được chỗ chỉnh.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-vh-')));
Object.assign(process.env, { LCR_DATA_DIR:dir, LCR_TEST:'1', LCR_DB:'' });
const photos = path.join(dir, 'anh'), moved = path.join(dir, 'anh-moi');
let child, base, browser;

test.before(async () => {
  for (const root of [photos, moved]) fs.mkdirSync(path.join(root, 'Kho', '2. Ngọn'), { recursive:true });
  const db = new (require('../src/db').DB)();
  db.saveSettings({ driveRoot:photos, driveAutoCreate:false, autoStart:false, commentBg:false, postAuto:false, notionToken:'', aiKey:'',
    captionCleanV1:1, captionCleanBackup:{ 1:{ ba:'CAPTION_CU' } } });
  db.importGroups(['g1', 'g2', 'g3'].map(id => ({ id, name:'Nhóm ' + id, url:'https://www.facebook.com/groups/' + id })));
  db.removeGroups(['g1']);
  db.db.close();
  const listener = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  base = 'http://127.0.0.1:' + port;
  child = spawn(process.execPath, ['-e', "require('./server').server.once('listening',()=>process.send('ready'))"], {
    cwd:path.join(__dirname, '..'), windowsHide:true, stdio:['ignore', 'ignore', 'inherit', 'ipc'],
    env:{ ...process.env, PORT:String(port), LCR_NO_OPEN:'1', LCR_HEADLESS:'1' }
  });
  await once(child, 'message', { signal:AbortSignal.timeout(30000) });
  browser = await chromium.launch({ headless:true, executablePath:process.env.LCR_CHROME });
});
test.after(async () => {
  await browser?.close();
  if (child?.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  fs.rmSync(dir, { recursive:true, force:true, maxRetries:5 });
});

const get = route => fetch(base + route).then(r => r.json());

// status sửa câu trả lời /api/status; update và version thay cho máy chủ thật.
async function open(t, hash, { width = 1280, status, update = {}, version } = {}) {
  const page = await browser.newPage({ viewport:{ width, height:860 }, locale:'vi-VN', colorScheme:width < 700 ? 'dark' : 'light' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.route('**/api/app/update*', r => r.fulfill({ json:typeof update === 'function' ? update(r.request()) : update }));
  if (version) await page.route('**/api/app/version', async r => r.fulfill({ json:{ ...await get('/api/app/version'), version } }));
  if (status) await page.route('**/api/status*', async r => {
    const response = await r.fetch(), data = await response.json();
    status(data);
    return r.fulfill({ response, json:data });
  });
  await page.goto(base + '/#' + hash);
  return page;
}
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'tràn ngang');

test('Cài đặt: nhóm đã loại ghi rõ, tích lại là quét lại, bỏ tích thì Chấm điểm nhóm ghi Không quét', async t => {
  const page = await open(t, 'set');
  await page.locator('#setGroups > summary').click();
  const row = id => page.locator('#gBody tr').filter({ has:page.locator(`[data-g=${id}]`) });
  await row('g1').getByText('Đã loại: Em loại').waitFor();
  assert.equal(await row('g1').locator('input').isChecked(), false);
  await row('g1').locator('input').check();
  await row('g1').getByText('Đã loại').waitFor({ state:'detached' });
  assert.equal((await get('/api/scan/preset')).groups.on_, 3);
  const saved = page.waitForResponse('**/api/groups/active');
  await row('g2').locator('input').uncheck();
  await saved;
  await page.goto(base + '/#grp');
  await page.locator('#gs_detail > summary').click();
  await page.locator('#gs_f [data-f=none]').click();
  assert.match(await page.locator('#gs_body tr[data-id=g2]').innerText(), /Không quét/);
  assert.doesNotMatch(await page.locator('#gs_body tr[data-id=g1]').innerText(), /Không quét|Đã loại/);
  await page.route('**/api/groups/active', r => r.fulfill({ status:500, json:{ error:'Kho đang bận' } }));
  await page.goto(base + '/#set');
  await row('g3').locator('input').click();
  await page.waitForFunction(() => document.querySelector('#gBody [data-g=g3]').checked);
});

test('Cài đặt: đổi thư mục ảnh gậy có hỏi lại, thư mục sai thì báo rõ và giữ thư mục cũ', async t => {
  const page = await open(t, 'set', { width:640 });
  const input = page.locator('#s_driveRoot'), note = page.locator('#driveRootNote'), button = page.locator('#driveRoot button');
  await page.waitForFunction(root => document.querySelector('#s_driveRoot').value === root, photos);
  assert.ok((await note.innerText()).includes('Đang dùng: ' + photos));
  const asked = [];
  let answer = 'dismiss';
  page.on('dialog', d => { asked.push(d.message()); return d[answer](); });
  await input.fill(moved);
  await button.click();
  assert.equal(asked.length, 1);
  assert.ok(asked[0].includes(photos) && asked[0].includes(moved));
  assert.equal((await get('/api/settings')).driveRoot, photos);
  answer = 'accept';
  await button.click();
  await page.waitForFunction(root => document.querySelector('#driveRootNote').textContent.includes('Đang dùng: ' + root), moved);
  assert.equal((await get('/api/settings')).driveRoot, moved);
  const wrong = path.join(dir, 'khong-co');
  await input.fill(wrong);
  await button.click();
  await note.getByText(/^Chưa đổi: Không mở được thư mục/).waitFor();
  assert.ok((await note.innerText()).includes('Radar vẫn dùng ' + moved));
  assert.equal(await input.inputValue(), wrong);
  assert.equal((await get('/api/settings')).driveRoot, moved);
  assert.equal((await get('/api/inventory/sync')).drive.error, '');
  await fits(page);
});

test('đầu trang chỉ bảo mở lại app khi máy chủ cũ hơn trang', async t => {
  for (const [version, alert, hint] of [['0.9.0', true, /mở lại app/], ['999.0.0', false, /tải lại trang/]]) {
    const page = await open(t, 'home', { version });
    await page.locator('#appVer').getByText(hint).waitFor();
    assert.equal(await page.locator('#verAlert').isVisible(), alert, version);
  }
});

test('không kiểm tra được bản mới thì chân menu nói ra, bấm để xem lý do, không gửi lệnh cập nhật', async t => {
  let state = { current:'1.0.0', latest:'1.0.0', behind:0, dirty:false, error:'Máy đang ở nhánh khác main' };
  const sent = [], asked = [];
  const page = await open(t, 'home', { update:request => { sent.push(request.method()); return state; } });
  page.on('dialog', d => { asked.push(d.message()); return d.dismiss(); });
  const button = page.locator('#appUpdate');
  await button.getByText('Chưa kiểm tra được bản mới · xem lý do').click();
  await page.waitForFunction(() => !document.querySelector('#appUpdate').hasAttribute('aria-busy'));
  assert.match(asked[0], /nhánh khác main[\s\S]*1\.0\.0/);
  state = { ...state, error:'', behind:2, latest:'1.1.0', dirty:true };
  await button.click();
  await button.getByText('Chưa lên được bản 1.1.0 · xem lý do').waitFor();
  assert.match(asked[1], /đã bị sửa/);
  state = { ...state, dirty:false };
  await button.click();
  await button.getByText('Cập nhật lên 1.1.0').waitFor();
  assert.equal(asked.length, 2);
  assert.deepEqual([...new Set(sent)], ['GET']);
});
