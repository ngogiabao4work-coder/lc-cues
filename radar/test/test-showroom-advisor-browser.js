'use strict';
if (!require('./has-browser')()) return;

const path = require('node:path');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {chromium} = require('playwright-core');

test('Trợ lý trên điện thoại và máy tính, tìm theo ảnh tại chỗ, so sánh, chuyển yêu cầu', async t => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'});
  page.setDefaultTimeout(4000);
  const failures = [];
  page.on('pageerror',e => failures.push(e.message));

  const picture = background => sharp({create:{width:96,height:128,channels:3,background}}).png().toBuffer();
  const [green,red] = await Promise.all([picture('#157440'),picture('#fe0000')]);
  const url = 'https://showroom.test/';
  const assets = path.join(__dirname,'../src/web/template/assets');
  const requests = [];
  await page.route('**/*',route => {
    const request = route.request();
    requests.push([request.method(),request.url()]);
    if (request.url() === url) return route.fulfill({contentType:'text/html',body:
      '<!doctype html><html lang="vi"><meta charset="utf-8"><style>:root{--bg:#f8f3e8;--ink:#141414;--paper:#fffcf5;--case:#111}</style>' +
      '<dialog class="wide"><div class="panel-top"><h2>Tìm cơ phù hợp</h2></div><div id="panel-body"></div></dialog></html>'});
    if (request.url() === url+'img/a.png') return route.fulfill({body:green,contentType:'image/png'});
    if (request.url() === url+'img/b.png') return route.fulfill({body:red,contentType:'image/png'});
    return route.abort();
  });

  await page.goto(url);
  for (const file of ['showroom.css','advisor.css']) await page.addStyleTag({path:path.join(assets,file)});
  for (const file of ['catalog-tools.js','advisor.js']) await page.addScriptTag({path:path.join(assets,file)});
  await page.evaluate(() => {
    document.querySelector('dialog').showModal();
    const item = {
      type:'Chuôi',name:'Chuôi A',brand:'Peri',status:'ban',joint:'Radial',
      jointVerified:true,displayPrice:2500000,photos:[{thumb:'/img/a.png'}]
    };
    const products = [
      {...item,code:'001'},
      {...item,code:'002',name:'Chuôi B',displayPrice:3500000,photos:[{thumb:'/img/b.png'}]},
      {...item,code:'003',photos:[{thumb:'/img/held.png'}]},
      {...item,code:'004',name:'Ngọn <img src="bad">',type:'Ngọn',brand:'Mezz',jointVerified:false,
        material:'Carbon',photos:[{thumb:'https://third.test/img/bad.png'}]}
    ];
    const options = {
      products,held:['003'],imageUrl:s=>s,
      openProduct:code=>{window.detail=code;},compare:codes=>{window.list=codes;},
      request:(kind,data)=>{window.requested={kind,data};}
    };
    window.retry = initialQuery => window.LCAdvisor.mount(document.querySelector('#panel-body'), {...options,initialQuery});
    window.retry('');
  });
  const btn = name => page.getByRole('button',{name,exact:true});
  const first = page.locator('.adv-result').first();
  const query = page.getByRole('textbox');
  const fits = async () => assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  await fits();
  await btn('Chuôi').click();
  await btn('3 triệu').click();
  await btn('← Quay lại').click();
  await btn('5 triệu').click();
  await btn('Radial').click();
  assert.equal(await page.locator('.adv-result').count(),2);
  await fits();
  await btn('So sánh 2 mẫu').click();
  assert.deepEqual(await page.evaluate(()=>window.list),['001','002']);
  await first.getByRole('button',{name:'Xem chi tiết'}).click();
  assert.equal(await page.evaluate(()=>window.detail),'001');
  await first.getByRole('button',{name:'Hỏi LC'}).click();
  assert.deepEqual(await page.evaluate(()=>window.requested),
    {kind:'inquiry',data:{code:'001',budget:5e6,message:'Chuôi, 5 triệu, Radial'}});

  await btn('Chọn lại từ đầu').click();
  await btn('Nguyên bộ').click();
  await btn('5 triệu').click();
  await btn('← Đổi ngân sách').click();
  assert.equal(await query.inputValue(),'Nguyên bộ');
  await btn('10 triệu').click();
  assert.equal(await query.inputValue(),'Nguyên bộ, 10 triệu');
  await btn('Chọn lại từ đầu').click();
  for (const answer of ['Ngọn','Bỏ qua','Chưa rõ ren','Carbon']) await btn(answer).click();
  assert.match(await first.textContent(),/Ngọn <img src="bad">/);
  assert.equal(await first.locator('img').count(),0);
  assert.match(await first.textContent(),/xác nhận ren/);
  await query.fill('Chuôi Peri 1tr');
  await query.press('Enter');
  await btn('Đặt tìm theo yêu cầu').click();
  assert.deepEqual(await page.evaluate(()=>window.requested),
    {kind:'hunt',data:{code:'',budget:1e6,message:'Chuôi Peri 1tr'}});

  await page.setViewportSize({width:1366,height:900});
  await page.evaluate(()=>window.retry('Peri'));
  assert.match(await first.textContent(),/Chuôi A/);
  const file = page.locator('input[type=file]');
  await file.setInputFiles({name:'local.png',mimeType:'image/png',buffer:red});
  await page.getByText(/Đã so 2 ảnh bìa/).waitFor();
  assert.match(await first.textContent(),/Chuôi B/);
  await fits();
  await btn('Bỏ ảnh').click();
  assert.match(await first.textContent(),/Chuôi A/);
  await file.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
  await page.getByText(/Không đọc được ảnh/).waitFor();
  assert.ok(requests.every(([method,path])=>method==='GET' && [url,url+'img/a.png',url+'img/b.png'].includes(path)));
  assert.deepEqual(failures,[]);
});

