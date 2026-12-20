'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const {chromium} = require('playwright-core');

test('Ký gửi trên điện thoại giữ bản đầu và bản sửa khi mất kết nối hai lần',async t=>{
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const page = await browser.newPage({
    viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  const template = path.join(__dirname,'../src/web/template');
  const origin = 'https://showroom.test';
  const requests = [];
  const token = 'x'.repeat(43);
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/catalog.json') return route.fulfill({json:{products:[],sold:[]}});
    if (url.pathname === '/site.json') return route.fulfill({json:{}});
    if (url.pathname === '/api/showroom/status') return route.fulfill({json:{ok:true,held:[]}});
    if (url.pathname === '/api/showroom/requests') {
      const body = route.request().postDataJSON();
      requests.push(body);
      // Lần đầu chưa tới cửa hàng. Lần sau đã được nhận nhưng phản hồi bị mất.
      if (requests.length <= 2) return route.abort('connectionreset');
      if (JSON.stringify(body) !== JSON.stringify(requests[1])) {
        return route.fulfill({status:409,json:{error:'Mã gửi đã dùng cho nội dung khác.'}});
      }
      return route.fulfill({json:{kind:'consign',status:'new',updatedAt:Date.now(),token}});
    }
    return route.fulfill({path:path.join(template,url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  const submit = async () => {
    await page.check('#new-request [name=consent]');
    await page.tap('#new-request [type=submit]');
  };
  const addPhoto = async color => {
    const buffer = await sharp({create:{width:70,height:110,channels:3,background:color}}).png().toBuffer();
    await page.setInputFiles('[name=photos]',{buffer,name:'cue.png',mimeType:'image/png'});
    await page.locator('.attachments img').waitFor();
  };
  const track = async () => {
    await page.tap('#panel [data-act=close]');
    await page.tap('footer [data-act=track]');
  };
  const storage = () => page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
  await page.goto(origin+'/');
  await page.waitForFunction(()=>window.LC.state.online);
  await page.tap('#trade [data-act=consign]');
  await page.fill('[name=model]','demo-model');
  await page.fill('[name=contact]','demo-first');
  await page.fill('[name=message]','demo-note');
  await addPhoto('#334455');
  await submit();
  await page.locator('#new-request [role=alert]:visible').waitFor();
  await page.fill('[name=contact]','demo-second');
  await page.fill('[name=asking]','3600000');
  await page.tap('.attachments button');
  await addPhoto('#994433');
  await submit();
  await page.locator('#new-request [role=alert]:visible').waitFor();
  assert.equal(requests.length,2);
  assert.notDeepEqual(requests[0].photos,requests[1].photos);
  assert.doesNotMatch(await storage(),/demo-|data:image|3600000/);
  await track();
  await page.locator('[data-retry]').first().tap();
  assert.equal(await page.inputValue('[name=contact]'),'demo-second');
  assert.equal(await page.inputValue('[name=asking]'),'3600000');
  assert.equal(await page.getAttribute('.attachments img','src'),requests[1].photos[0]);
  assert.equal(await page.isChecked('[name=consent]'),false);
  await track();
  await page.getByRole('button',{name:/Bản đầu/}).tap();
  assert.equal(await page.inputValue('[name=contact]'),'demo-first');
  assert.equal(await page.getAttribute('.attachments img','src'),requests[0].photos[0]);
  await track();
  await page.locator('[data-retry]').first().tap();
  await submit();
  assert.equal(await page.inputValue('#ticket'),token);
  assert.equal(requests.length,3);
  assert.deepEqual(requests[1],requests[2]);
  assert.equal(requests[0].requestId,requests[1].requestId);
  assert.doesNotMatch(await storage(),/demo-|data:image|3600000|lc.shop.pending/);
  await track();
  assert.equal(await page.locator('[data-retry]').count(),0);
  assert.deepEqual(errors,[]);
});
