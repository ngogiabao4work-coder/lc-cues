'use strict';
if (!require('./has-browser')()) return;

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {randomBytes} = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const sharp = require('sharp');
const {chromium} = require('playwright-core');
const {build} = require('../src/web/build');
const {createShowroom} = require('../src/showroom/server');
const {createInbox} = require('../src/showroom-inbox');

test('Thử lại sau mất mạng giữ đúng một yêu cầu trong hộp thư',async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'lc-retry-'));
  const root = path.join(temp,'photos');
  await fs.mkdir(root);
  const pic = await sharp({create:{width:80,height:110,channels:3,background:'#c1a269'}}).jpeg().toBuffer();
  await fs.writeFile(path.join(root,'cue.jpg'),pic);
  const rows = [{id:'cue',code:'001',name:'Cây thử',type:'Chuôi',specs:{type:'Chuôi'},
    priceWeb:2000000,prefs:{excluded:[]},dir:'',photos:['cue.jpg'],sold:false}];
  rows.push({...rows[0],id:'cue2',code:'002',name:'Cây thử hai',priceWeb:4000000});
  const publish = () => build({dataDir:temp,config:{driveRoot:root},rows});
  const {dir} = await publish();
  const adminToken = randomBytes(32).toString('hex');
  const service = createShowroom({publicDir:dir,dataDir:path.join(temp,'private'),adminToken});
  service.server.listen(0,'127.0.0.1');
  await once(service.server,'listening');
  const url = 'http://127.0.0.1:'+service.server.address().port;
  const inbox = createInbox({LC_SHOWROOM_URL:url,LC_SHOWROOM_ADMIN_TOKEN:adminToken});
  const browser = await chromium.launch({executablePath:process.env.LCR_CHROME,headless:true});
  t.after(async()=>{
    await browser.close();
    await service.close();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:3});
  });
  const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const submitted = [];
  const requests = [];
  let drop;
  let lostTicket;
  await page.route('**/*',async route=>{
    const req = route.request();
    if (!req.url().startsWith(url+'/')) return route.abort();
    if (!req.url().endsWith('/api/showroom/requests')) return route.continue();
    requests.push(req.postDataJSON());
    submitted.push(req.postDataJSON().requestId);
    const fault = drop;
    drop = null;
    if (fault === 'after') {
      const response = await route.fetch();
      lostTicket = (await response.json()).token;
    }
    if (fault) return route.abort('connectionreset');
    return route.continue();
  });
  const button = '#new-request [type=submit]';
  const error = '#new-request [role=alert]:visible';
  const submit = async () => {
    await page.fill('#new-request [name=contact]','demo-contact');
    await page.check('#new-request [name=consent]');
    await page.click(button);
  };
  const retry = async () => {
    await page.click('.top [data-act=track]');
    await page.click('[data-retry]');
  };
  const stored = () => page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
  await page.goto(url+'/p/001/');
  await page.waitForFunction(()=>window.LC?.state.online);
  await page.click('#item .product-nav .favorite');
  const alertFavorites = async () => {
    await page.click('.utilities [data-act=saved]');
    await page.click('[data-list=favorites]');
  };
  await alertFavorites();
  drop = 'after';
  await submit();
  await page.waitForSelector(error);
  assert.ok(lostTicket);
  assert.doesNotMatch(await stored(),/demo-contact/);
  assert(!(await stored()).includes(lostTicket));
  rows[0].priceWeb = 2500000;
  await publish();
  await page.reload();
  await page.waitForFunction(()=>window.LC?.state.online);
  await retry();
  assert.equal(await page.inputValue('[name=contact]'),'');
  await submit();
  assert.equal(await page.inputValue('#ticket'),lostTicket);
  assert.equal(submitted[0],submitted[1]);
  const [target] = requests[0].expectedTargets;
  assert.equal(target.displayPrice,2000000);
  assert.match(target.unitKey,/^[a-f0-9]{32}$/);
  assert.deepEqual(requests[1].expectedTargets,[target]);
  assert(!(await stored()).includes(submitted[0]));
  assert(!(await stored()).includes(lostTicket));
  await page.keyboard.press('Escape');

  // Đổi nội dung khi phía cửa hàng đã nhận phải báo xung đột. Thử lại dữ liệu cũ kèm ảnh.
  await page.click('.top [data-act=consign]');
  await page.fill('[name=model]','demo-model');
  await page.setInputFiles('[name=photos]',{name:'test.jpg',mimeType:'image/jpeg',buffer:pic});
  await page.waitForSelector('.attachments img');
  drop = 'after';
  await submit();
  await page.waitForSelector(error);
  await page.fill('[name=model]','demo-edited');
  await page.click(button);
  assert.match(await page.innerText(error),/nội dung khác/);
  assert.doesNotMatch(await stored(),/demo-|data:image/);
  await page.keyboard.press('Escape');
  await retry();
  assert.equal(await page.inputValue('[name=model]'),'demo-model');
  assert.equal(await page.locator('.attachments img').count(),1);
  assert.equal(await page.isChecked('[name=consent]'),false);
  await submit();
  assert.equal(await page.inputValue('#ticket'),lostTicket);
  assert.equal(new Set(submitted.slice(2)).size,1);
  await page.keyboard.press('Escape');

  // Khi mạng đứt trước lúc gửi, khách vẫn sửa được dữ liệu và gửi ngay.
  await page.click('.primary [data-act=trade]');
  await page.fill('[name=model]','demo-before');
  drop = 'before';
  await submit();
  await page.waitForSelector(error);
  await page.fill('[name=model]','demo-after');
  await page.evaluate(()=>{
    const form = document.querySelector('#new-request');
    form.requestSubmit();
    form.requestSubmit();
  });
  await page.waitForSelector('#ticket');
  assert.equal(submitted.length,7);
  assert.equal(submitted[5],submitted[6]);
  const result = await inbox.handle({action:'list'});
  assert.equal(result.total,3);
  assert.equal(result.items.find(row=>row.kind==='trade').message,'demo-after');
  assert.equal(result.items.find(row=>row.kind==='consign').photoCount,1);
  await page.keyboard.press('Escape');

  // Đổi giá trong lúc khách đang đăng ký báo giảm giá.
  await alertFavorites();
  rows[0].priceWeb = 2600000;
  await publish();
  await submit();
  assert.match(await page.innerText(error),/#001.*thay đổi/);
  assert.deepEqual(requests.at(-1).expectedTargets,[{code:'001',unitKey:target.unitKey,displayPrice:2500000}]);
  await page.keyboard.press('Escape');

  // Hai cây yêu thích, lần gửi đầu đã được nhận nhưng mất phản hồi. Đổi giá rồi tải lại tab.
  await page.goto(url+'/');
  await page.waitForFunction(()=>window.LC.state.online);
  await page.click('#grid .favorite[data-code="002"]');
  await alertFavorites();
  drop = 'after';
  await submit();
  await page.waitForSelector(error);
  const targets = requests.at(-1).expectedTargets;
  assert.deepEqual(targets.map(p=>p.code),['001','002']);
  assert.deepEqual(targets.map(p=>p.displayPrice),[2600000,4000000]);
  assert.doesNotMatch(await stored(),/demo-contact|Báo khi giảm giá/);
  rows[1].priceWeb = 3800000;
  await publish();
  await page.reload();
  await page.waitForFunction(()=>window.LC.state.online);
  await retry();
  await submit();
  assert.equal(await page.inputValue('#ticket'),lostTicket);
  assert.deepEqual(requests.at(-1).expectedTargets,targets);
  assert.equal(submitted.at(-1),submitted.at(-2));
  assert.equal((await inbox.handle({action:'list'})).total,4);
  await page.keyboard.press('Escape');

  // Trang cũ chưa có cây mới. Mã tra cứu vẫn hiển thị khi khách xem gợi ý.
  await page.click('footer [data-act=hunt]');
  await page.fill('[name=message]','tìm chuôi Peri PS05');
  await submit();
  const hunt = await page.inputValue('#ticket');
  rows.push({...rows[0],id:'cue3',code:'003',name:'Chuôi Peri PS05',specs:{type:'Chuôi',brand:'Peri'}});
  await publish();
  await page.click('#check-ticket');
  await page.getByText(/Kho có cây phù hợp vừa cập nhật/).waitFor();
  assert.equal(await page.inputValue('#ticket'),hunt);
  assert.deepEqual(errors,[]);
});
