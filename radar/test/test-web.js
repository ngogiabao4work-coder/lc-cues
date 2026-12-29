'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { webPrice } = require('../src/web/price');
const { missing, videoId } = require('../src/web/validate');
const { Settings, siteConfig, preferences } = require('../src/web/settings');
const { scan, inventoryRows } = require('../src/web/drive-scan');
const { build, hashTree } = require('../src/web/build');
const { prepareVideo } = require('../src/web/video');
const { deploy, scheduler, interval } = require('../src/web/deploy');
const { readSpecs, patchFor, connection } = require('../src/web/notion');
const { createWeb } = require('../src/web/routes');
const { invoice } = require('../src/web/invoice');
const id = 'a'.repeat(32), source = 'b'.repeat(32), customerSource = 'c'.repeat(32);
const specs = { type:'Chuôi',brand:'Mẫu',joint:'Radial',spa:false,condition:98 };
const sale = { buyer:'Khách thử', price:3234000, contact:'Tin nhắn', facebookLink:'facebook.com/demo.buyer' };
const png = () => sharp({create:{width:60,height:80,channels:3,background:'#765432'}}).png().toBuffer();
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'web-radar-'));
  const driveRoot = path.join(dir,'drive'), dataDir = path.join(dir,'private');
  const sql = new DatabaseSync(':memory:');
  t.after(async () => { sql.close(); await fs.rm(dir,{recursive:true,force:true}); });
  sql.exec('CREATE TABLE items(id,name,price,status,stt,webSpec,saleDate,cost,priceWeb); CREATE TABLE drivedirs(dir); CREATE TABLE itemdir(itemId,dir,manual,shared,score)');
  const db = {db:sql,getSettings:() => ({driveRoot,notionSyncedSource:source,notionCustomerSource:customerSource})};
  const settings = new Settings(db);
  settings.save({driveRoot});
  const insert = async (n,folder, status = 'Còn hàng') => {
    const target = path.join(driveRoot,folder);
    await fs.mkdir(target,{recursive:true});
    await fs.writeFile(path.join(target,'1.png'),await png());
    sql.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,NULL)').run(n === 1 ? id : String(n),'Cây mẫu '+n,3400000,status,n,JSON.stringify(specs),'',2345678);
  };
  await insert(1,'Kho/1. Chuôi/001 Cây mẫu');
  const inventory = {writableScope:()=>source,notions:{},notionWrites:0,refreshNotion:async()=>({ok:true})};
  const rows = () => inventoryRows(db,settings);
  const generate = async () => build({dataDir,config:settings.config(),rows:(await rows()).rows,privateNumbers:[2345678,3400000]});
  return {settings,driveRoot,dataDir,db,inventory,insert,rows,generate};
}

