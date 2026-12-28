'use strict';
if (!require('./has-browser')()) return;
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {chromium}=require('playwright-core');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-radar-ui-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
const {DB}=require('../src/db');
let base,server,browser;
test.before(async()=>{
  const db=new DB(),x=db.db;
  db.saveSettings({autoStart:false,commentBg:false,postAuto:false,notionToken:'',driveRoot:''});
  db.upsertItems([{id:'item',name:'Chuôi Peri PS05',price:7500000,status:'Còn hàng'}]);
  const insert=x.prepare(`INSERT INTO posts(id,text,intent,author,akey,link,capturedAt,postedApprox,status,own,region,
    brand,model,ptype,product,price,confidence,evidence) VALUES(?,?,?,?,?,?,?,?,'',0,?,'Peri','PS','Chuôi','Chuôi Peri PS05',7500000,1,'[]')`);
  for(const [id,intent,region] of [['buy','MUA','HCM'],['unknown','MUA',''],['sell','BAN','HCM'],['busy','BAN','HCM']]) {
    const posted = Date.now() - ({buy:26*3600e3,unknown:1800000,sell:360000,busy:60000})[id];
    const message = 'Chuôi Peri PS05' + (id === 'sell' ? ' còn hàng'.repeat(40) : '');
    insert.run(id,message,intent,'Tác giả',id,'https://example.invalid/'+id,Date.now(),posted,region);
  }
  x.close();
  const socket=require('node:net').createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  server=require('node:child_process').spawn(process.execPath,['-e',
    "require('./server').server.once('listening',()=>process.send('ok'))"],{
    cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port)},windowsHide:true,
    stdio:['ignore','ignore','inherit','ipc']});
  await once(server,'message',{signal:AbortSignal.timeout(20000)});
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if(server && server.exitCode===null && !server.signalCode) {
    const done=once(server,'exit');server.kill();await done;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});
async function open(t,tab) {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  page.setDefaultTimeout(6500);
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await page.goto(base+'/#'+tab);
  return page;
}
test('Radar · chỉ Tổng, Mua, Bán. Khớp trước, HCM, 1 ngày, Đã nhắn, hoàn tác và mở đúng món',async t=>{
  const page=await open(t,'radar');
  const rows=page.locator('#r_body tr[data-id]');
  const ids=()=>rows.evaluateAll(all=>all.map(row=>row.dataset.id));
  const waitCount=n=>page.waitForFunction(n=>document.querySelectorAll('#r_body tr[data-id]').length===n,n);
  await waitCount(4);
  assert.equal(await page.locator('#nav [data-t=cmt], #cmt, #ctl_commentCoverage').count(),0);
  assert.deepEqual(await page.locator('#r_int [data-i]').evaluateAll(all=>all.map(b=>b.dataset.i)),['','MUA','BAN']);
  assert.deepEqual(await page.locator('#r_days option').allTextContents(),['3 ngày','1 ngày']);
  assert.deepEqual(await ids(),['unknown','buy','busy','sell']);
  await page.locator('#r_days').selectOption('1');
  await waitCount(3);
  assert.deepEqual(await ids(),['unknown','busy','sell']);
  await page.locator('#r_days').selectOption('3');
  await waitCount(4);
  await page.locator('#r_hcm').click();
  await waitCount(3);
  assert.deepEqual(await ids(),['buy','busy','sell']);
  assert.equal(await page.locator('#r_int [data-n=MUA]').textContent(),'1');
  await page.locator('#r_int [data-i=MUA]').click();
  await waitCount(1);
  assert.equal(await page.locator('#r_int [data-n=BAN]').textContent(),'2');
  const contacted=async()=> (await (await page.request.get(base+'/api/posts?match=1&status=all')).json()).contacted;
  await page.locator('#r_body [data-act=xong]').click();
  await page.locator('#r_body .empty').waitFor();
  assert.equal(await contacted(),1);
  await page.keyboard.press('z');
  await waitCount(1);
  assert.equal(await contacted(),0);
  await page.locator('#r_body [data-stock=item]').click();
  // Hồ sơ món mở đè lên Radar, phím tắt của Radar không chạy ở phía sau.
  await page.locator('#wi[open] .wi-body').waitFor();
  await page.keyboard.press('r');
  await page.keyboard.press('Escape');
  await page.locator('#wi[open]').waitFor({state:'detached'});
  assert.equal(new URL(page.url()).hash,'#radar');
  assert.equal(await rows.count(),1);
});

