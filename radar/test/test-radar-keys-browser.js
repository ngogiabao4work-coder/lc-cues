'use strict';
if (!require('./has-browser')()) return;
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {chromium}=require('playwright-core');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-radar-keys-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
const {DB}=require('../src/db');
let base,server,browser;
test.before(async()=>{
  const db=new DB(),x=db.db,now=Date.now();
  db.saveSettings({autoStart:false,commentBg:false,postAuto:false,notionToken:'',driveRoot:'',dealerMin:4,dealerDays:7});
  db.upsertItems([['mon1','Chuôi Peri PS05'],['mon2','Chuôi Peri PS08']].map(([id,name])=>({id,name,price:7500000,status:'Còn hàng'})));
  const insert=x.prepare(`INSERT INTO posts(id,text,intent,author,authorId,akey,link,capturedAt,postedApprox,status,own,region,
    brand,model,ptype,product,price,confidence,evidence,source) VALUES(?,?,?,?,?,?,?,?,?,'',0,'HCM',?,?,'Chuôi',?,7500000,1,'[]','rule')`);
  const add=(id,intent,who,min)=>insert.run(id,(intent==='MUA'?'Cần mua chuôi Peri PS tài chính 8tr mẫu ':'Bán chuôi Mezz giá 7tr5 HCM mẫu ')+id,intent,who,who,who,'https://www.facebook.com/groups/mau/posts/'+id,now,now-min*60000,
    intent==='MUA'?'Peri':'Mezz',intent==='MUA'?'PS':'','Chuôi mẫu '+id);
  for (let i=1;i<=3;i++) add('m'+i,'MUA','khach'+i,40+i);
  for (let i=10;i<75;i++) add('b'+i,'BAN','ban'+i,50+i);
  for (let i=1;i<=5;i++) add('d'+i,'BAN','buon',200+i);   // đủ ngưỡng, tự thành Dealer
  x.close();
  const socket=require('node:net').createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  server=require('node:child_process').spawn(process.execPath,['-e',
    "require('./server').server.once('listening',()=>process.send('ok'))"],{
    cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port)},windowsHide:true,stdio:['ignore','ignore','inherit','ipc']});
  await once(server,'message',{signal:AbortSignal.timeout(20000)});
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if(server && server.exitCode===null && !server.signalCode) { const done=once(server,'exit');server.kill();await done; }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});
async function open(t,tab,height=860) {
  const ctx=await browser.newContext({viewport:{width:1280,height}});
  await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  page.setDefaultTimeout(6500);
  page.opened=[];
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.route('**/api/open',r=>{page.opened.push(r.request().postDataJSON().id);return r.fulfill({json:{ok:true}});});
  t.after(async()=>{await ctx.close();assert.deepEqual(errors,[]);});
  await page.goto(base+'/#'+tab);
  if (tab==='radar') await page.locator('#r_body tr[data-id]').first().waitFor();
  return page;
}
const cur=page=>page.evaluate(()=>curRow()?.dataset.id);
const isCur=(page,id)=>page.waitForFunction(id=>curRow()?.dataset.id===id,id);
const authors=async page=>(await page.request.get(base+'/api/authors')).json();
const post=(page,url,data)=>page.request.post(base+url,{headers:{origin:base},data});

test('Dòng bài gọn, chép câu đang sửa rồi mở bài, phím C không mở lại bài đang mở',async t=>{
  const page=await open(t,'radar'), row=page.locator('#r_body tr[data-id=m1]');
  assert.equal(await row.locator('button').count(),5);
  await row.locator('.r-draft summary').click();
  await row.locator('textarea').fill('Câu em sửa');
  await row.locator('[data-copy-match]').click();
  await page.waitForFunction(()=>document.querySelector('#flash')?.textContent.includes('đang mở bài'));
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Câu em sửa');
  assert.deepEqual(page.opened,['m1']);
  await page.locator('#pgT').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('t');
  await page.keyboard.press('c');
  await page.waitForFunction(()=>document.querySelector('#flash').textContent==='Đã chép câu');
  assert.deepEqual(page.opened,['m1','m2']);
});

