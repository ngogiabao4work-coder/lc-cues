'use strict';
if (!require('./has-browser')()) return;

const assert=require('node:assert/strict');
const {test,before,after}=require('node:test');
const {once}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {chromium}=require('playwright-core');
const temp=fs.realpathSync(os.tmpdir()), dir=fs.mkdtempSync(path.join(temp,'lc437-ui-'));
process.env.LCR_DATA_DIR=dir;
const {DB}=require('../src/db');
const {DriveLink}=require('../src/drive');
const {ITEM,INVENTORY,CSKH}=require('./notion-sale-fixture');
const {SALES_CUTOFF}=require('../src/sale-check');
const second='a'.repeat(31)+'2', buyer='b'.repeat(32), third='a'.repeat(31)+'3';
const  stock=[
  {id:ITEM,name:'Ngọn Revo 12.4',status:'Đã bán',price:2200000,soldPrice:0,saleDate:'2026-12-09',customerIds:[]},
  {id:second,name:'Chuôi Peri PS05',status:'Đã bán',price:2900000,soldPrice:2800000,saleDate:'2026-12-09',customerIds:[buyer]},
  {id:third,name:'Ngọn thử chờ lên bài',status:'Còn hàng',price:1800000,customerIds:[]}
];
const root=path.join(dir,'drive');
let child,base,browser;

before(async()=>{
  const x = new DB();
  x.upsertItems(stock,{notion:true});
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yWioAAAAASUVORK5CYII=','base64');
  const fixtures=[['Kho','Ngọn','Ngọn Revo 12.4'],['Đã Bán','Chuôi','Chuôi Peri PS05'],['Đã Bán','Bao','Túi ảnh mã L29']];
  for(const parts of fixtures){
    const folder=path.join(root,...parts);
    fs.mkdirSync(folder,{recursive:true});
    if(parts[0]==='Kho')fs.writeFileSync(path.join(folder,'photo.png'),pixel);
    const stamp=new Date(Math.max(Date.now(),SALES_CUTOFF+2000));fs.utimesSync(folder,stamp,stamp);
  }
  x.saveSettings({driveRoot:root,saleCheckBaselineAt:SALES_CUTOFF+1,notionToken:'secret_test',
    notionDb:'1'.repeat(32), notionSource:INVENTORY,notionSyncedKey:'1'.repeat(32)+':'+INVENTORY,
    notionSyncedSource:INVENTORY,notionCustomerSource:CSKH,postAuto:false,commentBg:false,aiOn:false});
  const drive=new DriveLink(x);drive.sync();
  drive.setLink(stock[0].id,'Kho/Ngọn/Ngọn Revo 12.4');drive.setLink(stock[1].id,'Đã Bán/Chuôi/Chuôi Peri PS05');
  x.db.close();
  const socket=net.createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;await new Promise(r=>socket.close(r));base='http://127.0.0.1:'+port;
  const code=[
    "const M=require('./src/match');",
    "const {ITEM,INVENTORY,CSKH,RELATION,mockNotionSale}=require('./test/notion-sale-fixture');",
    "const stock="+JSON.stringify(stock)+";",
    "const fake=mockNotionSale();",
    "for(const row of stock){const p=fake.makeStock(row.id,INVENTORY,row.customerIds);p.properties['Trạng Thái'].select.name=row.status;p.properties['Giá Bán'].number=row.soldPrice||null;p.properties['Ngày Bán'].date=row.saleDate?{start:row.saleDate}:null;}",
    "fake.makeCustomer("+JSON.stringify(buyer)+",null,'2026-12-09','2026-12-09T00:00:00Z','Lê Minh');",
    "const {fetchNotionCustomer,notionSaleSchema,notionSellItem}=M;",
    "M.fetchNotionCustomer=(t,id,s)=>fetchNotionCustomer(t,id,s,fake.request);",
    "M.notionSaleSchema=(t,s)=>notionSaleSchema(t,s,fake.request);",
    "M.notionSellItem=(t,id,s,o)=>notionSellItem(t,id,s,o,fake.request);",
    "M.fetchNotionInventory=async()=>({sourceId:INVENTORY,customerSource:CSKH,items:stock.map(row=>{const p=fake.pages[row.id].properties;return {...row,status:p['Trạng Thái'].select.name,soldPrice:p['Giá Bán'].number,saleDate:p['Ngày Bán'].date?.start,customerIds:p[RELATION].relation.map(r=>r.id)};})});",
    "require('./server').server.on('listening',()=>process.send('ready'));"
  ].join('\n');
  child=spawn(process.execPath,['-e',code],{cwd:path.join(__dirname,'..'),windowsHide:true,
    env:{...process.env,LCR_DB:'',LCR_DATA_DIR:dir,PORT:String(port),LCR_TEST:'1',LCR_HEADLESS:'1'},
    stdio:['ignore','ignore','inherit','ipc']});
  assert.equal((await once(child,'message',{signal:AbortSignal.timeout(15000)}))[0],'ready');
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
});

