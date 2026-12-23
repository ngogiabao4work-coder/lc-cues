'use strict';
if (!require('./has-browser')()) return;

const fs=require('node:fs'), path=require('node:path'),os=require('node:os');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tmp-web-'))
const root=path.join(temp,'drive')
process.env.LCR_DATA_DIR=temp
process.env.LCR_DB=path.join(temp,'demo.db')
process.env.LCR_TEST='1'
process.env.LCR_NO_OPEN='1'
process.env.PORT='0'
const {DB}=require('../src/db')
const db=new DB(process.env.LCR_DB)
db.saveSettings({driveRoot:root,driveAutoCreate:false,notionToken:'',autoStart:false})
const demo=['Chuôi Mộc','Ngọn Carbon','Bao hai ngăn','Phá nhảy','Chuôi Mẫu X']
for (const [i,name] of demo.entries()){
 const type=['Chuôi','Ngọn','Bao','Phá nhảy','Chuôi'][i]
 const dir=path.join(root,i===4?'Đã Bán':'Kho',type,'00'+(i+1)+' '+name)
 fs.mkdirSync(dir,{recursive:true})
 for(const f of ['logo-41-dark.png','og-cover.jpg'])fs.copyFileSync(path.join(__dirname,'../src/web/template/assets/img',f),path.join(dir,f))
 const spec={type,brand:'LC',condition:96,joint:'Radial',spa:false,tip:'Da',size:'2 × 4'}
 db.db.prepare('INSERT INTO items(id,name,price,status,stt,webSpec) VALUES (?,?,?,?,?,?)').run(String(i+1).repeat(32),name,[3400000,1200000,2200000,10800000,2400000][i],i===4?'Đã bán':'Còn hàng',i+1,JSON.stringify(spec))
}
const store=new (require('../src/poster').PostStore)(db);
const kgJob=store.saveJob({kind:'kygui',title:'Ký gửi mẫu',price:2000000,active:true});
new (require('../src/consign').Consign)({poster:{store}});
db.db.prepare("INSERT INTO kg_item(owner,dir,name,job,asking,due) VALUES(?,?,?,?,?,?)")
  .run('Nội bộ','Ký gửi/Mẫu/Cơ','Ký gửi mẫu',kgJob.id || kgJob,2000000,1350000);
for (const n of [1,3]) store.saveJob({title:'Bài mẫu '+n,itemId:String(n).repeat(32),active:true});
const source='f'.repeat(32);
db.saveSettings({notionSyncedSource:source});
db.db.close()
// Chỉ giả lập giao tiếp Notion, giữ nguyên API HTTP và SQLite ở thư mục thử.
const notionPage={parent:{data_source_id:source},last_edited_time:'2026-01-01T00:00:00Z',
  properties:{'Giá bán đề xuất':{type:'number',number:3400000},'Giá up':{type:'number',number:null},'Giá web':{type:'number',number:null}}};
let failNext=false;
require('../src/inventory-sync').InventorySync.prototype.writableScope=()=>source;
require('../src/match').notionRequestPaced=async(_,path,method,body)=>{
  if(method==='PATCH'){
    if(failNext){failNext=false;throw Error('Mất mạng giả lập');}
    for(const [key,value] of Object.entries(body.properties)) notionPage.properties[key]={type:'number',...value};
  }
  return structuredClone(notionPage);
};
const probe=require('node:net').createServer();probe.listen(0,'127.0.0.1',()=>{process.env.PORT=String(probe.address().port);probe.close(()=>{
const {server}=require('../server')
server.once('listening',async()=>{
 const url='http://127.0.0.1:'+server.address().port
 const api=async (p,body)=>{
   const r=await fetch(url+p,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})
   assert.equal(r.status,200,p+' '+r.status)
   return r.json()
 }
 try{
   const state=await api('/api/web/status')
   assert.ok(state.rows.some(r=>r.code==='001'&&r.displayPrice===3550000))
   const built=await api('/api/web/build',{})
   console.log(built)
   assert.equal(built.count,4)
   const published=await api('/web-preview/catalog.json')
   assert.deepEqual(published.products.map(p=>p.code),['002','003','001','004'])
   assert.equal(published.sold[0].code,'005')
   console.log('SQLite + HTTP + web-preview OK')
   await check(url)
   process.exit(0)
 }catch(e){console.error(e);process.exit(1)}
})
})})

