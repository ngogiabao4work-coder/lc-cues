'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(tmp, 'lcr-publication-review-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === tmp) fs.rmSync(dir, { recursive: true, force: true }); });

const { DB } = require('../src/db');
const { PostStore, PostEngine, dayKey } = require('../src/poster');
const { publicationLink, cardTime, assignCards } = require('../src/publication-review');
const { publicationReport } = require('../src/post-report');
const caption = 'Bán ngọn Peri, sẵn hàng ở Biên Hòa, giá một triệu tám.';

function fixture(t) {
  const db = new DB(':memory:'), x = db.db;
  db.saveSettings({ postAuto: true, postWindow: ['00:00', '23:59'], postAccounts: [{ id: 'ba', name: 'Bá Long' }] });
  const engine = new PostEngine(db);
  clearInterval(engine.timer);
  t.after(() => x.close());
  const store = engine.store;
  db.upsertItems([{ id: 'stock', name: 'Ngọn Peri', status: 'Còn hàng', price: 1800000 }]);
  const makeJob = override => store.job(store.saveJob({
    title: 'Ngọn Peri', itemId: 'stock', acc: 'ba', timeMode: 'auto', groupMode: 'auto', captions: { ba: caption }, ...override
  }));
  const job = makeJob();
  const insert = (gid, status = 'cho_duyet', link = '') => {
    const id = store.beginPublication(job, { gid, name: 'Nhóm ' + gid }, 'ba', caption);
    store.finishPublication(id, status, link, store.settings(), 'Lúc gửi');
    return x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  };
  return { db, x, engine, store, makeJob, insert };
}

test('đọc đúng link bài Facebook kể cả multi_permalinks và bỏ link bình luận làm bằng chứng đăng', () => {
  const base = 'https://www.facebook.com/groups/one';
  assert.equal(publicationLink(base + '/?multi_permalinks=123&abc=1', 'one'), base + '/posts/123');
  assert.equal(publicationLink(base + '/permalink/123/?comment_id=4', 'one', { allowComment: false }), '');
  assert.equal(publicationLink(base + '/posts/123', 'two'), '');
  assert.equal(publicationLink('https://example.com/groups/one/posts/123', 'one'), '');
  assert.equal(publicationLink(base + '/?multi_permalinks=123,456', 'one'), '');
});

test('đối soát bài cần đúng ID hoặc caption khớp duy nhất cùng thời điểm', () => {
  const now = Date.parse('2026-12-07T13:00:00+07:00'), gid = 'one';
  const p = { gid, text: caption, postedAt: now - 75 * 60000 };
  const card = (id, label, text = caption) => ({
    messages: [text], links: [{ href: `https://www.facebook.com/groups/${gid}/posts/${id}`, label }], reason: 'Lý do: Lệch chủ đề'
  });
  const matchCard = (cards, post, taken, status, at) => assignCards(cards, [{ id: 1, ...post }], taken, status, at).result.get(1) || null;
  assert.equal(matchCard([card('101', '1 ngày')], p, new Set(), 'ok', now), null);
  assert.equal(matchCard([card('101', '1 giờ', 'Bán món khác')], p, new Set(), 'ok', now), null);
  assert.equal(matchCard([card('101', '1 giờ'), card('102', '1 giờ')], p, new Set(), 'ok', now), null);
  assert.equal(matchCard([card('101', '1 giờ'), card('102', '1 giờ')], p, new Set(['102']), 'ok', now).facebookId, '101');
  assert.equal(matchCard([card('101', '1 giờ', 'Đã sửa chữ')], { ...p, facebookId: '101' }, new Set(), 'tu_choi', now).reason, 'Lý do: Lệch chủ đề');
  assert.equal(cardTime('', '1 giờ', now).exact, 0);
  assert.equal(cardTime('2026-12-07T12:10:00+07:00', '', now).exact, Date.parse('2026-12-07T12:10:00+07:00'));
  assert.equal(cardTime('', '31 Tháng 2', now), null);
});

