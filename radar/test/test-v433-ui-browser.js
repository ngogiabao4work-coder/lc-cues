'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');
const test = require('node:test');
const { chromium } = require('playwright-core');

const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr433-ui-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore, dayKey } = require('../src/poster');
let child, base, browser;

test.before(async () => {
  const db = new DB(), store = new PostStore(db);
  db.saveSettings({postAuto:false,commentBg:false,notionToken:'',aiKey:'',driveRoot:''});
  db.upsertItems([
    {id:'ui-stock',name:'Món thử lịch',status:'Còn hàng',price:2000000},
    {id:'ui-wait',name:'Món thử chưa có bài',status:'Còn hàng',price:1500000}
  ],{replace:true});
  const job = store.saveJob({title:'Món thử lịch',itemId:'ui-stock',acc:'ba',captions:{ba:'Bán món thử lịch'},timeMode:'manual',days:[0,1,2,3,4,5,6],times:['18:30']});
  const at = new Date().setHours(0,30,0,0);   // sau 0h: Hôm nay vẫn phải thấy, chạy test giờ nào cũng như nhau
  db.db.prepare("INSERT INTO prun(jobId,acc,slot,kind,status,createdAt,startedAt,endedAt) VALUES(?,'ba',?,'ngay','xong',?,?,?)").run(job,dayKey(at)+' 18:30',at,at,at+5000);
  // Thứ 2 tuần trước: một lượt lố qua 0h của Chủ nhật và một lượt ban ngày. Tuần đã qua nên chạy test giờ nào cũng như nhau
  for(const [h,m] of [[1,30],[8,0]]){
    const d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7-7);const late=d.setHours(h,m,0,0);
    db.db.prepare("INSERT INTO prun(jobId,acc,slot,kind,status,total,ok,createdAt,startedAt,endedAt) VALUES(?,'ba',?,'ngay','xong',2,2,?,?,?)").run(job,'dem '+h,late,late,late+5000);
  }
  db.db.close();
  const socket=net.createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  base='http://127.0.0.1:'+port;
  child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),LCR_HEADLESS:'1'},stdio:'ignore',windowsHide:true});
  for(let i=0;i<70;i++){
    if(await fetch(base+'/api/health',{signal:AbortSignal.timeout(500)}).then(r=>r.ok).catch(()=>false))break;
    if(i===69||child.exitCode!==null)throw new Error('Máy chủ giả lập không khởi động');
    await wait(150);
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
});

test.after(async()=>{
  await browser?.close();
  if(child?.exitCode===null){
    const exited=once(child,'exit');
    await fetch(base+'/api/quit',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(1600)}).catch(()=>{});
    await Promise.race([exited,wait(2000)]);
    if(child.exitCode===null){child.kill();await exited;}
  }
  if(path.dirname(fs.realpathSync(dir))===temp)fs.rmSync(dir,{recursive:true,force:true});
});

async function pageFor(t, options) {
  const page=await browser.newPage({viewport:{width:1280,height:900},...options});
  t.after(()=>page.close());
  return page;
}

// Lịch mặc định mở chế độ Ngày. Kiểm tra lưới giờ thì chọn sẵn chế độ Tuần.
const calendarView=(page,view)=>page.addInitScript(v=>{if(!localStorage.getItem('lcr_pcview'))localStorage.setItem('lcr_pcview',v);},view);

for(const view of ['day','week'])test(`mở phiên bằng bàn phím, tự tải giữ đúng phần tử rồi trả focus khi đóng · ${view}`, async t=>{
  const page=await pageFor(t);
  if(view==='week')await calendarView(page,view);
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post');
  const rows=view==='week'?'#pc_grid .pc-ev':'#pc_day .pd-row.done';
  const event=page.locator(rows).first();
  await event.focus({timeout:8000});
  await event.press('Enter');
  const close=page.locator('#pc_dlg [data-op=close]');
  await close.focus({timeout:7000});
  const closeSame=await page.evaluate(async()=>{
    const old=document.activeElement;
    await window.pcLoad(true);
    await new Promise(resolve => setTimeout(resolve, 150));
    return old===document.activeElement && old.isConnected && old.dataset.op==='close';
  });
  assert.equal(closeSame,true,'Vẫn còn focus trên chính nút Đóng sau một lần tự làm mới');
  await page.keyboard.press('Escape');
  assert.equal(await event.evaluate(e=>e===document.activeElement),true,'Trả focus về phiên ban đầu');
  const unchanged=await page.evaluate(async rows=>{
    const el=document.querySelector(rows);
    await window.pcLoad(true);
    return el===document.querySelector(rows) && el.isConnected;
  },rows);
  assert.equal(unchanged,true,'Lịch giữ các phần tử có dữ liệu không đổi');
});

test('tab trình duyệt có logo Radar', async t=>{
  const page=await pageFor(t);
  await page.goto(base);
  const icon=await fetch(new URL(await page.locator('link[rel=icon]').getAttribute('href'),base));
  assert.equal(icon.status,200);
  assert.equal(icon.headers.get('content-type'),'image/x-icon');
  assert.equal(Buffer.from(await icon.arrayBuffer()).readUInt16LE(2),1);
});

test('thị trường bỏ qua phản hồi đến sau khi đổi tab', async t=>{
  const page=await pageFor(t), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let arrived, release;
  const request=new Promise(resolve=>{arrived=resolve;});
  const delay=new Promise(resolve=>{release=resolve;});
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==base)return r.abort();
    if(u.pathname==='/api/stats'){arrived();await delay;}
    return r.continue();
  });
  await page.goto(base+'/#post');
  await page.locator('#navMoreBtn').click();
  await page.locator('#nav [data-t=mkt]').click();
  await Promise.race([request,wait(6000).then(()=>{throw new Error('Thiếu yêu cầu thống kê');})]);
  try { await page.locator('#nav [data-t=grp]').click(); } finally { release(); }
  await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stats',{timeout:8500});
  await page.waitForTimeout(350);
  assert.deepEqual(errors,[]);
});

for (const [width, height, scheme] of [[1366, 900, 'light'], [640, 844, 'dark']]) {
  test(`Nút, icon và bàn phím ở ${width}px · ${scheme}`, async t => {
    const page = await pageFor(t, { viewport: { width, height }, colorScheme: scheme, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const request = route.request();
      return new URL(request.url()).origin === base && request.method() === 'GET' ? route.continue() : route.abort();
    });
    await page.goto(base + '/#post');
    await page.locator('#pc_tabs button').first().waitFor();
    const result = await page.evaluate(async () => {
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      const host = document.createElement('div');
      document.body.append(host);
      host.innerHTML = '<button class="ic" title="Sửa">✏️</button><h3>Đầu &amp; ⬆️ Up</h3>' +
        '<button class="btn" data-lead="2">🗑 Tên khách ⭐</button>' +
        '<details class="r-full"><summary>📦 Tên nhóm</summary><p>🔥 Bán ✅</p></details>';
      await next();
      const button = host.querySelector('.ic');
      const first = [button.getAttribute('aria-label'), button.querySelector('use')?.getAttribute('href')];
      button.textContent = '🔒 Khoá';
      await next();
      iconize(host);
      const icons = [...host.querySelectorAll('use')].map(x => x.getAttribute('href'));
      const data = [...host.querySelectorAll('[data-lead],summary,p')].map(x => x.textContent);
      host.remove();
      const labels = [...document.querySelectorAll('button, a.btn, label.btn, h1, h2, h3, h4, [role=tab]')];
      const ui = labels.filter(el => !el.matches('.pc-ev, .sales-row, [data-lead], .pw-dir, [data-keep-text]'));
      const emoji = ui.filter(el => /\p{Extended_Pictographic}/u.test(el.textContent)).map(el => el.textContent.trim().slice(0, 70));
      const unlinked = [...document.querySelectorAll('svg.ico use')].some(el => !document.getElementById(el.getAttribute('href').slice(1)));
      const types = new Set(), sizes = new Set();
      for (const el of ui.filter(el => el.matches('button, a.btn, label.btn'))) {
        const style = getComputedStyle(el);
        types.add(style.getPropertyValue('--btn-variant').trim());
        sizes.add(style.getPropertyValue('--btn-size').trim());
      }
      const aside = document.querySelector('aside').getBoundingClientRect();
      const top = document.querySelector('.top').getBoundingClientRect();
      return { first, data, icons, unlinked, emoji, types: [...types].sort(), sizes: [...sizes].sort(),
        width: document.documentElement.scrollWidth, overlap: innerWidth < 900 && aside.bottom > top.top + 1 };
    });
    assert.deepEqual(result.first, ['Sửa', '#i-pencil']);
    assert.deepEqual(result.icons, ['#i-lock', '#i-upload']);
    assert.deepEqual(result.data, ['🗑 Tên khách ⭐', '📦 Tên nhóm', '🔥 Bán ✅']);
    assert.deepEqual(result.emoji, []);
    assert.equal(result.unlinked, false);
    assert.deepEqual(result.types, ['danger','ghost','primary','secondary']);
    assert.deepEqual(result.sizes, ['lg','md','sm']);
    assert.equal(result.width, width);
    assert.equal(result.overlap, false);

    await page.keyboard.press('Tab');
    for (const sel of ['#nav [data-t="post"]', '#po_sub [data-p="wait"]', '#pc_prev']) {
      const b = page.locator(sel);
      await b.focus();
      assert.ok(await b.evaluate(el => el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth) >= 2), sel);
    }
    await page.locator('#nav [data-t="radar"]').click();
    await page.locator('#rd_sub [data-r="raw"]').click();
    const label = page.locator('label.btn:has(#g_imp)');
    await label.waitFor({ state: 'visible' });
    await label.focus();
    const chooser = page.waitForEvent('filechooser', { timeout: 4000 });
    await label.press('Enter');
    assert.equal(await (await chooser).element().getAttribute('id'), 'g_imp');
    assert.deepEqual(errors, []);
  });
}

