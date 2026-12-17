'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const temp = fs.realpathSync(os.tmpdir());
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(temp, 'lc-consign-'));
const { DB } = require('../src/db');
const { PostStore, MEDIA_DIR } = require('../src/poster');
const { ConsignRemover, consignPath } = require('../src/consign-remove');

const dir = process.env.LCR_DATA_DIR, root = path.join(dir, 'drive');
const db = new DB(), store = new PostStore(db);
const poster = { store };
const drive = { root: () => root };
const remover = new ConsignRemover({ db, poster, drive, mediaDir: MEDIA_DIR });
const mk = (...p) => { fs.mkdirSync(path.join(root, ...p), { recursive: true }); return path.join(root, ...p); };

test('xoá 1 món ký gửi: bài bị cất, ảnh tạm và thư mục bị xoá, lịch sử đăng còn', () => {
  const folder = mk('SGC', 'Nhảy', 'K01 Infinity'); fs.writeFileSync(path.join(folder, 'a.jpg'), 'x');
  const other = mk('SGC', 'Nhảy', 'K02 Khác'); fs.writeFileSync(path.join(other, 'b.jpg'), 'x');
  const id = store.saveJob({ title: 'K01 Infinity', itemId: '', acc: 'ba', captions: {}, lists: [], times: [], days: [0, 1, 2, 3, 4, 5, 6], active: true, groupMode: 'auto', timeMode: 'auto', kind: 'kygui', srcDir: 'SGC/Nhảy/K01 Infinity', price: 0 });
  const media = path.join(MEDIA_DIR, String(id)); fs.mkdirSync(media, { recursive: true }); fs.writeFileSync(path.join(media, 'a.jpg'), 'x');
  db.db.prepare('INSERT INTO ppost (jobId,itemId,acc,gid,status,link,postedAt) VALUES (?,?,?,?,?,?,?)').run(id, '', 'ba', 'g1', 'ok', 'https://www.facebook.com/groups/g1/posts/1', Date.now());
  const pv = remover.preview('SGC/Nhảy/K01 Infinity');
  assert.equal(pv.photos, 1); assert.equal(pv.jobs.length, 1); assert.equal(pv.posts, 1);
  assert.throws(() => remover.remove({ dir: 'SGC/Nhảy/K01 Infinity' }), /xác nhận/);
  const r = remover.remove({ dir: 'SGC/Nhảy/K01 Infinity', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!fs.existsSync(folder)); assert.ok(!fs.existsSync(media)); assert.ok(fs.existsSync(other));
  assert.equal(store.jobs().filter(j => j.id === id).length, 0);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM ppost WHERE jobId=?').get(id).n, 1);
});

test('món chỉ có thư mục, chưa có bài vẫn xoá được', () => {
  const folder = mk('SGC', 'Phá', 'K03 Mới'); fs.writeFileSync(path.join(folder, 'a.jpg'), 'x');
  const r = remover.remove({ dir: 'SGC/Phá/K03 Mới', confirm: true });
  assert.equal(r.ok, true); assert.ok(!fs.existsSync(folder));
});

test('đường dẫn ra ngoài gốc ký gửi bị chặn, không xoá gì', () => {
  const outside = mk('Kho', 'Nhảy', '001 Cây thật'); fs.writeFileSync(path.join(outside, 'a.jpg'), 'x');
  for (const bad of ['Kho/Nhảy/001 Cây thật', 'SGC/../Kho/Nhảy', 'SGC/Nhảy/../../Kho', '../x/y', 'SGC', 'SGC/a/b/c', 'SGC/a\\b']) {
    assert.throws(() => remover.remove({ dir: bad, confirm: true }), /không hợp lệ|ngoài/, bad);
  }
  assert.ok(fs.existsSync(path.join(outside, 'a.jpg')));
  assert.throws(() => consignPath('', 'SGC/a/b'), /Chưa đặt/);
});

test('thư mục loại có ảnh nằm thẳng: chỉ xoá file ảnh, giữ thư mục con của món khác', () => {
  const cat = mk('SGC', 'Chuôi'); fs.writeFileSync(path.join(cat, 'l1.jpg'), 'x'); fs.writeFileSync(path.join(cat, 'ghi chu.txt'), 'x');
  const sub = mk('SGC', 'Chuôi', 'K04 Con'); fs.writeFileSync(path.join(sub, 'c.jpg'), 'x');
  const r = remover.remove({ dir: 'SGC/Chuôi', confirm: true });
  assert.equal(r.ok, true);
  assert.ok(!fs.existsSync(path.join(cat, 'l1.jpg'))); assert.ok(fs.existsSync(path.join(cat, 'ghi chu.txt'))); assert.ok(fs.existsSync(path.join(sub, 'c.jpg')));
});

test('thư mục đã mất trên máy vẫn cất được bài còn lại', () => {
  const id = store.saveJob({ title: 'K05 Mất', itemId: '', acc: 'ba', captions: {}, lists: [], times: [], days: [0, 1, 2, 3, 4, 5, 6], active: true, groupMode: 'auto', timeMode: 'auto', kind: 'kygui', srcDir: 'SGC/Nhảy/K05 Mất', price: 0 });
  mk('SGC', 'Nhảy');
  const r = remover.remove({ dir: 'SGC/Nhảy/K05 Mất', confirm: true });
  assert.equal(r.ok, true); assert.equal(store.jobs().filter(j => j.id === id).length, 0);
});
