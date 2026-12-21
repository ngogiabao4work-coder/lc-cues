'use strict';
/* v5.34.0: nút Cập nhật trong Radar. Kiểm tra main trên GitHub (git fetch), so với bản đang chạy;
   bấm Cập nhật thì chạy đúng quy trình của Cap-nhat.bat (scripts/package-radar.js update): kéo main, cài thư viện nếu đổi,
   đặt cờ khởi động lại → Radar tự khởi động lại khi rảnh, giữ phiên đăng như mọi lần cập nhật. */
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const CACHE = 15 * 60e3;
function sh(cwd, args, timeout = 60000) {
  return new Promise((resolve, reject) => execFile('git', args, { cwd, timeout, windowsHide: true, encoding: 'utf8' },
    (error, out) => error ? reject(error) : resolve(String(out).trim())));
}

function createSelfUpdate({ radar, dataDir, version, log = () => {}, git = sh, now = Date.now, launch = spawn }) {
  let cache = null, running = null, lastError = '';
  async function check({ force = false } = {}) {
    if (!force && cache && now() - cache.checkedAt < CACHE) return { ...cache, running: !!running, lastError };
    const out = { current: version, latest: version, behind: 0, dirty: false, checkedAt: now(), error: '' };
    try {
      await git(radar, ['fetch', '--quiet', 'origin', 'main']);
      out.latest = JSON.parse(await git(radar, ['show', 'origin/main:./package.json'])).version || version;
      out.behind = Number(await git(radar, ['rev-list', '--count', 'HEAD..origin/main'])) || 0;
      out.dirty = !!(await git(radar, ['status', '--porcelain=v1', '--untracked-files=no']));
      if ((await git(radar, ['branch', '--show-current'])) !== 'main') out.error = 'Máy đang ở nhánh khác main';
    } catch (error) {
      out.error = 'Chưa kiểm tra được GitHub: ' + String(error.message || error).split('\n')[0].slice(0, 120);
    }
    cache = out;
    return { ...out, running: !!running, lastError };
  }
  function update() {
    if (running) return { ok: true, running: true };
    lastError = '';
    running = new Promise(resolve => {
      const child = launch(process.execPath, [path.join(radar, 'scripts', 'package-radar.js'), 'update'],
        { cwd: radar, windowsHide: true, env: { ...process.env, LCR_DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      child.stdout?.on('data', d => { text += d; });
      child.stderr?.on('data', d => { text += d; });
      child.on('error', error => { text += error.message; });
      child.on('close', code => {
        const last = String(text).trim().split(/\r?\n/).filter(Boolean).pop() || '';
        if (code === 0) log('info', '[Vòng đời app] Đã tải bản mới từ GitHub, Radar tự khởi động lại khi rảnh');
        else { lastError = last.replace(/^\[LC Radar\]\s*/, '') || 'Cập nhật chưa xong'; log('warn', '[Vòng đời app] Cập nhật chưa xong: ' + lastError); }
        cache = null; running = null; resolve(code);
      });
    });
    log('info', '[Vòng đời app] Bấm Cập nhật trong Radar · đang tải bản mới');
    return { ok: true, running: true };
  }
  return { check, update, get running() { return running; } };
}
module.exports = { createSelfUpdate, CACHE };