test('Giá web dùng đúng cả 5 mốc, so sánh 5% và số nguyên', () => {
  assert.deepEqual([1200000,2200000,2400000,3400000,10800000].map(webPrice),[1250000,2300000,2500000,3550000,11200000]);
  assert.equal(webPrice(2000000),2100000);
  assert.equal(webPrice(10000000),10300000);
  for (const price of [0,-1,null,Infinity,'',NaN]) assert.equal(webPrice(price),null);
});
test('Thiếu theo từng loại, BU chưa spa khác chưa xác định', () => {
  assert.deepEqual(missing(specs),[]);
  assert.deepEqual(missing({...specs,spa:null}),['BU']);
  assert.deepEqual(missing({type:'Bao'}),['Hãng','Kích cỡ']);
  for (const type of ['Ngọn','Carbon']) assert.deepEqual(missing({...specs,type}),['Đường kính tẩy (mm)','Đầu tẩy','Chất liệu']);
  for (const type of ['Phá','Nhảy','Phá nhảy','Full cây','Khác']) assert.deepEqual(missing({...specs,type}),['Đầu tẩy']);
  assert.equal(videoId('https://drive.google.com/file/d/abcd1234xyz/view'),'abcd1234xyz');
  assert.throws(() => videoId('javascript:alert(1)'));
});
test('Quét cả thư mục phẳng, nối itemdir, nhận cây mồ côi và Đã Bán', async t => {
  const {driveRoot,insert,rows,db} = await fixture(t);
  await insert(2,'Đã Bán/Chuôi/002 B');
  await insert(3,'Kho/Chuôi/Không trùng tên');
  const folder = 'Kho/Chuôi/Không trùng tên';
  db.db.prepare('INSERT INTO drivedirs VALUES (?)').run(folder);
  db.db.prepare('INSERT INTO itemdir VALUES (?,?,1,0,1)').run('3',folder);
  await fs.mkdir(path.join(driveRoot,'Kho/Chuôi/Mới'));
  await fs.writeFile(path.join(driveRoot,'Kho/Chuôi/Mới/x.jpg'),await png());
  const state = await rows();
  assert.equal(state.rows.find(r => r.id==='2').sold,true);
  assert.equal(state.rows.find(r => r.id==='3').dir,folder);
  assert.deepEqual(state.orphan.map(f=>f.name),['Mới']);
  assert.equal((await scan(path.join(driveRoot,'Kho'))).length,3);
});
test('Xuất 21 cây, link thiếu thông số, bán ẩn giá, ảnh chuẩn, không lộ dữ liệu, băm ổn định', async t => {
  const {settings,insert,generate,db} = await fixture(t);
  for (let n=2; n<=21; n++) await insert(n,'Kho/Ngọn/'+n+' B');
  for (const [key,type,name] of [['2','Ngọn','Ngọn Uni-loc'],['3','Bao','Bao'],['4','Phá','Phá'],['5','Chuôi','Chuôi uniloc']]) {
    db.db.prepare('UPDATE items SET name=?,webSpec=? WHERE id=?').run(name,JSON.stringify({type}),key);
  }
  await insert(22,'Đã Bán/Chuôi/022 B');
  await insert(23,'Kho/Chuôi/023 B','Đã bán');
  db.db.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({brand:'X<Y',buyer:sale.buyer,cost:2345678}),id);
  settings.save({returns:'Câu riêng tư',site:{contact:{secret:'tuyệt mật'}}});
  settings.set('item:'+id,{videos:['abcd1234xyz']});
  const out = await generate(), file = name => path.join(out.dir,name);
  assert.equal(out.count,21); assert.equal(out.sold,2);
  const json = JSON.parse(await fs.readFile(file('catalog.json')));
  const p = json.products.find(x=>x.code==='001');
  for (const [code,joint] of [['002','Uni-loc'],['003',''],['004',''],['005','Uni-loc']]) {
    assert.equal(json.products.find(row=>row.code===code).joint,joint);
  }
  assert.equal(p.displayPrice,3550000);
  assert.equal(p.joint,'Radial');
  assert.match(p.unitKey,/^[a-f0-9]{32}$/);
  assert.notEqual(p.unitKey,id);
  assert.deepEqual(Object.keys(p).sort(),'code unitKey status name type brand joint condition conditionNote tipMm tip material size spa full displayPrice updatedAt photos videos'.split(' ').sort());
  assert.equal(p.videos[0].driveId,'abcd1234xyz');
  assert.deepEqual(Object.keys(json.sold[0]).sort(),'code name type brand condition photos'.split(' ').sort());
  const meta = await sharp(await fs.readFile(file('assets/og/001.jpg'))).metadata();
  assert.deepEqual([meta.width,meta.height],[1200,630]);
  // Ảnh gốc cao 80 thì giữ nguyên 80, không phóng to thành 600 và 1600.
  for (const key of ['thumb','src']) assert.equal((await sharp(await fs.readFile(file(p.photos[0][key]))).metadata()).height,80);
  const html = await fs.readFile(file('p/001/index.html'),'utf8');
  assert.match(html,/og:image.*https:\/\/lccues.com\/assets\/og\/001.jpg/);
  assert.match(html,/X&lt;Y · 98%|X&lt;Y · Hỏi em/);
  assert.match(html,/3\.550\.000đ/); assert.doesNotMatch(html,/location\.replace/);
  assert.match(html,/<base href="\.\.\/\.\.\/">/);
  assert.equal(html.match(/property="og:image"/g).length,1);
  const revision = (await hashTree(path.join(__dirname,'../src/web/template'))).slice(0,16);
  const home = await fs.readFile(file('index.html'),'utf8');
  for (const page of [home,html]) {
    for (const asset of ['showroom.js','hero.js','showroom.css','hero.css']) {
      assert.ok(page.includes('assets/'+asset+'?v='+revision+'"'),asset);
    }
  }
  for (const name of await fs.readdir(out.dir,{recursive:true})) if (/\.(json|html)$/.test(name)) {
    assert.doesNotMatch(await fs.readFile(file(name),'utf8'),/2345678|3400000|Khách thử|tuyệt mật|Câu riêng tư|webSpec|notionToken|customerName/);
  }
  assert.equal((await generate()).hash,out.hash);
  settings.set('item:'+id,{hidden:true});
  assert.equal((await generate()).count,20);
  await assert.rejects(fs.stat(file('p/001/index.html')));
});
test('Ảnh chia sẻ tự dựng lại nếu bị sửa, thay giá và thử lại khi Windows khóa thư mục',async t=>{
  const {generate,db,dataDir} = await fixture(t);
  const out = await generate();
  const file = path.join(out.dir,'assets','og','001.jpg');
  const original = await fs.readFile(file);
  await fs.writeFile(file,'bad');
  const rename = fs.rename;
  let busy = 0;
  t.mock.method(fs,'rename',async (from,to)=>{
    if (to === out.dir && !busy++) throw Object.assign(Error('busy'),{code:'EBUSY'});
    return rename(from,to);
  });
  assert.equal((await generate()).hash,out.hash);
  assert.equal(busy,2);
  assert.deepEqual(await fs.readFile(file),original);
  db.db.prepare('UPDATE items SET priceWeb=? WHERE id=?').run(4200000,id);
  await generate();
  assert.notDeepEqual(await fs.readFile(file),original);
  assert.equal((await fs.readdir(dataDir)).some(name=>name.startsWith('web-stage-')),false);
});

