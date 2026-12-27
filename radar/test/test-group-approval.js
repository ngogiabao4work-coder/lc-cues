'use strict';
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-approval-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { groupApproval } = require('../src/group-approval');
const { publicationReport } = require('../src/post-report');
const now = Date.parse('2026-12-20T12:00:00+07:00'), H = 3600000;
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

function fixture(t) {
  const db = new DB(':memory:'), store = new PostStore(db), x = store.x;
  t.after(() => x.close());
  db.saveSettings({ postAccounts: [{ id: 'a1', name: 'Acc Một' }, { id: 'a2', name: 'Acc Hai' }, { id: 'a3', name: 'Acc Ba' }] });
  const addPost = x.prepare(`INSERT INTO ppost (acc,gid,groupName,status,link,postedAt,publishedAt,confirmedAt,reviewedAt,reviewNote,reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const addLog = x.prepare("INSERT INTO plog (acc,gid,status,t,publicationId) VALUES (?,?,'cho_duyet',?,?)");
  const visit = x.prepare("INSERT INTO pact (acc,kind,t) VALUES (?,'review',?)");
  let n = 100;
  /* age, seen, up, fb: số giờ. seen/up/fb tính từ lúc gửi. */
  const post = (acc, gid, status, age, { seen, up, fb, held = status === 'cho_duyet', note = '', reason = '', name = 'Nhóm ' + gid } = {}) => {
    const at = now - age * H, link = up !== undefined ? `https://www.facebook.com/groups/${gid}/posts/${n++}` : '';
    const id = Number(addPost.run(acc, gid, name, status, link, at, fb === undefined ? 0 : at + fb * H, up === undefined ? 0 : at + up * H,
      seen === undefined ? 0 : at + seen * H, note, reason).lastInsertRowid);
    if (held) addLog.run(acc, gid, at, id);
    return id;
  };
  const straight = (acc, gid, ages) => ages.forEach(age => post(acc, gid, 'ok', age, { up: 0.05 }));
  const waiting = (acc, gid, ages) => ages.forEach(age => post(acc, gid, 'cho_duyet', age, { seen: age - 2 }));
  const read = (days = 30) => groupApproval(store, days, now);
  return { db, store, x, post, straight, waiting, read, visit: (acc, age) => visit.run(acc, now - age * H), group: (gid, days) => read(days).groups.find(g => g.gid === gid) };
}

test('nhóm duyệt mọi người: từ 2 acc trở lên đều chờ lâu', t => {
  const f = fixture(t);
  f.waiting('a1', 'A', [30, 50, 70]);
  f.waiting('a2', 'A', [28, 49, 60]);
  const g = f.group('A');
  assert.equal(g.advice, 'all');
  assert.match(g.text, /^Acc Một và Acc Hai đều phải chờ duyệt lâu/);
  assert.deepEqual([g.sent, g.live, g.waiting, g.notLive, g.unknown, g.oldestHours], [6, 0, 6, 0, 0, 68]);
  assert.equal(g.url, 'https://www.facebook.com/groups/A');
  assert.deepEqual(g.accs[0], { acc: 'a1', name: 'Acc Một', sent: 3, live: 0, waiting: 3, notLive: 0, unknown: 0, typicalHours: null, timed: 0, oldestHours: 68 });
});

test('chỉ một acc chờ: khuyên chuyển sang acc lên được, nêu đúng tên', t => {
  const f = fixture(t);
  f.waiting('a1', 'B', [30, 50, 70]);
  f.straight('a2', 'B', [20, 40, 60]);
  let g = f.group('B');
  assert.equal(g.advice, 'one');
  assert.equal(g.text, 'Acc Một phải chờ duyệt lâu, còn Acc Hai lên bình thường. Em thử chuyển bài sang Acc Hai.');
  f.waiting('a3', 'B', [31, 51, 71]);   // 3 acc: hai acc chờ, một acc lên
  g = f.group('B');
  assert.equal(g.advice, 'one');
  assert.match(g.text, /^Acc Một và Acc Ba phải chờ.*sang Acc Hai\.$/);
});

