'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runPackage } = require('../scripts/package-radar');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const read = file => fs.readFileSync(file, 'utf8');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-radar-package '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, 'origin local');
  const copy = path.join(dir, 'local Radar');
  const radar = path.join(copy, 'radar');
  const dataDir = path.join(radar, 'data');
  const flag = path.join(dataDir, 'khoi-dong-lai.flag');
  fs.mkdirSync(path.join(origin, 'radar'), { recursive: true });
  git(origin, 'init', '--quiet', '--initial-branch=main');
  git(origin, 'config', 'user.email', 'test@example.invalid');
  git(origin, 'config', 'user.name', 'Radar test');
  git(origin, 'config', 'commit.gpgsign', 'false');
  const writeOrigin = (file, text) => fs.writeFileSync(path.join(origin, file), text);
  const commit = (changes, message) => {
    for (const [file, text] of Object.entries(changes)) writeOrigin(file, text);
    git(origin, 'add', '--all');
    git(origin, 'commit', '--quiet', '-m', message);
  };
  commit({
    '.gitignore': 'radar/data/\nradar/node_modules/\n',
    'radar/package.json': JSON.stringify({ name: 'demo', dependencies: { 'demo-module': '1.0.0' } }),
    'radar/package-lock.json': '{"lockfileVersion":3}\n',
    'radar/server.js': 'bản đầu',
  }, 'fixture');
  git(dir, 'clone', '--quiet', '--', origin, copy);
  let installs = 0;
  const install = cwd => {
    assert.equal(cwd, radar);
    const mod = path.join(cwd, 'node_modules/demo-module');
    fs.mkdirSync(mod, { recursive: true });
    fs.writeFileSync(path.join(mod, 'package.json'), '{"name":"demo-module"}');
    installs++;
  };
  const run = (action, options = {}) => runPackage(action, { radar, dataDir, install, ...options });
  return { radar, dataDir, flag, copy, origin, commit, run, installs: () => installs };
}

test('Bản clone cập nhật main, cài khi lock đổi và giữ dữ liệu trên máy', t => {
  const f = fixture(t);
  f.run('install');
  f.run('prepare');
  assert.equal(f.installs(), 1);
  assert.equal(fs.existsSync(f.flag), false);
  fs.mkdirSync(f.dataDir);
  const data = path.join(f.dataDir, 'nội bộ.txt');
  fs.writeFileSync(data, 'dữ liệu giả lập');

  f.commit({ 'radar/server.js': 'bản hai' }, 'code');
  f.run('update');
  assert.equal(read(path.join(f.radar, 'server.js')), 'bản hai');
  assert.equal(f.installs(), 1);
  assert.equal(fs.existsSync(f.flag), true);
  assert.equal(git(f.copy, 'status', '--porcelain'), '');
  assert.equal(read(data), 'dữ liệu giả lập');

  fs.unlinkSync(f.flag);
  f.commit({ 'radar/package-lock.json': '{"lockfileVersion":3,"name":"demo"}\n' }, 'lock');
  f.run('update');
  assert.equal(f.installs(), 2);
  assert.equal(fs.existsSync(f.flag), true);
  assert.equal(git(f.copy, 'rev-parse', 'HEAD'), git(f.origin, 'rev-parse', 'HEAD'));
});

test('Npm lỗi sau khi kéo code thì lần cập nhật sau cài lại và dùng đúng thư mục dữ liệu riêng', t => {
  const f = fixture(t);
  f.run('prepare');
  const dir = path.join(f.copy, 'data bên ngoài');
  const flag = path.join(dir, 'khoi-dong-lai.flag');
  f.commit({ 'radar/package-lock.json': '{"lockfileVersion":3,"name":"demo"}\n' }, 'lock');
  assert.throws(() => f.run('update', { dataDir: dir, install() { throw new Error('lỗi npm giả lập'); } }),
    /lỗi npm giả lập/);
  assert.equal(git(f.copy, 'rev-parse', 'HEAD'), git(f.origin, 'rev-parse', 'HEAD'));
  assert.equal(fs.existsSync(flag), false);
  assert.equal(fs.existsSync(f.flag), false);
  f.run('update', { dataDir: dir });
  assert.equal(f.installs(), 2);
  assert.equal(fs.existsSync(flag), true);
  assert.equal(fs.existsSync(f.flag), false);
});

test('Cập nhật dừng khi có sửa đổi, đang ở nhánh khác hoặc main đã rẽ nhánh', t => {
  const f = fixture(t);
  const server = path.join(f.radar, 'server.js');
  fs.writeFileSync(server, 'chỉnh tay');
  assert.throws(() => f.run('update'), /sửa đổi cục bộ/);
  assert.equal(read(server), 'chỉnh tay');
  git(f.copy, 'restore', '--', server);
  git(f.copy, 'switch', '-c', 'work');
  assert.throws(() => f.run('update'), /nhánh main/);
  git(f.copy, 'switch', 'main');
  git(f.copy, 'config', 'user.email', 'test@example.invalid');
  git(f.copy, 'config', 'user.name', 'Radar test');
  git(f.copy, 'config', 'commit.gpgsign', 'false');
  git(f.copy, 'commit', '--allow-empty', '--quiet', '-m', 'local commit');
  const head = git(f.copy, 'rev-parse', 'HEAD');
  assert.throws(() => f.run('update'), /main trên máy có commit riêng/);
  f.commit({ 'radar/server.js': 'bản từ origin' }, 'remote commit');
  assert.throws(() => f.run('update'), /git pull/);
  assert.equal(git(f.copy, 'rev-parse', 'HEAD'), head);
  assert.equal(f.installs(), 0);
  assert.equal(fs.existsSync(f.flag), false);
});

test('Launcher cài lại thư viện thiếu dù dấu vân tay lock vẫn khớp', t => {
  const f = fixture(t);
  f.run('prepare');
  fs.unlinkSync(path.join(f.radar, 'node_modules', 'demo-module', 'package.json'));
  f.run('prepare');
  assert.equal(f.installs(), 2);
  assert.equal(fs.existsSync(f.flag), false);
});
