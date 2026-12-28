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
process.env.LCR_DB='';
// Chọn múi giờ đang giữa trưa để bài thử không vắt qua 0 giờ. App và trình duyệt dùng chung múi giờ này.
const gmt = new Date().getUTCHours()-12;
process.env.TZ='Etc/GMT'+(gmt<0?'':'+')+gmt;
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
  // Lượt gửi hôm kia chưa rõ kết quả: vẫn phải nhắc, không cộng vào số hôm nay.
  db.db.prepare("INSERT INTO ppost(acc,postedAt,status,link) VALUES('A',?,'khong_ro','')").run(Date.now()-2*86400000);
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
  const page=await browser.newPage({viewport:{width,height:900},locale:'vi-VN',timezoneId:process.env.TZ});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack));
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6000);
  await page.route('**/*',r=>{
    const req=r.request(), url=new URL(req.url());
    const preview=req.method()==='POST' && ['/api/post/groups','/api/post/fb-preview'].includes(url.pathname);
    return url.origin===base && (req.method()==='GET' || preview) ? r.continue() : r.abort();
  });
  await page.addInitScript(()=>localStorage.setItem('lcr_tab','post'));
  await page.goto(base);
  await page.locator('#home.on .hm-tasks').waitFor();
  return page;
}
const action=(p,a)=>p.locator('#home [data-home="'+a+'"]').first().click();
const refresh=p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const metric=(p,key)=>p.locator('.hm-metric[data-home="'+key+'"] strong');
async function pricesTab(p) {
  await p.locator('#nav [data-t=warehouse]').click();
  await p.locator('[data-wh=prices]').click();
}

test('Trạng thái gộp khi chạy ổn, có lỗi hiện cách sửa trên điện thoại',async t=>{
  const page=await open(t,1366);
  const data=await (await page.request.get(base+'/api/home?period=today')).json();
  const at=Date.now();
  Object.assign(data.systems,{notion:{configured:true,at},drive:{configured:true,at},published:at});
  data.systems.scanning=true;
  data.posting.activity.on=true;
  await page.route('**/api/home?*',route=>route.fulfill({json:data}));
  await refresh(page);
  const sources=page.locator('#hmSources');
  await sources.filter({hasText:'Mọi thứ đang chạy'}).waitFor();
  assert.equal(await sources.locator('a,button').count(),0);
  await page.setViewportSize({width:640,height:844});
  data.systems.drive.error=true;
  data.systems.notion.busy=true;
  await refresh(page);
  const drive=page.locator('.hm-task',{hasText:'Drive lỗi, kiểm tra kết nối và đồng bộ lại'});
  await drive.waitFor();
  assert.equal(await drive.locator('b').count(),0);
  assert.equal((await sources.innerText()).trim(),'Notion đang đồng bộ');
  data.systems.notion.busy=false;
  await refresh(page);
  await sources.waitFor({state:'detached'});   // đang có lỗi thì không nói mọi thứ đang chạy
  await drive.click();
  await page.locator('#ctl.on').waitFor();
  // Web đăng hỏng, có cây bị giữ lại và khách gửi yêu cầu từ website.
  data.systems.drive.error=false;
  data.systems.web={failing:at-3600000,unchecked:false};
  Object.assign(data.tasks,{webHeld:2,webRequests:3});
  await page.route('**/api/web/overview',async route=>{
    const response=await route.fetch(), body=await response.json();
    await route.fulfill({json:{...body,publishState:{fails:2,since:at-3600000,message:'Hostinger chưa xác nhận',problems:[{code:'001',name:'Cây <b>mẫu</b>',why:'ô Tên có chữ "giá thu"'}]}}});
  });
  await page.locator('#nav [data-t=home]').click();
  await refresh(page);
  await page.locator('.hm-task[data-home=web]',{hasText:'Web chưa cập nhật được từ'}).waitFor();
  assert.ok(await page.locator('#hmContent .hm-task').count()<=5);
  await page.locator('.hm-task',{hasText:'Cây chưa lên được web'}).click();
  await page.locator('#web.on #wHeld',{hasText:'Cây <b>mẫu</b>'}).waitFor();
  assert.match(await page.locator('#web').innerText(),/Hostinger chưa xác nhận/);
  await page.locator('#nav [data-t=home]').click();
  await page.locator('.hm-task',{hasText:'Yêu cầu mới từ website'}).click();
  await page.locator('#web .inbox-stats').waitFor({state:'attached'});
});
const numbers=p=>p.locator('.hm-posting .hm-account').evaluateAll(rows=>rows.map(r=>
  [...r.querySelectorAll('.hm-num')].map(n=>n.innerText.replace(/\s+/g,' ')).join(' · ')));
