'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { CatalogScheduler } = require('../src/catalog/scheduler');
const { deployCatalog, hashDirectory } = require('../src/catalog/deploy');
const { buildCatalog } = require('../src/catalog/model');
const { buildSite } = require('../src/catalog/build');

const minute = 60000;
const site = 'test-cues';
async function hosting(t) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-hosting-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const config = require('../firebase.json');
  const siteDir = path.join(cwd, config.hosting.public);
  await fs.mkdir(path.join(siteDir, 'p', '087'), { recursive: true });
  await fs.writeFile(path.join(cwd, 'firebase.json'), JSON.stringify(config));
  await fs.writeFile(path.join(cwd, '.firebaserc'), JSON.stringify({
    targets: { 'lc-cues': { hosting: { catalog: [site] } } },
  }));
  await fs.writeFile(path.join(siteDir, 'index.html'), 'Trang chủ');
  await fs.writeFile(path.join(siteDir, 'p', '087', 'index.html'), 'Mẫu');
  const calls = [];
  const execute = async (...args) => { calls.push(args); };
  return { cwd, siteDir, execute, calls, settings: { catalogSite: site } };
}

test('Firebase chỉ đăng target catalog, timeout 10 phút và bỏ qua nội dung không đổi', async t => {
  const ctx = await hosting(t);
  const { hosting: config } = require('../firebase.json');
  assert.equal(config.target, 'catalog');
  assert.equal(config.public, 'data/catalog-site');
  assert.deepEqual(config.headers.map(rule => [rule.source, rule.headers[0].key, rule.headers[0].value]), [
    ['/', 'Cache-Control', 'no-cache'], ['/p/**', 'Cache-Control', 'no-cache'],
    ['/@(style.css|browser.js)', 'Cache-Control', 'no-cache'],
    ['**/*.html', 'Cache-Control', 'no-cache'], ['/catalog.json', 'Cache-Control', 'no-cache'],
    ['/img/**', 'Cache-Control', 'public, max-age=31536000, immutable'],
  ]);
  const first = await deployCatalog(ctx);
  assert.equal(first.deployed, true);
  const [exe, args, options] = ctx.calls[0];
  assert.match([exe, ...args].join(' '), /firebase deploy --only hosting:catalog --non-interactive --project lc-cues$/);
  assert.equal(options.cwd, ctx.cwd);
  assert.equal(options.timeout, 10 * minute);
  assert.equal(options.windowsHide, true);
  ctx.settings.catalogLastHash = first.hash;
  ctx.settings.catalogLastSite = site;
  await fs.utimes(path.join(ctx.siteDir, 'index.html'), 101, 101);
  assert.equal((await deployCatalog(ctx)).deployed, false);
  assert.equal(ctx.calls.length, 1);
  const product = path.join(ctx.siteDir, 'p', '087', 'index.html');
  await fs.writeFile(product, 'Đã bán');
  const changed = await deployCatalog(ctx);
  assert.notEqual(changed.hash, first.hash);
  assert.equal(ctx.calls.length, 2);
  await fs.rename(product, product + '.bak');
  assert.notEqual(await hashDirectory(ctx.siteDir), changed.hash);
});

test('Không đăng nhầm site, sai thư mục hoặc dùng nội dung lỗi nhạy cảm của Firebase CLI', async t => {
  const ctx = await hosting(t);
  await assert.rejects(deployCatalog({ ...ctx, settings: { catalogSite: 'other' } }), /Target Hosting/);
  await assert.rejects(deployCatalog({ ...ctx, siteDir: path.join(ctx.siteDir, 'p') }), /Thư mục/);
  assert.deepEqual(ctx.calls, []);
  await assert.rejects(deployCatalog({ ...ctx, execute: () => { throw new Error('dữ liệu riêng'); } }),
    e => /Firebase CLI/.test(e.message) && !e.message.includes('dữ liệu riêng'));
  await assert.rejects(deployCatalog({ ...ctx, execute: () => { throw { killed: true }; } }), /10 phút/);
});

