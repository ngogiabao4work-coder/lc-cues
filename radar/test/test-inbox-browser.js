'use strict';
if(!require('./has-browser')())return;

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const inboxFixture=require('./inbox-fixture'), {ZALO}=inboxFixture;
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-inbox-browser-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
let base,child,browser;
const {DB}=require('../src/db');

test.before(async()=>{
  const db=new DB();
  db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  db.upsertItems([{id:'i1',name:'Cơ Peri P20 chuôi gỗ',status:'Còn hàng',price:2500000},
    {id:'i9',name:'Ngọn thử Mezz',status:'Còn hàng',price:1800000}]);
  db.db.exec("UPDATE items SET stt=17 WHERE id='i9'");
  db.db.close();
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

async function open(t,{width=1280,hash='#inbox',setup,clock,facebookLink='https://www.facebook.com/100'}={}) {
  const context=await browser.newContext({viewport:{width,height:800},locale:'vi-VN',permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage(), api=inboxFixture(), opens=[], claims=[], errors=[];
  setup?.(api);
  page.setDefaultTimeout(6000);
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('Không được hỏi lại');return d.dismiss();});
  await context.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin!==base) return r.abort();
    if(url.pathname==='/api/inbox') return api.handle(r);
    if(url.pathname==='/api/open') { opens.push(r.request().postDataJSON().url); return r.fulfill({json:{ok:true}}); }
    if(url.pathname==='/api/post/cmt/manual') { claims.push(r.request().postDataJSON()); return r.fulfill({json:{ok:true}}); }
    if(url.pathname==='/api/sales/record') return r.fulfill({json:{itemId:url.searchParams.get('itemId'),leadId:7,itemName:'Cơ Peri P20 chuôi gỗ',
      buyer:'Anh Mẫu Hẹn',price:'2500000',date:'2026-12-20',facebookLink,deposit:0,qty:1,revision:1}});
    return r.continue();
  });
  if(clock) await page.clock.install();
  await page.goto(base+'/'+hash);
  return {page,api,opens,claims,
    row:key=>page.locator(`#ib_list [data-key="${key}"]`),
    keys:()=>page.locator('#ib_list [data-key]').evaluateAll(rows=>rows.map(el=>el.dataset.key))};
}
const current=page=>page.locator('#ib_list [aria-current]').getAttribute('data-key');
const undo=async page=>{await page.locator('#undoBar.on .ub').click();};

test('Danh sách xếp theo người cần đáp, số trên menu, dải acc và chữ khách không chạy được', async t=>{
  const {page,row,keys}=await open(t);
  await row('fb:100').waitFor();
  assert.deepEqual(await keys(),['fb:100','fb:200','msg:4',ZALO,'pcmt:21'],'đến hẹn trước, chờ lâu trước, có thể là khách sau');
  assert.equal(await current(page),'fb:100','người cần đáp nhất được chọn sẵn');
  assert.equal(await page.locator('#poCnt').innerText(),'5');
  assert.equal(await page.locator('#poCnt').evaluate(el=>el.closest('button').dataset.t),'inbox');
  assert.match(await row('fb:200').innerText(),/chờ 5 giờ[\s\S]*Acc Phụ · Bình luận[\s\S]*Ngọn Predator 314 Còn 3/);
  assert.doesNotMatch(await row('fb:200').innerText(),/Đang tắt tự trả lời/);
  await row('fb:200').locator('.ib-text').click();
  await row('fb:200').locator('.ib-detail').getByText('Đang tắt tự trả lời').waitFor();
  assert.match(await row('fb:100').innerText(),/Đến giờ hẹn/);
  assert.match(await row(ZALO).innerText(),/Bao cơ 3x5 Hết/);
  assert.equal(await page.locator('#ib_list img').count(),0);
  assert.equal(await page.evaluate(()=>window.__xss),undefined);
  assert.match(await row('msg:4').innerText(),/<b>Khách lạ<\/b>/);
  assert.equal(await row('fb:200').locator('[data-customer="publication"]').getAttribute('data-source-id'),'12');
  assert.equal(await row('pcmt:21').locator('[data-customer]').count(),0);
  assert.equal(await page.locator('.ib-account.need').getAttribute('data-acc-id'),'b','acc có khách đã mời ib thì nổi hơn');
  assert.match(await page.locator('.ib-account.need').innerText(),/Acc Phụ[\s\S]*1 đã mời ib[\s\S]*chưa bấm xem tin/);
  assert.match(await page.locator('[data-acc-id="a"]').innerText(),/xem tin lần cuối 3 giờ trước/);
  assert.match(await page.locator('.ib-hint').innerText(),/Tin nhắn chờ/);
  assert.match(await page.locator('#ib_web').innerText(),/2 yêu cầu từ website/);
  await page.locator('#ib_acc').selectOption('b');
  await page.waitForFunction(()=>document.querySelectorAll('#ib_list [data-key]').length===1);
  await page.locator('#ib_acc').selectOption('');
  await page.locator('#ib_q').fill('không có ai tên này');
  await page.locator('#ib_empty [data-reset]').click();
  await row('fb:100').waitFor();
});

