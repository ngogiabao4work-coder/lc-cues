'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'warehouse-')));
process.env.LCR_DATA_DIR = path.join(temp,'data');
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { DriveLink, rootKey } = require('../src/drive');
const { SalesStore } = require('../src/sales');
const { Consign } = require('../src/consign');
const { Settings } = require('../src/web/settings');
const { createWeb } = require('../src/web/routes');
after(() => fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));

const COST = 2345678, DUE = 1876543;
const webSpec = JSON.stringify({type:'Chuôi',brand:'Mẫu',joint:'Radial',spa:false,condition:98});
const image = background => sharp({create:{width:40,height:50,channels:3,background}}).png().toBuffer();
let png, serial = 0;
async function fixture(t, count = 2) {
  png ||= await image('#765432');
  const dir = path.join(temp,'t'+(++serial)), driveRoot = path.join(dir,'drive'), dataDir = path.join(dir,'data');
  const db = new DB(':memory:'), x = db.db;
  t.after(() => x.close());
  const store = new PostStore(db), drive = new DriveLink(db), sales = new SalesStore(db,{});
  const consign = new Consign({poster:{store}});
  db.saveSettings({driveRoot,driveSnapshotRoot:rootKey(driveRoot)});
  db.itemUnavailable = id => !!sales.activeOrder(id) || !!sales.hold(id) || drive.dirSold(id);
  const settings = new Settings(db);
  settings.save({driveRoot});
  const folder = n => 'Kho/1. Chuôi/'+String(n).padStart(3,'0')+' Cây mẫu '+n;
  const add = n => {
    fs.mkdirSync(path.join(driveRoot,folder(n)),{recursive:true});
    for (const f of ['1.png','2.png']) fs.writeFileSync(path.join(driveRoot,folder(n),f),png);
    x.prepare('INSERT INTO items(id,name,status,stt,price,cost,webSpec) VALUES(?,?,?,?,?,?,?)')
      .run('m'+n,'Chuôi mẫu '+n,'Còn hàng',n,3000000+n*100000,COST,webSpec);
  };
  for (let n = 1; n <= count; n++) add(n);
  // live: dấu của bản đang chạy thật trên web giả.
  const hosting = {fail:false,calls:0,during:null,live:''};
  const run = async () => {
    hosting.calls++;
    await hosting.during?.();
    if (hosting.fail) throw Error('fixture');
    hosting.live = JSON.parse(fs.readFileSync(path.join(dataDir,'web-dist','build.json'),'utf8')).build;
    return {stdout:'{"success":true}'};
  };
  const inventory = {writableScope:() => 'nguon',notions:{},notionWrites:0,refreshNotion:async () => ({ok:true})};
  const deny = async () => { throw Error('Không được gọi Notion khi mở Kho'); };
  const web = createWeb({db,inventory,dataDir,consign,run,live:async () => hosting.live,waits:[0,0],request:deny,findEncoder:async () => ''});
  const glance = () => web.routes['GET /api/warehouse']();
  // Giống giao diện: còn đọc tệp ở nền thì tải lại.
  const open = async () => {
    for (let i = 0; i < 2000; i++) {
      const data = await glance();
      if (!data.web.checking) return data;
      await new Promise(resolve => setTimeout(resolve,5));
    }
    assert.fail('Đọc tệp ở nền mãi không xong');
  };
  const publish = () => web.routes['POST /api/web/deploy']({confirm:true});
  const states = async () => Object.fromEntries((await open()).rows.map(r => [r.id,r.web]));
  const sql = (text,...args) => x.prepare(text).run(...args);
  return {db,x,sql,settings,driveRoot,dataDir,folder,add,hosting,web,glance,open,publish,states};
}

test('dòng nhiều cây ghi số cây, một khách giữ cọc không khoá giá; còn một cây thì như cũ', async t => {
  const {open,sql} = await fixture(t);
  sql("UPDATE items SET qty=3 WHERE id='m1'");
  for (const id of ['m1','m2']) sql(`INSERT INTO sales_lead(name,stage,itemId,quote,deposit,createdAt,updatedAt)
    VALUES('Khách thử','deposit',?,1,1,1,1)`,id);
  const rows = Object.fromEntries((await open()).rows.map(r => [r.id,r]));
  assert.deepEqual([rows.m1.qty,rows.m1.held],[3,undefined]);
  assert.deepEqual([rows.m2.qty,rows.m2.held],[undefined,true]);
});