test('acc lúc chờ lúc không: không có acc nào lên đều thì chuyển cũng khó giúp', t => {
  const f = fixture(t);
  f.waiting('a1', 'C', [30, 50, 70]);
  f.waiting('a2', 'C', [30, 50]);
  f.straight('a2', 'C', [40, 60]);
  let g = f.group('C');
  assert.equal(g.advice, 'all');
  assert.match(g.text, /đều có bài phải chờ duyệt lâu.*khó giúp được/);
  f.straight('a3', 'C', [30, 50, 65]);
  assert.match(f.group('C').text, /^Acc Một phải chờ.*sang Acc Ba\.$/);
  f.straight('a1', 'D', [30, 50, 70]);
  f.waiting('a2', 'D', [30, 50]);
  f.straight('a2', 'D', [40, 60]);
  g = f.group('D');
  assert.equal(g.advice, 'ok');
  assert.equal(g.text, 'Acc Một lên bình thường, Acc Hai có lúc phải chờ duyệt lâu.');
});

test('nhóm vừa đổi sang duyệt bài: chỉ xét bài gần đây, không khuyên chuyển sang acc lâu rồi chưa gửi', t => {
  const f = fixture(t);
  f.straight('a1', 'E', Array.from({ length: 20 }, (_, i) => 300 + i * 20));
  f.post('a1', 'E', 'mat', 290, { up: 0.1 });
  f.waiting('a1', 'E', [30, 40, 50, 60, 70, 80, 90, 100]);
  f.straight('a2', 'E', [400, 420, 440]);
  const g = f.group('E');
  assert.equal(g.advice, 'few');
  assert.match(g.text, /Acc Hai chưa có bài mới lên trong thời gian đó/);
  f.straight('a2', 'E', [48]);
  assert.equal(f.group('E').advice, 'one');
});

test('gửi nhiều, đủ thời gian mà chưa lên bài nào: nên bỏ nhóm', t => {
  const f = fixture(t);
  f.waiting('a1', 'G', [80, 100, 120]);
  f.post('a2', 'G', 'tu_choi', 90, { seen: 10 });
  assert.notEqual(f.group('G').advice, 'never', 'mới 4 bài');
  f.post('a2', 'G', 'het_han', 200, { seen: 160, held: true });
  let g = f.group('G');
  assert.equal(g.advice, 'never');
  assert.equal(g.text, 'Đã gửi 5 bài trong 30 ngày mà chưa lên bài nào. Em nên bỏ nhóm này.');
  assert.deepEqual([g.waiting, g.notLive], [3, 2]);
  f.post('a1', 'G', 'mat', 300, { up: 1 });   // từng lên rồi mới mất thì không phải "chưa lên bài nào"
  assert.notEqual(f.group('G').advice, 'never');
  for (let i = 0; i < 5; i++) f.post('a1', 'G1', 'tu_choi', 40 + i * 30, { seen: 10 });
  assert.match(f.group('G1').text, /^Acc Một đã gửi 5 bài.*thử một bài bằng acc khác/);
});

test('chưa đủ số để so: một acc, ít bài, hoặc bài mới gửi vài giờ', t => {
  const f = fixture(t);
  f.waiting('a1', 'H', [30, 50, 70]);
  assert.equal(f.group('H').advice, 'few');
  assert.match(f.group('H').text, /Acc Một phải chờ duyệt lâu nhưng chưa có acc khác đủ bài/);
  f.waiting('a1', 'I', [4, 6, 8, 10, 12]);
  f.waiting('a2', 'I', [4, 6, 8, 10, 12]);
  const g = f.group('I');
  assert.deepEqual([g.advice, g.waiting, g.oldestHours], ['few', 10, 10]);
  assert.equal(g.text, 'Chưa đủ số để so, cần thêm bài đã có kết quả.');
  f.straight('a1', 'K', [30, 50, 70]);
  f.waiting('a2', 'K', [60]);
  assert.match(f.group('K').text, /Acc Hai có bài phải chờ duyệt lâu nhưng còn ít bài/);
});

