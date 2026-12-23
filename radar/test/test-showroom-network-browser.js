'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright-core');
const template = path.join(__dirname,'../src/web/template');
const origin = 'https://showroom.test';
const product = {code:'064',name:'Cây thử',type:'Chuôi',status:'ban',displayPrice:2000000,
  photos:[{src:'/assets/img/mark-51-dark.webp'}]};

async function setup(t, routes) {
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors,[]);
  });
  await page.clock.install({time:new Date('2026-12-20T02:00:00Z')});
  await page.clock.pauseAt(new Date('2026-12-20T02:01:00Z'));
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (routes[url.pathname]) return routes[url.pathname](route);
    if (url.pathname === '/catalog.json') return route.fulfill({json:{products:[product]}});
    if (url.pathname === '/api/showroom/status') return route.fulfill({status:404});
    return route.fulfill({path:path.join(template,url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  await page.goto(origin+'/#p-064',{waitUntil:'domcontentloaded'});
  return page;
}

test('Mất trạng thái giữ cây, tự kiểm tra lại có giới hạn và phục hồi từ nút trên điện thoại',async t=>{
  let count = 0;
  let fail = false;
  let held = ['064'];
  const page = await setup(t,{'/api/showroom/status':route=>{
    count++;
    if (fail) return route.fulfill({status:503});
    return route.fulfill({json:{ok:true,held}});
  }});
  const label = page.locator('#availability');
  await page.waitForFunction(()=>window.LC?.state.online && document.querySelector('#availability'));
  assert.equal(await label.innerText(),'Đang có người giữ');
  fail = true;
  await page.evaluate(()=>window.LC.refreshStatus());
  assert.match(await label.innerText(),/người giữ · Chờ kiểm tra lại/);
  assert.equal(await page.locator('#reserve').count(),0);
  assert(await page.evaluate(()=>LC.state.held.has('064')));
  assert.equal(count,2);
  fail = false;
  held = [];
  await page.clock.fastForward(3001);
  await page.waitForFunction(()=>window.LC?.state.online && document.querySelector('#availability'));
  assert.equal(await label.innerText(),'Đang bán');
  assert.equal(count,3);
  fail = true;
  await page.evaluate(()=>window.LC.refreshStatus());
  for (const delay of [3000,10000,30000]) {
    // Đợi giao diện cập nhật xong trước khi tua đến lần thử kế tiếp.
    await page.evaluate(()=>{
      window.refreshed = new Promise(resolve=>{
        const el = document.querySelector('#availability');
        const watcher = new MutationObserver(()=>{
          watcher.disconnect();
          resolve();
        });
        watcher.observe(el,{childList:true});
      });
    });
    await page.clock.fastForward(delay+1);
    await page.evaluate(()=>window.refreshed);
  }
  await page.clock.fastForward(180000);
  assert.equal(count,7);
  assert.match(await label.innerText(),/Chờ kiểm tra/);
  fail = false;
  await page.locator('#check-stock').click();
  await page.waitForFunction(()=>window.LC?.state.online && document.querySelector('#availability'));
  assert.equal(count,8);
  assert.equal(await label.innerText(),'Đang bán');
});

test('Cấu hình treo vẫn mở đúng cây, trang tĩnh có thể soạn tin và dừng thử API',async t=>{
  let calls = 0;
  const page = await setup(t,{
    '/site.json':()=>{},
    '/api/showroom/status':route=>{calls++;return route.fulfill({contentType:'text/html',body:'<html></html>'});}
  });
  await page.clock.fastForward(2600);
  await page.locator('#i-name').waitFor();
  assert.equal(await page.locator('#i-name').innerText(),product.name);
  await page.locator('.mobile-menu').click();
  await page.locator('#panel [data-act=contact]').click();
  await page.locator('#panel [data-act=inquiry]').click();
  assert.equal(await page.locator('#new-request [type=submit]').innerText(),'Soạn tin nhắn');
  await page.clock.fastForward(180000);
  assert.equal(calls,1);
  assert(await page.locator('#check-stock').isHidden());
});

test('Kho treo báo lỗi và nút Tải lại giữ nguyên mã sản phẩm',async t=>{
  let first = true;
  const page = await setup(t,{'/catalog.json':route=>{
    if (!first) return route.fulfill({json:{products:[product]}});
    first = false;
  }});
  await page.clock.fastForward(12001);
  await page.locator('#reload-shop').click();
  await page.locator('#i-name').waitFor();
  assert.equal(new URL(page.url()).hash,'#p-064');
  assert.equal(await page.locator('#i-name').innerText(),product.name);
});
