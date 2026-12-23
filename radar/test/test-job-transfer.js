'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./recovery-fixture');
const { moveJobs } = require('../src/job-transfer');

function add(f, over = {}) {
  return f.st.saveJob({ title:'Ngọn mẫu', acc:'ba', captions:{ ba:'Bán ngọn mẫu' }, lists:[], times:[], days:[0,1,2,3,4,5,6], groupMode:'auto', timeMode:'auto', ...over });
}

test('chuyển nhiều bài: đổi tài khoản, chép caption khi thiếu, giữ caption riêng đang có', t => {
  const f = fixture(t), a = add(f), b = add(f, { captions:{ ba:'Giọng một', gb:'Giọng hai' } }), before = f.st.job(a).updatedAt;
  const r = moveJobs(f.st, [a, b, a], 'gb');
  assert.deepEqual(r, { moved:[a, b], copied:[a], skipped:[] });
  assert.deepEqual([f.st.job(a).acc, f.st.job(a).captions], ['gb', { ba:'Bán ngọn mẫu', gb:'Bán ngọn mẫu' }]);
  assert.equal(f.st.job(b).captions.gb, 'Giọng hai');
  assert.equal(f.st.accFor(f.st.job(a)), 'gb');
  assert.ok(f.st.job(a).updatedAt > before, 'phiên đang chạy phải thấy cấu hình vừa đổi');
});

test('bài đã lên nhóm và lịch sử vẫn thuộc tài khoản đã đăng', t => {
  const f = fixture(t), id = add(f);
  f.x.prepare("INSERT INTO ppost(jobId,acc,gid,link,postedAt,status) VALUES(?,'ba','nhom-1','https://www.facebook.com/groups/1/posts/2',?,'ok')").run(id, Date.now());
  moveJobs(f.st, [id], 'gb');
  assert.equal(f.x.prepare('SELECT acc FROM ppost WHERE jobId=?').get(id).acc, 'ba');
});

test('bỏ qua kèm lý do: đã ở đó, đã bán, đang chờ chạy, ký gửi đã đóng; tài khoản lạ thì từ chối', t => {
  const f = fixture(t), same = add(f, { acc:'gb' }), sold = add(f), queued = add(f), closed = add(f, { kind:'kygui', price:1000000 }), ok = add(f);
  f.st.setSold(sold, true);
  f.x.prepare("INSERT INTO prun(jobId,acc,slot,kind,status,createdAt) VALUES(?,'ba','thử','ngay','cho',?)").run(queued, Date.now());
  const r = moveJobs(f.st, [same, sold, queued, closed, 9999, ok], 'gb', id => { if (id === closed) throw Error('Món đã đóng'); });
  assert.deepEqual(r.moved, [ok]);
  assert.deepEqual(r.skipped.map(s => [s.id, s.why]), [[same,'Đã ở tài khoản này'], [sold,'Bài đã đóng'], [queued,'Đang có lượt chạy hoặc chờ chạy'], [closed,'Món đã đóng'], [9999,'Bài không còn trong danh sách']]);
  assert.equal(f.st.job(queued).acc, 'ba');
  for (const [ids, to] of [[[ok], 'la'], [[], 'gb'], [['1'], 'gb'], [null, 'gb']]) assert.throws(() => moveJobs(f.st, ids, to), { http:400 });
});
