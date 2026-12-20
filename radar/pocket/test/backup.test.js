import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {backupPocket} from '../scripts/backup.js';
import {Workshop} from '../src/store.js';

async function sandbox(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'pocket-backup-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.match(path.basename(root), /^pocket-backup-[a-zA-Z0-9]{6}$/);
    await rm(root, {recursive: true, force: true, maxRetries: 3});
  });
  return root;
}

async function setup(t) {
  const root = await sandbox(t);
  await mkdir(path.join(root, 'private'));
  await mkdir(path.join(root, 'public/images'), {recursive: true});
  const p = {code: '020', status: 'ban', name: 'Mẫu', photo: '/images/live.webp', photos: ['/images/live.webp', '/images/detail.webp']};
  const catalog = {products: [p]};
  await writeFile(path.join(root, 'catalog.json'), JSON.stringify(catalog));
  for (const name of ['live', 'detail', 'sold', 'extra']) {
    await writeFile(path.join(root, 'public/images', name + '.webp'), 'sample-' + name);
  }
  const db = new Workshop(path.join(root, 'private/pocket.sqlite'), {
    products: [{...p, code: '021', photo: '/images/sold.webp'}]
  });
  db.issue({reference: 'A-123', code: '021', price: 500000, deposit: 0, shipping: 0, day: '2026-01-01'});
  db.create({key: 'lc-pocket-sample-1234', kind: 'trade', contact: 'Khách thử', intent: 'swap', condition: 'unknown'}, [Buffer.from('test')]);
  return {root, db, catalog};
}

test('Sao lưu cả WAL, ảnh khách và ảnh hồ sơ đã rời kho, mở lại trên bản sao', async t => {
  const {root, db, catalog} = await setup(t);
  try {
    const {folder, images} = await backupPocket(root);
    assert.equal(images, 3);
    assert.equal(path.dirname(folder), path.join(root, 'private/backups'));
    assert.deepEqual((await readdir(path.join(folder, 'public/images'))).sort(), ['detail.webp', 'live.webp', 'sold.webp']);
    assert.deepEqual(await readdir(path.join(folder, 'private')), ['pocket.sqlite']);
    assert.deepEqual(JSON.parse(await readFile(path.join(folder, 'catalog.json'))), catalog);
    db.editLead(1, {remove: true, revision: 1});
    const restored = new Workshop(path.join(folder, 'private/pocket.sqlite'), catalog);
    try {
      assert.equal(restored.image(1, 0).toString(), 'test');
      assert.equal(restored.record(1).receipt.reference, 'A-123');
    } finally {
      restored.close();
    }
  } finally {
    db.close();
  }
});

test('Hai lần chạy đồng thời tạo thư mục riêng. Lỗi thiếu ảnh chỉ bỏ bản nháp', async t => {
  const {root, db} = await setup(t);
  db.close();
  const backups = path.join(root, 'private/backups');
  const results = await Promise.all([backupPocket(root), backupPocket(root)]);
  assert.notEqual(results[0].folder, results[1].folder);
  const expected = results.map(r => path.basename(r.folder)).sort();
  await rm(path.join(root, 'public/images/sold.webp'));
  await assert.rejects(backupPocket(root), {code: 'ENOENT'});
  assert.deepEqual((await readdir(backups)).sort(), expected);
  await writeFile(path.join(root, 'public/images/sold.webp'), 'sample-sold');
  await writeFile(path.join(root, 'catalog.json'), JSON.stringify({products: [{photo: '/images/../other.webp'}]}));
  await assert.rejects(backupPocket(root), /Đường dẫn ảnh/);
  assert.deepEqual((await readdir(backups)).sort(), expected);
});

test('Chưa tạo sổ thì không sinh cơ sở dữ liệu mới', async t => {
  const root = await sandbox(t);
  await assert.rejects(backupPocket(root), /Chưa có sổ/);
  assert.deepEqual(await readdir(root), []);
});