test('báo cáo cập nhật từ chờ duyệt sang đã lên hoặc từ chối và vẫn giữ link lịch sử', t => {
  const { x, store, insert } = fixture(t);
  const p = insert('one'), failed = insert('two'), unknown = insert('three', 'khong_ro'), pending = insert('five');
  const gone = insert('four', 'ok', 'https://www.facebook.com/groups/four/posts/441');
  x.prepare("UPDATE ppost SET status='mat' WHERE id=?").run(gone.id);
  store.log({runId: 1, jobId: p.jobId, acc: p.acc, gid: p.gid, url: 'https://www.facebook.com/groups/one', status: 'cho_duyet', publicationId: p.id, msg: 'Ban đầu chờ duyệt'});
  assert.ok(store.recordPublicationReview(unknown, { note: 'Chưa thấy' }) === false);
  assert.equal(x.prepare('SELECT status FROM ppost WHERE id=?').get(unknown.id).status, 'khong_ro');
  const link = 'https://www.facebook.com/groups/one/posts/101';
  assert.ok(store.recordPublicationReview(p, { status: 'ok', facebookId: '101', link, reason: 'Facebook đã đăng' }));
  assert.equal(store.recordPublicationReview(p, { status: 'tu_choi', facebookId: '101', link: '', reason: 'Dữ liệu cũ' }), false);
  assert.ok(store.recordPublicationReview(failed, { status: 'tu_choi', facebookId: '201', link: '', reason: 'Lý do: Không đúng nội quy' }));
  const filtered = publicationReport(store, new URLSearchParams('status=pending'));
  assert.deepEqual(filtered.attempts.map(r => r.id), [pending.id]);
  assert.deepEqual(filtered.total, { attempts: 5, posts: 1, needsFix: 0, approved: 2, pending: 1, notPublished: 1, removed: 1, uncertain: 1, expired: 0, notFound: 0, buyers: 0, cmts: 0 });
  assert.equal(store.runLog(1)[0].link, link);
  assert.equal(store.runLog(1)[0].publicationStatus, 'ok');
  assert.equal(x.prepare('SELECT firstAt FROM ppost WHERE id=?').get(p.id).firstAt, 0);
  assert.equal(publicationReport(store, new URLSearchParams('status=failed')).attempts[0].reason, 'Lý do: Không đúng nội quy');
});

test('xóa một giờ lặp, phiên đã bỏ và lượt đã gửi khỏi lịch mà vẫn giữ lịch sử', async t => {
  const { engine, x, makeJob, insert, store } = fixture(t);
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const from = new Date(now); from.setHours(0, 0, 0, 0);
  const key = dayKey(now) + ' 12:00';
  const manual = makeJob({ timeMode: 'manual', times: ['12:00'], days: [0,1,2,3,4,5,6] });
  const plan = Number(x.prepare("INSERT INTO pplan(acc,day,at,size,status,userDel) VALUES('ba',?,?,3,'bo',1)").run(dayKey(now), now.getTime()).lastInsertRowid);
  const run = Number(x.prepare("INSERT INTO prun(jobId,acc,kind,status,createdAt,startedAt,total) VALUES(?,'ba','ngay','xong',?,?,1)").run(manual.id, now.getTime(), now.getTime()).lastInsertRowid);
  const p = insert('one', 'ok', 'https://www.facebook.com/groups/one/posts/812');
  store.log({runId: run, jobId: manual.id, acc: 'ba', gid: 'one', url: 'https://www.facebook.com/groups/one', status: 'ok', publicationId: p.id});
  engine.removeCalendar({ kind: 'slot', id: manual.id, slot: key });
  engine.removeCalendar({ kind: 'plan', id: plan });
  engine.removeCalendar({ kind: 'run', id: run });
  const reopened = new PostStore(store.db);
  const events = engine.calendar(from.getTime(), 2).events;
  assert.ok(!events.some(e => e.slot === key || e.planId === plan || e.run?.id === run));
  assert.ok(events.some(e => e.jobId === manual.id && e.time === '12:00'));
  assert.equal(reopened.runLog(run)[0].link, p.link);
  assert.equal(publicationReport(store,new URLSearchParams()).total.approved, 1);
  engine.runner('ba').enqueue = () => {};
  await engine.tick(now);
  assert.equal(x.prepare("SELECT status FROM prun WHERE jobId=? AND slot=?").get(manual.id,key).status, 'dung');
  store.delJob(manual.id);
  assert.equal(store.job(manual.id), null);
  assert.equal(x.prepare('SELECT title FROM pjob WHERE id=?').get(manual.id).title, manual.title);
});