test('Menu Thêm lật lên ở cuối màn, đi bằng mũi tên, Esc trả focus, chọn món thì mở hồ sơ tại chỗ',async t=>{
  const page=await open(t,'radar',520), more=page.locator('#r_body tr[data-id=m2] [data-r-menu]'), menu=page.locator('.menu');
  await more.evaluate(b=>scrollBy(0,b.getBoundingClientRect().bottom-innerHeight+10));
  await more.click();
  assert.ok(await menu.evaluate((m,b)=>m.getBoundingClientRect().bottom<=b.getBoundingClientRect().top,await more.elementHandle()));
  const at=()=>page.evaluate(()=>document.activeElement.textContent.trim());
  assert.equal(await at(),'Ghi nhớ khách');
  await page.keyboard.press('ArrowDown');
  assert.equal(await at(),'Hồ sơ khách');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(),0);
  assert.ok(await more.evaluate(b=>b===document.activeElement));
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.locator('#wi[open] .wi-body').waitFor();
  assert.equal(new URL(page.url()).hash,'#radar');
});

test('D và R chạy cả khi vừa tích ô, Z trả lại đúng bài, sửa nhãn vẫn ở dòng đang đọc',async t=>{
  const page=await open(t,'radar');
  await page.locator('#r_body tr[data-id=b11] .rsel').check();
  await page.keyboard.press('ArrowDown');
  await isCur(page,'m1');
  await page.locator('#r_body tr[data-id=b11] .rsel').uncheck();
  const saved=page.waitForResponse(base+'/api/posts/status');
  await page.keyboard.press('d');
  assert.equal((await saved).request().postDataJSON().status,'xong');
  await isCur(page,'m2');
  await page.keyboard.press('z');
  await isCur(page,'m1');
  for (let i=0;i<8;i++) await page.keyboard.press('ArrowDown');
  const id=await cur(page);
  const listed=page.waitForResponse(r=>r.url().includes('/api/posts?'));
  await page.locator(`#r_body tr[data-id=${id}] .b[data-id]`).click();
  await page.locator('.menu [data-k=BAN]').click();
  await listed;
  assert.equal(await cur(page),id);
});

test('R rồi E rồi Z bỏ đúng dấu Dealer vừa đánh, bỏ Dealer tự động thì vào White list',async t=>{
  const page=await open(t,'radar');
  await page.locator('#r_body tr[data-id=b20] .r-meta').click();
  await page.keyboard.press('r');
  await isCur(page,'b21');
  await page.keyboard.press('e');
  await page.locator('#undoBar .ut').filter({hasText:'Đã đánh dấu Dealer: ban21 · ẩn 1 bài'}).waitFor();
  await page.keyboard.press('z');
  await isCur(page,'b21');
  assert.deepEqual((await authors(page)).dealer.map(a=>a.akey),['buon']);
  assert.equal(await page.locator('#r_body tr[data-id=b20]').count(),0);
  await page.locator('#r_more').click();
  await page.locator('#r_kw').fill('mẫu d');
  await page.locator('#r_dealer').check();
  await page.locator('#r_body tr[data-id=d1]').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('e');
  await page.locator('#r_body tr[data-id=d1] .tag').waitFor({state:'detached'});
  const lists=await authors(page);
  assert.deepEqual([lists.dealer.length,lists.white[0].akey],[0,'buon']);
  await page.keyboard.press('z');
  await page.locator('#r_body tr[data-id=d1] .tag').waitFor();
  assert.match((await authors(page)).dealer[0].reason,/^Tự động/);
});

test('Tải dần 30 bài, bấm xuống liên tục không kẹt ở cuối, bài bù không kéo thanh vàng về đầu',async t=>{
  const page=await open(t,'radar'), rows=page.locator('#r_body tr[data-id]');
  await page.waitForTimeout(500);
  assert.equal(await rows.count(),30);
  assert.match(await page.innerText('#r_cnt'),/đang hiện 30/);
  for (let i=0;i<45;i++) await page.keyboard.press('ArrowDown');
  await page.waitForFunction(()=>rRows().indexOf(curRow())===44);
  assert.equal(await page.locator('#r_body tr.fresh').count(),0);
  const id=await cur(page);
  await page.keyboard.press('r');
  await page.locator(`#r_body tr[data-id=${id}]`).waitFor({state:'detached'});
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(()=>rRows().indexOf(curRow())),44);
});