function fixture(t, overrides = {}, enabled = true) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1800000000000 });
  const x = new DatabaseSync(':memory:');
  x.exec(`CREATE TABLE items (id TEXT, name TEXT, status TEXT, stt INTEGER, price REAL, cost REAL, updatedAt INTEGER);
    CREATE TABLE itemdir (itemId TEXT, dir TEXT);
    CREATE TABLE drivedirs (dir TEXT, name TEXT, photos TEXT, mtime INTEGER);
    CREATE TABLE pjob (itemId TEXT, active INTEGER, archivedAt INTEGER, updatedAt INTEGER);
    INSERT INTO items VALUES('a','Ngọn mẫu','Còn hàng',87,10500000,123456789,1);
    INSERT INTO itemdir VALUES('a','Kho');
    INSERT INTO drivedirs VALUES('Kho','Kho','["a.jpg"]',1);`);
  const settings = { catalogOn: enabled, catalogDelayMin: 10, catalogSite: site, catalogDb: 'db',
    notionToken: 'khóa giả', catalogLastError: '', catalogLastDeploy: 0 };
  const db = { db: x, getSettings: () => ({ ...settings }), saveSettings: update => Object.assign(settings, update) };
  const calls = [];
  const scheduler = new CatalogScheduler({
    db,
    ensure: async () => calls.push('ensure'),
    fetchRows: async () => { calls.push('fetch'); return []; },
    model: data => {
      calls.push('model');
      assert.equal(data.items[0].updatedAt, undefined);
      return { products: [], sold: [], skipped: [{ itemId: 'a', reason: 'Chưa có dòng Catalog' }] };
    },
    build: async input => {
      calls.push('build');
      assert.equal(input.items[0].cost, 123456789);
      return { siteDir: 'site', skipped: [{ code: 'K01', reason: 'Ảnh hỏng' }] };
    },
    deploy: async () => { calls.push('deploy'); return { hash: 'sha', deployed: true }; },
    ...overrides,
  });
  t.after(() => { scheduler.stop(); x.close(); });
  scheduler.start();
  return { settings, calls, x, scheduler, tick: ms => t.mock.timers.tick(ms) };
}

test('Tắt tự động không chạy nền nhưng nút bấm tay vẫn chạy đủ quy trình và không chạy chồng', async t => {
  const { scheduler, calls, tick, settings } = fixture(t, {}, false);
  scheduler.poke('drive');
  tick(60 * minute);
  assert.deepEqual(calls, []);
  const run = scheduler.run();
  assert.equal(scheduler.run(), run);
  await run;
  assert.deepEqual(calls, ['ensure', 'fetch', 'model', 'build', 'deploy']);
  assert.equal(settings.catalogLastDeploy, Date.now());
  assert.equal(settings.catalogLastHash, 'sha');
  assert.equal(settings.catalogLastSite, site);
  assert.throws(() => scheduler.run(), e => e.http === 429);
  const status = scheduler.status();
  assert.equal(status.skipped.length, 2);
  assert.equal(status.skipped[0].name, 'Ngọn mẫu');
  assert.doesNotMatch(JSON.stringify(status), /123456789|khóa giả/);
  assert.equal(status.nextAt, 0);
});

test('Gom thay đổi Kho, Drive và pjob, quét lại dữ liệu y như cũ không dời lịch vô tận', async t => {
  const { scheduler, calls, tick, x } = fixture(t);
  scheduler.poke('notion');
  scheduler.poke('drive');
  tick(5 * minute);
  x.exec("INSERT INTO pjob VALUES('a',1,0,1)");
  await Promise.resolve();
  const deadline = Date.now() + 10 * minute;
  assert.equal(scheduler.status().nextAt, deadline);
  for (let i = 0; i < 9; i++) {
    tick(minute);
    x.exec('UPDATE items SET updatedAt = updatedAt + 1');
    scheduler.poke('notion');
    scheduler.poke('drive');
  }
  assert.equal(scheduler.status().nextAt, deadline);
  assert.deepEqual(calls, []);
  tick(minute);
  await scheduler.running;
  assert.equal(calls.at(-1), 'deploy');
  x.exec('UPDATE drivedirs SET mtime = 2');
  scheduler.poke('drive');
  tick(minute);
  x.exec("UPDATE items SET status='Đã bán'");
  await Promise.resolve();
  assert.equal(scheduler.status().nextAt, Date.now() + 10 * minute);
  tick(minute);
  x.exec("UPDATE pjob SET active=0");
  await Promise.resolve();
  assert.equal(scheduler.status().nextAt, Date.now() + 10 * minute);
});

