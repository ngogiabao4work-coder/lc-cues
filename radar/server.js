'use strict';
/* LC Radar – máy chủ nhỏ chạy trên máy em. Mở http://localhost:5177 để dùng. Chỉ máy em truy cập được (127.0.0.1). */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { DB, DATA_DIR } = require('./src/db');
const watermark = require('./src/watermark');
const storyStore = require('./src/story-store');
const { ScannerPool, cleanAccounts } = require('./src/pool');
const { Viewer } = require('./src/viewer');
const { startAIWorker, testProviders, ask } = require('./src/ai');

const PORT = Number(process.env.PORT || 5177);
const server = http.createServer();
server.on('error', async e => {
  if (e.code !== 'EADDRINUSE') { console.error(e); process.exit(1); }
  if (await require('./scripts/mo-neu-dang-chay').running()) {
    console.log('LC Radar đang chạy. Mở lại giao diện hiện tại.');
    openRadar();
    process.exit(0);
  }
  console.error('Cổng ' + PORT + ' đang bận. Không đóng ứng dụng đang chạy.');
  process.exit(1);
});

function openRadar() {
  if (!process.env.LCR_NO_OPEN && !process.env.LCR_HEADLESS && process.platform === 'win32') {
    require('child_process').exec('start "" http://localhost:' + PORT);
  }
}

// Chạy từ biểu tượng hoặc dòng lệnh phải giữ được cổng trước khi mở và nâng cấp DB.
// Khi được require, các công cụ thử cần db và scanner ngay trong cùng lượt gọi.
if (require.main === module) {
  server.once('listening', () => initializeRadar().start());
} else {
  const { db, scanner, start } = initializeRadar();
  module.exports = { server, db, scanner };
  server.once('listening', start);
}
server.listen(PORT, '127.0.0.1');

function initializeRadar() {
const db = new DB(process.env.LCR_DB || undefined);
const scanner = new ScannerPool(db);
const { PostEngine, PostStore, readXlsx, spin, spinCount, capIssues, firstDelay, MEDIA_DIR, SHOT_DIR } = require('./src/poster');
const { publicationReport, notionPostingDates, itemStats } = require('./src/post-report');
const poster = new PostEngine(db, { recover: false });
require('./src/toast').enable();   // chỉ app thật mới hiện thông báo trên máy
const { DriveLink, drivePhotoFile, postFolderPhotos } = require('./src/drive');
const { readCaptionNote } = require('./src/caption-note');
const { DRAFT_ACCOUNTS, makeCaptionDraft, draftForWaitingItem } = require('./src/caption-draft');
const PriceSync = require('./src/price-sync');
const tong = require('./src/tong');
const tongKit = require('./src/tong-kit');
const photoLook = require('./src/photo-look');

// Giữ các lý do đã lưu ở bản cũ. Nút Ẩn chỉ đổi cách hiển thị, không tắt bài.
const WAIT_LATER_REASONS = ['Ẩn', 'Giá thấp', 'Chờ chụp lại', 'Chờ ghép bộ'];
function waitLater(s, jobs, persist = false) {
  if (s.postWaitLater && typeof s.postWaitLater === 'object' && !Array.isArray(s.postWaitLater)) return s.postWaitLater;
  const active = new Set(jobs.filter(j => j.active && j.status !== 'daban').map(j => j.itemId)), now = Date.now(), out = {};
  for (const id of s.postWaitHide || []) if (!active.has(String(id))) out[String(id)] = { reason: 'Chờ chụp lại', at: now };
  if (persist) db.saveSettings({ postWaitLater: out, postWaitHide: [] });   // GET không ghi (đổi phiên bản dữ liệu); chuyển một lần lúc mở app
  return out;
}
const drive = new DriveLink(db);      // v3.7: thư mục ảnh gậy trên Drive ↔ Notion
/* v4.3.21: dọn 1 lần caption có câu mô tả ngoại hình kiểu AI → soạn lại bản gọn theo kho, giữ dòng tình trạng em đã điền.
   Bản cũ lưu trong cài đặt captionCleanBackup để lấy lại nếu cần. */
try {
  const cur = db.getSettings();
  if (!cur.captionCleanV1) {
    const { FLUFF } = require('./src/caption-draft');
    const backup = {}, rows = db.db.prepare('SELECT id, title, itemId, kind, price, captions FROM pjob').all();
    for (const j of rows) {
      let caps = {}; try { caps = JSON.parse(j.captions || '{}'); } catch { continue; }
      if (!Object.values(caps).some(t => FLUFF.test(String(t || '')))) continue;
      const it = j.itemId ? db.db.prepare('SELECT id, name, price, status FROM items WHERE id = ?').get(j.itemId) : null;
      const draft = makeCaptionDraft({ id: it?.id || 'x', status: 'Còn hàng', name: it?.name || j.title, price: Number(it?.price || j.price) || 0 });
      const next = {};
      for (const [acc, old] of Object.entries(caps)) {
        let txt = draft.captions[acc] || ''; if (!String(old || '').trim()) { next[acc] = old; continue; }
        const cond = String(old).split('\n').find(l => /^\s*(cond|tình trạng|tt)\s*[:：]/i.test(l) && l.replace(/^[^:：]*[:：]/, '').trim());
        if (cond && /^(Cond:|Tình trạng:)$/m.test(txt)) txt = txt.replace(/^(Cond:|Tình trạng:)$/m, cond.trim());
        else if (cond) txt = txt.split('\n').map((l, i) => i === 0 ? l + '\n' + cond.trim() : l).join('\n');
        next[acc] = txt;
      }
      backup[j.id] = caps;
      db.db.prepare('UPDATE pjob SET captions = ? WHERE id = ?').run(JSON.stringify(next), j.id);
    }
    db.saveSettings({ captionCleanV1: Date.now(), captionCleanBackup: backup });
    if (Object.keys(backup).length) db.log('info', `✂️ Dọn caption mô tả thừa cho ${Object.keys(backup).length} món (giữ dòng tình trạng em điền)`);
  }
} catch (e) { console.error('[LC Radar] dọn caption', e.message); }
const { SalesStore } = require('./src/sales');
const orderFinance = require('./src/order-finance');
const { InventorySync } = require('./src/inventory-sync');
const { SaleCheck } = require('./src/sale-check');
const { Reopened } = require('./src/reopened');
const { notionId } = require('./src/match');
const sales = new SalesStore(db, drive);
const { calendarDays } = require('./src/calendar-days');
const { stateReader } = require('./src/post-state');
const autoReview = require('./src/auto-review');
const { loadChanged } = require('./src/up-advice');
const upBlock = require('./src/up-block');
const accHealth = require('./src/acc-health');
const groupPool = require('./src/group-pool');
const postProbe = require('./src/post-probe');
const postLevels = require('./src/post-levels');
const postRefused = require('./src/post-refused');
const postExpire = require('./src/post-expire');
const jobPhotos = require('./src/job-photos');
const { closeSold } = require('./src/job-close');
const { ViewRevisions, serverTiming, whenQuiet } = require('./src/perf');
const revisions = new ViewRevisions(db.db);
const meter = require('./src/lag').lagMeter();
meter.observe(db.db);
const timing = serverTiming((level, msg) => db.log(level, msg),meter);
db.timed = timing.timed;
const marketReader = require('./src/market-reader').marketReader(db,revisions,{meter});
const liveView = () => JSON.stringify(Object.entries(poster.runners).map(([id, r]) =>
  [id, !!r.ctx, !!r.winShown, r.busy,
    r.restUntil ? [r.restUntil, r.phase.replace(/^Nghỉ [0-9]+ phút /, '')] : r.phase,
    r.cur, r.queue.filter(q => q.kind !== 'maint').length]));
poster.store.dirSold = id => drive.dirSold(id);
poster.store.salesStockIssue = id => sales.activeOrder(id) ? 'Món đã chốt trên LC Radar' : sales.hold(id) ? 'Món đang được giữ cọc' : '';
db.itemUnavailable = id => !!poster.store.salesStockIssue(id) || drive.dirSold(id);
const inventory = new InventorySync(db, drive, { sales, afterUndo(order) {
  if (order.recordKey) inventory.refreshDrive(false);
  poster.markReplan();
}, afterNotion() {
  if (closeSold(poster.store, db).length) poster.markReplan();
  queueSaleCheck();
}, afterDrive(fromWatcher) {
  revisions.observeDrive();
  db.invalidateItemCache();
  for (const j of poster.store.jobs()) {
    if (!j.itemId || j.status === 'daban' || !drive.dirSold(j.itemId) || sales.activeOrder(j.itemId)?.recordKey) continue;
    poster.store.setSold(j.id, true);
    db.log('info', `Đăng bài: "${j.title}" – thư mục ảnh đã chuyển sang Đã Bán → ngừng đăng`);
  }
  queueSaleCheck();
} });
const saleCheck = new SaleCheck({ db, inventory });
let checkingSales = false, recheckSales = false;
function queueSaleCheck(force = false) {
  if (shuttingDown) return;
  if (checkingSales) { recheckSales ||= force; return; }
  checkingSales = true;
  setImmediate(async () => {
    try {
      if (shuttingDown) return;
      if (force) {
        inventory.refreshDrive(false);
        await inventory.refreshNotion({ manual: false });
      }
      if (!shuttingDown) await saleCheck.refresh({ force });
    } catch { if (!shuttingDown) db.log('warn', 'Kiểm tra Đã bán chưa hoàn tất. Bấm Kiểm lại để thử lại.'); }
    finally {
      checkingSales = false;
      if (recheckSales) { recheckSales = false; queueSaleCheck(true); }
    }
  });
}
/* v3.7: ghi "Ngày đăng" lên Notion cho món vừa có bài lên trong ngày (mỗi món 1 lần / ngày) */
try { db.db.exec(`ALTER TABLE items ADD COLUMN notionPosted TEXT DEFAULT ''`); } catch { }
let notionWriteErr = '', notionDateBusy = false;
async function notionPostedSync() {
  const st = db.getSettings(), scope = inventory.writableScope(st);
  if (!scope || inventory.pull || notionDateBusy) return 0;
  notionDateBusy = true;
  try {
    const { dayKey } = require('./src/poster');
    const targets = notionPostingDates(db.db, Date.now() - 36 * 3600e3);
    const last = db.db.prepare('SELECT notionPosted FROM items WHERE id = ?');
    const record = db.db.prepare('UPDATE items SET notionPosted = ? WHERE id = ?');
    let written = 0;
    for (const { id, at } of targets) {
      const day = dayKey(at), current = db.getSettings();
      if (current.notionToken !== st.notionToken || inventory.writableScope(current) !== scope) break;
      if (last.get(id)?.notionPosted === day) continue;
      try {
        await require('./src/match').notionSetDate(st.notionToken, id, 'Ngày đăng', day);
        record.run(day, id);
        written++;
        notionWriteErr = '';
      } catch (e) {
        if (notionWriteErr !== e.message) db.log('warn', 'Ghi "Ngày đăng" lên Notion lỗi: ' + e.message);
        notionWriteErr = e.message;
        if (e.status === 429) break;
      }
    }
    return written;
  } finally { notionDateBusy = false; }
}
setInterval(() => notionPostedSync().catch(() => { }), 15 * 60e3).unref();
// v1.7.2: số liệu tổng (đếm cả kho) tính lại tối đa 10 giây/lần thay vì mỗi 2,5 giây → giao diện đỡ lag khi đang quét
let _cnt = null, _cntT = 0;
const { StockSplit } = require('./src/stock-split');
const { ItemRemover } = require('./src/item-remove');   // v4.3: xoá món ở Chờ lên bài (đã bán → Notion + Drive)
const remover = new ItemRemover({ db, drive, poster, inventory, sales, saleCheck, split: new StockSplit({ db, sales, inventory }) });
inventory.saleWorkflow = remover;
const reopened = saleCheck.reopened = new Reopened({ db, sales, inventory, poster });
const consign = new (require('./src/consign').Consign)({poster,drive,mediaDir:MEDIA_DIR,dataDir:DATA_DIR});
const consignPages = consign.pages = inventory.consignPages = new (require('./src/consign-notion').ConsignPages)({ db, inventory, consign });
const consignRemover = new (require('./src/consign-remove').ConsignRemover)(consign);
for (const table of ['kg_item','item_entry','item_price_log','item_sold_local']) {
  for (const op of ['INSERT','UPDATE','DELETE']) db.db.exec(`CREATE TEMP TRIGGER insight_${table}_${op}
    AFTER ${op} ON main.${table} BEGIN SELECT lcr_view_changed('insightVer'); END`);
}
try { poster.store.migrateUps(); } catch (e) { db.log('warn', 'Lịch up: ' + e.message); }
try { waitLater(db.getSettings(), poster.store.jobs().filter(j => j.itemId), true); } catch (e) { db.log('warn', 'Chuyển danh sách Ẩn sang Để sau lỗi: ' + e.message); }
const { DriveImport } = require('./src/drive-import');
inventory.driveImport = new DriveImport(inventory);
const { DriveSold } = require('./src/drive-sold');
inventory.driveSold = new DriveSold(inventory);
const importStatus = () => ({...inventory.driveImport.view(), sold:inventory.driveSold.view()});
const web = require('./src/web/routes').createWeb({ db, inventory, dataDir:DATA_DIR, remover, consign, runSaleSync });
const storyPlanner = require('./src/story-planner')(db, inventory, DATA_DIR);
function runSaleSync() {
  setImmediate(() => { if (!shuttingDown) void inventory.pulse().catch(() => db.log('warn', 'Chưa đồng bộ được đơn bán. Kiểm tra lại trong Điều khiển.')); });
}
function countsCached() {
  if (_cnt && Date.now() - _cntT <= 120000) return _cnt; // 14/12: đếm cả bảng posts mất ~100 ms, chỉ là số tham khảo → 2 phút/lần
  _cnt = db.counts();
  try {
    const filters = filterFrom(new URL('http://lc/api/posts?days=3&intents=MUA&region=HCM&link=1&status=new'));
    _cnt.rdNew = db.query({...filters,limit:0}).total;
  } catch { _cnt.rdNew = 0; }
  _cntT = Date.now();
  return _cnt;
}
const viewer = new Viewer(db);
const messFeed = require('./src/mess-feed').createFeed({ db, poster, dataDir: DATA_DIR });
const ai = startAIWorker(db, revisions);
poster.askAI = (message, read) => ask(db.getSettings(), message, read, ai);
const poolReport = () => ({ ...groupPool.report(poster.store), ai: { ready: ['geminiKey', 'groqKey', 'openrouterKey'].some(k => db.getSettings()[k]) } });
const { backup, lastBackup, scheduleBackup, BACKUP_DIR } = require('./src/backup');
const { weeklyBackup, folder } = require('./src/weekly-backup');
const copyWeekly = weeklyBackup(db);
const storeBackup = () => {
  const result = timing.timed('backup', () => backup(db));
  copyWeekly(path.join(BACKUP_DIR,result.file)).catch(()=>{});
  return result;
};
/* v3.8: tắt app êm – dừng quét, đóng mọi Chrome (quét + đăng + xem), ghi hết WAL rồi đóng DB */
let shuttingDown = false;
async function shutdown(code = 0) {   // v4.3.34: code 75 = khởi động lại (file .bat tự chạy lại)
  if (shuttingDown) return; shuttingDown = true;
  web.stop();
  inventory.stop();
  timing.close();
  // Chỉ giới hạn khâu dọn dẹp sau khi máy đăng đã rảnh hoặc bàn giao xong.
  setTimeout(() => process.exit(code), 15000).unref();
  try { scanner.stop(); } catch { }
  for (const sc of scanner.all()) { try { await sc.closeBrowser(); } catch { } }
  for (const r of Object.values(poster.runners || {})) { try { await r.close(); } catch { } }
  try { await viewer.close(); } catch { }
  try { server.close(); } catch { }
  try { await needs.close(); } catch { }
  try { await marketReader.close(); } catch { }
  try { db.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.db.close(); } catch { }
  process.exit(code);
}
const BOOT = Date.now(), APP_VERSION = require('./package.json').version;
// v5.32.8: không chờ đồng bộ cả Kho khi mở lại; mỗi lượt đăng tự hỏi Notion đúng món đó (src/fresh-item.js)
poster.freshItems = require('./src/fresh-item').createFreshCheck({ db });
const { createAppExit, sourceOf, recentExits } = require('./src/app-exit');
const selfUpdate = require('./src/self-update').createSelfUpdate({ radar: __dirname, dataDir: DATA_DIR, version: APP_VERSION, log: (level, msg) => db.log(level, msg) });
/* v5.32.9: ghi chương trình nào đã mở Radar (3 đời tiến trình cha) để tìm thứ tự mở lại app */
function logLauncher() {
  if (process.platform !== 'win32' || process.env.LCR_TEST) return;
  const ps = `$p=${Number(process.ppid)}; foreach($i in 1..4){ $x=Get-CimInstance Win32_Process -Filter "ProcessId=$p"; if(!$x){break}; "$($x.Name) [$($x.ProcessId)]: $($x.CommandLine)"; $p=$x.ParentProcessId }`;
  require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000, windowsHide: true }, (error, out) => {
    if (error || !out) return;
    try { exits.record('Nguồn mở app: ' + out.trim().split(/\r?\n/).map(l => l.slice(0, 160)).join(' ← ')); } catch { }
  });
}
const exits = createAppExit({ poster, db, shutdown, version: APP_VERSION });
const startWork = new Set(['/api/post/login', '/api/post/window',
  '/api/post/review/check', '/api/post/review/all']);
