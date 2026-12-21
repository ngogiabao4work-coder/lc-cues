'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DB } = require('../src/db');
const { PostEngine, dayKey } = require('../src/poster');
const { itemStats } = require('../src/post-report');

function setup(t) {
  const db = new DB(':memory:');
  const engine = new PostEngine(db, { recover: false });
  clearInterval(engine.timer);
  t.after(() => db.db.close());
  return { db, engine, st: engine.store };
}

test('lịch đếm mã riêng, gộp nhóm trùng, giữ bài lẻ, tổng và ký gửi trong một phiên', t => {
  const { engine, st } = setup(t);
  const from = new Date().setHours(0, 0, 0, 0);
  const at = from + 10 * 3600e3;
  const insert = st.x.prepare("INSERT INTO pjob(id,title,acc,kind,itemId,members) VALUES(?, 'Bao', 'ba', ?, ?, ?)");
  insert.run(1, '', 'A', '[]');
  insert.run(2, '', 'B', '[]');
  insert.run(3, 'tong', '', JSON.stringify(['A', 'C', 'D', 'E'].map(itemId => ({ itemId }))));
  insert.run(4, 'kygui', '', '[]');
  const tasks = [1, 1, 2, 3, 3, 4, 4].map((jobId, i) => ({ jobId, gid: 'g' + i }));
  st.x.prepare("INSERT INTO pplan(acc,day,at,size,status,tasks) VALUES('ba', ?, ?, ?, 'cho', ?)")
    .run(dayKey(at), at, tasks.length, JSON.stringify(tasks));
  st.x.prepare("INSERT INTO prun(jobId,acc,kind,status,createdAt,total) VALUES(3,'ba','ngay','xong',?,9)").run(at + 1);
  st.x.prepare("INSERT INTO prun(jobId,acc,kind,status,createdAt,total) VALUES(1,'ba','lich','xong',?,8)").run(at + 2);
  const events = engine.calendar(from, 1).events;
  assert.deepEqual(events.map(e => [e.type, e.itemCount, e.postKinds]), [
    ['phien', 6, ['le', 'tong', 'kygui']], ['ngay', 4, ['tong']], ['lich', 1, ['le']]
  ]);
  assert.equal(events[0].n, 7);
  assert.equal(events[0].tasks.length, 7);
});

test('thống kê bỏ món bán, đơn còn hiệu lực, ký gửi đã đóng, bài tổng có mã đã bán và bài lưu trữ', t => {
  const { db, st } = setup(t);
  db.upsertItems([{ id:'sold', name:'Cơ', status:'Đã bán' }]);
  st.x.exec(`
    CREATE TABLE IF NOT EXISTS sales_order(itemId TEXT, cancelledAt INTEGER);
    CREATE TABLE IF NOT EXISTS kg_item(job INTEGER, state TEXT);
    INSERT INTO sales_order(itemId,cancelledAt) VALUES ('order',0),('cancelled',1);
    INSERT INTO kg_item(job,state) VALUES (5,'sold'),(6,'open');
    INSERT INTO pjob(id,acc,title,itemId,kind,status,active,archivedAt) VALUES
      (1,'ba','Kho','sold','','dang',1,0),
      (2,'ba','Đơn','order','','dang',1,0),
      (3,'ba','Đã huỷ','cancelled','','dang',1,0),
      (4,'ba','Đã bán','','','daban',0,0),
      (5,'ba','Hết ký gửi','','kygui','dang',0,0),
      (6,'ba','Còn ký gửi','','kygui','dang',1,0),
      (7,'ba','Lưu trữ','','','dang',1,1),
      (8,'ba','Tắt','','','dang',0,0),
      (9,'ba','Tổng','','tong','dang',0,0),
      (10,'ba','Drive','drive','','dang',1,0);
    UPDATE pjob SET members='[{"itemId":"sold"}]' WHERE id=9;
    INSERT INTO ppost(jobId,acc,status,postedAt) SELECT id,acc,'ok',100000 FROM pjob;
  `);
  st.dirSold = id => id === 'drive';
  const { rows } = itemStats(st, 'ba');
  assert.deepEqual(rows.map(r => r.jobId).sort(), [3, 6, 8]);
});

