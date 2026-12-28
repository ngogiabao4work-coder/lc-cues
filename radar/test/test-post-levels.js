'use strict';
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-levels-'));
const { DB, DEFAULT_SETTINGS } = require('../src/db');
const { PostStore } = require('../src/poster');
const levels = require('../src/post-levels');
const db = new DB(), st = new PostStore(db);
after(() => { db.db.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }); });

test('bấm một mức thì đặt đủ các số, mục tiêu riêng của acc theo mức mới, câu mẫu và giờ giữ nguyên', () => {
  db.saveSettings({ postAccounts: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], postAccTargets: { a: 90 }, postWindow: ['06:00', '22:00'], postUpTexts: ['còn ạ'] });
  for (const { id, max } of levels.list()) {
    const next = levels.settingsFor(id, st.settings());
    for (const key of Object.keys(next)) assert.ok(key in DEFAULT_SETTINGS, key + ' phải lưu được');
    db.saveSettings(next);
    const s = st.settings();
    assert.equal(levels.current(s), id);
    assert.equal(s.rampMax, max);
    assert.equal(st.targetOf('a', s), max);
    assert.ok(!s.accTargets.b, 'acc chưa đặt mục tiêu thì để yên');
    assert.deepEqual(s.winTxt, ['06:00', '22:00']);
    assert.deepEqual(s.upTexts, ['còn ạ']);
  }
});

test('chỉnh số lần up hay tỷ lệ thì vẫn là mức đó, chỉnh số bài thì thành chỉnh riêng', () => {
  db.saveSettings(levels.settingsFor('an-toan', st.settings()));
  db.saveSettings({ postUpPerDay: 4, postUpShare: 0.8 });
  assert.equal(levels.current(st.settings()), 'an-toan');
  db.saveSettings({ postRampMax: 45 });
  assert.equal(levels.current(st.settings()), '');
});

test('mức cao dần thì đăng nhiều dần, chỉ mức cao nhất bị báo rủi ro', () => {
  const list = levels.list();
  assert.deepEqual(list.map(l => l.max), list.map(l => l.max).sort((a, b) => a - b));
  assert.deepEqual(list.map(l => l.risky), [false, false, true]);
});

test('mức lạ bị từ chối, không đụng tới cài đặt', () => {
  for (const id of ['', 'khac', undefined]) assert.throws(() => levels.settingsFor(id, st.settings()), e => e.http === 400);
});