test('chưa có dấu thì ghi chưa rõ, đăng xong thì khớp, xem trước không ghi dấu', async t => {
  const {open,publish,web,settings,hosting,dataDir,states} = await fixture(t);
  // Máy đã đăng bằng bản Radar cũ, chưa có dấu từng món.
  settings.set('published',{hash:'cũ',at:123,count:2,sold:0});
  let data = await open();
  assert.deepEqual(data.rows.map(r => r.web.state),['unknown','unknown']);
  assert.deepEqual([data.web.pending,data.web.publishedAt],[0,123]);
  await web.routes['POST /api/web/build']();
  assert.equal(settings.get('publishedItems'),undefined);
  assert.equal((await states()).m1.state,'unknown');
  await publish();
  data = await open();
  assert.deepEqual(data.rows.map(r => [r.web.state,r.web.live,r.web.next]),[['live',3300000,3300000],['live',3200000,3200000]]);
  assert.deepEqual([data.web.pending,data.web.error,data.web.busy,data.web.connected],[0,'',false,true]);
  // Cập nhật từ bản cũ, nội dung y nguyên: xác nhận không đổi cũng đủ để ghi dấu.
  settings.set('publishedItems',null);
  assert.equal((await states()).m1.state,'unknown');
  assert.match((await publish()).message,/^Nội dung không đổi/);
  assert.equal(hosting.calls,1);
  assert.equal((await states()).m1.state,'live');
  // Dấu nằm trên máy, không vào thư mục web.
  const marks = Object.values(settings.get('publishedItems').items).flatMap(i => [i.specs,i.photos]);
  for (const name of fs.readdirSync(path.join(dataDir,'web-dist'),{recursive:true})) if (/\.(json|html|xml|txt)$/.test(name)) {
    const text = fs.readFileSync(path.join(dataDir,'web-dist',name),'utf8');
    assert.ok(!/publishedItems/.test(text) && !marks.some(m => text.includes(m)),name);
  }
  // Dấu của bản đăng khác không được dùng.
  settings.set('published',{...settings.get('published'),hash:'khác'});
  assert.equal((await states()).m1.state,'unknown');
});

test('đổi giá, ảnh, thông số, ẩn, thiếu ảnh và món mới ra đúng trạng thái kèm lý do', async t => {
  const {open,publish,web,states,sql,settings,add,driveRoot,folder} = await fixture(t,8);
  await publish();
  sql("UPDATE items SET priceWeb=3500000 WHERE id='m1'");
  settings.set('item:m2',{order:['2.png','1.png']});
  sql("UPDATE items SET name=?,webSpec=? WHERE id='m3'",'Chuôi tên mới',JSON.stringify({...JSON.parse(webSpec),condition:90}));
  settings.set('item:m4',{hidden:true});
  settings.set('item:m5',{excluded:['1.png','2.png']});
  // Ô nội bộ đổi trên Notion làm mốc sửa đổi, khách không thấy gì khác.
  sql("UPDATE items SET cost=1,priceUp=9,webSpec=? WHERE id='m6'",JSON.stringify({...JSON.parse(webSpec),updatedAt:Date.now()}));
  // Thay ảnh cùng tên trên Drive.
  fs.writeFileSync(path.join(driveRoot,folder(7),'1.png'),await image('#ff0000'));
  // Giá web nhập tay trùng đúng giá đang hiện thì vẫn là khớp. Xem trước không đổi mốc so.
  sql("UPDATE items SET priceWeb=3950000 WHERE id='m8'");
  assert.equal((await states()).m8.live,3950000);
  add(10); add(11); add(12); add(13);
  settings.set('item:m11',{hidden:true});
  for (const f of ['1.png','2.png']) fs.rmSync(path.join(driveRoot,folder(12),f));
  sql("UPDATE items SET price=NULL WHERE id='m13'");
  await web.routes['POST /api/web/build']();
  const now = await states();
  assert.deepEqual(now.m1,{state:'changed',live:3200000,next:3500000,why:'Giá 3.200.000 → 3.500.000'});
  assert.deepEqual([now.m2.state,now.m2.why],['changed','Đổi ảnh']);
  assert.deepEqual([now.m3.state,now.m3.why],['changed','Đổi tên · Đổi thông số']);
  assert.deepEqual(now.m4,{state:'hidden',live:3550000,next:null,why:'Đã ẩn, web còn hiện'});
  assert.deepEqual([now.m5.state,now.m5.next,now.m5.why],['changed',null,'Đăng lại sẽ gỡ khỏi web vì thiếu ảnh']);
  assert.equal(now.m6.state,'live');
  assert.deepEqual([now.m7.state,now.m7.why],['changed','Đổi ảnh']);
  assert.equal(now.m8.state,'live');
  assert.deepEqual(now.m10,{state:'new',live:null,next:4200000,why:''});
  assert.deepEqual(now.m11,{state:'hidden',live:null,next:null,why:''});
  assert.deepEqual([now.m12.state,now.m12.why],['blocked','Thiếu ảnh']);
  assert.deepEqual([now.m13.state,now.m13.next],['new',null]);
  const {web:info} = await open();
  assert.deepEqual(info.counts,{changed:5,new:2,hidden:1,gone:0});
  assert.equal(info.pending,8);
  await publish();
  const done = await states();
  assert.equal((await open()).web.pending,0);
  assert.deepEqual([done.m1.live,done.m4.live,done.m13.state,done.m13.live],[3500000,null,'live',0]);
});

