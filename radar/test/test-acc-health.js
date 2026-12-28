'use strict';
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-health-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const health = require('../src/acc-health');
const H = 3600000, DAY = 24 * H, now = Date.now();
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

function fixture(t) {
  const db = new DB(':memory:'), eng = new PostEngine(db), st = eng.store, x = st.x;
  t.after(() => x.close());
  const add = x.prepare('INSERT INTO ppost (acc,gid,status,link,postedAt,confirmedAt,reviewedAt,reason) VALUES (?,?,?,?,?,?,?,?)');
  let n = 1;
  const post = (acc, gid, status, { age = 48, seen = 24, reason = '' } = {}) => {
    const at = now - age * H, live = status === 'ok';
    add.run(acc, gid, status, live ? `https://www.facebook.com/groups/${gid}/posts/${n++}` : '', at, live ? at + H : 0, at + seen * H, reason);
  };
  const many = (acc, groups, each, status, more) => { for (let g = 1; g <= groups; g++) for (let i = 0; i < each; i++) post(acc, 'g' + g, status, more); };
  const log = (acc, gid, status, msg, jobId = 1) => st.log({ acc, gid, jobId, status, msg });
  return { db, eng, st, x, post, many, log, judge: (acc = 'ba') => health.judge(x, acc, now) };
}

test('acc khác lên mà acc này không lên trong cùng nhóm thì phải dừng', t => {
  const f = fixture(t);
  f.many('gb', 5, 3, 'ok');
  f.many('ba', 5, 2, 'cho_duyet');
  assert.equal(f.judge().level, 'stop');
  assert.match(f.judge().text, /5 nhóm mà acc khác lên bình thường, acc này gửi 10 bài chỉ lên 0/);
  assert.equal(f.judge('gb').level, 'ok');
  assert.equal(f.judge('gb').text, 'Bài lên bình thường.');
});

test('nhóm duyệt mọi người thì không đổ lỗi cho acc', t => {
  const f = fixture(t);
  f.many('gb', 12, 3, 'cho_duyet');
  f.many('ba', 12, 3, 'cho_duyet');
  assert.equal(f.judge().level, 'watch', 'cả hai cùng không lên thì phải nhắc xem lại, không được báo ổn');
  assert.match(f.judge().text, /acc nào gửi cũng không lên/);
  f.many('ba', 12, 6, 'ok', { age: 30 });
  assert.equal(f.judge().level, 'ok', 'acc này lên được ở nhóm đó thì không phải nhóm duyệt mọi người');
});

test('không có acc để so thì cần nhiều bài và tỷ lệ thấp hẳn', t => {
  const f = fixture(t);
  f.many('ba', 9, 2, 'tu_choi');
  assert.equal(f.judge().level, 'watch');
  f.many('ba', 9, 1, 'da_go');
  assert.equal(f.judge().level, 'stop');
  assert.match(f.judge().text, /cũng có thể do nhóm duyệt bài/);
});

test('lượt app chưa kiểm được, vừa gửi hoặc em bỏ qua thì không tính là bài hỏng', t => {
  const f = fixture(t);
  f.many('ba', 10, 3, 'khong_ro');
  f.many('ba', 10, 3, 'cho_duyet', { age: 5, seen: 4 });
  f.many('ba', 10, 3, 'khong_thay', { reason: 'Em bấm Bỏ qua đối soát' });
  assert.deepEqual([f.judge().level, f.judge().sent], ['few', 0]);
});