const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
async function check(url) {
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
  const errors=[];
  try {
    const page=await browser.newPage({viewport:{width:1400,height:900}});
    page.setDefaultTimeout(8500);
    page.on('pageerror',e=>{errors.push(e.message);console.log('JS',e.message);});
    page.on('dialog',d=>d.dismiss());
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText: v=>{window.copied=v;},write: async a=>{window.copied=(await a[0].getType('image/png')).type;}
      }});
    });
    let scans=0, gaRequests=0;
    page.on('request', request=>{
      if (request.url().startsWith(url+'/api/web/status')) scans++;
      if(request.url().includes('googletagmanager.com')) gaRequests++;
    });
    await page.route('https://www.googletagmanager.com/**',route=>route.abort());
    await page.goto(url+'/#web');
    assert.ok(await page.evaluate(async () => {
      const title = getComputedStyle(document.querySelector('.top h1'));
      const fonts = await document.fonts.load('500 22px Spectral', 'Quản trị web');
      return title.fontFamily.includes('Spectral') && fonts.length > 0;
    }), 'Tiêu đề Radar tải được Spectral tiếng Việt');
    const web=page.locator('#web'), btn=k=>web.locator('[data-web="'+k+'"]').first();
    const tab=async i=>{
      const target=web.locator('[data-web="tab"][data-index="'+i+'"]');
      if(!await target.isVisible()) await web.locator('#webMore').click();
      await target.click();
      await web.locator('[data-web="tab"][data-index="'+i+'"][aria-pressed=true]').waitFor();
    };
    const input=k=>web.locator('[name="'+k+'"]').first();
    const snap=async name=>{if(process.env.LCR_WEB_SHOT)await page.screenshot({path:process.env.LCR_WEB_SHOT+'/'+name+'.png'});};
    await web.locator('.wsummary').waitFor();
    assert.equal(await web.locator('[data-web=tab]').count(),9);
    assert.equal(await web.locator('.wtabs button:visible').count(),4);
    assert.equal(scans,0);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(248, 242, 228)');
    await snap('web-dashboard');
    await tab(0);
    await web.locator('tbody tr').first().waitFor();
    assert.equal(await web.locator('tbody tr').count(),4);
    await web.locator('.wthumb').first().evaluate(img=>img.decode());
    await snap('web-stock');
    await web.locator('[name=compare]').first().check();
    await web.locator('[name=compare]').nth(1).check();
    await btn('compare').click();
    await btn('viewCompare').waitFor();
    assert.ok(await btn('copyCompare').isDisabled());
    await btn('viewCompare').click();
    const comparison=web.locator('a[href^="/web-preview/so-sanh/"]');
    await comparison.waitFor();
    const compareUrl=url+await comparison.getAttribute('href');
    const local=await browser.newPage({viewport:{width:390,height:844}});
    await local.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
    await local.goto(compareUrl);
    assert.equal(await local.locator('article').count(),2);
    await local.locator('article img').first().evaluate(img=>img.decode());
    assert.ok(await local.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await local.close();
    await input('missing').check();
    assert.equal(await web.locator('tbody tr').count(),1);
    await input('missing').uncheck();
    await input('search').fill('001');
    await btn('copy').click();
    assert.equal(await page.evaluate(()=>window.copied),'https://lccues.com/p/001/');
    await btn('edit').click();
    const prices=web.locator('#wprices');
    await prices.locator('[data-pr-key=web]').fill('3m65');
    await prices.locator('[data-pr-save]').click();
    await prices.getByText('Đã lưu lên Notion',{exact:true}).waitFor();
    assert.equal(notionPage.properties['Giá web'].number,3650000);
    await input('gridCover').check();
    await btn('right').click();
    assert.ok(await web.locator('[name=gridCover]').nth(1).isChecked());
    await snap('web-edit');
    await web.locator('button[type=submit]').click();
    await web.getByText('3.650.000 đ',{exact:true}).waitFor();
    const view=async()=>await (await page.request.get(url+'/api/web/status')).json();
    const edited=(await view()).rows.find(r=>r.code==='001');
    assert.equal(edited.photos[0],'og-cover.jpg');
    assert.equal(edited.prefs.gridCover,edited.photos[1]);
    await btn('toggle').click(); await web.getByText('Đã ẩn',{exact:true}).waitFor();
    await btn('toggle').click(); await web.getByText('Đang bật',{exact:true}).waitFor();
    const prevScans=scans;
    await tab(1);
    await input('driveRoot').waitFor();
    assert.equal(scans,prevScans);
    await snap('web-media');
    await btn('media').click();
    await input('videos').waitFor();
    await btn('cancel').click();
    await tab(2);
    await web.locator('[name=appearance][value=olive]').check();
    await btn('saveOnly').click();
    await page.waitForFunction(()=>!document.querySelector('#web [aria-busy=true]'));
    await tab(5);
    await tab(2);
    assert.equal(await web.locator('[name=appearance]:checked').inputValue(),'olive');
    await web.locator('[name=appearance][value=classic]').check();
    await input('columns').selectOption('3');
    await btn('saveOnly').click();
    await web.locator('[data-form=site] button[type=submit]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('#web [aria-busy=true]'));
    await tab(6);
    const bg = web.locator('.bg-panel');
    await bg.locator('[data-bg=stock]').click();
    await bg.locator('[data-photo="0"]').click();
    await bg.locator('[data-index="0"]').waitFor();
    await bg.locator('[type=file]').setInputFiles(path.join(__dirname,'../src/web/template/assets/img/logo-41-dark.png'));
    await bg.locator('[data-index="1"]').waitFor();
    await bg.locator('[data-field=title]').fill('Ảnh nền thử');
    await bg.locator('[data-bg=left]').click();
    await bg.locator('[data-field=zoom]').fill('130');
    await bg.locator('.bg-time input').fill('4');
    const heroFrame = page.frameLocator('#web iframe');
    await heroFrame.locator('#hero-name').getByText('Ảnh nền thử').waitFor();
    // Khung xem trước đổi tên trước, ảnh mới hiện sau một nhịp.
    await heroFrame.locator('#hero-art img.show[style*="scale(1.3)"]').waitFor({timeout:10000});
    assert.equal((await view()).config.site.backgrounds.slides.length,0);
    await bg.locator('[data-bg=remove]').click();
    await bg.locator('[data-bg=remove]').click();
    await input('pick0').selectOption('002');
    const before=await view();
    await input('heroTitle').fill('Thử giao diện');
    await page.frameLocator('#web iframe').getByText('Thử giao diện',{exact:true}).waitFor();
    assert.equal((await view()).config.site.hero.title,before.config.site.hero.title);
    const homeSaved=page.waitForResponse(resp=>resp.url().endsWith('/api/web/overview'));
    await web.locator('button[type=submit]').click();
    await homeSaved;
    const frame=page.frameLocator('#web iframe');
    await frame.getByText('Thử giao diện',{exact:true}).waitFor();
    await frame.locator('#picked a[href="#p-002"]').waitFor();
    assert.equal((await view()).config.site.layout.columns,3);
    assert.equal((await view()).config.site.layout.appearance,'classic');
    assert.equal(await frame.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(248, 243, 232)');
    await snap('web-preview');
    await tab(7);
    await input('policyText').fill('Nội dung chính sách mẫu');
    await input('policyShow').check();
    await input('area').fill('Khu vực mẫu');
    const policySaved=page.waitForResponse(resp=>resp.url().endsWith('/api/web/overview'));
    await web.locator('button[type=submit]').click();
    await policySaved;
    await frame.locator('#terms-text').getByText('Nội dung chính sách mẫu').waitFor();
    await tab(8);
    await input('seoTitle').fill('Trang thử LC');
    await input('analyticsId').fill('G-TESTCODE00');
    await input('analyticsOn').check();
    await snap('web-seo');
    const result=page.waitForResponse(resp=>resp.url().endsWith('/api/web/overview'));
    await web.locator('button[type=submit]').click();
    await result;
    const saved=await view();
    assert(saved.config.analyticsOn);
    assert.equal(saved.config.site.policy.text,'Nội dung chính sách mẫu');
    assert.equal(saved.config.site.contact.area,'Khu vực mẫu');
    await tab(3);
    await input('buyer').fill('Khách thử');
    await input('contact').fill('Messenger');
    await web.locator('[data-form=invoice] button[type=submit]').click();
    await btn('copyImage').click();
    await page.waitForFunction(()=>window.copied==='image/png');
    await btn('copyText').click();
    assert.match(await page.evaluate(()=>window.copied),/hóa đơn/);
    await snap('web-bill');
    const lines=web.locator('.wbillLine');
    const exportButton=web.locator('[data-form=invoice] button[type=submit]');
    await btn('addLine').click();
    assert.equal(await lines.count(),2);
    assert.equal(await web.locator('#wresult img').count(),0);
    const firstId=await input('id').inputValue();
    assert.ok(await lines.nth(1).locator('option[value="'+firstId+'"]').isDisabled());
    await lines.nth(1).locator('select').selectOption('kg:1');
    assert.equal(await lines.nth(1).locator('[name=price]').inputValue(),'2000000');
    await btn('manualLine').click();
    await lines.last().locator('[name=manualName]').fill('Phấn xanh');
    await lines.last().locator('[name=price]').fill('50k');
    await input('price').fill('3m5');
    await input('ship').fill('30k');
    await input('payMode').selectOption('coc');
    await input('deposit').fill('500k');
    await input('facebookLink').fill('facebook.com/demo.buyer');
    assert.match(await web.locator('#wbillTotal').innerText(),/5\.580\.000/);
    await input('discount').fill('6m');
    assert.match(await web.locator('#wbillTotal').innerText(),/Chiết khấu lớn hơn/);
    await input('discount').fill('200k');
    assert.match(await web.locator('#wbillTotal').innerText(),/5\.380\.000/);
    assert.match(await web.locator('#wbillTotal').innerText(),/4\.880\.000/);
    assert.equal(await input('template').inputValue(),'bien-nhan');
    const calls=[];
    page.on('request',r=>{if (r.url().endsWith('/invoice-confirm')) calls.push(r.url());});
    await exportButton.click();
    await btn('copyText').waitFor();
    const text=await web.locator('.wbillText').innerText();
    assert.match(text,/KG001/);
    assert.match(text,/Phấn xanh/);
    assert.match(text,/4\.880\.000/);
    assert.match(text,/Chiết khấu 200\.000/);
    assert.doesNotMatch(text,/1\.350\.000|Nội bộ/);
    await snap('web-mixed');
    await btn('confirmBill').click();
    assert.equal(calls.length,0);
    await input('discount').fill('0');
    assert.equal(await web.locator('#wresult img').count(),0);
    await input('discount').fill('200000');
    await exportButton.click();
    await btn('copyText').waitFor();
    for(const width of [320,390,768,1100,1366]) {
      await page.setViewportSize({width,height:900});
      assert.ok(await web.locator('.wbill').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Tràn '+width);
      if(width===390) await snap('web-mixed-narrow');
    }
    await lines.last().locator('button').click();
    assert.equal(await web.locator('#wresult button').count(),0);
    await lines.last().locator('button').click();
    assert.equal(await lines.count(),1);
    await input('payMode').selectOption('ck');
    await input('deposit').fill('');
    await input('ship').fill('');
    await input('hidePrice').check();
    assert.equal(await web.locator('#wresult img, #wresult a, #wresult button').count(), 0);
    await page.setViewportSize({width:390,height:844});
    await input('template').selectOption('');
    await web.locator('[data-form=invoice] button[type=submit]').click();
    await btn('copyText').click();
    assert.doesNotMatch(await page.evaluate(()=>window.copied), /\d\.\d{3}\.\d{3}/);
    await input('buyer').fill('Khách thứ hai');
    assert.equal(await web.locator('#wresult img, #wresult a, #wresult button').count(), 0);
    await web.locator('[data-form=invoice] button[type=submit]').click();
    await btn('copyImage').waitFor();
    await page.setViewportSize({width:1366,height:900});
    await tab(4);
    await btn('deploy').click(); // Hủy hộp thoại. Không cho phép gọi CLI trong bài này.
    assert.equal((await view()).published,null);
    await page.setViewportSize({width:390,height:844});
    await tab(0);
    await web.locator('tbody').waitFor();
    assert.ok(await web.locator('table').evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
    await snap('web-phone');
    await checkPrices(page,url,snap);
    await page.goto(url+'/web-preview/');
    await page.locator('#grid a').first().waitFor();
    assert.equal(await page.title(),'Trang thử LC');
    assert.equal(gaRequests,0);
    await page.goto(url+'/web-preview/p/002/');
    await page.locator('#i-name').waitFor();
    assert.equal(await page.locator('#i-name').textContent(),'Ngọn Carbon');
    assert.match(await page.locator('.pending-spec').textContent(),/Hỏi về #002/);
    assert.equal(await page.locator('#i-spec .muted').count(),0);
    // Mô phỏng tên miền bằng bản thử trên máy. Chặn toàn bộ yêu cầu ra Google.
    await page.route('https://lccues.com/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      const response=await page.request.get(url+'/web-preview'+path);
      await route.fulfill({response});
    });
    await Promise.all([
      page.waitForRequest('https://www.googletagmanager.com/**'),
      page.goto('https://lccues.com/')
    ]);
    await page.waitForFunction(()=>window.dataLayer?.length===2);
    assert.equal(gaRequests,1);
    assert.equal(await page.evaluate(()=>window.dataLayer[1][1]),'G-TESTCODE00');
    await page.locator('#picked a').click();
    await page.waitForFunction(()=>window.dataLayer.some(row=>row[1]==='view_item'));
    assert.equal(await page.evaluate(()=>window.dataLayer.at(-1)[2].items[0].item_id),'002');
    await page.locator('#i-zalo').evaluate(a=>{
      a.addEventListener('click',e=>e.preventDefault(),{once:true});
      a.click();
    });
    assert.deepEqual(await page.evaluate(()=>Array.from(window.dataLayer.at(-1))),
      ['event','contact_click',{method:'zalo',item_id:'002'}]);
    assert.deepEqual(errors,[]);
    console.log('OK · 9 mục Web, nền kem, GA4 không tải lúc xem trước, giá đè, ảnh bìa, xem trước, link thiếu, PNG và clipboard');
  } finally {await browser.close();}
}

async function checkPrices(page,url,snap){
  await page.goto(url+'/#warehouse/prices');
  const box=page.locator('#prices'), rows=box.locator('[data-pr-row]');
  const item=rows.filter({hasText:'Chuôi Mộc'}), kg=rows.filter({hasText:'Ký gửi mẫu'});
  await kg.waitFor();
  const active=box.getByRole('tab',{name:/Đang đăng/}),idle=box.getByRole('tab',{name:/Chưa đăng/});
  assert.equal(await box.getByRole('tab').count(),2);
  assert.equal(await active.getAttribute('aria-selected'),'true');
  assert.equal(await rows.count(),3);
  assert.equal(await idle.locator('span').innerText(),'2');
  assert.equal(await kg.locator('[data-pr-key=web]').count(),0);
  assert.equal(await item.locator('[data-pr-key=web]').inputValue(),'3m65');
  if(process.env.LCR_WEB_SHOT) await page.waitForFunction(()=>!document.querySelector('#flash') || getComputedStyle(document.querySelector('#flash')).opacity==='0');
  await snap('prices-phone');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:1366,height:900});
  await snap('prices-desktop');
  await kg.locator('[data-pr-key=up]').fill('900k');
  await box.locator('#pr_type').selectOption('chuoi');
  assert.equal(await rows.count(),1);
  assert.match(await item.locator('.pr-category').innerText(),/Chuôi.*1 món/s);
  await box.locator('#pr_type').selectOption('');
  assert.equal(await kg.locator('[data-pr-key=up]').inputValue(),'900k');
  await idle.click();
  assert.equal(await rows.count(),2);
  assert.equal(await kg.count(),0);
  assert.equal(await box.locator('#pr_saveAll').isDisabled(),true);
  const idlePrice=rows.first().locator('[data-pr-key=up]');
  await idlePrice.fill('1tr2');
  await idle.press('ArrowLeft');
  assert.equal(await kg.locator('[data-pr-key=up]').inputValue(),'900k');
  await active.press('End');
  assert.equal(await idlePrice.inputValue(),'1tr2');
  await active.click();
  await box.locator('#pr_filter').selectOption('web');
  assert.equal(await rows.count(),1);
  await box.locator('#pr_filter').selectOption('');
  await box.locator('#pr_find').fill('chuoi moc');
  assert.equal(await rows.count(),1);
  await item.locator('[data-pr-key=dang]').fill('7m5');
  assert.equal(await item.locator('[data-pr-key=up]').getAttribute('placeholder'),'= 7m5');
  const kept=item.locator('[data-pr-kept]');
  assert.match(await kept.innerText(),/^Giá web vẫn 3\.650\.000 \(đặt riêng\)\s*Để tự tính$/);
  await kept.getByRole('button',{name:'Để tự tính'}).click();
  assert.equal(await item.locator('[data-pr-key=web]').inputValue(),'');
  assert.equal(await item.locator('[data-pr-key=web]').getAttribute('placeholder'),'Tự tính 7m8');
  assert.equal(await kept.isVisible(),false);
  await item.locator('[data-pr-key=web]').fill('3m65');
  assert.equal(await kept.isVisible(),true);
  await box.locator('#pr_find').fill('');
  assert.equal(await kg.locator('[data-pr-key=up]').inputValue(),'900k');
  failNext=true;
  await box.locator('#pr_saveAll').click();
  await box.getByText(/Đã lưu 1 \/ 2 món.*Còn 1 món chưa lưu ở tab Chưa đăng\.$/).waitFor();
  await idle.click();
  assert.equal(await idlePrice.inputValue(),'1tr2');
  await idlePrice.fill('');
  await active.click();
  assert.equal(notionPage.properties['Giá bán đề xuất'].number,3400000);
  await item.getByText('Thử lại',{exact:true}).click();
  await item.getByText('Đã lưu lên Notion',{exact:true}).waitFor();
  // Trong bảng, tên món mở Hồ sơ món. Nơi khác vẫn mở hộp giá nhanh.
  assert.deepEqual(await item.evaluate(row=>{
    const real=window.itemPanel, calls=[];
    window.itemPanel={open:(...args)=>calls.push(args)};
    row.querySelector('[data-price-id]').click();
    window.itemPanel=real;
    return calls;
  }),[['1'.repeat(32),'gia']]);
  const dialog=page.locator('#pr_dialog');
  assert.equal(await dialog.isVisible(),false);
  await page.evaluate(id=>{
    window.savedPrices=[];
    window.addEventListener('pricesaved',e=>window.savedPrices.push(e.detail));
    const b=document.createElement('button');
    b.dataset.priceId=id; b.textContent='Chuôi Mộc';
    document.body.append(b); b.click(); b.remove();
  },'1'.repeat(32));
  await dialog.locator('.pr-log summary').click();
  assert.equal(await dialog.locator('.pr-log b').count(),2);
  await dialog.locator('[data-pr-key=up]').fill('1tr2');
  notionPage.properties['Giá bán đề xuất'].number=8100000;
  await dialog.locator('[data-pr-save]').click();
  await dialog.getByText('Dùng giá vừa nhập').waitFor();
  await snap('prices-confirm');
  await dialog.getByText('Giữ giá Notion').click();
  await dialog.getByText('Đã giữ giá Notion').waitFor();
  const [saved]=await page.evaluate(()=>window.savedPrices);
  assert.deepEqual([saved.id,saved.dang,saved.up,saved.web],['1'.repeat(32),8100000,null,3650000]);
  assert.ok(saved.at>0);
  assert.equal(await item.locator('[data-pr-key=dang]').inputValue(),'8m1');
  await dialog.locator('#pr_close').click();
  const kgDang=kg.locator('[data-pr-key=dang]'), kgUp=kg.locator('[data-pr-key=up]');
  await kgDang.fill('900.500');
  await kg.locator('[data-pr-save]').click();
  await kg.getByText('Đã lưu giá ký gửi').waitFor();
  assert.equal(await kgDang.inputValue(),'900500');
  await kgUp.fill('999');
  await kg.locator('[data-pr-save]').click();
  await kg.getByText('Đã lưu giá ký gửi').waitFor();
  await kgDang.fill('950k');
  await kg.getByRole('button',{name:'Bằng giá đăng'}).click();
  assert.equal(await kgUp.inputValue(),'');
  await kgUp.fill('999');
  await kgDang.fill('900500');
  assert.equal(await kgUp.getAttribute('aria-invalid'),'false');
  // Giá trong Radar vừa đổi ở nơi khác: giữ giá Radar cũng báo đủ giá và mốc đổi cho Kho.
  await kg.evaluate(async row=>{
    const id=row.dataset.prRow, now=await api('/api/prices/item?id='+encodeURIComponent(id));
    await api('/api/prices','POST',{id,prices:{dang:1100000,up:null},expected:{dang:now.dang,up:now.up,web:null}});
  });
  await kgDang.fill('1m2');
  await kg.locator('[data-pr-save]').click();
  await kg.getByRole('button',{name:'Giữ giá Radar'}).click();
  await kg.getByText('Đã giữ giá Radar').waitFor();
  assert.equal(await kgDang.inputValue(),'1m1');
  const radar=await page.evaluate(()=>window.savedPrices.at(-1));
  assert.deepEqual([radar.dang,radar.up,radar.web],[1100000,null,null]);
  assert.ok(radar.at>0);
  await page.goto(url+'/#post/wait');
  await page.locator('#pw_list [data-price-id]').first().click();
  await dialog.locator('[data-pr-key=dang]').waitFor();
  await dialog.locator('#pr_close').click();
  await page.goto(url+'/#post/wait/kg');
  console.log('Bảng giá + hộp thoại + Thử lại + lưu nhiều + xung đột OK');
}
