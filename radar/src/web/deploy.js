'use strict';
const { timedJob } = require('../perf');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { hashTree } = require('./build');
const interval = 10 * 60 * 1000;

const execute = promisify(execFile);
async function runHostinger(command, args, options) {
  try {
    return await execute(command,args,options);
  } catch (error) {
    // Trình chạy Radar có thể đang dùng PATH cũ từ trước lúc cài Hostinger.
    if (error.code !== 'ENOENT' || process.platform !== 'win32') throw error;
    const cli = require('node:path').join(require('node:os').homedir(),'.local','bin','hostinger.exe');
    return execute(cli,args,options);
  }
}

// Dấu của bản đang chạy thật trên lccues.com. '' là bản cũ chưa có dấu, null là chưa đọc được web.
async function liveBuild(get = fetch) {
  try {
    const response = await get('https://lccues.com/build.json?t=' + Date.now(), { cache:'no-store', signal:AbortSignal.timeout(15000) });
    if (response.status === 404) return '';
    if (!response.ok) return null;
    const { build } = JSON.parse(await response.text());
    return typeof build === 'string' ? build : '';
  } catch { return null; }
}
// Máy chủ có thể cần vài giây mới thay bản mới, nên đọc lại vài lần rồi mới kết luận.
async function onAir(input, live, waits) {
  let seen = null;
  for (const wait of waits) {
    if (wait) await delay(wait);
    const build = await live();
    if (build === input) return 'live';
    if (build !== null) seen = build;
  }
  return seen === null ? 'unknown' : 'old';
}

const MOST = 0.1; // Quá 10% cây không đọc được ảnh thì thường là Drive chưa tải xong, không phải ảnh hỏng.
async function deploy(result, settings, { run = runHostinger, live = liveBuild, waits = [0,5000,15000,30000] } = {}) {
  if (!result.count && !result.sold) throw Error('Chặn đăng bản rỗng. Kiểm tra Kho và Drive.');
  const blind = result.problems.filter(p => p.photos).length;
  if (blind > Math.max(2, MOST * (result.count + result.sold + blind))) throw Error(blind + ' cây không đọc được ảnh. Kiểm tra Google Drive trên máy rồi đăng lại.');
  if (await hashTree(result.dir) !== result.hash) throw Error('Thư mục web đã thay đổi, hãy tạo lại');
  const before = settings.get('published'), pending = settings.get('uploadPending'), same = before?.hash === result.hash;
  if (!pending && same && before.verified !== false) return 'Nội dung không đổi';
  function done(verified) {
    settings.set('published',{hash:result.hash,at:Date.now(),count:result.count,sold:result.sold,...(!verified && {verified})});
    settings.set('uploadPending',false);
  }
  if (pending || same) {
    // Lần trước mất phản hồi hoặc chưa kiểm lại được. Web thật đã đúng bản này thì khỏi tải lên lần nữa.
    const build = await live();
    if (build === result.input) { done(true); return 'Đã kiểm lại, lccues.com đang chạy đúng bản mới'; }
    if (!pending && build === null) return 'Nội dung không đổi, chưa mở được lccues.com để kiểm lại';
  }
  // CLI có thể mất phản hồi sau khi máy chủ nhận tệp, kể cả khi app tắt ngang.
  settings.set('uploadPending',true);
  try {
    const { stdout } = await run('hostinger', ['up',result.dir,'--domain','lccues.com','--yes','--format','json'],
      { windowsHide:true, timeout:540000, maxBuffer:4*1024*1024, cwd:result.dir });
    const response = JSON.parse(stdout);
    if (!response || response.error || response.success === false || /fail|error/i.test(response.status)) throw Error();
  } catch (e) {
    if (e.code !== 'ENOENT' && await onAir(result.input,live,waits.slice(0,2)) === 'live') { done(true); return 'Đã đăng lên lccues.com'; }
    // Không đưa stdout, stderr hay thông tin xác thực của CLI vào log Radar.
    throw Error(e.code === 'ENOENT' ? 'Máy chưa có Hostinger CLI trong PATH' : 'Hostinger chưa xác nhận đăng thành công. Kiểm tra hostinger auth status và tên miền.');
  }
  const state = await onAir(result.input,live,waits);
  if (state === 'old') throw Error('Hostinger báo xong nhưng lccues.com vẫn là bản cũ. Lần đăng sau Radar sẽ kiểm và gửi lại.');
  done(state === 'live');
  return state === 'live' ? 'Đã đăng lên lccues.com' : 'Hostinger đã nhận, chưa mở được lccues.com để kiểm lại';
}

function scheduler(settings, update, now = Date.now, db = {}) {
  let timer, running = false;
  async function tick() {
    if (running || !settings.get('config')?.auto) return;
    const at = now(), last = settings.get('lastAuto',0);
    if (last && at - last < interval) return;
    running = true;
    settings.set('lastAuto',at);
    try { await update(); } finally { running = false; }
  }
  return { tick, start() {
    const pulse = () => timedJob(db,'deploy.pulse',tick).catch(() => {}); // Lỗi đã ghi trong nhật ký Web.
    if (!timer) { timer = setInterval(pulse, 10000); timer.unref(); pulse(); }
  }, stop() { clearInterval(timer); timer = null; } };
}
module.exports = { deploy, liveBuild, scheduler, interval };