test('Đáp, hoàn tác, chép câu và mở đúng bình luận, gộp và tách', async t=>{
  const {page,api,row,opens,claims}=await open(t);
  await row('fb:200').locator('[data-act=copy]').click();
  await page.waitForFunction(()=>/Đã chép/.test(document.querySelector('#flash')?.textContent||''));
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Dạ còn ạ, giá 3tr2 bao ship');
  assert.deepEqual(claims,[{id:12,confirm:false}],'nhận câu để app không trả lời thêm lần nữa');
  assert.match(opens[0],/comment_id=12$/);
  await row('msg:4').locator('[data-act=copy]').click();
  await page.waitForFunction(()=>navigator.clipboard.readText().then(x=>x.startsWith('Dạ em chào')));
  assert.equal(opens.length,1,'khách nhắn riêng chỉ chép, không mở gì');
  assert.equal(await row('pcmt:21').locator('[data-act=copy]').innerText(),'Kiểm tra trên Facebook');
  await row('fb:200').locator('[data-act=answered]').click();
  await row('fb:200').waitFor({state:'detached'});
  assert.equal(await page.locator('#poCnt').innerText(),'4');
  await undo(page);
  await row('fb:200').waitFor();
  assert.equal(await page.locator('#poCnt').innerText(),'5');
  assert.equal(api.posts.at(-1).action,'undo');
  await row('fb:200').hover();
  await row('fb:200').locator('[data-act=merge]').click();
  await row('fb:200').locator('[data-other]').waitFor({state:'detached'});
  assert.deepEqual(api.posts.at(-1),{action:'merge',a:'fb:200',b:'msg:5'});
  await row('fb:200').locator('[data-act=menu]').click();
  await page.locator('#ib_pop [data-do=split]').click();
  await page.waitForFunction(()=>!document.querySelector('#ib_pop:popover-open'));
  assert.deepEqual(api.posts.at(-1),{action:'split',key:'fb:200'});
  await row('msg:4').locator('[data-act=menu]').click();
  await page.locator('#ib_pop [data-do=notbuyer]').click();
  await row('msg:4').waitFor({state:'detached'});
  await undo(page);
  await row('msg:4').waitFor();
  await page.locator('[data-check="b"]').click();
  await page.locator('#undoBar.on').waitFor();
  assert.deepEqual(api.posts.at(-1),{action:'checked',acc:'b'});
});