test('Radar · thu bộ lọc vẫn thấy điều kiện đang áp dụng và dùng được bàn phím',async t=>{
  const page=await open(t,'radar');
  const options=page.locator('#r_options'), more=page.locator('#r_more');
  assert.equal(await options.isVisible(),false);
  await more.click();
  await page.locator('#r_sort [data-s=prio]').click();
  await page.locator('#r_nohn').check();
  await page.locator('#r_dealer').check();
  await page.keyboard.press('Escape');
  assert.equal(await more.getAttribute('aria-expanded'),'false');
  assert.equal(await more.evaluate(b=>b===document.activeElement),true);
  assert.equal(await more.innerText(),'Bộ lọc · 3');
  await page.locator('#r_cnt').filter({hasText:/Ưu tiên HCM.*Hiện cả Dealer.*Ẩn bài Hà Nội/}).waitFor();
  await page.reload();
  await page.locator('#r_cnt').filter({hasText:/Ưu tiên HCM.*Ẩn bài Hà Nội/}).waitFor();
  assert.equal(await more.innerText(),'Bộ lọc · 2');
  await more.click();
  assert.equal(await page.locator('#r_sort [data-s=prio]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#r_nohn').isChecked(),true);
  assert.equal(await page.locator('#r_dealer').isChecked(),false);
});

test('Radar · một lần bỏ lọc khi trống, chỉ tải lại một lần và giữ thứ tự ưu tiên',async t=>{
  const page=await open(t,'radar');
  await page.locator('#r_more').click();
  await page.locator('#r_sort [data-s=prio]').click();
  await page.locator('#r_nohn').check();
  await page.locator('#r_hcm').click();
  await page.locator('#r_int [data-i=BAN]').click();
  await page.locator('#r_days').selectOption('1');
  await page.locator('#r_kw').fill('mẫu không tồn tại');
  const reset=page.locator('[data-r-reset]');
  await reset.waitFor();
  assert.equal(await page.locator('#r_all').isVisible(),false);
  const calls=[];
  page.on('request',request=>{
    if (new URL(request.url()).pathname==='/api/posts') calls.push(request.url());
  });
  await reset.click();
  await page.waitForFunction(()=>document.querySelectorAll('#r_body tr[data-id]').length===4);
  assert.equal(calls.length,1);
  assert.equal(await page.locator('#r_kw').inputValue(),'');
  assert.equal(await page.locator('#r_days').inputValue(),'3');
  assert.equal(await page.locator('#r_sort [data-s=prio]').getAttribute('aria-pressed'),'true');
  await page.reload();
  await page.waitForFunction(()=>document.querySelectorAll('#r_body tr[data-id]').length===4);
  assert.equal(await page.locator('#r_nohn').isChecked(),false);
});

test('Radar · vạch Cũ còn đúng sau nhiều lần làm mới xen bài khớp',async t=>{
  const page=await open(t,'radar');
  const data=await (await page.request.get(base+'/api/posts?prioritizeMatches=1&status=new')).json();
  const oldTime=Date.now()-26*3600e3;
  const old={...data.rows.find(row=>row.id==='sell'),id:'old',postedApprox:oldTime,capturedAt:oldTime};
  await page.route('**/api/posts?*',route=>route.fulfill({json:{
    ...data,total:data.total+1,rows:[...data.rows,old]
  }}));
  for (let i=0;i<2;i++) {
    await page.evaluate(()=>radarLive());
    const divider=page.locator('#r_body tr.rsep');
    assert.equal(await divider.count(),1);
    assert.equal(await divider.evaluate(tr=>tr.nextElementSibling.dataset.id),'old');
    assert.match(await divider.textContent(),/Cũ hơn 24 giờ · 1 bài/);
  }
});

