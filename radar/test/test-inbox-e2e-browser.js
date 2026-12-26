'use strict';
/* Tab Khách chạy với server.js và SQLite thật, không giả /api/inbox. Tên, số và mã đều là giả. */
if(!require('./has-browser')())return;

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-inbox-e2e-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
let base,child,browser;

test.before(async()=>{
  const db=new (require('../src/db').DB)(),x=db.db;
  db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  new (require('../src/sales').SalesStore)(db,new (require('../src/drive').DriveLink)(db));
  new (require('../src/poster').PostStore)(db);
  db.upsertItems([{id:'peri',name:'Ngọn Peri thử',status:'Còn hàng',price:1800000}]);
  const now=Date.now();
  x.prepare(`INSERT INTO ppost(id,acc,itemId,gid,groupName,title,status,link,postedAt)
    VALUES(1,'ba','peri','g1','Nhóm thử','Ngọn Peri','ok','https://www.facebook.com/groups/g/posts/100',?)`).run(now-3*864e5);
  const add=x.prepare(`INSERT INTO pcmt(id,postId,author,authorId,text,buyer,verified,seenAt,facebookId) VALUES(?,1,?,?,?,1,1,?,?)`);
  add.run(1,'Khách Thử Một','1001','Cây này còn không <img src=x onerror="window.__xss=1">',now-5*3600e3,'5001');
  add.run(2,'Khách Thử Hai','1002','Giá bao nhiêu shop',now-3600e3,'5002');
  x.close();
  const socket=require('node:net').createServer().listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  child=spawn(process.execPath,['-e',"require('./server').server.once('listening',()=>process.send('ready'))"],{
    env:{...process.env,PORT:String(port)},cwd:path.join(__dirname,'..'),stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  await once(child,'message',{signal:AbortSignal.timeout(20000)});
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
});
test.after(async()=>{
  await browser?.close();
  if(child?.exitCode===null) {
    const done=once(child,'exit');child.kill('SIGKILL');await done;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});

test('Máy chủ thật: đáp, hoàn tác, dán thêm khách, hẹn, ghi bán, đã xem tin, cất', async t=>{
  const context=await browser.newContext({viewport:{width:1280,height:800},locale:'vi-VN',permissions:['clipboard-read','clipboard-write']});
  const p=await context.newPage(),errors=[],bad=[];
  p.setDefaultTimeout(8000);
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('response',r=>{if(r.url().includes('/api/inbox')&&!r.ok())bad.push(r.status()+' '+r.request().postData());});
  // Chặn mọi thứ ra ngoài; lệnh mở Facebook trả lời giả, còn lại đi thẳng tới máy chủ.
  const opened=[];
  await context.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==base)return r.abort();
    if(u.pathname==='/api/open'){opened.push(r.request().postDataJSON().url);return r.fulfill({json:{ok:true}});}
    return r.continue();
  });
  const row=key=>p.locator(`#ib_list [data-key="${key}"]`);
  const tab=name=>p.locator(`#ib_tabs [data-view=${name}]`);
  const count=(name,n)=>p.waitForFunction(([v,c])=>document.querySelector(`#ib_tabs [data-view=${v}] .n`).textContent===c,[name,String(n)]);
  const undo=async()=>{await p.locator('#undoBar.on .ub').click();};
  await p.goto(base+'/#inbox');
  await row('fb:1001').waitFor();
  await count('can',2);
  assert.equal(await p.locator('#poCnt').innerText(),'2');
  assert.deepEqual(await p.locator('#ib_list [data-key]').evaluateAll(a=>a.map(e=>e.dataset.key)),['fb:1001','fb:1002']);
  assert.match(await row('fb:1001').innerText(),/Ngọn Peri thử Còn 1m8/);
  assert.equal(await p.evaluate(()=>window.__xss),undefined);
  await row('fb:1001').locator('[data-act=toggle]').click();
  assert.match(await row('fb:1001').locator('[data-event-link]').getAttribute('href'),/posts\/100\?comment_id=5001$/);

  // Chép câu (app nhận câu đó) rồi đáp, hoàn tác.
  await row('fb:1001').locator('[data-act=copy]').click();
  await p.getByText('Đã chép câu. Gửi xong thì bấm Đã đáp.').waitFor();
  assert.match(await p.evaluate(()=>navigator.clipboard.readText()),/Ngọn Peri thử còn ạ/);
  assert.match(opened[0],/comment_id=5001$/);
  await row('fb:1001').locator('[data-act=answered]').click();
  await count('ib',1);
  await undo();
  await count('can',2);
  await row('fb:1001').locator('[data-act=answered]').click();
  await count('ib',1);

  // Acc đã mời ib, bấm Đã xem tin.
  await p.locator('[data-check=ba]').click();
  await count('ib',0);
  await undo();
  await count('ib',1);

  // Dán tin nhắn riêng kèm tên.
  await p.locator('#ib_raw').fill('Cho em hỏi còn cây không');
  await p.locator('#ib_name').fill('Người Giả');
  await p.locator('#ib_raw').press('Enter');
  const added=p.locator('#ib_list [data-key^="msg:"]');
  await added.waitFor();
  assert.match(await added.innerText(),/Người Giả/);
  const key=await added.getAttribute('data-key');
  await count('can',2);

  // Hẹn: rời Cần đáp sang Hẹn; lưu riêng ghi chú giữ nguyên giờ; bỏ hẹn thì về lại.
  await row(key).locator('[data-act=snooze]').click();
  await p.locator('#ib_pop [data-at]').nth(1).click();
  await count('hen',1);
  await tab('hen').click();
  const time=await row(key).locator('.ib-wait').innerText();
  await row(key).locator('[data-act=snooze]').click();
  await p.locator('#ib_pop [name=note]').fill('gửi thêm ảnh');
  await p.locator('#ib_pop [data-note]').click();
  await row(key).getByText('gửi thêm ảnh').waitFor();
  assert.equal(await row(key).locator('.ib-wait').innerText(),time);

  // Ghi bán khi chưa rõ món: chọn món, máy chủ tạo hồ sơ, form có sẵn mở ra.
  await row(key).locator('[data-act=sell]').click();
  await p.locator('#ib_pop [data-item=peri]').click();
  await p.locator('#sale_record[open] #sr_form').waitFor();
  assert.equal(await p.locator('#undoBar.on').count(),0,'ghi bán không có hoàn tác thì không hiện');
  await p.locator('#sr_close').click();

  // Cất: khách rời mọi tab, hoàn tác thì về.
  await tab('can').click();
  await row('fb:1002').locator('[data-act=menu]').click();
  await p.locator('#ib_pop [data-do=close]').click();
  await count('can',0);
  await undo();
  await count('can',1);

  // Dọn cả mục Đã mời ib.
  await tab('ib').click();
  await row('fb:1001').waitFor();
  await p.locator('#ib_clear').click();
  await count('ib',0);
  await undo();
  await count('ib',1);
});