test('Giữ cấu hình Hostinger khi tạo lại web để tự đăng', async t => {
  const {generate} = await fixture(t);
  const out = await generate();
  const file = path.join(out.dir,'.htaccess');
  const config = await fs.readFile(file,'utf8');
  const gateway = path.join(out.dir,'lc-showroom.php');
  const template = await fs.readFile(path.join(__dirname,'../src/web/template/lc-showroom.php'),'utf8');
  assert.equal(await fs.readFile(gateway,'utf8'),template);
  assert.ok(config.includes('^api/showroom/(status|requests|track|cancel)$ lc-showroom.php'));
  assert.doesNotMatch(template,/history/);
  assert.doesNotMatch(template,/LC_SHOWROOM_ADMIN_TOKEN|\/admin\//);
  await fs.unlink(gateway);
  assert.notEqual(await hashTree(out.dir),out.hash);
  assert.match(config,/^Options -Indexes$/m);
  assert.match(config,/^ErrorDocument 404 \/404\.html$/m);
  assert.match(config,/^ExpiresByType application\/json "access plus 0 seconds"$/m);
  await fs.writeFile(file,'test');
  assert.notEqual(await hashTree(out.dir),out.hash);
  assert.equal((await generate()).hash,out.hash);
  assert.equal(await fs.readFile(file,'utf8'),config);
  assert.equal(await fs.readFile(gateway,'utf8'),template);
});
test('Đổi thứ tự và ẩn ảnh, gõ đè giá, bảo toàn bản cũ khi lỗi', async t => {
  const {driveRoot,settings,generate,db,rows} = await fixture(t);
  const dir = path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu');
  await fs.writeFile(path.join(dir,'2.png'),await png());
  await fs.writeFile(path.join(dir,'3.png'),await png());
  settings.set('item:'+id,{order:['3.png','1.png'],excluded:['2.png'],gridCover:'1.png'});
  db.db.prepare('UPDATE items SET priceWeb=? WHERE id=?').run(3650000,id);
  assert.deepEqual((await rows()).rows[0].photos,['3.png','1.png']);
  const out = await generate();
  const item = JSON.parse(await fs.readFile(path.join(out.dir,'catalog.json'))).products[0];
  assert.equal(item.displayPrice,3650000);
  assert.equal(item.coverIndex,1);
  assert.equal(item.gridCover,undefined);
  assert.equal(preferences({gridCover:'2.png',excluded:['2.png']}).gridCover,undefined);
  db.db.prepare('UPDATE items SET name=?').run('Giá thu 2345678');
  const held = await generate();
  assert.equal(held.count,0);
  assert.match(held.problems[0].why,/ô Tên có chữ "Giá thu"/);
  assert.doesNotMatch(await fs.readFile(path.join(held.dir,'catalog.json'),'utf8'),/2345678/);
  assert.throws(()=>siteConfig({contact:{messenger:'javascript:x'}}));
});
test('Hostinger chỉ đăng khi đổi, không ghi bí mật khi lỗi, chặn sửa ngoài luồng và bản rỗng',async t => {
  const {settings,generate} = await fixture(t);
  const out = await generate();
  let calls = 0;
  const run = async (cmd,args) => {
    calls++;
    assert.equal(cmd,'hostinger');
    assert.deepEqual(args,['up',out.dir,'--domain','lccues.com','--yes','--format','json']);
    return {stdout:'{"success":true}'};
  };
  const live = async () => calls ? out.input : '';
  const waits = [0,0];
  await assert.rejects(deploy(out,settings,{run:async()=>{throw Error('private data');},live,waits}),/Hostinger chưa/);
  assert.equal(settings.get('published'),undefined);
  assert.equal(await deploy(out,settings,{run,live,waits}),'Đã đăng lên lccues.com');
  assert.equal(await deploy(out,settings,{run,live,waits}),'Nội dung không đổi');
  assert.equal(calls,1);
  await assert.rejects(deploy({...out,count:0},settings,{run,live,waits}),/rỗng/);
  await fs.writeFile(path.join(out.dir,'foreign.txt'),'bad');
  await assert.rejects(deploy(out,settings,{run,live,waits}),/thay đổi/);
});
test('Lịch tự đăng mặc định tắt, không chồng lượt và giữ mốc 10 phút',async t => {
  const {settings} = await fixture(t);
  let now=10,calls=0;
  const task = scheduler(settings,async()=>{calls++;},()=>now);
  await task.tick(); assert.equal(calls,0);
  settings.save({auto:true});
  await Promise.all([task.tick(),task.tick()]);
  now+=interval-1; await task.tick(); assert.equal(calls,1);
  now++; await task.tick(); assert.equal(calls,2);
});
test('Ghi đúng ô Kho và CSKH, tránh ghi đè trang vừa đổi',async t => {
  const {db,inventory} = await fixture(t);
  const cols = {'BU':{type:'select'},'Giá bán đề xuất ':{type:'number'},'Hãng':{type:'rich_text'}};
  const changes = patchFor(cols,{spa:false,brand:'Thử',price:3400000});
  assert.equal(changes.BU.select.name,'Chưa qua spa');
  assert.equal(changes['Giá bán đề xuất '].number,3400000);
  assert.equal(readSpecs({properties:{BU:{type:'select',...changes.BU}}}).spa,false);
  assert.throws(()=>patchFor(cols,{cost:1}));
  const writes = [];
  const api = connection(db,inventory,async (_,url,method,body) => {
    if (method==='PATCH' || url==='/v1/pages') { writes.push(body); return {}; }
    if (url.endsWith('/query')) return {results:[]};
    if (url.endsWith(id)) return {parent:{data_source_id:source},last_edited_time:'2026-01-01'};
    return {properties:url.endsWith(source) ? cols : {'Giá chốt LC':{type:'number'}}};
  });
  await assert.rejects(api.save(id,{spa:false},1),/vừa đổi/);
  await api.save(id,{spa:false},Date.parse('2026-01-01'));
  await api.customer({...sale,date:'2026-01-01'});
  assert.equal(writes.length,2);
  assert.equal(writes[1].properties['Giá chốt LC'].number,sale.price);
  assert.equal(writes[1].properties.Facebook.url,'https://www.facebook.com/demo.buyer');
  assert.equal(writes[1].properties['Khách Hàng'].title[0].text.content,sale.buyer);
});
test('Hóa đơn PNG có QR, xem trước không ghi khách, ghi bán cần chọn riêng',async t => {
  const env = await fixture(t);
  const row = (await env.rows()).rows[0];
  const qr = 'data:image/png;base64,'+(await png()).toString('base64');
  const result = await invoice(row,sale,{qr,returns:'Bác nhắn em nha.'});
  assert.equal((await sharp(Buffer.from(result.image.split(',')[1],'base64')).metadata()).format,'png');
  assert.match(result.message,/3\.234\.000/);
  let sold=0, customers=0;
  const {routes} = createWeb({...env,runSaleSync(){},remover:{sales:{newSaleTerms(){}},takeOne:async b=>b,record(){sold++;return {id:2};}},
    request:async(_,url)=>{
      if(url.endsWith('/query'))return {results:[]};
      if(url==='/v1/pages')customers++;
      return {properties:{'Giá chốt LC':{type:'number'}}};
    }});
  const run = routes['POST /api/web/invoice'];
  await run({...sale,id}); assert.equal(customers,0);
  await run({...sale,id,record:true,confirm:true}); assert.equal(customers,1); assert.equal(sold,0);
  await run({...sale,id,record:true,confirm:true,sold:true}); assert.equal(sold,1);
});
test('Hóa đơn kiểm tra cọc trước khi ghi CSKH và giữ cọc khi đã thanh toán đủ', async t => {
  const env = await fixture(t);
  const recorded = [];
  let customers = 0;
  const {routes} = createWeb({...env, runSaleSync(){}, remover:{
    sales:{newSaleTerms(){}}, takeOne:async b=>b,
    record(data) { recorded.push(data); return {id:2}; }
  }, request:async (_,url) => {
    if (url.endsWith('/query')) return {results:[]};
    if (url === '/v1/pages') customers++;
    return {properties:{'Giá chốt LC':{type:'number'}}};
  }});
  const run = routes['POST /api/web/invoice'];
  const bill = {...sale, id, template:'', record:true, sold:true, confirm:true};
  await assert.rejects(run({...bill, payMode:'coc', deposit:''}), /cọc/);
  await assert.rejects(run({...bill, payMode:'cod', deposit:'500000'}), /cọc/);
  assert.equal(customers, 0);
  assert.equal(recorded.length, 0);
  await run({...bill, payMode:'ck', deposit:'500000'});
  assert.equal(customers, 1);
  assert.equal(Number(recorded[0].deposit), 500000);
});

test('Hóa đơn ghi bán COD trừ khoản đã cọc trong hồ sơ khách',async t=>{
  const env = await fixture(t);
  const order = {id:2,unified:true,itemId:id,itemName:'Cây mẫu',buyer:sale.buyer,
    amount:4000000,deposit:500000,notionState:'queued',date:'2026-12-19',
    payment:{method:'cod',revision:1,left:3500000,ship:0}};
  const remover={db:env.db,drive:{root:()=>env.driveRoot},takeOne:async b=>b,record:()=>order,
    sales:{newSaleTerms(){},orderSync:()=>order,recordedSale:()=>sale}};
  const {routes} = createWeb({...env,remover,runSaleSync(){},request:async(_,url)=>
    url.endsWith('/query')?{results:[]}:{properties:{'Giá chốt LC':{type:'number'}}}});
  const receipt=await routes['POST /api/web/invoice']({...sale,id,price:4000000,payMode:'cod',
    template:'bien-nhan',record:true,sold:true,confirm:true});
  assert.match(receipt.message,/3\.500\.000 đ thu COD/);
  assert.equal(receipt.orderId,2);
});

test('API xem trước chỉ phục vụ file web, không đọc file khác trong data',async t=>{
  const env = await fixture(t), {routes,serve} = createWeb(env);
  await routes['POST /api/web/build']();
  const get = name => serve(new URL('http://localhost/web-preview/'+name),null,(_,status)=>status);
  assert.equal(await get(''),200);
  assert.equal(await get('site.json'),200);
  assert.equal(await get('p/001/'),200);
  assert.equal(await get('..%2Fradar.db'),404);
  await assert.rejects(async()=>routes['POST /api/web/deploy']({}),/xác nhận/);
});

test('Link so sánh chỉ gồm ảnh, thông số và giá công khai, kiểm tra lại cây lúc dựng', async t => {
  const env = await fixture(t);
  const {insert, db, dataDir, settings} = env;
  await insert(2,'Kho/1. Chuôi/002 PRIVATE_FOLDER');
  await insert(3,'Kho/1. Chuôi/003 Cây khác');
  const sql = db.db;
  sql.exec("CREATE TABLE sales_order(itemId,cancelledAt); UPDATE items SET priceWeb=3980000 WHERE stt=2");
  sql.prepare("UPDATE items SET webSpec=?, name=? WHERE stt=1").run(
    JSON.stringify({...specs, customerName:'PRIVATE_NAME', ownerPayment:2923456, note:'PRIVATE_NOTE'}), 'Cây <script>alert(1)</script>');
  const {routes,serve} = createWeb(env);
  const create = routes['POST /api/web/compare'];
  const preview = routes['POST /api/web/build'];
  await assert.rejects(create({ids:[id,id]}),/khác nhau/);
  settings.set('item:2',{hidden:true});
  await assert.rejects(create({ids:[id,'2']}),/đang ẩn/);
  settings.set('item:2',{});
  const {token} = await create({ids:[id,'2'],customer:'PRIVATE_INPUT'});
  assert.match(token,/^[a-f0-9]{32}$/);
  await preview();
  const url = new URL('http://localhost/web-preview/so-sanh/'+token+'/');
  const get = () => serve(url,null,(_,status,body)=>status===200 ? body.toString() : status);
  const html = await get();
  assert.match(html,/3\.550\.000 đ/);
  assert.match(html,/3\.980\.000 đ/);
  assert.match(html,/Radial/);
  assert.match(html,/noindex/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>|Cây mẫu 3/);
  sql.exec("CREATE TABLE kg_item(due); INSERT INTO kg_item VALUES(2923456); UPDATE items SET name='Thông tin 2.923.456' WHERE stt=2");
  assert.match((await preview()).problems[0].why,/nội bộ/);
  assert.doesNotMatch(await get(),/2\.923\.456/);
  sql.exec("UPDATE items SET name='Thông tin 2 923 456' WHERE stt=2");
  assert.match((await preview()).problems[0].why,/nội bộ/);
  sql.prepare("UPDATE items SET name='Mẫu',webSpec=? WHERE stt=2").run(JSON.stringify({...specs,conditionNote:'Khách 09'+'00 000 000'}));
  assert.match((await preview()).problems[0].why,/số liên hệ/);
  sql.prepare('UPDATE items SET webSpec=? WHERE stt=2').run(JSON.stringify(specs));
  sql.exec("UPDATE items SET name='Cây mẫu 2' WHERE stt=2");
  const dist = path.join(dataDir,'web-dist');
  for (const file of await fs.readdir(dist,{recursive:true})) {
    if (!/\.(html|json|webp|jpg|png|xml|txt)$/.test(file)) continue;
    const body = (await fs.readFile(path.join(dist,file))).toString();
    assert.doesNotMatch(file + body,/PRIVATE_|2345678|3400000|2923456|customerName|ownerPayment/);
    assert.ok(!body.includes(id) && !body.includes(token));
  }
  sql.exec("INSERT INTO sales_order VALUES('2',0)");
  await preview();
  assert.doesNotMatch(await get(),/Cây mẫu 2|3\.980\.000/);
  sql.exec("UPDATE sales_order SET cancelledAt=1; UPDATE items SET status='Đã bán' WHERE stt=1; UPDATE items SET id='new' WHERE stt=2");
  await preview();
  assert.match(await get(),/ngừng bán/);
  assert.doesNotMatch(await get(),/3\.550\.000|3\.980\.000/);
});

test('Link được xuất và thu hồi theo bản đăng thành công, kể cả khi chỉ đổi link', async t => {
  const env = await fixture(t);
  await env.insert(2,'Kho/1. Chuôi/002 Cây mẫu');
  let fail = false, uploads = 0, live = '';
  const {routes} = createWeb({...env,waits:[0,0],live:async()=>live,run:async()=>{
    if (fail) throw Error('fixture');
    uploads++;
    live = JSON.parse(await fs.readFile(path.join(env.dataDir,'web-dist','build.json'),'utf8')).build;
    return {stdout:'{"success":true}'};
  }});
  const publish = () => routes['POST /api/web/deploy']({confirm:true});
  const links = () => env.settings.get('comparisons');
  await publish();
  const {token} = await routes['POST /api/web/compare']({ids:[id,'2']});
  await routes['POST /api/web/build']();
  assert.equal(links()[0].published,false);
  await publish();
  assert.equal(links()[0].published,true);
  await routes['POST /api/web/compare/revoke']({token});
  fail = true;
  await assert.rejects(publish(),/Hostinger/);
  assert.equal(links()[0].revoked,true);
  fail = false;
  await publish();
  assert.equal(uploads,3);
  assert.deepEqual(links(),[]);
  const retry = await routes['POST /api/web/compare']({ids:[id,'2']});
  fail=true;
  await assert.rejects(publish(),/Hostinger/);
  await routes['POST /api/web/compare/revoke'](retry);
  fail=false;
  await publish();
  assert.equal(uploads,3,'web thật đã đúng nội dung này nên khỏi tải lên lần nữa');
  assert.equal(env.settings.get('uploadPending'),false);
  assert.deepEqual(links(),[]);
  await assert.rejects(fs.access(path.join(env.dataDir,'web-dist','so-sanh',token)),{code:'ENOENT'});
});

test('SGC báo riêng thư mục có ảnh, chỉ đưa lên sau khi nối Kho',async t => {
  const {driveRoot,rows,settings,db} = await fixture(t);
  const dir = 'SGC/Chuôi/K03 Cây mẫu 2';
  await fs.mkdir(path.join(driveRoot,dir),{recursive:true});
  await fs.writeFile(path.join(driveRoot,dir,'a.png'),await png());
  db.db.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,NULL)').run('2','Cây mẫu 2',2200000,'Còn hàng',2,'{}','',0);
  assert.equal((await rows()).orphan[0].consigned,true);
  settings.set('folder:2',{root:driveRoot,dir});
  assert.equal((await rows()).rows.find(r=>r.id==='2').photos.length,1);
  assert.equal((await rows()).orphan.length,0);
});

