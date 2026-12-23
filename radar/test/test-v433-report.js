'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const scratch = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(scratch, 'lcr433-test-'));
process.env.LCR_DATA_DIR = data;
test.after(() => { if (path.dirname(fs.realpathSync(data)) === scratch) fs.rmSync(data, { recursive: true, force: true }); });
const { DB } = require('../src/db');
const { PostStore, dayKey } = require('../src/poster');
const { publicationReport, notionPostingDates } = require('../src/post-report');

function setup(t) {
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  t.after(() => x.close());
  return { db, store, x };
}

test('giữ chỗ up và bình luận đầu chỉ đếm lần thử, đếm đăng khi có mã đọc lại', t => {
  const { store, x } = setup(t), now = Date.now(), limit = new URLSearchParams();
  const row = x.prepare("INSERT INTO ppost (acc,gid,postedAt,status,upsMax,nextUpAt,firstAt,link) VALUES ('ba','g',?,'ok',1,1,1,'https://www.facebook.com/groups/g/posts/42')").run(now);
  const id = Number(row.lastInsertRowid), post = () => x.prepare('SELECT * FROM ppost WHERE id=?').get(id);
  const up = store.reserveComment(post(),'up','Còn món em nhé');
  const first = store.reserveComment(post(),'first','Giá 2 triệu');
  assert.ok(up && first);
  assert.equal(store.countToday('ba','up'),1);
  assert.equal(store.upSummary().done7,0);
  assert.equal(store.upSummary().attempted7,1);
  assert.equal(store.upSummary().firstDone7,0);
  assert.equal(store.confirmPublicationComment(id,up,''),false);
  assert.equal(store.confirmPublicationComment(id,up,'90'),true);
  assert.equal(store.confirmPublicationComment(id,first,'90'),false);
  assert.equal(store.confirmPublicationComment(id,first,'91'),true);
  assert.equal(store.upSummary().done7,1);
  assert.equal(store.upSummary().firstDone7,1);
  const report = publicationReport(store,limit);
  assert.deepEqual(report.commentTotals.up,{attempted:1,published:1});
  assert.deepEqual(report.commentTotals.first,{attempted:1,published:1});
  assert.equal(report.comments.find(c=>c.kind==='up').commentId,'90');
  assert.equal(post().firstDone,1);
});

test('Ngày đăng ưu tiên lúc bài lên, rồi giờ xác nhận, rồi giờ gửi', t => {
  const { db, x } = setup(t);
  const start = new Date(2026,11,7,23,50).getTime(), on = new Date(2026,11,8,0,15).getTime(), confirmed = new Date(2026,11,9,8).getTime();
  const items = ['published','confirmed','sent'];
  db.upsertItems(items.map(id=>({id,name:id,status:'Còn hàng'})));
  const add = x.prepare("INSERT INTO ppost (itemId,gid,postedAt,publishedAt,confirmedAt,status,link) VALUES (?, 'g', ?, ?, ?, 'ok', 'https://www.facebook.com/groups/g/posts/42')");
  add.run('published',start,on,confirmed);
  add.run('confirmed',start,0,confirmed);
  add.run('sent',start,0,0);
  const result = new Map(notionPostingDates(x, start-1).map(r=>[r.id,dayKey(r.at)]));
  assert.equal(result.get('published'),'2026-12-08');
  assert.equal(result.get('confirmed'),'2026-12-09');
  assert.equal(result.get('sent'),'2026-12-07');
});

test('báo cáo lưu đủ ba mốc và nhận diện nguồn xác nhận', t => {
  const { store, x } = setup(t), now=Date.now();
  const sources = ['Radar thấy bài trên nhóm (khớp chữ)','Em xác nhận bằng link bài Facebook','Facebook ghi nhận bài trong mục Đã đăng'];
  const insert = x.prepare("INSERT INTO ppost(gid,postedAt,publishedAt,confirmedAt,link,status,reason) VALUES('g',?,?,?,?,'ok',?)");
  for (const [i,note] of sources.entries()) insert.run(now-3000,now-2000,now-1000,'https://www.facebook.com/groups/g/posts/'+(100+i),note);
  const rows = publicationReport(store,new URLSearchParams()).attempts.reverse();
  assert.deepEqual(rows.map(r=>r.confirmationSource),['radar','manual','facebook']);
  assert.ok(rows.every(r=>r.postedAt < r.publishedAt && r.publishedAt < r.confirmedAt));
});