after(async()=>{
  await browser?.close();
  if(child?.exitCode===null){
    const ended=once(child,'exit');
    await fetch(base+'/api/quit',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1600)}).catch(()=>{});
    await Promise.race([ended,wait(1800)]);
    if(child.exitCode===null){child.kill();await ended;}
  }
  if(path.dirname(fs.realpathSync(dir))===temp)fs.rmSync(dir,{recursive:true,force:true});
});

async function pageAt(t,width) {
  const page=await browser.newPage({viewport:{width,height:width===640?930:900},locale:'vi-VN',timezoneId:'Asia/Bangkok',
    ...(width===640?{isMobile:true,hasTouch:true}: {})});
  t.after(()=>page.close());
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post');
  await page.locator('#po_sub [data-p=wait]').click();
  await page.locator('#pw_chips [data-k=sales]').click({timeout:8000});
  await page.locator('.pw-sale-card').first().waitFor();
  return page;
}

test('chip, thẻ và nhắc trên thanh Đăng bài ở 1280px và 390px',async t=>{
  const shots=process.env.LCR_437_SCREENSHOTS;
  if(shots)fs.mkdirSync(shots,{recursive:true});
  for (const width of [1280,640]){
    const p=await pageAt(t,width);
    await p.waitForFunction(()=>document.querySelectorAll('.pw-sale-card').length===3);
    await p.evaluate(inset=>window.scrollTo(0,Math.max(0,document.querySelector('#pw_root').getBoundingClientRect().top+window.scrollY-inset)),width===640?140:78);
    const cards=p.locator('.pw-sale-card'), text=await cards.allTextContents();
    assert.equal(text.length,3);
    assert.match(text.join(' '),/Thiếu giá bán/);
    assert.match(text.join(' '),/Khách chưa có link Facebook/);
    assert.match(text.join(' '),/Thư mục đã bán chưa nối món Notion/);
    const sales = p.locator('#pw_chips [data-k=sales]');
    assert.match(await sales.innerText(),/^Thiếu thông tin bán\s+3$/);
    assert.equal(await sales.locator('.n').innerText(),'3');
    assert.equal(await sales.getAttribute('aria-pressed'),'true');
    assert.equal(await sales.locator('.n').isVisible(),true);
    assert.ok(await cards.evaluateAll(list=>list.every(el=>el.scrollWidth<=el.clientWidth+1)));
    if(shots)await p.screenshot({path:path.join(shots,'thieu-thong-tin-'+width+'.png'),animations:'disabled'});
    await p.locator('#po_sub [data-p=cal]').click();
    assert.match(await p.locator('#po_saleBtn').innerText(),/Thiếu thông tin bán · 3/);
    assert.equal(await p.locator('#po_saleBtn').isVisible(),true);
    await p.locator('#navMoreBtn').click();
    await p.locator('#nav [data-t=ctl]').click();
    await p.locator('#ctl_syncNow').waitFor();
    assert.match(await p.locator('#ctl_saleWarn').innerText(),/3 món đã bán thiếu thông tin/);
    await p.locator('#ctl_saleOpen').click();
    await p.locator('.pw-sale-card').first().waitFor();
    assert.equal(new URL(p.url()).hash,'#post/wait');
  }
});