test('Tự đăng bỏ qua dựng lại khi nội dung y nguyên, vẫn bắt ảnh thay cùng tên, giá, cấu hình và thông tin riêng', async t => {
  const {db,settings,rows,dataDir,driveRoot}=await fixture(t);
  const generate=async publishedInput=>build({dataDir,config:settings.config(),rows:(await rows()).rows,publishedInput});
  const initial=await generate();
  assert.equal((await generate(initial.input)).unchanged,true);
  const photo=path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu','1.png');
  await fs.writeFile(photo,await sharp({create:{width:60,height:80,channels:3,background:'#ff7733'}}).png().toBuffer());
  const second=await generate(initial.input);
  assert.notEqual(second.input,initial.input);
  assert.notEqual(second.hash,initial.hash);
  db.db.exec('UPDATE items SET price=1200000');
  const third=await generate(second.input);
  assert.notEqual(third.input,second.input);
  settings.save({site:{logoSize:180}});
  const fourth=await generate(third.input);
  assert.notEqual(fourth.input,third.input);
  assert.equal((await generate(fourth.input)).unchanged,true);
  db.db.prepare('UPDATE items SET name=?').run('Giá thu 2345678');
  assert.equal((await generate(fourth.input)).problems.length,1);
});

test('Không bỏ qua lượt tự đăng lại sau lỗi Hostinger hoặc tạo bản xem trước', async t => {
  const env=await fixture(t);
  const {settings}=env;
  settings.save({auto:true});
  let attempts=0;
  const onWeb=()=>fs.readFile(path.join(env.dataDir,'web-dist','build.json'),'utf8').then(text=>JSON.parse(text).build);
  const web=createWeb({...env,waits:[0,0],live:async()=>attempts>1 ? onWeb() : '',run:async()=>{
    if (++attempts===1) throw Error('fixture');
    return {stdout:'{"success":true}'};
  }});
  async function cycle() {
    const start=settings.get('log',[]).length;
    settings.set('lastAuto',0);
    web.start();
    try {
      for (let i=0;i<600;i++){
        const log=settings.get('log',[]);
        if(log.length>start) return log[0];
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail('Không thấy kết quả tự đăng');
    } finally {web.stop();}
  }
  assert.equal((await cycle()).error,true);
  assert.match((await cycle()).message,/^Đã đăng lên lccues\.com · \d+\.\d giây$/);
  assert.equal((await cycle()).message,'Nội dung không đổi');
  assert.equal(attempts,2);
  const status=await web.routes['POST /api/web/build']();
  assert.equal(status.message,'Đã tạo bản xem trước');
  assert.equal((await cycle()).message,'Nội dung không đổi');
  assert.equal(attempts,2);
});

test('Tổng quan không cần Drive, không gửi ảnh QR, giá hay thông tin khách',async t=>{
  const env=await fixture(t);
  const {routes}=createWeb(env);
  const qr='data:image/png;base64,'+(await png()).toString('base64');
  env.settings.save({qr});
  await routes['POST /api/web/build']();
  env.settings.save({driveRoot:path.join(env.driveRoot,'offline')});
  const info=await routes['GET /api/web/overview']();
  assert.equal(info.config.hasQr,true);
  assert.equal(info.config.qr,undefined);
  assert.equal(info.snapshot.products[0].photos,1);
  assert.equal(info.snapshot.products[0].code,'001');
  assert.doesNotMatch(JSON.stringify(info),/data:image|3400000|2345678|displayPrice|buyer/);
  const status=await routes['GET /api/web/status'](null,new URL('http://localhost/?compact=1'));
  assert(status.error);assert.equal(status.config.qr,undefined);
});

test('Chỉ lưu phần mã mới, chỉ trả QR khi mở hóa đơn và giữ được cấu hình cũ', async t=>{
  const env = await fixture(t);
  const {routes} = createWeb(env);
  const status = routes['GET /api/web/status'];
  const save = routes['POST /api/web/config'];
  const url = new URL('http://localhost/?invoice=1');
  const image = await require('qrcode').toBuffer('TEST-LC-533',{width:360});
  const card = await sharp(image).extend({bottom:120,background:'#ff8888'}).png().toBuffer();
  const qr = 'data:image/png;base64,'+card.toString('base64');
  env.settings.save({qr});
  assert.equal((await status()).config.qr,undefined);
  const preview = (await status(null,url)).config.qr;
  assert.match(preview,/^data:image\/png;base64,/);
  assert.notEqual(preview,qr);
  assert.equal(env.settings.config().qr,qr);
  const saved = await save({qr});
  assert.equal(saved.qr,preview);
  assert.equal(env.settings.config().qr,preview);
  assert.ok((await status(null,url)).config.qr);
  await assert.rejects(save({qr:'data:image/png;base64,AA'}),/Chưa đọc được/);
  assert.equal(env.settings.config().qr,preview);
  await save({qr:''});
  assert.equal(env.settings.config().qr,'');
});

test('Cấu hình cũ, giao diện kem và GA4 phải có công tắc cùng mã hợp lệ',async t=>{
  const {settings,generate}=await fixture(t);
  const s=siteConfig({font:'archivo',colors:{bg:'#123456'}});
  assert.equal(s.colors.bg,'#123456');
  assert.equal(siteConfig().colors.bg,'#F8F3E8');
  assert.equal(s.layout.columns,4);
  assert.equal(s.layout.appearance,'modern');
  assert.equal(siteConfig({layout:{appearance:'olive'}}).layout.appearance,'olive');
  assert.equal(siteConfig({layout:{appearance:'other'}}).layout.appearance,'modern');
  assert.equal(siteConfig({layout:{appearance:'classic'}}).layout.appearance,'classic');
  assert.equal(s.policy.show,false);
  assert.throws(()=>settings.save({analyticsOn:true}),/GA4/);
  assert.throws(()=>settings.save({analyticsId:'<script>abc'}),/GA4/);
  settings.save({analyticsId:'g-test0000',site:{policy:{text:'Nội dung nháp',show:false}}});
  const read=async()=>JSON.parse(await fs.readFile(path.join((await generate()).dir,'site.json')));
  const off=await read();
  assert.equal(off.analyticsId,undefined);
  assert.doesNotMatch(JSON.stringify(off),/Nội dung nháp/);
  settings.save({analyticsOn:true});
  assert.equal((await read()).analyticsId,'G-TEST0000');
  settings.save({analyticsOn:false});
  assert.equal((await read()).analyticsId,undefined);
});

test('Tiêu đề SEO được mã hóa, sitemap chỉ có cây đang bán và giữ riêng tư hóa đơn',async t=>{
  const {settings,insert,generate,db}=await fixture(t);
  db.db.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({...specs,updatedAt:Date.UTC(2026,11,15)}),id);
  await insert(2,'Đã Bán/Chuôi/002 B');
  await insert(3,'Kho/Chuôi/003 C');
  settings.set('item:3',{hidden:true});
  settings.save({returns:'Lời riêng trên hóa đơn',site:{
    seo:{title:'LC <x> & "$&"',description:'" /><script>thử</script>'},
    layout:{columns:3,buy:false},policy:{show:true,title:'Chính sách',text:'Mẫu công khai'},
    showcase:{show:true,codes:['001','001','../../','002']}
  }});
  const out=await generate(), read=file=>fs.readFile(path.join(out.dir,file),'utf8');
  const index=await read('index.html'),site=JSON.parse(await read('site.json'));
  assert.match(index,/<title>LC &lt;x&gt; &amp; &quot;\$&amp;&quot;<\/title>/);
  assert.match(index,/og:description" content="&quot; \/&gt;&lt;script&gt;/);
  assert(!index.includes('<script>thử</script>'));
  assert.deepEqual(site.showcase.codes,['001','002']);
  assert.equal(site.layout.columns,3);
  assert.equal(site.policy.text,'Mẫu công khai');
  assert.doesNotMatch(JSON.stringify(site),/Lời riêng/);
  const map=await read('sitemap.xml');
  assert.match(map,/lccues\.com\/p\/001\//);
  assert.doesNotMatch(map,/\/p\/00[23]\//);
  assert.equal(map.match(/<lastmod>2026-12-15T00:00:00.000Z<\/lastmod>/g).length,2);
  const parse = html=>JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)[1]);
  const stock = parse(await read('p/001/index.html')), sold = parse(await read('p/002/index.html'));
  assert.equal(stock['@type'],'Product');
  assert.equal(stock.offers.priceCurrency,'VND');
  assert.equal(stock.offers.price,3550000);
  assert.match(stock.offers.availability,/InStock$/);
  assert.match(sold.offers.availability,/SoldOut$/);
  assert.equal(Object.hasOwn(sold.offers,'price'),false);
  const hostile = require('../src/web/build').productPage({code:'001',name:'</script><script>x</script>'});
  assert.equal(parse(hostile).name,'</script><script>x</script>');
  assert.equal((await fs.readFile(path.join(out.dir,'favicon.ico'))).readUint16LE(2),1);
  for (const header of ['X-Frame-Options','X-Content-Type-Options','Referrer-Policy','Permissions-Policy']) assert.ok((await read('.htaccess')).includes(header));
  assert.match(await read('robots.txt'),/Sitemap: https:\/\/lccues.com\/sitemap.xml/);
});

