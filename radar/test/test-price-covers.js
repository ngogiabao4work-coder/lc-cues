'use strict';
const assert = require('node:assert/strict'), {test} = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-covers-'));
Object.assign(process.env,{LCR_DATA_DIR:dir,LCR_TEST:'1'});
const {DB} = require('../src/db'), {DriveLink} = require('../src/drive'), {PostStore} = require('../src/poster');
const {SalesStore} = require('../src/sales');
const {Settings} = require('../src/web/settings');
const {smallCovers} = require('../src/warehouse');

test('Bảng giá dùng đúng bìa lưới của Kho, bỏ ảnh đã ẩn', async t => {
  const db = new DB(':memory:'), root = path.join(dir,'drive');
  t.after(()=>{ db.db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  for (const f of ['001 Ngọn A/1.jpg','001 Ngọn A/2.jpg','001 Ngọn A/3.jpg','002 Ngọn B/1.jpg','002 Ngọn B/2.jpg']) {
    const to = path.join(root,'Kho/2. Ngọn',f);
    fs.mkdirSync(path.dirname(to),{recursive:true});
    fs.writeFileSync(to,'x');
  }
  db.saveSettings({driveRoot:root});
  new PostStore(db); new SalesStore(db);
  const put = db.db.prepare("INSERT INTO items(id,name,price,status,stt) VALUES(?,?,1000000,'Còn hàng',?)");
  put.run('a','Ngọn A',1); put.run('b','Ngọn B',2); put.run('c','Ngọn C',3);
  new DriveLink(db).sync();
  const settings = new Settings(db);
  settings.set('item:a',{gridCover:'3.jpg'});
  settings.set('item:b',{excluded:['1.jpg']});
  const covers = await smallCovers(db), file = id => new URLSearchParams(covers.get(id)?.split('?')[1]).get('f');
  assert.deepEqual([file('a'),file('b'),covers.has('c')],['3.jpg','2.jpg',false]);
  settings.set('item:a',{gridCover:'3.jpg',excluded:['3.jpg']});
  assert.match((await smallCovers(db)).get('a'),/f=1\.jpg$/);
});