test('Showroom thật tải trợ lý theo nhu cầu, tách hai mã chung ảnh, mở hồ sơ và xem dấu', async t => {
  const browser = await chromium.launch({headless:true, executablePath:process.env.LCR_CHROME});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:320,height:700},reducedMotion:'reduce'});
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const template = path.join(__dirname, '../src/web/template');
  const picture = await sharp({create:{width:200,height:300,channels:3,background:'#3f5431'}}).png().toBuffer();
  const cue = {
    name:'Cơ mẫu', type:'Nguyên bộ', status:'ban', joint:'Radial', jointVerified:true,
    displayPrice:2e6, photos:[{thumb:'/img/shared.png',src:'/img/shared.png'}],
    profile:{weightG:545, marks:[{index:0,x:50,y:50,label:'Dấu xước'}]}
  };
  const products = ['064','068','092'].map(code => ({...cue,code}));
  const origin = 'https://showroom.test';
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/img/shared.png') return route.fulfill({contentType:'image/png',body:picture});
    if (url.pathname === '/catalog.json') return route.fulfill({json:{products,sold:[]}});
    if (url.pathname === '/api/showroom/status') return route.fulfill({json:{ok:true,held:['092']}});
    if (url.pathname === '/assets/requests.js') {
      return route.fulfill({contentType:'text/javascript',body:'window.LC.request = (kind, data) => { window.requested = {kind,data}; };'});
    }
    return route.fulfill({path:path.join(template,url.pathname === '/' ? 'index.html' : url.pathname)});
  });
  await page.goto(origin);
  await page.waitForFunction(() => window.LC.state.held.has('092'));
  assert.equal(await page.evaluate(() => typeof window.LCAdvisor), 'undefined');
  const launch = page.locator('.hero [data-act=advisor]');
  const ask = async () => {
    await launch.click();
    const query = page.locator('.adv-search');
    await query.fill('nguyên bộ dưới 3 triệu');
    await query.press('Enter');
    await page.locator('.adv-result').first().waitFor();
    assert.equal(await page.locator('.adv-result').count(),2);
    assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
  };
  await ask();
  await page.locator('.adv-result').first().getByText('Hỏi LC').click();
  assert.equal(await page.evaluate(() => window.requested.data.code),'064');
  await page.getByText('So sánh 2 mẫu').click();
  assert.match(await page.locator('.comparison').textContent(),/#064.*#068/s);
  await page.keyboard.press('Escape');
  await ask();
  await page.locator('.adv-result').last().getByText('Xem chi tiết').click();
  await page.locator('.lc-i-photo').waitFor();
  assert.equal(new URL(page.url()).hash,'#p-068');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.lc-i-photo').click();
  await page.locator('.zoom-view img').evaluate(img=>img.decode());
  assert.deepEqual(errors,[]);
});