test('Mỗi 30 phút đọc lại Catalog sau khoảng chờ, giữ mốc deploy khi web không đổi', async t => {
  const { scheduler, calls, tick, settings } = fixture(t, { deploy: async () => ({ deployed: false }) });
  settings.catalogLastDeploy = Date.now() - 20 * minute;
  const last = settings.catalogLastDeploy;
  tick(10 * minute);
  await scheduler.running;
  tick(20 * minute);
  assert.equal(scheduler.status().nextAt, Date.now() + 10 * minute);
  tick(10 * minute);
  await scheduler.running;
  assert.equal(calls.filter(c => c === 'fetch').length, 2);
  assert.equal(scheduler.status().result, 'unchanged');
  assert.equal(settings.catalogLastDeploy, last);
  assert.equal(scheduler.status().lastCheck, Date.now());
  assert.equal(scheduler.status().warningAt, 0);
});

test('Cảnh báo khi thay đổi chờ đăng đủ 24 giờ, giữ mốc qua lỗi và gỡ khi nội dung trở về bản đang đăng', async t => {
  const host = await hosting(t);
  let failed = false;
  const { scheduler, tick, settings } = fixture(t, {
    build: async () => ({ siteDir: host.siteDir, skipped: [] }),
    deploy: args => deployCatalog({ ...args, cwd: host.cwd, execute: async () => {
      if (failed) throw new Error('Firebase giả lập');
    } }),
  }, false);
  await scheduler.run();
  const last = settings.catalogLastDeploy;
  tick(10 * minute);
  const file = path.join(host.siteDir, 'index.html');
  const original = await fs.readFile(file);
  await fs.writeFile(file, 'Mẫu đã đổi');
  failed = true;
  await scheduler.run();
  const since = Date.now();
  const deadline = since + 24 * 60 * minute;
  assert.deepEqual(settings.catalogPending, { site, since });
  assert.equal(scheduler.status().warningAt, deadline);
  assert.equal(scheduler.status().lastCheck, last);
  tick(deadline - since - 1);
  await scheduler.run();
  assert.equal(scheduler.status().overdue, false);
  assert.equal(scheduler.status().warningAt, deadline);
  tick(1);
  assert.equal(scheduler.status().overdue, true);
  const restarted = new CatalogScheduler({ db: scheduler.db });
  assert.equal(restarted.status().overdue, true);
  settings.catalogSite = 'khac';
  assert.equal(restarted.status().overdue, false);
  settings.catalogSite = site;
  await fs.writeFile(file, original);
  await scheduler.run();
  assert.equal(scheduler.status().result, 'unchanged');
  assert.equal(scheduler.status().overdue, false);
  assert.equal(settings.catalogPending, null);
  assert.equal(settings.catalogLastDeploy, last);
});

test('Lỗi không làm mất lần đăng thành công, không lộ khóa, đúng 30 phút mới thử lại', async t => {
  let attempts = 0;
  const { scheduler, tick, settings } = fixture(t, { deploy: async ({ onChange }) => {
    onChange();
    if (++attempts === 1) throw new Error('khóa giả');
    return { deployed: true, hash: 'mới' };
  } });
  settings.catalogLastHash = 'cũ';
  await scheduler.run();
  assert.equal(settings.catalogLastHash, 'cũ');
  assert.match(settings.catalogLastError, /Firebase/);
  assert.doesNotMatch(settings.catalogLastError, /khóa giả/);
  assert.equal(scheduler.status().nextAt, Date.now() + 30 * minute);
  tick(29 * minute);
  scheduler.poke('photo');
  assert.equal(attempts, 1);
  tick(minute);
  await scheduler.running;
  assert.equal(attempts, 2);
  assert.equal(settings.catalogLastError, '');
  assert.equal(settings.catalogLastHash, 'mới');
  assert.equal(settings.catalogPending, null);
});

test('Radar hiện tên cột Catalog bị đổi và giữ bản đã đăng', async t => {
  const { scheduler, calls, settings } = fixture(t, { fetchRows: async () => {
    require('../src/match').requireNotionColumns({ 'Ren mới': { type: 'select' } }, { Ren: 'select' }, 'Catalog');
  } }, false);
  settings.catalogLastDeploy = Date.now() - 10 * minute;
  settings.catalogLastHash = 'đang chạy';
  await scheduler.run();
  assert.match(scheduler.status().lastError, /Catalog thiếu cột Ren/);
  assert.deepEqual(calls, ['ensure']);
  assert.equal(settings.catalogLastHash, 'đang chạy');
  assert.equal(scheduler.status().warningAt, 0);
});

test('Tắt tự động trong khi chờ Notion ngăn bước ghi tiếp, không có lượt chạy ngầm mới', async t => {
  let resume;
  const { scheduler, tick, calls, settings } = fixture(t, {
    ensure: () => new Promise(resolve => { resume = resolve; }),
  });
  tick(10 * minute);
  assert.equal(scheduler.status().running, true);
  const old = { ...settings };
  settings.catalogOn = false;
  scheduler.configure(old);
  resume();
  await scheduler.running;
  tick(90 * minute);
  assert.deepEqual(calls, []);
  assert.equal(scheduler.status().nextAt, 0);
});

