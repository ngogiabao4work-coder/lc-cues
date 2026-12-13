// v4.3.33: mục tiêu gửi/ngày riêng từng acc
const test = require('node:test'), assert = require('node:assert');
const { PostStore } = require('../src/poster.js');
const { DB } = require('../src/db.js');
const os = require('os'), path = require('path'), fs = require('fs');
test('mục tiêu riêng từng acc: giới hạn theo acc, không cắt acc khác, không vượt mức an toàn tuần', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-'));
  const db = new DB(path.join(dir, 'r.db'));
  const st = new PostStore(db);
  db.saveSettings({ postRamp: { ba: { cap: 150, since: Date.now(), lastWarn: 0 }, gb: { cap: 120, since: Date.now(), lastWarn: 0 } }, postAccTargets: { ba: 150, gb: 300 }, postDailyTarget: 0 });
  const s = st.settings();
  assert.equal(st.targetOf('ba', s), 150);
  assert.equal(st.limitFor('ba', s), 150);          // mục tiêu = mức an toàn → đủ 150, không lệch ngẫu nhiên
  assert.equal(st.limitFor('gb', s), 120);          // mục tiêu cao hơn mức an toàn tuần → giữ 120
  assert.equal(st.targetOf('er', s), 0);
  assert.equal(st.limitFor('er', s), st.capFor('er', s).cap);   // không đặt → như cũ
});
