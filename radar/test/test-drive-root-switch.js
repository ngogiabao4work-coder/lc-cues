'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-drive-switch-'));
process.env.LCR_DATA_DIR = temp;
test.after(() => fs.rmSync(temp, {recursive:true, force:true, maxRetries:3}));
const { DB } = require('../src/db');
const { DriveLink } = require('../src/drive');
const { Settings } = require('../src/web/settings');
const { inventoryRows } = require('../src/web/drive-scan');

const dir = 'Kho/Chuôi/Mẫu';
const idA = 'a'.repeat(32);
const idB = 'b'.repeat(32);

function setup(t) {
  const folder = fs.mkdtempSync(path.join(temp, 'case-'));
  const db = new DB(path.join(folder, 'test.sqlite'));
  t.after(() => db.db.close());
  const web = new Settings(db);
  const rootA = path.join(folder, 'A');
  const rootB = path.join(folder, 'B');
  function select(root) {
    db.saveSettings({driveRoot:root});
    web.set('config', {driveRoot:root});
    assert.equal(web.config().driveRoot, root);
  }
  function addPhoto(root, name) {
    fs.mkdirSync(path.join(root, dir), {recursive:true});
    fs.writeFileSync(path.join(root, dir, name), name);
  }
  // Cả hai cây đều có tên riêng, thư mục không chứa STT để loại trừ ghép tự động.
  db.upsertItems([
    {id:idA, name:'Chuôi Alpha', stt:71, status:'Còn hàng'},
    {id:idB, name:'Chuôi Bravo', stt:92, status:'Còn hàng'}
  ], {replace:true, notion:true});
  select(rootA);
  addPhoto(rootA, 'alpha.jpg');
  const drive = new DriveLink(db);
  drive.sync();
  drive.setLink(idA, dir);
  async function photos(id) {
    const row = (await inventoryRows(db,web)).rows.find(item => item.id === id);
    return {link:drive.linkedDir(id), radar:drive.photosOf(id).photos, web:row.photos};
  }
  return {drive, rootA, rootB, select, addPhoto, photos};
}

const empty = {link:'', radar:[], web:[]};
const alpha = {link:dir, radar:['alpha.jpg'], web:['alpha.jpg']};

test('Drive đổi gốc khi chưa quét được, web đọc được gốc mới trước Radar', async t => {
  const {drive, rootA, rootB, select, addPhoto, photos} = setup(t);
  assert.deepEqual(await photos(idA), alpha);
  select(rootB);
  assert.throws(() => drive.sync(), /Không mở được thư mục/);
  addPhoto(rootB, 'bravo.jpg');
  assert.deepEqual(await photos(idA), empty);
  select(rootA);
  drive.sync();
  assert.deepEqual(await photos(idA), alpha);
});

test('Quét A → B → A với đường dẫn tương đối giống nhau, phục hồi đúng nối tay từng kho', async t => {
  const {drive, rootA, rootB, select, addPhoto, photos} = setup(t);
  addPhoto(rootB, 'bravo.jpg');
  select(rootB);
  drive.sync();
  assert.deepEqual(await photos(idA), empty);
  drive.setLink(idB, dir);
  assert.deepEqual(await photos(idB), {link:dir, radar:['bravo.jpg'], web:['bravo.jpg']});
  select(rootA);
  drive.sync();
  assert.deepEqual(await photos(idA), alpha);
  assert.deepEqual(await photos(idB), empty);
});