test('Ảnh quản trị thu nhỏ dùng lại bộ nhớ và nhận tệp thay cùng tên',async t=>{
  const {driveRoot}=await fixture(t);
  const thumb=require('../src/web/thumbnails').thumbnails();
  const file=path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu','1.png');
  const [a,b]=await Promise.all([thumb(file),thumb(file)]);
  assert.strictEqual(a,b);
  await fs.writeFile(file,await sharp({create:{width:640,height:960,channels:3,background:'#441211'}}).png().toBuffer());
  const c=await thumb(file);
  assert.notDeepEqual(c,a);
  const meta=await sharp(c).metadata();
  assert.equal(meta.height,224);assert.equal(meta.format,'webp');
});

test('Cảnh báo Loại trên bảng Thiếu và báo cáo Drive, giữ nguyên dữ liệu Kho',async t=>{
  const {db,rows}=await fixture(t);
  const {typeMismatch,report} = require('../src/drive');
  for (const tag of ['Chuôi','Ngọn','Phá','Nhảy','Bao']) {
    assert.equal(typeMismatch(tag+' thử','Nguyên bộ'),true);
    assert.equal(typeMismatch(tag+' thử',tag),false);
  }
  assert.equal(typeMismatch('Mẫu có chuôi','Nguyên bộ'),false);
  assert.equal(typeMismatch('Chuôi phá thử','Phá'),false);
  db.db.prepare("UPDATE items SET name='Chuôi thử',webSpec=? WHERE id=?").run(JSON.stringify({type:'Nguyên bộ'}),id);
  const result=(await rows()).rows[0];
  assert.ok(result.missing.includes('Loại không khớp tên'));
  assert.equal(result.specs.type,'Nguyên bộ');
  const warn=report(db.db.prepare('SELECT * FROM items').all(),[],new Map()).warns;
  assert.ok(warn.some(w=>w.kind==='type'));
});
test('Video ở Kho, cảnh báo khi thiếu FFmpeg, bỏ file ẩn và đã bán, ưu tiên cây mới trong giới hạn',async t=>{
  const {driveRoot,dataDir,db,settings,rows,inventory,insert}=await fixture(t);
  await insert(2,'Kho/Chuôi/002 B');
  await insert(3,'Đã Bán/Chuôi/003 C');
  for (const row of (await rows()).rows) {
    await fs.writeFile(path.join(driveRoot,row.dir,'clip.mp4'),'example');
    await fs.writeFile(path.join(driveRoot,row.dir,'hidden.mov'),'example');
    settings.set('item:'+row.id,{excluded:['hidden.mov']});
  }
  const web = createWeb({db,inventory,dataDir,findEncoder:async()=>''});
  assert.equal((await web.routes['GET /api/web/overview']()).needsEncoder,true);
  assert.equal((await web.routes['GET /api/web/video-count']()).count,2);
  const source = (await rows()).rows;
  const calls=[];
  const encode = async (file,cache,root)=>{
    calls.push(file);
    return prepareVideo(file,cache,root,{
      find:async ()=>'ffmpeg',
      run:async (_,args)=>{
        const output = args.at(-1);
        await fs.writeFile(output,output.endsWith('.jpg') ? 'cover' : 'video');
      }
    });
  };
  source.find(row=>row.code==='001').updatedAt = Date.now();
  const out = await build({dataDir,config:settings.config(),rows:source,encode,videoLimit:12});
  assert.deepEqual(calls.map(file=>path.basename(file)),['clip.mp4','clip.mp4']);
  assert.deepEqual(out.omittedVideos,['002']);
  const cat=JSON.parse(await fs.readFile(path.join(out.dir,'catalog.json'),'utf8'));
  const videos = cat.products.find(p=>p.code==='001').videos;
  assert.equal(videos.length,1);
  assert.equal(cat.products.find(p=>p.code==='002').videos.length,0);
  assert.equal(cat.sold[0].videos,undefined);
  assert.equal((await fs.readdir(path.join(out.dir,'v'))).length,2);

  const get = url => web.serve(new URL('http://localhost/web-preview'+url),null,
    (_,status,body,type,headers)=>({status,body,type,headers}));
  const {src,poster} = videos[0];
  for (const [url,mime,content] of [[src,'video/mp4','video'],[poster,'image/jpeg','cover']]) {
    const response = await get(url);
    assert.equal(response.status,200,url);
    assert.equal(response.type,mime);
    assert.equal(response.headers['X-Content-Type-Options'],'nosniff');
    assert.equal(response.body.toString(),content);
  }
  await fs.writeFile(path.join(out.dir,'v','other-720.jpg'),'private');
  assert.equal((await get('/v/other-720.jpg')).status,404);
});
test('prepareVideo giới hạn thời lượng, lưu lại kết quả và chặn đường dẫn ngoài Drive',async t=>{
  const {driveRoot,dataDir}=await fixture(t);
  const file=path.join(driveRoot,'a.mov'),cache=path.join(dataDir,'clips');
  await fs.writeFile(file,'video');
  const calls=[];
  const run=async(bin,args)=>{calls.push(args); await fs.writeFile(args.at(-1),'output');};
  assert.equal(await prepareVideo(file,cache,path.join(driveRoot,'Kho'),{run}),null);
  assert.equal(await prepareVideo(file,cache,driveRoot,{run,find:async()=>''}),null);
  const first=await prepareVideo(file,cache,driveRoot,{run,find:async()=>'ffmpeg'});
  assert.match(first.video,/720.mp4$/);
  const alias=path.join(dataDir,'drive-alias');
  await fs.symlink(driveRoot,alias,process.platform==='win32'?'junction':'dir');
  assert.deepEqual(await prepareVideo(path.join(alias,'a.mov'),cache,alias,{run}),first);
  assert.deepEqual(await prepareVideo(file,cache,driveRoot,{run}),first);
  assert.equal(calls.length,2);
  assert.ok(calls[0].includes('45') && calls[0].includes('-map_metadata'));
});

