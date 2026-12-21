'use strict';
/* v5.36.0: vòng chạy LC Radar. Chay-LC-Radar.bat gọi file này thay cho vòng lặp trong .bat:
   Windows đọc .bat từng dòng khi đang chạy, cập nhật mà đổi .bat thì vòng lặp cũ hỏng và app không tự mở lại.
   File này được nạp hết vào bộ nhớ nên cập nhật không ảnh hưởng. Mã 75 = khởi động lại để cập nhật. */
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path');
const { resolveDataDir } = require('../src/data-dir');
const radar = path.resolve(__dirname, '..');

function note(msg) {
  try {
    const dir = resolveDataDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'loi-khoi-dong.txt'), '[' + new Date().toLocaleString('vi-VN') + '] ' + msg + '\n');
  } catch { }
}
function run(env) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(radar, 'server.js')], { cwd: radar, env, stdio: 'inherit', windowsHide: true });
    child.on('error', error => { note('Không chạy được server.js: ' + error.message); resolve(1); });
    child.on('exit', (code, signal) => resolve(code ?? (signal ? 0 : 1)));
  });
}
async function main() {
  let env = { ...process.env };
  for (;;) {
    const code = await run(env);
    if (code !== 75) {
      process.exitCode = code;
      return;
    }
    console.log('\n  Đang khởi động lại LC Radar để cập nhật...');
    env = { ...env, LCR_NO_OPEN: '1' };
  }
}
if (require.main === module) main();
module.exports = { main };
