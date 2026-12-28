'use strict';
// Hồ sơ món trên trình duyệt: giá, web, ảnh, bài đăng, hỏi trước khi bỏ nội dung đang sửa.
if (!require('./has-browser')()) return;
const assert = require('node:assert/strict'), {test,before,after} = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const sharp = require('sharp');
const {chromium} = require('playwright-core');
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-item-')), root = path.join(temp,'drive');
Object.assign(process.env,{LCR_DATA_DIR:temp,LCR_DB:path.join(temp,'demo.db'),LCR_TEST:'1',LCR_NO_OPEN:'1'});
const {DB} = require('../src/db'), {DriveLink} = require('../src/drive'), {PostStore} = require('../src/poster');
const id = n => String(n).repeat(32), source = 'f'.repeat(32);
const notionPage = {parent:{data_source_id:source},last_edited_time:'2026-01-01T00:00:00Z',
  properties:{'Giá bán đề xuất':{type:'number',number:3400000},'Giá up':{type:'number',number:null},'Giá web':{type:'number',number:null},Ren:{type:'rich_text',rich_text:[]}}};
let browser, page, url, single, bundle, kg, answer = true;
const asked = [], failures = [];

before(async () => {
  const db = new DB(process.env.LCR_DB), sql = db.db;
  db.saveSettings({driveRoot:root,driveAutoCreate:false,notionToken:'',autoStart:false,notionSyncedSource:source});
  const items = [['Chuôi Mộc','Chuôi',3400000,5],['Ngọn Carbon','Ngọn',1200000,2],['Bao hai ngăn','Bao',null,0]];
  for (const [i,[name,type,price,photos]] of items.entries()) {
    const dir = path.join(root,'Kho',type,'00'+(i+1)+' '+name);
    if (photos) fs.mkdirSync(dir,{recursive:true});
    for (let k=1; k<=photos; k++) {
      const art = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200"><rect width="900" height="1200" fill="hsl(${40+k*30+i*70},25%,${22+k*4}%)"/><rect x="${330+k*20}" y="60" width="70" height="1080" rx="30" fill="hsl(${25+k*8},55%,52%)"/><text x="60" y="1130" font-size="90" fill="#fff">${k}</text></svg>`);
      await sharp(art).jpeg().toFile(path.join(dir,'IMG_'+k+'.jpg'));
    }
    const spec = {type,brand:'LC',condition:96,joint:i===1?'':'Radial',spa:false,tip:i===1?'':'Da',size:'2 × 4',updatedAt:Date.parse(notionPage.last_edited_time)};
    sql.prepare('INSERT INTO items(id,name,price,status,stt,webSpec) VALUES (?,?,?,?,?,?)').run(id(i+1),name,price,'Còn hàng',i+1,JSON.stringify(spec));
  }
  fs.mkdirSync(path.join(root,'Kho/Bao/Bao để riêng'),{recursive:true});
  fs.copyFileSync(path.join(root,'Kho/Chuôi/001 Chuôi Mộc/IMG_1.jpg'),path.join(root,'Kho/Bao/Bao để riêng/IMG_9.jpg'));
  sql.prepare("INSERT INTO items(id,name,price,status) VALUES ('trade:7','Cây nhận đổi',2100000,'Còn hàng')").run();
  new DriveLink(db).sync();
  const store = new PostStore(db), saved = j => j.id || j;
  single = saved(store.saveJob({title:'Chuôi Mộc bán lẻ',itemId:id(1),captions:{ba:'Chuôi đẹp {giá}'},active:true}));
  bundle = saved(store.saveJob({title:'Ba món đầu tuần',captions:{ba:'Ba món'},active:true}));
  sql.prepare("UPDATE pjob SET kind='tong',members=? WHERE id=?").run(JSON.stringify([1,2].map(n=>({itemId:id(n),n,photos:[]}))),bundle);
  kg = saved(store.saveJob({kind:'kygui',title:'Ký gửi mẫu',price:2000000,active:false}));
  sql.close();

  // Chỉ giả lập Notion. HTTP, SQLite và thư mục ảnh là thật.
  require('../src/inventory-sync').InventorySync.prototype.writableScope = () => source;
  // Sau khi ghi thông số, máy chủ đồng bộ lại Kho. Ở đây chép thẳng từ trang Notion giả.
  require('../src/inventory-sync').InventorySync.prototype.refreshNotion = async function() {
    const sql = this.db.db, old = JSON.parse(sql.prepare('SELECT webSpec FROM items WHERE id=?').get(id(1)).webSpec);
    old.joint = notionPage.properties.Ren.rich_text[0]?.text.content || old.joint;
    old.updatedAt = Date.parse(notionPage.last_edited_time);
    sql.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify(old),id(1));
    return {ok:true};
  };
  let tick = 0;
  require('../src/match').notionRequestPaced = async (_,__,method,body) => {
    if (method==='PATCH') {
      for (const [key,value] of Object.entries(body.properties)) notionPage.properties[key] = {type:Object.keys(value)[0],...value};
      notionPage.last_edited_time = new Date(Date.UTC(2026,0,2,0,++tick)).toISOString();
    }
    return structuredClone(notionPage);
  };
  const probe = net.createServer();
  await new Promise(done => probe.listen(0,'127.0.0.1',done));
  process.env.PORT = String(probe.address().port);
  await new Promise(done => probe.close(done));
  const {server} = require('../server');
  await new Promise(done => server.once('listening',done));
  url = 'http://127.0.0.1:'+server.address().port;
  browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
  page = await browser.newPage({viewport:{width:1280,height:860}});
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>failures.push(e.message));
  page.on('dialog',d=>{ asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
  await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async v=>{window.copied=v;}}}));
  await page.goto(url+'/#warehouse');
  await page.locator('#warehouse [data-item]').first().waitFor();
});
after(async () => { await browser?.close(); setTimeout(()=>process.exit(),50); });

