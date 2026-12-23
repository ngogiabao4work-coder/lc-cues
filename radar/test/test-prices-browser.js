'use strict';
// Bảng giá trên trình duyệt: trùng sửa, lưu nhiều, lưu lúc đang tải, giá chưa lưu khi rời trang, che vốn.
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict'), {test,before,after,beforeEach} = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const {chromium} = require('playwright-core');
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-prices-'));
Object.assign(process.env,{LCR_DATA_DIR:temp,LCR_DB:path.join(temp,'demo.db'),LCR_TEST:'1',LCR_NO_OPEN:'1'});
const {DB} = require('../src/db');
const source = 'f'.repeat(32), main = '1'.repeat(32);
const remote = {parent:{data_source_id:source},last_edited_time:'2026-01-01T00:00:00Z',
  properties:{'Giá bán đề xuất':{type:'number',number:2000000},'Giá up':{type:'number',number:null},'Giá web':{type:'number',number:null}}};
const writes = [], dialogs = [];
let browser, page, url, sql, tick = 0, offline = false, accept = true;

before(async () => {
  const db = new DB(process.env.LCR_DB);
  db.saveSettings({driveRoot:'',driveAutoCreate:false,notionToken:'',autoStart:false,notionSyncedSource:source});
  db.db.close();
  require('../src/inventory-sync').InventorySync.prototype.writableScope = () => source;
  require('../src/match').notionRequestPaced = async (_,__,method,body) => {
    if (method==='PATCH') {
      if (offline) throw Error('mất mạng');
      writes.push(Object.fromEntries(Object.entries(body.properties).map(([k,v])=>[k,v.number])));
      for (const [key,value] of Object.entries(body.properties)) remote.properties[key] = {type:'number',...value};
      remote.last_edited_time = new Date(Date.UTC(2026,0,2,0,++tick)).toISOString();
    }
    return structuredClone(remote);
  };
  const probe = net.createServer();
  await new Promise(done => probe.listen(0,'127.0.0.1',done));
  process.env.PORT = String(probe.address().port);
  await new Promise(done => probe.close(done));
  const app = require('../server');
  await new Promise(done => app.server.once('listening',done));
  sql = app.db.db;
  url = 'http://127.0.0.1:'+app.server.address().port;
  browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
});
after(async () => { await browser?.close(); setTimeout(()=>process.exit(),50); });
beforeEach(async () => {
  await page?.close();
  sql.exec('DELETE FROM items; DELETE FROM pjob');
  const add = sql.prepare("INSERT INTO items(id,name,price,cost,status,stt) VALUES (?,?,2000000,1234000,'Còn hàng',?)");
  add.run(main,'Chuôi Mộc',1);
  for (const n of [1,2,3]) add.run('trade:'+n,'Cây đổi '+n,n+1);
  Object.assign(remote.properties,{'Giá bán đề xuất':{type:'number',number:2000000},'Giá up':{type:'number',number:null},'Giá web':{type:'number',number:null}});
  writes.length = dialogs.length = 0;
  offline = false; accept = true;
  page = await browser.newPage({viewport:{width:1280,height:860}});
  page.setDefaultTimeout(7000);
  page.on('dialog',d=>{ dialogs.push(d.type()); return accept ? d.accept() : d.dismiss(); });
  await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
});
const table = async () => { await page.goto(url+'/#warehouse/prices'); await row(main).waitFor(); };
const row = id => page.locator(`#pr_table [data-pr-row="${id}"]`);
const input = (id,key) => row(id).locator(`[data-pr-key=${key}]`);
const saveRow = id => row(id).locator('[data-pr-save]').click();
const stored = id => ({...sql.prepare('SELECT price,priceUp,priceWeb FROM items WHERE id=?').get(id)});
const elsewhere = (id,price) => sql.prepare('UPDATE items SET price=? WHERE id=?').run(price,id);