test('Hẹn bằng nút nhanh, giờ tự chọn, mục Hẹn và Xong', async t=>{
  const {page,api,row}=await open(t);
  await row('fb:200').hover();
  await row('fb:200').locator('[data-act=snooze]').click();
  await page.locator('#ib_pop [name=note]').fill('Tối nhắn lại');
  await page.locator('#ib_pop [data-at]').nth(1).click();
  await row('fb:200').waitFor({state:'detached'});
  const sent=api.posts.at(-1);
  assert.equal(sent.action,'snooze');assert.equal(sent.note,'Tối nhắn lại');
  assert.equal(new Date(sent.at).getHours(),9);assert.ok(sent.at>Date.now());
  await page.locator('#ib_tabs [data-view=hen]').click();
  await row('fb:200').waitFor();
  assert.match(await row('fb:200').innerText(),/Hẹn 09:00/);
  await row('fb:200').locator('[data-act=menu]').click();
  await page.locator('#ib_pop [data-do=unsnooze]').click();
  await row('fb:200').waitFor({state:'detached'});
  assert.equal(api.posts.at(-1).at,0);
  await row('fb:400').locator('[data-act=snooze]').click();
  await page.locator('#ib_pop [name=at]').fill('2001-01-01T10:00');
  const before=api.posts.length;
  await page.locator('#ib_pop [type=submit]').click();
  assert.equal(api.posts.length,before,'giờ đã qua thì không lưu');
  await page.locator('#ib_pop [name=at]').fill('2099-01-01T10:00');
  await page.locator('#ib_pop [type=submit]').click();
  await page.waitForFunction(()=>!document.querySelector('#ib_pop:popover-open'));
  assert.equal(api.posts.at(-1).at,await page.evaluate(()=>new Date('2099-01-01T10:00').getTime()));
  await page.locator('#ib_tabs [data-view=xong]').click();
  await row('fb:500').waitFor();
  await page.locator('#ib_clear').click();
  await page.locator('#ib_empty p').first().waitFor();
  assert.deepEqual(api.posts.at(-1),{action:'clear',tab:'xong'});
  assert.match(await page.locator('#ib_empty').innerText(),/Chưa có ai xong/);
  await undo(page);
  await row('fb:500').waitFor();
  await page.locator('#ib_tabs [data-view=can]').click();
  await row('fb:100').waitFor();
  assert.equal(await page.locator('#ib_clear').isVisible(),false);
});

test('Dán thêm khách: Ctrl+V rồi Enter, nhớ acc và loại, Shift+Enter xuống dòng', async t=>{
  const {page,api,row}=await open(t);
  await row('fb:100').waitFor();
  assert.equal(await page.locator('#ib_addSave').isVisible(),false,'ô dán thu gọn khi chưa dùng');
  await page.locator('#ib_raw').click();
  await page.locator('#ib_addAcc [data-acc=b]').click();
  await page.locator('#ib_addBox [data-acc=cho]').click();
  await page.locator('#ib_raw').blur();
  await page.evaluate(()=>navigator.clipboard.writeText('Anh Giả\n0900 000 000\nCòn cây không em'));
  await page.keyboard.press('Control+v');
  assert.equal(await page.locator('#ib_raw').inputValue(),'Anh Giả\n0900 000 000\nCòn cây không em');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('nhé');
  assert.match(await page.locator('#ib_raw').inputValue(),/em\nnhé$/);
  await page.keyboard.press('Enter');
  await page.locator('#ib_list [data-key^="msg:1"]').waitFor();
  const added=api.posts.find(p=>p.action==='add');
  assert.deepEqual(added,{action:'add',acc:'b',box:'cho',raw:'Anh Giả\n0900 000 000\nCòn cây không em\nnhé'});
  assert.equal(await page.locator('#ib_raw').inputValue(),'');
  await page.reload();
  await row('fb:100').waitFor();
  await page.locator('#ib_raw').click();
  assert.equal(await page.locator('#ib_addAcc .on').getAttribute('data-acc'),'b');
  // Tên gõ tay đi kèm, app không phải đoán.
  await page.locator('#ib_raw').fill('Còn không em');
  await page.locator('#ib_name').fill('Chị Giả');
  await page.locator('#ib_name').press('Enter');
  await page.waitForFunction(()=>!document.getElementById('ib_name').value);
  assert.equal(api.posts.at(-1).name,'Chị Giả');
  assert.equal(await page.locator('#ib_addBox .on').getAttribute('data-acc'),'cho');
});

