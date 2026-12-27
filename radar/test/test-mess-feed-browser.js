'use strict';
/* Đọc danh sách chat trên trang giả, rồi chạy trọn đường: tiện ích thật -> server.js thật -> tab Khách. Mọi tên và mã là giả. */
if(!require('./has-browser')())return;
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const page=require('./mess-page');
const EXT=path.join(__dirname,'../tien-ich-messenger'),read=f=>fs.readFileSync(path.join(EXT,f),'utf8');
const id=n=>'10000000000000'+n;

test('doc.js: tên, câu cuối, chưa đọc, của mình, giờ, emoji; bỏ nút mục lục, nháp và đang nhập',async t=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});t.after(()=>browser.close());
  const p=await browser.newPage();
  const open=async(url,html)=>{await p.unrouteAll();await p.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:html}));await p.goto(url);return p.evaluate(read('doc.js'));};
  const got=await open('https://www.facebook.com/messages/t/'+id(1)+'/',page([
    {id:id(1),name:'Khách Một',text:'Còn không shop',emoji:'😀',unread:true,time:'2 giờ'},
    {id:id(2),name:'Khách Hai',who:'Bạn',text:'dạ còn',time:'1 ngày'},
    {id:id(3),name:'Nhóm Bida',who:'Nam',text:'tối đánh không',unread:true,time:'vừa xong'},
    {id:id(4),name:'Khách Bốn',text:'Bản nháp: gửi giá'},{id:id(5),name:'Khách Năm',text:'Đang nhập...'},
    {id:id(6),name:'Khách <b>Sáu</b>',text:'Bạn ơi còn cây này không',time:'3 tuần'}]));
  const mine=async text=>(await open('https://www.facebook.com/messages/',page([{id:id(8),name:'Khách Tám',text}]))).rows.map(r=>r.mine)[0];
  for(const text of ['Bạn đã gửi một ảnh.','Bạn đã gửi 3 ảnh.','Bạn đã gửi một nhãn dán.','Bạn đã thu hồi một tin nhắn','You sent a photo.'])assert.equal(await mine(text),true,text);
  for(const text of ['Bạn đã bán cây này chưa','Bạn đã gửi hàng chưa ạ?','Shop đang nhập cây Peri về không'])assert.equal(await mine(text),false,text);
  assert.equal(await mine('Khách Tám đang nhập...'),undefined);
  assert.equal(await mine('You missed a call from Khách Tám.'),false,'khách gọi nhỡ không phải là em đã đáp');
  // Câu trùng với chữ của Facebook, và giờ nằm chung khối với câu.
  const one=async(html,url='https://www.facebook.com/messages/')=>{const g=await open(url,html);return [g.state,g.rows[0]?.text,g.rows[0]?.ago];};
  for(const text of ['2 ngày','Đã xem','now'])assert.deepEqual(await one(page([{id:id(8),name:'Khách Tám',text,time:'3 giờ'}])),['ok',text,3*3600e3]);
  const cell=body=>`<h1>Đoạn chat</h1><div role="grid"><div role="row"><a href="/messages/t/${id(8)}/"><span dir="auto">Khách Tám</span>${body}</a></div></div>`;
  assert.deepEqual(await one(cell('<span dir="auto">Còn không<span> · </span><abbr>5 phút</abbr></span>')),['ok','Còn không',5*60e3]);
  assert.deepEqual(await one(cell('<span dir="auto">Còn không · Th 2</span>')),['ok','Còn không',null]);
  assert.deepEqual(await one(cell('<div aria-label="Tin nhắn chưa đọc"><svg></svg></div><abbr>5 phút</abbr>')),['ok','(Không có chữ, mở chat để xem)',5*60e3]);
  // Có danh sách mà không đọc được thì phải báo, không được nói là trống.
  assert.equal((await one('<h1>Đoạn chat</h1><div role="grid"><div role="row"><a href="/messages/t/ten.nguoi.dung/">x</a></div></div>'))[0],'khongthay');
  assert.equal((await one('<p>Trang này hiện không có</p>','https://www.facebook.com/messages/requests/'))[0],'khongthay');
  assert.equal(got.view,'chat');assert.equal(got.state,'ok');
  assert.deepEqual(got.rows.map(r=>[r.id,r.name,r.text,r.unread,r.mine,r.ago]),[
    [id(1),'Khách Một','Còn không shop😀',true,false,2*3600e3],[id(2),'Khách Hai','Bạn: dạ còn',false,true,864e5],
    [id(3),'Nhóm Bida','Nam: tối đánh không',true,false,0],[id(6),'Khách <b>Sáu</b>','Bạn ơi còn cây này không',false,false,21*864e5]]);
  assert.equal(got.rows[0].link,'https://www.facebook.com/messages/t/'+id(1)+'/');
  const cho=await open('https://www.facebook.com/messages/requests/',page([{id:id(7),name:'Khách Lạ',text:'Bán không'}],{cho:true}));
  assert.deepEqual([cho.view,cho.rows.length],['cho',1]);
  assert.equal((await open('https://www.facebook.com/messages/requests/',page([],{cho:true}))).state,'trong');
  assert.equal((await open('https://www.facebook.com/messages/','<p>Trang khác</p>')).state,'khongthay');
  // Khuôn gửi cho Claude không được lộ chữ hay số nào.
  await open('https://www.facebook.com/messages/',page([{id:id(1),name:'Khách Một',text:'Số nhà 25 ②',unread:true}])+'<div role="row"><a href="/messages/t/khach.mot/">a</a><a href="mailto:khach.mot@thu.vn">b</a><a href="/khach%20mot">c</a></div>');
  const shape=await p.evaluate(read('khuon.js'));
  assert.match(shape,/role=row/);assert.doesNotMatch(shape,/Khách|Một|nhà|25|②|1000|khach|mot/);
});

