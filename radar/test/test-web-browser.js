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
db.db.close()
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
    const web=page.locator('#web'), btn=k=>web.locator('[data-web="'+k+'"]').first();
    const tab=async i=>{
      await web.locator('[data-web="tab"][data-index="'+i+'"]').click();
      await web.locator('[data-web="tab"][data-index="'+i+'"][aria-pressed=true]').waitFor();
    };
    const input=k=>web.locator('[name="'+k+'"]').first();
    const snap=async name=>{if(process.env.LCR_WEB_SHOT)await page.screenshot({path:process.env.LCR_WEB_SHOT+'/'+name+'.png'});};
    await web.locator('.wsummary').waitFor();
    assert.equal(await web.locator('[data-web=tab]').count(),9);
    assert.equal(scans,0);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(248, 243, 232)');
    await snap('web-dashboard');
    await tab(0);
    await web.locator('tbody tr').first().waitFor();
    assert.equal(await web.locator('tbody tr').count(),4);
    await web.locator('.wthumb').first().evaluate(img=>img.decode());
    await snap('web-stock');
    await input('missing').check();
    assert.equal(await web.locator('tbody tr').count(),1);
    await input('missing').uncheck();
    await input('search').fill('001');
    await btn('copy').click();
    assert.equal(await page.evaluate(()=>window.copied),'https://lccues.com/p/001/');
    await btn('edit').click();
    await input('override').fill('3650000');
    await btn('right').click();
    await snap('web-edit');
    await web.locator('button[type=submit]').click();
    await web.getByText('3.650.000 đ',{exact:true}).waitFor();
    const view=async()=>await (await page.request.get(url+'/api/web/status')).json();
    assert.equal((await view()).rows.find(r=>r.code==='001').photos[0],'og-cover.jpg');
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
    await input('columns').selectOption('3');
    await btn('saveOnly').click();
    await web.locator('[data-form=site] button[type=submit]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('#web [aria-busy=true]'));
    await tab(6);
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
    await tab(4);
    await btn('deploy').click(); // Hủy hộp thoại. Không cho phép gọi CLI trong bài này.
    assert.equal((await view()).published,null);
    await page.setViewportSize({width:390,height:844});
    await tab(0);
    await web.locator('tbody').waitFor();
    assert.ok(await web.locator('table').evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
    await snap('web-phone');
    await page.goto(url+'/web-preview/');
    await page.locator('#grid a').first().waitFor();
    assert.equal(await page.title(),'Trang thử LC');
    assert.equal(gaRequests,0);
    await page.goto(url+'/web-preview/p/002/');
    await page.locator('#i-name').waitFor();
    assert.equal(await page.locator('#i-name').textContent(),'Ngọn Carbon');
    assert.match(await page.locator('#i-spec').textContent(),/Hỏi em/);
    // Mô phỏng tên miền bằng bản thử trên máy. Chặn toàn bộ yêu cầu ra Google.
    await page.route('https://lccues.com/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      const response=await page.request.get(url+'/web-preview'+path);
      await route.fulfill({response});
    });
    await page.goto('https://lccues.com/');
    await page.waitForFunction(()=>window.dataLayer?.length===2);
    assert.equal(gaRequests,1);
    assert.equal(await page.evaluate(()=>window.dataLayer[1][1]),'G-TESTCODE00');
    await page.locator('#picked a').click();
    await page.waitForFunction(()=>window.dataLayer.some(row=>row[1]==='view_item'));
    assert.equal(await page.evaluate(()=>window.dataLayer.at(-1)[2].items[0].item_id),'002');
    assert.deepEqual(errors,[]);
    console.log('OK · 9 mục Web, nền kem, GA4 không tải lúc xem trước, giá đè, ảnh bìa, xem trước, link thiếu, PNG và clipboard');
  } finally {await browser.close();}
}
