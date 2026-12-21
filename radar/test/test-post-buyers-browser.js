'use strict';
if(!require('./has-browser')())return;

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-buyers-browser-'));
process.env.LCR_TEST=process.env.LCR_NO_OPEN=process.env.LCR_HEADLESS='1';
process.env.LCR_DB='';
let base,child,browser;


const {DB}=require('../src/db');
const {PostStore,AccountRunner}=require('../src/poster');
const {inPageComments}=require('../src/comments');

test.before(async()=>{
  const db=new DB(),x=db.db;
  db.saveSettings({driveRoot:'',autoStart:false,driveAutoCreate:false,commentBg:false,postAuto:false,notionToken:'',aiKey:''});
  new PostStore(db);
  x.exec(`INSERT INTO ppost(id,groupName,link) VALUES(1,'Nhóm thử','https://www.facebook.com/groups/demo/posts/456');
    INSERT INTO pcmt(postId,author,text,buyer,replied,verified,seenAt,facebookId)
      VALUES(1,'Khách A','Giao trong ngày được không?',1,1,1,1,'311'),
      (1,'Khách B','Bao nhiêu tiền?',1,0,1,2,'312'),
      (1,'Khách C','Xin giá <img src=x>',1,0,1,3,'313');`);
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


test('Khách hỏi chuyển dòng, xóa, hoàn tác, giữ nháp, xác nhận và mở đúng bình luận', async t=>{
  const page=await browser.newPage({viewport:{width:1280,height:800},locale:'vi-VN'});
  page.setDefaultTimeout(6000);
  const errors=[],opens=[];
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push('Xóa không được hỏi lại');return d.dismiss();});
  await page.route('**/*',r=>{
    const url=new URL(r.request().url());
    if(url.origin!==base)return r.abort();
    if(url.pathname==='/api/open'){
      opens.push(r.request().postDataJSON().url);
      return r.fulfill({json:{ok:true}});
    }
    return r.continue();
  });
  await page.goto(base+'/#post/cust');
  const selected=page.locator('#po_cust [aria-current]');
  await selected.waitFor();
  assert.equal(await selected.getAttribute('data-buyer'),'3');
  assert.equal(await page.locator('#po_cust img').count(),0);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/open')),page.keyboard.press('t')]);
  assert.match(opens[0],/\?comment_id=313$/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await selected.getAttribute('data-buyer'),'2');
  await page.keyboard.press('r');
  await page.locator('#undoBar.on').waitFor();
  assert.equal(await page.locator('#po_cust .buyer-line').count(),2);
  assert.equal(await selected.getAttribute('data-buyer'),'1');
  await page.keyboard.press('z');
  await page.locator('[data-buyer="2"]').waitFor();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('e');
  const input=page.locator('#po_cust textarea');
  await input.fill('Để em kiểm tra nhé');
  await page.keyboard.press('r');
  assert.match(await input.inputValue(),/nhér$/);
  const add=async index=>{
    const db=new DB();
    db.db.prepare(`INSERT INTO pcmt(postId,author,text,buyer,replied,verified,seenAt,facebookId)
      VALUES(1,?,'Xin giá',1,0,1,?,?)`).run('Khách '+index,index,String(index+310));
    db.db.close();
    await page.evaluate(()=>{postRenderedVersion=undefined;return loadPost()});
  };
  await add(4);
  assert.equal(await selected.getAttribute('data-buyer'),'2');
  assert.match(await input.inputValue(),/nhér$/);
  await page.locator('[data-replied]').click();
  await input.waitFor({state:'hidden'});
  assert.match(await page.locator('[data-buyer="2"]').innerText(),/Đã trả lời/);
  await add(5);
  assert.equal(await selected.getAttribute('data-buyer'),'5');
  await page.locator('#po_activity summary').click();
  await page.locator('#po_my p').waitFor();
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.locator('#po_cust').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('#po_custClear').click();
  await page.locator('#po_custEmpty').waitFor();
  assert.equal(await page.locator('#po_cust .buyer-line').count(),0);
});

test('Phản hồi theo mã đúng khách, có thẻ tên sẵn và ô nằm cạnh bình luận',async t=>{
  const db=new DB(':memory:'), store=new PostStore(db);
  t.after(()=>db.db.close());
  db.upsertItems([{id:'demo',name:'Món mẫu',status:'Còn hàng',price:1500000}]);
  db.saveSettings({postAuto:true, postReplyOn:true,postWindow:['00:00','23:59'],postAccounts:[{id:'ba',name:'Chủ bài'}]});
  const job=store.job(store.saveJob({title:'Món mẫu',itemId:'demo',acc:'ba',captions:{ba:'Bán cây mẫu'}}));
  const id=store.beginPublication(job,{gid:'demo'},'ba','Bán cây mẫu');
  const url='https://www.facebook.com/groups/demo/posts/123';
  store.finishPublication(id,'ok',url,store.settings());
  const post=db.db.prepare('SELECT * FROM ppost WHERE id=?').get(id);
  const runner=new AccountRunner({db,store},{id:'ba',name:'Chủ bài'});
  const page=runner.page=await browser.newPage();
  t.after(()=>page.close());
  page.waitForTimeout=async()=>{};
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8">
    <div role="dialog"><h2>Bài viết của Chủ bài</h2><strong><a href="/groups/demo/user/1234">Chủ bài</a></strong>
    <a href="/photo/?fbid=23&set=pcb.123">Ảnh</a>
    <div role="article" aria-label="Bình luận dưới tên Khách A vào 2 phút trước">
     <a href="/groups/demo/user/5678">Khách A</a><span lang="vi">Xin giá</span>
     <a href="?comment_id=10">2 phút</a><button aria-controls="entry">Phản hồi</button>
    </div>
    <div id="entry" hidden><div role="textbox" contenteditable="true" aria-label="Trả lời Khách A"><span contenteditable="false">Khách A</span> </div></div>
    <div role="textbox" contenteditable="true" aria-label="Bình luận dưới tên Chủ bài" style="height:24px"></div>
    </div>
    <script>
      window.submitted=[];
      document.querySelector('button').onclick=()=>document.querySelector('#entry').hidden=false;
      document.querySelector('#entry').onkeydown=e=>{
        if(e.key!=='Enter')return;
        e.preventDefault();
        const value=e.target.innerText.trim();
        submitted.push(value);
        document.querySelector('#entry').remove();
        document.querySelector('[role=dialog]').insertAdjacentHTML('beforeend',
          '<div role="article" aria-label="Phản hồi dưới tên Chủ bài vào 1 phút trước"><a href="/groups/demo/user/1234">Chủ bài</a><span lang="vi">'+value+'</span><a href="?comment_id=10&reply_comment_id=21">1 phút</a></div>');
      };
    </script>`}));
  await page.goto(url);
  const before=await page.evaluate(inPageComments,url);
  assert.ok(before.confirmed);
  assert.equal(before.comments.length,1);
  const {visible}=store.observePublicationComments(post,before.comments,store.settings());
  const [rowId,comment]=[...visible][0];
  const send=()=>runner.sendPublicationComment(post,'reply','Dạ còn ạ',store.priceOf(job),{...comment,rowId});
  assert.deepEqual(await send(),{attempted:true,confirmed:true});
  assert.equal(db.db.prepare('SELECT replied FROM pcmt WHERE id=?').get(rowId).replied,1);
  await send();
  assert.equal((await page.evaluate(()=>window.submitted)).length,1);
  assert.equal(store.countToday('ba','reply'),1);
});
