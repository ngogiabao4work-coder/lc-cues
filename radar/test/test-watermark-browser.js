'use strict';
if (!require('./has-browser')()) return;
const assert=require('node:assert/strict');
const test=require('node:test');
const sharp=require('sharp');
const {chromium}=require('playwright-core');
const fixture=require('./watermark-fixture');

test('Logo trên ảnh · lưới 9 vị trí, xem bản nháp, lưu chung và ghi đè từng ảnh',async t=>{
  const {base,api,id,images}=await fixture(t);
  const browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1366,height:900}});
  page.setDefaultTimeout(8000);
  const errors=[], previews=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if (url.pathname.endsWith('watermark/preview')) previews.push(url);
    return url.origin===base ? route.continue() : route.abort();
  });
  await page.goto(base+'/#post/cfg');
  await page.locator('#po_cfgMore > summary').click();
  const settings=page.locator('#po_logo'), editor=page.locator('#pe_logo');
  const open=panel=>panel.locator('summary').click();
  const set=(panel,key)=>panel.locator('[data-key="'+key+'"]');
  const checkGrid=async(panel,pos)=>{
    const buttons=panel.locator('[data-pos]');
    assert.equal(await buttons.count(),9);
    await panel.locator('[data-pos="'+pos+'"]').click();
    assert.equal(await panel.locator('[data-pos][aria-pressed=true]').getAttribute('data-pos'),pos);
  };
  const shown=async panel=>{
    await panel.locator('.wm-stage img').waitFor();
    assert.equal(await panel.locator('.wm-stage img').evaluate(img=>img.naturalWidth),900);
  };
  const read=async route=>(await api(route)).json();
  const job=async()=> (await read('state')).jobs.find(item=>item.id===id);
  await settings.waitFor();
  assert.equal(previews.length,0);
  await open(settings);
  assert.equal(await set(settings,'on').isChecked(),false);
  await set(settings,'on').check();
  await checkGrid(settings,'tl');
  await set(settings,'sizePct').press('ArrowRight');
  await shown(settings);
  assert.equal(JSON.parse(previews.at(-1).searchParams.get('cfg')).global.sizePct,18.5);
  await settings.locator('[data-wm-preset="soft"]').click();
  assert.equal(await set(settings,'sizePct').inputValue(),'14');
  assert.equal(await set(settings,'crisp').isChecked(),false);
  await settings.locator('[data-wm-preset="clear"]').click();
  assert.equal(await set(settings,'opacity').inputValue(),'98');
  assert.equal(await set(settings,'crisp').isChecked(),true);
  await shown(settings);
  await settings.locator('.wm-zoom').click();
  assert.equal(await settings.locator('.wm-zoom').getAttribute('aria-pressed'),'true');
  assert.equal(await settings.locator('.wm-zoomed').count(),1);
  await settings.locator('.wm-zoom').click();
  assert.equal((await read('watermark')).config.on,false);
  const logo=await sharp({create:{width:300,height:200,channels:4,background:{r:10,g:20,b:30,alpha:.8}}}).png().toBuffer();
  await settings.locator('input[type=file]').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:logo});
  await settings.getByText('Đã tải logo.',{exact:false}).waitFor();
  await shown(settings);
  assert.equal(await set(settings,'logo').inputValue(),'custom');
  await set(settings,'logo').selectOption('lc51');
  await page.locator('#po_saveSettings').click();
  await page.locator('#pc_msg .up').waitFor();
  assert.equal((await read('watermark')).config.pos,'tl');
  assert.equal((await read('watermark')).config.crisp,true);
  await page.locator('#po_sub [data-p=jobs]').click();
  const edit=page.locator('[data-job-row="'+id+'"] [title="Sửa"]');
  await edit.click();
  await open(editor);
  await set(editor,'mode').selectOption('custom');
  await editor.locator('[data-wm-preset="soft"]').click();
  await checkGrid(editor,'br');
  await set(editor,'required').check();
  const thumbs=editor.locator('.wm-strip button');
  assert.equal(await thumbs.count(),2);
  await thumbs.nth(1).click();
  await editor.locator('.wm-override').selectOption('tr');
  await shown(editor);
  assert.equal(previews.at(-1).searchParams.get('img'),images[1]);
  await editor.locator('.wm-all').click();
  assert.equal(await editor.locator('.wm-dot').count(),2);
  await thumbs.first().click();
  await editor.locator('.wm-override').selectOption('off');
  await shown(editor);
  assert.equal(await editor.locator('.wm-muted').count(),1);
  assert.equal((await job()).wm.mode,'inherit');
  await page.locator('#pe_save').click();
  await page.locator('#pe_msg').getByText('Đã lưu, chưa bật đăng',{exact:false}).waitFor();
  const result=await job();
  assert.equal(result.wm.pos,'br');
  assert.equal(result.wm.crisp,false);
  assert.equal(result.wm.opacity,.60);
  assert.equal(result.wm.required,true);
  assert.deepEqual(result.wm.images,{[images[0]]:'off',[images[1]]:'tr'});
  await page.reload();
  await edit.click();
  await open(editor);
  await shown(editor);
  assert.equal(await editor.locator('.wm-override').inputValue(),'off');
  await page.setViewportSize({width:640,height:844});
  assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.deepEqual(errors,[]);
});