test('Trùng sửa trong Radar: chỉ lưu ô đã gõ, giữ giá đăng mới', async () => {
  await table();
  elsewhere('trade:1',2500000);
  await input('trade:1','up').fill('1m8');
  await saveRow('trade:1');
  const ask = row('trade:1').locator('[data-pr-notice]');
  await ask.getByText('Dùng giá vừa nhập sẽ').waitFor();
  assert.match(await ask.innerText(),/lưu giá up 1m8; giữ giá đăng 2m5\./);
  await page.route('**/api/prices/item?**',r=>r.fulfill({status:500,json:{error:'Mất mạng'}}),{times:1});
  await ask.locator('[data-pr-choice=notion]').click();
  await ask.getByText('Mất mạng').waitFor();
  assert.match(await ask.innerText(),/lưu giá up 1m8; giữ giá đăng 2m5/);
  await ask.locator('[data-pr-choice=app]').click();
  await row('trade:1').getByText('Đã lưu giá').waitFor();
  assert.deepEqual(stored('trade:1'),{price:2500000,priceUp:1800000,priceWeb:null});
  assert.equal(await input('trade:1','dang').inputValue(),'2m5');
});

test('Trùng sửa với Notion: không kéo giá cũ lên Notion, mất mạng thì vẫn hỏi lại đúng', async () => {
  await table();
  remote.properties['Giá bán đề xuất'].number = 2600000;
  await input(main,'up').fill('1m9');
  await saveRow(main);
  const ask = row(main).locator('[data-pr-notice]');
  await ask.getByText('Dùng giá vừa nhập sẽ').waitFor();
  assert.match(await ask.innerText(),/Giá trên Notion.*lưu giá up 1m9; giữ giá đăng 2m6/s);
  offline = true;
  await ask.locator('[data-pr-choice=app]').click();
  await ask.getByText('Chưa lưu được lên Notion').waitFor();
  assert.match(await ask.innerText(),/lưu giá up 1m9; giữ giá đăng 2m6/);
  assert.equal(stored(main).price,2000000);
  offline = false;
  await ask.locator('[data-pr-choice=app]').click();
  await row(main).getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  assert.deepEqual(writes,[{'Giá bán đề xuất':2600000,'Giá up':1900000,'Giá web':null}]);
  assert.deepEqual(stored(main),{price:2600000,priceUp:1900000,priceWeb:null});
});

test('Trùng cả hai nơi: hỏi lần lượt, không hỏi vòng quanh', async () => {
  await table();
  elsewhere(main,2500000);
  remote.properties['Giá bán đề xuất'].number = 2600000;
  await input(main,'up').fill('1m9');
  await saveRow(main);
  const ask = row(main).locator('[data-pr-notice]');
  await ask.getByText('Giá trong Radar').waitFor();
  await ask.locator('[data-pr-choice=app]').click();
  await ask.getByText('Giá trên Notion').waitFor();
  assert.match(await ask.innerText(),/lưu giá up 1m9; giữ giá đăng 2m6/);
  await ask.locator('[data-pr-choice=app]').click();
  await row(main).getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  assert.deepEqual(stored(main),{price:2600000,priceUp:1900000,priceWeb:null});
});

test('Lưu tất cả nói còn món đang chờ chọn giá', async () => {
  await table();
  elsewhere('trade:1',2500000);
  await input('trade:1','up').fill('1m8');
  await saveRow('trade:1');
  await row('trade:1').locator('[data-pr-choice=app]').waitFor();
  await input('trade:2','up').fill('1m7');
  await page.locator('#pr_saveAll').click();
  await page.waitForFunction(()=>document.querySelector('#pr_drafts b').textContent==='Đã lưu 1 món. Còn 1 giá chưa lưu');
  assert.equal(await page.locator('#pr_drafts [data-pr-goto]').innerText(),'Cây đổi 1: chờ chọn giá');
  assert.equal(await page.locator('#pr_saveAll').isVisible(),false,'Chỉ còn món chờ chọn thì không có gì để lưu');
  assert.equal(stored('trade:1').priceUp,null);
});

