'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const {chromium} = require('playwright-core');

test('Album cảm ứng, phóng đúng chỗ chạm, chuyển ảnh và dừng video',async t=>{
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  const client = await page.context().newCDPSession(page);
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const template = path.join(__dirname,'../src/web/template');
  const picture = await sharp({create:{width:1200,height:900,channels:3,background:'#3f5431'}}).png().toBuffer();
  const photos = [1,2,3].map(i=>({src:'/img/'+i+'.png',thumb:'/img/thumb-'+i+'.png'}));
  const videos = [{src:'/v/sample.mp4',poster:photos[0].src},{driveId:'exampledrive123'}];
  const product = {name:'Chuôi mẫu',code:'007',type:'Chuôi',status:'ban',photos,videos};
  const origin = 'https://showroom.test';
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/img/')) return route.fulfill({contentType:'image/png',body:picture});
    if (url.pathname === '/site.json') return route.fulfill({json:{}});
    if (url.pathname === '/catalog.json') return route.fulfill({json:{products:[product],sold:[]}});
    if (url.pathname === '/api/showroom/status') return route.fulfill({json:{ok:true,held:[]}});
    return route.fulfill({path:path.join(template,url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  await page.goto(origin+'/#p-007');
  await page.locator('[data-photo="0"] img').evaluate(img=>img.decode());
  const gallerySources = () => page.locator('#track img').evaluateAll(images => images.map(img => new URL(img.src).pathname));
  assert.deepEqual(await gallerySources(),['/img/1.png','/img/thumb-2.png','/img/thumb-3.png']);
  async function swipe(selector,from,to) {
    const box = await page.locator(selector).boundingBox();
    const touch = (type,x)=>client.send('Input.dispatchTouchEvent',{
      type,touchPoints:x ? [{x,y:box.y+box.height/2}] : []
    });
    await touch('touchStart',from);
    for (let i=1;i<=8;i++) await touch('touchMove',from+(to-from)*i/8);
    await touch('touchEnd');
  }
  async function onSlide(index) {
    await page.waitForFunction(i=>{
      const track = document.querySelector('#track');
      return Math.abs(track.scrollLeft - track.clientWidth*i) <= 1 &&
        document.querySelector('[data-slide][aria-current=true]')?.dataset.slide === String(i);
    },index);
    assert.equal(await page.textContent('#counter'),(index+1)+' / 5');
  }
  await page.tap('#gn');
  await page.tap('#gn');
  await onSlide(2);
  assert.deepEqual(await gallerySources(),photos.map(photo=>photo.src));
  await page.tap('[data-photo="2"]');
  const image = page.locator('.zoom-view img');
  await image.evaluate(img=>img.decode());
  await swipe('.zoom-view',260,60);
  assert.equal(await page.textContent('.zoom-tools output'),'1 / 3');
  await onSlide(0);
  await image.evaluate(img=>img.decode());
  await image.click({position:{x:170,y:350}});
  await page.locator('.zoom-view.large').waitFor();
  const view = page.locator('.zoom-view');
  const position = await view.evaluate(v=>({left:v.scrollLeft,top:v.scrollTop,h:v.clientHeight,w:v.clientWidth}));
  const y = .5 + (350-position.h/2)/(position.w*.75);
  assert.ok(Math.abs(position.top-(900*y-position.h/2)) < 6,'Căn đúng điểm chạm trên ảnh nằm ngang');
  await swipe('.zoom-view',260,60);
  await page.waitForFunction(x=>document.querySelector('.zoom-view').scrollLeft>x,position.left);
  assert.equal(await page.textContent('.zoom-tools output'),'1 / 3');
  await page.click('#magnify');
  await swipe('.zoom-view',60,260);
  assert.equal(await page.textContent('.zoom-tools output'),'3 / 3');
  await page.click('#panel [data-act=close]');
  await onSlide(2);
  await page.click('[data-slide="3"]');
  await onSlide(3);
  const video = page.locator('#track video');
  assert.equal(await video.getAttribute('preload'),'none');
  assert.ok(await video.evaluate(v=>document.querySelector('#counter').getBoundingClientRect().bottom <
    v.getBoundingClientRect().bottom-50),'Bộ đếm chừa chỗ cho thanh điều khiển');
  await video.evaluate(v=>{ v.pause = () => { v.dataset.paused = 'yes'; }; });
  await page.click('#gn');
  await onSlide(4);
  assert.equal(await video.getAttribute('data-paused'),'yes');
  await page.click('[data-video]');
  await page.locator('#track iframe').waitFor();
  await page.click('#gn');
  await onSlide(0);
  assert.equal(await page.locator('#track iframe').count(),0);
  await swipe('#track',260,60);
  await page.waitForFunction(()=>document.querySelector('[data-slide][aria-current=true]').dataset.slide !== '0');
  await page.route(origin+'/img/2.png',route=>route.abort());
  await page.reload();
  await onSlide(0);
  await page.click('[data-slide="1"]');
  await onSlide(1);
  await page.waitForFunction(()=>{
    const img = document.querySelector('[data-photo="1"] img');
    return img.currentSrc.endsWith('/thumb-2.png') && img.naturalWidth > 0;
  });
  await page.click('[data-slide="2"]');
  await onSlide(2);
  assert.equal((await gallerySources())[2],photos[2].src);
  assert.deepEqual(errors,[]);
});