function handleExit(body, url, headers) {
  const source = sourceOf(url.pathname, headers, body);
  if (url.pathname === '/api/app/cancel-exit') return exits.cancel(body?.id, source);
  return exits.request(url.pathname === '/api/app/restart' ? 'restart' : 'quit', source);
}
function watchExit() {
  const flag = path.join(DATA_DIR, 'khoi-dong-lai.flag');
  // v5.36.0: cờ ghi lúc app đang tắt thì app vừa mở đã là bản mới – bỏ cờ, không khởi động lại thừa
  try { if (fs.statSync(flag).mtimeMs < BOOT) { fs.unlinkSync(flag); db.log('info', '[Vòng đời app] Bỏ cờ cập nhật cũ: app vừa mở đã là bản mới'); } } catch { }
  setInterval(() => {
    if (poster.draining || !fs.existsSync(flag)) return;
    try { fs.unlinkSync(flag); } catch { return; }
    exits.request('restart', 'Cờ cập nhật khoi-dong-lai.flag');
  }, 3000).unref();
  setInterval(exits.poll, 500).unref();
  setInterval(()=>{
    try { poster.recovery.poll(); }
    catch { db.log('warn','Chưa khôi phục được phiên đăng, kiểm tra lịch đăng'); }
  },1000).unref();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  if (process.platform === 'win32') signals.push('SIGBREAK');
  for (const sig of signals) {
    process.on(sig, () => exits.request('quit', 'Tín hiệu ' + sig));
  }
}
process.on('unhandledRejection', e => { try { fs.appendFileSync(path.join(DATA_DIR, 'loi-khoi-dong.txt'), '[' + new Date().toISOString() + '] unhandledRejection ' + ((e && e.stack) || e) + '\n'); } catch { } });

const MASK = '••••••••';
const KEYS = ['geminiKey', 'groqKey', 'openrouterKey', 'notionToken'];
const publicSettings = () => { const s = db.getSettings(); const o = { ...s, accounts: cleanAccounts(s.accounts) }; KEYS.forEach(k => { o[k] = s[k] ? MASK : ''; }); return o; };
const VERSION = require('./package.json').version; // giao diện so với số này để báo khi em quên mở lại app
const C = require('./src/core');

