'use strict';
if(!require('./has-browser')())return;
const test=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lc-source-ui-'));
process.env.LCR_DATA_DIR=temp;
process.env.LCR_TEST='1';
process.env.LCR_DB='';
const {DB}=require('../src/db');
const {SalesStore}=require('../src/sales');
const {DriveLink}=require('../src/drive');
const {PostStore}=require('../src/poster');
const {Consign}=require('../src/consign');
const {Needs}=require('../src/needs');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
const html=read('index.html');
let browser;
test.before(async()=>{
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:4});
});

// Trình duyệt chỉ nhận HTML và mã tĩnh từ worktree. Chuyển lời gọi API
// trực tiếp đến dữ liệu thử trong bộ nhớ, không khởi động máy chủ.
async function open(t,width=1240) {
  const db=new DB(':memory:'),x=db.db,local=new DatabaseSync(':memory:');
  new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const needs=new Needs(x,local,db.cdict());
  const insert=x.prepare("INSERT INTO posts(id,author,authorId,akey,link,text,intent,own,capturedAt,brand,model,price) VALUES(?,'Người bán',?,?,?,?,'BAN',0,?,'Mezz','EC9',?)");
  for(const price of [6,8,9,10]) {
    const id='offer'+price;
    insert.run(id,id,id,'https://www.facebook.com/groups/test/posts/'+id,'Bán Mezz EC9 98% '+price+'tr <img src=x>',Date.now()-price*1000,price*1e6);
  }
  x.exec("INSERT INTO items(id,name,status,cost,soldPrice,saleDate) VALUES('i','Mezz EC9','Đã bán',8000000,10000000,'2025-12-10')");
  x.exec("INSERT INTO item_entry VALUES('i:i','2025-12-01')");
  needs.sync();
  for(let i=0;i<6;i++)needs.run('save',{name:'Khách <b>'+i,source:'Zalo',brand:'Mezz',model:'EC9',max:'10tr'});
  const p=await browser.newPage({viewport:{width,height:860},locale:'vi-VN',offline:true});
  const calls=[],errors=[];
  t.after(async()=>{await p.close();local.close();x.close();assert.deepEqual(errors,[]);});
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>route.abort());
  await p.exposeFunction('api',(path,method,body)=>{
    if(path!=='/api/needs' || method!=='POST')throw Error('Tuyến ngoài dữ liệu thử');
    calls.push(body.action);
    return needs.run(body.action,body);
  });
  const market=html.match(/<section id="mkt">[\s\S]*?<\/section>/)[0];
  await p.setContent('<button id="ndOpen">Đã ghi nhớ</button><div id="r_body"></div><div id="pr_table"></div>'+market);
  for(const name of ['needs.css','market-sourcing.css'])await p.addStyleTag({content:read(name)});
  const helpers=html.split('\n').filter(line=>/^const (?:\$ |esc |svgIco )=/.test(line)).join('\n');
  await p.addScriptTag({content:helpers+'\nwindow.mkFilter=()=>({region:"",ptype:""});'});
  for(const name of ['sale-input.js','market-sourcing.js','market2.js','needs.js'])await p.addScriptTag({content:read(name)});
  await p.evaluate(()=>market2.init());
  return {p,calls};
}

test('Săn hàng ở Đã ghi nhớ, mở thêm khách, đánh dấu rồi xem lại trên màn hình nhỏ',async t=>{
  const {p}=await open(t,640);
  await p.click('#ndOpen');
  await p.click('[data-nd=hunt]');
  const entry=p.locator('#ndDialog .ms-entry').first();
  await entry.waitFor();
  assert.match(await entry.innerText(),/Chênh 4.000.000/);
  assert.equal(await entry.locator('img').count(),0);
  assert.equal(await entry.locator('.ms-customer').count(),5);
  await entry.locator('[data-ms=more]').click();
  await entry.locator('.ms-customer').nth(5).waitFor();
  assert.ok(await p.locator('#ndDialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await entry.locator('[data-ms=seen]').click();
  await p.waitForFunction(()=>document.querySelectorAll('#ndDialog .ms-entry').length===3);
  await p.selectOption('#ndDialog [name=filter]','seen');
  await p.waitForFunction(()=>document.querySelectorAll('#ndDialog .ms-entry').length===1);
  await entry.locator('.ms-plain').first().click();
  await p.locator('#ndForm').waitFor();
  assert.match(await p.inputValue('#ndForm [name=name]'),/^Khách <b>/);
});

test('Thị trường mở bài nguồn, so giá và tính giá thu tại chỗ, đổi nhóm hiệu suất vốn',async t=>{
  const {p,calls}=await open(t);
  assert.deepEqual(calls,[]);
  await p.getByRole('button',{name:'Thu mua và vốn'}).click();
  const low=p.locator('.mkp[data-k=offers] .ms-entry').first();
  await low.waitFor();
  assert.match(await low.innerText(),/Thấp hơn 33%/);
  await low.locator('summary').click();
  assert.equal(await low.locator('a').count(),4);
  await p.selectOption('#mk_view','valuation');
  await p.click('[data-ms=quote]');
  assert.equal(await p.inputValue('[name=resale]'),'10.000.000');
  await p.fill('[name=expense]','200k');
  await p.fill('[name=profit]','1tr');
  assert.match(await p.innerText('.ms-calculator output'),/8.800.000/);
  await p.fill('[name=resale]','2mx');
  assert.match(await p.innerText('.ms-calculator output'),/Nhập đủ/);
  await p.fill('[name=resale]','1tr');
  assert.match(await p.innerText('.ms-calculator output'),/chưa đủ/);
  assert.deepEqual(calls,['offers','valuation']);
  await p.selectOption('#mk_view','capital');
  const cap=p.locator('.mkp[data-k=capital]');
  await cap.locator('.ms-entry').first().waitFor();
  assert.match(await cap.innerText(),/25%/);
  await cap.locator('[name=dimension]').selectOption('band');
  await cap.getByText('Từ 10 triệu',{exact:true}).waitFor();
});