test('Hôm nay và Hôm qua dùng hai mốc nửa đêm giờ Việt Nam cho mọi nguồn báo cáo', t => {
  const { store, x } = setup(t);
  const now = Date.parse('2026-12-12T03:25:00+07:00');
  const midnight = Date.parse('2026-12-12T00:00:00+07:00');
  const yesterday = midnight - 86400000;
  const insert = x.prepare('INSERT INTO ppost (acc,gid,postedAt,status,link,confirmedAt) VALUES (?, ?, ?, ?, ?, ?)');
  const sent = (at, status, link = '', confirmedAt = 0) =>
    Number(insert.run('ba', 'g', at, status, link, confirmedAt).lastInsertRowid);
  const link = 'https://www.facebook.com/groups/g/posts/42';
  sent(yesterday - 1, 'ok', link);
  const live = sent(yesterday, 'ok', link, yesterday);
  sent(yesterday + 1, 'mat', link, yesterday);
  const uncertain = sent(yesterday + 2, 'khong_ro');
  const legacy = sent(yesterday + 3, null);
  sent(midnight - 2, 'cho_duyet');
  sent(midnight - 1, 'khong_thay');
  const today = sent(midnight, 'ok', link);
  sent(midnight + 86400000, 'ok', link);
  const comment = x.prepare("INSERT INTO pact (postId,t,kind,facebookCommentId) VALUES (?,?, 'first',?)");
  comment.run(live, yesterday - 1, '10');
  comment.run(live, yesterday, '11');
  comment.run(live, midnight, '12');
  const stopped = x.prepare("INSERT INTO plog (t, publicationId,status,msg) VALUES (?,0,'loi',?)");
  stopped.run(yesterday, 'Vướng hôm qua');
  stopped.run(midnight, 'Vướng hôm nay');

  const report = (days, status = '') => publicationReport(store, new URLSearchParams({ days, status }), now);
  const past = report('yesterday');
  assert.deepEqual(past.dayKeys, ['2026-12-11']);
  assert.equal(past.since, yesterday);
  assert.equal(past.until, midnight);
  assert.deepEqual(past.total, {
    attempts: 6, posts: 1, needsFix: 0, approved: 2, pending: 1, notPublished: 0, removed: 1,
    uncertain: 2, expired: 0, notFound: 1, buyers: 0, cmts: 0
  });
  assert.equal(past.matched, 6);
  assert.equal(past.attempts.length, 6);
  assert.deepEqual(past.byDay.map(r => [r.day, r.attempts, r.posts]), [['2026-12-11', 6, 1]]);
  assert.deepEqual(past.comments.map(c => c.commentId), ['11']);
  assert.equal(past.commentTotals.first.attempted, 1);
  assert.deepEqual(past.commentsByDay.map(r => [r.day, r.n]), [['2026-12-11', 1]]);
  assert.deepEqual(past.beforeSend.map(r => r.msg), ['Vướng hôm qua']);
  const review = report('yesterday', 'review');
  assert.deepEqual(review.total, past.total);
  assert.equal(review.matched, 2);
  assert.deepEqual(review.attempts.map(r => r.id), [legacy, uncertain]);
  const current = report('today');
  assert.deepEqual(current.dayKeys, ['2026-12-12']);
  assert.equal(current.total.attempts, 1);
  assert.deepEqual(current.attempts.map(r => r.id), [today]);
  assert.deepEqual(current.comments.map(c => c.commentId), ['12']);
  assert.deepEqual(current.beforeSend.map(r => r.msg), ['Vướng hôm nay']);
});

test('biểu đồ 7 và 30 ngày giữ cả ngày ở rìa kỳ và dùng cùng số lượt với danh sách', t => {
  const { store, x } = setup(t);
  const now = Date.parse('2026-12-12T03:25:00+07:00'), day = 86400000;
  const insert = x.prepare("INSERT INTO ppost (acc,gid,postedAt,status) VALUES ('ba','g',?,'khong_ro')");
  for (const at of [now - 30 * day - 1, now - 30 * day, now - 7 * day - 1, now - 7 * day, now, now + 1]) insert.run(at);
  for (const [days, count, firstDay] of [[7, 2, '2026-12-05'], [30, 4, '2026-11-12']]) {
    const r = publicationReport(store, new URLSearchParams({ days, status: 'review' }), now);
    assert.equal(r.dayKeys[0], firstDay);
    assert.equal(r.dayKeys.length, days + 1);
    assert.equal(r.total.attempts, count);
    assert.equal(r.matched, count);
    assert.equal(r.attempts.length, count);
    assert.ok(r.byDay.every(row => r.dayKeys.includes(row.day)));
    assert.equal(r.byDay.reduce((sum, row) => sum + row.attempts, 0), count);
  }
});