test('catalog cho phép trùng số trong ô giá bán, vẫn chặn dữ liệu riêng trong nội dung',async t=>{
  const {db,generate,rows,settings,dataDir}=await fixture(t);
  const amount=async()=>JSON.parse(await fs.readFile(path.join((await generate()).dir,'catalog.json'))).products[0].displayPrice;
  db.db.prepare('UPDATE items SET priceWeb=price').run();
  assert.equal(await amount(),3400000);
  const check=async number=>{
    const list=(await rows()).rows;
    const run=()=>build({dataDir,config:settings.config(),rows:list,privateNumbers:[number]});
    const output=await run();
    const product=JSON.parse(await fs.readFile(path.join(output.dir,'catalog.json'))).products[0];
    assert.equal(product.displayPrice,number);
    assert.ok(!Object.hasOwn(product,'cost'));
    list[0].name='Nội bộ '+number;
    assert.match((await run()).problems[0].why,/ô Tên có số .* trùng một giá nội bộ/);
  };
  await check(3400000);
  db.db.prepare('UPDATE items SET priceWeb=NULL').run();
  assert.equal(await amount(),webPrice(3400000));
  await check(webPrice(3400000));
});

test('Ảnh nền chỉ xuất tệp được chọn theo thứ tự, giữ ảnh gốc riêng và kiểm tra thông số', async t => {
  const {settings,dataDir,generate} = await fixture(t);
  const {upload,imagePath} = require('../src/web/backgrounds');
  const photo = await upload(dataDir,'data:image/png;base64,'+(await png()).toString('base64'));
  const other = await upload(dataDir,'data:image/webp;base64,'+(await sharp(await png()).negate().webp().toBuffer()).toString('base64'));
  const backgrounds = {useSlides:true,seconds:6,slides:[{...other,title:'Ảnh hai',zoom:120,privateDir:'không xuất'},{...photo,y:42,sold:true}]};
  settings.save({site:{backgrounds}});
  const {dir} = await generate();
  const site = JSON.parse(await fs.readFile(path.join(dir,'site.json'),'utf8'));
  assert.deepEqual(site.backgrounds.slides.map(s=>s.id),[other.id,photo.id]);
  assert.equal(site.backgrounds.slides[0].privateDir,undefined);
  assert.equal(site.backgrounds.seconds,6);
  assert.equal(site.backgrounds.slides[1].y,42);
  assert.equal((await sharp(await fs.readFile(path.join(dir,'img','hero-'+photo.id+'.webp'))).metadata()).width,60);
  settings.save({site:{backgrounds:{useSlides:true,slides:[photo]}}});
  await generate();
  await assert.rejects(fs.access(path.join(dir,'img','hero-'+other.id+'.webp')));
  await fs.access(imagePath(dataDir,other.id));
  // Cấu hình từ trước khi có tranh theo ngày vẫn giữ ảnh cũ để bật lại.
  settings.save({site:{backgrounds:{slides:[photo]}}});
  await generate();
  assert.equal(settings.config().site.backgrounds.slides[0].id,photo.id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,'site.json'),'utf8')).backgrounds.slides,[]);
  await assert.rejects(fs.access(path.join(dir,'img','hero-'+photo.id+'.webp')));
  await fs.access(imagePath(dataDir,photo.id));
  assert.throws(()=>siteConfig({backgrounds:{slides:[{id:'../x'}]}}));
  assert.throws(()=>siteConfig({backgrounds:{seconds:2}}));
  await assert.rejects(upload(dataDir,'data:image/png;base64,AAAA'));
});