test('Lưu xong trước khi bảng tải xong: bảng vẫn hiện, đúng giá mới', async () => {
  await page.goto(url+'/#warehouse');
  const held = Promise.withResolvers();
  await page.route('**/api/prices',async r=>{ held.resolve(r); },{times:1});
  await page.evaluate(()=>{
    const b = document.createElement('button');
    b.dataset.priceId = 'trade:3';
    document.body.append(b); b.click(); b.remove();
  });
  const box = page.locator('#pr_dialog');
  await box.locator('[data-pr-key=dang]').fill('2m1');
  await page.evaluate(()=>{ show('warehouse','prices'); });
  const old = await held.promise;
  await box.locator('[data-pr-save]').click();
  await box.getByText('Đã lưu giá').waitFor();
  await row('trade:3').waitFor();
  await old.continue();
  assert.equal(await page.locator('#pr_table [data-pr-row]').count(),4);
  assert.equal(await input('trade:3','dang').inputValue(),'2m1');
  assert.equal(await page.locator('#pr_status').textContent(),'');
});

test('Tải lại trang chỉ hỏi khi còn giá đang gõ', async () => {
  await table();
  await page.locator('#pr_find').click();
  await page.reload();
  await row(main).waitFor();
  assert.deepEqual(dialogs,[]);
  await input(main,'up').fill('1m9');
  await input(main,'up').press('End');
  accept = false;
  await page.evaluate(()=>{ location.reload(); });
  await page.waitForTimeout(300);
  assert.deepEqual(dialogs,['beforeunload']);
  assert.equal(await input(main,'up').inputValue(),'1m9');
});

test('Cập nhật app và Tắt app không bị hộp hỏi giữ lại', async () => {
  let boot = 1, stopped = false;
  const version = {version:'9.9.9',recovery:[],exit:{pending:null,active:0,queued:0,busy:false}};
  await page.route('**/api/app/version',r=>stopped ? r.abort() : r.fulfill({json:{...version,boot}}));
  const poll = () => page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await table();
  await input('trade:1','up').fill('1m8');
  await input('trade:1','up').press('Tab');
  await page.evaluate(()=>document.activeElement.blur());
  boot = 2;
  await poll();
  const notice = page.locator('.app-update');
  await notice.getByText('Còn giá chưa lưu').waitFor();
  assert.equal(await input('trade:1','up').inputValue(),'1m8');
  await page.evaluate(()=>{ window.oldPage = true; });
  await notice.getByText('Tải lại trang').click();
  await page.waitForFunction(()=>!window.oldPage);
  await row('trade:1').waitFor();
  assert.deepEqual(dialogs,[]);

  await input('trade:1','up').fill('1m8');
  await input('trade:1','up').press('Tab');
  // Máy chủ tắt trước khi kịp trả lời.
  await page.route('**/api/app/exit',r=>{ stopped = true; return r.abort(); });
  await page.evaluate(()=>document.querySelector('#qQuit').click());
  await page.getByText('Chưa xác nhận được lệnh').waitFor();
  assert.deepEqual(dialogs,['confirm']);
  await page.reload();
  assert.deepEqual(dialogs,['confirm']);
});

test('Mở hồ sơ món từ bảng thì che vốn', async () => {
  await table();
  // Trang chưa gắn Hồ sơ món thì nạp ở đây. Bài thử chỉ cần hộp mở ra, không cần đọc món.
  if (!await page.evaluate(()=>!!window.itemPanel)) await page.addScriptTag({url:'/warehouse-item.js'});
  await page.locator('#pr_cost').click();
  await row(main).getByText(/Vốn 1\.234\.000/).waitFor();
  await page.locator('#pr_old').check();
  await row(main).locator('[data-price-id]').click();
  await page.locator('#wi[open]').waitFor();
  assert.doesNotMatch(await page.locator('#pr_table').innerText(),/Vốn|Lãi/);
  assert.equal(await page.locator('#pr_cost').getAttribute('aria-pressed'),'false');
  assert.equal(await page.locator('#pr_old').isChecked(),false);
});