test('Ghi bán mở đúng form có sẵn, chưa có món thì chọn món trước, Đổi món', async t=>{
  const {page,api,row}=await open(t);
  await row('fb:100').locator('[data-act=sell]').click();
  await page.locator('#sale_record[open] #sr_form').waitFor();
  assert.deepEqual(api.posts.at(-1),{action:'sell',key:'fb:100',itemId:'i1'});
  assert.equal(await page.locator('#sr_form [name=buyer]').inputValue(),'Anh Mẫu Hẹn');
  await page.locator('#sr_close').click();
  await row('msg:4').hover();
  await row('msg:4').locator('[data-act=sell]').click();
  await page.locator('#ib_pop [data-item]').first().waitFor();
  assert.equal(api.posts.filter(p=>p.action==='sell').length,1);
  await page.keyboard.type('mezz');
  assert.equal(await page.locator('#ib_pop [data-item]').count(),1);
  await page.keyboard.press('Enter');
  await page.locator('#sale_record[open] #sr_form').waitFor();
  assert.deepEqual(api.posts.at(-1),{action:'sell',key:'msg:4',itemId:'i9'});
  await page.locator('#sr_close').click();
  await row('msg:4').locator('[data-act=menu]').click();
  await page.locator('#ib_pop [data-do=item]').click();
  await page.locator('#ib_pop [data-item="i1"]').click();
  await row('msg:4').locator('.ib-item',{hasText:'Món đã đổi'}).waitFor();
  assert.deepEqual(api.posts.at(-1),{action:'item',key:'msg:4',itemId:'i1'});
});

test('Ghi bán điền sẵn link Messenger, số Zalo, ô vẫn sửa được', async t=>{
  const chat='mess:a:12345678901', item={id:'i1',name:'Cơ Peri P20 chuôi gỗ',price:2500000,stock:'con'};
  const {page,row}=await open(t,{facebookLink:'',setup:api=>{
    api.people.push(api.person(chat,'Khách Chat',{url:'https://www.facebook.com/messages/t/12345678901/',item,channels:['chat'],chat,
      events:[api.event('msg:70','chat','a','Còn không ạ',60e3)]}));
    api.people.push(api.person('mess:a:777777','Khách Mã Hoá',{url:'https://www.facebook.com/messages/e2ee/t/777777/',item,channels:['chat'],
      events:[api.event('msg:71','chat','a','Còn không ạ',60e3)]}));
    const zalo=api.people.find(p=>p.key===ZALO);
    Object.assign(zalo,{item,url:'https://zalo.me/'+ZALO.slice(5)});
  }});
  const field=name=>page.locator(`#sr_form [name=${name}]`);
  const sell=async key=>{
    await row(key).locator('.ib-meta').click();
    await row(key).locator('[data-act=sell]').click();
    await page.locator('#sale_record[open] #sr_form').waitFor();
  };
  await sell(chat);
  assert.equal(await field('facebookLink').inputValue(),'https://www.facebook.com/profile.php?id=12345678901');
  assert.match(await page.locator('#sr_facebook_hint').innerText(),/sai thì sửa lại/);
  await field('facebookLink').fill('facebook.com/nguoi.khac');
  assert.equal(await field('facebookLink').getAttribute('aria-invalid'),'false','khách trong chat nhóm thì sửa sang link khác được');
  await page.locator('#sr_close').click();
  await sell('mess:a:777777');
  assert.equal(await field('facebookLink').inputValue(),'','link mã hoá không ra trang cá nhân thì để trống');
  assert.match(await page.locator('#sr_facebook_hint').innerText(),/nối đúng khách/);
  await page.locator('#sr_close').click();
  await sell(ZALO);
  assert.equal(await field('channel').inputValue(),'zalo');
  assert.equal(await field('contact').inputValue(),ZALO.slice(5));
  assert.equal(await field('facebookLink').isVisible(),false);
  assert.equal(await field('price').evaluate(el=>document.activeElement===el),true);
});