test('Kho gốc đưa bài đã bỏ trở lại Radar',async t=>{
  const page=await open(t,'raw');
  await page.locator('#g_body tr').first().waitFor();
  await post(page,'/api/posts/status',{ids:['b30'],status:'xoa'});
  await page.locator('#g_st').selectOption('xoa');
  const row=page.locator('#g_body tr[data-id=b30]');
  await row.getByText('Em đã bỏ').waitFor();
  assert.match(await row.innerText(),/Luật/);
  await row.locator('[data-back]').click();
  await row.waitFor({state:'detached'});
  const {rows}=await (await page.request.get(base+'/api/posts?status=new&limit=300')).json();
  assert.ok(rows.some(r=>r.id==='b30'));
});

test('Tools giữ phần tích dở khi thêm từ khoá và khi rời màn, bỏ thay đổi được',async t=>{
  const page=await open(t,'tools'), box=page.locator('.skcat').first(), bar=page.locator('#sk_bar');
  await box.waitFor();
  assert.equal(await bar.isVisible(),false);
  await box.check();
  await page.locator('#sk_kwin').fill('từ thử né');
  await page.keyboard.press('Enter');
  await page.locator('#sk_kws button').waitFor();
  assert.equal(await box.isChecked(),true);
  const back=()=>page.waitForResponse(r=>r.url()===base+'/api/skip' && r.request().method()==='GET');
  await page.evaluate(()=>show('radar'));
  let loaded=back();
  await page.evaluate(()=>show('tools'));
  await loaded;
  assert.equal(await box.isChecked(),true);
  assert.equal(await bar.isVisible(),true);
  loaded=back();
  await bar.getByRole('button',{name:'Bỏ thay đổi'}).click();
  await loaded;
  await bar.waitFor({state:'hidden'});
  assert.equal(await box.isChecked(),false);
  assert.equal(await page.locator('#sk_kws button').count(),1);
});

test('Người đăng: chọn danh sách, hoàn tác, bấm tên mở mọi bài kể cả Dealer',async t=>{
  const page=await open(t,'who'), pick=page.locator('#w_top select[data-k=ban40]');
  await pick.selectOption('white');
  await page.locator('#w_white [data-k=ban40]').waitFor();
  await page.keyboard.press('Tab');
  await page.locator('#undoBar .ub').click();
  await page.locator('#w_white [data-k=ban40]').waitFor({state:'detached'});
  await page.locator('#w_dealer [data-who=buon]').click();
  await page.locator('#g_body tr[data-id=d1]').waitFor();
  assert.equal(await page.locator('#g_body tr').count(),5);
});

test('Đã ghi nhớ mở phần em ghim, bấm món mở hồ sơ, Đã nhắn thì Radar cũng đổi',async t=>{
  const page=await open(t,'radar');
  await page.locator('#ndOpen').click();
  await page.locator('#ndResults').getByText('Chưa ghi nhớ khách nào').waitFor();
  await page.locator('#ndFilter').selectOption('active');
  const entry=page.locator('.nd-entry[data-post=m3]');
  await entry.locator('.nd-item').first().click();
  await page.locator('#wi[open] .wi-body').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#wi[open]').waitFor({state:'detached'});
  assert.ok(await entry.isVisible());
  await entry.locator('[data-nd=sent]').click();
  await entry.locator('.nd-state').getByText('Đã nhắn').waitFor();
  await entry.locator('[data-nd=edit]').click();
  await page.locator('#ndForm').getByText('Lịch sử liên hệ · 1').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#r_body tr[data-id=m3]').waitFor({state:'detached'});
});

test('Món ký gửi không có trong Kho thì mở ở Chờ lên bài như trước',async t=>{
  const page=await open(t,'radar');
  await page.evaluate(()=>{openItem('kg:1');});
  await page.waitForFunction(()=>location.hash==='#warehouse/kg');
  assert.equal(await page.locator('#wi[open]').count(),0);
});
