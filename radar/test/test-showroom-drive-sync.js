'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');

test('Nhập từ Drive qua Web, đổi tên, bán và gỡ mã trong Kho đều cập nhật đúng showroom', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'lc-drive-showroom-'));
  process.env.LCR_DATA_DIR = temp;
  const { DB } = require('../src/db');
  const { DriveLink, scan } = require('../src/drive');
  const { DriveImport } = require('../src/drive-import');
  const { InventorySync } = require('../src/inventory-sync');
  const { createWeb } = require('../src/web/routes');
  const { catalogReader } = require('../src/showroom/public');
  const db = new DB(':memory:');
  const driveRoot = path.join(temp,'drive');
  const dir = 'Kho/6. Bao/Bao Orion';
  const source = 'b'.repeat(32);
  const itemId = 'c'.repeat(32);
  const items = [{id:'d'.repeat(32),stt:12,name:'Chuôi Slate',status:'Còn hàng',price:2000000}];
  const drive = new DriveLink(db);
  db.saveSettings({driveRoot,driveAutoCreate:false,notionDb:'a'.repeat(32),notionSource:source,notionToken:'fixture'});
  const inventory = new InventorySync(db,drive,{
    watch:()=>({on(){},close(){}}),
    readDrive:async root=>scan(root),
    fetchInventory:async ()=>({items,sourceId:source})
  });
  t.after(async () => {
    inventory.stop();
    db.db.close();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:2,retryDelay:50});
  });
  // Hai thư mục có cùng tên tệp. Đối chiếu cả màu thật của ảnh sau khi nén.
  async function photo(folder,background) {
    const target = path.join(driveRoot,folder);
    await fs.mkdir(target,{recursive:true});
    await sharp({create:{width:48,height:64,channels:3,background}}).png().toFile(path.join(target,'1.png'));
  }
  await photo('Kho/2. Chuôi/012 Chuôi Slate','#0000ff');
  await photo(dir,'#ff0000');
  let writes = 0;
  async function request(token,url,method,body) {
    assert.equal(token,'fixture');
    if (url === '/v1/data_sources/'+source) return {properties:{
      'Tên':{type:'title'}, 'Trạng Thái':{type:'select'}, STT:{type:'unique_id'}
    }};
    if (url === '/v1/data_sources/'+source+'/query') return {results:[]};
    assert.equal(url,'/v1/pages');
    assert.equal(method,'POST');
    assert.deepEqual(Object.keys(body.properties).sort(),['Trạng Thái','Tên'].sort());
    writes++;
    items.push({id:itemId,stt:37,name:body.properties['Tên'].title[0].text.content,status:'Còn hàng'});
    return {id:itemId,parent:{data_source_id:source}};
  }
  const importer = inventory.driveImport = new DriveImport(inventory,{request});
  importer.web.set('config',{driveRoot,auto:false});
  const {routes} = createWeb({db,inventory,request,dataDir:temp});
  const output = path.join(temp,'web-dist');
  const read = name => fs.readFile(path.join(output,name),'utf8');
  const showroom = catalogReader(output);
  async function preview() {
    await routes['POST /api/web/refresh']();
    const result = await routes['POST /api/web/build']();
    assert.deepEqual(result.skipped,[]);
    return JSON.parse(await read('catalog.json'));
  }

  await routes['POST /api/web/create']({dir});
  assert.equal(drive.manual().get(itemId),dir);
  await assert.rejects(routes['POST /api/web/create']({dir}),/không còn/);
  const initial = await preview();
  const added = initial.products.find(p=>p.code==='037');
  assert.equal(added.name,'Bao Orion');
  assert.equal(added.displayPrice,null);
  assert.equal(showroom().available.get('037').identity,added.unitKey);
  for (const src of [added.photos[0].src,added.photos[0].thumb]) {
    const {channels} = await sharp(await fs.readFile(path.join(output,src))).stats();
    assert.ok(channels[0].mean>240 && channels[2].mean<15,'Mã 037 phải lấy ảnh đỏ');
  }
  const existing = initial.products.find(p=>p.code==='012');
  assert.notEqual(added.photos[0].src,existing.photos[0].src);
  assert.equal(existing.displayPrice,2100000);

  const record = items.find(item=>item.id===itemId);
  Object.assign(record,{
    name:'Bao Orion xanh',price:3400000,priceWeb:3900000,cost:2367891,
    customerIds:['fixture-contact'],webSpec:{brand:'Orion',customerName:'Khách giả lập',saleNote:'Dữ liệu riêng'}
  });
  const renamed = (await preview()).products.find(p=>p.code==='037');
  assert.equal(renamed.name,record.name);
  assert.equal(renamed.unitKey,added.unitKey);
  assert.deepEqual(renamed.photos,added.photos);
  assert.equal(renamed.displayPrice,3900000);
  assert.equal(showroom().available.get('037').displayPrice,3900000);
  const html = await read('p/037/index.html');
  assert.match(html,/Bao Orion xanh/);
  assert.match(html,/3\.900\.000đ/);
  assert.match(html,/assets\/og\/037\.jpg/);
  for (const file of await fs.readdir(output,{recursive:true})) {
    if (!/\.(html|json|xml)$/.test(file)) continue;
    const text = await read(file);
    assert.doesNotMatch(text,/2367891|2\.367\.891|3400000|3\.400\.000|Khách giả lập|Dữ liệu riêng|fixture-contact/);
    assert.ok(!text.includes(itemId));
  }

  record.status = 'Đã bán';
  const sold = await preview();
  assert.deepEqual(sold.sold.map(p=>p.code),['037']);
  assert.ok(!Object.hasOwn(sold.sold[0],'displayPrice'));
  assert.doesNotMatch(await read('p/037/index.html'),/3900000|3\.900\.000/);
  assert.equal(showroom().available.has('037'),false);
  assert.equal(showroom().references.get('037').name,record.name);

  items.splice(items.indexOf(record),1);
  const removed = await preview();
  assert.deepEqual(removed.products.map(p=>p.code),['012']);
  assert.deepEqual(removed.sold,[]);
  assert.equal(showroom().references.has('037'),false);
  for (const file of ['p/037/index.html','assets/og/037.jpg',added.photos[0].src]) {
    await assert.rejects(fs.stat(path.join(output,file)),{code:'ENOENT'});
  }
  assert.equal(writes,1);
});
