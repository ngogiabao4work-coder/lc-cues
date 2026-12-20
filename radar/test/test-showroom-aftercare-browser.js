'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright-core');

test('Túi cơ chỉ lưu khi bấm, giữ thông số sau bán, đối chiếu ren và soạn yêu cầu', async t => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:320,height:740}});
  page.setDefaultTimeout(4500);
  const errors = [];
  const requests = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if (r.request().url() === 'https://bag.test/') {
      return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="vi"><meta charset="utf-8"><style>:root{--paper:#fffcf5;--ink:#141414;--bg:#f8f3e8}</style><dialog class="wide"><div id="panel-body"></div></dialog></html>'});
    }
    requests.push(r.request().url());
    return r.abort();
  });
  await page.goto('https://bag.test/');
  const assets = path.join(__dirname,'../src/web/template/assets');
  for (const file of ['showroom.css','aftercare.css']) await page.addStyleTag({path:path.join(assets,file)});
  for (const file of ['catalog-tools.js','aftercare.js']) await page.addScriptTag({path:path.join(assets,file)});
  const mount = product => page.evaluate(product => {
    const dialog = document.querySelector('dialog');
    if (!dialog.open) dialog.showModal();
    const candidate = {type:'Ngọn', status:'ban', name:'Ngọn thử', joint:'Wavy II', jointVerified:true};
    window.LCAftercare.mount(document.querySelector('#panel-body'),{
      products:[
        {...candidate,code:'001'},
        {...candidate,code:'002',jointVerified:false},
        {...candidate,code:'003',joint:'Wavy'},
        {...candidate,code:'004',status:'daban'},
        {...candidate,code:'005'},
        {...candidate,code:'006',type:'Chuôi'},
        {...candidate,code:'007',joint:'Wavy 2'}
      ],
      held:['005'],product,
      request:(kind,data)=>{window.requested={kind,data};},
      openProduct:code=>{window.chosen=code;}
    });
  },product);
  const initial = {name:'Chuôi thử',code:'008',joint:'Wavy II',jointVerified:true,type:'Chuôi',
    profile:{weightG:410},displayPrice:7777777,contact:'PRIVATE',token:'PRIVATE',photos:[]};
  const button = name => page.getByRole('button',{name,exact:true});
  const field = name => page.locator('[name="' + name + '"]');
  const fits = async () => assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  const storage = () => page.evaluate(()=>localStorage.getItem('lc.shop.bag.v1'));
  await mount(initial);
  assert.equal(await storage(),null);
  assert.equal(await field('weightG').inputValue(),'410');
  await fits();
  await field('bought').fill('2020-01-01');
  await field('last').fill('2020-01-03');
  await field('next').fill('2020-01-02');
  await button('Lưu trên máy này').click();
  assert.equal(await storage(),null);
  await field('next').fill('2020-01-04');
  await button('Lưu trên máy này').click();
  assert.doesNotMatch(await storage(),/PRIVATE|7777777|token|contact|displayPrice/);
  await mount();
  await fits();
  await button('Đã chăm sóc hôm nay').click();
  assert.equal(JSON.parse(await storage())[0].next,'');
  await button('Tìm ngọn').click();
  await fits();
  assert.deepEqual(await page.locator('.lc-bag-match span').allTextContents(),['Ngọn thử · #001','Ngọn thử · #007']);
  await page.locator('.lc-bag-match').first().click();
  assert.equal(await page.evaluate(()=>window.chosen),'001');
  await button('Lên đời').click();
  const trade = await page.evaluate(()=>window.requested);
  assert.equal(trade.kind,'trade');
  assert.equal(trade.data.code,'');
  assert.match(trade.data.message,/Chuôi thử.*#008.*Wavy II.*410 g/);
  assert.doesNotMatch(trade.data.message,/2020/);
  await button('Ký gửi').click();
  assert.equal(await page.evaluate(()=>window.requested.kind),'consign');
  await mount(initial);
  await field('joint').fill('Radial');
  assert.ok(!(await field('verified').isChecked()));
  await button('Lưu trên máy này').click();
  assert.equal(JSON.parse(await storage()).length,1);
  await button('Tìm ngọn').click();
  assert.equal(await page.locator('.lc-bag-match').count(),0);
  await button('Xóa').click();
  await button('Giữ lại').click();
  assert.notEqual(await storage(),null);
  await button('Xóa').click();
  await button('Xác nhận xóa').click();
  assert.equal(await storage(),null);
  await mount({...initial,jointVerified:false});
  assert.equal(await field('joint').inputValue(),'');
  await button('Quay lại').click();
  await page.setViewportSize({width:1280,height:800});
  await button('Thêm cây').click();
  await field('model').fill('Nguyên bộ mẫu');
  await page.evaluate(()=>localStorage.setItem('lc.shop.bag.v1','[]'));
  await button('Lưu trên máy này').click();
  assert.equal(await storage(),'[]');
  await button('Tải lại').click();
  await fits();
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
});