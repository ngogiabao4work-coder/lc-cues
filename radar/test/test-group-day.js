'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-gday-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const db = new DB(), st = new PostStore(db);
const log = (acc, gid, t, status = 'ok') => db.db.prepare('INSERT INTO plog (runId,jobId,acc,gid,url,name,status,msg,text,t) VALUES (0,1,?,?,?,?,?,?,?,?)').run(acc, gid, '', '', status, '', '', t);
const now = new Date(); now.setHours(12, 0, 0, 0); const noon = now.getTime();

test('đếm bài trong ngày của nhóm, cộng cả 3 acc và bài đã xếp lịch', () => {
  log('ba', 'g1', noon - 3600e3); log('gb', 'g1', noon - 7200e3); log('er', 'g1', noon - 1000, 'loi'); log('ba', 'g2', noon - 1000);
  assert.equal(st.groupDayCount('g1', noon), 2);   // lượt lỗi không tính
  assert.equal(st.groupDayCount('g2', noon), 1);
  const sim = { gd: new Map([['g1', [noon + 3600e3]]]) };
  assert.equal(st.groupDayCount('g1', noon, sim), 3);
});

test('v5.32.1: có acc thì chỉ đếm bài của acc đó, kể cả bài đã xếp lịch', () => {
  log('ba', 'g4', noon - 3600e3); log('ba', 'g4', noon - 7200e3); log('gb', 'g4', noon - 1000); log('er', 'g4', noon - 2000);
  assert.equal(st.groupDayCount('g4', noon), 4);
  assert.equal(st.groupDayCount('g4', noon, null, 'ba'), 2);
  assert.equal(st.groupDayCount('g4', noon, null, 'gb'), 1);
  const sim = { gd: new Map([['g4', [noon + 3600e3, noon + 7200e3]]]), g: new Map([['ba|g4', [noon + 3600e3]], ['gb|g4', [noon + 7200e3]]]) };
  assert.equal(st.groupDayCount('g4', noon, sim, 'ba'), 3);
  assert.equal(st.groupDayCount('g4', noon, sim, 'er'), 1);
  assert.deepEqual(st.withPlanContext(() => [st.groupDayCount('g4', noon, null, 'ba'), st.groupDayCount('g4', noon, null, 'gb'), st.groupDayCount('g4', noon)]), [2, 1, 4]);
});

test('v5.32.1: nhóm đủ 3 bài của acc khác vẫn còn chỗ cho acc này', () => {
  db.saveSettings({ postGroupDayMax: 3 });
  for (const acc of ['gb', 'er']) for (let i = 1; i <= 3; i++) log(acc, 'g5', noon - i * 600e3);
  const s = st.settings();
  assert.ok(st.groupDayCount('g5', noon, null, 'ba') < s.groupDayMax);
  assert.ok(st.groupDayCount('g5', noon, null, 'gb') >= s.groupDayMax);
});

test('qua ngày mới thì đếm lại từ đầu', () => {
  log('ba', 'g3', noon - 26 * 3600e3);
  assert.equal(st.groupDayCount('g3', noon), 0);
  assert.equal(st.groupDayCount('g3', noon - 26 * 3600e3), 1);
});

test('cài đặt groupDayMax mặc định 3 và chỉnh được 1-10', () => {
  assert.equal(st.settings().groupDayMax, 3);
  db.saveSettings({ postGroupDayMax: 1 }); assert.equal(st.settings().groupDayMax, 1);
  db.saveSettings({ postGroupDayMax: 99 }); assert.equal(st.settings().groupDayMax, 10);
});