test('Cây nhận đổi và ký gửi không có ô giá web, giá web cũ trong máy giữ nguyên', async () => {
  sql.prepare('UPDATE items SET priceWeb=2300000 WHERE id=?').run('trade:1');
  await table();
  assert.equal(await input(main,'web').count(),1);
  assert.equal(await input('trade:1','web').count(),0);
  await input('trade:1','dang').fill('2m2');
  await saveRow('trade:1');
  await row('trade:1').getByText('Đã lưu giá').waitFor();
  assert.deepEqual(stored('trade:1'),{price:2200000,priceUp:null,priceWeb:2300000});
  await page.locator('#pr_filter').selectOption('web');
  assert.deepEqual(await page.locator('#pr_table [data-pr-row]').evaluateAll(list=>list.map(el=>el.dataset.prRow)),[main]);
});

test('Lưu xong vẫn nhắc giá đặt riêng đến khi bấm hoặc sang món khác', async () => {
  const prices = {'Giá bán đề xuất':2000000,'Giá up':1900000,'Giá web':2300000};
  const separate = () => {
    sql.prepare('UPDATE items SET price=2000000,priceUp=1900000,priceWeb=2300000 WHERE id=?').run(main);
    for (const [key,number] of Object.entries(prices)) remote.properties[key] = {type:'number',number};
  };
  separate();
  await table();
  const kept = row(main).locator('[data-pr-kept]');
  await input(main,'dang').fill('2m5');
  await saveRow(main);
  await row(main).getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  assert.match(await kept.innerText(),/Giá up vẫn 1\.900\.000.*Bằng giá đăng.*Giá web vẫn 2\.300\.000.*Để tự tính/s);
  // Đặt giá up bằng giá đăng rồi lưu: chỉ còn nhắc giá web.
  await kept.getByRole('button',{name:'Bằng giá đăng'}).click();
  await saveRow(main);
  await page.waitForFunction(id=>!document.querySelector(`#pr_table [data-pr-row="${id}"] [data-pr-kept]`).textContent.includes('Giá up'),main);
  await row(main).getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  assert.deepEqual(stored(main),{price:2500000,priceUp:null,priceWeb:2300000});
  assert.match(await kept.innerText(),/Giá web vẫn 2\.300\.000/);

  // Trong hồ sơ món cũng vậy, kể cả khi Kho tải lại sau khi lưu.
  separate();
  await table();
  await page.reload();
  await row(main).waitFor();
  assert.equal(await kept.isVisible(),false);
  await row(main).locator('[data-price-id]').click();
  const item = page.locator('#wi');
  await item.locator('[data-pr-key=dang]').fill('2m6');
  const loaded = page.waitForResponse(r=>r.url().endsWith('/api/warehouse'));
  await item.locator('[data-pr-save]').click();
  await loaded;
  await item.getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  assert.match(await item.locator('[data-pr-kept]').innerText(),/Giá web vẫn 2\.300\.000/);
  await page.evaluate(()=>itemPanel.open('trade:1'));
  await page.waitForFunction(()=>document.querySelector('#wi_name').textContent==='Cây đổi 1');
  await page.evaluate(id=>itemPanel.open(id),main);
  await page.waitForFunction(()=>document.querySelector('#wi_name').textContent==='Chuôi Mộc');
  await item.locator('[data-pr-key=dang]').waitFor();
  assert.equal(await item.locator('[data-pr-kept]').isVisible(),false);
});