test('Bỏ qua giữ đúng lý do và con trỏ của từng món khi kho làm mới', async t => {
  const page = await pageAt(t, 640);
  const card = page.locator('.pw-sale-card').filter({ hasText: 'Ngọn Revo 12.4' });
  const other = page.locator('.pw-sale-card').filter({ hasText: 'Chuôi Peri PS05' });
  await card.locator('[data-sale-skip]').click();
  const note = card.locator('[name=note]');
  await note.fill('Đã trả');
  await note.evaluate(input => input.setSelectionRange(2, 2));
  let refreshed = false;
  await page.route('**/api/post/waiting*', async route => {
    const response = await route.fetch({ url: base + '/api/post/waiting' });
    const data = await response.json();
    data.scannedAt = (data.scannedAt || 0) + 123;
    refreshed = true;
    await route.fulfill({ response, json: data });
  });
  const previous = await card.elementHandle();
  await page.evaluate(() => window.pwLoad());
  assert.ok(refreshed);
  await page.waitForFunction(old => !old.isConnected, previous, {timeout: 6000});
  assert.equal(await note.isVisible(), true);
  assert.equal(await note.inputValue(), 'Đã trả');
  assert.equal(await note.evaluate(input => input === document.activeElement && input.selectionStart === 2), true);
  assert.equal(await other.locator('[name=note]').isVisible(), false);
  await card.locator('.pw-skip [type=button]').click();
  assert.equal(await note.isVisible(), false);
});

test('chọn khách đang nối để bổ sung, bỏ qua có lý do và kiểm lại chạy nền', async t=>{
  const page=await pageAt(t,1280);
  await page.locator('.pw-sale-card').filter({hasText:'Chuôi Peri PS05'}).getByRole('button',{name:'Bổ sung'}).click();
  const sale=page.locator('#pw_rm');
  assert.equal(await sale.locator('[name=price]').inputValue(),'2800000');
  await sale.locator('[name=customerId]').selectOption(buyer);
  assert.equal(await sale.locator('[name=buyer]').inputValue(),'Lê Minh');
  await sale.locator('[name=facebookLink]').fill('https://m.facebook.com/le.minh.123?mibextid=1');
  page.once('dialog',d=>d.accept());
  await sale.getByRole('button',{name:'Lưu bổ sung'}).click();
  await sale.getByText('Đã nối khách',{exact:false}).waitFor();
  await sale.getByRole('button',{name:'Xong'}).click();
  const outstanding=page.locator('.pw-sale-card').filter({hasText:'Ngọn Revo 12.4'});
  await outstanding.getByRole('button',{name:'Bỏ qua',exact:true}).click();
  await outstanding.locator('input').fill('Trả chủ');
  await outstanding.getByRole('button',{name:'Xác nhận bỏ qua'}).click();
  await outstanding.waitFor({state:'detached'});
  await page.locator('#pw_saleScan').click();
  const refreshed=await fetch(base+'/api/sales/check').then(r=>r.json());
  assert.equal(refreshed.count,1);
  assert.equal(refreshed.folders.length,1);
  await page.locator('.pw-sale-card').filter({hasText:'Túi ảnh mã L29'}).getByRole('button',{name:'Nối món',exact:true}).click();
  const modal=page.locator('#pw_dlg');
  await modal.getByRole('textbox',{name:'Tìm tên món'}).fill('Ngọn thử chờ');
  await modal.getByRole('button',{name:'Ngọn thử chờ lên bài'}).click();
  await modal.waitFor({state:'hidden'});
  const result=await fetch(base+'/api/sales/check').then(r=>r.json());
  assert.equal(result.folders.length,0);
});
