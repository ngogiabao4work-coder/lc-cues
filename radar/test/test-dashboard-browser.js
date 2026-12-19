'use strict';
if (!require('./has-browser')()) return;
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const {once} = require('node:events'), {spawn} = require('node:child_process');
const net = require('node:net');
const {chromium} = require('playwright-core');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lc-dashboard-ui-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const {DB} = require('../src/db');
const {PostStore} = require('../src/poster');
const {SalesStore} = require('../src/sales');
const {Consign} = require('../src/consign');
const {seed} = require('./dashboard-fixture');
let base, child, browser;

test.before(async()=>{
  const db = new DB(), store = new PostStore(db);
  new SalesStore(db,{});
  new Consign({poster:{store}});
  seed(db);
  db.db.exec(`INSERT INTO item_entry(ref,entered) VALUES ('i:k3',date('now','localtime','-31 days')),
    ('i:k4',date('now','localtime','-30 days')),('i:2',date('now','localtime','-45 days'));
    INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery) VALUES('o:1','store','','cod',0,'shipping');`);
  db.db.exec("UPDATE ppost SET itemId='k11',text='Caption thử <b>mẫu</b>',groupName='Nhóm thử',gid='group',priceAt=1200000 WHERE id IN(2,3)");
  db.db.exec("UPDATE sales_order SET itemName='<img src=x onerror=alert(1)>' WHERE id=1");
  db.db.close();
  const socket=net.createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),
    env:{...process.env,PORT:String(port),LCR_DB:'',LCR_NO_OPEN:'1',LCR_HEADLESS:'1'},stdio:'ignore',windowsHide:true});
  for(let i=0;i<100;i++){
    if (await fetch(base+'/api/health').then(r=>r.ok).catch(()=>false)) break;
    await new Promise(r=>setTimeout(r,100));
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if (child && child.exitCode===null) {
    const exit=once(child,'exit');
    child.kill();
    await exit;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
});
async function open(t,width=1280) {
  const page=await browser.newPage({viewport:{width,height:900},locale:'vi-VN'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack));
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6000);
  await page.route('**/*',r=>{
    const req=r.request(), url=new URL(req.url());
    const preview=req.method()==='POST' && ['/api/post/groups','/api/post/fb-preview','/api/post/entry-date',
      '/api/post/order-source','/api/post/web-day'].includes(url.pathname);
    return url.origin===base && (req.method()==='GET' || preview) ? r.continue() : r.abort();
  });
  await page.addInitScript(()=>localStorage.setItem('lcr_tab','post'));
  await page.goto(base);
  await page.locator('#home.on .hm-totals').waitFor();
  return page;
}
const action=(p,a)=>p.locator('#home [data-home="'+a+'"]').first().click();
test('Bản tin mở đúng COD và hàng tồn, lưu mục tiêu tháng qua lần mở sau',async t=>{
  const p=await open(t,390);
  await action(p,'goal');
  await p.fill('#hmGoal','-500');
  await p.press('#hmGoal','Enter');
  assert.equal(await p.locator('#hmGoal').evaluate(el=>el.validity.valid),false);
  await p.fill('#hmGoal','100tr');
  await p.press('#hmGoal','Enter');
  await p.locator('.hm-goal progress').waitFor();
  const value = await p.locator('.hm-goal progress').getAttribute('value');
  assert.ok(Number(value)>0);
  await p.reload();
  await p.locator('.hm-goal progress').waitFor();
  assert.equal(await p.locator('.hm-goal progress').getAttribute('max'),'100000000');
  await p.selectOption('#hmPeriod','lastMonth');
  await p.locator('#hmPeriod').blur();
  await p.waitForFunction(()=>document.querySelector('.hm-chartTitle span').textContent.includes(' – '));
  assert.equal(await p.locator('.hm-goal progress').getAttribute('value'),value);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await action(p,'monthSales');
  await p.locator('.hm-detail').waitFor();
  await p.keyboard.press('Escape');
  await action(p,'goal');
  await action(p,'clearGoal');
  assert.equal(await p.locator('.hm-goal').count(),0);
  await action(p,'pending');
  await p.locator('#sale_finance[open] [data-index]').waitFor();
  assert.equal(await p.locator('#sf_filter').inputValue(),'pending');
  assert.equal(await p.isVisible('#sf_page'),false);
  assert.match(await p.innerText('#sf_rows'),/Chờ COD 5\.300\.000 đ · Đã nhận cọc 100\.000/);
  await p.route('**/api/sales/finance?*',r=>r.abort(),{times:1});
  await p.selectOption('#sf_filter','received');
  await p.locator('#sf_msg').getByText(/Bấm Làm mới/).waitFor();
  assert.equal(await p.locator('#sf_rows article').count(),0);
  await p.click('#sf_reload');
  await p.locator('#sf_rows article').first().waitFor();
  await p.keyboard.press('Escape');
  await action(p,'older');
  await p.locator('#stock.on [data-stock="i:k3"]').waitFor();
  assert.equal(await p.locator('#stockRows article').count(),1);
  assert.equal(await p.locator('#stockGroup').inputValue(),'own');
});