const wi = s => page.locator('#wi '+(s||'')).first();
const open = (n,section='') => page.evaluate(([a,b])=>itemPanel.open(a,b),[typeof n==='number'?id(n):n,section]);
const isOpen = () => page.evaluate(()=>document.querySelector('#wi').open);
const status = async () => (await (await page.request.get(url+'/api/web/status')).json()).rows;
const post = (p,body) => page.request.post(url+p,{data:body});
const said = text => page.waitForFunction(t=>document.querySelector('#wi .wi-say')?.textContent.includes(t),text).catch(async()=>{ throw Error('Không thấy "'+text+'", đang ghi: '+await wi('.wi-say').innerText()); });
const shot = async name => {
  if (!process.env.LCR_ITEM_SHOT) return;
  await page.waitForTimeout(150);
  await page.screenshot({path:path.join(process.env.LCR_ITEM_SHOT,'C-'+name+'.png')});
};

test('Soạn Story ngay trong Radar, mở đúng mã, giữ hồ sơ đang sửa và ẩn với món thiếu điều kiện', async () => {
  const web = {state:'live',live:3500000,next:3500000,why:''};
  let patch = {};
  const mock = async route => {
    const data = await (await route.fetch()).json();
    Object.assign(data.rows.find(r=>r.id===id(1)),{web},patch);
    await route.fulfill({json:data});
  };
  const link = wi('button.wi-story');
  await page.route('**/api/warehouse',mock);
  try {
    await fresh(1,'thongso');
    await wi('[name=joint]').fill('Uniloc');
    const studio = page.frameLocator('#storyPanel iframe');
    await link.click();
    await studio.locator('#stockDialog[open]').waitFor();
    assert.equal(await page.locator('#storyPanel iframe').getAttribute('src'),'/story.html?stock=001');
    assert.equal(page.context().pages().length,1);
    await studio.locator('[aria-label="Đóng Kho"]').click();
    await studio.getByRole('link',{name:'Về Kho', exact:true}).click();
    await page.waitForFunction(()=>!!history.state?.itemPanel && !document.querySelector('#storyPanel iframe'));
    await link.click();
    await studio.locator('#stockDialog[open]').waitFor();
    await studio.locator('[aria-label="Đóng Kho"]').click();
    await page.goBack();
    await page.waitForFunction(()=>!!history.state?.itemPanel && !document.querySelector('#storyPanel iframe'));
    assert.ok(await isOpen());
    assert.equal(await wi('[name=joint]').inputValue(),'Uniloc');
    await wi('[data-wi=drop]').click();
    await page.waitForFunction(()=>!itemPanel.unsaved());
    patch = {web:{...web,state:'changed',why:'Giá thay đổi'}};
    await page.setViewportSize({width:360,height:740});
    await fresh(1);
    await link.waitFor();
    assert.ok(await link.evaluate(a=>a.getBoundingClientRect().right<=innerWidth));
    for (patch of [
      {held:true},{code:''},{photos:[]},{price:null},{missing:['Ảnh dùng chung với #002']},
      {web:{...web,state:'hidden'}},{web:{...web,state:'new',live:null}},
    ]) {
      await fresh(1);
      assert.equal(await link.count(),0,JSON.stringify(patch));
    }
  } finally {
    await page.unroute('**/api/warehouse',mock);
    await page.setViewportSize({width:1280,height:860});
    await page.evaluate(()=>{ itemPanel.close(); return warehouse.reload(); });
  }
});

test('Mở hồ sơ thấy đủ giá, web, bài đăng và chuyển món', async () => {
  await page.locator(`#warehouse [data-item="${id(1)}"] [data-wh=detail]`).click();
  await wi('[data-pr-key=dang]').waitFor();
  assert.equal(await wi('#wi_name').innerText(),'Chuôi Mộc');
  const ids = await page.locator('#wh_grid [data-item]').evaluateAll(list=>list.map(el=>el.dataset.item));
  const at = ids.indexOf(id(1));
  assert.equal(await wi('.wi-step span').innerText(),`${at+1} / ${ids.length}`);
  assert.equal(await wi('[data-wi=step][data-id="-1"]').isDisabled(),at===0);
  assert.equal(await page.locator('#wi .wi-job').count(),2);
  assert.match(await wi('#wi_bai').innerText(),/Bài tổng/);
  assert.match(await wi('#wi_bai').innerText(),/không sửa bài đã lên Facebook/);
  assert.equal(await page.locator('#wi_form details[open]').count(),0,'Mọi phần sửa gập sẵn');
  await wi('.wi-photo img').evaluate(img=>img.decode());
  assert.match(await wi('.wi-photo img').getAttribute('src'),/w=1280/);
  assert.doesNotMatch(await wi('a.wi-photo').getAttribute('href'),/w=|thumb/,'Bấm vào ảnh mới mở bản gốc');
  await wi('.wi-strip button:nth-child(3)').click();
  assert.match(await wi('.wi-photo img').getAttribute('src'),/IMG_3/);
  await shot('ho-so-1280');
  await wi('[data-wi=step][data-id="1"]').click();
  await page.waitForFunction(next=>document.querySelector('#wi_name').textContent===warehouse.find(next).name,ids[at+1]);
  assert.equal(await wi('.wi-step span').innerText(),`${at+2} / ${ids.length}`);
});

test('Bấm ô còn thiếu thì tới đúng ô cần điền', async () => {
  await open(2);
  await wi('.wi-lack [data-id=Ren]').click();
  assert.ok(await wi('#wi_thongso').evaluate(el=>el.open));
  assert.equal(await page.evaluate(()=>document.activeElement.name),'joint');
  await open(3);
  await wi('.wi-lack [data-id="Giá"]').waitFor();
  await wi('[data-pr-key=dang]').waitFor();
  await wi('.wi-lack [data-id="Giá"]').click();
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.prKey),'dang');
});

test('Lưu giá rồi lưu thông số ngay không bị báo xung đột, form đang gõ được giữ', async () => {
  await open(1,'thongso');
  await wi('[name=joint]').fill('Uniloc');
  assert.equal(await page.locator('#wi .wi-foot [data-wi=sell]').count(),0);
  await wi('[data-pr-key=dang]').fill('3m2');
  await wi('[data-pr-save]').click();
  await wi('#wi_prices').getByText('Đã lưu lên Notion').waitFor();
  assert.equal(await wi('[name=joint]').inputValue(),'Uniloc');
  await page.waitForFunction(()=>warehouse.find('1'.repeat(32)).price===3200000);
  assert.equal(await wi('[name=joint]').inputValue(),'Uniloc');
  await wi('.wi-foot [type=submit]').click();
  await said('Đã lưu');
  assert.ok(asked.at(-1).includes('Kho Notion'));
  assert.match(JSON.stringify(notionPage.properties),/Uniloc/);
});