test('Radar · bài mới đưa thanh vàng lên đầu, không mất nội dung đang gõ, T mở đúng bài và R có thể hoàn tác',async t=>{
  const page=await open(t,'radar');
  const current=page.locator('#r_body tr.cur');
  const field=page.locator('#r_body tr[data-id=buy] textarea');
  const opened=[];
  await page.route('**/api/open',async route=>{
    opened.push(route.request().postDataJSON().id);
    await route.fulfill({json:{ok:true}});
  });
  await page.locator('#r_body tr[data-id=buy] summary').click();
  assert.match(await field.inputValue(),/Chuôi Peri PS05, giá 7m5/);
  await field.fill('Đang soạn');
  await page.keyboard.type(' rt');
  const posts=await (await page.request.get(base+'/api/posts?prioritizeMatches=1&status=new')).json();
  const fresh={...posts.rows[0],id:'fresh',link:'https://example.invalid/fresh'};
  let refreshes=0;
  await page.route('**/api/posts?*',route=>{
    refreshes++;
    return route.fulfill({json:{...posts,total:posts.total+1,rows:[fresh,...posts.rows]}});
  });
  await page.evaluate(()=>radarLive());
  assert.equal(refreshes,0);
  assert.equal(await field.inputValue(),'Đang soạn rt');
  await page.locator('#r_body tr[data-id=sell] .r-full summary').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await current.getAttribute('data-id'),'buy');
  const previousOpen=page.waitForResponse(base+'/api/open');
  await page.keyboard.press('t');
  await previousOpen;
  assert.deepEqual(opened,['buy']);
  await page.evaluate(()=>radarLive());
  assert.equal(await current.getAttribute('data-id'),'fresh');
  assert.equal(await field.inputValue(),'Đang soạn rt');
  assert.ok(await field.isVisible());
  assert.equal(await page.locator('#r_body .r-full[open]').count(),1);
  assert.deepEqual(opened,['buy']);
  const nextOpen=page.waitForResponse(base+'/api/open');
  await page.keyboard.press('t');
  await nextOpen;
  assert.deepEqual(opened,['buy','fresh']);
  await page.unroute('**/api/posts?*');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await current.getAttribute('data-id'),'buy');
  const saved=page.waitForResponse(base+'/api/posts/status');
  await page.keyboard.press('r');
  assert.equal((await saved).request().postDataJSON().status,'xoa');
  await page.locator('#r_body tr[data-id=buy]').waitFor({state:'detached'});
  await page.keyboard.press('z');
  await page.locator('#r_body tr[data-id=buy]').waitFor();
});
test('Người đăng giữ ngưỡng đang nhập khi làm mới và chặn lưu ô trống',async t=>{
  const page=await open(t,'who');
  const min=page.locator('#w_dealerMin'), days=page.locator('#w_dealerDays');
  await page.waitForFunction(()=>document.querySelector('#w_dealerDays').value);
  const before=await min.inputValue();
  await page.locator('#who details > summary').click();
  await min.fill('32');
  await page.evaluate(()=>loadWho());
  assert.equal(await min.inputValue(),'32');
  await min.fill('');
  await page.locator('#who .btn.pri').click();
  assert.equal(await min.evaluate(el=>el.validity.valueMissing),true);
  const invalid=await page.request.post(base+'/api/settings',{headers:{origin:base},data:{dealerMin:0}});
  assert.equal(invalid.status(),400);
  assert.equal((await (await page.request.get(base+'/api/authors')).json()).dealerMin,Number(before));
  await min.fill('32');
  await days.fill('6');
  await page.locator('#who .btn.pri').click();
  await page.waitForFunction(()=>document.querySelector('#w_msg').textContent.includes('Đã lưu'));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#w_dealerMin').value==='32');
  assert.equal(await days.inputValue(),'6');
});

test('Cài đặt giữ nháp, chỉ ghi phần đã sửa và giữ thay đổi từ cửa sổ khác',async t=>{
  const page=await open(t,'set');
  const clean=page.locator('#s_cleanDays'), junk=page.locator('#s_junkDays');
  const save=page.getByRole('button',{name:'Lưu cài đặt',exact:true});
  const url=base+'/api/settings';
  const write=data=>page.request.post(url,{headers:{origin:base},data});
  await page.waitForFunction(()=>document.querySelector('#s_cleanDays').value);
  const advanced=page.locator('#setAdvanced > summary');
  assert.equal(await clean.isVisible(),false);
  await advanced.click();
  await clean.fill('21');
  await page.evaluate(()=>loadSet());
  assert.equal(await clean.inputValue(),'21');
  assert.ok((await write({junkDays:11})).ok());
  const response=page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST');
  await save.click();
  const saved=await response;
  assert.deepEqual(saved.request().postDataJSON(),{cleanDays:'21'});
  assert.equal((await saved.json()).junkDays,11);
  await page.waitForFunction(()=>document.querySelector('#s_junkDays').value==='11');
  await junk.fill('');
  await advanced.click();
  assert.equal(await junk.isVisible(),false);
  await save.click();
  assert.equal(await junk.evaluate(el=>el===document.activeElement&&!el.validity.valid),true);
  for(const invalid of [{junkDays:''},{commentDays:15},{commentPerHour:0},{junkDays:null},{ownAuthors:true}]) {
    assert.equal((await write({cleanDays:0,...invalid})).status(),400);
  }
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#s_junkDays').value==='11');
  assert.equal(await clean.inputValue(),'21');
});

