'use strict';
if (!require('./has-browser')()) return;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sharp = require('sharp');
const { chromium } = require('playwright-core');

test('Hồ sơ trên Radar và web điện thoại · nhập, định vị, xoay, thu hồi', async t => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1300,height:820}});
  page.setDefaultTimeout(6000);
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  const photo = await sharp({create:{width:840,height:1260,channels:3,background:'#57665e'}}).png().toBuffer();
  await page.route('**/*',route=>{
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost') return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<div id="web"></div><div id="profile"></div>'});
    return route.fulfill({contentType:'image/png',body:photo});
  });
  await page.goto('http://localhost/');
  const admin = path.resolve(__dirname,'../public');
  const files = path.resolve(__dirname,'../src/web/template/assets');
  await page.addStyleTag({path:path.join(admin,'warehouse-item.css')});
  await page.evaluate(()=>{
    const names = ['a.png','b.png','c.png','d.png'];
    const row = {id:'abc',web:{state:'new',live:null,next:0,why:''},posts:{active:0,jobs:[],groups:0,lastAt:0},code:'001',name:'Cây mẫu',dir:'Kho/Chuôi/Mẫu',missing:[],clips:[],
      specs:{type:'Chuôi'},names,photos:names,prefs:{videos:[],excluded:[]}};
    window.api = async (url, method, body) => {
      if (method === 'POST') window.submitted = structuredClone(body);
      return {rows:[row], config:{}, log:[]};
    };
    window.esc = String;
    window.strip = String;
    window.flash = text => {window.notice = text;};
    window.pricePanel = {mount(){},mask(){},category:()=>'Chuôi'};
    window.ButtonUI = {busy(){},run:(button,task)=>task()};
    window.$ = s => document.querySelector(s);
    window.svgIco = () => '';
    window.PO = {jobs:[]};
    window.tab = 'warehouse';
    window.warehouse = {waiting:()=>false,reload:async()=>{},find:()=>window.submitted?{...row}:row,rows:()=>[row]};
  });
  await page.addScriptTag({path:path.join(admin,'web.js')});
  await page.addScriptTag({path:path.join(admin,'warehouse-item.js')});
  await page.evaluate(()=>window.itemPanel.open('abc','kiemtra'));
  await page.fill('input[name=weightG]', '535.2');
  await page.fill('input[name=checkedAt]', '2024-02-29');
  await page.selectOption('select[name=straightness]','straight');
  await page.selectOption('select[name=method]','roll');
  await page.click('#wi_anh summary');
  for (const checkbox of await page.locator('[name=spin]').all()) await checkbox.check();
  await page.locator('[data-wi="mark"]').nth(1).click();
  await page.fill('input[name=markText]', 'Vết xước nhỏ');
  const surface = page.locator('.wtarget');
  await surface.locator('img').evaluate(img=>img.decode());
  await surface.click();
  await surface.press('ArrowRight');
  await surface.press('Shift+ArrowUp');
  await page.locator('[data-wi=right]').first().click();
  await page.locator('#wi .wi-foot button[type=submit]').click();
  await page.waitForFunction(()=>window.submitted);
  const {prefs:{profile},patch} = await page.evaluate(()=>window.submitted);
  assert.deepEqual(patch,{});
  assert.equal(profile.weightG,535.2);
  assert.deepEqual(profile.spin,['b.png','a.png','c.png','d.png']);
  assert.equal(profile.marks[0].file,'b.png');
  assert.ok(Math.abs(profile.marks[0].x-51)<0.5);
  assert.ok(Math.abs(profile.marks[0].y-45)<0.5);

  await page.setViewportSize({width:360,height:760});
  await page.addStyleTag({path:path.join(files,'inspection.css')});
  await page.addScriptTag({path:path.join(files,'inspection.js')});
  await page.evaluate(profile=>{
    window.itemPanel.close();
    const photos = [1,2,3,4].map(n=>({src:'/img/'+n+'.png', thumb:'/thumb/'+n+'.png'}));
    profile.marks = [
      {index:1,x:42,y:55,label:'Vết xước nhỏ'},
      {index:2,x:73,y:22,label:'<i>Vết lõm</i>'}
    ];
    profile.spin = [1,0,2,3];
    const product = {profile,photos,status:'ban'};
    window.show = item => window.LCInspection.mount(document.querySelector('#profile'),item,{
      imageUrl:src=>'/view'+src,
      openPhoto:index=>{window.zoomed=index;}
    });
    window.show(product);
    window.product = product;
  },profile);
  const panel = page.locator('#profile');
  assert.match(await panel.textContent(),/535,2 g/);
  assert.match(await panel.textContent(),/29\/02\/2024/);
  assert.equal(await panel.locator('.lc-i-frame img').getAttribute('src'),null);
  await panel.locator('.lc-i-choice').nth(1).click();
  assert.equal(await panel.locator('i').count(),0);
  const photoView = panel.locator('.lc-i-photo img');
  await photoView.evaluate(img=>img.decode());
  assert.equal(await photoView.getAttribute('src'),'/view/img/3.png');
  const rect = await photoView.boundingBox();
  const pin = await panel.locator('.lc-i-pin').boundingBox();
  assert.ok(Math.abs(pin.x+pin.width/2 - (rect.x+rect.width*0.73))<1);
  assert.ok(Math.abs(pin.y+pin.height/2 - (rect.y+rect.height*0.22))<1);
  await photoView.click();
  assert.equal(await page.evaluate(()=>window.zoomed),2);
  await panel.locator('summary').click();
  const slider = panel.locator('input[type=range]');
  await slider.press('ArrowLeft');
  assert.equal(await slider.inputValue(),'4');
  await panel.locator('[aria-label="Góc sau"]').click();
  assert.equal(await slider.inputValue(),'1');
  await panel.locator('.lc-i-expand').click();
  assert.equal(await page.evaluate(()=>window.zoomed),1);
  const frame = panel.locator('.lc-i-frame img');
  await frame.scrollIntoViewIfNeeded();
  const box = await frame.boundingBox();
  await page.mouse.move(box.x+box.width*0.75,box.y+25);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*0.25,box.y+25,{steps:10});
  await page.mouse.up();
  assert.equal(await slider.inputValue(),'3');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.evaluate(()=>window.show({...window.product,status:'daban'}));
  assert.equal(await panel.textContent(),'');
  assert.deepEqual(failures,[]);
});
