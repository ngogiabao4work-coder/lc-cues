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

test('Chấm điểm nhóm giữ danh sách quét: bật tắt, thêm, gợi ý; Cài đặt dẫn sang', async t => {
  const page = await open(t, 'set', { width:390 });
  assert.equal(await page.locator('#set #setGroups, #s_matchDays').count(), 0);
  await page.locator('#set a[href="#grp"]').click();
  await page.locator('#setGroups > summary').click();
  const row = id => page.locator('#gBody tr').filter({ has:page.locator(`[data-g=${id}]`) });
  const score = id => page.locator(`#gs_body tr[data-id=${id}]`);
  await row('g1').getByText('Đã loại: Em loại').waitFor();
  assert.equal(await row('g1').locator('input').isChecked(), false);
  await row('g1').locator('input').check();
  await row('g1').getByText('Đã loại').waitFor({ state:'detached' });
  assert.equal((await get('/api/scan/preset')).groups.on_, 3);
  await page.locator('#gs_detail > summary').click();
  await page.locator('#gs_f [data-f=none]').click();
  await row('g2').locator('input').uncheck();
  await score('g2').getByText('Không quét').waitFor();
  assert.doesNotMatch(await score('g1').innerText(), /Không quét|Đã loại/);
  page.once('dialog', d => d.accept());
  await score('g1').locator('[data-gr=rm]').click();
  await row('g1').getByText('Đã loại').waitFor();
  await fits(page);
  page.once('dialog', d => d.accept());
  await page.fill('#gImp', 'Nhóm thêm thử\nhttps://www.facebook.com/groups/999000111');
  await page.locator('#setGroups').getByRole('button', { name:'Thêm', exact:true }).click();
  await page.locator('#gBody').getByText('Nhóm thêm thử').waitFor();
  await page.locator('#gSug:not(:empty)').waitFor();
  await page.route('**/api/groups/active', r => r.fulfill({ status:500, json:{ error:'Kho đang bận' } }));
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

test('trạng thái quét nói một kiểu ở chân menu, ô Quét và dòng acc', async t => {
  const at = Date.now() + 9e5;
  let accs = {};
  const page = await open(t, 'ctl', { status:data => {
    const s = data.scanner;
    for (const a of s.accounts) Object.assign(a, { enabled:['a1', 'a2'].includes(a.id) }, accs[a.id]);
    s.running = s.accounts.some(a => a.running);
    s.alert = s.accounts.filter(a => a.alert).map(a => a.name + ': ' + a.alert).join(' | ');
    s.nextRoundAt = s.accounts.find(a => a.nextRoundAt)?.nextRoundAt || null;
    if (accs.a1?.session) s.session = accs.a1.session;
  } });
  const view = async next => {
    accs = next;
    await page.evaluate(() => tick());
    return page.evaluate(() => {
      const text = s => document.querySelector(s).textContent;
      return { pill:text('#pill'), box:text('#ctl_scanState [data-state]'), detail:text('#ctl_scanState [data-detail]'),
        a1:text('#as_a1'), a2:text('#as_a2'), a3:text('#as_a3'), session:!document.querySelector('#ctl_session').hidden, stop:!document.querySelector('#qStop').disabled };
    });
  };
  const run = { running:true, source:'Nhóm mẫu', sourceIdx:3, sourcesTotal:24, session:{ read:9, new:2, gql:4 } };
  let v = await view({});
  assert.deepEqual([v.pill, v.box, v.a1, v.a3, v.session, v.stop], ['Đang nghỉ', 'Đang nghỉ', 'Đang nghỉ', 'Tắt quét chung', false, false]);
  v = await view({ a1:run });
  assert.deepEqual([v.pill, v.box, v.a1, v.session, v.stop], ['Đang quét 3/24', 'Đang quét', 'Đang quét · Nhóm mẫu · 3/24 · 2 bài mới', true, true]);
  v = await view({ a1:{ ...run, phase:'Chrome bị sập, mở lại sau 3 phút' } });
  assert.equal(v.a1, 'Đang quét · Chrome bị sập, mở lại sau 3 phút · 3/24 · 2 bài mới');
  v = await view({ a1:{ ...run, stopping:true } });
  assert.deepEqual([v.pill, v.box, v.a1, v.stop], ['Đang dừng…', 'Đang dừng…', 'Đang dừng…', false]);
  assert.ok(await page.locator('[data-id=a1] [data-a=stop]').isDisabled());
  v = await view({ a1:{ ...run, nextRoundAt:at } });
  assert.deepEqual([v.pill, v.box], ['Chờ vòng sau', 'Chờ vòng sau']);
  assert.match(v.a1, /^Chờ vòng sau · \d\d:\d\d.* · 2 bài mới$/);
  v = await view({ a1:run, a2:{ alert:'Cần xác minh' } });
  assert.deepEqual([v.pill, v.box, v.detail, v.a2],
    ['Đang quét 3/24 · 1 acc bị dừng', 'Đang quét', '1/2 tài khoản đang chạy · 1 tài khoản dừng vì cảnh báo', 'Đã dừng vì cảnh báo · Cần xác minh']);
  assert.ok(await page.locator('#alert').getByText(/Cần xác minh/).isVisible());
  v = await view({ a2:{ alert:'Cần xác minh', browserOpen:true } });
  assert.deepEqual([v.pill, v.box, v.detail], ['Đã dừng vì cảnh báo', 'Đã dừng vì cảnh báo', '2 tài khoản đã bật']);
  v = await view({ a2:{ phase:'Đã dừng vì cảnh báo', browserOpen:true } });   // đã bấm "Đã xem"
  assert.deepEqual([v.pill, v.box, v.a2], ['Đã dừng vì cảnh báo', 'Đã dừng vì cảnh báo', 'Đã dừng vì cảnh báo · trình duyệt còn mở']);
  assert.ok(await page.locator('#alert').isHidden());
  v = await view({ a3:{ browserOpen:true, phase:'trình duyệt đang mở, đăng nhập Facebook xong thì bấm Quét' } });
  assert.equal(v.a3, 'Tắt quét chung · trình duyệt đang mở, đăng nhập Facebook xong thì bấm Quét');
  v = await view({ a1:{ session:{ read:30, new:0, gql:0 } } });
  assert.ok(v.session);
  assert.ok(await page.getByText(/chưa đọc được gói dữ liệu Facebook/).isVisible());
});

test('Điều khiển lúc nghỉ gọn, Nhật ký và Bài đã đọc nằm trong Khi có trục trặc', async t => {
  for (const width of [1280, 390]) {
    const page = await open(t, 'ctl', { width });
    await page.locator('#ctl_scanState').getByText('Đang nghỉ').waitFor();
    assert.equal(await page.locator('#log:visible, #tot:visible, #sp_stat:visible, #ctl_session:visible').count(), 0);
    await page.locator('#ctl_trouble > summary').click();
    await page.locator('#log').getByText(/Mở app/).first().waitFor();
    assert.match(await page.locator('#tot').innerText(), /bài có link/);
    await page.locator('#sp_stat').getByText(/^Hôm nay: đọc/).waitFor();
    await fits(page);
  }
});

test('/api/status chỉ gửi nhật ký khi xem Điều khiển, không gửi bản sao caption cũ', async () => {
  const plain = await get('/api/status'), control = await get('/api/status?view=control');
  assert.equal(plain.logs, undefined);
  assert.ok(control.logs.length);
  for (const data of [plain, control, await get('/api/settings')]) assert.doesNotMatch(JSON.stringify(data), /captionCleanBackup|CAPTION_CU/);
});

test('mục lục cài đặt: mọi dòng mở đúng ô đang có thật', { timeout:120000 }, async t => {
  const page = await open(t, 'set');
  const n = await page.evaluate(() => settingIndex.rows.length);
  assert.ok(n > 40);
  for (let i = 0; i < n; i++) {
    const row = await page.evaluate(async i => {
      const r = settingIndex.rows[i], el = document.getElementById(r.id);
      if (!el) return { id:r.id, missing:true };
      await settingIndex.open(i);
      const box = el.getBoundingClientRect();
      return { id:r.id, path:r.path, hash:location.hash, seen:el.getClientRects().length > 0 && box.top < innerHeight && box.bottom > 0 };
    }, i);
    assert.ok(row.seen, JSON.stringify(row));
    assert.ok(row.hash === '#' + row.path || row.id === row.path && row.hash.startsWith('#' + row.path + '/'), JSON.stringify(row));
  }
});

test('Tìm cài đặt không cần dấu; Hỏi Radar không hiểu thì gợi ý chỗ để mở', async t => {
  const page = await open(t, 'set', { width:390 });
  await page.fill('#set_find', 'cua so');
  const names = (await page.locator('#set_found button').allInnerTexts()).join('|');
  assert.match(names, /Ẩn cửa sổ trình duyệt lúc quét/);
  assert.match(names, /Cửa sổ Chrome lúc máy đăng/);
  await fits(page);
  await page.fill('#set_find', 'từ cấm');
  await page.press('#set_find', 'Enter');
  await page.waitForFunction(() => document.activeElement.id === 'pc_ban');
  await page.goto(base + '/#set');
  await page.fill('#set_find', 'xyzxyz');
  await page.locator('#set_found').getByText('Không thấy cài đặt nào khớp.').waitFor();
  const first = async question => {
    await page.click('#askOpen');
    await page.fill('#askInput', question);
    await page.press('#askInput', 'Enter');
    await page.locator('#askAnswer h3').first().waitFor();
    return page.locator('#askAnswer [data-setting]');
  };
  let places = await first('tìm cây predator revo');
  assert.equal(await places.count(), 0);
  await page.click('#askClose');
  for (const [question, id] of [['ẩn cửa sổ trình duyệt ở đâu', 's_hideWindow'], ['đổi thư mục ảnh drive', 's_driveRoot']]) {
    places = await first(question);
    await places.first().click();
    await page.locator('#askDialog').waitFor({ state:'hidden' });
    await page.waitForFunction(id => document.activeElement.id === id, id);
  }
  places = await first('mở nhật ký');
  await places.first().click();
  await page.locator('#log').waitFor();
});