test('Cây sản phẩm giữ nháp khi làm mới và khi máy chủ từ chối JSON',async t=>{
  const page=await open(t,'set');
  const tree=page.locator('#tx details').first(), name=tree.locator('.b-name');
  const raw=page.locator('#dict');
  await page.locator('#setProducts > summary').click();
  await tree.locator('summary').click();
  await name.fill('Hãng đang chỉnh');
  await page.evaluate(()=>loadSet());
  assert.equal(await name.inputValue(),'Hãng đang chỉnh');
  await page.locator('details:has(> #dict) > summary').click();
  const draft=JSON.parse(await raw.inputValue());
  assert.equal(draft.brands[0].name,'Hãng đang chỉnh');
  draft.brands[0].aliases='sai cấu trúc';
  await raw.fill(JSON.stringify(draft));
  await page.getByRole('button',{name:'Lưu JSON'}).click();
  await page.waitForFunction(()=>document.querySelector('#dictMsg').textContent.includes('Chưa lưu'));
  await page.evaluate(()=>loadSet());
  assert.equal(await raw.inputValue(),JSON.stringify(draft));
  page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Dùng lại cây đang sửa'}).click();
  assert.equal(await name.inputValue(),'Hãng đang chỉnh');
  assert.ok(Array.isArray(JSON.parse(await raw.inputValue()).brands[0].aliases));
});

test('Thị trường giữ mã báo cáo cũ và mở đủ ba nhóm trong từng phạm vi',async t=>{
  const page=await open(t,'home');
  await page.evaluate(()=>localStorage.setItem('lcr_mk_sub',JSON.stringify({khach:'cay',tong:'model'})));
  await page.goto(base+'/#mkt');
  await page.reload();
  const groups=page.locator('#mk_tabs button'), reports=page.locator('#mk_view');
  const selected=()=>page.locator('#mkt .mkp:not([hidden])').getAttribute('data-k');
  await page.locator('#mk_tabs button.on').waitFor();
  assert.equal(await groups.count(),3);
  assert.equal(await selected(),'cay');
  assert.equal(await reports.inputValue(),'cay');
  await reports.selectOption('xh');
  assert.equal(await selected(),'xh');
  await groups.nth(0).click();
  assert.equal(await reports.isVisible(),false);
  await groups.nth(1).click();
  assert.equal(await selected(),'xh');
  await page.locator('#mk_zone [data-z=tong]').click();
  assert.equal(await groups.count(),3);
  assert.equal(await selected(),'model');
  await reports.selectOption('hang');
  await groups.nth(2).click();
  assert.equal(await selected(),'nguoi');
  await page.reload();
  await page.locator('#mk_tabs button.on').waitFor();
  assert.equal(await selected(),'nguoi');
  await page.locator('#mk_zone [data-z=khach]').click();
  assert.equal(await selected(),'xh');
  await page.evaluate(()=>localStorage.setItem('lcr_mk_sub','{"khach":"__proto__","tong":42}'));
  await page.reload();
  await page.locator('#mk_tabs button.on').waitFor();
  assert.equal(await selected(),'tq');
});

test('Cài đặt chỉ tải từng phần khi mở và nút Lưu trong nhóm chỉ gửi phần đã sửa',async t=>{
  const page=await open(t,'home');
  const seen=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if (['/api/accuracy','/api/dict','/api/taxonomy/meta','/api/groups','/api/groups/suggest'].includes(path))
      seen.push(path);
  });
  await page.locator('#navMoreBtn').click();
  await page.locator('#nav [data-t=set]').click();
  await page.waitForFunction(()=>document.querySelector('#s_junkDays').value);
  assert.deepEqual(seen,[]);
  const own=page.locator('#s_ownAuthors');
  await own.fill('Tên mẫu chưa lưu');
  await page.locator('#setAdvanced > summary').click();
  await page.locator('#acc:not(:empty)').waitFor();
  assert.deepEqual(seen,['/api/accuracy']);
  const threshold=page.locator('#s_dupThreshold');
  await threshold.press('Home');
  const saved=page.waitForRequest(r=>r.method()==='POST' && r.url().endsWith('/api/settings'));
  await page.locator('#setAdvanced').getByRole('button',{name:'Lưu',exact:true}).click();
  assert.deepEqual((await saved).postDataJSON(),{dupThreshold:'0.3'});
  await page.locator('#setMsg').filter({hasText:'Còn thay đổi chưa lưu'}).waitFor();
  assert.equal(await own.inputValue(),'Tên mẫu chưa lưu');
  await page.locator('#nav [data-t=grp]').click();
  assert.equal(seen.includes('/api/groups'),false);
  await page.locator('#setGroups > summary').click();
  await page.locator('#gSug:not(:empty)').waitFor();
  assert.ok(seen.includes('/api/groups') && seen.includes('/api/groups/suggest'));
  assert.equal(seen.includes('/api/dict'),false);
});
