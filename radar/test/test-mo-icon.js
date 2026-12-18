'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { lockFingerprint, matchesLock, runPackage } = require('../scripts/package-radar');
const { running } = require('../scripts/mo-neu-dang-chay');

const lock = version => JSON.stringify({ name: 'demo', version, lockfileVersion: 3, packages: {
  '': { name: 'demo', version, dependencies: { a: '^1.0.0' } },
  'node_modules/a': { version: '1.2.3' },
  'node_modules/dev-only': { version: '9.0.0', dev: true },
  'node_modules/@img/sharp-darwin': { version: '0.1.0', optional: true } } }, null, 2) + '\n';

function fixture(t, version = '5.14.0') {
  const radar = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-icon-'));
  t.after(() => fs.rmSync(radar, { recursive: true, force: true }));
  fs.writeFileSync(path.join(radar, 'package.json'), JSON.stringify({ name: 'demo', version, dependencies: { a: '^1.0.0' } }));
  fs.writeFileSync(path.join(radar, 'package-lock.json'), lock(version));
  fs.mkdirSync(path.join(radar, 'node_modules/a'), { recursive: true });
  fs.writeFileSync(path.join(radar, 'node_modules/a/package.json'), '{"name":"a","version":"1.2.3"}');
  return radar;
}

test('nâng số phiên bản Radar không đổi dấu vân tay thư viện', () => {
  assert.equal(lockFingerprint(lock('5.13.0')), lockFingerprint(lock('5.14.0')));
  assert.notEqual(lockFingerprint(lock('5.14.0')), lockFingerprint(lock('5.14.0').replace('1.2.3', '1.2.4')));
});

test('node_modules đã khớp lock thì prepare không chạy npm ci, kể cả dấu cũ khác', t => {
  const radar = fixture(t);
  fs.writeFileSync(path.join(radar, 'node_modules/.lc-radar-lock'), 'dấu của bản cũ');
  let installs = 0;
  runPackage('prepare', { radar, install: () => installs++ });
  assert.equal(installs, 0);
  assert.equal(fs.readFileSync(path.join(radar, 'node_modules/.lc-radar-lock'), 'utf8'), lockFingerprint(lock('5.14.0')));
});

test('thư viện lệch phiên bản hoặc thiếu thì vẫn cài lại', t => {
  const radar = fixture(t);
  fs.writeFileSync(path.join(radar, 'node_modules/a/package.json'), '{"name":"a","version":"1.0.0"}');
  assert.equal(matchesLock(radar, fs.readFileSync(path.join(radar, 'package-lock.json'))), false);
  let installs = 0;
  runPackage('prepare', { radar, install: () => {
    installs++;
    fs.writeFileSync(path.join(radar, 'node_modules/a/package.json'), '{"name":"a","version":"1.2.3"}');
  } });
  assert.equal(installs, 1);
});

test('nhận ra Radar đang chạy qua /api/app/version', async () => {
  const reply = body => async () => ({ ok: true, json: async () => body });
  assert.equal(await running(reply({ version: '5.14.1', boot: 1, restarting: '' })), true);
  assert.equal(await running(reply({ version: '5.14.1', boot: 1 })), false);
  assert.equal(await running(async () => { throw Error('ECONNREFUSED'); }), false);
});

test('Chay-LC-Radar.bat mở lại Radar đang chạy trước khi chuẩn bị thư viện', () => {
  const bat = fs.readFileSync(path.join(__dirname, '..', 'Chay-LC-Radar.bat'), 'utf8');
  const open = bat.indexOf('mo-neu-dang-chay.js'), prepare = bat.indexOf('package-radar.js prepare');
  assert.ok(open > 0 && open < prepare);
});
