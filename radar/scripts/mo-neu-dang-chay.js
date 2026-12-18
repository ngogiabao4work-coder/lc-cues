'use strict';
// Bấm icon khi LC Radar đã chạy ngầm: mở lại giao diện rồi thoát, không chuẩn bị thư viện, không chạy máy chủ thứ hai.
// Thoát 0 = đã mở giao diện Radar đang chạy. Thoát 1 = chưa có Radar nào chạy, Chay-LC-Radar.bat khởi động như thường.
const PORT = Number(process.env.PORT || 5177);
const URL = 'http://127.0.0.1:' + PORT;

async function running(fetchImpl = fetch, timeout = 5000) {
  try {
    const res = await fetchImpl(URL + '/api/app/version', { signal: AbortSignal.timeout(timeout), redirect: 'error' });
    const v = await res.json();
    return !!(res.ok && Number.isFinite(v.boot) && typeof v.version === 'string' && 'restarting' in v);
  } catch {
    return false;
  }
}

function openUi() {
  if (process.env.LCR_NO_OPEN || process.platform !== 'win32') return;
  // Mở localhost như server.js để giữ cài đặt giao diện (localStorage) của trình duyệt.
  require('node:child_process').spawn('cmd.exe', ['/d', '/c', 'start', '""', 'http://localhost:' + PORT], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

if (require.main === module) {
  running().then(ok => {
    if (ok) openUi();
    process.exitCode = ok ? 0 : 1;
  });
}

module.exports = { running, URL };
