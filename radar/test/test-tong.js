'use strict';
const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const tmp = fs.realpathSync(os.tmpdir());
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(tmp, 'lc-tong-'));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const db = new DB(), st = new PostStore(db), x = db.db;
const root = fs.mkdtempSync(path.join(tmp, 'lc-drive-'));
const MEDIA = path.join(process.env.LCR_DATA_DIR, 'media');
const NAMES = ['Ngọn JF1', 'Ngọn JF2', 'Ngọn JF3', 'Ngọn JF4'];
let tongId;
const members = () => NAMES.map((n, i) => ({ itemId: 'it' + (i + 1), photos: i === 0 ? ['Kho/1/a.jpg', 'Kho/1/b.jpg'] : i === 1 ? ['Kho/2/a.jpg', 'Kho/2/b.jpg'] : i === 2 ? ['Kho/3/a.jpg'] : ['Kho/4/a.jpg', 'Kho/4/b.jpg'] }));

before(async () => {
  for (let i = 1; i <= 4; i++) {
    x.prepare("INSERT INTO items (id, name, status, cost, price) VALUES (?, ?, 'Còn hàng', 100000, ?)").run('it' + i, NAMES[i - 1], 1000000 + i * 500000);
    fs.mkdirSync(path.join(root, 'Kho', String(i)), { recursive: true });
    for (const f of ['a', 'b']) await sharp({ create: { width: i % 2 ? 600 : 800, height: i % 2 ? 800 : 600, channels: 3, background: { r: 40 * i, g: 100, b: 150 } } }).jpeg().toFile(path.join(root, 'Kho', String(i), f + '.jpg'));
  }
});
const S = () => st.settings();

test('tạo bài tổng 4 món, 7 ảnh, 2 khung → 2 ảnh 1080×1350, số 1–4 đúng thứ tự, {ds} ra 4 dòng tên + giá mập mờ', async () => {
  tongId = await st.saveTong({ title: 'Ngọn JF', acc: 'ba', captions: { ba: 'Ngọn JF mới về:\n{ds}\nib e' }, members: members(), frames: 2 }, root);
  const j = st.job(tongId);
  assert.equal(j.kind, 'tong'); assert.equal(j.members.length, 4); assert.deepEqual(j.members.map(m => m.n), [1, 2, 3, 4]);
  assert.equal(j.collage.files.length, 2);
  for (const f of j.collage.files) { const m = await sharp(path.join(MEDIA, String(tongId), f)).metadata(); assert.equal(m.width, 1080); assert.equal(m.height, 1350); }
  assert.deepEqual(j.images, j.collage.files);
  const cap = st.captionFor(j, 'ba').text;
  const lines = cap.split('\n').filter(l => /^\d\. /.test(l));
  assert.equal(lines.length, 4);
  NAMES.forEach((n, i) => assert.ok(lines[i].startsWith(`${i + 1}. ${n}`), lines[i]));
  assert.ok(/·\s*\{1mx\|/.test(lines[0]) && !/1tr5\b|1\.500\.000/.test(lines[0]), 'giá mập mờ: ' + lines[0]);
  assert.ok(!st.captionFor({ ...j, captions: { ba: '{ds chi tiết}' } }, 'ba').text.includes('mx'), 'ds chi tiết dùng giá đăng');
  assert.ok(/1m5/.test(st.captionFor({ ...j, captions: { ba: '{ds chi tiết}' } }, 'ba').text.split('\n')[0]));
});

test('ảnh nguồn không đổi → không ghép lại; đổi mtime → sig khác → ghép lại', async () => {
  const before = st.job(tongId).collage;
  await st.saveTong({ id: tongId, title: 'Ngọn JF', acc: 'ba', captions: { ba: '{ds}' }, members: members(), frames: 2 }, root);
  assert.equal(st.job(tongId).collage.builtAt, before.builtAt, 'không ghép lại');
  const f = path.join(root, 'Kho', '1', 'a.jpg'); const t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);
  await new Promise(r => setTimeout(r, 15));
  await st.saveTong({ id: tongId, title: 'Ngọn JF', acc: 'ba', captions: { ba: '{ds}' }, members: members(), frames: 2 }, root);
  const after = st.job(tongId).collage;
  assert.notEqual(after.sig, before.sig); assert.ok(after.builtAt > before.builtAt);
});