test('Esc hỏi trước khi bỏ nội dung, kể cả bấm hai lần', async () => {
  asked.length = 0; answer = false;
  await wi('[name=joint]').fill('Khác');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(asked.length,2);
  assert.ok(await isOpen());
  await wi('.wi-head [data-wi=close]').click();
  assert.ok(await isOpen());
  await open(2);
  assert.equal(await wi('#wi_name').innerText(),'Chuôi Mộc');
  await wi('[data-wi=drop]').click();
  await wi('[data-wi=sell]').waitFor();
  assert.equal(await page.locator('#wi_form [name=joint]').evaluate(el=>el.value===el.defaultValue),true);
  asked.length = 0;
  await wi('[data-pr-key=up]').fill('2m9');
  await page.keyboard.press('Escape');
  assert.match(asked[0],/Giá vừa nhập chưa lưu/);
  await wi('[data-pr-key=up]').fill('');
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(),false);
  assert.equal(asked.length,1);
  answer = true;
});

test('Sắp ảnh, bìa, ẩn ảnh, đánh dấu vết và chỉ gửi phần đã đổi', async () => {
  await open(1,'anh');
  const pics = page.locator('#wi .wpic');
  assert.equal(await pics.count(),5);
  await pics.nth(0).locator('[data-wi=right]').click();
  await pics.nth(4).dragTo(pics.nth(0));
  assert.match(await pics.nth(0).locator('img').getAttribute('src'),/IMG_5/);
  await pics.nth(1).locator('[name=gridCover]').check();
  await pics.nth(2).locator('[name=skip]').check();
  await pics.nth(0).locator('[data-wi=mark]').click();
  await wi('[name=markText]').fill('Vết xước nhỏ');
  const target = wi('.wtarget');
  await target.locator('img').evaluate(img=>img.decode());
  await target.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowUp');
  await shot('anh-1280');
  // Món bị ẩn ở nơi khác trong lúc form đang mở: lưu form không được làm món hiện lại.
  assert.ok((await post('/api/web/item',{id:id(1),prefs:{hidden:true}})).ok());
  const sent = page.waitForRequest(r=>r.url().endsWith('/api/web/item'));
  await wi('.wi-foot [type=submit]').click();
  const {prefs,patch} = (await sent).postDataJSON();
  await said('Đã lưu');
  assert.deepEqual(patch,{});
  assert.deepEqual(Object.keys(prefs).sort(),['excluded','gridCover','order','profile']);
  const row = (await status()).find(r=>r.id===id(1));
  assert.equal(row.prefs.hidden,true);
  assert.deepEqual([row.names[0],row.prefs.gridCover,row.photos.length],['IMG_5.jpg','IMG_2.jpg',4]);
  assert.deepEqual([row.prefs.profile.marks[0].x,row.prefs.profile.marks[0].y],[51,45]);
  // Ô sai trong phần đang gập phải tự mở ra.
  await wi('#wi_kiemtra summary').click();
  await wi('[name=weightG]').fill('99999');
  await wi('#wi_kiemtra summary').click();
  await wi('.wi-foot [type=submit]').click();
  assert.ok(await wi('#wi_kiemtra').evaluate(el=>el.open));
  await wi('[data-wi=drop]').click();
});

test('Ẩn, hiện, chép link và xem trước từ thanh dưới', async () => {
  assert.equal(await wi('[data-wi=toggle]').innerText(),'Hiện trên web');
  assert.ok(await wi('[data-wi=copy]').isDisabled());
  await wi('[data-wi=toggle]').click();
  await said('Đã hiện lại');
  assert.equal(await wi('[data-wi=toggle]').innerText(),'Ẩn trên web');
  await wi('[data-wi=copy]').click();
  assert.equal(await page.evaluate(()=>window.copied),'https://lccues.com/p/001/');
  await wi('[data-wi=preview]').click();
  assert.equal(await wi('a[href="/web-preview/p/001/"]').getAttribute('target'),'_blank');
  assert.ok((await page.request.get(url+'/web-preview/p/001/')).ok());
});

test('Bật tắt bài: bài đơn chạy ngay, bài tổng hỏi lại', async () => {
  asked.length = 0;
  await wi(`[data-wi=job][data-id="${single}"]`).click();
  await said('Đã tắt bài');
  assert.equal(asked.length,0);
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.wi),'job','Tiêu điểm ở lại nút vừa bấm');
  answer = false;
  await wi(`[data-wi=job][data-id="${bundle}"]`).click();
  assert.match(asked[0],/cả bài tổng/);
  assert.equal(await wi(`[data-wi=job][data-id="${bundle}"]`).innerText(),'Tắt');
  answer = true;
});

test('Câu báo nổi lên trên hộp thoại đang mở rồi tự gỡ', async () => {
  const shown = await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'width:100vw;height:100vh;max-width:none;max-height:none';
    document.body.append(dialog); dialog.showModal();
    flash('Báo thử',150);
    const el = document.querySelector('#flash'), top = el.matches(':popover-open'), box = el.getBoundingClientRect();
    dialog.remove();
    return {top, low:innerHeight-box.bottom, middle:Math.abs(box.left+box.width/2-innerWidth/2)};
  });
  assert.equal(shown.top,true);
  assert.ok(shown.low>=0 && shown.low<90,'nằm sát đáy: '+shown.low);
  assert.ok(shown.middle<12,'nằm giữa: '+shown.middle);
  await page.waitForFunction(() => !document.querySelector('#flash').popover);
});

test('Chọn thư mục ảnh ngay trong hồ sơ, Esc chỉ đóng hộp chọn', async () => {
  await open(3);
  await wi('.wi-nophoto [data-wi=folder]').click();
  await page.locator('#pw_dlg #pw_q').fill('riêng');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#pw_dlg').isHidden());
  assert.ok(await isOpen());
  await wi('.wi-nophoto [data-wi=folder]').click();
  await page.locator('#pw_dlg .pw-dir',{hasText:'Bao để riêng'}).click();
  await page.waitForFunction(()=>document.querySelector('#wi .wi-photo img')?.src.includes('IMG_9'));
  assert.equal(await page.evaluate(()=>document.querySelector('#pw_dlg').parentElement.tagName),'BODY');
});

