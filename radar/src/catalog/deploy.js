'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const RADAR = path.resolve(__dirname, '../..');
const PROJECT = 'lc-cues';
const MAX_TIME = 10 * 60_000;

async function hashDirectory(dir) {
  const hash = createHash('sha256');
  async function visit(folder) {
    const entries = await fs.readdir(path.join(dir, folder), { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const name = folder ? folder + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await visit(name);
      else {
        if (!entry.isFile()) throw new Error('Catalog có liên kết hoặc file không hợp lệ');
        const html = name === 'index.html' || /^p\/(?:\d{3,}|K\d{2,})\/index\.html$/.test(name);
        let bytes = await fs.readFile(path.join(dir, name));
        // Giờ tạo bản chỉ xuất hiện trên web sau khi đăng. Bỏ mốc này khi so nội dung.
        if (html) bytes = bytes.toString('utf8').replace(
          /<time id="catalog-release" datetime="[0-9TZ:.-]+">Cập nhật lúc [^<]+<\/time>/,
          '<time id="catalog-release"></time>');
        hash.update(name).update('\0').update(createHash('sha256').update(bytes).digest());
      }
    }
  }
  await visit('');
  return hash.digest('hex');
}

// Không đưa thông báo gốc của CLI, đường dẫn máy hoặc khóa truy cập vào API và log.
class DeployError extends Error {}

async function deployCatalog({ siteDir, settings, signal, onChange, cwd = RADAR, execute = promisify(execFile) }) {
  const hash = await hashDirectory(siteDir);
  const site = settings.catalogSite;
  if (hash === settings.catalogLastHash && site === settings.catalogLastSite) return { hash, deployed: false };
  signal?.throwIfAborted();
  onChange?.();

  // Bước 9 gắn target bằng firebase target:apply. Không tự đổi site hay deploy sang site mặc định.
  const config = JSON.parse(await fs.readFile(path.join(cwd, 'firebase.json'), 'utf8'));
  const hosting = config.hosting;
  if (hosting?.target !== 'catalog' || path.resolve(cwd, hosting.public) !== path.resolve(siteDir)) {
    throw new DeployError('Thư mục web vừa tạo không khớp với cấu hình Hosting của Catalog.');
  }
  let targets;
  try {
    const rc = JSON.parse(await fs.readFile(path.join(cwd, '.firebaserc'), 'utf8'));
    targets = rc.targets?.[PROJECT]?.hosting?.catalog;
  } catch { /* Chưa gắn target hoặc file cấu hình bị lỗi. */ }
  if (!Array.isArray(targets) || targets.length !== 1 || targets[0] !== site) {
    throw new DeployError('Target Hosting catalog của dự án lc-cues chưa khớp với site trong Cài đặt.');
  }

  signal?.throwIfAborted();
  const args = ['deploy', '--only', 'hosting:catalog', '--non-interactive', '--project', PROJECT];
  const options = { cwd, windowsHide: true, timeout: MAX_TIME, signal };
  try {
    // npm trên Windows cài firebase.cmd. Lệnh cố định, không nối dữ liệu từ người dùng.
    if (process.platform === 'win32') {
      await execute('cmd.exe', ['/d', '/s', '/c', 'firebase', ...args], options);
    } else await execute('firebase', args, options);
  } catch (error) {
    signal?.throwIfAborted();
    if (error.killed) throw new DeployError('Firebase không hoàn tất sau 10 phút.');
    throw new DeployError('Không đăng được web. Kiểm tra Firebase CLI, tài khoản đăng nhập và quyền Hosting.');
  }
  return { hash, deployed: true };
}

module.exports = { deployCatalog, hashDirectory, DeployError };