test('lên bình thường: bài đăng thẳng không có giờ chờ, duyệt trong ngày không phải là lâu', t => {
  const f = fixture(t);
  f.straight('a1', 'L', [30, 50]);
  f.post('a1', 'L', 'ok', 70, { up: 20 });   // không rõ lúc gửi, 20 giờ sau đối soát mới thấy: trễ của app
  let g = f.group('L');
  assert.deepEqual([g.advice, g.text, g.accs[0].typicalHours, g.accs[0].timed], ['ok', 'Bài lên bình thường.', null, 0]);
  for (const [age, up] of [[40, 3], [60, 5], [80, 10]]) f.post('a2', 'L', 'ok', age, { up, held: true });
  g = f.group('L');
  assert.equal(g.advice, 'ok');
  const two = g.accs.find(a => a.acc === 'a2');
  assert.deepEqual([two.typicalHours, two.timed, two.live], [5, 3, 3]);
});

test('đối soát trễ hoặc app tắt không biến thành nhóm duyệt lâu', t => {
  const f = fixture(t);
  // gửi xong app tắt 3 ngày: chưa kiểm lại lần nào, hoặc lần kiểm cuối không đọc được trang
  for (const age of [72, 80, 90]) f.post('a1', 'M', 'cho_duyet', age);
  for (const age of [72, 80, 90]) f.post('a2', 'M', 'cho_duyet', age, { seen: age - 1, note: 'Chưa đọc được trang' });
  let g = f.group('M');
  assert.deepEqual([g.advice, g.waiting, g.oldestHours], ['few', 6, null]);
  // bài từng chờ, 60 giờ sau mới thấy đã lên nhưng acc không đối soát suốt thời gian đó
  for (const age of [100, 110, 120]) f.post('a1', 'N', 'ok', age, { up: 60, held: true });
  g = f.group('N');
  assert.deepEqual([g.advice, g.accs[0].typicalHours, g.accs[0].timed], ['few', null, 0]);
  for (let age = 120; age >= 40; age -= 5) f.visit('a1', age);   // acc vẫn đối soát đều trước đó thì con số dùng được
  const a = f.group('N').accs[0];
  assert.deepEqual([a.typicalHours, a.timed], [60, 3]);
  assert.match(f.group('N').text, /Acc Một phải chờ duyệt lâu/);
});

test('app tắt 40 giờ rồi mở lại: mọi nhóm đối soát sau đó đều không rõ giờ chờ', t => {
  const f = fixture(t);
  for (let age = 200; age >= 110; age -= 6) f.visit('a1', age);
  for (let i = 0; i < 9; i++) f.visit('a1', 70 - i / 6);   // mở lại, cứ 10 phút một nhóm
  for (const [i, gid] of ['U1', 'U2', 'U3'].entries()) {
    for (const age of [111, 113, 115]) f.post('a1', gid, 'ok', age, { up: age - 70 + (i * 3 + 1) / 6, held: true });
    f.straight('a2', gid, [100, 105, 108]);
    const g = f.group(gid);
    assert.deepEqual([g.advice, g.accs[0].typicalHours, g.accs[0].timed], ['ok', null, 0], gid);
  }
});

test('còn nhiều bài chưa rõ thì không khuyên bỏ nhóm, còn ít thì phải nói ra', t => {
  const f = fixture(t);
  f.waiting('a1', 'V', [96, 120, 144, 168, 192]);
  assert.equal(f.group('V').advice, 'never');
  f.post('a1', 'V', 'khong_ro', 30);
  let g = f.group('V');
  assert.equal(g.advice, 'never');
  assert.match(g.text, /đã gửi 6 bài trong 30 ngày, chưa thấy bài nào lên, còn 1 bài chưa rõ kết quả\./);
  assert.doesNotMatch(g.text, /chưa lên bài nào/);
  for (const [i, status] of ['ok', 'ok', 'khong_ro', 'khong_thay'].entries()) f.post('a1', 'V', status, 40 + i * 10);
  g = f.group('V');
  assert.equal(g.advice, 'few');
  assert.doesNotMatch(g.text, /bỏ nhóm|chưa lên bài nào/);
  f.waiting('a1', 'V2', [96, 120, 144, 168, 192]);
  for (const age of [90, 100]) f.post('a1', 'V2', 'cho_duyet', age, { seen: age - 1, note: 'Không mở được trang' });
  assert.equal(f.group('V2').advice, 'few', 'bài chờ mà lần kiểm cuối lỗi trang cũng là chưa rõ');
});