test('Ký gửi và cây nhận đổi không có phần web', async () => {
  await open('kg:'+kg);
  await wi('[data-pr-key=dang]').waitFor();
  assert.equal(await page.locator('#wi_web,#wi_form,#wi [data-pr-key=web],#wi [data-wi=toggle]').count(),0);
  await shot('ky-gui-1280');
  await wi('[data-wi=kg]').click();
  await page.waitForFunction(()=>location.hash==='#warehouse/kg');
  await page.evaluate(()=>show('warehouse'));
  await open('trade:7');
  await wi('[data-pr-key=dang]').waitFor();
  assert.equal(await page.locator('#wi_web,#wi_form,#wi [data-wi=toggle]').count(),0);
  assert.equal(await wi('[data-wi=sell]').innerText(),'Ghi bán');
});

test('Điện thoại: kín màn hình, không tràn, nhảy nhanh, cả nền tối', async () => {
  await page.setViewportSize({width:640,height:844});
  for (const theme of ['light','dark']) {
    await page.evaluate(t=>appTheme.set(t),theme);
    await page.evaluate(()=>itemPanel.close());
    await open(1);
    await wi('[data-pr-key=dang]').waitFor();
    await wi('.wi-photo img').evaluate(img=>img.decode());
    const size = await page.locator('#wi').boundingBox();
    assert.deepEqual([size.x,size.y,size.width,size.height],[0,0,640,844]);
    assert.ok(await wi('.wi-step span').isHidden());
    assert.ok(await wi('#wi_name').evaluate(el=>{
      const old = el.textContent;
      el.textContent = 'Cây gậy có cái tên rất dài '.repeat(6);
      const lines = el.clientHeight/parseFloat(getComputedStyle(el).lineHeight);
      el.textContent = old;
      return lines<2.1;
    }),'Tên dài tối đa hai dòng');
    await shot('ho-so-640-'+theme);
    await wi('.wi-nav [data-id=bai]').click();
    await shot('bai-640-'+theme);
    await wi('.wi-nav [data-id=thongso]').click();
    await shot('thong-so-640-'+theme);
    await wi('.wi-nav [data-id=anh]').click();
    assert.equal(await wi('.wi-nav [aria-current]').innerText(),'Ảnh');
    await shot('anh-640-'+theme);
    assert.ok(await wi('.wi-body').evaluate(el=>el.scrollWidth<=el.clientWidth),'Tràn ngang');
  }
  await page.setViewportSize({width:1280,height:860});
  await wi('.wi-body').evaluate(el=>{ el.scrollTop=0; });
  await shot('ho-so-1280-toi');
  await page.evaluate(()=>appTheme.set('light'));
});

test('Món lệch web có nút Đăng web trong hồ sơ, đang gõ dở thì chưa hiện', async () => {
  let web = {state:'changed',live:3000000,next:3500000,why:'Giá 3.000.000 → 3.500.000'}, sent = 0;
  const mock = async route => {
    const data = await (await route.fetch()).json();
    data.rows.find(r=>r.id===id(1)).web = web;
    await route.fulfill({json:data});
  };
  const publish = route => { sent++; web = {state:'live',live:3500000,next:3500000,why:''}; return route.fulfill({json:{message:'Đã đăng lên lccues.com'}}); };
  await page.route('**/api/warehouse',mock);
  await page.route('**/api/web/deploy',publish);
  const button = page.locator('#wi .wi-foot [data-wi=deploy]');
  try {
    await fresh(1);
    await button.waitFor();
    await shot('dang-web');
    const price = wi('[data-pr-key=dang]'), old = await price.inputValue();
    await price.fill('9m9');
    await button.waitFor({state:'detached'});
    await price.fill(old);
    await button.waitFor();
    await wi('[data-wi=go][data-id=thongso]').click();
    const joint = await wi('[name=joint]').inputValue();
    await wi('[name=joint]').fill(joint+' x');
    await button.waitFor({state:'detached'});
    await wi('[data-wi=drop]').click();
    await button.waitFor();
    answer = false;
    await button.click();
    assert.match(asked.at(-1),/^Đăng bản mới lên lccues\.com\?/);
    assert.equal(sent,0);
    answer = true;
    await button.click();
    await button.waitFor({state:'detached'});
    assert.equal(sent,1);
    assert.ok(await isOpen(),'đăng xong vẫn ở lại hồ sơ');
    assert.equal(await wi('.wi-tag').innerText(),'Trên web');
  } finally {
    answer = true;
    await page.unroute('**/api/warehouse',mock);
    await page.unroute('**/api/web/deploy',publish);
    await fresh(1);
  }
});

test('Mở bài và ghi bán đi đúng luồng sẵn có', async () => {
  await wi('[data-wi=sell]').click();
  const sale = page.locator('#sale_record');
  await sale.locator('#sr_form').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await sale.evaluate(el=>el.open),false);
  assert.ok(await isOpen(),'Đóng Ghi bán vẫn ở lại hồ sơ');
  await wi(`[data-wi=edit][data-id="${single}"]`).click();
  await page.waitForFunction(()=>location.hash==='#post/jobs');
  assert.equal(await isOpen(),false);
  assert.equal(await page.inputValue('#pe_title'),'Chuôi Mộc bán lẻ');
  // Tổng quan web dẫn về Kho, mục Cần kiểm tra.
  await page.evaluate(()=>show('web'));
  await page.locator('#web [data-web=stock]').click();
  await page.waitForFunction(()=>location.hash==='#warehouse/issues');
  assert.equal(await page.locator('[data-wh=issues]').getAttribute('aria-pressed'),'true');
  // Mở được từ trang khác khi Kho chưa tải.
  await page.goto(url+'/#home');
  await page.reload();
  await open(2);
  assert.equal(await wi('#wi_name').innerText(),'Ngọn Carbon');
  assert.deepEqual(failures,[]);
});

test('Ghi bán xong thì hồ sơ đóng và Kho tải lại', async () => {
  await page.evaluate(()=>{
    window.saleOpen = saleRecord.open;
    saleRecord.open = (itemId,options) => { window.sold = {itemId,options}; };
  });
  await wi('[data-wi=sell]').click();
  await page.waitForFunction(()=>window.sold);
  const loaded = page.waitForResponse(r=>r.url().endsWith('/api/warehouse'));
  await page.evaluate(()=>{ saleRecord.open = saleOpen; sold.options.saved(); });
  await loaded;
  assert.equal(await page.evaluate(()=>sold.itemId),id(2));
  assert.equal(await isOpen(),false);
});