test('Món bán ở nơi khác khi còn giá gõ dở: bảng tải lại thì hết báo giá chưa lưu', async () => {
  sql.prepare("INSERT INTO items(id,name,price,status,stt) VALUES ('trade:77','Cây sắp bán',2000000,'Còn hàng',77)").run();
  await table();
  await page.locator('#pr_idle').click();
  await input('trade:77','up').fill('1m9');
  assert.equal(await page.evaluate(()=>pricePanel.unsaved()),true);
  sql.prepare("UPDATE items SET status='Đã bán' WHERE id='trade:77'").run();
  await page.evaluate(()=>pricePanel.open());
  await row('trade:77').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>pricePanel.unsaved()),false);
});

test('Giá sai báo màu lỗi, Enter lưu đúng món đang gõ và không cướp Enter khi gõ dấu', async () => {
  await table();
  const notice = row('trade:1').locator('[data-pr-notice]');
  const colour = el => el.evaluate(node=>getComputedStyle(node).color);
  await input('trade:1','up').fill('abc');
  await input('trade:2','up').fill('1m7');
  await input('trade:1','up').press('Enter');
  await notice.getByText('Kiểm tra giá up').waitFor();
  assert.equal(await notice.evaluate(el=>el.classList.contains('pr-error')),true);
  const wrong = await colour(notice);
  assert.equal(await row('trade:1').locator('[data-pr-save]').innerText(),'Lưu');
  assert.equal(await input('trade:1','up').getAttribute('aria-invalid'),'true');
  await input('trade:1','dang').fill('');
  await input('trade:1','up').fill('1m8');
  await input('trade:1','up').press('Enter');
  await notice.getByText('Kiểm tra giá đăng').waitFor();
  assert.equal(await input('trade:1','dang').getAttribute('aria-invalid'),'true','Ô bỏ trống cũng phải được đánh dấu');
  await input('trade:1','dang').fill('2m1');
  await input('trade:1','up').focus();
  await input('trade:1','up').evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
  await page.waitForTimeout(200);
  assert.equal(stored('trade:1').priceUp,null);
  await input('trade:1','up').press('Enter');
  await notice.getByText('Đã lưu giá').waitFor();
  assert.notEqual(await colour(notice),wrong);
  assert.deepEqual([stored('trade:1').price,stored('trade:1').priceUp,stored('trade:2').priceUp],[2100000,1800000,null]);
  await page.waitForFunction(()=>document.activeElement.closest('[data-pr-row]')?.dataset.prRow==='trade:1' && document.activeElement.dataset.prKey==='up');
  // Trong hồ sơ món, lưu xong khung giá vẽ lại nhưng vẫn gõ tiếp được.
  await row('trade:3').locator('[data-price-id]').click();
  const field = page.locator('#wi [data-pr-key=dang]');
  await field.fill('2m4');
  await field.press('Enter');
  await page.locator('#wi').getByText('Đã lưu giá').waitFor();
  await page.waitForFunction(()=>document.activeElement.matches('#wi [data-pr-key=dang]'));
  assert.equal(stored('trade:3').price,2400000);
});

