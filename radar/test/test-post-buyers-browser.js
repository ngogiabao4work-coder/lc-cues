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
  await page.locator('#home.on #po_cust .buyer-line').first().waitFor();
  assert.equal(new URL(page.url()).hash,'#home','đường dẫn cũ của Khách hỏi mở Trang chủ');
  assert.equal(await page.locator('#po_custN').innerText(),'2');
  assert.equal(await page.locator('#poCnt').innerText(),'2');
  assert.equal(await page.locator('#po_doneSummary').innerText(),'Đã trả lời gần đây (1)');
  const selected=page.locator('#po_cust [aria-current]');
  await page.keyboard.press('r');
  assert.equal(await page.locator('#po_cust .buyer-line').count(),2,'chưa chọn câu nào thì phím tắt không xóa');
  await page.locator('[data-buyer="3"] .buyer-text').click();
  assert.equal(await selected.getAttribute('data-buyer'),'3');
  assert.equal(await page.locator('#po_cust img').count(),0);
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/open')),page.keyboard.press('t')]);
  assert.match(opens[0],/\?comment_id=313$/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await selected.getAttribute('data-buyer'),'2');
  await page.keyboard.press('r');
  await page.locator('#undoBar.on').waitFor();
  assert.equal(await page.locator('#po_cust .buyer-line').count(),1);
  assert.equal(await selected.getAttribute('data-buyer'),'3');
  await page.keyboard.press('z');
  await page.locator('[data-buyer="2"]').waitFor();
  await page.keyboard.press('ArrowDown');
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
  // Đang gõ mà có thêm khách và Trang chủ tự làm mới: ô soạn, con trỏ và dòng đang soạn giữ nguyên.
  for(const n of [4,5,6,7,8]) await add(n);
  await Promise.all([page.waitForResponse(r=>r.url().includes('/api/home?')),page.locator('[data-home="reload"]').evaluate(b=>b.click())]);
  assert.equal(await selected.getAttribute('data-buyer'),'2');
  assert.equal(await page.evaluate(()=>document.activeElement.matches('#po_cust textarea')),true);
  await page.keyboard.type('!');
  assert.match(await input.inputValue(),/nhér!$/);
  const lines=page.locator('#po_cust .buyer-line');
  assert.equal(await lines.count(),6,'5 câu mới nhất và câu đang soạn');
  await page.locator('#po_custAll').click();
  assert.equal(await lines.count(),7);
  assert.equal(await page.locator('#po_custAll').innerText(),'Thu gọn');
  await page.locator('.buyer-edit [data-replied]').click();
  await input.waitFor({state:'hidden'});
  assert.equal(await page.locator('#po_cust [data-buyer="2"]').count(),0);
  assert.equal(await page.locator('#po_doneRows [data-buyer="2"]').count(),1);
  await page.locator('#undoBar .ub').click();
  await page.locator('#po_cust [data-buyer="2"]').waitFor();
  await page.locator('#po_custAll').click();
  assert.equal(await lines.count(),5);
  await page.locator('[data-buyer="5"] .buyer-actions [data-replied]').click();
  await page.locator('#po_doneRows [data-buyer="5"]').waitFor({state:'attached'});
  assert.equal(opens.length,1,'chỉ đánh dấu, không mở Facebook');
  await page.setViewportSize({width:390,height:800});
  assert.ok(await page.locator('#po_cust').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('#po_custClear').click();
  await page.locator('#po_custEmpty').waitFor();
  assert.equal(await page.locator('#po_cust .buyer-line').count(),0);
  assert.equal(await page.locator('#poCnt').isVisible(),false);
  await page.goto(base+'/#post/rep');
  await page.locator('#po_activity summary').click();
  await page.locator('#po_my p').waitFor();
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

test('Trước khi tự trả lời: em chỉ mới trả lời người khác trong nhánh thì không gửi, cũng không ghi Đã trả lời',async t=>{
  const db=new DB(':memory:'), store=new PostStore(db), x=db.db; t.after(()=>x.close());
  db.saveSettings({postAccounts:[{id:'ba',name:'Bá Mẫu'}]});
  const link='https://www.facebook.com/groups/demo/posts/123';
  x.prepare("INSERT INTO ppost(id,jobId,acc,gid,status,link) VALUES(1,1,'ba','demo','ok',?)").run(link);
  x.prepare("INSERT INTO pcmt(id,postId,author,authorId,text,buyer,verified,seenAt,facebookId) VALUES(1,1,'An','5','giá nhiêu ạ',1,1,1,'10')").run();
  const an={id:'10',author:'An',authorId:'5',text:'giá nhiêu ạ',reply:false,parentId:'',order:0};
  const binh={id:'11',author:'Bình',authorId:'6',text:'còn không ạ',reply:true,parentId:'10',order:1};
  const runner=new AccountRunner({db,store},{id:'ba',name:'Bá Mẫu'}), send=text=>{
    runner.page={url:()=>link,screenshot:async()=>{},evaluate:async()=>({confirmed:true,comments:[an,binh],ownComments:[{id:'12',author:'Bá Mẫu',text,reply:true,parentId:'10',order:2}]})};
    return runner.sendPublicationComment(store.x.prepare('SELECT * FROM ppost').get(),'reply','dạ còn',0,{...an,rowId:1});
  };
  const replied=()=>x.prepare('SELECT replied FROM pcmt').get().replied;
  assert.equal((await send('Bình dạ còn em ib')).attempted,false);
  assert.equal(replied(),0,'An vẫn còn chờ');
  assert.deepEqual(await send('An 500k nha'),{attempted:false,confirmed:true});
  assert.equal(replied(),1);
});

test('Em đã trả lời trên Facebook: mở đúng phản hồi thu gọn, ghi Đã trả lời, không đụng khách khác',async t=>{
  const {readComments}=require('../src/comments');
  const db=new DB(':memory:'), store=new PostStore(db), x=db.db;
  t.after(()=>x.close());
  db.saveSettings({postAuto:true,postReplyOn:true,postAccounts:[{id:'ba',name:'Bá Mẫu'}]});
  const url='https://www.facebook.com/groups/demo/posts/123', s=store.settings();
  const id=Number(x.prepare("INSERT INTO ppost(jobId,acc,gid,status,link,text,postedAt) VALUES(1,'ba','demo','ok',?,'Bán cây mẫu',?)").run(url,Date.now()-4*864e5).lastInsertRowid);
  const p=x.prepare('SELECT * FROM ppost WHERE id=?').get(id);
  const page=await browser.newPage(); t.after(()=>page.close());
  page.waitForTimeout=async()=>{};
  // Hộp thoại không cho biết chủ bài, giống Facebook thật
  const cmt=(cid,name,uid,text,age,reply='')=>`<div role="article" aria-label="${reply?'Phản hồi':'Bình luận'} dưới tên ${name} vào ${age} trước"><a href="/groups/demo/user/${uid}/">${name}</a>
    <span lang="vi">${text}</span><a href="/groups/demo/posts/123/?comment_id=${cid}${reply?'&reply_comment_id='+reply:''}">${age}</a></div>`;
  const block=(first,replies)=>`<div>${first}<div role="button" onclick="clicks.push(this.innerText);this.nextElementSibling.hidden=false;this.remove()">Xem 1 phản hồi</div><div hidden>${replies}</div></div>`;
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><script>clicks=[]</script><div role="dialog" aria-label="Bài viết của Bá Mẫu"><h2>Bài viết của Bá Mẫu</h2>
    <a href="/photo/?fbid=23&set=pcb.123">Ảnh</a>
    ${block(cmt(501,'Khách Một',11,'Còn k ạ','4 ngày'),cmt(501,'Bá Mẫu',1,'Khách Một dạ còn','4 ngày',601))}
    ${block(cmt(502,'Khách Hai',12,'xin giá','3 ngày'),cmt(502,'Người Lạ',13,'mình cũng hỏi','3 ngày',602))}
    <div>${cmt(503,'Khách Ba',14,'xin giá','2 phút')}</div>
    ${block(cmt(504,'Người Khen',15,'đẹp quá','1 giờ'),cmt(504,'Người Lạ',13,'chuẩn','1 giờ',604))}
    <div role="textbox" contenteditable="true" aria-label="Viết bình luận công khai…"></div></div>`}));
  await page.goto(url);
  const result=await readComments(page,{expand:0,wait:1000,publication:url,waiting:r=>store.waitingComments(p,r,s)});
  assert.equal(result.confirmed,true);
  assert.equal(await page.evaluate(()=>clicks.length),2,'chỉ mở dưới câu hỏi còn chờ');
  const seen=store.observePublicationComments(p,result.comments,s,result.ownComments);
  const row=f=>({...x.prepare('SELECT replied,handled,replyAt,replyText,askedAt FROM pcmt WHERE facebookId=?').get(f)});
  const one=row('501');
  assert.deepEqual([one.replied,one.handled,one.replyAt,one.replyText],[1,1,0,'dạ còn']);
  assert.ok(Math.abs(Date.now()-4*864e5-one.askedAt)<6e4);
  assert.equal(row('502').replied,0,'người lạ trả lời thì vẫn còn chờ');
  assert.equal(row('503').replied,0);
  assert.ok(row('503').replyAt>0);
  assert.ok(!seen.newBuyers.some(c=>c.id==='501'),'câu đã trả lời không báo khách mới');
  assert.equal(store.waitingComments(p,result,s).some(c=>c.id==='501'),false);
});

test('Câu của em chỉ tính cho đúng người được trả lời, và phải nằm sau câu họ hỏi',()=>{
  const {answerTo}=require('../src/comment-replies');
  const c=(id,author,order,parentId='')=>({id,author,order,parentId,reply:!!parentId,text:'giá nhiêu ạ'});
  const an=c('1','An',0), binh=c('8','Bình Lê',1,'1'), late=c('9','An',3,'1'), all=[an,binh,late,c('2','Chi',4)];
  const who=text=>{const own=[{parentId:'1',order:2,text}];return all.filter(x=>answerTo(x,own,all)).map(x=>x.id);};
  assert.deepEqual(who('An 500k nha'),['1'],'trả lời An thì Bình vẫn còn chờ');
  assert.deepEqual(who('Binh Lê, dạ còn em ib'),['8'],'trả lời Bình thì An vẫn còn chờ');
  assert.deepEqual(who('dạ còn nha'),['8'],'không ghi tên thì tính cho người ngay phía trên');
  assert.ok(answerTo(an,[{parentId:'1',order:1,text:'dạ còn nha'}],[an]));
});

test('Mở phản hồi thu gọn: không dừng sớm vì khách chưa ai trả lời, không bấm ra ngoài bài',async t=>{
  const {openReplies}=require('../src/comment-replies'), page=await browser.newPage(); t.after(()=>page.close());
  page.waitForTimeout=async()=>{};
  const row=(i,more='')=>`<div><div role="article" aria-label="Bình luận dưới tên K${i}" data-lcr-comment="${i}">giá?</div>${more}</div>`;
  const button='<div role="button" onclick="clicks.push(this.innerText);this.remove()">Xem 1 phản hồi</div>';
  await page.setContent(`<script>clicks=[]</script><div data-lcr-post>${row(0)+row(1)+row(2)+[3,4,5,6].map(i=>row(i,button)).join('')}</div>`);
  assert.equal(await openReplies(page,['0','1','2','3','4','5','6']),3,'mỗi lần mở bài bấm tối đa 3 nút');
  await page.setContent(`<script>clicks=[]</script><div role="button" onclick="clicks.push(1)">Huy đã trả lời bạn: ok nha</div><div role="main">${row(0)}</div>`);
  assert.equal(await openReplies(page,['0']),0);
  assert.equal(await page.evaluate(()=>clicks.length),0);
});