test('Dừng quét ở thanh bên cần xác nhận, bấm lặp chỉ gửi một lệnh, xong thì hết bận', async t => {
  const page = await pageFor(t);
  let posts = 0;
  const gate = Promise.withResolvers();
  t.after(() => gate.resolve());
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === '/api/status') {
      const response = await route.fetch(), data = await response.json();
      data.scanner.running = true;
      return route.fulfill({ response, json: data });
    }
    if (request.method() === 'GET') return route.continue();
    if (url.pathname !== '/api/scan/stop') return route.abort();
    posts++;
    await gate.promise;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(base + '/#ctl');
  assert.equal(await page.locator('#bStart, #bStop').count(), 0);
  const stop = page.locator('#qStop');
  await page.locator('#qStop:enabled').waitFor();
  const events = [];
  page.on('dialog', async dialog => {
    events.push(dialog.message());
    if (events.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  await stop.click();
  assert.equal(posts, 0);
  assert.equal(events.length, 1);
  const sent = page.waitForRequest('**/api/scan/stop', { timeout: 5000 });
  assert.match(events[0], /Dừng quét.*tất cả/);
  await stop.press('Enter');
  await sent;
  const spinning = await stop.evaluate(b => {
    b.click();
    return [b.getAttribute('aria-busy'), getComputedStyle(b, '::before').animationName];
  });
  assert.deepEqual(spinning, ['true','btn-spin']);
  gate.resolve();
  await page.waitForFunction(() => !document.querySelector('[data-task="scan-stop"][aria-busy]'));
  assert.equal(events.length, 2);
  assert.equal(posts, 1);
});

for (const [width, colorScheme] of [[1280, 'light'], [640, 'dark']]) {
  test('Điều khiển · quét chung, từng tài khoản và các mục gập ở ' + width + 'px', async t => {
    const page = await navigationPage(t, {viewport:{width, height:844}, colorScheme});
    const posts = [];
    let running = false;
    await page.route('**/api/status*', async route => {
      const response = await route.fetch(), data = await response.json();
      data.scanner.running = running;
      data.scanner.accounts[0].running = running;
      data.scanner.accounts[1].alert = 'Cần xác minh tài khoản';
      await route.fulfill({response, json:data});
    });
    await page.route('**/api/scan/{start,stop}', async route => {
      const request = route.request();
      const action = new URL(request.url()).pathname.split('/').pop();
      posts.push([action, request.postDataJSON()?.acc]);
      running = action === 'start';
      await route.fulfill({json:{ok:true}});
    });
    await page.goto(base + '/#ctl');
    const accounts = page.locator('#accBody .ctl-account');
    const first = page.locator('#accBody .ctl-account[data-id=a1]');
    await first.locator('[data-a=start]').waitFor();
    await page.locator('#sp_box input:checked').waitFor();
    assert.equal(await accounts.count(), 4);
    assert.equal(await accounts.locator('button:visible').count(), 4);
    assert.equal(await page.locator('#bSnap:visible, #lagCapture:visible, #exitHistory:visible, #ctl_lag:visible, #ctl_slow:visible, #sc_days:visible').count(), 0);
    assert.ok(await page.getByText(/Cần xác minh tài khoản/).first().isVisible());
    assert.equal(await page.locator('#ctl input[type=number]:visible, #ctl .a_name:visible').count(), 0);
    assert.ok(await page.locator('#ctl').getByRole('button',{name:'Thư mục ảnh ở Kho'}).isVisible());
    const count = await page.locator('#ctl').evaluate(section =>
      [...section.querySelectorAll('button,summary,a.btn,select,input:not([type=hidden])')]
        .filter(el => el.checkVisibility({visibilityProperty:true}) && el.getClientRects().length).length);
    assert.ok(count < 20, 'Điều khiển có ' + count + ' nút và ô');
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await fits();
    for (const id of ['#ctl_scores', '#ctl_trouble']) {
      await page.locator(id + ' > summary').press('Enter');
    }
    await first.locator('summary').press('Enter');
    for (const selector of ['#bSnap','#lagCapture','#exitHistory summary','#ctl_lag','#ctl_slow','#sc_days',
      '.a_name','.a_en','.a_mode','.a_speed','[data-a=open]','[data-a=close]']) {
      assert.ok(await page.locator('#ctl ' + selector + ':visible').count(), selector);
    }
    await fits();
    await first.locator('summary').press('Enter');
    assert.ok(await first.locator('.a_name').isHidden());
    assert.ok(await page.locator('#qStop').isDisabled());
    await page.locator('#qStart').press('Enter');
    await first.locator('[data-a=stop]').waitFor();
    assert.ok(await page.locator('#qStart').isDisabled());
    assert.ok(await page.locator('#qStop').isEnabled());
    assert.ok(await first.locator('[data-a=start]').isHidden());
    let stopPrompt = '';
    page.once('dialog', d => { stopPrompt = d.message(); return d.accept(); });
    await first.locator('[data-a=stop]').press('Enter');
    await first.locator('[data-a=start]').waitFor();
    assert.match(stopPrompt, /Dừng quét/);
    assert.ok(await page.locator('#qStop').isDisabled());
    await first.locator('[data-a=start]').click();
    await first.locator('[data-a=stop]').waitFor();
    assert.deepEqual(posts, [['start',undefined], ['stop','a1'], ['start','a1']]);
  });
}

test('Điều khiển chỉ mở ô số ở Tuỳ chỉnh, đổi chế độ giữ nguyên giá trị đã lưu', async t => {
  const page = await navigationPage(t, {viewport:{width:640,height:844}});
  const presets = [];
  await page.route('**/api/scan/preset', async route => {
    const request = route.request();
    if (request.method() === 'POST') presets.push(request.postDataJSON().preset);
    await route.fulfill({json:{preset:presets.at(-1) ?? 'san', yield:{read:1,new:1,pct:100,accs:[]}}});
  });
  await page.goto(base+'/#ctl');
  await page.locator('#sp_box input[value=san]:checked').waitFor();
  const days = page.locator('#c_daysBack');
  assert.ok(await days.isHidden());
  for (const preset of ['', 'cham', 'san', '']) {
    const changed = page.waitForResponse(r => r.url().endsWith('/api/scan/preset') && r.request().method() === 'POST');
    await page.locator('#sp_box input[value="' + preset + '"]').check();
    await changed;
    await days.waitFor({state:preset ? 'hidden' : 'visible'});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.deepEqual(presets, ['', 'cham', 'san', '']);
  assert.equal(await days.inputValue(), String((await (await fetch(base+'/api/status')).json()).settings.daysBack));
});

test('Điều khiển vẫn quét thư mục Drive khi chưa nối Notion', async t => {
  const page = await navigationPage(t);
  const calls = [];
  await page.route('**/api/inventory/sync', route => route.fulfill({
    json:{notion:{configured:false}, drive:{configured:true}}
  }));
  await page.route('**/api/{items/sync,drive/scan}', route => {
    calls.push([route.request().method(),new URL(route.request().url()).pathname]);
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(base+'/#ctl');
  await page.locator('#ctl_syncNow').click();
  await page.locator('#ctl_syncNow:enabled').waitFor();
  assert.deepEqual(calls, [['POST','/api/drive/scan']]);
});

test('Quét chung chờ lưu thay đổi tài khoản, lỗi lưu thì không quét và thử lại được', async t => {
  const page = await navigationPage(t);
  const calls = [];
  await page.route('**/api/accounts', route => {
    calls.push(route.request().postDataJSON());
    if (calls.length <= 2) return route.fulfill({status:500,json:{error:'Lỗi lưu thử'}});
    return route.fulfill({json:{ok:true}});
  });
  await page.route('**/api/scan/start', route => {
    calls.push('start');
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(base + '/#ctl');
  const acc = page.locator('#accBody .ctl-account[data-id=a1]');
  await acc.locator('summary').press('Enter');
  const name = acc.locator('.a_name');
  await name.fill('Tài khoản mẫu');
  const save = page.waitForResponse('**/api/accounts');
  await name.press('Tab');
  await save;
  const start = page.locator('#qStart');
  await start.click();
  await page.locator('#qStart:not([aria-busy])').waitFor();
  const edit = {id:'a1',key:'name',value:'Tài khoản mẫu'};
  assert.deepEqual(calls,[edit, edit]);
  await start.click();
  await page.locator('#qStart:not([aria-busy])').waitFor();
  assert.deepEqual(calls,[edit, edit, edit, 'start']);
});

test('Dòng khách vẽ lại khi đang cất vẫn chặn bấm lặp, có thể thử lại sau lỗi', async t => {
  const page = await pageFor(t);
  await page.route('**/*', r => new URL(r.request().url()).origin === base && r.request().method() === 'GET' ? r.continue() : r.abort());
  const inbox = require('./inbox-fixture')();
  const row = inbox.person('msg:9', '🔥 An', {waitSince:Date.now(), events:[inbox.event('msg:9','chat','a','✅ Còn không? 📦',0)]});
  inbox.people = [row];
  const sent = [], held = [];
  await page.route('**/api/inbox*', route => {
    if (route.request().method() === 'GET') return inbox.handle(route);
    sent.push(route.request().postDataJSON());
    held.push(route);
  });
  let confirms = 0;
  page.on('dialog', d => { confirms++; return d.dismiss(); });
  await page.goto(base + '/#inbox');
  const answered = page.locator('#ib_list [data-key="msg:9"] [data-act=answered]');
  await answered.click();
  await answered.and(page.locator('[aria-busy=true]')).waitFor();
  await answered.click({force:true});
  // Dữ liệu đổi, dòng được vẽ lại trong lúc máy chủ chưa trả lời.
  row.events[0].text += ' nữa';
  await page.evaluate(() => window.inboxPanel.open());
  await page.locator('#ib_list', {hasText:'📦 nữa'}).waitFor();
  assert.equal(await answered.getAttribute('aria-busy'), 'true');
  await answered.click({force:true});
  assert.equal(sent.length, 1);
  await held[0].fulfill({status:500, json:{error:'Lỗi thử'}});
  await page.locator('#ib_list [data-act=answered]:not([aria-busy])').waitFor();
  await answered.click();
  await answered.and(page.locator('[aria-busy=true]')).waitFor();
  assert.equal(sent.length, 2);
  await held[1].fulfill({status:500, json:{error:'Lỗi thử'}});
  assert.equal(confirms, 0);
  assert.match(await page.locator('#ib_list').innerText(), /🔥 An[\s\S]*✅ Còn không\? 📦 nữa/);
});

test('Nút lưu mục tiêu chỉ áp dụng cho tài khoản đã chọn, giữ nháp riêng khi chuyển tài khoản', async t => {
  const page = await pageFor(t, { viewport: { width: 640, height: 844 }, isMobile: true, hasTouch: true });
  const sent = [];
  const hold = Promise.withResolvers();
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (request.method() === 'GET') return route.continue();
    if (url.pathname !== '/api/post/calendar/target') return route.abort();
    sent.push(request.postDataJSON());
    await hold.promise;
    await route.fulfill({ status: 409, json: { error: 'Chưa lưu được mục tiêu thử' } });
  });
  await page.goto(base + '/#post');
  const select = acc => page.locator('#pc_tabs [data-a="' + acc + '"]').click();
  const input = page.locator('#pc_targetValue'), save = page.locator('#pc_targetSave');
  await page.locator('#pc_tabs [data-a="all"]').waitFor();
  assert.equal(await save.isVisible(), false);
  await select('gb');
  const initial = await input.inputValue();
  await select('ba');
  await input.fill('144');
  await select('gb');
  assert.equal(await input.inputValue(), initial);
  await input.fill('82');
  await select('ba');
  assert.equal(await input.inputValue(), '144');
  try {
    const posted = page.waitForRequest('**/api/post/calendar/target', { timeout: 5000 });
    await save.click();
    await posted;
    await save.evaluate(b => b.click());
    assert.equal(await save.isDisabled(), true);
    assert.equal(await save.getAttribute('aria-busy'), 'true');
    await select('gb');
    assert.equal(await input.inputValue(), '82');
  } finally { hold.resolve(); }
  await page.waitForFunction(() => !document.querySelector('#pc_targetSave').disabled);
  assert.deepEqual(sent, [{ acc: 'ba', target: 144 }]);
  assert.equal(await input.inputValue(), '82');
  await select('ba');
  assert.equal(await input.inputValue(), '144');
  await select('all');
  assert.equal(await save.isVisible(), false);
});

/* Điều hướng 4.3.36 — dùng máy chủ tạm của tệp này, chỉ cho đọc dữ liệu cục bộ. */
async function navigationPage(t, options) {
  const page = await pageFor(t, options);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(8000);
  await page.route('**/*', r => {
    const req = r.request();
    return new URL(req.url()).origin === base && req.method() === 'GET' ? r.continue() : r.abort();
  });
  return page;
}

async function expectPage(page, path) {
  const [name, sub] = path.split('/');
  await page.waitForFunction(path => location.hash === '#' + path, path);
  assert.deepEqual(await page.evaluate(() => ({
    selected: [...document.querySelectorAll('#nav button.on[aria-current=page]')].map(b => b.dataset.t),
    visible: [...document.querySelectorAll('main > section.on')].map(b => b.id)
  })), {selected: [['who','tools','raw'].includes(name) ? 'radar' : name], visible: [name]});
  if (name === 'post') {
    assert.equal(await page.locator('#po_sub .on[aria-selected=true]').getAttribute('data-p'), sub);
    assert.equal(await page.locator('#post .popane.on').getAttribute('data-p'), sub);
  }
}

test('Kho gốc thử lại đúng trang, CSV lấy từ đầu bộ lọc và bỏ phản hồi tìm kiếm cũ',async t=>{
  const page=await navigationPage(t);
  const offsets=[];
  const held=Promise.withResolvers();
  await page.route(base+'/api/posts?**',async route=>{
    const query=new URL(route.request().url()).searchParams;
    const q=query.get('q'), offset=Number(query.get('offset'));
    if(q==='truoc')await held.promise;
    if(q==='mau') {
      offsets.push(offset);
      if(offsets.length===2)return route.fulfill({status:503,json:{error:'Thử lại trang này'}});
    }
    const total=q==='mau'?400:1;
    const rows=Array.from({length:Math.min(200,total-offset)},(_,i)=>({
      id:q+(offset+i),text:q,author:'Khách mẫu',intent:'MUA',capturedAt:Date.now(),confidence:1
    }));
    await route.fulfill({json:{total,rows}});
  });
  await page.route(base+'/api/export.csv?**',r=>r.fulfill({status:204}));
  await page.goto(base+'/#raw');
  await page.fill('#g_q','mau');
  await page.waitForFunction(()=>document.querySelectorAll('#g_body tr').length===200);
  const fail=page.waitForResponse(r=>r.status()===503);
  await page.click('#g_more');
  await fail;
  await page.click('#g_more');
  await page.locator('#g_body tr[data-id="mau399"]').waitFor();
  assert.deepEqual(offsets,[0,200,200]);
  assert.equal(await page.locator('#g_body tr').count(),400);
  const csv=page.waitForRequest(base+'/api/export.csv?**');
  await page.locator('#raw button').filter({hasText:'CSV'}).click();
  const params=new URL((await csv).url()).searchParams;
  assert.equal(params.get('q'),'mau');
  assert.equal(Number(params.get('offset')),0);

  const old=page.waitForRequest(r=>r.url().includes('q=truoc'));
  await page.fill('#g_q','truoc');
  await old;
  await page.fill('#g_q','sau');
  await page.locator('#g_body tr[data-id="sau0"]').waitFor();
  const response=page.waitForResponse(r=>r.url().includes('q=truoc'));
  held.resolve();
  await (await response).finished();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.locator('#g_body tr').getAttribute('data-id'),'sau0');
});

test('đường dẫn thắng lựa chọn cũ, F5 và Lùi/Tiến theo đúng tab con, không lặp trang', async t => {
  const page = await navigationPage(t);
  await page.addInitScript(() => {
    localStorage.setItem('lcr_posub', 'cust');
    localStorage.setItem('lcr_tab', 'raw');
  });
  await page.goto(base + '/#post/rep');
  await expectPage(page, 'post/rep');
  await page.locator('#po_sub [data-p=wait]').click();
  await page.getByRole('button',{name:'Ký gửi ở Kho'}).click();
  await page.reload();
  await expectPage(page, 'warehouse/kg');
  await page.goBack();
  await expectPage(page, 'post/wait');
  await page.goBack();
  await expectPage(page, 'post/rep');
  await page.goForward();
  await expectPage(page, 'post/wait');
  const length = await page.evaluate(() => history.length);
  await page.locator('#po_sub [data-p=wait]').click();
  assert.equal(await page.evaluate(() => history.length), length);
  await page.locator('#po_sub .on').press('End');
  await expectPage(page, 'post/cfg');
  await page.keyboard.press('ArrowLeft');
  await expectPage(page, 'post/lists');
  await page.keyboard.press('Home');
  await expectPage(page, 'post/cal');
  await page.evaluate(() => { location.hash = 'post/missing'; });
  await expectPage(page, 'post/cal');
  await page.evaluate(() => { location.hash = 'raw'; });
  for (const hash of ['sales','sales/inbox','sales/leads','cmt']) {
    await page.goto(base + '/#' + hash);
    await expectPage(page, 'radar');
  }
  await page.goto(base + '/#stock');
  await expectPage(page, 'warehouse/folders');
  await page.locator('#stockImport').waitFor();
  for (const hash of ['post/kg','post/wait/kg']) {   // Ký gửi đã dời vào Kho, đường dẫn cũ vẫn tới nơi
    await page.goto(base + '/#home');
    await page.goto(base + '/#' + hash);
    await expectPage(page, 'warehouse/kg');
    assert.ok(await page.locator('#wh_kg').isVisible());
  }
  await page.goto(base + '/#post/insights');
  await expectPage(page, 'post/cal');
  await page.goto(base + '/#raw');
  await expectPage(page, 'raw');
  assert.equal(await page.locator('#navMoreBtn').getAttribute('aria-expanded'), 'false');
  await page.evaluate(() => { location.hash = 'not-a-page'; });
  await expectPage(page, 'radar');
});

test('Người đăng, Tools, Kho gốc là tab con của Radar, đường dẫn cũ, Lùi và phím mũi tên đều đúng tab', async t => {
  const page = await navigationPage(t), bar = page.locator('#rd_sub');
  const at = async name => {
    await expectPage(page, name);
    assert.equal(await bar.locator('[aria-selected=true]').getAttribute('data-r'), name);
    assert.equal(await page.innerText('#pgT'), 'Radar');
  };
  await page.goto(base + '/#home');
  assert.equal(await bar.isVisible(), false);
  for (const name of ['who','tools','raw']) {
    await page.goto(base + '/#' + name);
    await at(name);
    await page.reload();
    await at(name);
  }
  await bar.locator('[data-r=radar]').click();
  await at('radar');
  await bar.locator('[data-r=radar]').press('ArrowRight');
  await at('who');
  await page.keyboard.press('ArrowRight');
  await at('tools');
  await page.goBack();
  await at('who');
  await page.goBack();
  await at('radar');
  await page.goBack();
  await at('raw');
  await page.goForward();
  await at('radar');
  // Phím duyệt bài không chạy ở tab không có danh sách bài.
  await bar.locator('[data-r=tools]').click();
  await at('tools');
  assert.equal(await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', {key:'d', bubbles:true, cancelable:true});
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  }), false);
  await page.keyboard.press('Alt+1');
  await at('radar');
  await page.keyboard.press('Alt+2');
  await expectPage(page, 'post/cal');
  assert.equal(await bar.isVisible(), false);
});

test('Alt+1…7 theo menu, đúng gợi ý phím và không đổi trang khi có hộp thoại', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#radar');
  const expected = ['radar','post/cal','web','mkt','grp','ctl','set'];
  for (const [i, path] of expected.entries()) {
    const key = 'Alt+' + (i + 1);
    const b = page.locator('#nav button[data-t="' + path.split('/')[0] + '"]');
    assert.equal(await b.getAttribute('aria-keyshortcuts'), key);
    assert.ok((await b.getAttribute('title')).includes(key));
    await page.keyboard.press(key);
    await expectPage(page, path);
  }
  for (const key of ['Alt+8', 'Alt+9', 'Control+Alt+2', 'Alt+Shift+2']) await page.keyboard.press(key);
  await expectPage(page, 'set');
  await page.evaluate(() => document.getElementById('sale_record').showModal());
  await page.keyboard.press('Alt+2');
  await expectPage(page, 'set');
});

test('menu chính còn sáu mục, mục Thêm tự đóng khi về màn chính', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#home');
  assert.deepEqual(await page.locator('#nav button[data-t]:visible').evaluateAll(b => b.map(x => x.dataset.t)), ['home','inbox','radar','warehouse','post','web']);
  await page.locator('#navMoreBtn').click();
  await page.locator('#nav [data-t=grp]').click();
  await expectPage(page, 'grp');
  assert.equal(await page.locator('#navMoreBtn').getAttribute('aria-expanded'), 'true');
  await page.locator('#nav [data-t=warehouse]').click();
  await expectPage(page, 'warehouse');
  assert.equal(await page.locator('#nav [data-t=grp]').isVisible(), false);
});

