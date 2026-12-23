'use strict';
// Cảnh báo của Facebook phải bắt được, chữ trong bài và bình luận của người khác thì không.
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
if(!require('./has-browser')())return;
const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lc-warn-'));
process.env.LCR_DATA_DIR=dir; process.env.LCR_TEST='1';
const {chromium}=require('playwright-core'), {findWarning,pageText}=require('../src/fb-warning'), {postToGroup,commentOnPost}=require('../src/poster');
let browser;
test.before(async()=>{browser=await chromium.launch({executablePath:process.env.LCR_CHROME});});
test.after(async()=>{await browser?.close();fs.rmSync(dir,{recursive:true,force:true});});
const S='nhớ xác minh danh tính người bán, bạn tạm thời giữ cọc';

test('chữ của người dùng không bị coi là cảnh báo',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  for(const html of [
    `<div role="feed"><div>${S}<div data-ad-preview="message">Bài mẫu</div></div></div>`,
    `<div role="article"><h3>Khách</h3><span lang="vi">${S}</span></div>`,
    `<div aria-posinset="1">${S}</div>`,
    `<div role="dialog"><h2>Bài viết</h2><div data-ad-rendering-role="story_message">${S}</div><div role="article">${S}</div></div>`,
    `<h2>Giới thiệu</h2><span>Không đăng bài đi ngược lại tiêu chuẩn cộng đồng. Admin giới hạn số lần đăng. ${S}</span>`,
    '<div>Các bạn tạm thời không đăng bài bán trong tuần này. Mã 9991390008999</div>',
    `<div role="dialog" aria-label="Đoạn chat với Khách">${S}</div>`,
    `<div role="dialog"><a href="/messages/t/1">Khách</a>${S}<div role="textbox"></div></div>`,
    `<div role="dialog"><div role="textbox" contenteditable="true">${S}</div></div>`,
    `<div style="visibility:hidden">${S}</div>`,
    `<div hidden>${S}</div><script>"${S}"</script>`]){
    await page.setContent(html);
    assert.equal(await findWarning(page),null,html);
  }
});

test('cảnh báo thật vẫn bắt được, kể cả khung báo nằm trong bài',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  for(const [html,word] of [
    ['<div>Bạn <b>tạm thời</b> bị chặn</div>','tạm thời bị chặn'],
    ['<div role="dialog">Hãy&nbsp;xác nhận<br> danh tính</div>','xác nhận danh tính'],
    ['<div role="article">Bài mẫu<div role="alert">Tài khoản của bạn đã bị hạn chế</div></div>','tài khoản của bạn đã bị hạn chế'],
    ['<div role="feed"><div>Bạn tạm thời không thể bình luận</div><div role="article">Bài mẫu</div></div>','bạn tạm thời không'],
    ['<div role="article">Bài mẫu<div aria-live="polite">Account restricted</div></div>','account restricted'],
    ['<span style="display:contents">Hãy xác nhận danh tính của bạn</span>','xác nhận danh tính của bạn'],
    ['<div role="dialog"><a href="/messages/t/1">Nhắn tin</a><div role="article">Bài mẫu</div><div role="textbox"></div><p>Hãy xác nhận danh tính</p></div>','xác nhận danh tính'],
    ['<div role="dialog" aria-label="Messenger"><div role="alert">Bạn tạm thời bị chặn</div></div>','tạm thời bị chặn'],
    ['<div role="article">Bài mẫu</div><div>Bài viết của bạn đi ngược lại Tiêu chuẩn cộng đồng</div>','bài viết của bạn đi ngược lại'],
    ['<div role="alert">Bài này đi ngược lại Tiêu chuẩn cộng đồng</div>','đi ngược lại tiêu chuẩn cộng đồng'],
    ['<div role="feed"><div>Bài mẫu</div></div><div>You’re temporarily blocked from posting</div>',"you're temporarily blocked"]]){
    await page.setContent(html);
    assert.equal((await findWarning(page))?.word,word,html);
  }
});

test('gặp cảnh báo thật thì dừng, có câu xung quanh và ảnh chụp',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  page.waitForTimeout=async()=>{};
  let body=`<div role="feed"><div role="article">${S}</div></div>`;
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body}));
  const run=()=>postToGroup(page,'https://www.facebook.com/groups/g1','Bán cây mẫu',[],{gid:'g1',presence:0,dry:true});
  assert.match((await run()).msg,/Không thấy ô/);
  body='<div role="dialog">Rất tiếc, bạn tạm thời không thể đăng bài trong nhóm.</div>';
  const error=await run().then(()=>null,e=>e);
  assert.equal(error.blocked,true);
  assert.match(error.around,/Rất tiếc, bạn tạm thời không thể đăng/);
  assert.deepEqual([error.url,error.login],['https://www.facebook.com/groups/g1',false]);
  assert.ok(fs.statSync(error.shot).size>0);
});

test('cảnh báo hiện ngay trong bài sau khi app gửi vẫn bắt được, chữ cũ và chữ của mình thì không',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  await page.setContent(`<div role="article">${S}<div role="article" id="c"></div></div>`);
  const before=await pageText(page), put=text=>page.evaluate(x=>{document.querySelector('#c').textContent=x;},text);
  assert.equal(await findWarning(page,{before}),null);
  await put('Bạn tạm thời bị chặn bình luận');
  assert.equal(await findWarning(page),null);
  assert.equal((await findWarning(page,{before}))?.word,'tạm thời bị chặn');
  await put('khách khác: nhớ xác minh danh tính nha');
  assert.equal(await findWarning(page,{before}),null,'bình luận mới của người khác');
  await put('em bạn tạm thời bị chặn hả');
  assert.equal(await findWarning(page,{before,mine:'em bạn tạm thời bị chặn hả'}),null);
  await put('em xác minh danh tính rồi nha');
  assert.equal(await findWarning(page,{before,mine:'em xác minh danh tính rồi nha'}),null);
});

test('gửi bình luận xong bị chặn ngay dưới ô thì dừng, không chụp được ảnh cũng vẫn dừng',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  page.waitForTimeout=async()=>{};
  page.screenshot=async()=>{throw new Error('hết chỗ');};
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<div role="article"><div>${S}</div>
    <div role="textbox" contenteditable="true" aria-label="Viết bình luận" onkeydown="if(event.key==='Enter'){event.preventDefault();this.nextElementSibling.textContent='Bạn tạm thời bị chặn bình luận'}"></div><div></div></div>`}));
  await page.goto('https://www.facebook.com/groups/g1/posts/1');
  const error=await commentOnPost(page,'còn nha').then(r=>r,e=>e);
  assert.equal(error.blocked,true,String(error));
  assert.match(error.around,/tạm thời bị chặn bình luận/);
  assert.equal(error.shot,undefined);
});
