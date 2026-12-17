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
