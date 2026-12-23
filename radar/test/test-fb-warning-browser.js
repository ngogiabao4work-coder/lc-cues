'use strict';
// Cảnh báo của Facebook phải bắt được, chữ trong bài và bình luận của người khác thì không.
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
if(!require('./has-browser')())return;
const dir=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lc-warn-'));
process.env.LCR_DATA_DIR=dir; process.env.LCR_TEST='1';
const {chromium}=require('playwright-core'), {findWarning}=require('../src/fb-warning'), {postToGroup}=require('../src/poster');
let browser;
test.before(async()=>{browser=await chromium.launch({executablePath:process.env.LCR_CHROME});});
test.after(async()=>{await browser?.close();fs.rmSync(dir,{recursive:true,force:true});});
const S='nhớ xác minh danh tính người bán, bạn tạm thời giữ cọc';

test('chữ của người dùng không bị coi là cảnh báo',async t=>{
  const page=await browser.newPage();t.after(()=>page.close());
  for(const html of [
    `<div role="feed"><div>${S}</div></div>`,
    `<div role="article"><h3>Khách</h3><span lang="vi">${S}</span></div>`,
    `<div aria-posinset="1">${S}</div>`,
    `<div role="dialog"><h2>Bài viết</h2><div data-ad-rendering-role="story_message">${S}</div><div role="article">${S}</div></div>`,
    `<div role="dialog"><div role="textbox" contenteditable="true">${S}</div></div>`,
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
  assert.ok(fs.statSync(error.shot).size>0);
});
