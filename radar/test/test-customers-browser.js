'use strict';
if(!require('./has-browser')())return;

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-profiles-browser-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
let base,child,browser;

test.before(async()=>{
  const db=new (require('../src/db').DB)(),x=db.db;
  db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  new (require('../src/sales').SalesStore)(db,new (require('../src/drive').DriveLink)(db));
  new (require('../src/poster').PostStore)(db);
  const now=Date.now();
  x.exec(`INSERT INTO posts(id,author,authorId,akey,text,link,intent,own,capturedAt,groupName,product)
      VALUES('p1','Khách thử','demo','demo','Tìm Mezz EC9 8tr','https://facebook.com/groups/mock/posts/1','MUA',0,${now},'Nhóm A','Mezz EC9'),
        ('p2','Người bán','seller','seller','Bán cây','https://facebook.com/groups/mock/posts/2','BAN',0,${now},'Nhóm B','Mezz EC9');
    INSERT INTO comments(id,postId,cAuthor,cAuthorId,akey,text,kind,capturedAt)
      VALUES('c1','p2','Biệt danh','demo','demo','Xin giá <img src=x onerror=alert(1)>','MUA',${now});
    INSERT INTO ppost(id,title,groupName,link) VALUES(1,'Mezz EC9','Nhóm C','https://facebook.com/groups/mock/posts/3');
    INSERT INTO pcmt(id,postId,author,authorId,text,buyer,replied,verified,dismissedAt,seenAt,facebookId)
      VALUES(1,1,'Khách thử','demo','Còn không?',1,1,1,0,${now},'234567');
    INSERT INTO items(id,name,status,webSpec) VALUES('item','Ngọn Mezz EC9','Đã bán','{"type":"Ngọn","joint":"Uni-loc"}');
    INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(1,'','won',${now},${now});
    INSERT INTO sales_order(id,leadId,itemId,itemName,at,amount,deposit)
      VALUES(1,1,'item','Ngọn Mezz EC9',${now},8000000,0);
    INSERT INTO item_sold_local(itemId,orderId,saleDate,soldAt,price,customerName,facebookLink)
      VALUES('item',1,'2026-01-01',${now},8000000,'Khách thử','https://www.facebook.com/demo')`);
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
    const done=once(child,'exit');child.kill();await done;
  }
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
});

async function open(t,route,width=1280) {
  const p=await browser.newPage({viewport:{width,height:800},locale:'vi-VN',colorScheme:width===640?'dark':'light'});
  p.setDefaultTimeout(9000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  t.after(async()=>{await p.close();assert.deepEqual(errors,[]);});
  await p.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==base || r.request().method()!=='GET' && !['/api/needs','/api/perf/active'].includes(u.pathname))return r.abort();
    return r.continue();
  });
  await p.goto(base+'/#'+route);
  return p;
}

test('Radar và tab Khách mở cùng hồ sơ, giữ lịch sử bình luận và đơn, văn bản an toàn',async t=>{
  const p=await open(t,'radar');
  assert.equal(await p.locator('#nav [data-t=cmt]').count(),0);
  // Câu đã đáp của khách này nằm ở mục Đã mời ib.
  const inbox=require('./inbox-fixture')();
  inbox.people=[inbox.person('fb:demo','Khách thử',{status:'ib',events:[inbox.event('pcmt:1','comment','a','Còn không?',0,'answered')]})];
  await p.route('**/api/inbox*',inbox.handle);
  for(const [route,source] of [['radar','radar'],['post/cust','publication']]) {
    await p.goto(base+'/#'+route);
    if(source==='publication')await p.click('#ib_tabs [data-view=ib]');
    if(source==='radar')await p.locator('#r_body tr:has(.b.MUA) [data-r-menu]').first().click();
    await p.click('[data-customer='+source+']');
    await p.locator('.cr-event').first().waitFor();
    const content=await p.innerText('#customerDialog');
    for(const value of ['Nhóm A','Nhóm B','Nhóm C','Đã trả lời bình luận','Ngọn Mezz EC9'])assert.ok(content.includes(value),source+' · '+value+' · '+content);
    assert.equal(await p.locator('#customerDialog img').count(),0);
    assert.equal(await p.locator('.cr-event').count(),3);
    if(source==='radar') {
      await p.click('[data-cr=order]');
      await p.waitForFunction(()=>document.getElementById('sr_title').textContent.includes('#1'));
      await p.click('#sr_close');
    }
    await p.keyboard.press('Escape');
    await p.locator('#customerDialog').waitFor({state:'hidden'});
  }
});

test('Màn hình hẹp, tự hẹn phụ kiện, sửa bản nháp, mở lại, hoàn thành và bỏ hẹn',async t=>{
  const p=await open(t,'radar',640);
  await p.click('#customerOpen');
  await p.selectOption('#customerSearch select','purchased');
  await p.fill('#customerSearch input','biet danh');
  await p.press('#customerSearch input','Enter');
  await p.click('[data-cr=profile]');
  const accessory=p.locator('[data-kind=accessory]');
  await accessory.locator('[data-cr=edit]').click();
  assert.match(await p.inputValue('#customerCare textarea'),/Uni-loc.*Ngọn Mezz EC9/);
  await p.fill('#customerCare textarea','Hỏi thử <img src=x> thôi');
  const next=new Date(Date.now()+86400000);
  const value=new Date(next.getTime()-next.getTimezoneOffset()*60000).toISOString().slice(0,16);
  await p.fill('#customerCare input',value);
  await p.click('#customerCare [type=submit]');
  await accessory.locator('[data-cr=done]').waitFor();
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.mockCopy=text;}}}));
  await accessory.locator('[data-cr=copy]').click();
  assert.equal(await p.evaluate(()=>window.mockCopy),'Hỏi thử <img src=x> thôi');
  assert.ok(await accessory.locator('[data-cr=done]').isVisible());
  assert.equal(await p.locator('#customerDialog img').count(),0);
  assert.ok(await p.evaluate(()=>['#customerDialog','#customerContent'].every(s=>document.querySelector(s).scrollWidth<=document.querySelector(s).clientWidth+1)));
  await p.reload();
  await p.click('#customerOpen');
  await p.selectOption('#customerSearch select','planned');
  await p.click('[data-cr=profile]');
  await accessory.locator('[data-cr=edit]').click();
  assert.equal(await p.inputValue('#customerCare textarea'),'Hỏi thử <img src=x> thôi');
  assert.equal(await p.inputValue('#customerCare input'),value);
  await p.click('[data-cr=back]');
  await accessory.locator('[data-cr=done]').click();
  await accessory.getByText(/Đã xong/).waitFor();
  const delivery=p.locator('[data-kind=delivery]');
  await delivery.locator('[data-cr=edit]').click();
  await p.click('#customerCare [type=submit]');
  await delivery.locator('[data-cr=cancel]').click();
  await delivery.getByText('Đặt hẹn').waitFor();
  await p.click('[data-cr=list]');
  await p.getByText(/Chưa có lịch phù hợp/).waitFor();
});

test('Từ chối truy vấn và ghi lịch từ nguồn khác',async()=>{
  for(const action of ['customers','profile','care','careDue']){
    const response=await fetch(base+'/api/needs',{method:'POST',headers:{Origin:'https://example.invalid','Content-Type':'application/json'},body:JSON.stringify({action})});
    assert.equal(response.status,403);
  }
});