test('Trang mặc định, lọc kỳ, đổi biểu đồ, chi tiết an toàn và phím tắt cũ',async t=>{
  const p=await open(t);
  assert.equal(new URL(p.url()).hash,'#home');
  assert.equal(await p.locator('.hm-bar i').count(),7);
  assert.ok(await p.locator('.hm-bar i').last().evaluate(el=>el.offsetHeight>0));
  await action(p,'orders');
  assert.equal(await p.locator('.hm-switch [aria-pressed=true]').textContent(),'Số đơn');
  await p.locator('.hm-bar').last().click();
  await p.locator('.hm-detail').waitFor();
  assert.equal(await p.locator('.hm-detail img').count(),0);
  assert.match(await p.locator('.hm-detail').innerText(),/<img/);
  await p.keyboard.press('Alt+1');
  assert.equal(new URL(p.url()).hash,'#home');
  await p.keyboard.press('Escape');
  await p.selectOption('#hmPeriod','week');
  await p.waitForFunction(()=>document.querySelector('.hm-totals div:last-child strong').textContent==='8');
  await p.selectOption('#hmPeriod','custom');
  await p.locator('#hmDates [name=from]').fill('2001-01-01');
  await p.locator('#hmDates [name=to]').fill('2001-01-02');
  await p.locator('#hmDates button').click();
  await p.locator('.hm-empty').waitFor();
  assert.match(await p.locator('.hm-posting').innerText(),/32 lượt gửi/);
  await p.keyboard.press('Alt+1');
  await p.locator('#radar.on').waitFor();
  await p.goBack();
  await p.locator('#home.on').waitFor();
});
test('Bố cục lưu riêng, về mặc định, màn hình hẹp không tràn',async t=>{
  const p=await open(t,390);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await action(p,'layout');
  await action(p,'down');
  await p.locator('input[data-row="1"]').uncheck();
  await action(p,'save');
  await p.reload();
  await p.locator('.hm-grid').waitFor();
  assert.equal(await p.locator('.hm-grid article h2').first().textContent(),'Cần xử lý');
  assert.equal(await p.locator('.hm-sales').count(),0);
  await action(p,'layout');
  await action(p,'reset');
  await action(p,'save');
  await p.locator('.hm-sales').waitFor();
  await p.selectOption('#hmPeriod','days30');
  await p.locator('.hm-bar').nth(9).waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});
