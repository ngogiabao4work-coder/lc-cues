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
  return {db, drive, rootA, rootB, select, addPhoto, photos};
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

test('Trở lại kho sau khi chuyển ảnh sang Đã Bán, nhận ra ngay lần quét đầu', async t => {
  const {drive, rootA, rootB, select, addPhoto} = setup(t);
  drive.setLink(idB,'');
  addPhoto(rootB,'bravo.jpg');
  select(rootB);
  drive.sync();
  fs.renameSync(path.join(rootA,'Kho'),path.join(rootA,'Đã Bán'));
  select(rootA);
  drive.sync();
  assert.equal(drive.dirSold(idA),true);
  assert.equal(drive.linkedDir(idA),'Đã Bán/Chuôi/Mẫu');
  assert.equal(drive.manual().get(idB),'');
});

test('Nâng cấp sau lần đổi kho bị lỗi, chỉ nhận nối tay ở kho có dấu ảnh cũ',async t=>{
  const {db,rootA,rootB,select,addPhoto} = setup(t);
  db.db.exec("DELETE FROM settings WHERE k='driveSnapshotRoot'");
  select(rootB);
  const upgraded=new DriveLink(db);
  assert.equal(upgraded.linkedDir(idA),'');
  assert.throws(()=>upgraded.sync(),/Không mở được/);
  addPhoto(rootB,'bravo.jpg');
  upgraded.sync();
  assert.equal(upgraded.linkedDir(idA),'');
  upgraded.setLink(idB,dir);
  select(rootA);
  const reopened=new DriveLink(db);
  reopened.sync();
  assert.deepEqual(reopened.photosOf(idA),{dir,photos:['alpha.jpg']});
  assert.equal(reopened.linkedDir(idB),'');
  select(rootB);
  reopened.sync();
  assert.deepEqual(reopened.photosOf(idB),{dir,photos:['bravo.jpg']});
});

test('Nâng cấp khi gốc trống, kiểm tra từng liên kết và nhận ngay ảnh đã bán',async t=>{
  const {db,drive,rootA,select} = setup(t);
  const sharedDir='Kho/Chuôi/Tên khác';
  fs.mkdirSync(path.join(rootA,sharedDir));
  fs.writeFileSync(path.join(rootA,sharedDir,'old.jpg'),'old');
  drive.sync();
  drive.setLink(idB,sharedDir);
  db.db.exec("DELETE FROM settings WHERE k='driveSnapshotRoot'");
  db.saveSettings({driveRoot:''});
  const upgraded=new DriveLink(db);
  assert.throws(()=>upgraded.sync(),/Chưa đặt thư mục/);
  fs.renameSync(path.join(rootA,sharedDir,'old.jpg'),path.join(rootA,sharedDir,'new.jpg'));
  fs.mkdirSync(path.join(rootA,'Đã Bán','Chuôi'),{recursive:true});
  fs.renameSync(path.join(rootA,dir),path.join(rootA,'Đã Bán','Chuôi','Mẫu'));
  select(rootA);
  upgraded.sync();
  assert.equal(upgraded.dirSold(idA),true);
  assert.equal(upgraded.manual().has(idB),false);
  assert.equal(upgraded.linkedDir(idB),'');
});