test('Bảng gọn nằm trong Cài đặt và được nhớ, mức khởi đầu cao hơn mức tối đa thì chỉ đúng chỗ sửa', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#set');
  await page.locator('#denseTable').check();
  assert.equal(await page.evaluate(() => document.body.classList.contains('dense')), true);
  await page.reload();
  assert.equal(await page.locator('#denseTable').isChecked(), true);
  await page.goto(base + '/#post/cfg');
  await page.waitForFunction(() => document.querySelector('#pc_rs').value);
  await page.fill('#pc_rm', '20');
  await page.click('#po_saveSettings');
  await page.locator('#pc_rs:focus').waitFor();
  assert.match(await page.locator('#flash').innerText(), /cao hơn mức tối đa 20/);
});

test('màn hẹp cuộn menu riêng, không đè tiêu đề và giữ tab đã chọn trong khung', async t => {
  const page = await navigationPage(t, {isMobile:true, hasTouch:true, viewport:{width:640,height:844}});
  await page.goto(base + '/#post/lists');
  for (const name of ['mkt','set','ctl','tools','post/lists']) {
    await page.evaluate(name => { location.hash = name; }, name);
    await expectPage(page, name);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'đầu trang ' + name);
  }
  for (const width of [640,700,701,900,1366]) {
    await page.setViewportSize({width,height:844});
    await page.keyboard.press('Alt+7');
    await expectPage(page, 'set');
    await page.keyboard.press('Alt+2');
    await expectPage(page, 'post/lists');
    const metrics = await page.evaluate(() => {
      const box = document.querySelector('aside');
      const seen = (el, parent) => {
        const r = el.getBoundingClientRect(), p = parent.getBoundingClientRect();
        return r.left >= p.left - 1 && r.right <= p.right + 1;
      };
      return {
        overflow: document.documentElement.scrollWidth > innerWidth,
        horizontal: box.scrollWidth > box.clientWidth,
        unobscured: innerWidth > 900 || box.getBoundingClientRect().bottom <= document.querySelector('#pgT').getBoundingClientRect().top,
        main: seen(box.querySelector('button.on'), box),
        sub: seen(document.querySelector('#po_sub .on'), document.getElementById('po_sub'))
      };
    });
    assert.deepEqual(metrics, {overflow:false,horizontal:width<=900,unobscured:true,main:true,sub:true}, width+'px');
  }
});