test('một lần đọc trang lỗi không biến acc đang chờ thành acc lên được', t => {
  const f = fixture(t);
  f.waiting('a1', 'X', [48, 96, 144, 192, 240]);
  f.straight('a2', 'X', [168, 192, 216]);
  f.waiting('a2', 'X', [30, 48, 72, 96, 120, 144]);
  assert.equal(f.group('X').advice, 'all');
  f.x.exec("UPDATE ppost SET reviewNote = 'Không mở được trang' WHERE acc = 'a2' AND status = 'cho_duyet'");
  let g = f.group('X');
  assert.equal(g.advice, 'few');
  assert.equal(g.text, 'Chưa đủ số để so: Acc Một phải chờ duyệt lâu, còn Acc Hai cũng có bài gửi hơn 1 ngày chưa lên.');
  f.x.exec("UPDATE ppost SET status = 'het_han' WHERE acc = 'a2' AND status = 'cho_duyet'");
  assert.equal(f.group('X').advice, 'few', 'hết hạn khi chưa kiểm lại được cũng vậy');
  f.straight('a3', 'X', [50, 90, 130]);
  assert.match(f.group('X').text, /còn Acc Ba lên bình thường. Em thử chuyển bài sang Acc Ba\.$/);
  f.straight('a2', 'X', [28]);   // có bài mới lên sau các bài chờ thì lại chọn được
  assert.match(f.group('X').text, /Acc Hai và Acc Ba lên bình thường/);
  f.straight('a2', 'X2', [168, 192, 216]);
  for (const age of [30, 60, 90]) f.post('a2', 'X2', 'cho_duyet', age, { seen: 10, note: 'Không mở được trang' });
  assert.equal(f.group('X2').advice, 'few', 'không báo lên bình thường khi nhiều bài mới còn treo');
});

test('đọc đúng dấu vết do chính luồng gửi và đối soát ghi lại', t => {
  const f = fixture(t), st = f.store, real = Date.now(), ids = [];
  for (const age of [30, 40, 50]) {
    const id = Number(f.x.prepare("INSERT INTO ppost (acc,gid,groupName,status,postedAt) VALUES ('a1','T','Nhóm T','gui',?)").run(real - age * H).lastInsertRowid);
    st.finishPublication(id, 'cho_duyet', '', st.settings(), 'Bài đang chờ duyệt', String(900 + age));
    st.log({ jobId: 0, acc: 'a1', gid: 'T', status: 'cho_duyet', publicationId: id });
    ids.push(id);
  }
  const row = id => f.x.prepare('SELECT * FROM ppost WHERE id = ?').get(id), acc = () => groupApproval(st, 30, Date.now()).groups[0].accs[0];
  assert.equal(acc().oldestHours, null);   // mới biết lúc gửi, chưa kiểm lại
  for (const id of ids) st.recordPublicationReview(row(id), { status: 'cho_duyet', facebookId: row(id).facebookId, reason: 'Còn chờ' });
  assert.equal(acc().oldestHours, 50);
  const p = row(ids[0]);
  st.recordPublicationReview(p, { status: 'ok', facebookId: p.facebookId, link: 'https://www.facebook.com/groups/T/posts/' + p.facebookId, publishedAt: p.postedAt + 26 * H, reason: 'Đã đăng' });
  assert.deepEqual([acc().live, acc().waiting, acc().typicalHours, acc().timed], [1, 2, 26, 1]);
});

test('ưu tiên giờ Facebook ghi trên bài, bỏ giờ em bấm xác nhận tay và giờ thẻ ước lượng của Radar', t => {
  const f = fixture(t);
  f.post('a1', 'O', 'ok', 100, { up: 70, fb: 49, held: true });
  f.post('a1', 'O', 'ok', 110, { up: 70, fb: 51 });   // không có dấu vết lúc gửi nhưng giờ trên bài muộn hơn 51 giờ
  f.post('a1', 'O', 'ok', 120, { up: 80, held: true, reason: 'Em xác nhận bằng link bài Facebook' });
  f.post('a1', 'O', 'ok', 130, { up: 8, fb: 2, held: true, reason: 'Radar thấy bài trên nhóm (khớp mã)' });
  f.post('a1', 'O', 'ok', 140, { up: 40, fb: 0.01 });   // giờ trên bài đúng lúc gửi: lên thẳng
  const a = f.group('O').accs[0];
  assert.deepEqual([a.timed, a.typicalHours], [3, 49]);   // 8, 49, 51
});

