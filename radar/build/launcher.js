'use strict';
/* LC-Radar.exe – bộ khởi động (v1.8)
   Được đóng gói thành file .exe bằng Node "Single Executable Application".
   Việc nó làm:
   1. App đã chạy rồi (cổng 5177 có trả lời) → chỉ mở trình duyệt vào app.
   2. Chưa chạy → chạy server.js nằm CÙNG THƯ MỤC với file exe (không có cửa sổ đen), rồi mở trình duyệt.
   Tắt app: nút "⏻ Tắt app" trong giao diện. Lỗi lúc khởi động ghi vào data/loi-khoi-dong.txt */
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { spawn } = require('node:child_process');

const dir = path.dirname(process.execPath);
const PORT = Number(process.env.PORT || 5177);
const URL = 'http://localhost:' + PORT;

function logErr(e) {
  try {
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.appendFileSync(path.join(dir, 'data', 'loi-khoi-dong.txt'), `[${new Date().toLocaleString('vi-VN')}] ${e && e.stack || e}\n`);
  } catch { }
}
function openBrowser() {
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else if (process.env.LCR_NO_BROWSER !== '1') spawn('xdg-open', [URL], { detached: true, stdio: 'ignore' }).on('error', () => { }).unref();
}
function startServer() {
  try {
    if (!fs.existsSync(path.join(dir, 'server.js'))) throw new Error('Không thấy server.js cạnh file exe – để LC-Radar.exe trong thư mục lc-radar');
    process.chdir(dir);
    process.on('uncaughtException', e => logErr(e));
    const req = createRequire(path.join(dir, 'server.js'));
    const { server } = req('./server.js');
    server.on('error', e => { logErr(e); if (e.code === 'EADDRINUSE') { openBrowser(); setTimeout(() => process.exit(0), 800); } });
    setTimeout(openBrowser, 1200);
  } catch (e) { logErr(e); process.exit(1); }
}

const ping = http.get({ host: '127.0.0.1', port: PORT, path: '/api/status', timeout: 1500 }, res => {
  res.resume();
  openBrowser(); setTimeout(() => process.exit(0), 600);   // đã chạy sẵn → chỉ mở trình duyệt
});
ping.on('timeout', () => ping.destroy(new Error('timeout')));
ping.on('error', () => startServer());
