'use strict';
// Ô trả lời nằm ngoài khung bình luận của khách, không có aria-controls (bố cục thật của Facebook).
if(!require('./has-browser')())return;
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lc-reply-box-'));
process.env.LCR_TEST='1';
const {chromium}=require('playwright-core'), {commentOnPost}=require('../src/poster'), {describeBoxes}=require('../src/reply-box');
let browser;
test.before(async()=>{browser=await chromium.launch({executablePath:process.env.LCR_CHROME});});
test.after(async()=>{await browser?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5});});

const cmt=(slot,name,id,extra='')=>`<div role="article" aria-label="Bình luận dưới tên ${name} vào 2 phút trước" data-lcr-comment="${slot}">
  <a href="/groups/g/user/${slot}">${name}</a><span>Xin giá</span><a href="?comment_id=${id}">2 phút</a><button>Phản hồi</button></div>`;
const answer=`<div role="article" aria-label="Phản hồi dưới tên Người Khác vào 1 phút trước"><a href="/groups/g/user/9">Người Khác</a><span>hóng</span></div>`;
const box=(label,id,html='')=>`<div role="textbox" contenteditable="true" id="${id}" aria-label="${label}" style="min-height:20px">${html}</div>`;
// opened: chữ Facebook đặt sẵn trong ô vừa mở. lost: bấm Phản hồi mà không mở gì. ready: ô đã mở sẵn từ lượt trước.
async function setup(t,{opened='<p><span>Khách A</span> </p>',lost=false,ready=null,select=true,delay=0,main=true,label='Trả lời Khách A'}={}) {
  const page=await browser.newPage(); t.after(()=>page.close());
  page.waitForTimeout=ms=>new Promise(r=>setTimeout(r,delay?Math.min(ms,100):1));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html>
    <div role="dialog" aria-label="Bài viết của Chủ bài">
      <div><div id="threadA">${cmt(0,'Khách A','10')}${answer}<div id="slotA">${ready===null?'':box(label,'reply',ready)}</div></div></div>
      <div>${cmt(1,'Khách B','11')}<div id="slotB"></div></div>
      ${main?box('Bình luận dưới tên Chủ bài','main').replace('id="main"','id="main" data-lcr-comment-box'):''}
    </div>
    <div role="dialog" aria-label="Đoạn chat với Khách A"><a href="/messages/t/1">Khách A</a>${box('Tin nhắn','chat')}</div>
    <script>
      window.sent=[];
      document.addEventListener('keydown',e=>{const b=e.target.closest('[role=textbox]');if(b&&e.key==='Enter'){e.preventDefault();sent.push([b.id,b.closest('[id^=slot]')?.id||'',b.innerText.replace(/\\s+/g,' ').trim()]);b.textContent='';}});
      for(const [i,button] of [...document.querySelectorAll('button')].entries()) button.onclick=()=>{
        if(${lost}||document.querySelector('#reply'))return;
        setTimeout(()=>{
          const slot=document.querySelector(i?'#slotB':'#slotA');
          slot.innerHTML=${JSON.stringify(box('LABEL','reply','OPENED'))}.replace('LABEL',i?'Trả lời Khách B':${JSON.stringify(label)}).replace('OPENED',i?'<p><span>Khách B</span> </p>':${JSON.stringify(opened)});
          const el=slot.firstChild;el.focus();
          if(${select}&&el.querySelector('span'))getSelection().selectAllChildren(el.querySelector('span'));
        },${delay});
      };
    </script>`}));
  await page.goto('http://lcr.test/groups/g/posts/1');
  return page;
}
const A={target:0,id:'10',author:'Khách A',text:'Xin giá'}, B={target:1,id:'11',author:'Khách B',text:'Xin giá'};
const send=async(page,target=A)=>{const note={};const ok=await commentOnPost(page,'dạ còn nha',target,()=>true,()=>true,'',note);return {ok,why:note.why};};
const sent=page=>page.evaluate(()=>window.sent);
const others=page=>page.evaluate(()=>['main','chat'].map(id=>document.getElementById(id)?.textContent||''));

test('ô ngoài article, có câu trả lời xen giữa, tên đang bôi chọn: gõ đúng ô và còn đủ tên',async t=>{
  const page=await setup(t,{delay:600});
  assert.deepEqual(await send(page),{ok:true,why:undefined});
  assert.deepEqual(await sent(page),[['reply','slotA','Khách A dạ còn nha']]);
  assert.deepEqual(await others(page),['','']);
});

test('hai khách cạnh nhau: vào đúng khách được trả lời',async t=>{
  const page=await setup(t);
  assert.equal((await send(page,B)).ok,true);
  assert.deepEqual(await sent(page),[['reply','slotB','Khách B dạ còn nha']]);
});

test('ô đã mở sẵn từ lượt trước: trống hoặc chỉ có tên thì nhận, có chữ khác thì không',async t=>{
  for(const ready of ['','<p>Khách A </p>']) {
    const page=await setup(t,{ready});
    assert.equal((await send(page)).ok,true,ready);
    assert.deepEqual(await sent(page),[['reply','slotA',(ready?'Khách A ':'')+'dạ còn nha']]);
  }
  const page=await setup(t,{ready:'đang viết dở'});
  assert.equal((await send(page)).ok,false);
  assert.deepEqual(await sent(page),[]);
});

test('ô vừa mở có bản nháp thì từ chối, giữ nguyên chữ',async t=>{
  const page=await setup(t,{opened:'<p>Khách A đợi em chút</p>'});
  assert.match((await send(page)).why,/bản nháp/);
  assert.deepEqual(await sent(page),[]);
  assert.equal(await page.locator('#reply').innerText(),'Khách A đợi em chút');
});

test('không mở ra ô nào: không gõ vào ô chính, khung chat hay ô của khách bên cạnh',async t=>{
  for(const main of [true,false]) {
    const page=await setup(t,{lost:true,main});
    assert.match((await send(page)).why,/không mở ra ô trả lời/);
    assert.deepEqual(await sent(page),[]);
    assert.deepEqual(await others(page),['','']);
  }
  // Ô đang mở dưới khách A thì không được dùng để trả lời khách B.
  const page=await setup(t,{ready:''});
  assert.equal((await send(page,B)).ok,false);
  assert.deepEqual(await sent(page),[]);
});

test('chẩn đoán tả cấu trúc các ô, không chép chữ khách',async t=>{
  const page=await setup(t,{ready:'chữ riêng tư'});
  const boxes=await describeBoxes(page,0,'Khách A');
  assert.deepEqual(boxes.map(b=>[b.label,b.inDialog,b.inArticle,b.topComments,b.chat,b.main,b.content]),[
    ['Trả lời Khách A',true,false,1,false,false,'chữ khác'],
    ['Bình luận dưới tên Chủ bài',true,false,2,false,true,'trống'],
    ['Tin nhắn',true,false,2,true,false,'trống']]);
  assert.doesNotMatch(JSON.stringify(boxes),/riêng tư/);
});

test('máy quét: chữ trong khung chat không phải cảnh báo, cảnh báo thật vẫn dừng',async t=>{
  const {inPageBlocked}=require('../src/scanner'), {CHAT}=require('../src/fb-warning');
  const page=await browser.newPage(); t.after(()=>page.close());
  const hit=async html=>{await page.setContent(html);return page.evaluate(inPageBlocked,{words:['tạm thời bị chặn'],chat:CHAT});};
  const S='nick em tạm thời bị chặn';
  assert.equal(await hit(`<div role="dialog" aria-label="Đoạn chat với Khách">${S}</div>`),'');
  assert.equal(await hit(`<div role="dialog"><a href="/messages/t/1">Khách</a>${S}<div role="textbox"></div></div>`),'');
  for(const html of [`<div role="dialog">Bạn tạm thời bị chặn</div>`,`<div role="alertdialog">Bạn tạm thời bị chặn</div>`,
    `<div role="dialog" aria-label="Messenger"><div role="alert">Bạn tạm thời bị chặn</div></div>`,
    `<div role="dialog" aria-label="Đoạn chat">${S}</div><div role="dialog">Bạn tạm thời bị chặn</div>`]) assert.match(await hit(html),/tạm thời bị chặn/,html);
});

test('acc khác của chủ app đã trả lời (tên cài đặt thiếu dấu hoặc khác dấu) thì tính là đã đáp',async t=>{
  const {DB}=require('../src/db'), {PostStore}=require('../src/poster'), {inPageComments}=require('../src/comments');
  const page=await browser.newPage(); t.after(()=>page.close());
  const link='https://www.facebook.com/groups/demo/posts/123';
  const c=(cid,name,uid,text,reply='')=>`<div role="article" aria-label="${reply?'Phản hồi':'Bình luận'} dưới tên ${name} vào 1 giờ trước"><a href="/groups/demo/user/${uid}/">${name}</a>
    <span lang="vi">${text}</span><a href="/groups/demo/posts/123/?comment_id=${cid}${reply?'&reply_comment_id='+reply:''}">1 giờ</a></div>`;
  for(const [saved,shown] of [['Eric Ngô','Eric Ngo'],['Eric Ngo','Eric Ngô'],['eric ngo','Eric Ngô']]) {
    const db=new DB(':memory:'), store=new PostStore(db), x=db.db; t.after(()=>x.close());
    db.saveSettings({postReplyOn:true,postAccounts:[{id:'ba',name:'Chủ Bài'},{id:'eric',name:saved}],ownAuthors:[]});
    x.prepare("INSERT INTO ppost(id,jobId,acc,gid,status,link,text) VALUES(1,1,'ba','demo','ok',?,'Bán cây mẫu')").run(link);
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><div role="dialog" aria-label="Bài viết của Chủ Bài"><h2>Bài viết của Chủ Bài</h2>
      <a href="/photo/?fbid=23&set=pcb.123">Ảnh</a><div>${c(501,'Tên Khách',11,'giá nhiêu ạ')}${c(501,'Người Lạ',13,'hóng',601)}${c(501,shown,1,'Tên Khách 1m5 a',602)}</div>
      <div role="textbox" contenteditable="true" aria-label="Viết bình luận công khai…"></div></div>`}));
    await page.goto(link);
    const result=await page.evaluate(inPageComments,link);
    assert.equal(result.confirmed,true);
    store.observePublicationComments(x.prepare('SELECT * FROM ppost').get(),result.comments,store.settings(),result.ownComments);
    assert.deepEqual({...x.prepare("SELECT replied,handled,replyAt,replyText FROM pcmt WHERE facebookId='501'").get()},{replied:1,handled:1,replyAt:0,replyText:'1m5 a'},saved+' / '+shown);
    await page.unrouteAll();
  }
});