async function showSales(p) {
  await action(p,'sales');
  await p.locator('.hm-sales .hm-totals').waitFor();
}

test('Trang chủ tập trung vào việc cần xử lý và tiến độ đăng, doanh số chỉ hiện khi chọn',async t=>{
  const p=await open(t);
  assert.equal(new URL(p.url()).hash,'#home');
  assert.deepEqual(await p.locator('.hm-grid article h2').allTextContents(),['Cần xử lý','Hiệu quả','Mức hạn chế của Facebook']);
  assert.equal(await p.isVisible('#hmPeriod'),false);
  assert.equal(await p.locator('#hmContent [data-home="pending"], #hmContent [data-home="older"], #hmContent [data-home="insights"]').count(),0);
  assert.equal(await p.locator('#sale_finance, #po_tab_insights, #nav [data-t=stock]').count(),0);
  assert.deepEqual(await p.locator('.hm-taskList .hm-task').evaluateAll(rows=>rows.map(row=>
    [row.dataset.home,row.querySelector('b').textContent])),[['review','4'],['owed','1'],['missingPrice','2']]);
  assert.match(await p.locator('.hm-task[data-home=owed]').innerText(),/Ký gửi chưa trả chủ · 3\.200\.000/);
  assert.equal(await p.locator('.hm-posting [data-home=review]').count(),0);
  assert.deepEqual(await p.locator('.hm-metric strong').allTextContents(),['29 / 32','50%','0','2']);
  assert.equal(await p.locator('.hm-account').count(),0);
  await action(p,'posting');
  assert.deepEqual(await numbers(p),['17 / 18 lên · 0 khách hỏi','9 / 10 lên · 0 khách hỏi','3 / 4 lên · 0 khách hỏi','29 / 32 lên · 0 khách hỏi']);
  assert.match(await p.locator('.hm-posting .hm-legend').innerText(),/Đã lên 29\s*Đang chờ kết quả 3\s*Không lên 0/);
  assert.match(await p.locator('.hm-posting .hm-caption').innerText(),/^Tự đối soát: còn \d+ nhóm chờ, đang tắt tự chạy$/);
  assert.match(await p.locator('.hm-name').first().innerText(),/Mục tiêu 24\/ngày/);
  assert.doesNotMatch(await p.innerText('#hmContent'),/PRIVATE|8\.700\.000/);
  await p.keyboard.press('Escape');
  await showSales(p);
  assert.equal(await p.isVisible('#hmPeriod'),true);
  assert.match(await p.locator('.hm-totals').innerText(),/8\.700\.000/);
  assert.match(await p.locator('.hm-task[data-home=review]').innerText(),/Lượt gửi cần đối soát\s*4/);
  await p.keyboard.press('Escape');
  await action(p,'review');
  await p.locator('#po_reviewAll:text-is("Đối soát hết ngay (4)")').waitFor();
});

test('Doanh số lưu mục tiêu tháng qua lần mở sau trên màn hình hẹp',async t=>{
  const p=await open(t,640);
  await showSales(p);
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
  await showSales(p);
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
  await showSales(p);
  await action(p,'goal');
  await action(p,'clearGoal');
  assert.equal(await p.locator('.hm-goal').count(),0);
});

