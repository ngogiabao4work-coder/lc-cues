'use strict';
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const test = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-limits-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const refused = require('../src/post-refused');
const H = 3600000, DAY = 24 * H;
let child, base, browser, jobId;

// Bá Long bị chặn nhiều ở các nhóm mà Gia Bảo lên đều. Món "Gậy thử" bị 3 nhóm từ chối vì có link và số điện thoại.
function seed(db) {
  const st = new PostStore(db), x = db.db;
  db.upsertItems([{ id: 'm1', name: 'Gậy thử', price: 2000000, status: 'Còn hàng' }, { id: 'm2', name: 'Gậy khác', price: 3000000, status: 'Còn hàng' }], { replace: true });
  const list = st.saveList({ name: 'Nhóm', groups: Array.from({ length: 6 }, (_, i) => ({ gid: '9' + i, name: 'Nhóm ' + i, url: 'https://www.facebook.com/groups/9' + i })) });
  const job = (itemId, title, text) => st.saveJob({ itemId, title, acc: 'gb', captions: { gb: text }, lists: [list], groupMode: 'list', timeMode: 'auto' });
  jobId = job('m1', 'Gậy <img src=x onerror=boom()> thử', 'Bán gậy thử còn mới\nLH ' + '0901 ' + '234 567 zalo.me/abc\nGiá {giá}');
  const other = job('m2', 'Gậy khác', 'Bán gậy khác');
  const add = x.prepare('INSERT INTO ppost (jobId,acc,gid,groupName,status,link,text,postedAt,confirmedAt,reviewedAt,reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  let n = 1;
  const post = (id, acc, g, status, ago, reason = '') => { const at = Date.now() - ago, live = status === 'ok';
    add.run(id, acc, '9' + g, 'Nhóm ' + g, status, live ? `https://www.facebook.com/groups/9${g}/posts/${n++}` : '', 'Bán gậy khác', at, live ? at + H : 0, at + 13 * H, reason); };
  for (let g = 0; g < 6; g++) for (let i = 0; i < 3; i++) { post(other, 'gb', g, 'ok', (i + 1) * DAY); post(other, 'ba', g, g < 2 && !i ? 'ok' : 'cho_duyet', (i + 1) * DAY + H); }
  for (const g of [0, 1, 2]) post(jobId, 'gb', g, 'tu_choi', DAY + g * H, g ? '' : 'Bài vi phạm quy định nhóm');
  st.onWarn('ba', { kind: 'manual', text: 'Em ghi theo Trạng thái tài khoản', until: Date.now() + 3 * DAY });
  refused.check(st);
}

test.before(async () => {
  const db = new DB();
  db.saveSettings({ postAuto: false, commentBg: false, notionToken: '', aiKey: '', driveRoot: '' });
  seed(db);
  db.db.close();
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
const shot = async (page, name, target) => { if (process.env.LCR_SHOT) await (target || page).screenshot({ path: path.join(process.env.LCR_SHOT, name) }); };
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('Trang chủ đo mức hạn chế từng acc, bài bị từ chối có bản sửa và đăng lại được', async t => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  page.setDefaultTimeout(8000);
  await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  await page.goto(base + '/#home');
  const card = acc => page.locator(`.hm-limit[data-acc=${acc}]`);
  await card('ba').waitFor();
  assert.equal(await card('ba').getAttribute('data-level'), 'heavy');
  assert.match(await card('ba').innerText(), /Bị chặn nhiều[\s\S]*87%[\s\S]*đáng ra lên khoảng 16, thật ra lên 2[\s\S]*Hết hạn chế/);
  assert.equal(await card('gb').count(), 0, 'acc bình thường gộp một dòng');
  await page.getByRole('button', { name: '1 acc bình thường' }).click();
  assert.equal(await card('gb').getAttribute('data-level'), 'ok');
  assert.match(await card('er').innerText(), /Chưa đủ số/);
  await shot(page, 'home-limits.png');
  await page.setViewportSize({ width: 640, height: 900 });
  assert.ok(await overflow(page) <= 0);
  await page.setViewportSize({ width: 1280, height: 1000 });

  await page.locator('[data-home=refused]').click();
  const dialog = page.locator('.rf-dialog');
  await dialog.locator('.rf-item').waitFor();
  const text = await dialog.innerText();
  assert.match(text, /Gậy <img src=x onerror=boom\(\)> thử/);
  assert.match(text, /3 nhóm từ chối[\s\S]*Bài vi phạm quy định nhóm/);
  assert.match(text, /Có link trong bài[\s\S]*Có số điện thoại/);
  await shot(page, 'refused.png', dialog);
  await dialog.locator('[data-rf=close]').click();

  // Từ danh sách Bài đăng cũng mở được đúng bài đó.
  await page.goto(base + '/#post/jobs');
  await page.locator(`[data-refused="${jobId}"]`).click();
  await dialog.locator('[data-rf=fix]').click();
  await page.waitForFunction(() => !document.querySelector('.rf-dialog').open && !document.querySelector('[data-refused]'));
  const job = await page.evaluate(id => PO.jobs.find(j => j.id === id), jobId);
  assert.equal(job.captions.gb, 'Bán gậy thử còn mới\nGiá {giá}');
  assert.equal(job.refused, '');
});
