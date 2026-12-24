// v4.3.33: mục tiêu gửi/ngày riêng từng acc
const test = require('node:test'), assert = require('node:assert');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const scratch = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(scratch, 'lcr-acc-target-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => {
  if (path.dirname(fs.realpathSync(dir)) === scratch) fs.rmSync(dir, { recursive: true, force: true });
});
const { PostStore } = require('../src/poster.js');
const { DB } = require('../src/db.js');
test('mục tiêu riêng từng acc: giới hạn theo acc, không cắt acc khác, không vượt mức an toàn tuần', t => {
  const db = new DB(path.join(dir, 'r.db'));
  t.after(() => db.db.close());
  const st = new PostStore(db);
  db.saveSettings({ postRampMax: 150, postRamp: { ba: { cap: 150, since: Date.now(), lastWarn: 0 }, gb: { cap: 120, since: Date.now(), lastWarn: 0 } }, postAccTargets: { ba: 150, gb: 300 }, postDailyTarget: 0 });
  const s = st.settings();
  assert.equal(st.targetOf('ba', s), 150);
  assert.equal(st.limitFor('ba', s), 150);          // mục tiêu = mức an toàn → đủ 150, không lệch ngẫu nhiên
  assert.equal(st.limitFor('gb', s), 120);          // mục tiêu cao hơn mức an toàn tuần → giữ 120
  assert.equal(st.targetOf('er', s), 0);
  assert.equal(st.limitFor('er', s), st.capFor('er', s).cap);   // không đặt → như cũ
});
