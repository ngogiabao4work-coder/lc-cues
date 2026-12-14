'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanIndex } = require('../scripts/check-tracked-data');

const scanner = require.resolve('../scripts/check-tracked-data');
const demoPhone = '09' + '0'.repeat(8);
const publicPhone = ['0919', '448', '763'].join('');
const zalo = 'https://zalo.me/';

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-ci-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git('init', '--quiet');
  function write(file, text) {
    const target = path.join(cwd, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  function stage(file, text) {
    write(file, text);
    git('add', '-f', '--', file);
  }
  return { cwd, write, stage, git, run: () => spawnSync(process.execPath, [scanner], { cwd, encoding: 'utf8' }) };
}

test('CI chặn cả tệp rỗng đã thêm vào Git trong radar/data, bỏ qua tệp chỉ có trên máy', t => {
  const { cwd, stage, write, git, run } = fixture(t);
  stage('.gitignore', '/radar/data/\n');
  write('radar/data/local.txt', demoPhone);
  assert.deepEqual(scanIndex(cwd), []);
  assert.equal(run().status, 0);
  stage('radar/data/nested/empty.txt', '');
  assert.deepEqual(scanIndex(path.join(cwd, 'radar')), [
    { file: 'radar/data/nested/empty.txt', rule: 'Tệp trong radar/data', line: undefined },
  ]);
  assert.equal(run().status, 1);
  git('rm', '--cached', '--', 'radar/data/nested/empty.txt');
  assert.equal(run().status, 0);
});

test('CI dò năm dạng token và chỉ in vị trí, kể cả khi bản trên đĩa đã sửa', t => {
  const { cwd, stage, write, run } = fixture(t);
  const samples = [
    ['Notion', 'ntn_' + 'a'.repeat(48)],
    ['Notion', 'secret_' + 'a'.repeat(43)],
    ['Gemini', 'AIza' + 'a'.repeat(35)],
    ['Groq', 'gsk_' + 'a'.repeat(52)],
    ['OpenRouter', 'sk-or-v1-' + 'a'.repeat(64)],
  ];
  stage('hooks/config.txt', samples.map(([, value]) => 'key="' + value + '"').join('\n'));
  write('hooks/config.txt', 'Đã sửa bản trên đĩa');
  assert.deepEqual(scanIndex(cwd), samples.map(([vendor], i) => ({
    file: 'hooks/config.txt', rule: 'Token ' + vendor, line: i + 1,
  })));
  const { status, stdout, stderr } = run();
  assert.equal(status, 1);
  for (const [vendor, value] of samples) {
    assert.ok(stderr.includes('Token ' + vendor));
    assert.ok(!(stderr + stdout).includes(value));
  }
});

test('CI chặn số ở nhiều định dạng và chỉ cho phép đúng link Zalo công khai', t => {
  const { cwd, stage, run } = fixture(t);
  const doc = 'docs/KE-HOACH-CATALOG.md';
  const render = 'radar/src/catalog/site/render.js';
  stage(doc, '(' + zalo + publicPhone + ')');
  stage(render, '<a href="' + zalo + publicPhone + '">Zalo</a>');
  stage('ids.txt', '1797028870123 abc0900000000def 4500000\nM 0 2.1 76.5 12.3 09242.2 3.14');
  assert.deepEqual(scanIndex(cwd), []);
  const samples = [
    demoPhone,
    ['090', '000', '0000'].join(' '),
    ['0900', '000', '000'].join('.'),
    ['+84', '90', '000', '0000'].join('-'),
    '(+84) ' + ['90', '000', '0000'].join(' '),
    '0084' + demoPhone.slice(1),
    ['024', '0000', '0000'].join(' '),
    zalo + publicPhone,
  ];
  stage('notes.txt', samples.join('\n'));
  stage(doc, '(' + zalo + publicPhone + ')\n' + publicPhone);
  const utf16File = Buffer.from('\uFEFF' + demoPhone, 'utf16le');
  stage('dos.txt', utf16File);
  stage('customer-' + demoPhone + '.txt', '');
  const findings = scanIndex(cwd);
  assert.deepEqual(findings.filter(f => f.file === 'notes.txt').map(f => f.line), samples.map((_, i) => i + 1));
  assert.deepEqual(findings.filter(f => f.file === doc).map(f => f.line), [2]);
  assert.equal(findings.find(f => f.file === 'dos.txt').line, 1);
  assert.ok(findings.some(f => f.file === '[đã ẩn tên tệp]'));
  const result = run();
  assert.equal(result.status, 1);
  for (const phone of [...samples, publicPhone]) {
    assert.ok(!(result.stderr + result.stdout).includes(phone));
  }
});

test('Chỉ cho phép số Zalo công khai trong cấu hình và liên kết mẫu của LC Cues', t => {
  const { cwd, stage } = fixture(t);
  const dir = 'radar/src/web/template/';
  stage(dir + 'site.json', '  "zalo": "' + publicPhone + '"');
  stage(dir + 'index.html', '<a href="' + zalo + publicPhone + '">Zalo ' + publicPhone + '</a>');
  assert.deepEqual(scanIndex(cwd), []);
  stage(dir + 'index.html', '<a href="' + zalo + demoPhone + '">Zalo</a>');
  stage(dir + 'site.json', '  "zalo": "' + demoPhone + '"');
  assert.equal(scanIndex(cwd).length, 2);
});
