'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-ease-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const accHealth = require('../src/acc-health'), accEase = require('../src/acc-ease');
const db = new DB(), st = new PostStore(db), x = db.db;
const HOUR = 3600e3, DAY = 24 * HOUR;
const noon = new Date(2026, 11, 27, 12).getTime();
const S = () => st.settings();
db.saveSettings({ postRampMax: 120, postAccTargets: {}, postUpWindow: ['00:00', '23:59'],
  postRamp: { ba: { cap: 100, since: noon }, gb: { cap: 100, since: noon }, er: { cap: 100, since: noon } } });

test('acc chưa từng bị dừng thì chạy như cũ', () => {
  assert.equal(accEase.step(x, 'gb', S(), noon), null);
  assert.ok(st.limitFor('gb', S(), noon) > 25);
  assert.equal(st.upAllowedNow('gb', S(), noon), true);
});

test('hết nghỉ thì 3 ngày đầu tối đa 10, 15, 25 nhóm và chưa up, rồi chạy bình thường', () => {
  accHealth.record(x, 'ba', { kind: 'facebook', until: noon }, noon - 2 * DAY);
  for (const [i, limit] of accEase.STEPS.entries()) {
    const t = noon + i * DAY + HOUR;
    assert.deepEqual([st.limitFor('ba', S(), t), accEase.step(x, 'ba', S(), t).day, st.upAllowedNow('ba', S(), t)], [limit, i + 1, false]);
  }
  const after = noon + 3 * DAY + HOUR;
  assert.equal(accEase.step(x, 'ba', S(), after), null);
  assert.ok(st.limitFor('ba', S(), after) > 25);
  assert.equal(st.upAllowedNow('ba', S(), after), true);
});

test('đang nghỉ thì lịch xếp trước đã dùng mức của ngày đầu; mức cũ thấp hơn thì giữ mức cũ', () => {
  assert.equal(st.limitFor('ba', S(), noon - DAY), 10);
  db.saveSettings({ postAccTargets: { ba: 6 } });
  assert.equal(st.targetOf('ba', S()), 6);
  assert.equal(st.limitFor('ba', S(), noon + HOUR), 6);
  db.saveSettings({ postAccTargets: {} });
});

test('bấm Bỏ tạm nghỉ sớm vẫn phải chạy nhẹ, tính từ lúc bỏ; đăng dò kéo dài thì tính từ mốc mới', () => {
  accHealth.record(x, 'er', { kind: 'facebook', until: noon + 5 * DAY }, noon - DAY);
  db.saveSettings({ postPausedUntil: { er: noon + 7 * DAY } });
  assert.equal(accEase.step(x, 'er', S(), noon + 7 * DAY + HOUR).day, 1);
  accHealth.record(x, 'er', { kind: 'resume', until: noon }, noon);
  db.saveSettings({ postPausedUntil: {} });
  assert.equal(accEase.step(x, 'er', S(), noon + HOUR).day, 1);
  assert.equal(accEase.step(x, 'er', S(), noon + 4 * DAY), null);
});

test('chỉ nghỉ up hoặc đăng dò thì không tính là bị dừng', () => {
  for (const kind of ['up', 'probe']) accHealth.record(x, 'gb', { kind, until: noon }, noon - HOUR);
  assert.equal(accEase.step(x, 'gb', S(), noon + HOUR), null);
});

test('tắt được trong Cài đặt', () => {
  db.saveSettings({ postEase: false });
  assert.equal(accEase.step(x, 'ba', S(), noon + HOUR), null);
  db.saveSettings({ postEase: true });
  assert.equal(accEase.step(x, 'ba', S(), noon + HOUR).limit, 10);
});

test('hai câu tự bình luận của một acc cách nhau 5 phút, trả lời khách không phải chờ và không bị tính', () => {
  const add = (acc, kind, t) => x.prepare('INSERT INTO pact (acc, kind, t) VALUES (?, ?, ?)').run(acc, kind, t);
  assert.equal(accEase.ownWait(x, 'gb', noon), 0);
  add('gb', 'reply', noon);
  assert.equal(accEase.ownWait(x, 'gb', noon), 0);
  add('gb', 'first', noon);
  assert.equal(accEase.ownWait(x, 'gb', noon + 60e3), 4 * 60e3);
  assert.equal(accEase.ownWait(x, 'ba', noon + 60e3), 0, 'acc khác không bị ảnh hưởng');
  assert.equal(accEase.ownWait(x, 'gb', noon + 5 * 60e3), 0);
  add('gb', 'up', noon + 5 * 60e3);
  assert.ok(accEase.ownWait(x, 'gb', noon + 6 * 60e3) > 0);
});

test('tỷ lệ up có tác dụng: up dùng đúng phần đã chia trong lượt bình luận của ngày', () => {
  const cap = st.commentCap('gb', S()), used = st.countToday('gb', 'up');
  for (const share of [0.2, 0.6, 1]) {
    db.saveSettings({ postUpShare: share });
    assert.equal(st.upBudget('gb', S()) + used, Math.round(cap * share));
  }
});

test('up và bình luận đầu chia nhau đúng một phần lượt; tắt một bên thì bên kia dùng hết', () => {
  const cap = st.commentCap('gb', S()), up = () => st.upBudget('gb', S()) + st.countToday('gb', 'up'), first = () => st.firstBudget('gb', S()) + st.countToday('gb', 'first');
  for (const share of [0.1, 0.35, 0.9]) {
    db.saveSettings({ postFirstOn: true, postUpOn: true, postUpPerDay: 2, postUpShare: share });
    assert.equal(up() + first(), cap);
    assert.equal(up(), Math.round(cap * share));
  }
  db.saveSettings({ postFirstOn: false });
  assert.equal(up(), cap);
  assert.deepEqual(st.readyFirst('gb', S(), Date.now()), []);
  db.saveSettings({ postFirstOn: true, postUpOn: false });
  assert.equal(first(), cap);
});
