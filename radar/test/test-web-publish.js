'use strict';
// Đăng web: chỉ giữ lại cây bị vướng, đọc lại web thật sau khi đăng, món giữ cọc, ảnh nhỏ và ảnh hỏng.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { Settings } = require('../src/web/settings');
const { inventoryRows } = require('../src/web/drive-scan');
const { build } = require('../src/web/build');
const { deploy } = require('../src/web/deploy');
const { createWeb } = require('../src/web/routes');
const { privacy } = require('../src/web/privacy');

const COST = 4500000, waits = [0,0];
const image = (color, width = 60, height = 80) => sharp({create:{width,height,channels:3,background:color}}).png().toBuffer();
async function fixture(t, count = 3) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'web-publish-')));
  const driveRoot = path.join(dir,'drive'), dataDir = path.join(dir,'private');
  const sql = new DatabaseSync(':memory:');
  t.after(async () => { sql.close(); await fs.rm(dir,{recursive:true,force:true}); });
  sql.exec(`CREATE TABLE items(id,name,price,status,stt,webSpec,saleDate,cost,priceWeb,qty DEFAULT 1); CREATE TABLE drivedirs(dir);
    CREATE TABLE itemdir(itemId,dir,manual,shared,score); CREATE TABLE sales_lead(itemId,stage)`);
  const db = {db:sql,getSettings:() => ({driveRoot,notionSyncedSource:'b'.repeat(32)})};
  const settings = new Settings(db);
  settings.save({driveRoot});
  const folder = n => path.join(driveRoot,'Kho/1. Chuôi/'+String(n).padStart(3,'0')+' Cây mẫu');
  for (let n = 1; n <= count; n++) {
    await fs.mkdir(folder(n),{recursive:true});
    await fs.writeFile(path.join(folder(n),'1.png'),await image('#'+String(n).repeat(6).slice(0,6)));
    sql.prepare('INSERT INTO items(id,name,price,status,stt,webSpec,saleDate,cost) VALUES(?,?,?,?,?,?,?,?)')
      .run('m'+n,'Cây mẫu '+n,6000000,'Còn hàng',n,JSON.stringify({type:'Chuôi',brand:'Mẫu',joint:'Radial',condition:98}),'',n === 1 ? COST : 1230000);
  }
  const rows = async () => (await inventoryRows(db,settings)).rows;
  const costs = () => new Map(sql.prepare('SELECT id,cost FROM items').all().map(r => [r.id,[r.cost]]));
  const generate = async extra => build({dataDir,config:settings.config(),rows:await rows(),privateNumbers:[COST,1230000],costs:costs(),...extra});
  const note = (id,text) => sql.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({type:'Chuôi',brand:'Mẫu',condition:98,conditionNote:text}),id);
  const inventory = {writableScope:()=>'nguon',notions:{},notionWrites:0,refreshNotion:async()=>({ok:true})};
  const read = async name => fs.readFile(path.join(dataDir,'web-dist',name),'utf8');
  return {dir,sql,db,settings,dataDir,driveRoot,folder,rows,generate,note,inventory,read};
}

test('Lộ giá thu ở một cây thì chỉ cây đó ở lại, nói rõ ô nào và chữ nào', async t => {
  const {generate,note,read} = await fixture(t);
  note('m1','Cây này em thu về 4tr5, còn đẹp');
  const out = await generate();
  assert.equal(out.count,2);
  assert.deepEqual(out.problems.map(p => [p.id,p.code,p.why]),[['m1','001','ô Mô tả tình trạng ghi giá nhập "4tr5"']]);
  const text = await read('catalog.json');
  assert.doesNotMatch(text,/4tr5/);
  assert.deepEqual(JSON.parse(text).products.map(p => p.code),['002','003']);
  // Ảnh của cây ở lại cũng không được chép lên.
  assert.equal((await fs.readdir(path.join(out.dir,'img'))).filter(f => !f.startsWith('hero-')).length,2);
  await assert.rejects(fs.access(path.join(out.dir,'p/001/index.html')));
  // Sửa chữ xong thì lên lại.
  note('m1','Còn đẹp');
  assert.deepEqual([(await generate()).count,(await generate()).problems.length],[3,0]);
});