test('Món giữ cọc, bài vướng món đã hết và món còn trên web dù đã ẩn', async () => {
  const change = async route => {
    const data = await (await route.fetch()).json();
    const row = data.rows.find(r=>r.id===id(1));
    Object.assign(row,{held:true,price:null});
    row.missing.push('Giá');
    row.web = {state:'hidden',live:0,next:null,why:'Đã ẩn, web còn hiện'};
    row.posts.jobs.forEach(j=>{ j.active = j.blocked = true; });
    await route.fulfill({json:data});
  };
  await page.route('**/api/warehouse',change);
  await page.evaluate(()=>warehouse.reload());
  await open(1,'bai');
  assert.match(await wi('#wi_gia').innerText(),/Đang giữ cọc/);
  assert.equal(await page.locator('#wi [data-pr-key], #wi .wi-lack [data-id="Giá"]').count(),0);
  assert.match(await wi('#wi_web').innerText(),/web còn hiện/);
  assert.match(await wi('#wi_web').innerText(),/Hỏi giá/);
  assert.match(await wi('#wi_bai').innerText(),/tạm dừng/);
  assert.equal(await wi('.wi-nav [aria-current]').innerText(),'Bài đăng');
  await shot('giu-coc-1280');
  await page.unroute('**/api/warehouse',change);
  assert.deepEqual(failures,[]);
});

test('Vào thẳng Bảng giá, bấm tên món nhà, ký gửi và nhận đổi đều mở đúng hồ sơ', async () => {
  for (const [item,name,side] of [[id(1),'Chuôi Mộc','active'],['kg:'+kg,'Ký gửi mẫu','idle'],['trade:7','Cây nhận đổi','idle']]) {
    await page.goto('about:blank');
    await page.goto(url+'/#warehouse/prices');
    await page.locator('#pr_table [data-price-id]').first().waitFor();
    await page.locator('#pr_'+side).click();
    await page.locator(`#pr_table [data-price-id="${item}"]`).click();
    await wi('[data-pr-key=dang]').waitFor();
    assert.equal(await wi('#wi_name').innerText(),name);
    assert.equal(await page.locator('#pr_dialog').evaluate(el=>el.open),false);
    await page.evaluate(()=>itemPanel.close());
    assert.equal(await page.evaluate(()=>location.hash),'#warehouse/prices');
    assert.equal(await page.locator('#pr_table').isVisible(),true);
    assert.equal(await page.locator('.wh-tabs [aria-pressed=true]').innerText(),'Bảng giá');
  }
  await page.locator('.wh-tabs').getByRole('button',{name:'Sản phẩm'}).click();
  await page.locator('#wh_grid [data-item]').first().waitFor();
  assert.equal(await page.evaluate(()=>location.hash),'#warehouse');
  assert.deepEqual(failures,[]);
});

// Giữ một lệnh ghi lại giữa đường để kịp bấm chỗ khác, trả về hàm cho đi tiếp.
async function hold(path) {
  let release;
  const gate = new Promise(done=>{ release = done; });
  const stop = async route => { if (route.request().method()!=='GET') await gate; await route.continue(); };
  await page.route('**'+path,stop);
  return async () => {
    const done = page.waitForResponse(r=>r.url().endsWith(path) && r.request().method()!=='GET');
    release();
    await done;
    await page.unroute('**'+path,stop);
  };
}
async function fresh(n,section) {
  await page.evaluate(()=>{ if (document.querySelector('#wi').open) itemPanel.close(); return warehouse.reload(); });
  await open(n,section);
}
const note = async () => (await status()).find(r=>r.id===id(1)).prefs.profile?.accessories;

test('Đang lưu thì không đổi món, không đóng và không gõ chen được', async () => {
  await fresh(1,'kiemtra');
  asked.length = 0;
  await wi('[name=accessories]').fill('Bao da');
  const release = await hold('/api/web/item');
  await wi('.wi-foot [type=submit]').click();
  assert.equal(await wi('#wi_form').evaluate(el=>el.inert),true);
  await open(2);
  await wi('.wi-head [data-wi=close]').click();
  await page.keyboard.press('Escape');
  await wi('[data-wi=drop]').click();
  assert.equal(await wi('#wi_name').innerText(),'Chuôi Mộc');
  assert.match(await wi('.wi-say').innerText(),/Đang lưu/);
  assert.deepEqual(asked,[]);
  await release();
  await said('Đã lưu');
  await page.waitForFunction(()=>!document.querySelector('#wi_form').inert);
  assert.equal(await note(),'Bao da');
  assert.equal(await wi('[name=accessories]').inputValue(),'Bao da');
  await open(2);
  assert.equal(await wi('#wi_name').innerText(),'Ngọn Carbon');
});

test('Lưu lỗi thì giữ nguyên chữ và sửa tiếp được', async () => {
  await fresh(1,'kiemtra');
  await wi('[name=accessories]').fill('Giữ lại');
  const fail = route => route.fulfill({status:500,json:{error:'Máy chủ đang bận'}});
  await page.route('**/api/web/item',fail);
  await wi('.wi-foot [type=submit]').click();
  await said('Máy chủ đang bận');
  await page.unroute('**/api/web/item',fail);
  await wi('[name=accessories]').fill('Giữ lại thêm');
  await wi('.wi-foot [type=submit]').click();
  await said('Đã lưu');
  assert.equal(await note(),'Giữ lại thêm');
});

test('Đổi món hoặc đóng khi đang ẩn món, bật tắt bài thì báo đúng tên món', async () => {
  await fresh(1);
  let release = await hold('/api/web/visibility');
  await wi('[data-wi=toggle]').click();
  await open(2);
  await release();
  await said('Chuôi Mộc: Đã ẩn');
  await fresh(1);
  release = await hold('/api/post/job/active');
  await wi(`[data-wi=job][data-id="${single}"]`).click();
  await wi('.wi-head [data-wi=close]').click();
  assert.equal(await isOpen(),false);
  await release();
  await page.waitForFunction(()=>/^Chuôi Mộc: Đã (bật|tắt) bài$/.test(document.querySelector('#flash')?.textContent));
  assert.ok((await post('/api/web/item',{id:id(1),prefs:{hidden:false}})).ok());
  assert.deepEqual(failures,[]);
});

