'use strict';
const { timedJob } = require('../perf');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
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

async function deploy(result, settings, run = runHostinger) {
  if (!result.count && !result.sold) throw Error('Chặn đăng bản rỗng. Kiểm tra Kho và Drive.');
  if (result.skipped.length) throw Error('Có ảnh không đọc được. Kiểm tra các mã ' + [...new Set(result.skipped)].join(', '));
  if (await hashTree(result.dir) !== result.hash) throw Error('Thư mục web đã thay đổi, hãy tạo lại');
  if (!settings.get('uploadPending') && settings.get('published')?.hash === result.hash) return 'Nội dung không đổi';
  // CLI có thể mất phản hồi sau khi máy chủ nhận tệp, kể cả khi app tắt ngang.
  settings.set('uploadPending',true);
  try {
    const { stdout } = await run('hostinger', ['up',result.dir,'--domain','lccues.com','--yes','--format','json'],
      { windowsHide:true, timeout:540000, maxBuffer:4*1024*1024, cwd:result.dir });
    const response = JSON.parse(stdout);
    if (!response || response.error || response.success === false || /fail|error/i.test(response.status)) throw Error();
  } catch (e) {
    // Không đưa stdout, stderr hay thông tin xác thực của CLI vào log Radar.
    throw Error(e.code === 'ENOENT' ? 'Máy chưa có Hostinger CLI trong PATH' : 'Hostinger chưa xác nhận đăng thành công. Kiểm tra hostinger auth status và tên miền.');
  }
  settings.set('published',{hash:result.hash,at:Date.now(),count:result.count,sold:result.sold});
  settings.set('uploadPending',false);
  return 'Đã đăng lên lccues.com';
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
module.exports = { deploy, scheduler, interval };