function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, maxBytes=50e6) {
  return new Promise((ok, bad) => {
    // v3.7.1: gom Buffer rồi mới đổi sang chữ (cộng chuỗi từng khúc làm vỡ chữ tiếng Việt nằm giữa 2 khúc); quá 50MB thì báo lỗi thay vì treo
    const parts = []; let n = 0, done = false;
    const fail = e => { if (!done) { done = true; bad(e); } };
    req.on('data', c => { if (done) return; n += c.length; if (n > maxBytes) { fail(Object.assign(new Error(maxBytes<50e6?'Logo tối đa 2 MB':'Dữ liệu gửi lên quá lớn (hơn 50MB)'), { http: 413 })); req.resume(); return; } parts.push(c); });
    req.on('end', () => { if (done) return; done = true; const d = Buffer.concat(parts).toString('utf8'); try { ok(d ? JSON.parse(d) : {}); } catch { bad(Object.assign(new Error('Dữ liệu gửi lên không phải JSON hợp lệ'), { http: 400 })); } });
    req.on('error', fail); req.on('aborted', () => fail(new Error('Kết nối bị ngắt giữa chừng')));
  });
}
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
/* v3.7.1: xuất CSV từng khúc 2000 dòng, nhường event loop giữa các khúc → đang quét mà bấm Export không làm đứng app */
const CSV_COLS = ['capturedAt', 'intent', 'confidence', 'product', 'brand', 'ptype', 'model', 'region', 'author', 'anon', 'groupName', 'status', 'note', 'link', 'linkHow', 'text'];
const VN_TIME = new Intl.DateTimeFormat('vi-VN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });   // giống toLocaleString('vi-VN') nhưng tạo 1 lần, nhanh hơn nhiều
const vnTime = t => { const d = new Date(t); return isNaN(d) ? '' : VN_TIME.format(d); };
async function streamCsv(res, rows) {
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="lc-radar-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.write('﻿' + CSV_COLS.join(',') + '\n');
  for (let i = 0; i < rows.length && !res.destroyed; i += 2000) {
    const part = rows.slice(i, i + 2000).map(r => CSV_COLS.map(c => csvCell(c === 'capturedAt' ? vnTime(r[c]) : r[c])).join(',')).join('\n');
    if (!res.write((i ? '\n' : '') + part)) await new Promise(ok => { const f = () => { res.off('drain', f); res.off('close', f); ok(); }; res.on('drain', f); res.on('close', f); });
    await new Promise(ok => setImmediate(ok));
  }
  res.end();
}
function filterFrom(u) {
  const g = k => u.searchParams.get(k);
  return {
    match:g('match')==='1', withMatch:g('withMatch')==='1', prioritizeMatches:g('prioritizeMatches')==='1',
    keywords: g('keywords') || '', q: g('q') || '', days: Number(g('days') ?? (g('status') === 'new' ? 3 : 0)),
    intents: (g('intents') || '').split(',').filter(Boolean),
    includeOwn: g('own') === '1', includeDup: g('dup') === '1', includeSkip: g('skip') === '1', includeDealer: g('dealer') === '1',
    status: g('status') || 'all', brand: g('brand') || '', ptype: g('ptype') || '', region: g('region') || '', noHN: g('nohn') === '1', needLink: g('link') === '1', review: g('review') || '', origin: g('origin') || '', sort: g('sort') || '', pick: (g('pick') || '').split(',').filter(Boolean),
    limit: Math.min(Number(g('limit') || 200), 5000), offset: Number(g('offset') || 0)
  };
}

function positiveId(value, label = 'Mã hồ sơ') {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw Object.assign(new Error(label + ' không hợp lệ'), { http: 400 });
  return n;
}

function postPhotoDir(itemId, job) {
  return job?.kind === 'kygui' ? job.srcDir || '' : drive.linkedDir(itemId);
}

function fillPhotos(id) {
  const job = poster.store.job(id);
  return jobPhotos.fill(poster.store, drive.root(), postPhotoDir(job?.itemId, job), id);
}

function jobCover(job) {
  return job.images?.[0] ? `/media/${job.id}/${encodeURIComponent(job.images[0])}` : '';
}

const newBuyerCount = () => db.db.prepare(`SELECT COUNT(*) n FROM pcmt WHERE buyer > 0 AND replied != 1 AND dismissedAt = 0 AND closedAt = 0 AND verified = 1`).get().n;

const driveThumbs = require('./src/drive-thumbs').createThumbs({dataDir:DATA_DIR,mediaDir:MEDIA_DIR});
const fbPreview=require('./src/fb-preview').createPreview({store:poster.store,mediaDir:MEDIA_DIR,dataDir:DATA_DIR,drive,thumbs:driveThumbs});
const dashboard = require('./src/dashboard').createDashboard({db, poster, inventory, scanner, saleCheck, webRequests:() => inbox.waiting()});
const needs = require('./src/needs-worker').customerNeeds(db, DATA_DIR);
const inbox = require('./src/showroom-inbox').createDesktopInbox(process.env, path.join(DATA_DIR, 'web-dist'));
const routes = {
  'GET /api/needs/summary': () => needs.run('summary'),
  'GET /api/needs/counts': () => needs.run('counts'),
  'POST /api/needs': body => needs.run(body.action,body),
  'GET /api/stock/margins': async () => {
    const report = await marketReader.read('insights',[{days:30,key:''}]);
    return require('./src/stock').margins(db.db, report.rows);
  },
  'GET /api/stock/import': importStatus,
  'POST /api/stock/import': async body => ({...await inventory.driveImport.act(body), sold:inventory.driveSold.view()}),
  'POST /api/stock/sold': async body => {
    await inventory.driveSold.act(body);
    runSaleSync();
    return importStatus();
  },
  'GET /api/home': (_, u) => dashboard(u.searchParams),
  'POST /api/perf/active': () => ({ ok:true }),
  'POST /api/perf/report': async body=>{
    const report=meter.snapshot(body?.ui);
    await fs.promises.writeFile(path.join(DATA_DIR,'lag-last.json'),JSON.stringify(report),{mode:0o600});
    return report;
  },
  'POST /api/post/fb-preview': b=>fbPreview.preview(b),
  'POST /api/post/fb-avatar': b=>fbPreview.avatar(b.acc,b.data??null),
  ...web.routes,
  'POST /api/web/inbox': inbox.handle,
  'GET /api/prices': () => {
    const driveView = drive.state();
    const photos = new Map(driveView.rows.map(r=>[r.id,r]));
    return web.prices.list().map(row => {
      const f = photos.get(row.id);
      if (f?.photos?.[0]) row.cover = '/drive-thumb?w=160&dir='+encodeURIComponent(f.dir)+'&f='+encodeURIComponent(f.photos[0]);
      return row;
    });
  },
  'GET /api/prices/item': (_,u) => web.prices.detail(u.searchParams.get('id') || ''),
  'POST /api/prices': b => {
    if (!b.expected) throw Object.assign(Error('Tải lại giá trước khi lưu'), {http:400});
    return web.prices.setItemPrices(b.id,b.prices,{expected:b.expected,resolve:b.resolve});
  },
  'GET /api/app/version': () => {
    const exit = exits.state();
    return { version: APP_VERSION, boot: BOOT, exit, recovery:poster.recovery.view(),
      restarting: exit.pending?.action === 'restart' ? (exit.busy ? 'cho' : 'ngay') : '' };
  },
  'GET /api/app/exit-log': () => ({ rows: recentExits(db) }),
  'GET /api/app/update': (b, u) => selfUpdate.check({ force: u.searchParams.get('force') === '1' }),
  'GET /api/app/kham': () => require('./src/doctor').runDoctor({ engine: poster, db, dataDir: DATA_DIR, version: APP_VERSION, drive, inventory }),
  'POST /api/app/update': b => {
    if (b?.control !== 'appUpdate') throw Object.assign(Error('Bấm Cập nhật trong giao diện Radar'), { http: 403 });
    return selfUpdate.update();
  },
  'POST /api/app/exit': handleExit,
  'POST /api/app/cancel-exit': handleExit,
  'POST /api/app/restart': handleExit,
  'POST /api/app/quit': handleExit,
  'POST /api/quit': handleExit,
  'GET /api/inventory/sync': () => inventory.status(),
  'GET /api/sales/finance': (_,u) => orderFinance.report(db.db,u.searchParams.get('filter') || 'all',Number(u.searchParams.get('offset'))),
  'POST /api/sales/finance': b => {
    const result = orderFinance.change(sales,b);
    if (b.action==='return') {
      db.invalidateItemCache();
      poster.markReplan();
      consign.queueBackup();
    }
    return result;
  },
  'POST /api/sales/return': b => {
    const order = sales.orderSync(positiveId(b.id,'Mã đơn'));
    if (b.confirm!==true || order.payment.revision!==b.revision || order.cancelledAt) {
      throw Object.assign(new Error('Kiểm tra lại đơn trước khi hoàn hàng.'),{http:409});
    }
    const lead = sales.lead(order.leadId);
    if (order.notionState==='sent') {
      sales.requestNotionUndo(lead.id,lead.revision,b.reason,inventory.writableScope());
      runSaleSync();
    } else {
      sales.cancelOrder(lead.id,lead.revision,b.reason,entry=>remover.photos.giveBack(entry));
      remover.photos.pushReturns();
      inventory.refreshDrive(false);
      poster.markReplan();
    }
    return sales.orderSync(order.id);
  },
  'GET /api/sales/check': (_, u) => ({ ...saleCheck.list(), checking:checkingSales,
    ...(u.searchParams.get('connect') === '1' ? { choices:saleCheck.availableItems() } : {}) }),
  'POST /api/sales/check/refresh': () => { queueSaleCheck(true); return { ok:true }; },
  'POST /api/sales/check/skip': b => saleCheck.skip(b),
  'POST /api/sales/reopened': async b => {
    const result = await reopened.answer(b);
    if (b.action === 'return') runSaleSync();
    return result;
  },
  'POST /api/sales/undo-notion': b => {
    if (b.confirm !== true) throw Object.assign(new Error('Xác nhận hoàn tác đơn trên Notion'), { http: 400 });
    return sales.requestNotionUndo(positiveId(b.id), positiveId(b.revision), b.reason, inventory.writableScope());
  },
  'POST /api/sales/notion-retry': b => { inventory.retryOrder(positiveId(b.id, 'Mã đơn')); return { ok: true }; },
  'GET /api/sales/record': (_, u) => remover.recordPreview(
    u.searchParams.get('itemId') || '', u.searchParams.has('leadId') ? positiveId(u.searchParams.get('leadId')) : 0
  ),
  'POST /api/sales/record': async b => {
    const leadId = b?.leadId ? positiveId(b.leadId) : 0;
    const order = remover.record(await remover.takeOne({ ...b, itemId: String(b?.itemId || '').trim(), leadId, revision: leadId ? positiveId(b.revision) : 0 }));
    runSaleSync();
    return order;
  },
  'POST /api/sales/record/retry': b => {
    const order = remover.retryRecord(positiveId(b?.id, 'Mã đơn'));
    runSaleSync();
    return order;
  },
  'GET /api/sales/order-sync': (_, u) => ({
    ...sales.orderSync(positiveId(u.searchParams.get('id'), 'Mã đơn')), notionReady: !!inventory.writableScope()
  }),
  /* ---------- v3.7 📁 Thư mục ảnh ↔ Notion ---------- */
  'GET /api/drive': () => drive.state(),
  'POST /api/drive/scan': () => { inventory.refreshDrive(); return drive.state(); },
  /* Trạng thái theo bài đang bật, số lượt theo link đã xác nhận. */
  'GET /api/post/waiting': async () => {
    const s = db.getSettings(), d = drive.state(), now = Date.now();
    const jobs = poster.store.jobs();
    const bundles = new Set();
    const jobsByItem = new Map();
    for (const job of jobs) {
      if (job.itemId && job.status !== 'daban') {
        if (!jobsByItem.has(job.itemId)) jobsByItem.set(job.itemId,[]);
        jobsByItem.get(job.itemId).push(job);
      }
      if (job.kind !== 'tong' || !Array.isArray(job.members) || job.members.some(m=>!m?.itemId) || poster.store.tongIssue(job)) continue;
      for (const member of job.members) bundles.add(member.itemId);
    }
    const later = waitLater(s, jobs);
    const captionAccounts = poster.store.settings().accs.filter(a => DRAFT_ACCOUNTS.includes(a.id));
    const target = captionAccounts.length;
    const waitDays = s.postWaitDays, day = 86400e3;
    const itemKey = "COALESCE(NULLIF(p.itemId, ''), j.itemId)";
    const livePosts = new Map(db.db.prepare(`SELECT ${itemKey} itemId,
      MAX(COALESCE(NULLIF(p.publishedAt, 0), NULLIF(p.confirmedAt, 0), p.postedAt)) t,
      COUNT(DISTINCT p.gid) g, COUNT(*) n, COALESCE(SUM(p.buyers), 0) b
      FROM ppost p LEFT JOIN pjob j ON j.id = p.jobId
      WHERE p.status = 'ok' AND p.link != '' AND ${itemKey} != ''
      GROUP BY ${itemKey}`).all().map(p => [p.itemId, p]));
    const out = [];
    for (const r of d.rows) {
      if (r.status === 'Đã bán' || r.status === 'Đã xoá' || r.sold || sales.activeOrder(r.id) || sales.hold(r.id)) continue;
      if (later[r.id]?.auto) continue;   // món vừa xử lý (xoá/ghi bán) – chờ đồng bộ
      const js = jobsByItem.get(r.id) || [];
      const act = js.filter(j => j.active);
      const p = livePosts.get(r.id), liveAt = p?.t || 0;
      const days = liveAt ? Math.max(0, Math.floor((now - liveAt) / day)) : null;
      const hasActive = act.length > 0 || bundles.has(r.id);
      const live = hasActive && liveAt > 0 && days < waitDays;
      let reason = 'ok', why = 'Có bài đã lên';
      if (!hasActive) { reason = 'moi'; why = js.length ? 'Bài đang tắt' : 'Chưa có bài'; }
      else if (!live) { reason = 'lau'; why = liveAt ? `${days} ngày chưa đăng` : 'Có bài nhưng chưa đăng lần nào'; }
      const itemJobs = js.map(j => ({ id: j.id, title: j.title, active: !!j.active, cover: jobCover(j),
        caps: captionAccounts.filter(a => String(j.captions?.[a.id] || '').trim()).length, imgs: (j.images || []).length }));
      const savedCaps = Math.max(0, ...itemJobs.map(j => j.caps));
      out.push({ ...r, photos: r.photos.slice(0, 12), nPhotos: r.photos.length, reason, why, live, liveAt, later: later[r.id] || null, lastAt: liveAt, posted: p?.n || 0, groups: p?.g || 0, buyers: p?.b || 0, hasActive, inBundle:bundles.has(r.id),
        jobs: itemJobs, savedCaps, captionMissing: target - savedCaps });
    }
    const drafts = out.filter(r => !r.later && (r.captionMissing || r.jobs.some(j => j.caps < target)));
    await Promise.all(drafts.map(async r => { r.draft = await draftForWaitingItem(d.root, r); }));
    const unlinked = d.orphans.map(f => {
      const draft = makeCaptionDraft(f);
      const captions = captionAccounts.map(a => ({ name: a.name, syntax: draft.captions[a.id], plain: spin(PriceSync.fillPrice(draft.captions[a.id], f.price).text, () => 0) }));
      return { name: f.name, dir: f.dir, photos: f.photos.slice(0, 4), nPhotos: f.photos.length, captions };
    });
    const ord = { moi: 0, lau: 1, ok: 2 };
    out.sort((a, b) => (!!a.later - !!b.later) || (ord[a.reason] - ord[b.reason]) || ((b.price || 0) - (a.price || 0)));
    // Mỗi món xuất hiện một lần. Caption thiếu là việc cần làm ngay trên thẻ.
    const filters = { can: [], posted: [], later: [] };
    for (const row of out) {
      if (row.later) { filters.later.push(row.id); continue; }
      filters[row.hasActive ? 'posted' : 'can'].push(row.id);
    }
    return { rows: out, filters, unlinked, captionTarget: target, warns: d.warns, dirs: d.dirs, root: d.root, scannedAt: d.scannedAt, err: d.err, waitDays: s.postWaitDays, deadGroups: s.postDeadGroups };
  },
  'GET /api/post/waiting/remove': (_, u) => remover.preview(String(u.searchParams.get('itemId') || ''), { complete:u.searchParams.get('complete') === '1' }),
  'POST /api/post/waiting/remove': b => remover.remove(b),
  'POST /api/post/waiting/later': b => {
    const id = String(b.itemId || '');
    if (!id || !db.db.prepare('SELECT 1 FROM items WHERE id=?').get(id)) throw Object.assign(new Error('Không tìm thấy món'), { http: 400 });
    const s = db.getSettings(), jobs = poster.store.jobs().filter(j => j.itemId), later = { ...waitLater(s, jobs) };
    if (later[id]?.auto) throw Object.assign(new Error('Món đang đồng bộ. Thử lại sau.'), { http: 409 });
    if (b.back) delete later[id];
    else {
      const reason = String(b.reason || 'Ẩn');
      if (!WAIT_LATER_REASONS.includes(reason)) throw Object.assign(new Error('Lý do ẩn không hợp lệ'), { http: 400 });
      later[id] = { reason, at: Date.now() };
    }
    db.saveSettings({ postWaitLater: later });
    return { ok: true };
  },
  'GET /api/consign': async () => {
    if(!consign.scanned || Date.now()-consign.scanned>60000) await consign.sync();
    return consign.view();
  },
  'POST /api/consign/sync': async () => {
    await consign.sync();
    await consign.saveBackup();
    return consign.view();
  },
  'POST /api/consign/change': b => consign.change(b),
  'POST /api/consign/create': b => consign.create(b.id),
  'GET /api/consign/remove': (_, u) => consignRemover.preview(Number(u.searchParams.get('id'))),
  'POST /api/consign/remove': b => consignRemover.remove(b),
  /* v4.3.17: sắp xếp lại thư mục Drive (xem trước → làm → hoàn tác) */
  'GET /api/drive/reorg': () => { const p = drive.reorgPlan(); const noStt = !db.db.prepare('SELECT 1 FROM items WHERE stt > 0 LIMIT 1').get();
    return { ops: p.ops, notes: p.notes, noStt, logs: drive.reorgLogs(DATA_DIR).slice(0, 5) }; },
  'POST /api/drive/reorg': () => { if (!db.db.prepare('SELECT 1 FROM items WHERE stt > 0 LIMIT 1').get()) throw Object.assign(new Error('Chưa đọc được cột STT trên Notion – bấm Đồng bộ Notion rồi thử lại'), { http: 409 });
    const r = drive.reorgApply(DATA_DIR); inventory.refreshDrive(false); return r; },
  'POST /api/drive/reorg/undo': b => { const r = drive.reorgUndo(DATA_DIR, b && b.log); inventory.refreshDrive(false); return r; },
  'POST /api/drive/create': b => { if (!b || !b.itemId) throw new Error('Thiếu món'); const r = drive.createFor(String(b.itemId), String(b.cat || '')); if (r.ok) inventory.refreshDrive(false); return { ...r, state: r.ok ? drive.state() : undefined }; },
  'POST /api/drive/link': b => {
    if (!b || !b.itemId) throw new Error('Thiếu món');
    const dir = b.dir === null || b.dir === undefined ? null : String(b.dir);
    if (b.orderId) {
      remover.linkRecordPhotos(positiveId(b.orderId, 'Mã đơn'), String(b.itemId), dir);
      return { ok:true };
    }
    drive.setLink(String(b.itemId), dir);
    inventory.refreshDrive(false);
    return drive.state();
  },
  /* ---------- v3.1 📤 Đăng bài ---------- */
  'GET /api/post/story': () => storyStore.read(db.db),
  'POST /api/post/story': b => storyStore.save(db.db, b),
  'GET /api/post/story/day': (_, u) => storyPlanner.schedule(u),
  'POST /api/post/story/day': (b, u) => storyPlanner.schedule(u, b),
  'GET /api/post/watermark': async () => ({
    config:poster.store.settings().watermark, logos:await watermark.available()
  }),
  'POST /api/post/watermark': b => {
    const config=watermark.validated({...poster.store.settings().watermark,...(b?.config||b)});
    db.saveSettings({postWatermark:config});
    return {ok:true,config};
  },
  'POST /api/post/watermark/logo': async b => {
    const customFile=await watermark.upload(b?.data);
    return {ok:true,customFile};
  },
  'POST /api/post/job/wm': b => ({
    ok:true,wm:poster.store.setWatermark(positiveId(b?.id,'Mã bài'),b?.wm)
  }),
  'GET /api/post/badges': () => ({
    newBuyers: newBuyerCount(),
    busy: poster.store.settings().accs.some(a => poster.runners[a.id]?.busy)
  }),
  'GET /api/post/state': stateReader(poster, newBuyerCount, revisions),
  /* v4.3.12: bình luận em đã gửi dưới bài của em (bình luận đầu / up / trả lời khách) */
  'GET /api/post/mycomments': (_, u) => {
    const days = Math.max(1, Math.min(30, Number(u.searchParams.get('days')) || 7));
    const kind = ['first', 'up', 'reply', 'mine'].includes(u.searchParams.get('kind')) ? u.searchParams.get('kind') : '';   // mine = bình luận đầu + up
    const rows = db.db.prepare(`SELECT a.rowid AS id, a.kind, a.t, a.text, a.acc, a.facebookCommentId, p.link, p.groupName, p.gid, j.title
      FROM pact a JOIN ppost p ON p.id = a.postId LEFT JOIN pjob j ON j.id = p.jobId
      WHERE a.kind IN ('first', 'up', 'reply') AND a.t > ? AND (? = '' OR a.kind = ? OR (? = 'mine' AND a.kind IN ('first', 'up'))) ORDER BY a.t DESC LIMIT 200`).all(Date.now() - days * 864e5, kind, kind, kind);
    const total = db.db.prepare(`SELECT kind, COUNT(*) n, SUM(facebookCommentId != '') ok FROM pact WHERE kind IN ('first', 'up', 'reply') AND t > ? GROUP BY kind`).all(Date.now() - days * 864e5);
    return { days, rows: rows.map(r => ({ ...r, url: /^https:\/\/(?:www\.)?facebook\.com\/groups\//.test(r.link || '') ? (r.facebookCommentId ? r.link.replace(/[?#].*$/, '') + '?comment_id=' + encodeURIComponent(r.facebookCommentId) : r.link) : '' })), total };
  },
  'POST /api/post/settings': b => { const k = ['postAuto', 'postSpeed', 'postRampStart', 'postRampMax', 'postGroupGapHours', 'postRepostMin', 'postRepostMax', 'postAutoGroupsMax', 'postWindow', 'postSkipDead', 'postBanned', 'postAccounts',
      'postUpOn', 'postUpTexts', 'postUpPerDay', 'postUpDays', 'postUpPricePct', 'postUpWindow', 'postUpShare', 'postUpPriceTexts', 'postReplyOn', 'postReplyTexts', 'postNotify', 'postLateMinutes',
      'postPace', 'postExtraSafe', 'postBusyOn', 'postBusyN', 'postShuffle', 'postPresence', 'postImgVary', 'postFirstOn', 'postFirstTexts', 'postFirstDelay', 'postPeakFocus', 'postUpDelay', 'postUpCount', 'postUpGap', 'postWinMode', 'driveRoot', 'postWaitDays', 'postDeadGroups', 'postGroupDayMax', 'postReviewPerHour', 'postProbe', 'postEase']; const o = {}; for (const x of k) if (b[x] !== undefined) o[x] = b[x];
    const clamp = (key, a, z) => { if (o[key] !== undefined) o[key] = Math.max(a, Math.min(z, Number(o[key]) || a)); };
    clamp('postSpeed', 5, 120); clamp('postRampStart', 3, 150); clamp('postRampMax', 5, 200); clamp('postGroupGapHours', 1, 72); clamp('postGroupDayMax', 1, 10); clamp('postUpPerDay', 0, 8); clamp('postUpDays', 1, 5); clamp('postUpPricePct', 0, 100); clamp('postUpShare', 0.1, 1); clamp('postReviewPerHour', 1, autoReview.MAX_PER_HOUR); clamp('postRepostMin', 6, 336); clamp('postRepostMax', 6, 336); clamp('postAutoGroupsMax', 3, 300);
    if (typeof o.driveRoot === 'string') o.driveRoot = o.driveRoot.trim().replace(/[\\/]+$/, ''); clamp('postBusyN', 5, 200); clamp('postWaitDays', 1, 60); clamp('postDeadGroups', 10, 500); if (o.postPresence !== undefined) o.postPresence = Math.max(0, Math.min(3, Number(o.postPresence) || 0));
    if (b.postWatermark !== undefined) o.postWatermark = watermark.validated(b.postWatermark);
    if (o.postPace !== undefined && !['nhanh', 'vua', 'cham', 'tuy'].includes(o.postPace)) delete o.postPace;
    for (const key of ['postUpTexts', 'postUpPriceTexts', 'postReplyTexts', 'postBanned', 'postFirstTexts']) if (o[key] !== undefined) o[key] = (Array.isArray(o[key]) ? o[key] : String(o[key]).split(key === 'postBanned' ? /\n|,/ : /\r?\n/)).map(x => String(x).trim()).filter(Boolean).slice(0, 60);
    if (o.postFirstDelay !== undefined && !firstDelay(o.postFirstDelay, null)) {
      throw Object.assign(new Error('Chọn khoảng chờ từ 5 đến 120 phút. Mốc đầu phải nhỏ hơn mốc cuối.'), { http: 400 });
    }
    const rng = (k, lo, hi, what) => { const v = o[k]; if (v === undefined) return; if (!Array.isArray(v) || v.length !== 2 || v.some(n => !Number.isInteger(n) || n < lo || n > hi) || v[0] > v[1]) throw Object.assign(new Error(`${what}: nhập số nguyên từ ${lo} đến ${hi}, mốc đầu không lớn hơn mốc cuối.`), { http: 400 }); };
    rng('postUpDelay', 1, 48, 'Up lần đầu sau (giờ)'); rng('postUpCount', 0, 5, 'Số lần up mỗi bài'); rng('postUpGap', 2, 72, 'Các lần up cách nhau (giờ)');
    if (o.postUpWindow && !(Array.isArray(o.postUpWindow) && o.postUpWindow.length === 2 && o.postUpWindow.every(t => /^\d{1,2}:\d{2}$/.test(t)))) delete o.postUpWindow;
    if (o.postWindow && !(Array.isArray(o.postWindow) && o.postWindow.every(t => /^\d{1,2}:\d{2}$/.test(t)))) delete o.postWindow;
    const before = poster.store.settings(); db.saveSettings(o);
    if (loadChanged(before, poster.store.settings())) db.saveSettings({ postUpChangedAt: Date.now() });
    if ('driveRoot' in o) inventory.refreshDrive(false);
    if ('postAuto' in o) db.log('info', 'Đăng bài: ' + (o.postAuto ? 'BẬT tự chạy' : 'TẮT tự chạy')); poster.markReplan(); return { ok: true }; },
  'POST /api/post/level': b => {
    const before = poster.store.settings(), next = postLevels.settingsFor(b.level, before);
    db.saveSettings(next);
    if (loadChanged(before, poster.store.settings())) db.saveSettings({ postUpChangedAt: Date.now() });
    db.log('info', 'Đăng bài: chuyển sang mức ' + postLevels.LEVELS.find(l => l.id === b.level).name);
    return { ok: true, report: poster.replan(undefined, { fresh: true }) };
  },
  'POST /api/post/job': async b => {
    const st=poster.store, J=require('./src/job-prices'), old=b.id?st.job(b.id):null;
    if(b.id&&!old)throw Object.assign(Error('Không còn bài'),{http:404});
    if(old) consign.guard(old.id,'edit',b);
    delete b._extraRef;
    const extra=PriceSync.extraPrices(b.extraPrices??old?.extraPrices);
    if(old&&b.expectedExtra&&!J.eq(old.extraPrices,b.expectedExtra))throw Object.assign(Error('Giá phụ vừa đổi. Mở lại bài trước khi lưu.'),{http:409});
    if(b.kind!=='tong' && b.kind!=='kygui' && b.itemId && (extra.length||old?.extraPrices.length)){
      const same=old?.itemId===b.itemId;
      const prior=same?old.extraPrices:[];
      if(!J.eq(extra,prior) || extra.length&&!old?.extraRef){
        if(!db.db.prepare("SELECT 1 FROM items WHERE id=? AND status='Còn hàng'").get(b.itemId))throw Object.assign(Error('Món không còn hàng'),{http:400});
        b._extraRef=same&&old.extraRef||require('node:crypto').randomUUID();
        await require('./src/web/notion').connection(db,inventory).jobExtras(b.itemId,b._extraRef,same&&old.extraRef?prior:[],extra);
      }
    }
    const report={changed:0,details:[],unsure:[]};
    // Bật bài chưa có ảnh: gắn ảnh xong mới bật, để máy không kịp gửi bài trống.
    const bare=b.kind!=='tong'&&b.active&&!old?.images.length;
    const id=b.kind==='tong'?await st.saveTong(b,drive.root(),report):st.saveJob(bare?{...b,active:false}:b,report);
    const photosAdded=bare?await fillPhotos(id):0;
    if(bare)st.setJobActive(id,true);
    poster.replan();
    const saved=st.job(id);
    return {ok:true,id,report,photosAdded,images:saved.images,captions:saved.captions,extraPrices:saved.extraPrices,firstTexts:saved.firstTexts,upTexts:saved.upTexts};
  },
  'POST /api/post/collage/preview': b => fbPreview.bundleFrames(b),
  'POST /api/post/collage/sizes': b => fbPreview.bundleSizes(b),
  'POST /api/post/job/rebuild': async b => {
    const id=positiveId(b && b.id,'Mã bài'), st=poster.store;
    if (b.sold) {
      const job=st.job(id);
      if (!job || JSON.stringify(st.soldMembers(job).map(m=>m.itemId))!==JSON.stringify(b.sold)) {
        throw Object.assign(Error('Danh sách món đã đổi. Mở lại bài tổng để kiểm tra.'),{http:409});
      }
    }
    const r=await st.rebuildTong(id,drive.root());
    poster.replan();
    return {ok:true,...r};
  },
  'POST /api/post/job/del': b => { consign.guard(b.id,'del',b); poster.store.delJob(b.id); poster.markReplan(); return { ok: true }; },
  'POST /api/post/job/active': async b => {
    consign.guard(b.id, 'active', b);
    const photosAdded = b.on ? await fillPhotos(b.id) : 0;
    poster.store.setJobActive(b.id, !!b.on);
    poster.markReplan();
    return { ok: true, photosAdded };
  },
  'POST /api/post/job/acc': b => {
    const r = require('./src/job-transfer').moveJobs(poster.store, b.ids, b.to, id => consign.guard(id, 'acc', { on: false }));
    if (r.moved.length) {
      poster.markReplan();
      db.log('info', `Đăng bài: chuyển ${r.moved.length} bài sang ${poster.store.settings().accs.find(a => a.id === b.to).name}`);
    }
    return r;
  },
  'POST /api/post/job/sold': b => { consign.guard(b.id,'sold',b); poster.store.setSold(b.id, !!b.sold); poster.markReplan(); db.log('info', `Đăng bài: món #${b.id} ${b.sold ? 'ĐÃ BÁN – ngừng đăng / up / trả lời' : 'bán lại'}`); return { ok: true }; },
  'POST /api/post/job/copy': b => { consign.guard(b.id,'copy',b); const st = poster.store, j = st.job(b.id); const id = st.saveJob({ ...j, wm:undefined, id: 0, title: j.title + ' (bản sao)', active: false });
    const src = path.join(MEDIA_DIR, String(j.id)), dst = path.join(MEDIA_DIR, String(id));
    if (j.images.length) { fs.mkdirSync(dst, { recursive: true }); for (const f of j.images) try { fs.copyFileSync(path.join(src, f), path.join(dst, f)); } catch { } st.x.prepare('UPDATE pjob SET images = ?, collage = ? WHERE id = ?').run(JSON.stringify(j.images), JSON.stringify(j.collage), id); }
    st.setWatermark(id,j.wm);
    return { ok: true, id }; },
  'GET /api/post/tong-kit': () => tongKit.read(db),
  'POST /api/post/tong-kit': b => tongKit.save(db, poster.store, b),
  'GET /api/post/tong-note': (_, u) => tong.suggest(db, drive.root(), u.searchParams),
  'GET /api/post/drive-photos': async (_, u) => {
    const itemId = u.searchParams.get('itemId') || '';
    const jobId = u.searchParams.get('jobId');
    const job = jobId ? poster.store.job(positiveId(jobId, 'Mã bài')) : null;
    const folder = await driveThumbs.versions(drive.root(), await postFolderPhotos(drive.root(), postPhotoDir(itemId, job)));
    return itemId ? { ...folder, issue: poster.store.itemStockIssue(itemId) } : folder;
  },
  /* Ảnh nên đưa lên khung và ảnh riêng nên dùng của một món, và độ sáng nền từng ảnh. Bản 320 px nén hai lần nên đo hay lệch, dùng bản 640. */
  'GET /api/post/photo-look': async (_, u) => {
    const {dir, photos} = await postFolderPhotos(drive.root(), postPhotoDir(u.searchParams.get('itemId') || '', null));
    const looks = [];
    for (const name of photos) {
      const file = await drivePhotoFile(drive.root(), dir, name);
      const seen = file ? await driveThumbs.read(file, 640).then(async t => ({...await photoLook.analyze(t.body), whole:await photoLook.wholeness(t.body)})).catch(() => null) : null;
      looks.push({name, score:0, floor:null, ...seen});
    }
    return { dir, pick:photoLook.pick(looks, photoLook.BAG.test(dir)), floors:Object.fromEntries(looks.map(l => [l.name, l.floor])) };
  },
  'POST /api/post/images': b => {
    if (b.driveDir) {
      const job = poster.store.job(b.id);
      if (!job || postPhotoDir(job.itemId, job) !== b.driveDir) {
        throw Object.assign(new Error('Thư mục của món vừa thay đổi. Mở lại Chọn ảnh để kiểm tra.'), { http: 409 });
      }
    }
    return { ok: true, images: poster.store.addImages(b.id, b.files) };
  },
  'POST /api/post/images/set': b => ({ ok: true, images: poster.store.setImages(b.id, b.list) }),
  'GET /api/post/caption-note': (_, u) => {
    const item = db.db.prepare('SELECT id, status, price FROM items WHERE id = ?').get(u.searchParams.get('itemId') || '');
    if (!item) throw Object.assign(new Error('Chọn một món trong kho trước khi nạp caption.'), { http: 404 });
    return readCaptionNote(drive.root(), item);
  },
  'POST /api/post/preview': b => { const st = poster.store, s = st.settings();
    // v5.1.0: {giá} / {giá mx} điền theo giá Kho Notion của món đang sửa (hoặc giá ký gửi nhập trong app)
    const job = b.jobId ? st.job(Number(b.jobId)) : null;
    const price = job ? st.rawPrice(job) : st.rawPrice({ kind: b.kind === 'kygui' ? 'kygui' : '', itemId: String(b.itemId || ''), price: b.price });
    const ctx=st.priceContext(job||{kind:b.kind,itemId:b.itemId,price});
    let bundle;
    if(b.kind==='tong'&&Array.isArray(b.members)){
      bundle={kind:'tong',members:tong.previewMembers(b.members),collage:{lineTemplate:b.lineTemplate}};
      Object.assign(ctx,st.priceContext(bundle));
    }else if(b.extraPrices)ctx.extra=PriceSync.extraPrices(b.extraPrices);
    if(b.ignoredPrices)ctx.ignored=b.ignoredPrices;
    const conversion=PriceSync.convertText(String(b.caption||''),ctx);
    const filled = PriceSync.fillPrices(bundle ? st.fillDs(conversion.text, bundle) : conversion.text, ctx), c = filled.text;
    const lines = (bundle?.members || []).filter(m => m.line).map(m => [m.n, tong.lineIssue(m.line, [st.memberInfo(m).name, m.label], () => [])]).filter(r => r[1]);
    return { conversion, spins: spinCount(c), issues: [...lines.map(([n, why]) => `dòng món ${n} ${why}`), ...capIssues(c, s.banned), ...(filled.missing ? ['có {giá} nhưng món chưa có giá bán trong Kho Notion'] : [])],
      samples: [spin(c, () => 0), spin(c), spin(c)], price }; },
  'GET /api/post/price-warnings': () => {
    const st=poster.store,s=st.settings();
    return st.jobs().filter(j=>j.active&&j.status!=='daban').flatMap(j=>{
      const warnings=st.priceTextReport(j,s).unsure;
      return warnings.length?[{id:j.id,title:j.title,kind:j.kind,itemId:j.itemId,priceWarnings:warnings}]:[];
    });
  },
  'POST /api/post/price-convert': b => poster.store.convertJobPrices(Number(b.jobId)),
  'POST /api/post/groups': b => { const st = poster.store, s = st.settings(); const j = { id: b.id || 0, title: b.title || '', captions: b.captions || {}, groupMode: b.groupMode, lists: b.lists || [], maxGroups: b.maxGroups };
    const acc = b.acc || 'ba'; const prof = st.itemProfile(j);
    return { brands: prof.brands, bao: prof.bao, groups: st.groupsOf(j, s).map(g => ({ gid: g.gid, name: g.name, url: g.url, sale: g.sale, ban: g.ban, mua: g.mua, cm: g.cm, same: g.same, list: g.list, blocked: (st.gstate(acc, g.gid) || {}).note || '' })) }; },
  'POST /api/post/list': b => { const id = groupPool.editList(poster.store, b); poster.markReplan(); return { ok: true, id }; },
  'POST /api/post/list/del': b => { groupPool.editList(poster.store, { id: b.id, del: true }); poster.markReplan(); return { ok: true }; },
  'POST /api/post/pool/pick': b => ({ lists: groupPool.listsFor(poster.store, { id: b.id, kind: b.kind, title: b.title || '', captions: b.captions || {}, members: b.members }) }),
  'GET /api/post/pool': () => poolReport(),
  'POST /api/post/pool/sort': async () => { const r = await groupPool.sort(poster.store, poster.askAI, { again: true }); if (groupPool.managed(poster.store) && groupPool.rebuild(poster.store)) poster.markReplan(); const out = poolReport(); return { ...out, ai: { ...out.ai, ...r } }; },
  'POST /api/post/pool/group': b => { groupPool.setGroup(poster.store, b.gid, b.kind); if (groupPool.managed(poster.store)) poster.markReplan(); return poolReport(); },
  'POST /api/post/pool/tier': b => { groupPool.setTier(poster.store, b.gid, b.tier); if (groupPool.managed(poster.store)) poster.markReplan(); return poolReport(); },
  'POST /api/post/pool/apply': () => { groupPool.apply(poster.store); poster.markReplan(); db.log('info', 'Nhóm đăng bài: dùng cách chia theo hãng'); return poolReport(); },
  'POST /api/post/pool/undo': () => { groupPool.undo(poster.store); poster.markReplan(); db.log('info', 'Nhóm đăng bài: quay lại danh sách cũ'); return poolReport(); },
  'POST /api/post/list/parse': b => { let groups;
    if (b.xlsx) groups = PostStore.parseGroups(readXlsx(Buffer.from(String(b.xlsx).replace(/^data:[^,]+,/, ''), 'base64')).map(r => r.filter(Boolean).join(',')).join('\n'));
    else groups = PostStore.parseGroups(b.text); const sc = poster.store.scores(), ss = poster.store.saleStats(); const { gidOf } = require('./src/poster');
    const known = new Map(db.db.prepare('SELECT id, name FROM groups').all().map(g => [g.id, g.name]));
    return { groups: groups.map(g => { const gid = gidOf(g.url); return { ...g, name: g.name || known.get(gid) || '', gid, sale: (ss.get(gid) || {}).sale ?? null, ...(sc.get(gid) || { score: null, dead: false }) }; }) }; },
  'POST /api/post/stop': b => { poster.stop(b.acc); return { ok: true }; },
  'GET /api/post/recovery': () => ({prefs:poster.recovery.prefs(),history:poster.recovery.history(),rows:poster.recovery.view()}),
  'POST /api/post/recovery': b => {
    const rec=poster.recovery;
    if (poster.draining) throw Object.assign(Error('Radar đang chờ thoát'),{http:409});
    if (b.action==='settings') {
      if (typeof b.automatic!=='boolean' || ![15,30,60].includes(b.seconds) || ![1,2,4,6].includes(b.hours))
        throw Object.assign(Error('Cài đặt khôi phục không hợp lệ'),{http:400});
      db.saveSettings({postRecoveryAuto:b.automatic,postRecoverySeconds:b.seconds,postRecoveryHours:b.hours});
      if (!b.automatic) for (const r of rec.targets('*')) {
        if (r.hold?.type==='crash') rec.setHold(r,{...r.hold,wake:0});
      }
    } else {
      if (typeof b.acc!=='string' || !rec.targets(b.acc).length) throw Object.assign(Error('Không còn phiên này'),{http:409});
      if (b.action==='pause') rec.pause(b.acc,b.wake);
      else if (b.action==='resume') rec.resume(b.acc);
      else if (b.action==='cancel') {
        for (const r of rec.targets(b.acc)) poster.stop(r.acc.id);
        rec.log('Đã huỷ phiên và hàng đợi theo yêu cầu');
      } else if (b.action==='saveQuit' && b.acc==='*') {
        rec.pause('*');
        exits.request('save','Lưu phiên và đóng Radar');
      } else throw Object.assign(Error('Thao tác không hợp lệ'),{http:400});
    }
    return {ok:true,rows:rec.view()};
  },
  'POST /api/post/login': async b => { await poster.runner(b.acc).openForLogin(); return { ok: true }; },
  'POST /api/post/window': async b => { const r = poster.runner(b.acc); if (b.show) { await r.launch(true); r.lastUse = Date.now() + 30 * 60e3; } else await r.placeWindow(poster.store.settings().winMode); return { ok: true }; },
  'POST /api/post/close': async b => { const r = poster.runners[b.acc]; if (r && !r.busy) await r.close(); return { ok: true }; },
  'POST /api/post/unpause': b => { poster.store.unpause(b.acc); poster.markReplan(b.acc); return { ok: true }; },
  'GET /api/post/refused': () => ({ items: postRefused.list(poster.store) }),
  'POST /api/post/refused': b => { postRefused[b.fix ? 'apply' : 'resume'](poster.store, Number(b.id)); poster.markReplan(); return { ok: true, items: postRefused.list(poster.store) }; },
  'GET /api/post/expire': () => postExpire.report(poster.store),
  'POST /api/post/expire': b => postExpire.set(poster.store, b.on),
  'GET /api/post/health': () => postProbe.report(poster.store),
  'POST /api/post/restrict': b => {
    if (!poster.store.settings().accs.some(a => a.id === b.acc)) throw Object.assign(new Error('Không có tài khoản này'), { http: 400 });
    poster.store.onWarn(b.acc, { kind: 'manual', text: 'Em ghi theo Trạng thái tài khoản trên Facebook', until: accHealth.restrictUntil(b.until) });
    poster.markReplan();
    return { ok: true };
  },
  'GET /api/post/up-blocks': () => ({ blocks: upBlock.list(poster.store) }),
  'POST /api/post/up-blocks/resume': b => upBlock.resume(poster.store, b),
  /* v3.4: lịch tuần */
  'GET /api/post/calendar': (_, u) => { const f = Number(u.searchParams.get('from')) || (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); })();
    const calendar = poster.store.withPlanContext(() => poster.calendar(f, Math.min(14, Number(u.searchParams.get('days')) || 7)));
    return calendarDays(calendar, u.searchParams.get('parts')); },
  'POST /api/post/plan/edit': b => ({ ok: true, plan: poster.planEdit(b) }),
  'POST /api/post/calendar/remove': b => { poster.removeCalendar(b); return { ok: true }; },
  'POST /api/post/calendar/target': b => {
    if (!Number.isSafeInteger(b.target) || b.target < 0 || b.target > 1000) {
      throw Object.assign(new Error('Nhập số nguyên từ 0 đến 1.000 lượt mỗi ngày.'), { http: 400 });
    }
    // v4.3.33: mục tiêu riêng từng acc (b.acc); bỏ mục tiêu chung cũ để không cắt bớt acc khác
    const accIds = poster.store.settings().accs.map(a => a.id);
    if (!accIds.includes(b.acc)) throw Object.assign(new Error('Chọn một tài khoản để đặt mục tiêu.'), { http: 400 });
    const cur = db.getSettings().postAccTargets;
    db.saveSettings({ postAccTargets: { ...(cur && typeof cur === 'object' ? cur : {}), [b.acc]: b.target }, postDailyTarget: 0 });
    const report = poster.replan(undefined, { fresh: true });
    return { ok: true, daily: { ...poster.store.withPlanContext(() => poster.dailyPlan()), notes: poster.shortNotes() }, report };
  },
  'POST /api/post/job/move': b => ({ ok: true, job: poster.jobMove(b) }),
  'POST /api/post/replan': b => { const report = poster.replan(b && b.acc, { fresh: true }); return { ok: true, report: report || poster.planReport() }; },
  'POST /api/post/cmt/manual': b => {
    if (b.undo === true) { poster.store.reopenReply(positiveId(b.id, 'Mã bình luận')); return { ok: true }; }
    if (typeof b.confirm !== 'boolean') throw Object.assign(new Error('Chọn cách trả lời.'), { http: 400 });
    poster.store.manualReply(positiveId(b.id, 'Mã bình luận'), b.confirm);
    return { ok: true };
  },
  'GET /api/post/log': (_, u) => ({ rows: poster.store.runLog(Number(u.searchParams.get('run'))) }),
  'GET /api/post/review': (_, u) => {
    const focus = u.searchParams.get('focus');
    const st = poster.store, s = st.settings(), rows = st.reviewPublications(100, focus ? positiveId(focus, 'Mã lượt gửi') : 0);
    return { rows: rows.map(row => ({ ...row, accName: st.accName(row.acc, s), checking: poster.checkingPublication(row.id) })), total: rows[0]?.total || 0, bulk: poster.bulkStatus(), auto: autoReview.statusLine(poster) };
  },
  'POST /api/post/review': b => { const result = poster.store.resolvePublication(b.id, b.status, b.link); poster.markReplan(); return result; },
  'POST /api/post/review/check': b => { poster.checkPublication(b.id); return { ok: true }; },
  'POST /api/post/review/all': () => ({ ok: true, bulk: poster.reviewAll() }),
  'POST /api/post/review/skip': b => { if (!b || b.confirm !== true) throw Object.assign(new Error('Thiếu xác nhận'), { http: 400 }); const n = poster.store.skipReviews(); poster.markReplan(); db.log('info', `Đăng bài: em bỏ qua đối soát ${n} lượt`); return { ok: true, n }; },
  'GET /api/post/report': (_, u) => publicationReport(poster.store, u.searchParams),
  'GET /api/post/group-approval': (_, u) => require('./src/group-approval').groupApproval(poster.store, u.searchParams.get('days')),
  ...require('./src/post-outcomes').routes(db.db),
  // Tab Khách. Số yêu cầu web chỉ lấy bản đã hỏi ở nền, chưa kết nối thì null.
  ...messFeed.routes,
  ...require('./src/inbox').createInbox({ db, poster, sales, feed: messFeed, webWaiting: () => { const n = inbox.waiting(); return inbox.waiting.connected() ? n : null; } }).routes,
  'GET /api/post/insights': (_,u) => {
    const days=Number(u.searchParams.get('days')??30), key=u.searchParams.get('key')||'';
    if (![0,7,14,30,90].includes(days)||key.length>150) throw Object.assign(Error('Bộ lọc không hợp lệ'),{http:400});
    return marketReader.read('insights',[{days,key,refresh:key==='outcomes'||u.searchParams.get('fresh')==='1'}]);
  },
  'POST /api/post/entry-date': b=>require('./src/item-insights').saveDate(db.db,b||{}),
  'GET /api/post/itemstats': (_, u) => itemStats(poster.store, u.searchParams.get('acc')),
  'POST /api/post/import-lccues': b => { const st = poster.store; const o = typeof b.json === 'string' ? JSON.parse(b.json) : b.json; const posts = (o && o.posts) || [];
    const lists = st.lists(); const ln = n => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
    const map = n => { let k = ln(n); if (k === 'dahang') k = 'dahang1'; return (lists.find(l => ln(l.name) === k) || {}).id; };
    const by = new Map(); for (const p of posts) { if (!p || !p.name) continue; const key = p.name.trim().toLowerCase(); if (!by.has(key)) by.set(key, []); by.get(key).push(p); }
    let made = 0; const missLists = new Set();
    for (const [, ps] of by) {
      const caps = {}; for (const p of ps) if (p.caption && !caps[p.acct]) caps[p.acct] = p.caption;
      const accCount = {}; ps.forEach(p => accCount[p.acct] = (accCount[p.acct] || 0) + 1);
      const acc = Object.entries(accCount).sort((a, c) => c[1] - a[1])[0][0];
      const lids = [...new Set(ps.flatMap(p => (p.lists || []).map(n => { const id = map(n); if (!id) missLists.add(n); return id; }).filter(Boolean)))];
      const times = [...new Set(ps.map(p => p.start).filter(Boolean))], days = [...new Set(ps.flatMap(p => p.days || []))];
      st.saveJob({ title: ps[0].name, acc, captions: caps, lists: lids, times, days, groupMode: lids.length ? 'list' : 'auto', timeMode: 'manual', active: false, note: 'Nhập từ lc-cues – kiểm tra rồi bật' });
      made++;
    }
    poster.markReplan(); return { ok: true, made, missLists: [...missLists] }; },
  'GET /api/status': (_, u) => {
    const status = { version: VERSION, scanner: scanner.status, counts: countsCached(), ai, settings: publicSettings(), logs: db.logs(40), lag: timing.status(), slowJobs: timing.slowJobs(), saleCheckCount: saleCheck.count(), saleCheckRunning: checkingSales, saleCheckWarn: saleCheck.warn, driveSold:inventory.driveSold.summary() };
    if (u.searchParams.get('view') === 'control') {
      status.posting = poster.activity();
      status.inventory = inventory.status();
    }
    return status;
  },
  'POST /api/browser/open': async b => { await scanner.openLogin(b && b.acc); return { ok: true }; },
  'POST /api/browser/close': async b => { await scanner.closeBrowser(b && b.acc); return { ok: true }; },
  'POST /api/scan/start': async body => { if (body && body.settings) saveSettings(body.settings); scanner.start(body && body.acc); return { ok: true }; },
  'POST /api/scan/stop': b => { scanner.stop(b && b.acc); return { ok: true }; },
  'POST /api/accounts': body => {
    if (Array.isArray(body?.accounts)) {
      db.saveSettings({ accounts: cleanAccounts(body.accounts) });
      return { ok:true, accounts:scanner.sync() };
    }
    return { ok:true, accounts:scanner.saveAccount(body || {}) };
  },
  'POST /api/debug/snapshot': b => scanner.snapshot(b && b.acc),
  'POST /api/alert/clear': b => { scanner.clearAlert(b && b.acc); return { ok: true }; },
  'GET /api/posts': (_, u) => db.query(filterFrom(u)),
  'POST /api/posts/label': body => { db.setLabel(body.id, body.intent, body.product); return { ok: true }; },
  'POST /api/posts/status': body => { db.setStatus(body.ids || body.id, body.status, body.note, Array.isArray(body.matched) ? body.matched : body.fromMatch===true); _cntT = 0; return { ok: true }; },
  'GET /api/stats': (_, u) => {
    const args = [Number(u.searchParams.get('days') || 7), u.searchParams.get('ptype') || '', u.searchParams.get('region') || '', u.searchParams.get('minBan')];
    return marketReader.read('stats',args);
  },
  'POST /api/ai/test': () => testProviders(db, ai),
  'POST /api/market/reset': body => ({ ok: true, resetAt: db.resetMarket(!!(body && body.undo)) }),
  'GET /api/market2': (_, u) => {
    const o = { zone: u.searchParams.get('zone') === 'tong' ? 'tong' : 'khach', days: Math.min(60, Number(u.searchParams.get('days') || 7)), region: u.searchParams.get('region') || '', ptype: u.searchParams.get('ptype') || '' };
    return marketReader.read('market2',[o]);
  },
  'GET /api/trend': (_, u) => {
    const args = [Math.min(45, Number(u.searchParams.get('days') || 7)), u.searchParams.get('region') || '', u.searchParams.get('ptype') || ''];
    return marketReader.read('trend',args);
  },
  'GET /api/taxonomy/meta': () => {
    // số bài MUA/BÁN của từng model (30 ngày) để em biết model nào đáng điền loại trước
    const rows = db.db.prepare(`SELECT brand, model, COUNT(*) n FROM posts WHERE dupOf IS NULL AND intent IN ('MUA','BAN') AND brand != '' AND model != '' AND capturedAt > ? GROUP BY brand, model`).all(Date.now() - 30 * 86400e3);
    return { cats: C.CATS, counts: Object.fromEntries(rows.map(r => [r.brand + '|' + r.model, r.n])) };
  },
  'GET /api/authors': () => db.authorsOverview(),
  'POST /api/authors': body => { db.setAuthor(body.akey, body.list || '', body.name || '', body.reason || ''); return { ok: true }; },
  'GET /api/settings': () => publicSettings(),
  'POST /api/settings': body => { saveSettings(body); return publicSettings(); },
  'GET /api/scan/preset': () => ({ preset: db.getSettings().scanPreset || '', yield: db.scanYield(), groups: db.db.prepare(`SELECT COUNT(*) n, SUM(active = 1 AND COALESCE(removed, '') = '') on_ FROM groups`).get() }),
  'POST /api/scan/preset': b => { const v = ['', 'cham', 'san'].includes(b && b.preset) ? b.preset : null; if (v === null) throw Object.assign(new Error('Chế độ quét không hợp lệ'), { http: 400 });
    db.saveSettings({ scanPreset: v }); db.log('info', 'Chế độ quét: ' + ({ '': 'Tuỳ chỉnh', cham: 'Chấm điểm', san: 'Săn khách' }[v]) + ' (áp dụng từ vòng quét sau)'); return { ok: true, preset: v }; },
  'GET /api/dict': () => db.getDict(),
  'POST /api/dict': body => {
    const updated = db.saveDict(body, {reclassify:true});
    revisions.marketVer = ++revisions.seq;
    revisions.stats.clear();
    return { ok: true, updated };
  },
  'GET /api/groups': () => db.listGroups(),
  'GET /api/accscores': (_, u) => scanner.scores(Number(u.searchParams.get('days')) || 3),
  'GET /api/clean': () => db.cleanInfo(),
  'POST /api/clean': async () => ({ n: await db.cleanupAsync(true), ...db.cleanInfo() }),
  'POST /api/open': async b => viewer.open(String(b && b.url || ''), String(b && b.id || '')),
  // v2.4: tab Tools – Hàng không bán
  'GET /api/skip': () => marketReader.read('skip'),
  'POST /api/skip': b => { const o = {}; if (Array.isArray(b.list)) o.skipModels = b.list.filter(x => x && x.brand).map(x => ({ brand: String(x.brand), model: String(x.model || ''), label: String(x.label || x.brand), words: (Array.isArray(x.words) ? x.words : String(x.words || '').split(',')).map(w => String(w).trim()).filter(Boolean).slice(0, 20) }));
    if ('budgetOn' in b) o.skipBudgetOn = !!b.budgetOn; if ('budgetMax' in b) o.skipBudgetMax = Number(b.budgetMax) || 1500000;
    if (Array.isArray(b.cats)) o.skipCats = b.cats.map(String);
    if (Array.isArray(b.words)) o.skipWords = b.words.map(w => ({ kw: String(w && w.kw || w || '').trim().slice(0, 60), t: (w && w.t) || Date.now() })).filter(w => w.kw.length >= 2);
    if (b.dry) return { ok: true, ...db.applySkip(14, { dry: true, over: o }) };   // v2.5: xem trước – chưa lưu
    db.saveSettings(o); const r = db.applySkip(14); _cntT = 0; return { ok: true, ...r }; },
  'POST /api/skip/add-post': b => { const p = db.db.prepare('SELECT brand, model FROM posts WHERE id = ?').get(String(b.id || ''));
    if (!p || !p.brand) return { ok: false, error: 'Bài này app chưa nhận ra hãng / mẫu' };
    const list = db.getSettings().skipModels || []; const model = b.brandOnly ? '' : (p.model || '');
    if (!list.some(x => x.brand === p.brand && (x.model || '') === model)) list.push({ brand: p.brand, model, label: model ? p.brand + ' ' + model : p.brand + ' (cả hãng)' });
    db.saveSettings({ skipModels: list }); const r = db.applySkip(14); _cntT = 0; return { ok: true, label: model ? p.brand + ' ' + model : p.brand, ...r }; },
  // v2.6: Radar → K → gõ từ khoá né (vd "aramid") → thêm vào Tools và dọn bài 14 ngày
  'POST /api/skip/add-word': b => { const kw = String(b.kw || '').trim().slice(0, 60); if (kw.length < 2) return { ok: false, error: 'Từ khoá quá ngắn' };
    const words = db.getSettings().skipWords || []; if (!words.some(w => C.strip(w.kw) === C.strip(kw))) words.push({ kw, t: Date.now() });
    db.saveSettings({ skipWords: words }); const r = db.applySkip(14); _cntT = 0; return { ok: true, kw, ...r }; },
  'POST /api/skip/restore': b => { const id = String(b.id || ''); db.db.prepare(`UPDATE posts SET note = 'Em lấy lại' WHERE id = ?`).run(id); db.postDone(id, ''); _cntT = 0; return { ok: true }; },
  'POST /api/items/sync': async () => inventory.refreshNotion(),
  'GET /api/comments': (_, u) => db.commentQuery({ includeDealer:u.searchParams.get('dealer')==='1', sort:u.searchParams.get('sort')||'prio', kind: u.searchParams.get('kind') || '', days: Number(u.searchParams.get('days') || 3), region: u.searchParams.get('region') || '', status: u.searchParams.get('status') || 'new', q: u.searchParams.get('q') || '', limit: 5000 }),
  'GET /api/comments/stats': () => db.commentStats(),
  'POST /api/comments/status': b => { db.setCommentStatus(b.ids || b.id, b.status, b.note); _cntT = 0; return { ok: true }; },
  'POST /api/comments/post-status': b => {
    const result = db.postDone(String(b.postId || ''), b.status === undefined ? 'xoa' : b.status, { withUndo:true });
    _cntT = 0;
    return { ok:true, ...result };
  },
  'POST /api/comments/post-undo': b => {
    if (!Number.isSafeInteger(b.undo?.at) || typeof b.undo.applied !== 'string') {
      throw Object.assign(Error('Thiếu mốc hoàn tác. Hãy tải lại danh sách bình luận.'), { http:409 });
    }
    const n = db.undoPost(b.undo);
    _cntT = 0;
    return { ok:true, n };
  },
  'POST /api/comments/tho': b => { _cntT=0; return db.setCommentTho(b.akey,b.name||''); },
  'POST /api/comments/tho-undo': b => { _cntT=0; return db.undoCommentDealer(b.undo); },
  'POST /api/viewer': async () => viewer.prepare(),
  'POST /api/backup': () => storeBackup(),
  'GET /api/health': () => ({ ok: true, version: VERSION, uptime: Math.round(process.uptime()), memMB: Math.round(process.memoryUsage().rss / 1048576), lastBackup: lastBackup() }),
  'GET /api/groups/suggest': () => db.suggestGroups(7),
  'POST /api/groups/import': body => {
    const lines = String(body.text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const list = []; let name = '';
    for (const l of lines) {
      const m = l.match(/facebook\.com\/groups\/([^/?#\s,"]+)/);
      // v2.0: nhận cả dạng CSV "tên nhóm,link" trên cùng 1 dòng (file Excel / Google Sheets xuất ra)
      const inline = m ? l.slice(0, l.indexOf(m[0])).replace(/(https?:\/\/)?(www\.|m\.)?$/i, '').replace(/[,;\t]\s*$/, '').trim().replace(/^"|"$/g, '').replace(/""/g, '"') : '';
      if (m) { if (/^ten_nhom/i.test(l)) continue; list.push({ id: m[1], name: inline || name || m[1], url: 'https://www.facebook.com/groups/' + m[1] }); name = ''; } else if (!/^ten_nhom|^name,/i.test(l)) name = l;
    }
    return { ok: true, n: db.importGroups(list) };
  },
  'POST /api/groups/active': body => { db.setGroupActive(body.id, body.on); return { ok: true }; },
  'GET /api/groups/scores': () => revisions.scores(() => { const st = db.getSettings(); const prev = db.prevScores(); return { groups: db.groupScores().map(g => ({ ...g, prev: prev.get(g.id) ?? null })), lastScoreAt: st.lastScoreAt || 0, scanMin: st.scoreScanMin || 0, every: st.scoreEveryMinutes || 360, rounds: st.scoreRounds || 0 }; }),
  'GET /api/groups/history': (_, u) => db.scoreHistory(u.searchParams.get('id') || ''),
  'POST /api/groups/score-now': () => db.scoreSnapshot('em bấm chấm ngay'),
  'POST /api/groups/remove': b => { db.removeGroups(b.ids || [], b.reason || 'Em loại'); return { ok: true }; },
  'POST /api/groups/remove-below': b => ({ ok:true, n:db.removeGroupsBelow(b.min, b.ids) }),
  'POST /api/groups/restore': b => { db.restoreGroup(b.id); return { ok: true }; },
  'GET /api/accuracy': () => db.accuracy(),
  'POST /api/reclassify': () => ({ ok: true, updated: db.reclassifyAll() }),
  'POST /api/import': body => ({ ok: true, n: db.importRows(Array.isArray(body) ? body : body?.rows) })
};
function saveSettings(b) {
  const s = { ...b };
  KEYS.forEach(k => { if (s[k] === MASK) delete s[k]; });
  const old = db.getSettings();
  delete s.driveBackupState;
  delete s.postWatermark; delete s.postTong; // Chỉ ghi qua API đăng bài có kiểm tra cấu hình logo.
  if ('driveBackupDir' in s) s.driveBackupDir = folder(s.driveBackupDir);
  if ('driveBackupOn' in s) s.driveBackupOn = s.driveBackupOn === true;
  if ((s.driveBackupOn ?? old.driveBackupOn) && !(s.driveBackupDir ?? old.driveBackupDir)) {
    throw Object.assign(Error('Chọn thư mục Drive để bật sao lưu tuần.'),{http:400});
  }
  if ('notionDb' in s) s.notionDb = String(s.notionDb || '').trim() ? notionId(s.notionDb) : '';
  if ('notionSource' in s) s.notionSource = String(s.notionSource || '').trim() ? notionId(s.notionSource) : '';
  for (const k of ['notionSyncedKey', 'notionSyncedSource', 'notionSyncAt', 'notionIncomplete', 'notionCustomerSource', 'notionCustomerDb', 'saleCheckBaselineAt']) delete s[k];
  const bounds = {
    matchDays: [1, 30], commentPerHour: [1, 60], commentDays: [1, 14], junkDays: [1, 30],
    cleanDays: [0], browserRefreshMinutes: [0], aiDelaySeconds: [0], aiMinConfidence: [0, 1],
    dupThreshold: [0.1, 1]
  };
  for (const [key, [min, max = Number.MAX_SAFE_INTEGER]] of Object.entries(bounds)) {
    if (!(key in s)) continue;
    const raw = s[key];
    const n = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
    const decimal = key === 'aiMinConfidence' || key === 'dupThreshold';
    if (!Number.isFinite(n) || n < min || n > max || (!decimal && !Number.isInteger(n)))
      throw Object.assign(Error('Giá trị cài đặt không hợp lệ (' + key + ').'), {http:400});
    s[key] = n;
  }
  for (const k of ['speed', 'maxPostsPerSource', 'maxMinutesPerSource', 'groupsPerRound', 'restMinMinutes', 'restMaxMinutes', 'repeatEveryMinutes', 'daysBack', 'reviewBelow', 'homeMinutes', 'mktMinBan', 'commentBatch'])
    if (k in s) s[k] = Math.max(0, Number(s[k]) || 0);
  if ('speed' in s) s.speed = Math.min(5, Math.max(1, Math.round(s.speed)));
  if (typeof s.ownAuthors === 'string') s.ownAuthors = s.ownAuthors.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
  if ('ownAuthors' in s && !Array.isArray(s.ownAuthors))
    throw Object.assign(Error('Tên tài khoản cần nhập dạng danh sách.'), {http:400});
  db.saveSettings(s);
  if ((s.driveBackupOn ?? old.driveBackupOn) && (!old.driveBackupOn || (s.driveBackupDir ?? old.driveBackupDir) !== old.driveBackupDir)) {
    const latest = lastBackup();
    if (latest) copyWeekly(path.join(BACKUP_DIR,latest.file)).catch(()=>{});
  }
  if (['notionDb', 'notionSource', 'notionToken'].some(k => Object.hasOwn(s, k) && s[k] !== old[k])) {
    saleCheck.disconnect();
    inventory.configChanged();
  }
}

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const hostOk = req => ALLOWED_HOSTS.has(String(req.headers.host || '').toLowerCase());
/* v3.7.1: chống CSRF – trang web lạ chỉ gửi được text/plain / form mà không cần preflight → API bắt buộc JSON + Origin đúng */
function originOk(req) {
  const o = req.headers.origin;
  if (o && !ALLOWED_HOSTS.has(String(o).replace(/^https?:\/\//i, '').toLowerCase())) return false;
  return /^application\/json\b/i.test(String(req.headers['content-type'] || ''));
}
server.on('request', async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  // v3.7.1: chặn DNS rebinding (Host lạ) và CSRF (POST không đến từ giao diện app)
  if (!hostOk(req)) return send(res, 403, 'Host không hợp lệ', 'text/plain; charset=utf-8');
  if (req.method !== 'GET' && req.method !== 'HEAD' && u.pathname.startsWith('/api/') && u.pathname !== '/api/mess/feed' && !originOk(req)) return send(res, 403, { error: 'Request không đến từ giao diện LC Radar' });
  try {
    if (u.pathname === '/api/mess/feed') return await messFeed.handle(req, res, send, readBody);   // tiện ích trình duyệt, tự kiểm nguồn gửi
    const logoRoute=u.pathname.startsWith('/api/post/watermark') || u.pathname==='/api/post/job/wm';
    const sameOrigin=req.headers.origin==='http://'+req.headers.host;
    if (u.pathname==='/api/consign/remove' && (shuttingDown || (req.method==='POST' && !sameOrigin) ||
        (req.headers.origin && !sameOrigin) || req.headers['sec-fetch-site']==='cross-site'))
      return send(res,403,{error:'Mở Ký gửi trong Radar để kiểm tra đúng thư mục.'});
    if (u.pathname.startsWith('/api/web/inbox')) {
      if (req.method === 'GET' && u.pathname === '/api/web/inbox/photo' &&
          req.headers['sec-fetch-site'] === 'same-origin' && (!req.headers.origin || sameOrigin)) {
        const bytes = await inbox.photo(u.searchParams);
        return send(res,200,bytes,'image/jpeg',{'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'});
      }
      if (req.method !== 'POST' || !sameOrigin) return send(res,403,{error:'Hãy mở hộp thư trong Radar'});
    }
    if ((u.pathname.startsWith('/api/needs') || u.pathname.startsWith('/api/stock') ||
        ['/api/warehouse','/api/web/visibility'].includes(u.pathname)) && ((req.method==='POST' && !sameOrigin) ||
        (req.headers.origin && !sameOrigin) || req.headers['sec-fetch-site']==='cross-site'))
      return send(res,403,{error:'Hãy thao tác trực tiếp trong Radar'});
    if ((logoRoute || u.pathname==='/api/post/story' || u.pathname.startsWith('/api/post/story/')) && ((req.method==='POST' && !sameOrigin) || (req.headers.origin && !sameOrigin) ||
        req.headers['sec-fetch-site']==='cross-site')) return send(res,403,{error:'Hãy thao tác trong Radar'});
    if (req.method === 'GET' && u.pathname === '/api/post/story/photo') {
      return send(res, 200, await storyPlanner.photo(u.searchParams), 'image/jpeg', {'Cross-Origin-Resource-Policy':'same-origin'});
    }
    if (req.method === 'GET' && u.pathname === '/client-zip.js') {
      return send(res, 200, await fs.promises.readFile(require.resolve('client-zip')), 'text/javascript; charset=utf-8');
    }
    if(req.method==='GET'&&u.pathname==='/api/post/insight-cover'){
      const data=await require('./src/insight-cover').preview(db.db,MEDIA_DIR,Number(u.searchParams.get('id')));
      return send(res,data?200:404,data||'','image/jpeg',{'Cross-Origin-Resource-Policy':'same-origin'});
    }
    if(req.method==='GET'&&u.pathname==='/api/post/fb-avatar'){
      const data=await fbPreview.avatar(u.searchParams.get('acc'));
      return send(res,data?200:404,data||'','image/jpeg',{'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store'});
    }
    if (req.method==='GET' && u.pathname==='/api/post/watermark/preview') {
      const image=await watermark.preview(poster.store,MEDIA_DIR,u.searchParams);
      return send(res,200,image,'image/jpeg',{'Cross-Origin-Resource-Policy':'same-origin'});
    }
    if (req.method === 'GET' && (u.pathname === '/api/web/photo' || u.pathname === '/web-preview' || u.pathname.startsWith('/web-preview/'))) return await web.serve(u,res,send);
    if (u.pathname === '/api/export.json') {
      return send(res, 200, JSON.stringify(db.exportAll(), null, 1), 'application/json; charset=utf-8',
        { 'Content-Disposition': `attachment; filename="lc-radar-${new Date().toISOString().slice(0, 10)}.json"` });
    }
    if (u.pathname === '/api/export.csv') {
      const { rows } = db.query({ ...filterFrom(u), limit: 100000 });
      return await streamCsv(res, rows);   // v3.7.1: xuất từng khúc, không làm đứng app
    }
    if (u.pathname.startsWith('/media/') || u.pathname.startsWith('/post-shots/')) {   // ảnh của bài đăng / ảnh chụp lỗi
      const root = u.pathname.startsWith('/media/') ? MEDIA_DIR : SHOT_DIR;
      const f = path.join(root, decodeURIComponent(u.pathname.replace(/^\/(media|post-shots)\//, '')));
      const rel = path.relative(root, f);   // v3.7.1: so bằng relative, tránh lọt sang thư mục anh em kiểu media-old
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(f)) return send(res, 404, 'Không có', 'text/plain; charset=utf-8');
      return send(res, 200, await fs.promises.readFile(f), { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[path.extname(f).toLowerCase()] || 'image/jpeg');
    }
    if (u.pathname === '/drive-photo') {   // v3.7: ảnh trong thư mục Drive (chỉ đọc, chỉ trong thư mục gốc)
      const f = await drivePhotoFile(drive.root(), u.searchParams.get('dir') || '', u.searchParams.get('f') || '');
      if (!f) return send(res, 404, 'Không có', 'text/plain; charset=utf-8');
      return send(res, 200, await fs.promises.readFile(f), { '.png': 'image/png', '.webp': 'image/webp' }[path.extname(f).toLowerCase()] || 'image/jpeg', { 'Cache-Control': 'private, no-cache' });
    }
    if (u.pathname === '/drive-thumb') return await driveThumbs.handle(req, res, u, drive.root());
    const key = req.method + ' ' + u.pathname, fn = routes[key];
    if (fn) {
      const start = performance.now();
      try {
        const stamp = req.method === 'GET' ? revisions.stamp(u, liveView) : null;
        const same = stamp && revisions.current(stamp, u.searchParams.get('v'));
        if (same) return send(res, 200, same);
        if (u.pathname.startsWith('/api/perf/') && !sameOrigin) return send(res,403,{error:'Chỉ ghi trong Radar'});
        const body = req.method === 'POST' ? await readBody(req,u.pathname==='/api/perf/report'?32000:logoRoute ? 3*1024*1024 : undefined) : null;
        if (req.method==='POST' && sameOrigin) meter.touch();
        if (['/api/post/entry-date','/api/post/recovery','/api/stock/import','/api/web/create','/api/app/update'].includes(u.pathname) && req.method==='POST' && !sameOrigin)
          return send(res,403,{error:'Hãy thao tác trực tiếp trong Radar'});
        if (!sameOrigin && ((u.pathname==='/api/post/job' && body?.wm!==undefined) ||
          (u.pathname==='/api/post/settings' && body?.postWatermark!==undefined))) {
          return send(res,403,{error:'Hãy lưu logo trong Radar'});
        }
        if (shuttingDown && req.method === 'POST' && u.pathname.startsWith('/api/post/')) {
          return send(res, 409, { error: 'Radar đang đóng. Thử lại khi mở xong.' });
        }
        if (poster.draining && startWork.has(u.pathname)) {
          return send(res, 409, { error: 'Radar đang chờ thoát. Huỷ yêu cầu để nhận việc mới.' });
        }
        const value = fn === handleExit ? fn(body, u, req.headers) : fn(body, u);
        // Đọc SQLite đồng bộ có thể thêm nhãn Dealer trong lúc tạo kết quả Radar.
        // Với luồng chờ I/O, giữ phiên bản cũ để lần kế tiếp phát hiện thay đổi xen vào.
        const rev = stamp && (typeof value?.then === 'function' ? stamp.rev : revisions[stamp.scope]);
        const result = await value;
        return send(res, 200, stamp ? revisions.result(stamp, result, rev) : result);
      } finally { timing.route(u.pathname, start); }
    }
    if (u.pathname === '/favicon.ico') return send(res, 200, await fs.promises.readFile(path.join(__dirname, 'build', 'lc.ico')), 'image/x-icon', { 'Cache-Control': 'max-age=86400' });   // cùng icon với lối tắt trên Desktop
    // file tĩnh
    const root = /^\/fonts\/spectral(?:\.css|-[1-6]\.woff2)$/.test(u.pathname)
      ? path.join(__dirname, 'src/web/template/assets')
      : path.join(__dirname, 'public');
    const f = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
    const relPub = path.relative(root, f);
    if (relPub.startsWith('..') || path.isAbsolute(relPub) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, 'Không có', 'text/plain; charset=utf-8');
    const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' }[path.extname(f)] || 'application/octet-stream';
    send(res, 200, await fs.promises.readFile(f), type);
  } catch (e) {
    // v3.7.1: lỗi do dữ liệu gửi lên có mã riêng (413/400); lỗi khác vẫn trả 400 như cũ để giao diện hiện chữ, nhưng ghi chi tiết ra cửa sổ đen để dễ tìm bug
    if (!e || !e.http) console.error('[LC Radar lỗi]', req.method, u.pathname, (e && e.stack) || e);
    if (!res.headersSent) send(res, (e && e.http) || 400, { error: (e && e.message) || String(e), ...(e?.priceError && e.conflict ? {conflict:e.conflict} : {}) }); else res.end();
  }
});
function start() {
  needs.listen();
  watchExit();
  watermark.ensureLogos().catch(()=>db.log('warn','Chưa tạo được logo LC cho ảnh đăng bài'));
  require('./src/post-search').startSearch(db,meter.active);
  setTimeout(() => whenQuiet(meter.active, () => {
    if (shuttingDown) return;
    try { timing.timed('db.stockMatches', () => db.stockMatches()); }
    catch { db.log('warn','Chưa khởi tạo được bộ lọc Khớp hàng'); }
  }), 120e3).unref();
  openRadar();
  poster.recoverInterrupted();
  consign.start();
  web.start();
  inventory.start();
  saleCheck.scan();
  console.log(`\n  LC Radar đang chạy → mở http://localhost:${PORT}\n  (Bấm Tắt app trong Radar để tắt hẳn)\n`);
  exits.record('Mở app');
  logLauncher();
  // v1.8: dọn kho lúc mở app và 6 giờ/lần (bài trùng, bài ẩn cũ hơn cleanDays ngày)
  const clean = () => whenQuiet(meter.active, () => {
    let remaining = 4000;
    const pause = () => new Promise(resolve => {
      if (remaining > 0 && meter.active()) { remaining -= 20; setTimeout(resolve,20); }
      else setImmediate(resolve);
    });
    if (!shuttingDown) void timing.timed('db.cleanup', async () => { await require('./src/post-refresh').reread(db,pause); return db.cleanupAsync(false,pause); })
      .catch(() => { if (!shuttingDown) db.log('warn', 'Chưa dọn xong kho.'); });
    if (!shuttingDown) void driveThumbs.sweep();
  });
  setTimeout(clean, 15000).unref();
  setInterval(clean, 6 * 3600e3).unref();
  scheduleBackup({
    busy: () => meter.active() || Object.values(poster.runners).some(r => r.busy),
    run() {
      const start = performance.now();
      try {
        const r = storeBackup();
        db.log('info', 'Sao lưu DB: ' + r.file + ' · ' + Math.round(performance.now() - start) + ' ms');
      } catch (e) { db.log('warn', 'Sao lưu lỗi: ' + e.message); }
    }
  });
}

return { db, scanner, start };
}
