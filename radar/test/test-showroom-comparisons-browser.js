'use strict';
if (!require('./has-browser')()) return;
const path = require('node:path');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {chromium} = require('playwright-core');
const {comparisonPages} = require('../src/web/comparisons');

test('So sánh trên điện thoại, lưu đúng mã, không đưa link tư vấn vào tin hoặc luồng tải ảnh', async t => {
  const root = path.join(__dirname,'../src/web/template');
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const codes = ['064','068','091','K05'];
  const rows = codes.map(code=>({id:'item'+code,code,prefs:{},photos:['a','b']}));
  const products = codes.map((code,index)=>({
    code,name:'Cơ mẫu ' + code,type:'Nguyên bộ',brand:'LC',condition:91+index,
    tip:'Da',material:'Carbon',tipMm:12.5,displayPrice:4100000 + 50000 * index,
    profile:{accessories:'Hộp',weightG:510,buttG:380,shaftG:130,balanceCm:41},
    photos:['og-cover.jpg','logo-41-dark.png'].map(file=>({src:'/assets/img/'+file,thumb:'/assets/img/'+file}))
  }));
  const token = 'c'.repeat(32);
  const url = 'https://example.test/so-sanh/' + token + '/';
  const link = {token,items:rows};
  const leaks = [];
  await page.route('**/*', route=>{
    const request = route.request();
    if (request.url()===url) {
      return route.fulfill({contentType:'text/html',body:comparisonPages([link],rows,products,String)[0].html});
    }
    if (request.headers().referer?.includes(token)) leaks.push(request.url());
    const asset = new URL(request.url()).pathname;
    if (!asset.startsWith('/assets/')) return route.abort();
    return route.fulfill({path:path.join(root,asset)});
  });
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied = value;}}});
  });
  await page.goto(url);
  assert.equal(await page.locator('#position').textContent(),'1–2 / 4');
  await page.locator('#later').click();
  await page.locator('#position').getByText('2–3 / 4').waitFor();
  await page.locator('#earlier').click();
  await page.locator('#earlier:disabled').waitFor();
  const choice = page.getByLabel('Chọn #068');
  await choice.check();
  await page.reload();
  assert.ok(await choice.isChecked());
  await page.locator('#copy').click();
  const copied = await page.evaluate(()=>window.copied);
  assert.match(copied,/#068 · https:\/\/lccues\.com\/p\/068\//);
  assert.ok(!copied.includes(token) && !copied.includes('064'));
  await page.keyboard.press('Escape');
  await page.locator('article .photo').first().click();
  await page.locator('#next').click();
  assert.equal(await page.locator('#counter').textContent(),'2 / 2');
  await page.locator('#zoom').click();
  assert.ok(await page.locator('.view.large').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('#differences input').check();
  assert.equal(await page.locator('tr.same:visible').count(),0);
  await page.locator('#differences input').uncheck();
  for (const width of [320,390,1280]) {
    await page.setViewportSize({width,height:760});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const result = await page.locator('#sheet').evaluate(sheet=>{
      sheet.scrollTop = 230;
      sheet.scrollLeft = 160;
      const bounds = sheet.getBoundingClientRect();
      const first = sheet.querySelector('thead th').getBoundingClientRect();
      return {x:first.x-bounds.x,y:first.y-bounds.y};
    });
    assert.ok(Math.abs(result.x)<3 && Math.abs(result.y)<3);
  }
  rows[1].sold = true;
  await page.reload();
  assert.ok(await page.locator('#copy').isDisabled());
  assert.equal(await page.locator('article').count(),3);
  assert.deepEqual(leaks,[]);
  assert.deepEqual(errors,[]);
});