test('Tìm khách ra mọi mục, có nhãn mục, bấm một mục thì thôi tìm; mỗi nhịp chỉ hỏi máy chủ một lần', async t=>{
  const {page,api,row,keys}=await open(t,{clock:true});
  await row('fb:100').waitFor();
  assert.equal(await page.locator('#ib_list .ib-mark',{hasText:'Cần đáp'}).count(),0);
  await page.locator('#ib_q').fill('khách');
  await page.clock.runFor(400);
  await row('fb:500').waitFor();
  assert.deepEqual((await keys()).sort(),['fb:200','fb:300','fb:400','fb:500','msg:4']);
  const label=key=>row(key).locator('.ib-mark').first().innerText();
  assert.deepEqual([await label('fb:200'),await label('fb:300'),await label('fb:400'),await label('fb:500')],['Cần đáp','Đã mời ib','Hẹn','Xong']);
  assert.equal(await page.locator('#ib_tabs [aria-pressed=true]').count(),0);
  assert.match(await row('fb:400').innerText(),/Hẹn \d+:\d+[\s\S]*Lãnh lương mới lấy/);
  assert.equal(await row('fb:500').locator('[data-act=copy], [data-act=snooze]').count(),0,'nút tính theo từng khách');
  await page.locator('#ib_tabs [data-view=hen]').click();
  await row('fb:200').waitFor({state:'detached'});
  assert.deepEqual(await keys(),['fb:400']);
  assert.equal(await page.locator('#ib_q').inputValue(),'');
  const gets=api.gets;
  const next=page.waitForResponse(r=>r.url().includes('/api/inbox'));
  await page.clock.runFor(15500);
  await next;
  await page.waitForTimeout(250);
  assert.equal(api.gets,gets+1);
  assert.equal(await page.locator('#poCnt').innerText(),'5');
});

test('Tìm món theo mã, bấm tên món mở hồ sơ ngay tại tab Khách', async t=>{
  const {page,row}=await open(t);
  await row('msg:4').locator('[data-act=menu]').click();
  await page.locator('#ib_pop [data-do=item]').click();
  const found=page.locator('#ib_pop [data-item]');
  await found.first().waitFor();
  for(const words of ['#17','017','mezz ngon']) {
    await page.locator('#ib_pop input').fill(words);
    assert.deepEqual(await found.evaluateAll(a=>a.map(el=>el.dataset.item)),['i9'],words);
  }
  assert.match(await found.innerText(),/#017 Ngọn thử Mezz/);
  await page.keyboard.press('Escape');
  await row('fb:100').locator('.ib-itemName').click();
  await page.locator('#wi[open] #wi_name',{hasText:'Cơ Peri P20'}).waitFor();
  assert.equal(new URL(page.url()).hash,'#inbox');
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('#wi').open);
  assert.equal(await page.locator('#inbox.on').count(),1);
  assert.equal(await current(page),'fb:100');
});

test('Tự làm mới giữ ô đang gõ, con trỏ, câu nháp và chỗ cuộn', async t=>{
  const {page,api,row,claims}=await open(t,{clock:true,setup:api=>{
    for(let i=0;i<20;i++) api.people.push(api.person('fb:9'+i,'Khách đệm '+i,{waitSince:Date.now()-60e3*(20-i),
      events:[api.event('pcmt:'+(900+i),'comment','a','Xin giá',60e3*(20-i))]}));
  }});
  await row('msg:4').locator('.ib-text').click();
  const input=row('msg:4').locator('[data-draft]');
  await input.fill('Dạ để em chụp thêm');
  await input.evaluate(el=>el.setSelectionRange(2,2));
  await page.evaluate(()=>window.scrollTo(0,250));
  const top=()=>input.evaluate(el=>el.getBoundingClientRect().top);
  const before=await top(), gets=api.gets;
  // Người mới xếp lên đầu và chính dòng đang gõ có thêm câu.
  api.people.push(api.person('fb:1','Khách chen ngang',{due:true,events:[api.event('pcmt:1','comment','a','Alo',60e3)]}));
  api.people.find(p=>p.key==='msg:4').events.unshift(api.event('msg:44','cho','a','Shop ơi',1e3));
  await page.clock.runFor(16000);
  await row('fb:1').waitFor();
  assert.ok(api.gets>gets,'tự làm mới');
  assert.equal(await input.inputValue(),'Dạ để em chụp thêm');
  assert.deepEqual(await input.evaluate(el=>[document.activeElement===el,el.selectionStart]),[true,2]);
  assert.ok(Math.abs(await top()-before)<4,'ô đang gõ không nhảy chỗ');
  await input.blur();
  await page.clock.runFor(16000);
  await row('msg:4').locator('ul').getByText('Shop ơi',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'Dạ để em chụp thêm');
  assert.equal(claims.length,0,'khách nhắn riêng không có câu nào phải nhận');
});