test('Mở tạo bài giữ nguyên nháp, khách hỏi, giá, lịch, hóa đơn và khớp hàng',async t=>{
  const p=await open(t);
  const back = async()=>{await p.locator('#nav [data-t=home]').click();await p.locator('#home.on').waitFor();};
  await action(p,'create');
  await p.locator('#pe_title').fill('Bài nháp');
  await back();
  await action(p,'create');
  await p.locator('#pe_title').waitFor();
  assert.equal(await p.locator('#pe_title').inputValue(),'Bài nháp');
  for(const dest of ['cal','prices','cust','kg','wait','review']) {
    await back();
    await action(p,dest);
    await p.waitForFunction(v=>location.hash.startsWith('#post/'+v),dest==='review'?'rep':dest);
  }
  await back();
  await action(p,'invoice');
  await p.locator('#web.on [data-index="3"][aria-pressed="true"]').waitFor();
  await back();
  await action(p,'match');
  await p.locator('#radar.on #r_int [data-i="MATCH"].on').waitFor();
});
test('Lỗi đọc giữ kết quả cũ, thử lại được, rời trang không đọc nền',async t=>{
  const p=await open(t);
  let requests=0;
  await p.route('**/api/home?*',r=>++requests===1?r.fulfill({status:503,body:'{}'}):r.continue());
  await action(p,'reload');
  await p.locator('#hmError').waitFor();
  assert.match(await p.locator('.hm-totals').innerText(),/8.700.000/);
  await p.locator('#hmError button').click();
  await p.locator('#hmError').waitFor({state:'hidden'});
  await p.locator('#nav [data-t=ctl]').click();
  await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(requests,2);
});

test('Hiệu quả · giữ lọc và lưu ngày thật trên máy, màn hẹp không tràn',async t=>{
  const p=await open(t,390);
  await p.goto(base+'/#post/insights');
  await p.locator('#ie_find').fill('co mau 10');
  const row=p.locator('#ie_list button').first();
  await row.click();
  await p.locator('#ie_date').fill('2025-01-01');
  await p.locator('#ie_form button').click();
  await p.getByText('Đã lưu ngày nhập trên máy.').waitFor();
  await p.locator('#ie_close').click();
  assert.equal(await p.locator('#ie_find').inputValue(),'co mau 10');
  assert.equal(await p.locator('#ie_list button').count(),1);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await row.click();
  assert.equal(await p.locator('#ie_date').inputValue(),'2025-01-01');
});

test('từ Kho vào Hiệu quả, xem các bảng so sánh và lọc tại chỗ',async t=>{
  const p=await open(t);
  let n=0;
  p.on('request',req=>{if(new URL(req.url()).pathname==='/api/post/insights')n++;});
  await action(p,'insights');
  await p.locator('#ie_list button').first().waitFor();
  await p.fill('#ie_find','co mau 11');
  await p.locator('#ie_list button').first().click();
  const captions=p.locator('[data-section=captions]');
  await captions.locator('summary').click();
  assert.match(await captions.innerText(),/Caption thử <b>mẫu<\/b>/);
  assert.equal(await p.locator('.ie-part').count(),5);
  await p.locator('[data-section=covers] summary').click();
  assert.match(await p.locator('[data-section=covers]').innerText(),/Chưa ghi nhận ảnh/);
  await p.keyboard.press('Escape');
  await p.locator('#ie_focus').selectOption('wait');
  assert.equal(n,2);
  assert.equal(await p.locator('#ie_list button').count(),1);
});

test('Nguồn đơn · xác nhận một đơn từ web, nhập lượt xem độc lập, giữ bộ lọc',async t=>{
  const p=await open(t,390);
  await p.goto(base+'/#post/insights');
  await p.locator('#ie_find').fill('co mau 10');
  await p.locator('#ie_outcomes').click();
  await p.locator('#ie_sources summary').click();
  await p.locator('[data-order="1"]').click();
  await p.locator('#ie_orders select').selectOption('web');
  await p.locator('#ie_orders form button').click();
  await p.locator('#ie_content').getByText(/1 từ web/).waitFor();
  await p.locator('#ie_web summary').click();
  await p.locator('#ie_traffic [name=views]').fill('15');
  await p.locator('#ie_traffic [name=contacts]').fill('3');
  await p.locator('#ie_traffic button').click();
  await p.locator('#ie_detail').getByText('15 · 1 ngày').waitFor();
  await p.locator('#ie_detail').getByText('3 · 1 ngày').waitFor();
  assert.equal(await p.locator('#ie_content img[src=x]').count(),0);
  assert.ok(await p.locator('#ie_detail').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.locator('#ie_close').click();
  assert.equal(await p.locator('#ie_find').inputValue(),'co mau 10');
});