test('Ghép Kho, tạo WebP, đăng thử rồi quét lại Kho không làm đổi web nếu chỉ đổi giờ đồng bộ', async t => {
  const host = await hosting(t);
  const drive = path.join(host.cwd, 'drive');
  await fs.mkdir(path.join(drive, 'Kho'), { recursive: true });
  await require('sharp')({ create: { width: 300, height: 180, channels: 3, background: '#aaa' } })
    .jpeg().toFile(path.join(drive, 'Kho', 'a.jpg'));
  const row = { itemId: 'a', visible: true, name: 'Mẫu', type: 'Ngọn', brand: 'A', condition: 95,
    joint: 'Radial', price: 10500000, updatedAt: 1700000000000 };
  const { scheduler, tick, settings, x } = fixture(t, {
    dataDir: path.join(host.cwd, 'data'), fetchRows: async () => [row], model: buildCatalog, build: buildSite,
    deploy: args => deployCatalog({ ...args, cwd: host.cwd, execute: host.execute }),
  }, false);
  settings.driveRoot = drive;
  // Giá web tính từ Catalog trùng giá thu của một món khác trong Kho.
  x.exec("INSERT INTO items VALUES('b','Mẫu B','Còn hàng',88,NULL,11600000,1)");
  await scheduler.run();
  assert.equal(scheduler.status().result, 'deployed', settings.catalogLastError);
  const originalHash = settings.catalogLastHash;
  const read = async () => JSON.parse(await fs.readFile(path.join(host.siteDir, 'catalog.json'), 'utf8'));
  assert.equal((await read()).products[0].webPrice, 11600000);
  tick(10 * minute);
  x.exec('UPDATE items SET updatedAt = 1800000600000');
  await scheduler.run();
  assert.equal(scheduler.status().result, 'unchanged');
  assert.equal(settings.catalogLastHash, originalHash);
  assert.equal(host.calls.length, 1);
  x.exec("UPDATE items SET status = 'Đã bán'");
  await scheduler.run();
  assert.equal(host.calls.length, 2);
  assert.notEqual(settings.catalogLastHash, originalHash);
  assert.equal(Object.hasOwn((await read()).sold[0], 'webPrice'), false);
  tick(10 * minute);
  row.description = '123456789';
  await scheduler.run();
  assert.match(settings.catalogLastError, /đã chặn/i);
  assert.equal(host.calls.length, 2);
  assert.equal(scheduler.status().nextAt, 0);
});

test('API Catalog dùng cấu hình riêng và không làm dừng Radar khi chưa kết nối Notion', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-catalog-api-'));
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const setup = `
    const { DB } = require('./src/db');
    const temp = new DB();
    temp.saveSettings({ driveRoot: '', notionToken: '', postAuto: false, aiOn: false });
    temp.db.close();
    require('./server').server.once('listening', () => process.send('ready'));
  `;
  const child = spawn(process.execPath, ['-e', setup], {
    cwd: path.resolve(__dirname, '..'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, LCR_TEST: '1', LCR_NO_OPEN: '1', LCR_DATA_DIR: dir, LCR_DB: '', PORT: String(port) },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  async function api(route, data) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/' + route, data && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const initial = await api('catalog/status');
  assert.equal(initial.enabled, false);
  assert.equal(initial.site, 'lccues');
  const saved = await api('settings', { catalogSite: site, catalogOn: true, catalogLastDeploy: 99, catalogLastHash: 'sai',
    catalogPending: { site, since: 99 }, catalogLastCheck: { site, at: 99 } });
  assert.equal(saved.catalogLastDeploy, 0);
  assert.equal(saved.catalogLastHash, '');
  assert.equal(saved.catalogPending, null);
  assert.equal(saved.catalogLastCheck, null);
  assert.equal(saved.catalogDelayMin, 10);
  const pending = await api('catalog/status');
  assert.ok(pending.nextAt > Date.now());
  assert.equal(pending.site, site);
  await api('settings', { catalogOn: false });
  await api('catalog/run', {});
  const failed = await api('catalog/status');
  assert.match(failed.lastError, /Notion/);
  assert.equal(failed.nextAt, 0);
  assert.equal((await api('health')).ok, true);
});