test('Lọc kỳ, đổi biểu đồ, chi tiết an toàn và phím tắt',async t=>{
  const p=await open(t);
  await showSales(p);
  assert.equal(await p.locator('.hm-bar i').count(),7);
  assert.ok(await p.locator('.hm-bar i').last().evaluate(el=>el.offsetHeight>0));
  await action(p,'orders');
  assert.equal(await p.locator('.hm-sales .hm-switch [aria-pressed=true]').textContent(),'Số đơn');
  await p.locator('.hm-bar').last().click();
  await p.locator('.hm-detail').waitFor();
  assert.equal(await p.locator('.hm-detail img').count(),0);
  assert.match(await p.locator('.hm-detail').innerText(),/<img/);
  await p.locator('.hm-detail [data-home=order]',{hasText:'<img'}).click();
  await p.locator('#sale_record[open] #sr_title:text-is("Đã ghi đơn #1")').waitFor();
  await p.locator('#sr_close').click();
  assert.equal(await p.locator('.hm-detail').isVisible(),true,'đóng đơn thì về danh sách');
  await p.keyboard.press('Alt+1');
  assert.equal(new URL(p.url()).hash,'#home');
  await p.keyboard.press('Escape');
  await showSales(p);
  await p.selectOption('#hmPeriod','week');
  await p.waitForFunction(()=>document.querySelector('.hm-totals div:last-child strong').textContent==='8');
  await p.selectOption('#hmPeriod','custom');
  await p.locator('#hmDates [name=from]').fill('2001-01-01');
  await p.locator('#hmDates [name=to]').fill('2001-01-02');
  await p.locator('#hmDates button').click();
  await p.locator('.hm-empty').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await metric(p,'posting').innerText(),'29 / 32');
  await p.keyboard.press('Alt+1');
  await p.locator('#radar.on #r_body .empty').waitFor();
  await p.goBack();
  await p.locator('#home.on').waitFor();
});

test('Đơn COD chờ thu mở được từng đơn, thu xong thì hết nhắc; ký gửi mở bên Kho',async t=>{
  const p=await open(t);
  const {DatabaseSync}=require('node:sqlite');
  const sql=new DatabaseSync(path.join(dir,'radar.db'));
  t.after(()=>{ sql.exec("DELETE FROM sales_payment WHERE ref='o:2'"); sql.close(); });
  assert.equal(await p.locator('.hm-task[data-home=pending]').count(),0,'không có đơn thì không hiện');
  sql.exec("INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery,receivedAt) VALUES('o:2','zalo','','cod',0,'shipping',0)");
  await refresh(p);
  const task=p.locator('.hm-tasks .hm-task[data-home=pending]');
  await task.waitFor();
  assert.equal(await task.locator('b').textContent(),'1');
  await task.click();
  const row=p.locator('#hmDialog [data-home=order]');
  await row.waitFor();
  assert.match(await row.innerText(),/Gậy mẫu 2[\s\S]*3\.400\.000[\s\S]*Đã cọc 100\.000/);
  await row.click();
  await p.locator('#sale_record[open] #sr_title:text-is("Đã ghi đơn #2")').waitFor();
  sql.exec("UPDATE sales_payment SET receivedAt=1 WHERE ref='o:2'");
  await p.locator('#sr_close').click();
  await p.keyboard.press('Escape');
  await refresh(p);
  await task.waitFor({state:'detached'});
  await p.evaluate(()=>{ window.went=[]; const go=show; window.show=(...a)=>{ went.push(a.join('/')); return go(...a); }; });
  await action(p,'owed');
  assert.deepEqual(await p.evaluate(()=>went),['warehouse/kg']);
  await p.locator('#warehouse.on').waitFor();
});