test('Phím tắt ↑ ↓ Enter T E D H Z chỉ chạy ở tab Khách và khi không gõ chữ', async t=>{
  const {page,api,row,opens,claims}=await open(t);
  await row('fb:100').waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(await current(page),'fb:200');
  await page.keyboard.press('Enter');
  await row('fb:200').locator('.ib-detail').waitFor();
  await page.keyboard.press('t');
  await page.waitForTimeout(150);
  assert.match(opens[0],/comment_id=12$/);
  await page.keyboard.press('e');
  const input=row('fb:200').locator('[data-draft]');
  assert.equal(await input.evaluate(el=>document.activeElement===el),true);
  await page.keyboard.type(' dh');
  assert.equal(await input.inputValue(),'Dạ còn ạ, giá 3tr2 bao ship dh');
  assert.equal(api.posts.length,0);
  await page.waitForTimeout(100);
  assert.deepEqual(claims,[{id:12,confirm:false}]);
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(()=>navigator.clipboard.readText().then(x=>x.endsWith(' dh')));
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await row('fb:200').waitFor({state:'detached'});
  assert.equal(await current(page),'msg:4','xong một người thì sang người kế');
  await page.keyboard.press('z');
  await row('fb:200').waitFor();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('h');
  await page.locator('#ib_pop:popover-open [data-at]').first().waitFor();
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>!document.querySelector('#ib_pop:popover-open'));
  assert.equal(api.posts.at(-1).action,'snooze');
  await page.locator('#nav [data-t=radar]').click();
  const count=api.posts.length;
  for(const key of ['d','h','Enter','e']) await page.keyboard.press(key);
  assert.equal(api.posts.length,count);
});

test('Lỗi tải có nút Thử lại, trống thì nói rõ', async t=>{
  const {page,api,row}=await open(t,{setup:api=>{api.fail=true;}});
  await page.locator('#ib_error:visible').waitFor();
  assert.match(await page.locator('#ib_error').innerText(),/Máy chủ đang bận/);
  assert.equal(await page.locator('#ib_empty').isVisible(),false);
  api.fail=false;
  await page.locator('#ib_retry').click();
  await row('fb:100').waitFor();
  assert.equal(await page.locator('#ib_error').isVisible(),false);
  api.people=[];api.web=null;
  await page.locator('#ib_tabs [data-view=can]').click();
  await page.waitForFunction(()=>/Không còn ai chờ đáp/.test(document.querySelector('#ib_empty').textContent)&&!document.querySelector('#ib_list [data-key]'));
  assert.equal(await page.locator('#ib_web').isVisible(),false);
  assert.equal(await page.locator('#poCnt').isVisible(),false);
});

test('Trang chủ có một dòng khách và đường dẫn cũ #post/cust mở tab Khách', async t=>{
  const {page,row}=await open(t,{hash:'#home'});
  await page.locator('#ib_home [data-ib-go]').waitFor();
  assert.match(await page.locator('#ib_home').innerText(),/5 khách cần đáp[\s\S]*Chờ lâu nhất: Anh Mẫu Hẹn · 1 ngày[\s\S]*Mở tab Khách/);
  assert.equal(await page.locator('#po_custCard').count(),0);
  await page.locator('#ib_home [data-ib-go]').click();
  await row('fb:100').waitFor();
  await page.goto(base+'/#post/cust');
  await page.locator('#inbox.on').waitFor();
  assert.equal(new URL(page.url()).hash,'#inbox');
  await page.keyboard.press('Alt+1');
  assert.equal(new URL(page.url()).hash,'#radar','phím số của tab cũ không đổi');
});

