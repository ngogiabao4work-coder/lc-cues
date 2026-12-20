'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const {chromium} = require('playwright-core');

test('Gửi đúng ảnh đang chọn và link sản phẩm, có phương án khi thiếu quyền',async t => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:680},reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  const template = path.join(__dirname,'../src/web/template');
  const photos = [1,2].map(i => ({src:'/img/'+i+'.webp',thumb:'/img/'+i+'.webp'}));
  const product = {name:'Cơ thử',code:'K07',type:'Chuôi',status:'ban',photos};
  const origin = 'https://showroom.test';
  await page.route('**/*',async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/img/')) {
      const width = url.pathname === '/img/2.webp' ? 220 : 110;
      const body = await sharp({create:{width,height:200,channels:3,background:'#334422'}}).webp().toBuffer();
      return route.fulfill({contentType:'image/webp',body});
    }
    if (url.pathname === '/site.json') return route.fulfill({json:{}});
    if (url.pathname === '/catalog.json') return route.fulfill({json:{products:[product],sold:[]}});
    if (url.pathname === '/api/showroom/status') return route.fulfill({json:{ok:true,held:[]}});
    return route.fulfill({path:path.join(template,url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  // Giữ clipboard và thao tác gửi trong trang thử, không ghi lên máy.
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'clipboard',{value:{
      async write([item]) {
        const bitmap = await createImageBitmap(await item.getType('image/png'));
        window.copiedWidth = bitmap.width;
        bitmap.close();
      },
      async writeText(text) { window.copiedText = text; }
    }});
    navigator.canShare = data => data.files?.[0].type === 'image/jpeg';
    navigator.share = async ({files,url}) => {
      window.shared = {url,file:files?.[0].name};
    };
  });
  await page.goto(origin+'/#p-K07');
  await page.click('#gn');
  await page.click('[data-act=share]');
  assert.equal(await page.textContent('.share-picker output'),'2 / 2');
  assert.ok(await page.locator('dialog').evaluate(el=>el.scrollWidth <= el.clientWidth));
  await page.click('#copy-photo');
  await page.waitForFunction(()=>window.copiedWidth === 220);
  await page.click('#copy-url');
  assert.equal(await page.evaluate(()=>window.copiedText),origin+'/p/K07/');
  await page.click('#share-prev');
  await page.getByText('Chia sẻ ảnh và link').waitFor();
  await page.click('#native');
  assert.deepEqual(await page.evaluate(()=>window.shared),{url:origin+'/p/K07/',file:'LC-Cues-K07-1.jpg'});
  assert.equal(await page.getAttribute('#save-photo','href'),'img/1.webp');
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>{
    navigator.clipboard.write = async () => { throw Error('blocked'); };
    navigator.canShare = () => false;
  });
  await page.click('#share-next');
  await page.click('#copy-photo');
  await page.locator('.share-tip').filter({hasText:'Hãy tải ảnh'}).waitFor();
  await page.click('#native');
  assert.equal(await page.evaluate(()=>window.shared.file),undefined);
  assert.equal(await page.getAttribute('#save-photo','href'),'img/2.webp');
  assert.deepEqual(errors,[]);
});
