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
    insert.run(id,'Chuôi Peri PS05',intent,'Tác giả',id,'https://example.invalid/'+id,Date.now(),Date.now(),region);
  }
  for(const k of ['a','b','c']) db.setAuthor(k,'dealer');
  const put=x.prepare("INSERT INTO comments (id,postId,cAuthor,akey,text,kind,capturedAt) VALUES(?,?,?,?,?,'MUA',?)");
  for(const k of ['a','b','c']) put.run('d'+k,'busy','Dealer',k,'còn k ạ',Date.now());
  put.run('first','sell','Mẫu','client','xin giá ạ',Date.now());
  put.run('second','busy','Mẫu','client','ib',Date.now());
  put.run('anon','sell','Ẩn danh','anon:x','ib e lấy',Date.now());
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
test('Khớp hàng, HCM, huy hiệu và liên kết đúng món trong Chờ lên bài',async t=>{
  const page=await open(t,'radar');
  await page.locator('#r_hcm').click();
  const filter=page.locator('#r_int [data-i=MATCH]');
  await filter.click();
  await page.locator('#r_body [data-stock=item]').first().waitFor();
  assert.equal(await filter.locator('.n').textContent(),'2');
  assert.equal(await page.locator('#r_body tr[data-id]').count(),2);
  assert.equal(await page.locator('#r_int [data-n=MUA]').textContent(),'1');
  assert.equal(await page.locator('#rdCnt').textContent(),'1');
  const read=await page.request.get(base+'/api/posts?match=1&status=all');
  assert.equal((await read.json()).byIntent.MATCH,2);
  await page.locator('#r_body [data-act=xong]').first().click();
  await page.waitForFunction(()=>document.querySelector('#r_int [data-n=MATCH]').textContent==='1');
  assert.match(await page.locator('#r_cnt').innerText(),/1 bài đã nhắn/);
  await page.keyboard.press('z');
  await page.waitForFunction(()=>document.querySelector('#r_int [data-n=MATCH]').textContent==='2');
  await page.locator('#r_body [data-stock=item]').first().click();
  await page.locator('#pw_list [data-match-stock=item]:focus').waitFor();
  assert.equal(new URL(page.url()).hash,'#post/wait');
});
test('Bình luận · Dealer, E và Z, bài chỉ còn Dealer, Shift+R, sắp xếp và Điều khiển',async t=>{
  const page=await open(t,'cmt');
  const buyer=page.locator('#c_body [data-cid=second]');
  const head=page.locator('tr.cgrp[data-grp=busy]');
  await buyer.waitFor();
  assert.equal(await page.locator('#nav [data-t=cmt] .cnt').count(),0);
  assert.equal(await page.locator('#c_kind [data-n=MUA]').textContent(),'3');
  assert.equal(await page.locator('#c_sort .on').getAttribute('data-sort'),'prio');
  assert.match(await head.innerText(),/4 người hỏi \(3 Dealer\)/);
  assert.match(await head.innerText(),/Chuôi · Peri PS/);
  await buyer.locator('.c-question').click();
  await page.keyboard.press('e');
  await head.getByText('chỉ có Dealer hỏi',{exact:false}).waitFor();
  assert.equal(await page.locator('#c_body [data-k=client]').count(),0);
  await page.keyboard.press('z');
  await buyer.waitFor();
  assert.equal(await page.locator('#c_body [data-k=client]').count(),2);
  await buyer.locator('[data-ca=tho]').click();
  await head.getByText('chỉ có Dealer hỏi',{exact:false}).waitFor();
  await page.locator('#undoBar .ub').click();
  await buyer.waitFor();
  await page.locator('[data-cid=anon] [data-ca=tho]').click();
  await page.getByText('Không đánh dấu được người ẩn danh',{exact:true}).waitFor();
  await page.locator('#c_dealer').check();
  await page.locator('[data-cid=da]').waitFor();
  assert.equal(await page.locator('#c_body tr[data-cid]').count(),6);
  await page.locator('#c_dealer').uncheck();
  await page.locator('[data-cid=da]').waitFor({state:'detached'});
  await buyer.locator('.c-question').click();
  await page.keyboard.press('Shift+r');
  await head.waitFor({state:'detached'});
  await page.keyboard.press('z');
  await head.waitFor();
  await page.click('#c_sort [data-sort=new]');
  await page.reload();
  await page.locator('#c_sort [data-sort=new].on').waitFor();
  await page.locator('#nav [data-t=ctl]').click();
  await page.locator('#ctl_commentCoverage').waitFor();
  assert.match(await page.locator('#ctl_commentCoverage').innerText(),/Độ trễ trung vị.*Độ phủ/);
});

test('Người đăng giữ ngưỡng đang nhập khi làm mới và chặn lưu ô trống',async t=>{
  const page=await open(t,'who');
  const min=page.locator('#w_dealerMin'), days=page.locator('#w_dealerDays');
  await page.waitForFunction(()=>document.querySelector('#w_dealerDays').value);
  const before=await min.inputValue();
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
  const clean=page.locator('#s_cleanDays'), match=page.locator('#s_matchDays');
  const save=page.getByRole('button',{name:'Lưu cài đặt',exact:true});
  const url=base+'/api/settings';
  const write=data=>page.request.post(url,{headers:{origin:base},data});
  await page.waitForFunction(()=>document.querySelector('#s_cleanDays').value);
  await clean.fill('21');
  await page.evaluate(()=>loadSet());
  assert.equal(await clean.inputValue(),'21');
  assert.ok((await write({matchDays:11})).ok());
  const response=page.waitForResponse(r=>r.url()===url&&r.request().method()==='POST');
  await save.click();
  const saved=await response;
  assert.deepEqual(saved.request().postDataJSON(),{cleanDays:'21'});
  assert.equal((await saved.json()).matchDays,11);
  await page.waitForFunction(()=>document.querySelector('#s_matchDays').value==='11');
  await match.fill('');
  await save.click();
  assert.equal(await match.evaluate(el=>el===document.activeElement&&!el.validity.valid),true);
  for(const invalid of [{matchDays:''},{commentDays:15},{commentPerHour:0},{junkDays:null},{ownAuthors:true}]) {
    assert.equal((await write({cleanDays:0,...invalid})).status(),400);
  }
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#s_matchDays').value==='11');
  assert.equal(await clean.inputValue(),'21');
});

test('Cây sản phẩm giữ nháp khi làm mới và khi máy chủ từ chối JSON',async t=>{
  const page=await open(t,'set');
  const tree=page.locator('#tx details').first(), name=tree.locator('.b-name');
  const raw=page.locator('#dict');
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