test('tiện ích đưa tin của 1 acc vào tab Khách, mở đúng chat, trả lời thì tự xong',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-mess-e2e-')),errors=[];let child,ctx;
  t.after(async()=>{
    await ctx?.close();
    if(child?.exitCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done;}
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});
  });
  ctx=await chromium.launchPersistentContext(path.join(dir,'chrome'),{headless:false,executablePath:process.env.LCR_CHROME,viewport:{width:1280,height:800},locale:'vi-VN',
    permissions:['clipboard-read','clipboard-write'],args:['--headless=new','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',`--disable-extensions-except=${EXT}`,`--load-extension=${EXT}`]});
  const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:8000}).catch(()=>null);
  if(!sw)return t.skip('Trình duyệt này không cho nạp tiện ích bằng dòng lệnh.');
  const socket=require('node:net').createServer().listen(0,'127.0.0.1');await once(socket,'listening');
  const port=socket.address().port;await new Promise(r=>socket.close(r));
  const base='http://localhost:'+port,env={...process.env,LCR_DATA_DIR:dir,LCR_TEST:'1',LCR_NO_OPEN:'1',LCR_HEADLESS:'1',LCR_DB:'',PORT:String(port)};
  child=spawn(process.execPath,['-e',"require('./server').server.once('listening',()=>process.send('ready'))"],{env,cwd:path.join(__dirname,'..'),stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  await once(child,'message',{signal:AbortSignal.timeout(20000)});

  let chats=[{id:id(1),name:'Khách Một',text:'Còn không shop',unread:true}],requests=[{id:id(2),name:'Khách Lạ',text:'Mình muốn mua cây Peri',time:'3 giờ'}];
  await ctx.route('https://www.facebook.com/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:/requests/.test(r.request().url())?page(requests,{cho:true}):page(chats)}));
  const mess=await ctx.newPage(),cho=await ctx.newPage(),p=await ctx.newPage();
  await mess.goto('https://www.facebook.com/messages/');await cho.goto('https://www.facebook.com/messages/requests/');
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base+'/#inbox');
  await p.locator('#ib_link').click();await p.getByText('Tải tiện ích đã giải nén').waitFor();
  assert.ok(await p.locator('#ib_pop').evaluate(e=>e.scrollWidth<=e.clientWidth),'bảng hướng dẫn không được cắt chữ bên phải');
  await p.keyboard.press('Escape');
  await sw.evaluate(radar=>chrome.storage.local.set({radar,acc:'ba'}),base);

  const row=n=>p.locator(`#ib_list [data-key="mess:ba:${id(n)}"]`);
  await row(1).waitFor({timeout:25000});await row(2).waitFor();
  assert.match(await row(2).innerText(),/Khách Lạ[\s\S]*chờ 3 giờ[\s\S]*Tin chờ[\s\S]*Mình muốn mua cây Peri/);
  assert.match(await p.locator('[data-acc-id=ba]').innerText(),/Tin nhắn: đang đọc\s+Tin chờ: đang đọc/);
  assert.equal(await p.locator('[data-check=ba]').count(),0);

  // Bấm mở chat trong Radar: đúng tab Tin chờ chuyển tới đúng cuộc chat.
  await row(2).locator('[data-act=copy]').click();
  await cho.waitForURL('https://www.facebook.com/messages/requests/t/'+id(2)+'/',{timeout:5000});
  assert.equal(mess.url(),'https://www.facebook.com/messages/');

  // Khách nhắn tiếp, em trả lời khách kia: danh sách tự đổi. Trang giả không tự cập nhật nên ghi lại nội dung.
  await cho.bringToFront();
  chats=[{id:id(3),name:'Bạn Học',text:'Đi ăn không',unread:true},{id:id(1),name:'Khách Một',who:'Bạn',text:'còn nha'}];
  await mess.setContent(page(chats));
  await p.bringToFront();
  await row(3).waitFor({timeout:30000});
  await row(1).waitFor({state:'detached',timeout:20000});
  await row(3).locator('[data-act=skip]').click();
  await row(3).waitFor({state:'detached'});
  await p.locator('#ib_skipped').click();await p.locator('[data-unskip]').getByText('Bạn Học').waitFor();await p.keyboard.press('Escape');
  if(process.env.LCR_SHOT)await p.screenshot({path:process.env.LCR_SHOT});
  assert.deepEqual(errors,[]);
});