test('bài chưa đối soát hoặc không tìm thấy là chưa rõ, không phải bị từ chối', t => {
  const f = fixture(t);
  for (const [i, status] of ['gui', 'khong_ro', 'khong_thay', 'ok', 'khong_ro', 'khong_thay'].entries()) f.post(i % 2 ? 'a1' : 'a2', 'P', status, 100 + i, { seen: 90 });
  const g = f.group('P');
  assert.deepEqual([g.sent, g.unknown, g.notLive, g.live, g.waiting, g.advice], [6, 6, 0, 0, 0, 'few']);
});

test('acc đã gỡ vẫn cộng vào tổng nhưng không được khuyên chuyển sang', t => {
  const f = fixture(t);
  f.waiting('a1', 'Q', [30, 50, 70]);
  f.straight('cu', 'Q', [31, 51, 71]);
  const g = f.group('Q');
  assert.equal(g.advice, 'few');
  assert.equal(g.sent, 6);
  assert.equal(g.accs.find(a => a.acc === 'cu').name, 'cu (đã gỡ)');
  assert.doesNotMatch(g.text, /chuyển bài sang/);
});

test('số ngày xấu được đưa về 7 đến 90, DB trống không lỗi', t => {
  const f = fixture(t);
  assert.deepEqual(f.read(), { days: 30, groups: [] });
  for (const [value, days] of [[null, 30], ['', 30], ['abc', 30], ['0', 30], ['-5', 7], ['1', 7], ['14.9', 14], ['999', 90], ['Infinity', 90]]) assert.equal(f.read(value).days, days);
  f.straight('a1', 'R', [24 * 8]);
  assert.equal(f.read(7).groups.length, 0);
  f.post('a1', '', 'ok', 1, { up: 0.1, name: '' });
  assert.deepEqual(f.read(7).groups.map(g => [g.name, g.url]), [['Chưa rõ nhóm', '']]);
});

test('xếp nhóm cần xử lý lên trước, trong cùng loại thì nhiều bài chờ trước', t => {
  const f = fixture(t);
  f.straight('a1', 'ok1', [30, 50, 70]);
  f.waiting('a1', 'few1', [30]);
  f.waiting('a1', 'few2', [30, 50]);
  for (const acc of ['a1', 'a2']) f.waiting(acc, 'all1', [30, 50, 70]);
  f.waiting('a1', 'one1', [30, 50, 70]); f.straight('a2', 'one1', [30, 50, 70]);
  f.waiting('a1', 'nev1', [80, 90, 100, 110, 120]);
  assert.deepEqual(f.read().groups.map(g => g.gid), ['nev1', 'one1', 'all1', 'few2', 'few1', 'ok1']);
});

test('khoảng 20 nghìn dòng vẫn nhanh và tổng khớp danh sách lượt gửi', t => {
  const f = fixture(t);
  const kinds = ['ok', 'cho_duyet', 'khong_ro', 'tu_choi', 'khong_thay', 'het_han', 'da_go', 'mat'];
  f.x.exec('BEGIN');
  for (let i = 0; i < 20000; i++) {
    const status = kinds[i % 8], age = 1 + (i * 7) % 700;
    f.post('a' + (1 + i % 3), 'g' + i % 400, status, age, { held: i % 2 === 0 || status === 'cho_duyet', seen: Math.min(age, 40), up: ['ok', 'mat'].includes(status) ? 30 : undefined });
    if (i % 5 === 0) f.visit('a' + (1 + i % 3), age);
  }
  f.x.exec('COMMIT');
  const start = performance.now(), { groups } = f.read(), took = performance.now() - start;
  assert.equal(groups.length, 400);
  const sum = key => groups.reduce((n, g) => n + g[key], 0), { total } = publicationReport(f.store, new URLSearchParams('days=30'), now);
  assert.deepEqual([sum('sent'), sum('live'), sum('waiting'), sum('notLive'), sum('unknown')],
    [total.attempts, total.posts, total.pending, total.notPublished + total.removed + total.expired, total.uncertain + total.notFound]);
  assert.ok(took < 2000, `mất ${Math.round(took)} ms`);
  t.diagnostic(`${Math.round(took)} ms`);
});