test('Dòng khách gọn: Hẹn, Ghi bán, Gộp chỉ hiện ở dòng đang chọn, đang rê hoặc đang có con trỏ', async t=>{
  const {page,row}=await open(t);
  await row('fb:200').waitFor();
  const more=key=>row(key).locator('.ib-more').evaluateAll(a=>a.filter(el=>el.checkVisibility({visibilityProperty:true})).map(el=>el.dataset.act));
  assert.deepEqual(await more('fb:100'),['snooze','sell'],'dòng đang chọn');
  assert.deepEqual(await more('fb:200'),[]);
  assert.equal(await row('fb:200').locator('[data-act=copy]').isVisible(),true);
  assert.equal(await row('fb:200').locator('[data-act=answered]').isVisible(),true);
  const height=()=>row('fb:200').evaluate(el=>el.offsetHeight), before=await height();
  await row('fb:200').hover();
  assert.deepEqual((await more('fb:200')).sort(),['different','merge','sell','snooze']);
  assert.equal(await height(),before,'rê chuột không làm dòng nhảy');
  await page.mouse.move(2,2);
  assert.deepEqual(await more('fb:200'),[]);
  await row('fb:200').locator('.ib-name').focus();
  assert.equal((await more('fb:200')).length,4,'dùng bàn phím vẫn tới được');
  await row('msg:4').locator('[data-act=menu]').click();
  assert.match(await page.locator('#ib_pop').innerText(),/Bỏ qua, không phải khách/);
});

test('Điện thoại: chạm vào dòng là mở, nút đủ lớn, chạm tên món không mở dòng', async t=>{
  const {page,row}=await open(t,{width:390});
  await row('fb:200').waitFor();
  assert.equal(await row('fb:100').locator('[data-act=sell]').isVisible(),false);
  await row('fb:200').locator('.ib-meta').click();
  await row('fb:200').locator('.ib-detail').waitFor();
  assert.equal(await row('fb:200').locator('[data-act=sell]').isVisible(),true);
  assert.equal(await row('fb:200').locator('[data-act=merge]').isVisible(),true);
  assert.match(await row('fb:200').innerText(),/cùng món trong 48 giờ/);
  assert.deepEqual(await page.locator('#ib_list button').evaluateAll(a=>a.filter(el=>el.checkVisibility()).map(el=>[el.className,el.offsetHeight]).filter(([,h])=>h<36)),[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await row('fb:200').locator('.ib-meta').click();
  await row('fb:200').locator('.ib-detail').waitFor({state:'detached'});
});

test('Bề ngang 640px không tràn', async t=>{
  const {page,row}=await open(t,{width:640});
  await row('fb:100').waitFor();
  await row('msg:4').locator('.ib-text').click();
  const fits=()=>page.evaluate(()=>[document.documentElement.scrollWidth<=innerWidth,
    ...[...document.querySelectorAll('#inbox .ib-row, #inbox .ib-add, #inbox .ib-bar, #inbox .ib-accs')].map(el=>el.scrollWidth<=el.clientWidth+1)].every(Boolean));
  assert.equal(await fits(),true);
  // Phím H mở ô hẹn cạnh dòng dù nút Hẹn đang cất.
  await page.keyboard.press('ArrowUp');
  assert.equal(await current(page),'fb:200');
  await page.keyboard.press('h');
  assert.ok(await page.locator('#ib_pop:popover-open').evaluate(el=>el.getBoundingClientRect().top)>60);
  await page.keyboard.press('Escape');
  await row('fb:200').locator('.ib-meta').click();
  await row('fb:200').locator('[data-act=snooze]').click();
  assert.equal(await page.locator('#ib_pop').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.top>=0;}),true);
});