test('Bỏ thay đổi trả lại form ngay, kể cả khi Kho chưa tải được', async () => {
  await fresh(1,'thongso');
  const old = await wi('[name=joint]').inputValue(), lost = route => route.abort();
  await page.route('**/api/warehouse',lost);
  await wi('[name=joint]').fill('Gõ thử');
  await wi('[data-wi=drop]').click();
  await wi('[data-wi=sell]').waitFor();
  assert.equal(await wi('[name=joint]').inputValue(),old);
  await said('Chưa tải lại được Kho');
  await page.unroute('**/api/warehouse',lost);
  // Đóng hộp chọn thư mục mà không chọn gì: Kho không đổi, không được báo lỗi tải.
  await fresh(1,'anh');
  await wi('#wi_anh [data-wi=folder]').click();
  await page.locator('#pw_dlg #pw_q').waitFor();
  const loaded = page.waitForResponse(r=>r.url().endsWith('/api/warehouse'));
  await page.keyboard.press('Escape');
  await loaded;
  await page.waitForTimeout(300);
  assert.equal(await wi('.wi-say').innerText(),'');
});

test('Sửa ảnh chỉ bằng bàn phím: tiêu điểm ở lại, Esc nhiều lần vẫn hỏi', async () => {
  await fresh(1,'anh');
  while (await page.locator('#wi .wmark').count()) await wi('[data-wi=removeMark]').click();
  const now = () => page.evaluate(()=>{ const el = document.activeElement; return [el.dataset.wi || el.name || el.className || el.id || el.tagName,el.closest('[data-index]')?.dataset.index].join(' '); });
  const press = async (selector,key='Enter') => { await wi(selector).focus(); await page.keyboard.press(key); return now(); };
  assert.equal(await press('.wpic[data-index="2"] [data-wi=right]'),'right 3');
  await page.keyboard.press('Enter');
  assert.equal(await now(),'mark 4','Đã ở cuối thì nút phải tắt, tiêu điểm vẫn ở ảnh vừa dời');
  asked.length = 0; answer = false;
  for (let i=0; i<3; i++) await page.keyboard.press('Escape');
  assert.equal(asked.length,3);
  await page.evaluate(()=>document.activeElement.blur());
  for (let i=0; i<3; i++) await page.keyboard.press('Escape');
  assert.equal(asked.length,6);
  assert.ok(await isOpen(),'Esc không đóng thẳng khi còn chữ chưa lưu');
  answer = true;
  assert.equal(await press('.wpic[data-index="0"] [data-wi=mark]'),'markText 0');
  await page.keyboard.type('Vết ở đuôi');
  assert.equal(await press('[data-wi=locate]'),'locate 0');
  await page.keyboard.press('Enter');
  assert.equal(await now(),'wtarget 0');
  assert.notEqual(await wi('.wtarget').evaluate(el=>getComputedStyle(el).outlineStyle),'none','Phải thấy ô vị trí đang được chọn');
  assert.equal(await press('[data-wi=removeMark]'),'mark 0');
  assert.equal(await press('.wpic[data-index="0"] [name=spin]','Space'),'spin 0');
  assert.equal(await press('[data-wi=clearSpin]'),'spin 0');
  const loaded = page.waitForResponse(r=>r.url().endsWith('/api/warehouse'));
  assert.equal(await press('[data-wi=drop]'),'wi_name ');
  // Kho tải lại xong thì ô vừa chọn vẫn còn được chọn.
  await wi('.wpic[data-index="0"] [name=gridCover]').focus();
  await loaded;
  await page.waitForTimeout(200);
  assert.equal(await now(),'gridCover 0');
  await wi('#wi_kiemtra').evaluate(el=>{ el.open = true; });
  await wi('[name=accessories]').fill('Lau tay');
  await page.keyboard.press('Enter');
  await said('Đã lưu');
  await page.waitForFunction(()=>document.activeElement.name==='accessories');
  await wi('[name=accessories]').fill('Khăn lau');
  await press('.wi-foot [type=submit]');
  // Chữ "Đã lưu" của lần trước còn đó nên phải chờ tiêu điểm, lưu xong mới về tên món.
  await page.waitForFunction(()=>document.activeElement.id==='wi_name');
});

test('Quá 12 video thì báo và giữ nguyên, không cắt lặng lẽ', async () => {
  await fresh(1);
  const video = Array.from({length:13},(_,i)=>'video-drive-mau-'+String(i+1).padStart(2,'0'));
  await wi('#wi_kiemtra').evaluate(el=>{ el.open = true; });
  await wi('[name=videos]').fill(video.join('\n'));
  await wi('.wi-foot [type=submit]').click();
  await said('Tối đa 12 video');
  assert.equal(await page.evaluate(()=>document.activeElement.name),'videos');
  assert.equal(await wi('[name=videos]').inputValue(),video.join('\n'));
  await wi('[name=videos]').fill(video.slice(0,12).join('\n'));
  await wi('.wi-foot [type=submit]').click();
  await said('Đã lưu');
  assert.equal((await status()).find(r=>r.id===id(1)).prefs.videos.length,12);
});