test('Thanh Kênh Facebook ưu tiên lịch và khách hỏi, mở Nâng cao bằng bàn phím và giữ thẻ khi tải lại', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#post/cal');
  await page.waitForFunction(() => !!PO);
  const more = page.locator('#po_moreTabs');
  const advanced = page.locator('#po_advanced');
  for (const width of [1366,640]) {
    await page.setViewportSize({width,height:844});
    const layout = await page.evaluate(() => {
      postLayout.status({...PO, settings:{...PO.settings,on:true}, accs:PO.accs.map(a=>({...a,busy:true}))});
      navBadge($('#po_subWait'), 102, 'món chờ lên bài');
      const tabs = $('#po_sub'), right = tabs.getBoundingClientRect().right;
      return {
        first: [...tabs.querySelectorAll('button')].filter(b=>b.offsetWidth && b.getBoundingClientRect().right <= right + 1)
          .map(b=>b.dataset.p),
        fits: document.documentElement.scrollWidth <= innerWidth,
        status: $('#po_status').textContent
      };
    });
    assert.equal(layout.fits,true);
    assert.deepEqual(layout.first.slice(0,2), ['cal','wait']);
    if (width === 1366) {
      assert.deepEqual(layout.first,['cal','wait','jobs','tong']);
      assert.match(layout.status,/3 đang chạy/);
    }
    assert.equal(await advanced.locator('button:visible').count(),0);
    await more.press('Enter');
    assert.deepEqual(await advanced.locator('button:visible').evaluateAll(nodes=>nodes.map(b=>b.dataset.p || b.id)),['rep','lists','cfg']);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'po_tab_rep');
    await page.keyboard.press('Escape');
    assert.equal(await more.getAttribute('aria-expanded'),'false');
    assert.equal(await more.evaluate(el=>document.activeElement===el),true);
  }
  assert.equal(await page.locator('#po_tab_insights, #po_tab_kg').count(), 0);
  await more.click();
  await advanced.getByRole('tab',{name:'Đối soát'}).click();
  await page.reload();
  await expectPage(page,'post/rep');
  assert.equal(await advanced.locator('button:visible').count(),1);
  await page.locator('#po_tab_rep').press('Home');
  await expectPage(page,'post/cal');
});

