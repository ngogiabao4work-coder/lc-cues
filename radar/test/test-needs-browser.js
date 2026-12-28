'use strict';
if(!require('./has-browser')())return;
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-needs-chrome-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
let base,child,browser;
test.before(async()=>{
  const socket=net.createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  const init=new (require('../src/db').DB)();
  init.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  const x=init.db;
  x.prepare(`INSERT INTO posts(id,author,authorId,akey,link,text,intent,own,status,capturedAt,region,brand,model)
    VALUES('demo','Khách thử','demo','demo','https://www.facebook.com/groups/test/posts/123','Tìm Mezz EC9 8–10 triệu','MUA',0,'',?,'HCM','Mezz','EC9')`).run(Date.now());
  x.exec("INSERT INTO items(id,name,status,price,stt) VALUES('item','Mezz EC9','Còn hàng',11500000,123)");
  x.exec("UPDATE items SET cost=7200000 WHERE id='item'");
  x.close();
  child=spawn(process.execPath,['-e',`
    const {server,db}=require('./server');
    server.once('listening',()=>process.send('ready'));
    process.on('message',v=>{
      if(v==='drop')db.db.exec("UPDATE items SET price=9500000 WHERE id='item'");
      if(v==='restore')db.db.exec("UPDATE items SET status='Còn hàng' WHERE id='item'");
      if(v==='sold')db.db.exec("UPDATE items SET status='Đã bán' WHERE id='item'");
      process.send('done');
    });
  `],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),LCR_DB:'',LCR_NO_OPEN:'1',LCR_HEADLESS:'1'},stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  await once(child,'message',{signal:AbortSignal.timeout(20000)});
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if(child?.exitCode===null){
    const exit=once(child,'exit');child.kill();await exit;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});
async function open(t,route='#radar',width=1280) {
  const p=await browser.newPage({viewport:{width,height:860},locale:'vi-VN',colorScheme:width===640?'dark':'light'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  t.after(async()=>{await p.close();assert.deepEqual(errors,[]);});
  await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==base)return r.abort();
    if(r.request().method()!=='GET'&&!['/api/needs','/api/perf/active'].includes(u.pathname))return r.abort();
    return r.continue();
  });
  p.setDefaultTimeout(10000);
  await p.goto(base+'/'+route);
  return p;
}
async function api(b,origin=base){
  return fetch(base+'/api/needs',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(b)});
}
const action=(p,k)=>p.locator('#ndDialog [data-nd="'+k+'"]').first().click();
test('Khi gõ trong Kho gốc, máy chủ nhận tín hiệu thao tác trống để lùi việc nền',async t=>{
  const p=await open(t,'#raw');
  const signal=p.waitForResponse(base+'/api/perf/active');
  await p.locator('#g_q').fill('Từ khóa riêng');
  const response=await signal;
  assert.equal(response.status(),200);
  assert.equal(response.request().postData(),'{}');
});
test('Không phục vụ thông tin liên hệ cho yêu cầu khác nguồn',async()=>{
  assert.equal((await api({action:'list'},'https://example.invalid')).status,403);
  assert.equal((await api({action:'list'})).status,200);
  assert.equal((await api({action:'close'})).status,400);
});
test('Ghi nhớ từ bài, tự điền, hẹn, xem thống kê và mở lại',async t=>{
  const p=await open(t);
  await p.locator('#r_body [data-r-menu]').click();
  await p.locator('.menu [data-m=need]').click();
  await p.locator('#ndForm').waitFor();
  assert.equal(await p.inputValue('#ndForm [name=min]'),'8.000.000');
  assert.equal(await p.inputValue('#ndForm [name=max]'),'10.000.000');
  await p.selectOption('#ndForm [name=remind]','3');
  await p.fill('#ndForm [name=note]','Màu xanh');
  await p.click('#ndForm [type=submit]');
  await p.locator('#ndDialog').waitFor({state:'hidden'});
  await p.reload();
  await p.click('#ndOpen');
  assert.equal(await p.inputValue('#ndFilter'),'pinned');
  await p.locator('.nd-star').waitFor();
  assert.match(await p.innerText('#ndResults'),/Màu xanh/);
  assert.match(await p.innerText('#ndResults'),/Nhắc/);
  assert.equal(await p.locator('#ndPage').isVisible(),false);
  await action(p,'stats');
  await p.locator('#ndBody tbody tr').waitFor();
  assert.match(await p.innerText('#ndBody tbody'),/EC9/);
});
test('Màn hình nhỏ, thêm thủ công, kiểm tra ngân sách, thoát, xóa, hiển thị văn bản an toàn',async t=>{
  const p=await open(t,'#radar',640);
  await p.click('#ndOpen');
  await action(p,'add');
  await p.fill('#ndForm [name=name]','Khách <img src=x onerror=alert(1)>');
  await p.selectOption('#ndForm [name=source]','Zalo');
  await p.fill('#ndForm [name=brand]','Predator');
  await p.fill('#ndForm [name=model]','P3');
  await p.fill('#ndForm [name=min]','8tr');
  await p.fill('#ndForm [name=max]','5tr');
  await p.click('#ndForm [type=submit]');
  await p.locator('#ndError:not([hidden])').waitFor();
  await p.fill('#ndForm [name=max]','9tr');
  await p.click('#ndForm [type=submit]');
  await p.locator('#ndDialog').waitFor({state:'hidden'});
  await p.click('#ndOpen');
  await p.fill('#ndQuery','predator');
  await p.waitForFunction(()=>document.querySelector('#ndResults')?.innerText.includes('Predator')&&document.querySelectorAll('.nd-entry').length===1);
  assert.equal(await p.locator('#ndResults img').count(),0);
  assert.ok(await p.evaluate(()=>['#ndDialog','#ndResults'].every(s=>document.querySelector(s).scrollWidth<=document.querySelector(s).clientWidth)));
  await action(p,'edit');await action(p,'remove');
  await p.locator('#ndDialog').waitFor({state:'hidden'});
  assert.equal((await (await api({action:'list',q:'Predator'})).json()).total,0);
});
test('Giảm giá mở từ Trang chủ, xem một lần, số khách trong Bảng giá và loại hàng đã bán',async t=>{
  child.send('drop');await once(child,'message',{signal:AbortSignal.timeout(3000)});
  const p=await open(t,'#home');
  await p.click('[data-home=needDrop]');
  await p.locator('.nd-fit .nd-A').waitFor();
  await action(p,'seen');
  await p.locator('#ndResults .nd-empty').waitFor();
  await p.keyboard.press('Escape');
  await p.locator('[data-home=needDrop]').waitFor({state:'detached'});
  await p.goto(base+'/#warehouse/prices');await p.click('#pr_idle');
  const btn=p.locator('#pr_table [data-nd-item="item"]');
  await btn.waitFor();
  assert.match(await btn.textContent(),/1 khách/);
  await btn.click();
  await p.locator('#ndDialog .nd-entry').waitFor();
  assert.match(await p.innerText('#ndResults'),/Khách thử/);
  child.send('sold');await once(child,'message',{signal:AbortSignal.timeout(3000)});
  assert.deepEqual(await (await fetch(base+'/api/needs/counts')).json(),{});
});