test('Nhận ra giá thu viết tắt của chính cây đó, không bắt nhầm số khác', () => {
  const guard = privacy([COST,1230000]);
  const why = (conditionNote,cost = COST) => guard.item({name:'Cây mẫu',conditionNote},[cost]);
  for (const text of ['Giá gốc 4tr5','Mua 4,5 triệu','còn 4.500.000đ','Vốn: 4tr5','nhập vào 5tr','thu 3tr2'])
    assert.ok(why(text),text);
  for (const text of ['Đầu tẩy 12,5 mm','Thu đuôi gọn, 98%','Ren 3/8-10, nặng 540 g','Vốn là hàng trưng bày','Tháng 03/2024 thay da','Nhập khẩu, đời 2019','Giá mới ngoài tiệm 9tr'])
    assert.equal(why(text),'',text);
  assert.equal(why('Cây 4tr5',1230000),'','số của cây khác, viết tắt, thì không tính');
  assert.match(guard.site({hero:{title:'Vốn 4tr5'}}),/^phần Lời chào ghi giá nhập/);
});

test('Trùng mã, giá sai, ảnh hỏng chỉ giữ lại đúng cây đó; ảnh hỏng còn ảnh khác thì vẫn lên', async t => {
  const {generate,sql,folder} = await fixture(t,4);
  await fs.writeFile(path.join(folder(1),'2.png'),'không phải ảnh');
  await fs.writeFile(path.join(folder(2),'1.png'),'không phải ảnh');
  sql.exec("UPDATE items SET priceWeb=-5 WHERE id='m3'");
  const out = await generate();
  assert.equal(out.count,2);
  assert.deepEqual(out.skipped,['001','002']);
  assert.deepEqual(out.problems.map(p => [p.code,p.why,p.photos]),[['002','không đọc được ảnh nào',true],['003','giá web không hợp lệ',undefined]]);
});

test('Nhiều cây không đọc được ảnh thì dừng đăng vì Drive chưa sẵn, không gỡ cây khỏi web', async t => {
  const {generate,settings,folder} = await fixture(t,4);
  for (const n of [1,2,3]) await fs.writeFile(path.join(folder(n),'1.png'),'x');
  let calls = 0;
  await assert.rejects(deploy(await generate(),settings,{run:async()=>{ calls++; },live:async()=>'',waits}),/3 cây không đọc được ảnh.*Google Drive/);
  assert.equal(calls,0);
  assert.equal(settings.get('uploadPending'),undefined);
});

test('Ảnh gốc nhỏ không bị phóng to, ảnh lớn vẫn có bản 600 và 1600', async t => {
  const {generate,read,folder,dataDir} = await fixture(t,2);
  await fs.writeFile(path.join(folder(2),'1.png'),await image('#224466',900,2400));
  await generate();
  const {products} = JSON.parse(await read('catalog.json'));
  const size = async (code,key) => {
    const file = products.find(p => p.code === code).photos[0][key];
    const {width,height} = await sharp(await fs.readFile(path.join(dataDir,'web-dist',file))).metadata();
    return [file.match(/-(\d+)\.webp$/)[1],width,height].map(Number);
  };
  assert.deepEqual([await size('001','thumb'),await size('001','src')],[[80,60,80],[80,60,80]]);
  assert.deepEqual([await size('002','thumb'),await size('002','src')],[[600,225,600],[1600,600,1600]]);
});

test('Lần đăng sau không tải lại ảnh đã đọc, ảnh thay cùng tên vẫn được đọc', async t => {
  const {generate,folder,driveRoot,read} = await fixture(t,2);
  const seen = new Map(), files = fs, real = files.readFile, reads = [];
  t.mock.method(files,'readFile',(file,...rest) => {
    if (String(file).startsWith(driveRoot)) reads.push(path.basename(path.dirname(String(file))));
    return real(file,...rest);
  });
  await generate({seen});
  assert.equal(reads.length,2);
  await generate({seen});
  assert.equal(reads.length,2);
  const before = JSON.parse(await read('catalog.json')).products[0].photos[0].src;
  await fs.writeFile(path.join(folder(1),'1.png'),await image('#abcdef',61,80));
  await generate({seen});
  assert.deepEqual(reads.slice(2),['001 Cây mẫu']);
  assert.notEqual(JSON.parse(await read('catalog.json')).products.find(p => p.code === '001').photos[0].src,before);
});