test('Tạo bài giữ bản nháp và bộ lọc Chờ lên bài khi đi qua Điều khiển', async t => {
  const page = await navigationPage(t, {viewport:{width:640,height:844}});
  await page.route(base + '/api/post/groups', r => r.continue());
  await page.route(base + '/api/post/preview', r => r.continue());
  await page.route(base + '/api/post/fb-preview', r => r.continue());
  await page.goto(base + '/#post/cal');
  assert.equal(await page.locator('.po-shortcuts a[href="#stock"]').count(), 0);
  const waiting = page.locator('#po_tab_wait');
  const create = page.locator('#po_quickCreate');
  await waiting.click();
  await expectPage(page,'post/wait');
  await page.locator('#pw_find').fill('Món thử');
  await page.keyboard.press('Alt+6');
  await expectPage(page,'ctl');
  await page.keyboard.press('Alt+2');
  await expectPage(page,'post/wait');
  assert.equal(await page.locator('#pw_find').inputValue(),'Món thử');
  await create.click();
  await page.locator('#pe_title').fill('Nháp thử');
  await page.locator('#po_tab_cal').click();
  await expectPage(page,'post/cal');
  await waiting.click();
  await expectPage(page,'post/wait');
  assert.equal(await page.locator('#pw_find').inputValue(),'Món thử');
  await page.goBack();
  await expectPage(page,'post/cal');
  assert.match(await create.innerText(),/Soạn tiếp/);
  await create.click();
  await expectPage(page,'post/jobs');
  assert.equal(await page.locator('#pe_title').inputValue(),'Nháp thử');
});

test('huy hiệu 0, 99, 100 và hai số lớn đồng thời, không rút gọn số gốc', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#post/cal');
  const result = await page.evaluate(() => {
    const rd = document.getElementById('rdCnt');
    const radar = [0,1,99,100,247].map(n => {
      navBadge(rd, n, 'bài');
      return [rd.textContent, rd.offsetWidth > 0, rd.title];
    });
    const parent = document.querySelector('#nav [data-t=post]');
    parent.classList.add('pc-live');
    const badges = ['poCnt','po_saleCnt'].map(id => document.getElementById(id));
    badges.forEach(el => navBadge(el, 123, 'món'));
    return {radar, places:badges.map(el => el.closest('button').dataset.t),
      fits:badges.every(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth),
      exact:parent.lastElementChild.getAttribute('aria-label')};
  });
  assert.deepEqual(result, {radar:[['0',false,'0 bài'],['1',true,'1 bài'],['99',true,'99 bài'],
    ['99+',true,'100 bài'],['99+',true,'247 bài']], places:['inbox','post'], fits:true, exact:'123 món'});
});

test('mở Món sau lượt tải huy hiệu ở nền vẫn vẽ đủ hàng ngay lần đầu', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#ctl');
  const requests = [];
  page.on('request', req => {
    const route = new URL(req.url()).pathname;
    if (route === '/api/post/state' || route === '/api/post/badges') requests.push(route);
  });
  await page.evaluate(() => Promise.all([refreshPostBadges(false),refreshPostBadges(false)]));
  assert.deepEqual(requests,['/api/post/badges']);
  assert.equal(await page.locator('#po_jobs tr').count(), 0);
  await page.locator('#nav [data-t=post]').click();
  await page.locator('#po_sub [data-p=jobs]').click();
  await page.locator('#po_jobs tr').first().waitFor();
  assert.equal(requests.filter(x => x === '/api/post/state').length,1);
  assert.ok((await page.locator('#po_jobs').innerText()).includes('Món thử lịch'));
  await expectPage(page, 'post/jobs');
});

test('liên kết Ký gửi báo được lỗi tải và bấm lại để thử, không nhân đôi lịch sử', async t => {
  const page = await navigationPage(t);
  await page.route('**/api/consign', r => r.fulfill({status:503,json:{error:'Tạm ngắt kết nối'}}), {times:1});
  await page.goto(base + '/#post/wait/kg');
  await expectPage(page, 'warehouse/kg');
  await page.locator('#wh_kg').getByText(/Bấm lại Ký gửi/).waitFor();
  const length = await page.evaluate(() => history.length);
  await page.locator('.wh-tabs [data-wh=kg]').click();
  await page.locator('#kg_per').waitFor();
  await expectPage(page, 'warehouse/kg');
  assert.equal(await page.evaluate(() => history.length), length);
});

test('Radar xoá lịch sử lệnh cũ, giữ phím mặc định của trình duyệt', async t=>{
  const page=await navigationPage(t,{viewport:{width:1280,height:800}});
  await page.addInitScript(()=>localStorage.setItem('lcr_commands_recent','[]'));
  await page.goto(base+'/#radar');
  assert.equal(await page.locator('#cmdkBtn,#cmdk').count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem('lcr_commands_recent')),null);
  assert.equal(await page.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,cancelable:true,bubbles:true}))),true);
});