test('Vốn che khi chuyển tab và lãi đổi theo giá đang nhập',async t=>{
  child.send('restore');
  await once(child,'message',{signal:AbortSignal.timeout(3000)});
  // Địa chỉ đã lưu từ lúc bảng giá còn ở Đăng bài.
  const p=await open(t,'#post/prices');
  assert.equal(new URL(p.url()).hash,'#warehouse/prices');
  assert.equal(await p.locator('#warehouse.on #prices').isVisible(),true);
  const info=p.locator('#pr_table [data-pr-margin]').first();
  await info.waitFor({state:'attached'});
  assert.equal(await info.innerText(),'');
  await p.click('#pr_cost');
  await p.waitForFunction(()=>document.querySelector('[data-pr-margin]')?.textContent.includes('7.200.000'));
  await p.fill('#pr_table [data-pr-key=dang]','8m2');
  assert.match(await info.innerText(),/1.000.000/);
  await p.getByRole('button',{name:'Sản phẩm',exact:true}).click();
  await p.waitForURL('**/#warehouse');
  assert.equal(await p.locator('#wh_prices').isVisible(),false);
  assert.equal(await info.textContent(),'');
  await p.getByRole('button',{name:'Bảng giá',exact:true}).click();
  await p.waitForURL('**/#warehouse/prices');
  assert.equal(await p.inputValue('#pr_table [data-pr-key=dang]'),'8m2');
  await p.click('#pr_cost');
  await p.waitForFunction(()=>document.querySelector('[data-pr-margin]')?.textContent.includes('1.000.000'));
  await p.click('#nav [data-t=home]');
  assert.equal(await info.textContent(),'');
});

test('Mở Bảng giá từ Trang chủ, lọc theo mã và xem món thiếu ảnh trên màn hình hẹp',async t=>{
  const p=await open(t,'#home',640);
  await p.locator('#nav [data-t=warehouse]').click();
  await p.locator('[data-wh=prices]').click();
  await p.waitForURL('**/#warehouse/prices');
  const card=p.locator('#pr_table [data-pr-row="item"]');
  await card.waitFor();
  assert.match(await card.innerText(),/Mezz EC9/);
  assert.equal(await card.locator('.pr-blank').count(),1);
  await p.fill('#pr_find','không có');
  assert.equal(await p.locator('#pr_table [data-pr-row]').count(),0);
  await p.fill('#pr_find','123');
  assert.match(await card.innerText(),/123/);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const res=await fetch(base+'/api/stock/import',{method:'POST',headers:{Origin:'https://example.invalid'},body:'{}'});
  assert.equal(res.status,403);
});
