'use strict';

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const RADAR = path.resolve(__dirname, '..');

function installProductionDependencies(cwd) {
  const options = { cwd, stdio: 'inherit' };
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm ci --omit=dev'], options);
  } else {
    execFileSync('npm', ['ci', '--omit=dev'], options);
  }
}

// Dấu vân tay lock bỏ qua số phiên bản của chính Radar: mỗi lần nâng phiên bản không cần npm ci lại.
function lockFingerprint(lock) {
  const sha = text => createHash('sha256').update(text).digest('hex');
  try {
    const json = JSON.parse(lock);
    delete json.version;
    if (json.packages && json.packages['']) {
      json.packages[''] = { ...json.packages[''] };
      delete json.packages[''].version;
    }
    return sha(JSON.stringify(json));
  } catch {
    return sha(lock);
  }
}

// node_modules đã đúng từng phiên bản trong lock (gói dev và gói tuỳ chọn không có trên máy thì bỏ qua).
function matchesLock(radar, lock) {
  let json;
  try { json = JSON.parse(lock); } catch { return false; }
  const entries = Object.entries(json.packages || {}).filter(([key, info]) => key.startsWith('node_modules/') && !info.dev && !info.link);
  if (!entries.length) return false;
  return entries.every(([key, info]) => {
    const file = path.join(radar, key, 'package.json');
    if (!fs.existsSync(file)) return !!(info.optional || info.devOptional);
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).version === info.version; } catch { return false; }
  });
}

function ensureDependencies(radar, force, install) {
  const lock = fs.readFileSync(path.join(radar, 'package-lock.json'));
  const hash = lockFingerprint(lock);
  const modules = path.join(radar, 'node_modules');
  const stamp = path.join(modules, '.lc-radar-lock');
  const manifest = JSON.parse(fs.readFileSync(path.join(radar, 'package.json'), 'utf8'));
  const installed = () => Object.keys(manifest.dependencies || {}).every(name =>
    fs.existsSync(path.join(modules, name, 'package.json')));
  if (!force && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === hash && installed()) return;
  // Thư viện trên máy đã khớp lock (ví dụ chỉ đổi số phiên bản): ghi lại dấu, không xoá node_modules
  // trong lúc một Radar khác có thể đang chạy và giữ tệp của sharp.
  if (!force && installed() && matchesLock(radar, lock)) {
    fs.writeFileSync(stamp, hash);
    return;
  }

  // Chỉ lưu dấu vân tay sau khi cài xong, để lần chạy kế tiếp thử lại nếu npm ci lỗi.
  fs.rmSync(stamp, { force: true });
  install(radar);
  if (!installed()) throw new Error('Cài thư viện chưa hoàn tất. Hãy chạy lại Cai-dat.bat.');
  fs.mkdirSync(modules, { recursive: true });
  fs.writeFileSync(stamp, hash);
}

function pullMain(radar) {
  const git = (...args) => execFileSync('git', args, { cwd: radar, encoding: 'utf8' }).trim();
  if (git('branch', '--show-current') !== 'main') throw new Error('Hãy cập nhật từ nhánh main.');
  if (git('status', '--porcelain=v1', '--untracked-files=no')) {
    throw new Error('Có sửa đổi cục bộ trong các tệp Git theo dõi. Hãy lưu các thay đổi trước khi cập nhật.');
  }
  execFileSync('git', ['pull', '--ff-only', '--no-rebase', 'origin', 'main'], { cwd: radar, stdio: 'inherit' });
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) {
    throw new Error('Nhánh main trên máy có commit riêng. Hãy đối chiếu với main trên GitHub trước khi cập nhật.');
  }
}

function runPackage(action, { radar = RADAR, dataDir = process.env.LCR_DATA_DIR, install = installProductionDependencies } = {}) {
  if (action !== 'install' && action !== 'prepare' && action !== 'update') {
    throw new Error('Chọn install, prepare hoặc update.');
  }
  if (action === 'update') pullMain(radar);
  ensureDependencies(radar, action === 'install', install);
  if (action === 'update') {
    const dir = path.resolve(dataDir || require('../src/data-dir').configuredDir(path.join(radar, 'data-dir.txt')) || path.join(radar, 'data'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'khoi-dong-lai.flag'), '');
  }
}

if (require.main === module) {
  try {
    runPackage(process.argv[2]);
  } catch (error) {
    console.error('[LC Radar] ' + error.message);
    process.exitCode = 1;
  }
}

module.exports = { lockFingerprint, matchesLock, runPackage };
