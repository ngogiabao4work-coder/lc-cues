'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const pool = require('../src/group-pool');
const Topic = require('../src/group-topic');

const DAY = 86400e3;
const SHOE = i => `Cần pass đôi Adizero Pro 4 size 4${i % 5}, chạy được ${i + 10}km, giá 1tr${i % 9}, ship cod`;
const CUE = i => `Pass ngọn Predator Revo 12.4 radial số ${i}, tẩy zan, giá 8m${i % 9}`;
function radar() {
  const db = new DB(':memory:'), x = db.db; let n = 0;
  const group = (id, age = 2) => x.prepare('INSERT INTO groups (id, name, url, active, removed, addedAt) VALUES (?, ?, ?, 1, ?, ?)').run(id, 'Nhóm ' + id, 'https://www.facebook.com/groups/' + id, '', Date.now() - age * DAY);
  const post = (gid, text, o = {}) => { const id = 'p' + ++n; x.prepare(`INSERT INTO posts (id, groupId, groupName, text, intent, off, status, source, capturedAt, own, akey, link) VALUES (?,?,?,?,?,?,?,?,?,0,?,'l')`)
    .run(id, gid, '', text, o.intent || 'BAN', o.off || '', o.status || '', o.source || 'rule', Date.now(), 'id:' + n); return id; };
  const many = (gid, k, make, o) => { for (let i = 0; i < k; i++) post(gid, make(i), o); };
  const of = id => x.prepare('SELECT intent, off, status FROM posts WHERE id = ?').get(id), at = id => x.prepare('SELECT active, removed FROM groups WHERE id = ?').get(id);
  return { db, x, group, post, many, of, at };
}

test('không tự thêm nhóm bán giày dù có nhiều bài mua bán, vẫn thêm nhóm gậy', () => {
  const { db, many, at } = radar();
  many('giay', 12, SHOE);
  many('lot', 4, CUE); many('lot', 36, SHOE, { intent: 'OFF', off: 'ngoai' });   // vài bài lọt lưới giữa nhiều bài rác
  many('gay', 4, CUE); many('gay', 5, SHOE, { intent: 'OFF', off: 'ngoai' });
  many('it', 2, CUE);
  assert.equal(db.autoAddGroups(), 1);
  assert.equal(at('gay').active, 1);
  for (const id of ['giay', 'lot', 'it']) assert.equal(at(id), undefined, id);
});

test('nhóm lạc đề bị loại và bài của nó ẩn khỏi Radar; nhóm gậy, nhóm ít bài, nhóm cũ giữ nguyên', () => {
  const { db, group, many, post, of, at } = radar();
  for (const id of ['giay', 'gay', 'it']) group(id);
  group('cu', 90);
  many('giay', 40, SHOE); many('cu', 40, SHOE); many('it', 10, SHOE);
  many('gay', 14, CUE); many('gay', 26, i => 'Chào cả nhà buổi tối ' + i);   // nhóm gậy thật thường chỉ 1/3 bài nhắc tới gậy
  const trash = post('giay', SHOE(1), { status: 'xoa' }), done = post('giay', SHOE(2), { status: 'xong' });
  const mine = post('giay', SHOE(3), { source: 'em_sua' }), cue = post('giay', CUE(1));
  db.scoreSnapshot('test');
  assert.deepEqual({ ...at('giay') }, { active: 0, removed: Topic.REASON });
  for (const id of ['gay', 'it', 'cu']) assert.equal(at(id).active, 1, id);
  assert.equal(of(trash).intent, 'OFF');
  for (const id of [done, mine, cue]) assert.equal(of(id).intent, 'BAN');
  const left = db.query({ days: 3, status: 'new', intents: ['MUA', 'BAN'], limit: 300 }).rows.filter(r => r.groupId === 'giay').map(r => r.id).sort();
  assert.deepEqual(left, [mine, cue].sort());
  assert.deepEqual(db.scoreHistory('giay'), []);
  assert.equal(db.autoAddGroups(), 0, 'không thêm lại nhóm đã loại');
});

test('tắt tự loại nhóm thì không đụng tới nhóm nào', () => {
  const { db, group, many, at } = radar();
  group('giay'); many('giay', 40, SHOE);
  db.saveSettings({ autoRemoveGroups: false });
  db.scoreSnapshot('test');
  assert.equal(at('giay').active, 1);
});

test('nhóm đã loại vì lạc đề: bài mới gặp ở Trang chủ và bài đọc lại đều không quay lại Radar', () => {
  const { db, x, group, many, of } = radar();
  group('giay'); many('giay', 40, SHOE); group('gay');
  const s = db.getSettings(), save = (id, groupId, text) => db.savePost({ id, groupId, author: 'Người ' + id, authorId: id, text, origin: 'canhan', capturedAt: Date.now(), images: 1 }, s);
  Topic.sweep(db);
  save('n1', 'giay', 'Cần pass đôi Evo SL size 42 giá 1tr5');
  save('n2', 'giay', 'Cần pass ngọn Predator Revo 12.4 radial tẩy zan giá 8m5');
  save('n3', 'gay', 'Em cần bán gấp, tình trạng như hình, giá 1tr5');
  assert.equal(of('n1').intent, 'OFF'); assert.equal(of('n2').intent, 'BAN'); assert.equal(of('n3').intent, 'BAN');
  for (const _ of require('../src/post-refresh').steps(db));
  assert.equal(of('n1').intent, 'OFF');
  db.reclassifyAll();
  assert.equal(of('n1').intent, 'OFF');
  assert.equal(x.prepare("SELECT COUNT(*) n FROM posts WHERE groupId = 'giay' AND intent IN ('MUA','BAN')").get().n, 1);
});

test('nhóm lạc đề không nằm trong danh sách nhóm để đăng bài', () => {
  const { db, x, group, many } = radar(), st = new PostStore(db);
  group('giay'); many('giay', 40, SHOE);
  x.prepare("INSERT INTO groupstats (day, gid, visits, uniq, ban) VALUES ('2026-12-20', 'giay', 5, 60, 55)").run();
  Topic.sweep(db);
  const row = pool.read(st).find(g => g.gid === 'giay');
  assert.equal(row.status, 'off'); assert.equal(row.why, 'Không nói về gậy bi-a');
});

test('mở app lần đầu sau khi cập nhật thì tự dọn một lượt', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-topic-')), file = path.join(dir, 'radar.db');
  let db = new DB(file);
  db.db.prepare("INSERT INTO groups (id, name, url, active, removed, addedAt) VALUES ('giay', 'Nhóm giay', '', 1, '', ?)").run(Date.now() - DAY);
  const ins = db.db.prepare("INSERT INTO posts (id, groupId, text, intent, status, source, capturedAt, own) VALUES (?, 'giay', ?, 'BAN', '', 'rule', ?, 0)");
  for (let i = 0; i < 40; i++) ins.run('s' + i, SHOE(i), Date.now());
  db.saveSettings({ schema: 30 }); db.db.close();
  db = new DB(file);
  assert.equal(db.db.prepare("SELECT active FROM groups WHERE id = 'giay'").get().active, 0);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM posts WHERE intent = 'BAN'").get().n, 0);
  assert.equal(db.getSettings().schema, 31);
  db.db.close(); fs.rmSync(dir, { recursive: true, force: true });
});