for (const [width,theme] of [[1366,'light'],[640,'dark']]) {
  test('Kênh Facebook gọn · tìm, sửa, lọc, mở công cụ và giữ cài đặt ở '+width+'px', async t => {
    const page = await navigationPage(t, {viewport:{width,height:850}, colorScheme:theme});
    await page.route(base + '/api/post/preview', r => r.continue());
    await page.route(base + '/api/post/fb-preview', r => r.continue());
    await page.route(base + '/api/drive', r => r.fulfill({json:{rows:[{id:'ui-stock',dir:'Kho/087 Món thử lịch'}]}}));
    const writes = [], requests = [];
    page.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/api/post/') && !['/api/post/preview','/api/post/fb-preview'].includes(path) && r.method() !== 'GET') writes.push(path);
      requests.push(path);
    });
    await page.goto(base+'/#post/cal');
    await page.locator('#pc_tabs button').first().waitFor();
    const go = async pane => {
      const button = page.locator('#po_sub [data-p='+pane+']');
      if (['lists','cfg','rep'].includes(pane)) await page.locator('#po_moreTabs').click();
      await button.click();
    };
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
    assert.equal(await page.locator('#po_accs .stat, #po_jobs tr, #po_lists .po-list').count(), 0);
    await page.locator('#po_controlsSummary').click();
    await page.locator('#po_accs .stat').first().waitFor();
    await fits();
    await go('jobs');
    assert.equal(await page.locator('#po_controlsDetails').evaluate(el=>el.open),false);
    const job = page.locator('#po_jobs tr[data-job-row]').first();
    await job.waitFor();
    await page.locator('#po_find').fill('MON thu LICH');
    assert.equal(await job.isVisible(),true);
    assert.equal(requests.includes('/api/drive'),false);
    await page.locator('#po_find').fill('087');
    await job.waitFor();
    assert.equal(requests.filter(path => path === '/api/drive').length,1);
    await page.locator('#po_find').fill('MON thu LICH');
    await page.locator('#po_filter').selectOption('sold');
    await page.locator('#po_empty').waitFor();
    await page.locator('#po_filter').selectOption('');
    const more = job.locator('[popovertarget]');
    await more.click();
    const pop = job.locator('.po-menu');
    await pop.waitFor();
    const rect = await pop.boundingBox();
    assert.ok(rect.x>=0 && rect.x+rect.width<=width && rect.y>=0 && rect.y+rect.height<=850, JSON.stringify(rect));
    await page.keyboard.press('Escape');
    await pop.waitFor({state:'hidden'});
    await job.locator('.po-job-name').press('Enter');
    await page.locator('#po_ed').waitFor();
    assert.equal(await page.locator('#po_library').isVisible(),false);
    await fits();
    await page.locator('#po_ed').getByRole('button',{name:'Đóng',exact:true}).click();
    await job.waitFor();
    assert.equal(await page.locator('#po_find').inputValue(),'MON thu LICH');
    await go('wait');
    await page.locator('#pw_chips button').first().waitFor();
    await page.locator('#pw_find').fill('không trùng mục thử');
    await page.locator('#pw_empty').waitFor();
    await page.locator('#pw_find').fill('mon thu');
    await page.locator('#pw_list .pw-card').first().waitFor();
    // Sắp xếp thư mục nằm cùng các việc về thư mục ảnh ở Kho, đây chỉ còn đường dẫn sang.
    assert.equal(await page.locator('#pw_reorg').isVisible(), false);
    await page.locator('#pw_folders').click();
    await expectPage(page, 'warehouse/folders');
    await fits();
    await page.locator('#pw_reorg').press('Enter');
    await page.locator('#pw_dBody [data-x]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#pw_reorg:focus').waitFor();
    await page.goBack();
    await fits();
    await go('lists');
    const list = page.locator('.po-list-toggle').first();
    await list.waitFor();
    await page.locator('#po_groupFind').fill('không có nhóm này');
    await page.locator('#po_groupEmpty').waitFor();
    await page.locator('#po_groupFind').fill('');
    await list.click();
    await page.locator('#po_lists [title="Đổi tên"]').waitFor();
    await fits();
    await go('cfg');
    await page.locator('#pl_levels button').first().waitFor();
    assert.equal(await page.locator('#pl_levels button').count(),3);
    assert.equal(await page.locator('.po-settings details[open]').count(),0,'phần ít dùng thì đóng sẵn');
    assert.equal(await page.locator('#po_saveBar').isVisible(),false);
    await page.locator('#po_first > summary').click();
    await page.locator('#pb_firstT').fill('Mẫu chưa lưu');
    assert.equal(await page.locator('#po_saveBar').isVisible(),true);
    await fits();
    await go('rep');
    assert.equal(requests.includes('/api/post/mycomments'),false);
    await Promise.all([page.waitForRequest('**/api/post/mycomments?*'),page.locator('#po_activity summary').click()]);
    await go('cfg');
    await page.locator('#po_first > summary').click();
    assert.equal(await page.locator('#pb_firstT').inputValue(),'Mẫu chưa lưu');
    assert.equal(await page.locator('#pc_msg').textContent(),'Chưa lưu');
    assert.deepEqual(writes,[]);
  });
}

test('hai lượt ngắn sát nhau bấm riêng được, thống kê bỏ món đã bán', async t => {
  const page = await pageFor(t);
  await page.route('**/api/post/calendar?*', async route => {
    const response = await route.fetch(), data = await response.json();
    if (!data.same) {
      data.events = [0, 15].map(minute => {
        const start = new Date(data.from).setHours(9, minute, 0, 0);
        return { key:'short' + minute, type:'ngay', title:'Món thử', acc:'ba', start,
          end:start + 5 * 60000, itemCount:1, n:1, postKinds:['le'], run:{ status:'xong', total:1, ok:1, pending:0, uncertain:0, fail:0 } };
      });
      Object.assign(data, require('../src/calendar-days').calendarDays(data, ''));
    }
    await route.fulfill({ response, json:data });
  });
  await page.route('**/api/post/itemstats?*', route => route.fulfill({ json:{ rows:[
    { jobId:1, title:'Cơ còn', active:1, sends:2, live:1 },
    { jobId:2, title:'Cơ bán', active:0, status:'daban', sends:3, live:2 }
  ] } }));
  await calendarView(page, 'week');
  await page.goto(base + '/#post/cal');
  await page.locator('#pc_tabs [data-a="ba"]').click();
  const events = page.locator('#pc_grid .pc-ev');
  const a = await events.nth(0).boundingBox(), b = await events.nth(1).boundingBox();
  assert.ok(a.y + a.height <= b.y, 'Hai khối xếp trên dưới, không đè nhau');
  assert.ok(a.width > 90 && b.width > 90);
  assert.match(await events.first().getAttribute('title'), /09:00–09:05/);
  await page.locator('#pc_root .pc-box summary').click();
  await page.locator('#pc_items tr[data-j]').first().waitFor();
  assert.equal(await page.locator('#pc_items tr[data-j]').count(), 1);
  assert.equal(await page.locator('#pc_items .t').textContent(), 'Cơ còn');
});

test('lịch tuần: khối một dòng có giờ và tên món, đủ nhãn loại bài, chữ rõ ở cả hai giao diện',async t=>{
  const page=await pageFor(t,{viewport:{width:1450,height:930}});
  const titles=['Ngọn Revo','Chuôi Peri','Cơ nguyên cây','Phá nhảy','Bao cơ','Phụ kiện'];
  await page.route('**/api/post/calendar?*', async route=>{
    const response=await route.fetch(), data=await response.json();
    if(!data.same){
      data.events=Array.from({length:21},(_,i)=>{
        const day=i%7, slot=Math.floor(i/7);
        const d=new Date(data.from); d.setDate(d.getDate()+day);d.setHours(9+slot*2,day%2*25,0,0);
        const start=d.getTime(),title=titles[i%titles.length],auto=i%3===1;
        const postKinds=i===1?['le','tong','kygui']:[['le','tong','kygui'][i%3]];
        return {key:'test'+i,type:auto?'phien':'lich',title,acc:'ba',start,end:start+75*60000,
          n:3,done:0,status:'cho',titles:[title],tasks:[],postKinds,itemCount:i===1?6:1,
          run:start<Date.now()?{status:'xong',ok:3,pending:0,uncertain:0,fail:0}:null};
      });
      // Từ 5.15, chỉ mục từng ngày phải được tính lại cho 21 sự kiện giả lập.
      Object.assign(data,require('../src/calendar-days').calendarDays(data,''));
    }
    await route.fulfill({response,json:data});
  });
  await calendarView(page,'week');
  await page.goto(base+'/#post/cal');
  const events=page.locator('#pc_grid .pc-ev');
  await events.first().waitFor({timeout:6500});
  await page.locator('#pc_scroller').evaluate(el=>{el.scrollTop=70;});
  for (const theme of ['light','dark']) {
    await page.evaluate(theme=>appTheme.set(theme),theme);
    await page.waitForTimeout(250);
    const sample=await events.evaluateAll(nodes=>nodes.map(el=>{
      const css=getComputedStyle(el);
      const ctx=document.createElement('canvas').getContext('2d');
      function luminance(color){
        ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
        const [r,g,b]=ctx.getImageData(0,0,1,1).data.slice(0,3).reduce((a,c)=>{
          const f=c/255;a.push(f<=0.04045?f/12.92:((f+0.055)/1.055)**2.4);return a;
        },[]);
        return .2126*r+.7152*g+.0722*b;
      }
      // Nền khối có thể trong suốt một phần nên tô nền thẻ trước.
      luminance(getComputedStyle(document.querySelector('.pc-calwrap')).backgroundColor);
      const bg=luminance(css.backgroundColor), fg=luminance(getComputedStyle(el.querySelector('b')).color);
      return [el.offsetHeight,(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)];
    }));
    assert.equal(await events.count(),21);
    assert.deepEqual(await page.locator('#pc_legend span').allTextContents(),['Sắp tới','Đang đăng','Đã xong','Bị bỏ','Có lỗi','TBài tổng','KKý gửi']);
    assert.equal(await page.locator('#pc_today, #pc_warns').count(),0);
    const mixed=page.locator('#pc_grid [data-key=test1]');
    assert.deepEqual(await mixed.locator('em').allTextContents(),['T','K']);
    assert.equal(await mixed.locator('time').textContent(),'09:25');
    assert.equal(await mixed.locator('b').textContent(),'Peri');
    assert.match(await mixed.getAttribute('aria-label'),/6 món/);
    assert.match(await mixed.getAttribute('aria-label'),/Bài lẻ \+ Bài tổng \+ Ký gửi/);
    assert.equal(await events.first().locator('b').textContent(),'Revo');
    assert.equal(await events.first().locator('em').count(),0);
    assert.equal(new Set(sample.map(r=>r[0])).size,1,'Mọi khối cao bằng nhau');
    assert.ok(sample.every(r=>r[1]>=4.5),JSON.stringify(sample));
    if(process.env.LCR_CAL_SHOT) await page.screenshot({path:path.join(process.env.LCR_CAL_SHOT,'calendar-'+theme+'.png'),animations:'disabled'});
  }
});