test('Giới hạn năm việc, mở danh sách đầy đủ bằng bàn phím trên màn hình hẹp',async t=>{
  const p=await open(t,640);
  await p.route('**/api/needs/summary',r=>r.fulfill({json:{due:1,care:2,new:3,drop:4}}));
  await refresh(p);
  const all=p.locator('[data-home=allTasks]');
  await all.waitFor();
  assert.equal(await p.locator('#hmContent .hm-task').count(),5);
  await all.press('Enter');
  assert.equal(await p.locator('#hmDialog .hm-task').count(),7);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.keyboard.press('Escape');
  assert.ok(await all.evaluate(el=>document.activeElement===el));
  await action(p,'buyers');
  assert.equal((await numbers(p)).at(-1),'29 / 32 lên · 0 khách hỏi');
  await p.keyboard.press('Escape');
  await showSales(p);
  await p.selectOption('#hmPeriod','days30');
  await p.locator('.hm-bar').nth(9).waitFor();
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('Tỷ lệ up: mỗi acc một dòng, cộng đủ lượt, đổi kỳ chung với Đăng bài, không lộ bài hay đường dẫn',async t=>{
  const p=await open(t), card=p.locator('article.hm-up');
  await action(p,'up');
  const rows=()=>card.locator('.hm-account').evaluateAll(list=>list.map(r=>r.innerText.replace(/\s+/g,' ')));
  assert.deepEqual(await rows(),['Tài khoản A 3 / 6 lượt 50% đã up','Tài khoản B 1 / 2 lượt 50% đã up','Tài khoản C 0 / 0 lượt – đã up','Cả 3 acc 4 / 8 lượt 50% đã up']);
  assert.match(await card.innerText(),/Lý do bỏ: Hết lượt trong ngày 2 · Acc bận 1/);
  assert.match(await card.innerText(),/Đã up 4\s*Chưa xác nhận 1\s*Bỏ lượt 3/);
  assert.equal(await card.locator('a, button').count(),0);
  await p.keyboard.press('Escape');
  await p.selectOption('#hmWindow','7');
  await metric(p,'up').filter({hasText:'56%'}).waitFor();
  await action(p,'up');
  assert.equal((await rows()).at(-1),'Cả 3 acc 5 / 9 lượt 56% đã up');
});

test('Bố cục cũ vẫn mở được cả bốn chỉ số, doanh số dùng đúng kỳ chung',async t=>{
  const p=await open(t);
  await p.evaluate(()=>localStorage.setItem('lc_home_layout_v1',JSON.stringify([
    {id:'sales',visible:true},{id:'stock',visible:true},{id:'posting',visible:false},{id:'tasks',visible:true}
  ])));
  await p.reload();
  await p.locator('.hm-tasks').waitFor();
  assert.deepEqual(await p.locator('.hm-grid article h2').allTextContents(),['Cần xử lý','Hiệu quả','Mức hạn chế của Facebook']);
  assert.equal(await p.locator('.hm-metric').count(),4);
  assert.equal(await p.locator('#hmContent [data-home=layout], #hmContent [data-home=reload]').count(),0);
  await p.selectOption('#hmWindow','30');
  await metric(p,'posting').filter({hasText:'29 / 33'}).waitFor();
  await showSales(p);
  assert.equal(await p.inputValue('#hmPeriod'),'days30');
  await p.selectOption('#hmPeriod','custom');
  await p.locator('#hmDates').waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.isVisible('#hmPeriod'),false);
  assert.equal(await p.isVisible('#hmDates'),false);
});

test('Món thiếu giá mở đúng hàng nhà, giữ nháp và chuyển sang tab có kết quả',async t=>{
  const p = await open(t);
  const prices = await (await p.request.get(base+'/api/prices')).json();
  const missing = prices.filter(r=>!r.kg && !r.dang);
  assert.equal(missing.length,2);
  prices.push({...missing[0],id:'kg:999',kg:true,name:'Ký gửi thiếu giá'});
  await p.route('**/api/prices',async route=>{
    const request = route.request();
    if (request.method()==='GET') return route.fulfill({json:prices});
    const {id,prices:values} = request.postDataJSON();
    const row = prices.find(r=>r.id===id);
    Object.assign(row,values);
    return route.fulfill({json:{...values,message:'Đã lưu giá'}});
  });
  await pricesTab(p);
  await p.locator('#pr_idle[aria-selected=true]').waitFor();
  const draft = p.locator('[data-pr-row="k2"] [data-pr-key=dang]');
  await draft.fill('3m6');
  await p.fill('#pr_find','không khớp');
  await p.locator('#nav [data-t=home]').click();
  missing[0].posting=true;
  await action(p,'missingPrice');
  await p.locator('#pr_active span:text-is("1")').waitFor();
  assert.equal(await p.locator('#pr_filter').inputValue(),'missing');
  assert.equal(await p.locator('#pr_find').inputValue(),'');
  assert.equal(await p.locator('#pr_idle span').textContent(),'1');
  assert.equal(await p.locator('#pr_drafts b').innerText(),'1 giá chưa lưu','Nháp ở tab kia vẫn được nhắc');
  const shown = p.locator('#pr_table [data-pr-row]');
  assert.equal(await shown.count(),1);
  await shown.locator('[data-pr-key=dang]').fill('2m5');
  assert.equal(await p.locator('#pr_saveAll').isVisible(),true);
  await shown.locator('[data-pr-save]').click();
  await p.locator('#pr_active[aria-selected=true]').waitFor();
  assert.equal(await shown.getAttribute('data-pr-row'),missing[0].id);
  await p.locator('#nav [data-t=home]').click();
  await pricesTab(p);
  await p.selectOption('#pr_filter','');
  assert.equal(await p.locator('#pr_filter').inputValue(),'');
  await p.locator('#pr_idle').click();
  assert.equal(await draft.inputValue(),'3m6');
});

test('Mở tạo bài giữ nguyên nháp, khách hỏi, giá, lịch, báo cáo, web và tin cần mua',async t=>{
  const p=await open(t);
  const back = async()=>{await p.locator('#nav [data-t=home]').click();await p.locator('#home.on').waitFor();};
  await action(p,'posting');
  await action(p,'create');
  await p.locator('#pe_title').fill('Bài nháp');
  await back();
  await action(p,'posting');
  await action(p,'create');
  await p.locator('#pe_title').waitFor();
  assert.equal(await p.locator('#pe_title').inputValue(),'Bài nháp');
  for(const dest of ['cal','wait','review']) {
    await back();
    if (dest==='cal' || dest==='wait') {
      await p.locator('#nav [data-t=post]').click();
      await p.locator('#po_sub [data-p="'+dest+'"]').click();
    } else {
      await action(p,dest);
    }
    const tab=dest==='review'?'rep':dest;
    await p.locator('#post.on .popane.on[data-p="'+tab+'"]').waitFor();
    assert.equal(new URL(p.url()).hash,'#post/'+tab);
  }
  await back();
  await pricesTab(p);
  await p.locator('#warehouse.on #prices').waitFor();
  assert.equal(new URL(p.url()).hash,'#warehouse/prices');
  await back();
  await p.locator('#nav [data-t=web]').click();
  await p.locator('#web.on').waitFor();
  await back();
  await p.locator('#nav [data-t=radar]').click();
  await p.locator('#r_int [data-i=MUA]').click();
  await p.locator('#radar.on #r_int [data-i="MUA"].on').waitFor();
  await p.locator('#r_body .empty').waitFor();
});

test('Thẻ Đăng bài đổi kỳ, acc nghỉ và bài sai chữ có trong Cần xử lý',async t=>{
  const p=await open(t,640);
  const card=p.locator('.hm-posting');
  await p.selectOption('#hmWindow','7');
  await p.locator('[data-home=posting] strong:text-is("29 / 33")').waitFor();
  await action(p,'posting');
  assert.equal((await numbers(p)).at(-1),'29 / 33 lên · 0 khách hỏi');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await p.keyboard.press('Escape');
  assert.equal(await p.inputValue('#hmWindow'),'7');
  const data=await (await p.request.get(base+'/api/home?period=today&posting=7')).json();
  const until=new Date(); until.setDate(until.getDate()+1); until.setHours(9,40,0,0);
  data.posting.accounts[1].pausedUntil=until.getTime();
  Object.assign(data.tasks,{paused:1,fix:2});
  await p.route('**/api/home?*',route=>route.fulfill({json:data}));
  await refresh(p);
  await p.locator('.hm-task[data-home=fix]').waitFor();
  await action(p,'posting');
  await card.getByText(/^Đang nghỉ tới 09:40 \d+\/\d+$/).waitFor();
  await p.keyboard.press('Escape');
  await action(p,'fix');
  await p.getByText('Không còn bài nào cần sửa chữ.',{exact:true}).waitFor();
  assert.equal(new URL(p.url()).hash,'#post/rep');
  assert.equal(await p.locator('#po_fix').isVisible(),false);
  await p.locator('#nav [data-t=home]').click();
  await action(p,'paused');
  await p.locator('#po_accs').waitFor();
  assert.equal(new URL(p.url()).hash,'#post/cal');
});

test('Acc đang nghỉ không ghi Bình thường, acc quét bị cảnh báo có trong Cần xử lý',async t=>{
  const p=await open(t), card=acc=>p.locator('.hm-limit[data-acc='+acc+']');
  const data=await (await p.request.get(base+'/api/home?period=today')).json(), until=Date.now()+86400000;
  const [a,b,c]=data.limits;
  Object.assign(a,{level:'ok',blocked:0,posts:12,expected:9,up:9,pausedUntil:until,byFacebook:false,why:'app tự cho nghỉ'});
  Object.assign(b,{level:'few',blocked:null,pausedUntil:until,byFacebook:true});
  Object.assign(c,{level:'heavy',blocked:80,posts:12,expected:9,up:2,pausedUntil:until,byFacebook:true});
  data.tasks.scanStopped=1;
  await p.route('**/api/home?*',route=>route.fulfill({json:data}));
  await refresh(p);
  await card('A').getByText('Đang nghỉ').waitFor();
  assert.match(await card('A').innerText(),/0% bài bị chặn, đo trước lúc nghỉ/);
  assert.match(await card('B').innerText(),/Facebook đang hạn chế/);
  assert.match(await card('C').innerText(),/Bị chặn nhiều/);
  assert.doesNotMatch(await p.locator('.hm-limits').innerText(),/Bình thường|Chưa đủ số/);
  await p.locator('.hm-task',{hasText:'Acc quét dừng vì cảnh báo'}).click();
  await p.locator('#ctl.on').waitFor();
});

test('Trang chủ không tải dữ liệu Đăng bài, vẫn mở được hồ sơ món, Giá và Ghi bán',async t=>{
  const p=await open(t), calls=[];
  p.on('request',r=>calls.push(new URL(r.url()).pathname));
  await p.clock.install();
  await p.reload();
  await p.locator('.hm-tasks').waitFor();
  const count=path=>calls.filter(x=>x===path).length;
  for (let i=0;i<40 && !count('/api/post/badges');i++) { await p.clock.runFor(1000); await p.waitForTimeout(50); }
  const first=count('/api/post/badges');
  assert.ok(first>=1);
  await p.waitForTimeout(200);
  await p.clock.runFor(24000);
  await p.waitForTimeout(200);
  assert.ok(count('/api/post/badges')>first,'giữ nhịp 20 giây để báo khách mới');
  assert.equal(count('/api/post/state'),0);
  assert.equal(await p.evaluate(()=>PO),null);
  await action(p,'missingPrice');
  await p.locator('#warehouse.on #pr_table [data-pr-row]').first().waitFor();
  await p.evaluate(()=>show('home'));
  await p.evaluate(()=>{ itemPanel.open('k5'); });
  await p.locator('#wi[open] #wi_name',{hasText:'Cơ mẫu 5'}).waitFor();
  assert.equal(await p.evaluate(()=>tab),'home');
  await p.evaluate(()=>{ saleRecord.open('k5'); });
  await p.locator('#sale_record[open] #sr_form').waitFor();
});

test('Trang cũ Hiệu quả mở lại Lịch đăng, không tải báo cáo đã bỏ',async t=>{
  const p=await open(t);
  let count=0;
  p.on('request',req=>{if(new URL(req.url()).pathname==='/api/post/insights')count++;});
  await p.goto(base+'/#post/insights');
  await p.locator('#post.on #pc_root.on').waitFor();
  assert.equal(new URL(p.url()).hash,'#post/cal');
  assert.equal(count,0);
});

test('Lỗi đọc giữ kết quả cũ, thử lại được, rời trang không đọc nền',async t=>{
  const p=await open(t);
  let requests=0;
  await p.route('**/api/home?*',r=>++requests===1?r.fulfill({status:503,body:'{}'}):r.continue());
  await refresh(p);
  await p.locator('#hmError').waitFor();
  assert.equal(await metric(p,'posting').innerText(),'29 / 32');
  await p.locator('#hmError button').click();
  await p.locator('#hmError').waitFor({state:'hidden'});
  await p.locator('#navMoreBtn').click();
  await p.locator('#nav [data-t=ctl]').click();
  await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(requests,2);
});

// Để cuối tệp: thêm lượt up vào dữ liệu thử và đổi cài đặt thật qua máy chủ.
test('Tỷ lệ up tự gợi ý giảm, hỏi lại rồi chỉ lưu đúng một cài đặt, đổi xong không giục tiếp',async t=>{
  const {DatabaseSync} = require('node:sqlite'), sql=new DatabaseSync(path.join(dir,'radar.db'),{timeout:5000}), now=Date.now();
  const slot=sql.prepare("INSERT INTO pup(postId,n,at,doneAt,skipNote) VALUES(2,1,?,?,'hết lượt hôm nay')");
  const act=sql.prepare("INSERT INTO pact(acc,kind,t,postId,facebookCommentId) VALUES('A','up',?,2,?)");
  for(let d=1;d<=4;d++) for(let i=0;i<20;i++) {
    const at=now-d*86400000;
    if(i<8) slot.run(at,at); else act.run(at,'9'+d+i);
  }
  sql.close();
  const settings=async()=>(await (await fetch(base+'/api/post/state')).json()).settings;
  const p=await open(t,640), advice=p.locator('.hm-up .hm-advice'), sent=[];
  await action(p,'up');
  await p.route('**/api/post/settings',r=>{ sent.push(r.request().postDataJSON()); return r.continue(); });
  const before=await settings();
  assert.equal(before.upPerDay,5);
  assert.match(await advice.innerText(),/^7 ngày qua bỏ 38% lượt up vì hết lượt trong ngày\. Giảm còn 3 lần\/ngày thì lượt up rải đều hơn\.\s+Đổi còn 3 lần\/ngày$/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  let question='';
  p.once('dialog',d=>{ question=d.message(); d.dismiss(); });
  await advice.getByRole('button').click();
  assert.match(question,/từ 5 còn 3 lần\/ngày cho mọi acc\?\s+Bài đã xếp lịch up giữ nguyên/);
  assert.deepEqual(sent,[]);
  assert.equal((await settings()).upPerDay,5);
  p.once('dialog',d=>d.accept());
  const refreshed=p.waitForResponse(r=>r.url().includes('/api/home?'));
  await advice.getByRole('button').click();
  await refreshed;
  await advice.waitFor({state:'hidden'});
  await action(p,'up');
  assert.equal(await advice.count(),0);
  assert.deepEqual(sent,[{postUpPerDay:3}]);
  const after=await settings();
  assert.ok(after.upChangedAt>=now);
  assert.deepEqual({...after,upPerDay:5,upChangedAt:0},before);
  await p.keyboard.press('Escape');
  await p.locator('#nav [data-t=post]').click();
  await p.locator('#po_mix [data-mix=perDay]').waitFor();
  assert.equal(await p.locator('#po_mix [data-mix=perDay]').inputValue(),'3');
  await p.locator('#nav [data-t=home]').click();
  // Lưu lại đúng giá trị cũ thì không tính là đổi. Long tự đổi trong Cài đặt đăng bài thì có tính.
  const post=body=>fetch(base+'/api/post/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  await post({postUpPerDay:3,postUpDays:3,postUpShare:0.6,postUpChangedAt:1});
  assert.equal((await settings()).upChangedAt,after.upChangedAt);
  await post({postUpPerDay:4});
  assert.ok((await settings()).upChangedAt>after.upChangedAt);
});