test('Đủ 20 dấu và bộ xoay 360° lưu đúng, sai số ảnh thì báo rõ', async () => {
  assert.ok((await post('/api/web/item',{id:id(1),prefs:{excluded:[]}})).ok());
  await fresh(1,'anh');
  const profile = async () => (await status()).find(r=>r.id===id(1)).prefs.profile || {};
  const pic = n => page.locator('#wi .wpic').nth(n), had = await page.locator('#wi .wmark').count();
  for (let i=had; i<20; i++) {
    await pic(i%5).locator('[data-wi=mark]').click();
    await page.locator('#wi [name=markText]').nth(i).fill('Vết '+(i+1));
  }
  await pic(0).locator('[data-wi=mark]').click();
  await said('tối đa 20 vị trí');
  assert.equal(await page.locator('#wi .wmark').count(),20);
  for (const n of [4,2,0]) await pic(n).locator('[name=spin]').check();
  assert.match(await wi('.wi-marks b').innerText(),/3 góc · Chọn thêm 1 ảnh/);
  await wi('.wi-foot [type=submit]').click();
  await said('4 đến 72 ảnh');
  await pic(1).locator('[name=spin]').check();
  await wi('.wi-foot [type=submit]').click();
  await said('Đã lưu');
  const names = await page.evaluate(()=>warehouse.find('1'.repeat(32)).names);
  assert.deepEqual((await profile()).spin,[0,1,2,4].map(n=>names[n]),'Góc xoay theo thứ tự ảnh, không theo thứ tự bấm');
  assert.deepEqual([(await profile()).marks.length,(await profile()).marks[19].label],[20,'Vết 20']);
  await pic(1).locator('[name=skip]').check();
  assert.match(await wi('.wi-marks b').innerText(),/tạm ẩn/);
  await pic(1).locator('[name=skip]').uncheck();
  await wi('[data-wi=clearSpin]').click();
  await page.locator('#wi .wmark').nth(3).locator('[data-wi=removeMark]').click();
  await wi('.wi-foot [type=submit]').click();
  await said('Đã lưu');
  assert.deepEqual([(await profile()).spin,(await profile()).marks.length],[undefined,19]);
});

test('Bỏ thay đổi thì lấy luôn bản mới của Kho để sửa tiếp không bị trùng', async () => {
  await fresh(2,'thongso');
  await wi('[name=joint]').fill('Gõ thử');
  const {DatabaseSync} = require('node:sqlite'), sql = new DatabaseSync(process.env.LCR_DB);
  const spec = JSON.parse(sql.prepare('SELECT webSpec FROM items WHERE id=?').get(id(2)).webSpec);
  sql.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({...spec,joint:'Ren sửa ở Notion'}),id(2));
  sql.close();
  await wi('[data-wi=drop]').click();
  await page.waitForFunction(()=>document.querySelector('#wi_form [name=joint]').value==='Ren sửa ở Notion');
});

test('Khách cọc trong lúc đang gõ thông số: giữ chữ, bỏ xong thì khóa ô giá', async () => {
  const held = async route => {
    const data = await (await route.fetch()).json();
    data.rows.find(r=>r.id===id(1)).held = true;
    await route.fulfill({json:data});
  };
  await fresh(1,'thongso');
  await wi('[data-pr-key=dang]').waitFor();
  await wi('[name=joint]').fill('Gõ dở');
  await page.route('**/api/warehouse',held);
  await wi(`[data-wi=job][data-id="${single}"]`).click();
  await said('bài');
  assert.equal(await wi('[name=joint]').inputValue(),'Gõ dở');
  await wi('[data-wi=drop]').click();
  await page.waitForFunction(()=>/Đang giữ cọc/.test(document.querySelector('#wi_gia').textContent));
  assert.equal(await page.locator('#wi [data-pr-key]').count(),0);
  await page.unroute('**/api/warehouse',held);
  assert.deepEqual(failures,[]);
});

/* ---------- nút Back ---------- */
const where = () => page.evaluate(()=>[location.hash,document.querySelector('#wi').open,!!history.state?.itemPanel,tab]);
const settled = () => page.waitForTimeout(120);
const goBack = async () => { await page.evaluate(()=>history.back()); await settled(); };
// Lịch sử rõ ràng: Kênh Facebook → Kho → hồ sơ.
async function trail(n=1) {
  await page.evaluate(()=>itemPanel.close());
  await settled();
  await page.evaluate(()=>{ show('post','cal'); show('warehouse'); });
  await page.locator(`#warehouse [data-item="${id(n)}"] [data-wh=detail]`).click();
  await wi('[data-pr-key=dang]').waitFor();
  await settled();
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
}

test('Back đóng hồ sơ và ở lại Kho, Back nữa mới rời Kho', async () => {
  await trail();
  await goBack();
  assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
  // Bấm Tới không rơi vào mục trống.
  await page.evaluate(()=>history.forward());
  await settled();
  assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
  await goBack();
  assert.deepEqual(await where(),['#post/cal',false,false,'post']);
});

test('Mở hồ sơ từ màn khác thì ở nguyên màn đó, đóng hay Back đều về đúng chỗ', async () => {
  await page.evaluate(()=>{ if (document.querySelector('#wi').open) itemPanel.close(); });
  await page.evaluate(()=>show('radar'));
  await page.waitForFunction(()=>location.hash==='#radar');
  for (const leave of [()=>page.keyboard.press('Escape'),goBack]) {
    await open(1);
    await wi('#wi_name').waitFor();
    assert.deepEqual(await where(),['#radar',true,true,'radar']);
    await leave();
    await page.waitForFunction(()=>!document.querySelector('#wi').open && !history.state?.itemPanel);
    assert.deepEqual(await where(),['#radar',false,false,'radar']);
  }
  await page.evaluate(()=>show('warehouse'));
  await page.locator('#warehouse [data-item]').first().waitFor();
});

test('Đang sửa dở thì Back hỏi: ở lại giữ nguyên mọi thứ, đồng ý mới đóng', async () => {
  await trail();
  await wi('.wi-nav [data-id=thongso]').click();
  await wi('[name=joint]').fill('Gõ dở');
  answer = false;
  for (let i=1; i<=3; i++) {
    asked.length = 0;
    await goBack();
    assert.equal(asked.length,1);
    assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
    assert.equal(await wi('[name=joint]').inputValue(),'Gõ dở');
  }
  // Nhảy hẳn sang địa chỉ khác, ở lại thì trang phía sau cũng không đổi.
  asked.length = 0;
  await page.evaluate(()=>history.go(-2));
  await settled();
  assert.equal(asked.length,1);
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
  assert.ok(await page.evaluate(()=>document.querySelector('#warehouse').classList.contains('on')));
  assert.equal(await wi('[name=joint]').inputValue(),'Gõ dở');
  answer = true;
  await goBack();
  assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
});