/* Lịch bịa giữa trưa Thứ 3: đủ phiên bị bỏ, đã xong, đang đăng, sắp tới và ba phiên sát giờ ngày mai. */
async function fakeCalendar(t,view,viewport){
  const page=await pageFor(t,{viewport}), box={i:3,moves:[],errors:[]};
  page.on('pageerror',e=>box.errors.push(e.message));
  t.after(()=>assert.deepEqual(box.errors,[]));
  const noon=new Date();noon.setHours(12,0,0,0);noon.setDate(noon.getDate()-(noon.getDay()+6)%7+1);
  await page.clock.setFixedTime(noon);
  if(view)await calendarView(page,view);
  await page.route('**/api/post/plan/edit',r=>{box.moves.push(r.request().postDataJSON());return r.fulfill({json:{ok:true}});});
  await page.route('**/api/post/calendar?*',async route=>{
    const from=+new URL(route.request().url()).searchParams.get('from');
    const response=await route.fetch(),data=await response.json(),t0=noon.getTime();
    const run={id:5,status:'dang',total:6,ok:2,pending:0,uncertain:0,fail:0,warn:[]};
    const ev=(key,acc,minute,status,over)=>({key,planId:+key.slice(1),type:'phien',acc,status,start:t0+minute*60e3,end:t0+(minute+30)*60e3,n:6,done:status==='xong'?6:0,msg:'',locked:false,run:null,
      titles:['Ngọn Revo rất dài để xem có tràn khung hay không','Chuôi Peri','Bao Mezz'],title:'3 món',itemCount:3,postKinds:['le'],tasks:[{jobId:1,gid:'501',name:'Nhóm 501',title:'Ngọn Revo',url:''}],...over});
    data.events=[ev('p1','ba',-300,'bo',{msg:'Quá giờ'}),ev('p2','ba',-200,'bo',{msg:'Quá giờ'}),ev('p3','ba',-100,'xong'),ev('p4','ba',-10,'dang',{run}),ev('p5','ba',120,'cho'),
      ev('p6','gb',60,'cho'),ev('p7','er',180,'cho'),ev('p8','ba',1440,'cho'),ev('p9','gb',1442,'cho'),ev('p10','er',1444,'cho'),ev('p11','gb',1448,'cho')].filter(e=>e.start>=from&&e.start<from+7*864e5);
    data.events.sort((a,b)=>a.start-b.start);
    Object.assign(data,{same:false,from,parts:undefined,on:true,live:{ba:{busy:true,queue:0,cur:{runId:5,planId:4,i:box.i,n:6,group:'Nhóm Hà Nội'}}}});
    await route.fulfill({response,json:data});
  });
  await page.goto(base+'/#post/cal');
  return {page,box};
}

test('chế độ Ngày: ba cột, gộp phiên bị bỏ, tiến độ tự cập nhật mà giữ con trỏ, đi giữa Ngày và Tuần',async t=>{
  const {page,box}=await fakeCalendar(t,null,{width:1000,height:1000});
  const day=page.locator('#pc_day');
  await day.locator('.pd-row.run').waitFor();
  assert.equal(await day.locator('.pd-col').count(),3);
  assert.equal(await day.locator('.pd-row.next').count(),2,'Gia Bảo và Eric có phiên kế tiếp, Bá Long đang đăng');
  const missed=day.locator('details.miss');
  assert.match(await missed.locator('summary').textContent(),/2 phiên bị bỏ/);
  assert.equal(await missed.locator('.pd-row').first().isVisible(),false);
  await missed.locator('summary').click();
  await day.locator('.pd-row.run').focus();
  box.i=4;
  await page.evaluate(()=>pcLoad(true));
  assert.match(await day.locator('.pd-row.run').textContent(),/nhóm 4\/6/);
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'p4');
  assert.equal(await missed.locator('.pd-row').first().isVisible(),true,'Phần đang mở vẫn mở sau khi tự tải');
  await page.keyboard.press('Enter');
  await page.locator('#pc_dlg [data-op=close]').click();
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'p4');
  await page.locator('#pc_next').click();
  assert.match(await page.locator('#pc_wk').textContent(),/Thứ 4/);
  assert.equal(await day.locator('.pd-row').count(),4);
  await page.locator('#pc_nowb').click();
  assert.match(await page.locator('#pc_wk').textContent(),/Hôm nay/);
  for(let i=0;i<2;i++)await page.locator('#pc_prev').click();
  await day.getByText('Ngày này không có phiên nào.').waitFor();
  assert.match(await page.locator('#pc_wk').textContent(),/Chủ nhật/);
  await page.locator('#pc_view [data-view=week]').click();
  await page.locator('#pc_next').click();
  await page.locator('#pc_grid .pc-ev').first().waitFor();
  await page.reload();
  await page.locator('#pc_grid .pc-ev').first().waitFor();
  assert.equal(await day.isVisible(),false,'Nhớ chế độ Tuần sau khi tải lại');
  await page.locator('#pc_grid .pc-hd.today').click();
  await day.locator('.pd-row.run').waitFor();
  await page.setViewportSize({width:640,height:844});
  await page.waitForFunction(()=>document.querySelectorAll('#pc_day .pd-col').length===1);
  const starts=await day.locator('.pd-row:is(.run,.wait) .pd-h time').allTextContents();
  assert.deepEqual(starts,[...starts].sort(),'Màn hẹp trộn ba tài khoản theo giờ');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test('chế độ Tuần: phiên lố qua 0h đêm Chủ nhật nằm ở cột Chủ nhật, không mất ở cả hai tuần',async t=>{
  const page=await pageFor(t,{viewport:{width:1440,height:950}});
  await calendarView(page,'week');
  await page.goto(base+'/#post/cal');
  const times=k=>page.locator(`#pc_grid .pc-col[data-k="${k}"] .pc-ev time`).allTextContents();
  const week=re=>page.waitForFunction(re=>new RegExp(re).test(document.querySelector('#pc_wk').textContent),re);
  await week('Tuần này');
  await page.locator('#pc_prev').click();
  await week('Tuần trước');
  assert.deepEqual(await times(0),['08:00'],'Lượt 01:30 thuộc ngày đăng Chủ nhật tuần trước nữa');
  await page.locator('#pc_prev').click();
  await week('^Tuần \\d');
  assert.deepEqual(await times(6),['01:30'],'Chỉ thêm phiên trước giờ chạy, không kéo theo phiên ban ngày của Thứ 2');
  assert.equal(await page.locator('#pc_grid .pc-ev').count(),1);
  const sunday=page.locator('#pc_grid .pc-hd[data-day="6"]');
  assert.match(await sunday.textContent(),/2\/2 nhóm/);
  await page.locator('#pc_range').click();
  assert.equal(await page.locator('#pc_grid .pc-ev').count(),0,'Xem cả ngày thì cột Chủ nhật dừng ở 24h');
  await page.locator('#pc_range').click();
  await page.locator('#pc_grid .pc-ev').click();
  await page.locator('#pc_dBody').filter({hasText:/Thứ 2 .*01:30/}).waitFor();
  await page.locator('#pc_dlg [data-op=close]').click();
  await sunday.click();
  await page.locator('#pc_day .pd-row').waitFor();
  assert.match(await page.locator('#pc_day .pd-row').textContent(),/01:30/);
  await page.locator('#pc_next').click();
  await page.waitForFunction(()=>document.querySelectorAll('#pc_day .pd-row').length===2);
  assert.match(await page.locator('#pc_wk').textContent(),/Thứ 2/,'Thứ 2 xem theo Ngày vẫn thấy phiên từ 0h');
});

