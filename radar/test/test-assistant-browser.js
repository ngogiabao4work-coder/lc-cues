'use strict';
if (!require('./has-browser')()) return;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {chromium} = require('playwright-core');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lcr-ask-chrome-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
process.env.LCR_DB = '';
let child,base,browser;

test.before(async()=>{
  const db = new (require('../src/db').DB)(), x = db.db;
  db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  new (require('../src/sales').SalesStore)(db,new (require('../src/drive').DriveLink)(db));
  const now = Date.now();
  x.exec("INSERT INTO items(id,name,status,stt,cost) VALUES ('a','Mezz EC9','Đã bán',11,4000000),('b','Peri PS05','Còn hàng',12,3000000)");
  x.exec("INSERT INTO item_entry VALUES('i:b','2024-02-10')");
  x.prepare("INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(1,'PRIVATE_BUYER','won',?,?)").run(now,now);
  x.prepare("INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(1,1,'a','Mezz EC9',6000000,500000,?)").run(now);
  x.exec("INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery,deposit) VALUES('o:1','zalo','PRIVATE_LINK','cod',0,'shipping',500000)");
  for (let i=1;i<=14;i++) {
    x.prepare("INSERT INTO items(id,name,status,stt) VALUES(?,?,'Còn hàng',?)").run('p'+i,'Mẫu thử '+i,100+i);
  }
  x.close();
  const listener = require('node:net').createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port = listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  base = 'http://127.0.0.1:'+port;
  // Đồng hồ máy chủ (cả luồng phụ trả lời câu hỏi) đứng ở đúng lúc ghi đơn mẫu,
  // "tháng này" không được sang tháng khác khi bộ test chạy qua nửa đêm.
  const clock = "data:text/javascript,import{mock}from'node:test';mock.timers.enable({apis:['Date'],now:"+now+"})";
  child = spawn(process.execPath,['--import',clock,'-e', "require('./server').server.once('listening',()=>process.send('ready'))"],{
    cwd:path.join(__dirname,'..'),windowsHide:true,stdio:['ignore','ignore','inherit','ipc'],
    env:{...process.env,PORT:String(port),LCR_NO_OPEN:'1',LCR_HEADLESS:'1'}
  });
  await once(child,'message',{signal:AbortSignal.timeout(30000)});
  browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if (child?.exitCode===null) {
    const done = once(child,'exit');
    child.kill();
    await done;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});

function call(body,origin=base) {
  return fetch(base+'/api/needs',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
}

async function open(t,width=1280) {
  const page = await browser.newPage({viewport:{width,height:820},locale:'vi-VN',colorScheme:width===390?'dark':'light'});
  const errors = [], external = [], actions = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  t.after(async()=>{
    await page.close();
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
  });
  await page.route('**/*',route=>{
    const request = route.request(), url = new URL(request.url());
    if (url.origin!==base) { external.push(url.origin); return route.abort(); }
    if (request.method()==='POST') {
      if (url.pathname==='/api/needs') actions.push(request.postDataJSON().action);
      else if (url.pathname!=='/api/perf/active') return route.abort();
    }
    return route.continue();
  });
  await page.goto(base+'/#home');
  await page.click('#askOpen');
  await page.locator('#askInput').waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'askInput');
  assert.ok(!actions.includes('ask'));
  assert.ok(await page.locator('#askForm button').evaluate(b=>getComputedStyle(b).whiteSpace==='nowrap'));
  return page;
}

async function ask(page,question) {
  await page.fill('#askInput',question);
  await page.press('#askInput','Enter');
  return page.locator('#askAnswer h3').innerText();
}

test('Chỉ nhận câu hỏi từ Radar, không ghi nhớ câu hỏi hay trả thông tin liên hệ',async()=>{
  const body = {action:'ask',question:'Đơn #1'};
  assert.equal((await call(body,'https://example.invalid')).status,403);
  const response = await call(body);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(await response.text(),/PRIVATE|contact|customer/);
  assert.equal((await call({...body,question:'x'.repeat(241)})).status,400);
});

test('Hỏi từ Trang chủ, mở đơn, tra cứu COD và tồn kho, phân trang và đóng bằng Esc',async t=>{
  const p = await open(t);
  await p.getByRole('button',{name:'Hãng nào lãi nhất tháng này?'}).click();
  assert.match(await p.innerText('#askAnswer h3'),/Mezz.*2\.000\.000/);
  await p.click('#askAnswer [data-order]');
  await p.waitForFunction(()=>document.querySelector('#sr_title').innerText.includes('#1'));
  await p.click('#sr_close');
  assert.match(await ask(p,'COD còn bao nhiêu tiền?'),/5\.500\.000/);
  assert.equal(await p.locator('#askAnswer [data-ledger]').count(),0);
  assert.equal(await p.locator('#askAnswer [data-order="1"]').count(),1);
  assert.doesNotMatch(await p.innerText('#askAnswer'),/PRIVATE/);
  assert.match(await ask(p,'Cây nào tồn lâu nhất?'),/Peri PS05/);
  assert.equal(await p.locator('#askAnswer [data-item]').count(),0);
  const oldest=p.locator('#askAnswer article').first();
  assert.match(await oldest.innerText(),/Peri PS05/);
  assert.match(await oldest.innerText(),/2024/);
  await p.click('[data-offset="12"]');
  await p.locator('#askAnswer .ask-page span').getByText('13–15 / 15').waitFor();
  assert.equal(await p.locator('#askAnswer article').count(),3);
  await p.keyboard.press('Escape');
  await p.locator('#askDialog').waitFor({state:'hidden'});
  await p.click('#askOpen');
  assert.equal(await p.inputValue('#askInput'),'');
  assert.equal(await p.innerText('#askAnswer'),'');
});

test('Màn hình hẹp, mở đúng nhu cầu, thoát, chữ an toàn và chỉ hỏi khi gửi',async t=>{
  const customer = {name:'Khách <img src=x>',brand:'Mezz',model:'EC9',source:'Zalo',note:'PRIVATE_NOTE'};
  const saved = await call({...customer,action:'save'});
  assert.equal(saved.status,200);
  const p = await open(t,390);
  assert.match(await ask(p,'ai dang tim mezz ec9'),/1 khách/);
  assert.ok(await p.locator('#askDialog').evaluate(d=>d.scrollWidth<=d.clientWidth));
  assert.equal(await p.locator('#askAnswer img').count(),0);
  assert.doesNotMatch(await p.innerText('#askAnswer'),/PRIVATE_NOTE/);
  await p.click('#askAnswer [data-need]');
  assert.equal(await p.inputValue('#ndForm [name=name]'),customer.name);
  await p.click('#ndDialog [data-nd=close]');
  assert.match(await ask(p,'Thời tiết?'),/làm rõ/);
  assert.equal(await p.locator('#askExamples').evaluate(e=>e.open),true);
  await p.fill('#askInput','Còn nợ chủ bao nhiêu?');
  assert.equal(await p.innerText('#askAnswer'),'');
});
