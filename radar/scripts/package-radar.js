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

function ensureDependencies(radar, force, install) {
  const lock = fs.readFileSync(path.join(radar, 'package-lock.json'));
  const hash = createHash('sha256').update(lock).digest('hex');
  const modules = path.join(radar, 'node_modules');
  const stamp = path.join(modules, '.lc-radar-lock');
  const manifest = JSON.parse(fs.readFileSync(path.join(radar, 'package.json'), 'utf8'));
  const installed = () => Object.keys(manifest.dependencies || {}).every(name =>
    fs.existsSync(path.join(modules, name, 'package.json')));
  if (!force && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === hash && installed()) return;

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
    const dir = path.resolve(dataDir || path.join(radar, 'data'));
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

module.exports = { runPackage };