test('tóm tắt ngày không đổi khi chuyển tuần và đếm đúng các lượt đang chờ hoặc đang chạy', t => {
  const { db, engine, st } = setup(t);
  const at = (h, m = 0, offset = 0) => new Date(2026, 11, 12 + offset, h, m).getTime();
  const now = new Date(at(10, 30)), day = dayKey(now);
  const addSend = st.x.prepare('INSERT INTO pact (acc, kind, t) VALUES (?, ?, ?)');
  for (const [acc, time] of [['ba', at(0)], ['ba', at(8)], ['gb', at(9)], ['old', at(7)], ['gb', at(0, 0, 1)], ['ba', at(23, 59, -1)]]) {
    addSend.run(acc, 'post', time);
  }
  addSend.run('ba', 'up', at(8, 30));
  db.saveSettings({ postDailyTarget: 200, postAuto: false });
  const list = st.saveList({ name: 'Nhóm thử', groups: [1, 2, 3].map(n => ({ url: 'https://www.facebook.com/groups/test' + n })) });
  db.upsertItems([{ id: 'A', name: 'Ngọn A', status: 'Còn hàng', price: 1500000 }]);
  const job = st.saveJob({ title: 'Ngọn A', itemId: 'A', active: true, acc: 'gb', captions: { gb: 'Ngọn thử' },
    groupMode: 'list', lists: [list], timeMode: 'manual', days: [now.getDay()], times: ['07:00', '09:45', '10:15', '10:40', '10:55'] });
  const addRun = st.x.prepare(`INSERT INTO prun (jobId, acc, slot, kind, status, total, ok, pending, uncertain, hiddenAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  addRun.run(job, 'gb', day + ' 09:45', 'lich', 'cho', 0, 0, 0, 0, 0);
  addRun.run(job, 'gb', day + ' 10:15', 'lich', 'dang', 5, 1, 1, 1, 0);
  addRun.run(job, 'gb', day + ' 10:40', 'lich', 'dung', 0, 0, 0, 0, at(8));
  const autoRun = Number(addRun.run(0, 'ba', 'phiên 09:15', 'tu', 'dang', 6, 2, 1, 0, 0).lastInsertRowid);
  const addPlan = st.x.prepare(`INSERT INTO pplan (acc, day, at, size, status, done, runId, userDel, hiddenAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  addPlan.run('ba', day, at(11), 5, 'cho', 0, 0, 0, 0);
  addPlan.run('ba', day, at(9, 15), 10, 'dang', 3, autoRun, 0, 0);
  addPlan.run('ba', day, at(8), 12, 'cho', 0, 0, 0, 0);
  addPlan.run('ba', day, at(10, 31), 8, 'cho', 0, 0, 1, 0);
  addPlan.run('gb', day, at(10, 32), 7, 'cho', 0, 0, 0, at(8));
  addPlan.run('gb', day, at(13), 4, 'cho', 0, 0, 0, 0);
  addPlan.run('er', day, at(10, 33), 6, 'xong', 6, 0, 0, 0);
  addPlan.run('er', dayKey(at(9, 0, 2)), at(9, 0, 2), 3, 'cho', 0, 0, 0, 0);

  const clock = Date;
  global.Date = class extends clock {
    constructor(...args) { super(...(args.length ? args : [now.getTime()])); }
    static now() { return now.getTime(); }
  };
  try {
    const current = st.withPlanContext(() => engine.calendar(at(0, 0, -5))).daily;
    const nextWeek = st.withPlanContext(() => engine.calendar(at(0, 0, 2))).daily;
    assert.deepEqual(nextWeek, current);
    assert.equal(current.target, 200);
    assert.equal(current.sent, st.sentOn(now));
    assert.deepEqual([current.sent, current.auto, current.manual], [4, 12, 8]);
    assert.deepEqual((({ target, limit, ...r }) => r)(current.byAcc.ba), { sent: 2, auto: 8, manual: 0, nextAt: at(11) });
    assert.deepEqual((({ target, limit, ...r }) => r)(current.byAcc.gb), { sent: 1, auto: 4, manual: 8, nextAt: at(9, 45) });
    assert.deepEqual((({ target, limit, ...r }) => r)(current.byAcc.er), { sent: 0, auto: 0, manual: 0, nextAt: at(9, 0, 2) });
    assert.equal(current.refreshAt, at(12, 25) + 1);
    assert.equal(st.withPlanContext(() => engine.dailyPlan(new Date(at(12, 26)))).manual, 5);
  } finally {
    global.Date = clock;
  }
});

test('trạng thái đăng phân biệt đăng thật, chạy thử và đối soát', t => {
  const { db, engine } = setup(t);
  db.saveSettings({ postAuto: false, postPausedUntil: { er: Date.now() + 60000 } });
  engine.runners.ba = { work: { kind: 'plan' }, stopFlag: true, queue: [{ kind: 'run' }, { kind: 'run', dry: true }] };
  engine.runners.gb = { work: { kind: 'run', dry: true }, queue: [] };
  engine.runners.er = { work: { kind: 'reviewGroup' }, queue: [{ kind: 'maint' }] };
  assert.deepEqual(engine.activity(), { on: false, accounts: 3, active: 1, stopping: 1, dry: 1, queued: 1, paused: 1 });
});
