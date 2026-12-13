'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const scratch = fs.realpathSync(os.tmpdir());
const data = fs.mkdtempSync(path.join(scratch, 'lcr433-test-'));
process.env.LCR_DATA_DIR = data;
test.after(() => { if (path.dirname(fs.realpathSync(data)) === scratch) fs.rmSync(data, { recursive: true, force: true }); });
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');

const now = Date.parse('2026-12-08T12:00:00+07:00'), minute = 60e3;
const gid = 'mock-radar';
const capA = 'Pass ngọn Peri 12.4 ren radial đẹp, giá 1m8 cho anh em';
const capB = 'Nhượng bao Crical 2x4 mới, giá 550 nghìn giao tận nơi';

function fixture(t) {
  const database = new DB(':memory:'), store = new PostStore(database), x = database.db;
  t.after(() => x.close());
  const send = (text, postedAt, fid = '') => Number(x.prepare(
    "INSERT INTO ppost (gid,acc,status,text,postedAt,facebookId) VALUES (?,'ba','khong_ro',?,?,?)"
  ).run(gid, text, postedAt, fid).lastInsertRowid);
  const captured = (id, text, postedAt, author = 'Bá Long') => x.prepare(
    'INSERT INTO posts (id,link,groupId,author,text,capturedAt,postedApprox,own) VALUES (?,?,?,?,?,?,?,1)'
  ).run(id, 'https://www.facebook.com/groups/' + gid + '/posts/' + id, gid, author, text, now, postedAt);
  const row = id => x.prepare('SELECT * FROM ppost WHERE id = ?').get(id);
  return { send, captured, row, store };
}

test('hai món cách 3 phút, bài tới trước trong Radar phải về đúng lượt theo caption', t => {
  const f = fixture(t), a = f.send(capA, now-4*minute), b = f.send(capB, now-minute);
  f.captured('502', capB, now-minute);
  assert.equal(f.store.matchRadar(now), 1);
  assert.equal(f.row(a).status,'khong_ro');
  assert.equal(f.row(b).facebookId,'502');
  f.captured('501', capA, now-4*minute);
  assert.equal(f.store.matchRadar(now),1);
  assert.equal(f.row(a).facebookId,'501');
});

test('hai lượt cùng caption cách 35 giờ giữ đúng bài gần mỗi mốc gửi', t => {
  const f = fixture(t), older = now-35*60*minute;
  const a = f.send(capA, older), b = f.send(capA, now-minute);
  f.captured('501',capA,older+minute);
  f.captured('502',capA,now-minute);
  assert.equal(f.store.matchRadar(now),2);
  assert.equal(f.row(a).facebookId,'501');
  assert.equal(f.row(b).facebookId,'502');
});

test('mã đã biết không bị thay bởi bài có caption trùng', t => {
  const f = fixture(t), id = f.send(capA, now-4*minute,'501');
  f.captured('502', capA, now-4*minute);
  assert.equal(f.store.matchRadar(now),0);
  assert.equal(f.row(id).reviewNote,'');
  f.captured('501', capB, now-minute);
  assert.equal(f.store.matchRadar(now),1);
  assert.equal(f.row(id).facebookId,'501');
});

test('hai lượt giống chữ tranh cùng một bài thì chuyển kiểm tra tay', t => {
  const f = fixture(t), a = f.send(capA, now-4*minute), b = f.send(capA, now-minute);
  f.captured('501', capA, now-minute);
  assert.equal(f.store.matchRadar(now),0);
  for (const id of [a,b]) {
    assert.equal(f.row(id).status,'khong_ro');
    assert.equal(f.row(id).reviewNote,'Radar thấy nhiều bài giống – em kiểm tay');
  }
});

test('giờ đủ duy nhất có thể giúp khớp khi Radar không lấy được caption', t => {
  const f = fixture(t), id = f.send(capA, now-5*minute);
  f.captured('501','',now-minute);
  assert.equal(f.store.matchRadar(now),1);
  assert.equal(f.row(id).facebookId,'501');
});

test('caption khác chữ bị bỏ qua dù cửa sổ giờ có một lượt và một bài', t => {
  const f = fixture(t), id = f.send(capA, now-5*minute);
  f.captured('501',capB,now-minute);
  assert.equal(f.store.matchRadar(now),0);
  assert.equal(f.row(id).status,'khong_ro');
});

test('caption Radar bị cắt Xem thêm vẫn ghép đúng theo đầu câu', t => {
  const f = fixture(t), a = f.send(capA, now-4*minute), b = f.send(capB, now-minute);
  f.captured('501', 'Pass ngọn Peri 12.4 ren radial đẹp… Xem thêm', now-minute);
  assert.equal(f.store.matchRadar(now),1);
  assert.equal(f.row(a).facebookId,'501');
  assert.equal(f.row(b).status,'khong_ro');
});