test('món đã bán hoặc mất khỏi Kho còn trên web thì báo tên, mã dùng lại và trùng mã nói rõ', async t => {
  const {open,publish,states,sql,settings,add} = await fixture(t,4);
  await publish();
  sql("UPDATE items SET status='Đã bán' WHERE id='m1'");
  sql("DELETE FROM items WHERE id='m2'");
  sql("INSERT INTO items(id,name,status,stt,price,webSpec) VALUES('khac','Chuôi khác','Còn hàng',2,9000000,?)",webSpec);
  const data = await open();
  assert.ok(!data.rows.some(r => r.id === 'm1'));
  assert.deepEqual(data.web.gone,[{code:'001',name:'Chuôi mẫu 1'},{code:'002',name:'Chuôi mẫu 2'}]);
  const again = data.rows.find(r => r.id === 'khac');
  assert.deepEqual([again.code,again.web.state,again.web.live],['002','new',null]);
  assert.deepEqual(data.web.counts,{changed:0,new:1,hidden:0,gone:2});
  await publish();
  assert.equal((await open()).web.pending,0);
  // Đã nằm đúng mục đã bán thì thôi, bán lại hoặc ẩn đi mới tính.
  sql("UPDATE items SET status='Còn hàng' WHERE id='m1'");
  assert.deepEqual((await states()).m1,{state:'changed',live:null,next:3200000,why:'Web còn ghi đã bán'});
  sql("UPDATE items SET status='Đã bán' WHERE id='m1'");
  settings.set('item:m1',{hidden:true});
  assert.equal((await open()).web.counts.gone,1);
  settings.set('item:m1',{});
  // Trùng mã làm cả lần đăng bị chặn nên phải nói trước, kể cả trùng với món đã bán.
  add(5);
  sql("UPDATE items SET stt=1 WHERE id='m5'");
  // STT lệch với tên thư mục nên món không nhận ảnh, lý do thật là trùng mã.
  assert.equal((await states()).m5.why,'Thiếu ảnh · Trùng mã #001 với Chuôi mẫu 1 (đã bán)');
  assert.equal((await open()).web.error,'');
  settings.set('folder:m5',{root:settings.config().driveRoot,dir:'Kho/1. Chuôi/005 Cây mẫu 5'});
  assert.equal((await states()).m5.state,'blocked');
  assert.equal((await states()).m5.why,'Trùng mã #001 với Chuôi mẫu 1 (đã bán)');
  assert.match((await open()).web.error,/Trùng mã #001/);
  // Hai cây trùng mã ở lại máy, các cây khác vẫn lên web.
  const sent = await publish();
  assert.deepEqual(sent.problems.map(p => p.code),['001','001']);
  assert.match(sent.problems[0].why,/trùng mã/);
});

test('giá đổi trong lúc tải lên vẫn báo lệch, đăng lỗi không báo khớp', async t => {
  const {open,publish,states,sql,hosting,settings} = await fixture(t);
  let during;
  hosting.during = async () => {
    sql("UPDATE items SET priceWeb=5000000 WHERE id='m1'");
    during = await open();
  };
  await publish();
  assert.deepEqual([during.web.busy,during.web.error],[true,'']);
  assert.ok(during.rows.every(r => r.web.state === 'unknown'));
  const after = await states();
  assert.deepEqual(after.m1,{state:'changed',live:3200000,next:5000000,why:'Giá 3.200.000 → 5.000.000'});
  assert.equal(after.m2.state,'live');
  hosting.during = null;
  hosting.fail = true;
  const before = settings.get('publishedItems');
  await assert.rejects(publish(),/Hostinger/);
  assert.deepEqual(settings.get('publishedItems'),before);
  const failed = await open();
  assert.ok(failed.rows.every(r => r.web.state === 'unknown' && r.web.why === 'Chưa xác nhận lần đăng gần nhất'));
  assert.match(failed.web.error,/Hostinger chưa xác nhận/);
  hosting.fail = false;
  await publish();
  assert.deepEqual((await open()).rows.map(r => r.web.state),['live','live']);
});

test('Drive ngắt: Kho vẫn đủ món, không báo lệch vì mất ảnh, vẫn thấy giá đổi và ẩn được', async t => {
  const {open,publish,web,sql,driveRoot,folder} = await fixture(t,3);
  await publish();
  sql('INSERT INTO drivedirs(dir,name,catName,place,photos) VALUES(?,?,?,?,?)',folder(1),'001 Cây mẫu 1','1. Chuôi','kho','["1.png","2.png"]');
  sql("UPDATE items SET priceWeb=4000000 WHERE id='m2'");
  const check = async pattern => {
    const data = await open(), by = Object.fromEntries(data.rows.map(r => [r.id,r]));
    assert.equal(data.rows.length,3);
    assert.match(data.web.error,pattern);
    assert.match(data.web.error,/Quản trị web → Thư mục ảnh/);
    assert.deepEqual(['m1','m2','m3'].map(id => by[id].web.state),['unknown','changed','unknown']);
    assert.equal(by.m1.web.live,3200000);
    assert.deepEqual(data.web.counts,{changed:1,new:0,hidden:0,gone:0});
    assert.deepEqual(by.m1.photos,['1.png','2.png']);
    assert.ok(data.rows.every(r => !r.missing.includes('Ảnh')));
  };
  const away = driveRoot+'-away';
  fs.renameSync(driveRoot,away);
  await check(/Không đọc được thư mục ảnh/);
  const hide = hidden => web.routes['POST /api/web/visibility']({ids:['m3'],hidden});
  assert.deepEqual(await hide(true),{done:['m3'],failed:[]});
  assert.deepEqual((await open()).web.counts,{changed:1,new:0,hidden:1,gone:0});
  await hide(false);
  fs.mkdirSync(driveRoot);
  await check(/Không thấy ảnh nào/);
  fs.rmdirSync(driveRoot);
  fs.renameSync(away,driveRoot);
  assert.equal((await open()).web.error,'');
});

test('ẩn hiện nhiều món trong một lượt, giữ các lựa chọn khác, từ chối món không lên web', async t => {
  const {web,sql,settings,states,hosting,publish} = await fixture(t,3);
  const set = body => web.routes['POST /api/web/visibility'](body);
  settings.set('item:m1',{order:['2.png'],excluded:['1.png'],override:3000000});
  sql("UPDATE items SET status='Đã bán' WHERE id='m3'");
  const result = await set({ids:['m1','kg:7','m2','trade:1','m3','mat','m1'],hidden:true});
  assert.deepEqual(result.done,['m1','m2']);
  assert.deepEqual(result.failed.map(f => f.id),['kg:7','trade:1','m3','mat']);
  assert.ok(result.failed.every(f => f.error));
  assert.deepEqual(settings.get('item:m1'),{order:['2.png'],excluded:['1.png'],override:3000000,hidden:true});
  assert.equal(settings.get('item:kg:7'),undefined);
  assert.deepEqual(Object.values(await states()).map(w => w.state),['hidden','hidden']);
  await set({ids:['m1','m2'],hidden:false});
  settings.set('item:m1',{});
  for (const body of [undefined,{},{ids:[],hidden:true},{ids:['m1']},{ids:['m1'],hidden:'1'}]) await assert.rejects(set(body),/Chọn món/);
  let blocked;
  hosting.during = async () => { blocked = await set({ids:['m1'],hidden:true}).catch(e => e.message); };
  await publish();
  assert.match(blocked,/đang xử lý Web/);
  assert.equal(settings.get('item:m1').hidden,undefined);
});

test('bài đăng từng món tính cả bài tổng, bỏ bài lưu trữ và đã bán; có ký gửi, giữ cọc, cây nhận đổi', async t => {
  const {open,sql,settings} = await fixture(t,4);
  sql("INSERT INTO items(id,name,status,price,priceUp,webSpec) VALUES('trade:5','Ngọn nhận đổi','Còn hàng',2000000,1900000,'{}')");
  const job = (id,kind,itemId,extra = {}) => sql('INSERT INTO pjob(id,title,kind,itemId,acc,active,archivedAt,status,members,price,priceUp,images,srcDir) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id,extra.title || 'Bài '+id,kind,itemId,'acc1',extra.active ?? 1,extra.archivedAt || 0,extra.status || 'dang',
    JSON.stringify((extra.members || []).map(itemId => ({itemId}))),extra.price || 0,extra.priceUp || null,extra.images || '[]','NGUON_RIENG');
  job(1,'','m1'); job(2,'','m1',{active:0}); job(3,'tong','',{members:['m1','m2','m1']});
  job(4,'','m1',{archivedAt:5}); job(5,'','m1',{status:'daban'}); job(6,'tong','',{members:['m2','m4']});
  job(7,'kygui','',{title:'Cơ gửi hoàn về '+DUE,price:4000000,priceUp:3900000,images:'["bìa 1.jpg"]'});
  job(8,'','trade:5');
  const post = (jobId,itemId,gid,postedAt,status = 'ok',link = 'l') => Number(sql('INSERT INTO ppost(jobId,itemId,gid,postedAt,status,link) VALUES(?,?,?,?,?,?)',
    jobId,itemId,gid,postedAt,status,link).lastInsertRowid);
  const first = post(1,'m1','g1',100);
  post(2,'m1','g1',200); post(3,'','g2',300); post(4,'m1','g3',900); post(5,'m1','g4',900);
  post(1,'m1','g5',950,'cho_duyet'); post(1,'m1','g6',950,'ok',''); post(1,'món cũ','g7',960); post(7,'','g8',400);
  const up = (t,confirmed) => sql("INSERT INTO pact(acc,kind,t,postId,confirmedAt) VALUES('acc1','up',?,?,?)",t,first,confirmed);
  up(500,501); up(800,0);
  sql("INSERT INTO sales_lead(name,stage,itemId,deposit,createdAt,updatedAt) VALUES('Khách thử','deposit','m4',777123,1,1)");
  sql("INSERT INTO item_price_log(itemId,oldPrice,newPrice,at,kind,[by]) VALUES('m1',1,2,77,'dang','app')");
  sql("UPDATE items SET priceUp=2900000 WHERE id IN ('m1','m4')");
  settings.save({site:{showcase:{codes:['002']}}});
  const data = await open(), by = Object.fromEntries(data.rows.map(r => [r.id,r]));
  assert.deepEqual([by.m1.posts.active,by.m1.posts.groups,by.m1.posts.lastAt],[2,2,500]);
  assert.deepEqual(by.m1.posts.jobs.map(j => j.id).sort(),[1,2,3]);
  assert.deepEqual(by.m1.posts.jobs.find(j => j.id === 3),{id:3,title:'Bài 3',kind:'tong',acc:'acc1',active:true});
  // Bài tổng 6 có món giữ cọc nên app không đăng được.
  assert.equal(by.m2.posts.active,1);
  assert.equal(by.m2.posts.jobs.find(j => j.id === 6).blocked,true);
  assert.deepEqual(by.m3.posts,{active:0,jobs:[],groups:0,lastAt:0});
  assert.deepEqual([by.m1.category,by.m1.at,by.m1.priceUp,by.m1.held],['chuoi',77,2900000,undefined]);
  assert.deepEqual([by.m4.held,by.m4.priceUp,by.m4.at],[true,2900000,0]);
  const kg = by['kg:7'];
  assert.deepEqual([kg.kg,kg.code,kg.name,kg.price,kg.priceUp,kg.cover,kg.web.state],
    [true,'KG7','Cơ gửi',4000000,3900000,'/media/7/b%C3%ACa%201.jpg','none']);
  assert.deepEqual([kg.posts.active,kg.posts.groups,kg.posts.lastAt],[1,1,400]);
  assert.ok(!['dir','srcDir','owner'].some(k => k in kg));
  const trade = by['trade:5'];
  assert.deepEqual([trade.kg,trade.category,trade.price,trade.priceUp,trade.web.state,trade.posts.active,trade.missing],
    [false,'ngon',2000000,1900000,'none',1,[]]);
  assert.deepEqual(data.featured,['002']);
  assert.doesNotMatch(JSON.stringify(data),/NGUON_RIENG|1876543/);
});

test('không lộ giá thu, tên khách, tiền trả chủ, mã QR hay token', async t => {
  const {sql,open,publish,settings,db} = await fixture(t);
  db.saveSettings({notionToken:'ntn_MOI_BI_MAT'});
  const config = settings.get('config');
  settings.set('config',{...config,qr:'data:image/png;base64,QR_RIENG'});
  sql("INSERT INTO pjob(id,title,kind,price,note,caption) VALUES(9,?,'kygui',5000000,'GHI_CHU_RIENG','CAPTION_RIENG')",'Cơ gửi trả chủ '+DUE);
  sql("INSERT INTO kg_item(owner,dir,name,job,due) VALUES('CHU_RIENG','SGC/CHU_RIENG/Cơ gửi','Cơ gửi',9,?)",DUE);
  sql("INSERT INTO sales_lead(name,stage,itemId,deposit,note,createdAt,updatedAt) VALUES('KHACH_RIENG','deposit','m2',777123,'NOTE_RIENG',1,1)");
  sql("INSERT INTO items(id,name,status,price,cost,webSpec) VALUES('trade:5','Ngọn nhận đổi','Còn hàng',2000000,?,'{\"buyer\":\"KHACH_RIENG\"}')",COST);
  sql("UPDATE items SET webSpec=? WHERE id='m1'",JSON.stringify({...JSON.parse(webSpec),buyer:'KHACH_RIENG',cost:COST,saleNote:'NOTE_RIENG'}));
  const secret = new RegExp(['RIENG','MOI_BI_MAT','base64','777123',COST,DUE,'"(?:cost|due|owner|qr|buyer|notionToken|caption|deposit)"'].join('|'));
  await publish();
  const data = await open();
  assert.equal(data.rows.length,4);
  assert.doesNotMatch(JSON.stringify(data),secret);
  assert.doesNotMatch(JSON.stringify(settings.get('publishedItems')),secret);
  fs.renameSync(config.driveRoot,config.driveRoot+'-x');
  assert.doesNotMatch(JSON.stringify(await open()),secret);
});

test('ổ Drive chậm: mở Kho không chờ đọc từng ảnh, đọc nền có giới hạn, lúc đăng đọc lại từ ổ', async t => {
  const {web,glance,open,publish,add,states,x,driveRoot,folder} = await fixture(t);
  await publish();
  const files = fs.promises, stat = files.stat;
  let calls = 0, busy = 0, most = 0;
  t.mock.method(files,'stat',async file => {
    if (!String(file).startsWith(driveRoot)) return stat(file);
    calls++;
    most = Math.max(most,++busy);
    await new Promise(resolve => setTimeout(resolve,5));
    try { return await stat(file); } finally { busy--; }
  });
  // Thay ảnh cùng tên: lần mở đầu trả ngay, chưa dám nói đổi, đọc xong mới báo.
  fs.writeFileSync(path.join(driveRoot,folder(1),'1.png'),await image('#00ff00'));
  await web.routes['POST /api/web/refresh']();
  const first = await glance();
  assert.equal(first.web.checking,true);
  assert.deepEqual(first.rows.map(r => r.web.state),['live','live']);
  assert.ok(calls < 4,'Đã chờ '+calls+' lần đọc');
  assert.deepEqual((await states()).m1,{state:'changed',live:3200000,next:3200000,why:'Đổi ảnh'});
  assert.equal(calls,4);
  // Mở lại ngay sau đó dùng kết quả đã nhớ. Món mới chỉ đọc thêm ảnh của nó.
  assert.equal((await glance()).web.checking,false);
  assert.equal(calls,4);
  add(3);
  await open();
  assert.equal(calls,6);
  assert.equal(most,3);
  // Trong lúc còn nhớ kết quả cũ, đăng vẫn đọc lại nên dấu theo ảnh mới, Kho khớp ngay.
  fs.writeFileSync(path.join(driveRoot,folder(2),'1.png'),await image('#0000ff'));
  await publish();
  assert.equal(calls,18,'lấy dấu 6 ảnh trước khi dựng, rồi xem 6 ảnh có đổi không');
  const after = await glance();
  assert.equal(after.web.checking,false);
  assert.deepEqual(after.rows.map(r => r.web.state),['live','live','live']);
  // Tệp không đọc được cỡ thì không kết luận là đổi ảnh và không báo đọc mãi.
  files.stat.mock.mockImplementation(async file => {
    if (!String(file).startsWith(driveRoot)) return stat(file);
    throw Error('fixture');
  });
  await web.routes['POST /api/web/refresh']();
  assert.deepEqual((await open()).rows.map(r => r.web.state),['live','live','live']);
  // Phần không cần đọc tệp vẫn báo ngay.
  x.prepare("UPDATE items SET priceWeb=9000000 WHERE id='m1'").run();
  assert.equal((await glance()).rows.find(r => r.id === 'm1').web.why,'Giá 3.200.000 → 9.000.000');
});

test('quét thư mục cùng lúc tối đa 4, giữ đúng thứ tự và báo lỗi của thư mục đứng trước', async t => {
  const root = path.join(temp,'quet'), files = fs.promises, readdir = files.readdir;
  const names = [];
  for (const group of ['Kho','SGC','Đã Bán']) for (const category of ['1. Chuôi','2. Ngọn']) {
    for (let n = 1; n <= 6; n++) names.push([group,category,'0'+n+' Cây'].join('/'));
  }
  for (const dir of [...names,'SGC/K09 Ảnh rời','SGC/Trống']) {
    fs.mkdirSync(path.join(root,dir),{recursive:true});
    if (dir !== 'SGC/Trống') for (const f of ['10.jpg','2.jpg','a.mp4','ghi.txt']) fs.writeFileSync(path.join(root,dir,f),'x');
  }
  const { scan } = require('../src/web/drive-scan');
  let busy = 0, most = 0, bad = [];
  t.mock.method(files,'readdir',async (dir,options) => {
    most = Math.max(most,++busy);
    // Thư mục đứng trước trả lời chậm hơn thư mục đứng sau.
    await new Promise(resolve => setTimeout(resolve,/01 Cây$/.test(dir) ? 25 : 2));
    try {
      const hit = bad.find(name => String(dir).replaceAll('\\','/').endsWith(name));
      if (hit) throw Error(hit);
      return await readdir(dir,options);
    } finally { busy--; }
  });
  const result = await scan(root), tree = async dir => (await readdir(path.join(root,dir),{withFileTypes:true})).filter(d => d.isDirectory()).map(d => d.name);
  // Đi lần lượt từng thư mục như bản cũ để đối chiếu thứ tự.
  const expected = [];
  for (const group of ['Kho',...(await tree('')).filter(name => name !== 'Kho')]) for (const category of await tree(group)) {
    for (const child of await tree(group+'/'+category)) expected.push([group,category,child].join('/'));
    if (group+'/'+category === 'SGC/K09 Ảnh rời') expected.push('SGC/K09 Ảnh rời');
  }
  assert.deepEqual(result.map(f => f.dir),expected);
  assert.equal(result.length,37);
  assert.equal(most,4);
  const loose = result.find(f => f.dir === 'SGC/K09 Ảnh rời');
  assert.deepEqual(loose,{dir:'SGC/K09 Ảnh rời',name:'K09 Ảnh rời',type:'',sold:false,consigned:true,photos:['2.jpg','10.jpg'],videos:['a.mp4']});
  bad = ['1. Chuôi/01 Cây','1. Chuôi/02 Cây'];
  await assert.rejects(scan(root),{message:result[0].dir.endsWith('01 Cây') ? '1. Chuôi/01 Cây' : '1. Chuôi/02 Cây'});
  assert.equal(busy,0);
});

test('ảnh món theo cỡ: w=640, w=1280, cỡ lạ báo 400, ảnh thay trùng tên ra ảnh mới', async t => {
  const {web,driveRoot,dataDir,folder} = await fixture(t,1);
  const file = path.join(driveRoot,folder(1),'1.png');
  const paint = (background,at) => sharp({create:{width:2400,height:1800,channels:3,background}}).png().toFile(file)
    .then(() => fs.utimesSync(file,at,at));
  await paint('#b02020',1700000000);
  fs.writeFileSync(path.join(driveRoot,folder(1),'hong.jpg'),'không phải ảnh');
  const send = (res,code,body,type,headers = {}) => { res.writeHead(code,{'Content-Type':type,...headers}); res.end(body); };
  const server = require('node:http').createServer((req,res) => web.serve(new URL(req.url,'http://x'),res,send)).listen(0,'127.0.0.1');
  t.after(() => server.close());
  await require('node:events').once(server,'listening');
  const get = (q,headers) => fetch('http://127.0.0.1:'+server.address().port+'/api/web/photo?'+new URLSearchParams({dir:folder(1),f:'1.png',...q}),{headers});
  const bytes = async res => Buffer.from(await res.arrayBuffer());
  let first;
  for (const w of [640,1280]) {
    const res = await get({w}), size = await sharp(await bytes(res)).metadata();
    assert.deepEqual([res.status,size.format,size.width,size.height],[200,'jpeg',w,w*3/4]);
    first ||= res;
  }
  assert.equal(fs.readdirSync(path.join(dataDir,'thumbs')).length,2);
  const etag = first.headers.get('etag');
  assert.equal((await get({w:640},{'If-None-Match':etag})).status,304);
  for (const w of ['641','6000','-1','abc']) assert.equal((await get({w})).status,400,w);

  await paint('#2020b0',1700000100);
  const next = await get({w:640},{'If-None-Match':etag});
  assert.equal(next.status,200);
  const {dominant} = await sharp(await bytes(next)).stats();
  assert.ok(dominant.b > dominant.r,'Phải ra ảnh mới');

  // Cách gọi cũ giữ nguyên.
  const small = await get({thumb:'1'});
  assert.equal(small.headers.get('content-type'),'image/webp');
  assert.deepEqual(await bytes(await get({})),fs.readFileSync(file));

  for (const q of [{dir:'../ngoai'},{dir:'.an/mon'},{f:'../1.png'},{f:'khong-co.png'}]) assert.equal((await get({w:640,...q})).status,404);
  const broken = await get({w:640,f:'hong.jpg'});
  assert.equal(broken.status,422);
  assert.equal(await broken.text(),'Ảnh không đọc được: hong.jpg');
  fs.renameSync(driveRoot,driveRoot+'-mat');
  const gone = await get({w:640});
  assert.deepEqual([gone.status,await gone.text()],[404,'Không có']);
});

test('kho lớn: đọc bài bằng vài câu, không tăng theo số món', async t => {
  const {x,sql,open} = await fixture(t,0);
  x.exec('BEGIN');
  for (let n = 1; n <= 500; n++) {
    sql('INSERT INTO items(id,name,status,stt,price,webSpec) VALUES(?,?,?,?,?,?)','m'+n,'Chuôi '+n,'Còn hàng',n,1000000+n,webSpec);
    sql("INSERT INTO pjob(id,title,itemId,kind,active,status) VALUES(?,?,?,'',1,'dang')",n,'Bài '+n,'m'+n);
  }
  for (let i = 0; i < 20; i++) sql("INSERT INTO pjob(title,kind,active,status,members) VALUES('Tổng','tong',1,'dang',?)",
    JSON.stringify(Array.from({length:20},(_,k) => ({itemId:'m'+(i*20+k+1)}))));
  for (let i = 0; i < 8000; i++) sql("INSERT INTO ppost(jobId,itemId,gid,postedAt,status,link) VALUES(?,?,?,?,'ok','l')",i%500+1,'m'+(i%500+1),'g'+i%60,i);
  for (let i = 1; i <= 8000; i++) sql("INSERT INTO pact(acc,kind,t,postId,confirmedAt) VALUES('a','up',?,?,1)",i,i);
  x.exec('COMMIT');
  fs.mkdirSync(path.join(temp,'t'+serial,'drive','Kho'),{recursive:true});
  let reads = 0;
  const prepare = x.prepare.bind(x);
  x.prepare = text => { if (/\b(ppost|pact|pjob)\b/.test(text)) reads++; return prepare(text); };
  await open();
  assert.ok(reads < 10,'Đọc '+reads+' lần');
  const start = performance.now(), data = await open(), total = performance.now()-start;
  assert.equal(data.rows.length,500);
  assert.equal(data.rows.find(r => r.id === 'm1').posts.jobs.length,2);
  assert.ok(total < 2000,'Mất '+Math.round(total)+' ms');
  t.diagnostic('500 món, 8000 bài, 8000 lượt up: '+Math.round(total)+' ms');
});