test('xóa lịch đang chờ gỡ đúng mục hàng đợi, lịch đang đăng cần dừng trước', t => {
  const { engine, x } = fixture(t);
  const runner = engine.runner('ba');
  const plan = status => Number(x.prepare("INSERT INTO pplan(acc,day,at,status) VALUES('ba',?,?,?)")
    .run(dayKey(Date.now()), Date.now()+60000, status).lastInsertRowid);
  const future = plan('cho'), active = plan('dang');
  runner.queue = [{ kind: 'plan', id: future }, { kind: 'review', id: future }];
  engine.removeCalendar({ kind: 'plan', id: future });
  assert.deepEqual(runner.queue, [{ kind: 'review', id: future }]);
  assert.equal(x.prepare('SELECT userDel FROM pplan WHERE id=?').get(future).userDel, 1);
  assert.throws(() => engine.removeCalendar({ kind: 'plan', id: active }), /dừng|Dừng/);
});

test('mục tiêu gửi được giữ qua lần mở lại và tính chung các tài khoản lúc ghi lượt gửi', t => {
  const { db, x, store, makeJob } = fixture(t);
  const item = makeJob();
  db.saveSettings({ postDailyTarget: 2 });
  const newStore = new PostStore(db);
  assert.equal(newStore.settings().dailyTarget, 2);
  assert.ok(newStore.beginPublication(item, { gid: 'one' }, 'ba', caption));
  assert.ok(store.beginPublication(item, { gid: 'two' }, 'gb', caption));
  assert.equal(store.beginPublication(item, { gid: 'three' }, 'ba', caption), 0);
  assert.equal(store.sentOn(), 2);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM ppost').get().n, 2);
  db.saveSettings({ postDailyTarget: 0 });
  assert.ok(store.beginPublication(item, { gid: 'three' }, 'ba', caption));
});

test('lịch tự xếp giữ phiên khóa rồi chia phần còn lại trong mục tiêu chung', t => {
  const { db, engine, x, store, makeJob } = fixture(t);
  db.saveSettings({ postDailyTarget: 13, postAccounts: [{ id: 'ba', name: 'Tài khoản 1' }, { id: 'gb', name: 'Tài khoản 2' }] });
  const a = makeJob({ acc: 'ba', captions: { ba: caption } });
  const b = makeJob({ acc: 'gb', captions: { gb: caption } });
  const list = (id, n) => Array.from({ length: n }, (_, i) => ({ gid: id + i, name: 'Nhóm ' + i, url: 'https://www.facebook.com/groups/' + id + i }));
  const groups = new Map([[a.id, list('a', 30)], [b.id, list('b', 30)]]);
  store.groupsOf = job => groups.get(job.id) || [];
  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(12, 0, 0, 0);
  const day = dayKey(next);
  const tasks = groups.get(b.id).slice(0, 4).map(g => ({ ...g, jobId: b.id, title: b.title }));
  const id = Number(x.prepare("INSERT INTO pplan(acc,day,at,size,status,locked,tasks) VALUES('gb',?,?,4,'cho',1,?)")
    .run(day, next.getTime(), JSON.stringify(tasks)).lastInsertRowid);
  engine.replan();
  const scheduled = engine.plannedSends(day);
  assert.equal(scheduled.reduce((sum, row) => sum + row.n, 0), 13);
  // v4.3: mục tiêu chung chia đều theo tổng việc mỗi acc (phiên khoá của gb tính vào phần của gb)
  const by = Object.fromEntries(scheduled.map(r => [r.acc, r.n]));
  assert.ok(Math.abs(by.ba - by.gb) <= 1 && by.gb >= 4, JSON.stringify(by));
  assert.equal(x.prepare('SELECT at FROM pplan WHERE id = ?').get(id).at, next.getTime());
  db.saveSettings({ postDailyTarget: 200 });
  engine.replan();
  assert.ok(engine.plannedSends(day).reduce((sum, row) => sum + row.n, 0) <= store.capFor('ba', store.settings(), next.getTime()).cap + store.capFor('gb', store.settings(), next.getTime()).cap);
});