test('bán món số 2 → bài tạm dừng có thông báo; "Bỏ món đã bán và ghép lại" → còn 3 món, đánh số 1–3, bật lại, bỏ up có giá', async () => {
  const pid = Number(x.prepare("INSERT INTO ppost (jobId, acc, gid, status, link, postedAt) VALUES (?, 'ba', 'g1', 'ok', 'https://www.facebook.com/groups/1/posts/2', ?)").run(tongId, Date.now() - 3600e3).lastInsertRowid);
  x.prepare("INSERT INTO pup (postId, n, at, kind) VALUES (?, 3, ?, 'price'), (?, 4, ?, 'up')").run(pid, Date.now() + 3600e3, pid, Date.now() + 7200e3); st.syncUp(pid);
  x.prepare("UPDATE items SET status = 'Đã bán' WHERE id = 'it2'").run();
  const issue = st.stockIssue(st.job(tongId));
  assert.match(issue, /Món 2 \(Ngọn JF2\) đã bán\. Sửa bài tổng trước khi đăng tiếp/);
  const r = await st.rebuildTong(tongId, root);
  assert.equal(r.left, 3);
  const j = st.job(tongId);
  assert.deepEqual(j.members.map(m => [m.itemId, m.n]), [['it1', 1], ['it3', 2], ['it4', 3]]);
  assert.equal(st.stockIssue(j), ''); assert.equal(j.active, 1);
  assert.equal(st.dsLines(j).split('\n').length, 3);
  const slots = x.prepare('SELECT kind, skipNote FROM pup WHERE postId = ? ORDER BY n').all(pid);
  assert.equal(slots[0].skipNote, 'món đã bán'); assert.equal(slots[1].skipNote, '');
});

test('bài tổng và bài lẻ cùng món không lên cùng nhóm trong ngày; nhóm/ngày khác thì được', () => {
  const le = Number(x.prepare("INSERT INTO pjob (title, itemId, acc, kind, active, status, captions) VALUES ('Lẻ JF3','it3','ba','',1,'dang','{}')").run().lastInsertRowid);
  x.prepare("INSERT INTO ppost (jobId, acc, gid, status, link, postedAt) VALUES (?, 'gb', 'gX', 'ok', 'l', ?)").run(le, Date.now() - 1000);
  const tong = st.job(tongId);
  assert.equal(st.tongClash(tong, 'gX', Date.now()), true);
  assert.equal(st.tongClash(tong, 'gY', Date.now()), false);
  assert.equal(st.tongClash(tong, 'gX', Date.now() + 2 * 86400e3), false);
  assert.equal(st.tongClash(st.job(le), 'gX', Date.now()), false, 'chính bài đã đăng không tự chặn mình');
});

test('đường dẫn ảnh ngoài thư mục Drive bị chặn (400)', () => {
  assert.throws(() => st.collageFiles([{ n: 1, photos: ['../../etc/passwd'] }], root), e => e.http === 400);
  assert.throws(() => st.collageFiles([{ n: 1, photos: ['Kho/khong-co.jpg'] }], root), e => e.http === 400);
});

test('món không có ảnh / trùng món / quá 24 món bị từ chối', async () => {
  await assert.rejects(st.saveTong({ title: 'x', members: [{ itemId: 'it1', photos: [] }] }, root), /chưa chọn ảnh/);
  await assert.rejects(st.saveTong({ title: 'x', members: [{ itemId: 'it1', photos: ['Kho/1/a.jpg'] }, { itemId: 'it1', photos: ['Kho/1/b.jpg'] }] }, root), /1 lần/);
  await assert.rejects(st.saveTong({ title: 'x', members: [] }, root), /1–24/);
});

test('thống kê bài tổng / bài lẻ trong 7 ngày', () => {
  const m = st.tongMix(); assert.ok(m.tong >= 1 && m.le >= 1);
});