test('Chạy thử trên Chrome · chèn sau khi cắt, gắn đúng tệp, không bấm đăng, giữ ảnh gốc',async t=>{
  const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
  const {createHash}=require('node:crypto');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-logo-dry-'));
  process.env.LCR_DATA_DIR=dir;
  process.env.LCR_TEST='1';
  const {DB}=require('../src/db');
  const {PostStore,AccountRunner}=require('../src/poster');
  const db=new DB(':memory:');
  t.after(()=>{db.db.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  const store=new PostStore(db);
  db.saveSettings({postImgVary:true,postPresence:0,postWatermark:{on:true,color:'light',jitter:false}});
  const id=store.saveJob({title:'Kiểm tra',acc:'ba',active:false,captions:{ba:'Ảnh thử'}});
  const original=await sharp({create:{width:1000,height:800,channels:3,background:'#303030'}}).png().toBuffer();
  const [name]=store.addImages(id,[{name:'test.png',data:original.toString('base64')}]);
  store.setWatermark(id,{mode:'custom',required:true,images:{[name]:'tl'}});
  const job=store.job(id);
  const hash=()=>createHash('sha256').update(fs.readFileSync(store.imagePaths(job)[0])).digest('hex');
  const before=hash();
  const browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const runner=new AccountRunner({store,db},{id:'ba',name:'Thử'});
  const ctx=runner.ctx=await browser.newContext();
  const page=runner.page=await ctx.newPage();
  const url='http://mock.invalid/groups/1/';
  await ctx.route('**/*',route=>route.request().url()!==url ? route.abort() : route.fulfill({
    contentType:'text/html; charset=utf-8',body:`<!doctype html>
      <button onclick="document.querySelector('div').hidden=false">Viết gì đó</button>
      <div role="dialog" hidden>
        <div role="textbox" contenteditable="true" style="min-height:40px"></div>
        <input type="file" multiple>
        <img alt="Bản xem trước">
        <button onclick="window.sent=true">Đăng</button>
      </div>
      <script>
        document.querySelector('input').onchange=e=>{
          const file=e.target.files[0];
          document.querySelector('img').src=URL.createObjectURL(file);
          const reader=new FileReader();
          reader.onload=()=>{window.attachment=reader.result};
          reader.readAsDataURL(file);
        };
      </script>`
  }));
  // DOM giả sẵn sàng ngay. Đợi đọc xong tệp thay vì chờ mạng xã hội.
  page.waitForTimeout=async ()=>{
    if (await page.locator('input[type=file]').evaluate(el=>el.files.length)) {
      await page.waitForFunction(()=>window.attachment);
    }
  };
  const result=await runner.postOne(job,{gid:'1',name:'Thử',url},{dry:true});
  assert.equal(result.status,'thu',result.msg);
  assert.equal(await page.evaluate(()=>!!window.sent),false);
  const buffer=Buffer.from((await page.evaluate(()=>window.attachment)).split(',')[1],'base64');
  const {width,height}=await sharp(buffer).metadata();
  assert.ok(width<1000 && height<800);
  const maximum=async (left,top)=> (await sharp(await sharp(buffer).extract({left,top,width:200,height:200})
    .png().toBuffer()).stats()).channels[0].max;
  assert.ok(await maximum(0,0)>180);
  assert.ok(await maximum(width-200,height-200)<100);
  assert.equal(hash(),before);
  assert.deepEqual(fs.readdirSync(path.join(dir,'post-tmp')),[]);
});