test('Món đang giữ cọc vẫn lên web kèm trạng thái, dòng nhiều cây thì không', async t => {
  const {generate,read,sql} = await fixture(t,3);
  sql.exec("INSERT INTO sales_lead VALUES('m1','deposit'),('m2','deposit'),('m3','hoi'); UPDATE items SET qty=2 WHERE id='m2'");
  await generate();
  const {products} = JSON.parse(await read('catalog.json'));
  assert.deepEqual(products.map(p => [p.code,p.held]).sort(),[['001',true],['002',undefined],['003',undefined]]);
  assert.match(await read('p/001/index.html'),/LimitedAvailability/);
  assert.match(await read('p/002/index.html'),/InStock/);
  assert.doesNotMatch(await read('catalog.json'),/deposit|cọc/);
});

test('Link cũ của cây đã rời kho mở ra trang riêng, đường dẫn tính từ gốc', async t => {
  const {generate,read,settings} = await fixture(t,1);
  await generate();
  const html = await read('404.html'), {messenger,zalo} = settings.config().site.contact;
  assert.match(html,/Cây này đã rời kho/);
  assert.ok(html.includes(messenger) && html.includes('https://zalo.me/'+zalo));
  assert.doesNotMatch(html,/\{\{|(?:src|href)="(?!\/|https:)/);
  assert.match(html,/name="robots" content="noindex"/);
  assert.doesNotMatch(await read('sitemap.xml'),/404/);
});

test('Đăng xong đọc lại web thật: đúng bản mới thì ghi, còn bản cũ thì báo lỗi, không mở được thì nói chưa kiểm', async t => {
  const {generate,settings} = await fixture(t,1);
  const out = await generate();
  let calls = 0, onAir = 'bản cũ';
  const run = async () => { calls++; return {stdout:'{"success":true}'}; };
  const go = () => deploy(out,settings,{run,live:async () => onAir,waits});
  await assert.rejects(go(),/vẫn là bản cũ/);
  assert.equal(settings.get('published'),undefined);
  assert.equal(settings.get('uploadPending'),true);
  onAir = null;
  assert.match(await go(),/chưa mở được lccues\.com/);
  assert.equal(settings.get('published').verified,false);
  assert.equal(settings.get('uploadPending'),false);
  assert.equal(calls,2);
  // Chưa mở được web thì không tải lên lại, mở được thì xác nhận.
  assert.match(await go(),/Nội dung không đổi, chưa mở được/);
  onAir = out.input;
  assert.match(await go(),/Đã kiểm lại/);
  assert.equal(settings.get('published').verified,undefined);
  assert.equal(await go(),'Nội dung không đổi');
  assert.equal(calls,2);
});

test('Hostinger mất phản hồi nhưng web đã đúng bản mới thì tính là đăng xong, không gửi lại', async t => {
  const {generate,settings} = await fixture(t,1);
  const out = await generate();
  let calls = 0, onAir = '';
  const run = async () => { calls++; onAir = out.input; throw Error('mất phản hồi'); };
  assert.equal(await deploy(out,settings,{run,live:async () => onAir,waits}),'Đã đăng lên lccues.com');
  // App tắt ngang sau khi tải lên: lần sau chỉ kiểm lại.
  settings.set('uploadPending',true);
  assert.match(await deploy(out,settings,{run,live:async () => onAir,waits}),/Đã kiểm lại/);
  assert.equal(calls,1);
  settings.set('published',null);
  const missing = async () => { throw Object.assign(Error(),{code:'ENOENT'}); };
  onAir = '';
  await assert.rejects(deploy(out,settings,{run:missing,live:async () => onAir,waits}),/chưa có Hostinger CLI/);
});

test('Lần đăng ghi lý do từng cây và số lần hỏng liên tiếp cho Trang chủ', async t => {
  const env = await fixture(t,2);
  let fail = true;
  const live = async () => fail ? '' : JSON.parse(await env.read('build.json')).build;
  const {routes} = createWeb({...env,live,waits,run:async () => { if (fail) throw Error('x'); return {stdout:'{"success":true}'}; }});
  const publish = () => routes['POST /api/web/deploy']({confirm:true}), state = () => env.settings.get('publishState');
  env.note('m1','Vốn 4tr5');
  await assert.rejects(publish(),/Hostinger/);
  const {since} = state();
  await assert.rejects(publish(),/Hostinger/);
  assert.deepEqual([state().fails,state().since],[2,since]);
  fail = false;
  const sent = await publish();
  assert.deepEqual(sent.problems,[{code:'001',name:'Cây mẫu 1',why:'ô Mô tả tình trạng ghi giá nhập "4tr5"'}]);
  assert.deepEqual([state().fails,state().problems.length],[0,1]);
});
