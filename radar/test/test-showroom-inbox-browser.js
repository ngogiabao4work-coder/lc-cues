'use strict';
if (!require('./has-browser')()) return;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const sharp = require('sharp');

const temp = fs.mkdtempSync(path.join(os.tmpdir(),'radar-inbox-'));
const drive = path.join(temp,'drive');
const adminToken = randomBytes(32).toString('base64url');
Object.assign(process.env,{
  LCR_DATA_DIR:temp,LCR_DB:path.join(temp,'sample.db'),LCR_NO_OPEN:'1',LCR_TEST:'1',
  LC_SHOWROOM_ADMIN_TOKEN:adminToken
});
const { createShowroom } = require('../src/showroom/server');

async function check() {
  const publicDir = path.join(temp,'web-dist');
  fs.mkdirSync(publicDir);
  fs.mkdirSync(drive);
  const product = {code:'007',name:'Cơ mẫu',type:'Chuôi',status:'ban',photos:[],videos:[]};
  fs.writeFileSync(path.join(publicDir,'catalog.json'),JSON.stringify({products:[product],sold:[]}));
  const service = createShowroom({publicDir,dataDir:path.join(temp,'private'),adminToken});
  service.server.listen(0,'127.0.0.1');
  await once(service.server,'listening');
  const url = 'http://127.0.0.1:' + service.server.address().port;
  process.env.LC_SHOWROOM_URL = url;
  const pic = await sharp({create:{width:20,height:20,channels:3,background:'#355940'}}).jpeg().toBuffer();
  const created = await fetch(url+'/api/showroom/requests',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({requestId:randomUUID(),kind:'hunt',code:'007',name:'Khách mẫu',contact:'demo',
      message:'<img src=x> Tìm cơ',consent:true,budget:4500000,photos:['data:image/jpeg;base64,'+pic.toString('base64')]})
  });
  assert.equal(created.status,201);
  const {id,token} = await created.json();
  const db = new (require('../src/db').DB)(process.env.LCR_DB);
  db.saveSettings({driveRoot:drive,autoStart:false,driveAutoCreate:false,notionToken:''});
  db.db.close();
  const probe = net.createServer();
  probe.listen(0,'127.0.0.1');
  await once(probe,'listening');
  process.env.PORT=String(probe.address().port);
  await new Promise(resolve=>probe.close(resolve));
  const {server} = require('../server');
  await once(server,'listening');
  const radar = 'http://127.0.0.1:'+process.env.PORT;
  const rejected = await fetch(radar+'/api/web/inbox',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  assert.equal(rejected.status,403);
  const image = await fetch(radar+'/api/web/inbox/photo?id='+id+'&index=0');
  assert.equal(image.status,403);
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME});
  try {
    const page = await browser.newPage({viewport:{width:1320,height:860}});
    page.setDefaultTimeout(8000);
    const errors = [];
    let inboxCalls = 0;
    page.on('pageerror',e=>errors.push(e.message));
    const dialogs = [];
    page.on('dialog',d=>{
      dialogs.push(d.message());
      return d.accept();
    });
    await page.route('**/*',route=>{
      const request = route.request();
      if (request.url().includes('/api/web/inbox')) inboxCalls++;
      if (!request.url().startsWith(radar+'/')) return route.abort();
      assert(!JSON.stringify(request.headers()).includes(adminToken));
      return route.continue();
    });
    await page.goto(radar+'/#web');
    const box = page.locator('#wInbox');
    await box.waitFor();
    assert.equal(inboxCalls,0);
    await box.locator('[data-web=inbox]').click();
    await box.locator('.inbox-row').click();
    await box.locator('.inbox-detail a img').evaluate(img=>img.decode());
    assert.equal(await box.locator('.inbox-detail p img').count(),0);
    assert.match(await box.locator('.inbox-detail').innerText(),/Cơ mẫu/);
    await box.locator('.inbox-answer select').selectOption('confirmed');
    await box.locator('.inbox-answer textarea').fill('Đã nhận');
    // Lọc hoặc làm mới danh sách không được thay đổi khách đang soạn trả lời.
    await box.locator('input[name=q]').fill('khong co');
    await box.locator('.inbox-filter button[type=submit]').click();
    await box.getByText('Chưa có yêu cầu phù hợp.').waitFor();
    assert.deepEqual(dialogs,[]);
    assert.equal(await box.locator('.inbox-answer textarea').inputValue(),'Đã nhận');
    assert.equal(await box.locator('.inbox-answer select').inputValue(),'confirmed');
    await box.locator('[data-box=reset]').click();
    await box.locator('.inbox-row[aria-pressed=true]').waitFor();
    await box.locator('[data-box=refresh]').click();
    await box.locator('.inbox-row[aria-pressed=true]').click();
    assert.deepEqual(dialogs,[]);
    assert.equal(await box.locator('.inbox-answer textarea').inputValue(),'Đã nhận');
    assert.equal(await box.locator('.inbox-answer select').inputValue(),'confirmed');
    await box.locator('[data-box=compare]').click();
    await box.getByText(/1 mã cần xem/).waitFor();
    assert.match(await box.locator('.inbox-compare').innerText(),/Thiếu khóa đối chiếu/);
    assert.equal(await box.locator('.inbox-answer textarea').inputValue(),'Đã nhận');
    await box.locator('.inbox-answer button').click();
    await box.getByText(/Đã lưu. Khách/).waitFor();
    const tracked = await fetch(url+'/api/showroom/track',{headers:{Authorization:'Bearer '+token}});
    const after = await tracked.json();
    assert.equal(after.status,'confirmed');
    assert.equal(after.reply,'Đã nhận');
    await page.setViewportSize({width:390,height:844});
    assert(await box.evaluate(node=>node.scrollWidth <= node.clientWidth+1));
    await box.locator('input[name=q]').fill('khong co');
    await box.locator('.inbox-filter button[type=submit]').click();
    await box.getByText('Chưa có yêu cầu phù hợp.').waitFor();
    await box.locator('[data-box=reset]').click();
    await box.locator('.inbox-row').click();
    await box.locator('.inbox-answer textarea').fill('Nháp chưa gửi');
    const inbox = require('../src/showroom-inbox').createInbox();
    await inbox.handle({action:'update',id,updatedAt:after.updatedAt,reply:'Cập nhật từ cửa sổ khác'});
    await box.locator('[data-box=refresh]').click();
    await box.getByText(/Yêu cầu đang soạn vừa thay đổi/).waitFor();
    await box.locator('.inbox-answer button').click();
    await box.getByText(/Tải lại yêu cầu trước khi lưu/).waitFor();
    assert.equal(await box.locator('.inbox-answer textarea').inputValue(),'Nháp chưa gửi');
    assert.equal((await inbox.handle({action:'detail',id})).reply,'Cập nhật từ cửa sổ khác');
    assert.deepEqual(errors,[]);
    console.log('OK · Hộp thư Radar, lazy load, origin, ảnh, phản hồi, tra cứu, lọc và mobile');
  } finally {
    await browser.close();
    await service.close();
    server.close();
  }
}

check().then(()=>process.exit(0),err=>{console.error(err);process.exit(1)});