test('chế độ Tuần: kéo sang cột có độ rộng khác, phiên sát giờ gom lại và mở ra ngày đó',async t=>{
  const {page,box}=await fakeCalendar(t,'week',{width:1440,height:950});
  const many=page.locator('#pc_grid .pc-ev.many.wait');
  await many.waitFor();
  assert.match(await many.locator('b').textContent(),/3 phiên/);
  const block=page.locator('#pc_grid [data-key=p5]');
  await block.scrollIntoViewIfNeeded();
  const from=await block.boundingBox(), to=await page.locator('#pc_grid .pc-col').nth(3).boundingBox();
  const y=from.y+from.height/2;
  await page.mouse.move(from.x+60,y);
  await page.mouse.down();
  await page.mouse.move(from.x+90,y+20,{steps:3});
  await page.mouse.move(to.x+to.width/2,y+56,{steps:5});
  await page.mouse.up();
  await page.waitForFunction(()=>!document.querySelector('.pc-ev.dragging'));
  assert.equal(box.moves.length,1);
  assert.equal(box.moves[0].op,'move');
  const at=new Date(box.moves[0].at);
  assert.deepEqual([at.getDay(),at.getHours(),at.getMinutes()],[4,15,0]);
  assert.equal(await page.locator('#pc_dlg').isVisible(),false,'Kéo xong không mở hộp chi tiết');
  await page.waitForTimeout(300);
  await many.click();
  await page.locator('#pc_day .pd-row').first().waitFor();
  assert.equal(await page.locator('#pc_day .pd-row').count(),4);
  assert.match(await page.locator('#pc_wk').textContent(),/Thứ 4/);
});

test('bộ sửa thêm giá phụ, tô vàng, chọn ô giá, tránh đổi nhầm và báo sau lưu',async t=>{
  const page=await navigationPage(t,{viewport:{width:1440,height:940}});
  await page.route(base+'/api/post/preview',r=>r.continue());
  await page.route(base+'/api/post/job',r=>r.continue());
  await page.route(base+'/api/post/groups',r=>r.continue());
  const created=await page.request.post(base+'/api/post/job',{data:{kind:'kygui',title:'Ký gửi thử',acc:'ba',price:2000000,active:false}});
  assert.ok(created.ok());
  const {id}=await created.json();
  await page.goto(base+'/#post/jobs');
  await page.locator('[data-job-row="'+id+'"] [title="Sửa"]').click();
  await page.locator('#pe_extra_add').click();
  await page.getByLabel('Tên giá phụ',{exact:true}).fill('chuôi');
  await page.getByLabel('Giá phụ',{exact:true}).fill('1m2');
  const cap=page.locator('#pe_cap');
  await cap.fill('Bộ 2m, chuôi 1m2, giá cũ 8m5');
  await page.locator('#pe_price_review mark').filter({hasText:'8m5'}).waitFor();
  await page.locator('#pe_price_review').getByText('Giá đăng',{exact:true}).click();
  assert.match(await cap.inputValue(),/giá cũ \{giá\}/);
  await cap.fill('Bộ 2m, chuôi 1m2');
  await page.locator('#pe_save').click();
  await page.locator('#pe_price_note:not(:empty)').waitFor();
  assert.match(await cap.inputValue(),/Bộ \{giá\}, chuôi \{giá chuôi\}/);
});

test('khung Facebook đổi theo caption trong một giây, máy tính và điện thoại',async t=>{
  const page=await navigationPage(t,{viewport:{width:1440,height:960}});
  const post=await page.request.post(base+'/api/post/job',{data:{kind:'kygui',title:'Ngọn mẫu',price:2000000,acc:'ba',captions:{ba:'Còn {giá}',gb:'Bản khác {giá}'},active:false}});
  const {id}=await post.json();
  const sample=fs.readFileSync(path.join(__dirname,'../src/web/template/assets/img/og-cover.jpg'),'base64');
  const uploaded=await page.request.post(base+'/api/post/images',{data:{id,files:Array.from({length:7},(_,i)=>({name:i+'.jpg',data:sample}))}});
  assert.ok(uploaded.ok());
  for(const endpoint of ['fb-preview','preview','groups'])await page.route(base+'/api/post/'+endpoint,r=>r.continue());
  await page.goto(base+'/#post/jobs');
  await page.locator('[data-job-row="'+id+'"] [title="Sửa"]').click();
  const box=page.locator('#pe_fb');
  await box.locator('.fb-card').waitFor();
  assert.equal(await page.locator('#fb_avatar_config, #fb_avatars, #pe_fb .fb-face').count(), 0);
  assert.equal(await box.locator('.fb-photos strong').textContent(),'+2');
  await box.locator('.fb-photos button').last().click();
  await page.locator('.fb-lightbox [aria-label="Ảnh kế"]').click();
  await page.locator('.fb-lightbox').getByText('Đóng',{exact:true}).click();
  await box.locator('[data-fb=acc]').selectOption('gb');
  await box.locator('.fb-caption').filter({hasText:'Bản khác'}).waitFor();
  await box.locator('[data-fb=acc]').selectOption('ba');
  const input=page.locator('#pe_cap');
  for(const mode of ['desktop','mobile']){
    await box.locator('select[data-fb=device]').selectOption(mode);
    const title=mode==='desktop'?'Ngọn thử màu xanh':'Ngọn thử màu tím';
    const start=Date.now();
    await input.fill(title+'\n\nRen radial · {giá}\n#bida');
    await box.locator('.fb-caption').filter({hasText:title}).waitFor({timeout:1000});
    assert.ok(Date.now()-start<=1000);
    assert.match(await box.locator('.fb-caption').textContent(),/2m/);
    assert.equal(await box.locator('.fb-card').getAttribute('data-device'),mode);
    assert.equal(await box.locator('.fb-link').textContent(),'#bida');
    if(process.env.LCR_FB_SHOT){
      await page.setViewportSize({width:1440,height:1650});
      await box.locator('[data-fb=expand]').click();
      const panel=page.locator('.fb-expand .fb-pane');
      await panel.locator('.fb-card').waitFor();
      const w=await panel.locator('.fb-card').evaluate(e=>e.offsetWidth);
      assert.equal(w,mode==='desktop'?680:390);
      await panel.screenshot({path:path.join(process.env.LCR_FB_SHOT,'fb-'+mode+'.png')});
      await panel.locator('[data-fb=expand]').click();
      await page.setViewportSize({width:1440,height:960});
    }
  }
  await box.locator('[data-fb=theme]').click();
  await box.locator('[data-fb=expand]').click();
  await page.locator('.fb-expand .fb-card').waitFor();
  await page.locator('.fb-expand [data-fb=expand]').click();
  await box.locator('.fb-card').waitFor();
  await page.setViewportSize({width:640,height:830});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const bad=await page.request.post(base+'/api/post/fb-preview',{data:{acc:'ba',images:['../outside.jpg']}});
  assert.equal(bad.status(),400);
});

test('khung dùng chung ở Lịch đăng và Bài tổng, đổi đúng nhóm của lượt đã chọn',async t=>{
  const page=await navigationPage(t,{viewport:{width:1440,height:980}});
  await page.route(base+'/api/post/fb-preview',r=>r.continue());
  await page.route(base+'/api/post/preview',r=>r.continue());
  const sent=[];
  page.on('request',r=>{if(r.url().endsWith('/api/post/fb-preview'))sent.push(r.postDataJSON());});
  await page.route('**/api/post/calendar?*',async route=>{
    const response=await route.fetch(),data=await response.json();
    const start=data.from+12*3600000;
    data.events=[{key:'preview-test',type:'phien',title:'Mẫu lịch',acc:'ba',start,end:start+3600000,n:2,done:0,status:'cho',titles:['Mẫu lịch'],
      tasks:['501','502'].map(gid=>({gid,name:'Mẫu '+gid,title:'Mẫu lịch',jobId:1,url:''}))}];
    await route.fulfill({response,json:data});
  });
  await calendarView(page,'week');
  await page.goto(base+'/#post/cal');
  await page.locator('#pc_grid .pc-ev').first().click();
  await page.locator('#pc_fb .fb-card').waitFor();
  const group=page.locator('#pc_dBody [data-fb-gid="502"]');
  await Promise.all([page.waitForResponse('**/api/post/fb-preview'),group.click()]);
  assert.equal(sent.at(-1).gid,'502');
  assert.equal(sent.at(-1).jobId,1);
  await page.locator('#pc_dBody [data-op=close]').click();
  await page.locator('#po_sub [data-p=tong]').click();
  await page.locator('[data-pt-new]').first().click();
  await page.locator('#pt_fb .fb-card').waitFor();
  await page.locator('[data-pt-cap=ba]').fill('Mẫu bài tổng');
  await page.locator('#pt_fb .fb-caption').filter({hasText:'Mẫu bài tổng'}).waitFor();
});
