'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { webPrice } = require('../src/web/price');
const { missing, videoId } = require('../src/web/validate');
const { Settings, siteConfig } = require('../src/web/settings');
const { scan, inventoryRows } = require('../src/web/drive-scan');
const { build, hashTree } = require('../src/web/build');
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
  sql.exec('CREATE TABLE items(id,name,price,status,stt,webSpec,saleDate,cost); CREATE TABLE drivedirs(dir); CREATE TABLE itemdir(itemId,dir,manual,shared,score)');
  const db = {db:sql,getSettings:() => ({driveRoot,notionSyncedSource:source,notionCustomerSource:customerSource})};
  const settings = new Settings(db);
  settings.save({driveRoot});
  const insert = async (n,folder, status = 'Còn hàng') => {
    const target = path.join(driveRoot,folder);
    await fs.mkdir(target,{recursive:true});
    await fs.writeFile(path.join(target,'1.png'),await png());
    sql.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?)').run(n === 1 ? id : String(n),'Cây mẫu '+n,3400000,status,n,JSON.stringify(specs),'',2345678);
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
  await insert(22,'Đã Bán/Chuôi/022 B');
  await insert(23,'Kho/Chuôi/023 B','Đã bán');
  db.db.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({brand:'X<Y',buyer:sale.buyer,cost:2345678}),id);
  settings.save({returns:'Câu riêng tư',site:{contact:{secret:'tuyệt mật'}}});
  settings.set('item:'+id,{videos:['abcd1234xyz']});
  const out = await generate(), file = name => path.join(out.dir,name);
  assert.equal(out.count,21); assert.equal(out.sold,2);
  const json = JSON.parse(await fs.readFile(file('catalog.json')));
  const p = json.products.find(x=>x.code==='001');
  assert.equal(p.displayPrice,3550000);
  assert.equal(p.joint,'Radial');
  assert.deepEqual(Object.keys(p).sort(),'code status name type brand joint condition conditionNote tipMm tip material size spa full displayPrice updatedAt photos videos'.split(' ').sort());
  assert.equal(p.videos[0].driveId,'abcd1234xyz');
  assert.deepEqual(Object.keys(json.sold[0]).sort(),'code name type brand condition photos'.split(' ').sort());
  const meta = await sharp(await fs.readFile(file('assets/og/001.jpg'))).metadata();
  assert.deepEqual([meta.width,meta.height],[1200,630]);
  for (const [size,key] of [[600,'thumb'],[1600,'src']]) {
    assert.equal((await sharp(await fs.readFile(file(p.photos[0][key]))).metadata()).height,size);
  }
  const html = await fs.readFile(file('p/001/index.html'),'utf8');
  assert.match(html,/og:image.*https:\/\/lccues.com\/assets\/og\/001.jpg/);
  assert.match(html,/X&lt;Y · 98%|X&lt;Y · Hỏi em/);
  assert.match(html,/3\.550\.000đ/); assert.ok(html.includes("location.replace('/#p-001')"));
  for (const name of await fs.readdir(out.dir,{recursive:true})) if (/\.(json|html)$/.test(name)) {
    assert.doesNotMatch(await fs.readFile(file(name),'utf8'),/2345678|3400000|Khách thử|tuyệt mật|Câu riêng tư|webSpec|notionToken|customerName/);
  }
  assert.equal((await generate()).hash,out.hash);
  settings.set('item:'+id,{hidden:true});
  assert.equal((await generate()).count,20);
  await assert.rejects(fs.stat(file('p/001/index.html')));
});
test('Giữ cấu hình Hostinger khi tạo lại web để tự đăng', async t => {
  const {generate} = await fixture(t);
  const out = await generate();
  const file = path.join(out.dir,'.htaccess');
  const config = await fs.readFile(file,'utf8');
  assert.match(config,/^Options -Indexes$/m);
  assert.match(config,/^ErrorDocument 404 \/index\.html$/m);
  assert.match(config,/^ExpiresByType application\/json "access plus 0 seconds"$/m);
  await fs.writeFile(file,'test');
  assert.notEqual(await hashTree(out.dir),out.hash);
  assert.equal((await generate()).hash,out.hash);
  assert.equal(await fs.readFile(file,'utf8'),config);
});
test('Đổi thứ tự và ẩn ảnh, gõ đè giá, bảo toàn bản cũ khi lỗi', async t => {
  const {driveRoot,settings,generate,db,rows} = await fixture(t);
  const dir = path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu');
  await fs.writeFile(path.join(dir,'2.png'),await png());
  await fs.writeFile(path.join(dir,'3.png'),await png());
  settings.set('item:'+id,{order:['3.png','1.png'],excluded:['2.png'],override:3650000});
  assert.deepEqual((await rows()).rows[0].photos,['3.png','1.png']);
  const out = await generate();
  assert.equal(JSON.parse(await fs.readFile(path.join(out.dir,'catalog.json'))).products[0].displayPrice,3650000);
  db.db.prepare('UPDATE items SET name=?').run('Giá thu 2345678');
  await assert.rejects(generate(),/nội bộ/);
  assert.equal(await hashTree(out.dir),out.hash);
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
  await assert.rejects(deploy(out,settings,async()=>{throw Error('private data');}),/Hostinger chưa/);
  assert.equal(settings.get('published'),undefined);
  await deploy(out,settings,run); await deploy(out,settings,run);
  assert.equal(calls,1);
  await assert.rejects(deploy({...out,count:0},settings,run),/rỗng/);
  await fs.writeFile(path.join(out.dir,'foreign.txt'),'bad');
  await assert.rejects(deploy(out,settings,run),/thay đổi/);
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
  const {routes} = createWeb({...env,runSaleSync(){},remover:{record(){sold++;return {id:2};}},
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

test('SGC báo riêng thư mục có ảnh, chỉ đưa lên sau khi nối Kho',async t => {
  const {driveRoot,rows,settings,db} = await fixture(t);
  const dir = 'SGC/Chuôi/K03 Cây mẫu 2';
  await fs.mkdir(path.join(driveRoot,dir),{recursive:true});
  await fs.writeFile(path.join(driveRoot,dir,'a.png'),await png());
  db.db.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?)').run('2','Cây mẫu 2',2200000,'Còn hàng',2,'{}','',0);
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
  await assert.rejects(generate(fourth.input),/nội bộ/);
});

test('Không bỏ qua lượt tự đăng lại sau lỗi Hostinger hoặc tạo bản xem trước', async t => {
  const env=await fixture(t);
  const {settings}=env;
  settings.save({auto:true});
  let attempts=0;
  const web=createWeb({...env,run:async()=>{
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
  assert.equal((await cycle()).message,'Đã đăng lên lccues.com');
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

test('Cấu hình cũ, giao diện kem và GA4 phải có công tắc cùng mã hợp lệ',async t=>{
  const {settings,generate}=await fixture(t);
  const s=siteConfig({font:'archivo',colors:{bg:'#123456'}});
  assert.equal(s.colors.bg,'#123456');
  assert.equal(siteConfig().colors.bg,'#F8F3E8');
  assert.equal(s.layout.columns,4);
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
  const {settings,insert,generate}=await fixture(t);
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
  assert.doesNotMatch(map,/002|003/);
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


test('Quy ước ren và báo thiếu ffmpeg dựa trên video thực sự đủ điều kiện lên web',async t=>{
  const {settings,driveRoot,dataDir,db,inventory,insert,generate,rows}=await fixture(t);
  await insert(2,'Kho/Phá/002 B');
  await insert(3,'Kho/Bao/003 C');
  await insert(4,'Đã Bán/Ngọn/004 D');
  const change=db.db.prepare('UPDATE items SET name=?, webSpec=? WHERE stt=?');
  change.run('Chuôi uni-loc thử',JSON.stringify({type:'Chuôi'}),1);
  change.run('Phá thử',JSON.stringify({type:'Phá'}),2);
  change.run('Bao thử',JSON.stringify({type:'Bao'}),3);
  for(const f of ['mau.mov','an.mov']) await fs.writeFile(path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu',f),'video giả');
  await fs.writeFile(path.join(driveRoot,'Đã Bán/Ngọn/004 D','ban.mov'),'video giả');
  settings.set('item:'+id,{excluded:['an.mov']});
  const web=createWeb({db,inventory,dataDir,findFfmpeg:async()=>''});
  assert.equal((await web.routes['GET /api/web/overview']()).videosWithoutFfmpeg,1);
  await fs.rm(path.join(driveRoot,'Kho/1. Chuôi/001 Cây mẫu','mau.mov'));
  const out=await generate();
  const list=JSON.parse(await fs.readFile(path.join(out.dir,'catalog.json'),'utf8')).products;
  assert.deepEqual(list.map(p=>[p.code,p.joint]),[['001','Uni-loc'],['002',''],['003','']]);
  assert.ok((await rows()).rows.every(r=>!r.missing.includes('Loại không khớp tên')));
});
