'use strict';
// v5.37.0: Quét Radar – chế độ quét không đè acc Trang cá nhân, acc không đọc được nhóm thì tự bỏ qua, mở lỗi thì bỏ qua lượt
const assert = require('node:assert/strict'), { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-v537-'));
const { DB } = require('../src/db');
const { Scanner, VISIT } = require('../src/scanner'), { noteRead, skippedGroups, SKIP_AFTER } = require('../src/scan-skip');
const db = new DB(':memory:');

test('Săn khách không đè acc đặt Trang cá nhân', () => {
  db.saveSettings({ scanPreset: 'san', mode: 'feed' });
  assert.equal(new Scanner(db, { id: 'a1', mode: 'home' }).cfg().mode, 'home');
  const g = new Scanner(db, { id: 'a2', mode: 'groups' }).cfg();
  assert.equal(g.mode, 'groups'); assert.equal(g.preset, 'san');
  assert.equal(new Scanner(db, { id: 'a3', mode: '' }).cfg().mode, 'groups');
});

test('3 lần liền đọc 0 bài → riêng acc đó bỏ qua nhóm 7 ngày; đọc được thì xoá', () => {
  for (let i = 1; i < SKIP_AFTER; i++) assert.equal(noteRead(db, 'a2', 'g1', 'Nhóm 1', 0), '');
  assert.equal(noteRead(db, 'a2', 'g1', 'Nhóm 1', 0), 'skip');
  assert.ok(skippedGroups(db, 'a2').has('g1'));
  assert.ok(!skippedGroups(db, 'a3').has('g1'));
  assert.ok(!skippedGroups(db, 'a2', Date.now() + 8 * 86400e3).has('g1'));
  noteRead(db, 'a4', 'g1', '', 0); noteRead(db, 'a4', 'g1', '', 12);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM scan_skip WHERE acc = 'a4'").get().n, 0);
});

test('mở nhóm lỗi thì bỏ qua lượt, không đọc trang cũ, nhả nhóm cho acc khác', async () => {
  const sc = new Scanner(db, { id: 'a2', mode: 'groups' });
  let evaluated = 0;
  sc.page = { goto: async () => { throw Error('timeout'); }, evaluate: async () => { evaluated++; return ''; }, url: () => 'https://www.facebook.com/groups/cu' };
  sc.sleep = async () => { };
  VISIT.set('g9', { acc: 'a2', t: Date.now() });
  assert.equal(await sc.scanSource({ url: 'https://www.facebook.com/groups/g9', groupId: 'g9', name: 'Nhóm 9' }, sc.cfg()), '');
  assert.equal(evaluated, 0); assert.ok(!VISIT.has('g9'));
});

test('v5.38.1: vòng quét nhóm chạy được tới hết (trước đây lỗi "skip is not defined")', async () => {
  db.saveSettings({ scanPreset: 'san' });
  db.db.prepare(`INSERT OR IGNORE INTO groups(id, name, url, active, removed) VALUES ('g77', 'Nhóm 77', 'https://www.facebook.com/groups/g77', 1, '')`).run();
  for (const mode of ['groups', 'home']) {
    const sc = new Scanner(db, { id: 'a' + mode, mode });
    let visited = 0;
    sc.launch = async () => { }; sc.closeBrowser = async () => { };
    sc.scanSource = async () => { visited++; sc.stopFlag = true; return ''; };
    await sc.run();
    assert.equal(visited, 1, mode);
  }
});
