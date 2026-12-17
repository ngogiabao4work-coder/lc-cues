'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-rev-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { publicationReport } = require('../src/post-report');
const db = new DB(), st = new PostStore(db), x = db.db;
const H = 3600e3, now = Date.now();
const add = (acc, status, postedAt, extra = {}) => x.prepare('INSERT INTO ppost (jobId,acc,gid,status,link,postedAt,reviewTries,reviewedAt,reason) VALUES (1,?,?,?,?,?,?,?,?)')
  .run(acc, extra.gid || 'g1', status, '', postedAt, extra.tries || 0, extra.reviewedAt || 0, extra.reason || '').lastInsertRowid;

test('thử đủ 3 lần sau 72 giờ vẫn chưa rõ thì hết hạn; chưa đủ 3 lần hoặc chưa quá 72 giờ thì giữ', () => {
  const a = add('ba', 'khong_ro', now - 80 * H, { tries: 3 });
  const b = add('ba', 'khong_ro', now - 80 * H, { tries: 2 });
  const c = add('ba', 'khong_ro', now - 10 * H, { tries: 3 });
  const d = add('ba', 'khong_ro', now - 8 * 86400e3, { tries: 0 });
  assert.equal(st.expireReviews(now), 2);
  const stat = id => x.prepare('SELECT status FROM ppost WHERE id=?').get(id).status;
  assert.equal(stat(a), 'het_han'); assert.equal(stat(b), 'khong_ro'); assert.equal(stat(c), 'khong_ro'); assert.equal(stat(d), 'het_han');
});

test('đối soát nền: mỗi acc tối đa N lượt mỗi giờ, acc khác không bị ảnh hưởng', () => {
  db.saveSettings({ postReviewPerHour: 2 });
  add('er', 'khong_ro', now - H, { reviewedAt: now - 600e3 }); add('er', 'khong_ro', now - H, { reviewedAt: now - 1200e3 });
  assert.equal(st.reviewBudget('er', st.settings(), now), 0);
  assert.equal(st.reviewBudget('gb', st.settings(), now), 2);
  add('er', 'khong_ro', now - H, { reviewedAt: now - 2 * H });   // quá 1 giờ thì không tính
  assert.equal(st.reviewBudget('er', st.settings(), now), 0);
  db.saveSettings({ postReviewPerHour: 99 }); assert.equal(st.settings().reviewPerHour, 60);
});

test('đối soát nền chọn lượt mới nhất trước', () => {
  const older = add('gb', 'khong_ro', now - 50 * H, { gid: 'gold' }), newer = add('gb', 'khong_ro', now - 2 * H, { gid: 'gnew' });
  assert.equal(st.reviewDue('gb', now).id, newer);
  assert.notEqual(older, newer);
});

test('báo cáo thống kê nguyên nhân chưa rõ theo acc và gắn cờ nhóm trên 30%', () => {
  for (let i = 0; i < 6; i++) add('ba', i < 4 ? 'khong_ro' : 'ok', now - H, { gid: 'gweak', reason: i < 4 ? 'Khung đăng chưa đóng sau 75 giây' : '' });
  const rep = publicationReport(st, new URLSearchParams('days=7'), now + 1000);
  const why = rep.uncertainWhy.find(w => w.acc === 'ba' && /Khung đăng/.test(w.why));
  assert.ok(why && why.n >= 4);
  assert.ok(rep.weakGroups.some(g => g.gid === 'gweak' && g.unclear >= 4));
});