test('tự dừng: nghỉ 72 giờ, hạ mức một lần, bỏ tạm nghỉ thì đếm lại từ đầu', t => {
  const f = fixture(t), S = () => f.st.settings();
  f.many('gb', 5, 3, 'ok');
  f.many('ba', 5, 2, 'cho_duyet');
  f.db.saveSettings({ postRamp: { ba: { cap: 100, since: now, lastWarn: 0 } } });
  f.eng.checkHealth(S());
  assert.ok(f.st.paused('ba') && !f.st.paused('gb') && !f.st.paused('er'));
  assert.ok(Math.abs(S().pausedUntil.ba - Date.now() - 72 * H) < 60e3);
  assert.equal(S().ramp.ba.cap, 40);
  const row = health.report(f.st).accounts.find(a => a.acc === 'ba');
  assert.equal(row.events.length, 1);
  assert.match(row.pauseText, /acc khác lên bình thường/);
  f.st.onWarn('ba', { kind: 'manual', until: health.restrictUntil(new Date(now + 9 * DAY).toLocaleDateString('sv')) });
  assert.equal(S().ramp.ba.cap, 40, 'ghi thêm ngày lúc đang nghỉ không hạ mức lần nữa');
  assert.ok(S().pausedUntil.ba > now + 8 * DAY);
  f.st.unpause('ba');
  assert.equal(f.st.paused('ba'), false);
  f.eng._healthAt = 0;
  f.eng.checkHealth(S());
  assert.equal(f.st.paused('ba'), false, 'bài cũ không làm acc bị dừng lại ngay');
});

test('nhiều nhóm khác nhau liền nhau không cho đăng mới tính, một nhóm lỗi nhiều lần thì không', t => {
  const f = fixture(t), msg = 'Không thấy ô "Bạn viết gì đi…" (nhóm khoá đăng / giao diện khác)';
  for (let i = 0; i < 26; i++) f.log('ba', 'g1', 'loi', msg);
  assert.equal(health.refusedText(f.x, 'ba'), '');
  for (const g of ['g2', 'g3', 'g4']) f.log('ba', g, 'loi', g === 'g3' ? 'Nút Đăng không sáng · ảnh: a.png' : msg, g === 'g3' ? 2 : 1);
  assert.match(health.refusedText(f.x, 'ba'), /4 nhóm khác nhau/);
  f.log('ba', 'g5', 'khong_ro', 'Không có link: Facebook đã nhận bài (mã 1)');
  assert.equal(health.refusedText(f.x, 'ba'), '', 'có bài lọt thì đếm lại');
  for (const g of ['g1', 'g2', 'g3', 'g4']) f.log('gb', g, 'loi', "Cannot read properties of null (reading 'goto')");
  assert.equal(health.refusedText(f.x, 'gb'), '', 'lỗi của app không phải Facebook chặn');
});

test('up không xác nhận được lặp lại thì nghỉ lâu dần, ngày ghi hạn chế phải hợp lệ', t => {
  const f = fixture(t);
  assert.deepEqual([1, 2, 3, 4].map(() => health.upRest(f.x, 'er')), [6, 24, 72, 72]);
  assert.equal(health.upRest(f.x, 'er', now + 5 * DAY), 6);
  for (const bad of ['', '2026-02-31', '2020-01-01', '2099-01-01', null]) assert.throws(() => health.restrictUntil(bad), e => e.http === 400);
  assert.equal(new Date(health.restrictUntil(new Date(now).toLocaleDateString('sv'), new Date(new Date(now).setHours(8)).getTime())).getHours(), 23);
});

test('chữ Facebook đọc lẫn nút bấm được đổi thành câu dễ hiểu, lời em tự ghi thì giữ nguyên', t => {
  const f = fixture(t), last = () => health.report(f.st, now).accounts[0].events[0].text;
  f.db.saveSettings({ postAccounts: [{ id: 'ba', name: 'Ba' }] });
  for (const [text, want] of [
    ['Thêm nhómChỉnh sửa Để bảo vệ cộng đồng khỏi spam, chúng tôi giới hạn tần suất bạn đăng bài', /^Facebook giới hạn tần suất/],
    ['Xác nhận danh tính của bạnTiếp tục', /^Facebook đòi xác minh danh tính/],
    ['Câu lạ chưa gặp', /^Câu lạ chưa gặp$/]
  ]) {
    health.record(f.x, 'ba', { kind: 'facebook', until: now + H, text }, now);
    assert.match(last(), want);
  }
  health.record(f.x, 'ba', { kind: 'manual', until: now + H, text: 'Em báo bị hạn chế' }, now);
  assert.equal(last(), 'Em báo bị hạn chế');
});