for (const peakFocus of [false, true]) {
  test(`xếp sớm trước phiên khóa để đủ 19 lượt khi ${peakFocus ? 'bật' : 'tắt'} ưu tiên giờ đông`, t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 8, 9).getTime() });
    t.mock.method(Math, 'random', () => 0.5);
    const { db, x, engine, store } = fixture(t);
    db.saveSettings({ postWindow: ['18:00', '22:00'], postSpeed: 25, postDailyTarget: 19, postPeakFocus: peakFocus });
    store.capFor = () => ({ cap: 80 });
    const job = store.jobs()[0];
    const groups = Array.from({ length: 19 }, (_, i) => ({ gid: 'nhom' + i, name: 'Nhóm ' + i }));
    store.groupsOf = () => groups;
    const next = new Date(2026, 11, 9);
    const at = (h, m) => new Date(next).setHours(h, m, 0, 0);
    const day = dayKey(next);
    const add = x.prepare("INSERT INTO pplan(acc,day,at,size,status,locked,tasks) VALUES('ba',?,?,?,'cho',?,?)");
    const locked = JSON.stringify(groups.slice(0, 3).map(g => ({ ...g, jobId: job.id, title: job.title })));
    add.run(day, at(20, 0), 8, 0, '[]');
    add.run(day, at(20, 50), 3, 1, locked);
    add.run(day, at(21, 15), 8, 0, '[]');

    const plan = engine.planDay('ba', next);
    assert.deepEqual(plan.map(p => p.size), [8, 8]);
    assert.ok(plan[0].at >= 18 * 60 + 30 && plan[0].at + 40 < 20 * 60 + 40);
    assert.equal(plan[1].at, 21 * 60 + 15);
    const rows = x.prepare("SELECT at, locked, tasks FROM pplan WHERE day=? AND status='cho' ORDER BY at").all(day);
    assert.equal(rows[1].locked, 1);
    assert.equal(rows[1].at, at(20, 50));
    assert.equal(rows[1].tasks, locked);
    assert.equal(new Set(rows.flatMap(row => JSON.parse(row.tasks).map(task => task.gid))).size, 19);
  });
}

function verifyCapacity(t, seed) {
  const { db, x, engine, store, makeJob } = fixture(t);
  const accounts = ['ba', 'gb', 'er'].map(id => ({ id, name: id }));
  db.saveSettings({ postDailyTarget: 200, postAccounts: accounts, postPeakFocus: false });   // đo sức chứa tối đa
  store.capFor = () => ({ cap: 80 });
  const groups = new Map();
  for (const { id } of accounts) {
    const job = makeJob({ acc: id, captions: { [id]: caption } });
    groups.set(job.id, Array.from({ length: 90 }, (_, i) => ({ gid: id + '-' + i, name: 'Nhóm ' + i, url: 'https://www.facebook.com/groups/' + id + '-' + i })));
  }
  store.groupsOf = job => groups.get(job.id) || [];
  const next = new Date(); next.setDate(next.getDate() + 1); next.setHours(0, 0, 0, 0);
  for (const { id } of accounts) engine.planDay(id, next);
  const planned = engine.plannedSends(dayKey(next));
  assert.equal(planned.reduce((sum, row) => sum + row.n, 0), 200);
  assert.ok(planned.every(row => row.n <= 80));

  const actual = new Set();
  for (const row of x.prepare("SELECT size, tasks FROM pplan WHERE day=? AND status='cho'").all(dayKey(next))) {
    const tasks = JSON.parse(row.tasks);
    assert.equal(tasks.length, row.size);
    for (const task of tasks) {
      assert.ok(!actual.has(task.gid), 'Nhóm lặp, seed ' + seed);
      actual.add(task.gid);
    }
  }
  assert.equal(actual.size, 200);
}

test('xếp được 200 lượt khi giới hạn và số nhóm đủ cho mục tiêu', t => {
  const orig = Math.random;
  for (let seed = 1; seed <= 150; seed++) {
    let n = seed;
    const cleanup = [];
    try {
      Math.random = () => ((n = (Math.imul(1664525, n) + 1013904223) >>> 0) / 4294967296);
      verifyCapacity({ after(fn) { cleanup.push(fn); } }, seed);
    } catch (error) {
      throw new Error('Sai lịch ở seed ' + seed, { cause: error });
    } finally {
      Math.random = orig;
      for (const fn of cleanup) fn();
    }
  }
});

for (const [nGroups, cap, window, expected, reason] of [
  [2, 80, ['00:00', '23:59'], 2, /hết nhóm/],
  [20, 5, ['00:00', '23:59'], 5, /đủ mức/],
  [20, 80, ['12:00', '12:25'], 0, /khung giờ/]
]) test('báo thiếu theo nguyên nhân ' + reason.source, t => {
  const { db, engine, store } = fixture(t);
  db.saveSettings({ postDailyTarget: 20, postWindow: window, postPeakFocus: false });
  store.capFor = () => ({ cap });
  store.groupsOf = () => Array.from({length:nGroups}, (_, i) => ({gid:'nhom'+i, name:'Mẫu '+i}));
  const next = new Date();
  next.setDate(next.getDate()+1);
  next.setHours(0,0,0,0);
  engine.planDay('ba', next);
  const report = engine.planReport(next);
  assert.equal(report.planned, expected);
  assert.equal(report.short, 20-expected);
  assert.match(report.reasons.join(' '), reason);
});