test('Thanh dính đáy đếm và lưu cả hai tab, chỉ đúng món còn lỗi, không che dòng cuối', async () => {
  const add = sql.prepare("INSERT INTO items(id,name,price,status,stt) VALUES (?,?,2000000,'Còn hàng',?)");
  for (let n=4; n<=24; n++) add.run('trade:'+n,'Cây đổi '+n,n+1);
  sql.prepare("INSERT INTO pjob(title,itemId,kind,active,status,createdAt,updatedAt) VALUES ('Chuôi Mộc',?,'',1,'dang',1,1)").run(main);
  await page.setViewportSize({width:390,height:844});
  await table();
  const bar = page.locator('#pr_drafts'), all = page.locator('#pr_saveAll');
  const shot = async name => { if (process.env.LCR_PRICE_SHOT) await page.screenshot({path:path.join(process.env.LCR_PRICE_SHOT,'D-'+name+'.png')}); };
  assert.equal(await bar.isVisible(),false);
  await input(main,'dang').fill('2m5');
  await input(main,'up').fill('2m4');
  await page.locator('#pr_idle').click();
  const last = await page.locator('#pr_table [data-pr-row]').last().getAttribute('data-pr-row');
  await input(last,'up').fill('1m9');
  await input('trade:5','dang').fill('abc');
  await input('trade:6','up').fill('1m6');
  await page.locator('#pr_find').fill('Cây đổi 6');
  assert.equal(await bar.locator('b').innerText(),'5 giá chưa lưu');
  await page.locator('#pr_find').fill('');

  // Ở đầu trang vẫn bấm được, nằm trên thanh menu dưới. Cuộn hết trang thì dòng cuối không bị che.
  const inside = async () => {
    const [box,menu] = await Promise.all([bar.boundingBox(),page.locator('#salesNav').boundingBox()]);
    assert.ok(box.y>0 && box.y+box.height<=menu.y,'Thanh phải nằm trọn trên menu dưới');
    return box;
  };
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  await inside();
  await shot('gia-chua-luu-390');
  await page.evaluate(()=>scrollTo({top:document.body.scrollHeight,behavior:'instant'}));
  const end = await row(last).boundingBox();
  assert.ok(end.y+end.height<=(await inside()).y,'Thanh che dòng cuối');
  await shot('gia-cuoi-bang-390');

  // Bàn phím ảo cao 330px: thanh nhích lên trên bàn phím và ô đang gõ không nằm dưới thanh.
  await input(last,'up').focus();
  await page.evaluate(()=>{
    Object.defineProperty(visualViewport,'height',{value:innerHeight-330,configurable:true});
    visualViewport.dispatchEvent(new Event('resize'));
  });
  const [box,field] = await Promise.all([bar.boundingBox(),input(last,'up').boundingBox()]);
  assert.ok(box.y+box.height<=844-330,'Thanh nằm dưới bàn phím');
  assert.ok(field.y+field.height<=box.y,'Thanh che ô đang gõ');
  await page.evaluate(()=>{
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await inside();

  // Đang ở tab Chưa đăng, có bộ lọc: vẫn lưu cả món ở tab kia và món bị lọc che.
  await page.locator('#pr_find').fill('Cây đổi 6');
  await all.click();
  await page.waitForFunction(()=>document.querySelector('#pr_drafts b').textContent==='Đã lưu 3 món. Còn 1 giá chưa lưu');
  assert.deepEqual([stored(main).price,stored(main).priceUp,stored(last).priceUp,stored('trade:6').priceUp],[2500000,2400000,1900000,1600000]);
  const chip = bar.locator('[data-pr-goto]');
  assert.equal(await chip.innerText(),'Cây đổi 5: sai giá đăng');
  await shot('gia-con-loi-390');
  await page.locator('#pr_active').click();
  await chip.click();
  assert.equal(await page.locator('#pr_idle').getAttribute('aria-selected'),'true');
  assert.deepEqual(await page.evaluate(()=>[document.activeElement.closest('[data-pr-row]').dataset.prRow,document.activeElement.dataset.prKey]),['trade:5','dang']);
  const spot = await input('trade:5','dang').boundingBox();
  assert.ok(spot.y>0 && spot.y+spot.height<=(await inside()).y);
  await input('trade:5','dang').fill('2m2');
  assert.equal(await bar.locator('b').innerText(),'1 giá chưa lưu');
  await all.click();
  await page.waitForFunction(()=>document.querySelector('#pr_drafts').hidden);
  assert.equal(stored('trade:5').price,2200000);
  assert.match(await page.locator('#flash').innerText(),/Đã lưu 1 món/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  // Máy tính.
  await page.setViewportSize({width:1280,height:860});
  await input('trade:5','up').fill('2m');
  await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
  const wide = await bar.boundingBox();
  assert.ok(wide.y+wide.height<=860);
  await shot('gia-chua-luu-1280');
});