test('Đóng bằng nút X, Esc hoặc Ghi bán xong không để lại mục lịch sử thừa', async () => {
  const ways = {
    x: () => wi('.wi-head [data-wi=close]').click(),
    esc: () => page.keyboard.press('Escape'),
    sale: async () => {
      await page.evaluate(()=>{ window.saleOpen = saleRecord.open; saleRecord.open = (_,options) => { window.sold = options; }; });
      await wi('[data-wi=sell]').click();
      await page.evaluate(()=>{ saleRecord.open = saleOpen; return sold.saved(); });
    }
  };
  for (const [name,close] of Object.entries(ways)) {
    await trail();
    await close();
    await settled();
    assert.deepEqual(await where(),['#warehouse',false,false,'warehouse'],name);
    await goBack();
    assert.deepEqual(await where(),['#post/cal',false,false,'post'],name);
  }
});

test('Chuyển món không thêm lịch sử, đóng rồi mở lại ngay vẫn đúng', async () => {
  await trail();
  const before = await page.evaluate(()=>history.length);
  for (const step of [1,1,-1]) {
    const name = await wi('#wi_name').innerText();
    await wi(`[data-wi=step][data-id="${step}"]:not(:disabled), [data-wi=step]:not(:disabled)`).click();
    await page.waitForFunction(old=>document.querySelector('#wi_name').textContent!==old,name);
  }
  assert.equal(await page.evaluate(()=>history.length),before);
  await page.evaluate(b=>{ itemPanel.close(); return itemPanel.open(b); },id(2));
  await settled();
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
  assert.equal(await wi('#wi_name').innerText(),'Ngọn Carbon');
  await goBack();
  await goBack();
  assert.deepEqual(await where(),['#post/cal',false,false,'post']);
});

test('Back đóng hộp con trước, hồ sơ sau', async () => {
  await trail();
  await wi('.wi-nav [data-id=anh]').click();
  await wi('#wi_anh [data-wi=folder]').click();
  await page.locator('#pw_dlg #pw_q').waitFor();
  await goBack();
  assert.ok(await page.locator('#pw_dlg').isHidden());
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
  await wi('[data-wi=sell]').click();
  await page.locator('#sale_record #sr_form').waitFor();
  await goBack();
  assert.equal(await page.locator('#sale_record').evaluate(el=>el.open),false);
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
  await goBack();
  assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
});

test('Mở bài và Ký gửi tới đúng trang, Back về Kho rồi về trang trước', async () => {
  const kgId = 'kg:'+kg;
  for (const [n,button,hash] of [[1,`[data-wi=edit][data-id="${single}"]`,'#post/jobs'],[0,'[data-wi=kg]','#warehouse/kg']]) {
    await trail();
    if (!n) {
      await open(kgId);
      await wi('[data-wi=kg]').waitFor();
    }
    await wi(button).click();
    await page.waitForFunction(h=>location.hash===h,hash);
    await settled();
    assert.deepEqual(await where(),[hash,false,false,n ? 'post' : 'warehouse']);
    await goBack();
    assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
    await goBack();
    assert.equal((await where())[0],'#post/cal');
  }
});

test('Mở từ Bảng giá rồi Back vẫn ở Bảng giá, tải lại trang lúc hồ sơ mở không để mục thừa', async () => {
  await page.evaluate(()=>{ show('post','cal'); show('warehouse','prices'); });
  await open(1);
  await wi('[data-pr-key=dang]').waitFor();
  await goBack();
  assert.deepEqual(await where(),['#warehouse/prices',false,false,'warehouse']);
  await open(1);
  await page.reload();
  await page.waitForFunction(()=>!history.state?.itemPanel);
  await settled();
  assert.deepEqual(await where(),['#warehouse/prices',false,false,'warehouse']);
  await goBack();
  assert.equal((await where())[0],'#post/cal');
  assert.deepEqual(failures,[]);
});

test('Trình duyệt tự đóng hộp thoại lúc còn chữ chưa lưu thì mở lại và hỏi', async () => {
  await trail();
  await wi('.wi-nav [data-id=thongso]').click();
  await wi('[name=joint]').fill('Gõ dở');
  answer = false;
  asked.length = 0;
  await page.evaluate(()=>document.querySelector('#wi').close());
  await settled();
  answer = true;
  assert.equal(asked.length,1);
  assert.deepEqual(await where(),['#warehouse',true,true,'warehouse']);
  assert.equal(await wi('[name=joint]').inputValue(),'Gõ dở');
  await page.evaluate(()=>document.querySelector('#wi').close());
  await settled();
  assert.deepEqual(await where(),['#warehouse',false,false,'warehouse']);
  assert.deepEqual(failures,[]);
});

test('Đang sửa dở thì báo còn thay đổi chưa lưu để trang không tự tải lại', async () => {
  await fresh(1,'thongso');
  assert.equal(await page.evaluate(()=>itemPanel.unsaved()),false);
  await wi('[name=joint]').fill('Gõ dở');
  assert.equal(await page.evaluate(()=>itemPanel.unsaved()),true);
  assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
  await wi('[data-wi=drop]').click();
  await page.waitForFunction(()=>!itemPanel.unsaved());
  assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),true);
});

test('Mất ổ Drive: đăng web báo tiếng Việt, vẫn ẩn được món', async () => {
  await post('/api/web/visibility',{ids:[id(1)],hidden:false});
  await fresh(1);
  fs.renameSync(root,root+'-mat');
  try {
    const failed = await post('/api/web/build',{});
    assert.equal(failed.status(),400);
    assert.match((await failed.json()).error,/^Không đọc được thư mục ảnh\./);
    await wi('[data-wi=toggle]').click();
    await said('Đã ẩn');
  } finally { fs.renameSync(root+'-mat',root); }
  await wi('[data-wi=toggle]').click();
  await said('Đã hiện lại');
});

test('Món vừa bán ở nơi khác thì không ẩn nhầm khỏi mục Đã bán', async () => {
  await fresh(2);
  const {DatabaseSync} = require('node:sqlite'), sql = new DatabaseSync(process.env.LCR_DB,{timeout:5000});
  sql.prepare("UPDATE items SET status='Đã bán' WHERE id=?").run(id(2));
  sql.close();
  await wi('[data-wi=toggle]').click();
  await page.waitForFunction(()=>!document.querySelector('#wi').open);
  assert.equal(await page.locator('#flash').innerText(),'Món này không còn trong Kho.');
  assert.equal((await status()).find(r=>r.id===id(2)).prefs.hidden,false);
  assert.deepEqual(failures,[]);
});
