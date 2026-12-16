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
  db.upsertItems([{id:'ui-stock',name:'Món thử lịch',status:'Còn hàng',price:2000000}],{replace:true});
  const job = store.saveJob({title:'Món thử lịch',itemId:'ui-stock',acc:'ba',captions:{ba:'Bán món thử lịch'},timeMode:'manual',days:[0,1,2,3,4,5,6],times:['18:30']});
  const at = Date.now()-2*60e3;
  db.db.prepare("INSERT INTO prun(jobId,acc,slot,kind,status,createdAt,startedAt,endedAt) VALUES(?,'ba',?,'ngay','xong',?,?,?)").run(job,dayKey(at)+' 18:30',at,at,at+5000);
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

test('mở phiên bằng bàn phím, tự tải giữ đúng phần tử rồi trả focus khi đóng', async t=>{
  const page=await pageFor(t);
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post');
  const event=page.locator('#pc_grid .pc-ev').first();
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
  const unchanged=await page.evaluate(async()=>{
    const el=document.querySelector('#pc_grid .pc-ev');
    await window.pcLoad(true);
    return el===document.querySelector('#pc_grid .pc-ev') && el.isConnected;
  });
  assert.equal(unchanged,true,'Lịch giữ các phần tử có dữ liệu không đổi');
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
  await page.locator('#nav [data-t=mkt]').click();
  await Promise.race([request,wait(6000).then(()=>{throw new Error('Thiếu yêu cầu thống kê');})]);
  try { await page.locator('#nav [data-t=grp]').click(); } finally { release(); }
  await page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stats',{timeout:8500});
  await page.waitForTimeout(350);
  assert.deepEqual(errors,[]);
});

for (const [width, height, scheme] of [[1366, 900, 'light'], [390, 844, 'dark']]) {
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
    for (const sel of ['#nav [data-t="post"]', '#cmdkBtn', '#po_sub [data-p="wait"]', '#pc_prev']) {
      const b = page.locator(sel);
      await b.focus();
      assert.ok(await b.evaluate(el => el.matches(':focus-visible') && parseFloat(getComputedStyle(el).outlineWidth) >= 2), sel);
    }
    await page.keyboard.press('Control+k');
    await page.locator('#ck_list .cmdk-it').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('#ck_list .cmdk-it').first().waitFor({ state: 'hidden' });
    await page.locator('#navMoreBtn').click();
    await page.locator('#nav [data-t="raw"]').click();
    const label = page.locator('label.btn:has(#g_imp)');
    await label.waitFor({ state: 'visible' });
    await label.focus();
    const chooser = page.waitForEvent('filechooser', { timeout: 4000 });
    await label.press('Enter');
    assert.equal(await (await chooser).element().getAttribute('id'), 'g_imp');
    assert.deepEqual(errors, []);
  });
}

test('Dừng quét cần xác nhận, hai nơi bấm chỉ gửi một lệnh, xong thì hết bận', async t => {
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
  const stop = page.locator('#bStop');
  await page.waitForFunction(() => !document.querySelector('#bStop').disabled);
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
  await page.locator('#qStop').click();
  await sent;
  const spinning = await page.evaluate(() => ['bStop','qStop'].map(id => {
    const b = document.getElementById(id);
    b.click();
    return [b.getAttribute('aria-busy'), getComputedStyle(b, '::before').animationName];
  }));
  assert.deepEqual(spinning, [['true','btn-spin'],['true','btn-spin']]);
  gate.resolve();
  await page.waitForFunction(() => !document.querySelector('[data-task="scan-stop"][aria-busy]'));
  assert.equal(events.length, 2);
  assert.equal(posts, 1);
});

test('Thẻ khách vẽ lại khi đang xoá vẫn chặn bấm lặp, có thể thử lại sau lỗi', async t => {
  const page = await pageFor(t);
  await page.route('**/*', r => new URL(r.request().url()).origin === base && r.request().method() === 'GET' ? r.continue() : r.abort());
  await page.goto(base + '/#post');
  await page.locator('#pc_tabs button').first().waitFor();
  const actual = await page.evaluate(async () => {
    const host = document.createElement('div'), row = { id: 9, seenAt: Date.now(), author: '🔥 An', text: '✅ Còn không?', groupName: '📦 Nhóm' };
    document.body.append(host);
    const draw = () => {
      host.innerHTML = poCustTable([row]);
      return host.querySelector('button[data-task="poCustDismiss:9"]');
    };
    let resolve, calls = 0, confirms = 0;
    const original = window.confirm, originalApi = window.api;
    try {
      window.confirm = () => ++confirms > 1;
      window.api = (url, ...args) => {
        if (url !== '/api/post/cmt/dismiss') return originalApi(url, ...args);
        calls++;
        return new Promise((_, reject) => { resolve = () => reject(new Error('Lỗi thử')); });
      };
      const first = draw();
      first.click();
      const cancelled = calls === 0;
      first.click();
      const next = draw();
      await new Promise(requestAnimationFrame);
      next.click();
      const busy = next.getAttribute('aria-busy');
      resolve();
      await new Promise(requestAnimationFrame);
      return { cancelled, calls, confirms, busy, ready: !next.hasAttribute('aria-busy'),
        texts: [row.author, row.text, row.groupName].every(x => host.textContent.includes(x)) };
    } finally { window.confirm = original; window.api = originalApi; host.remove(); }
  });
  assert.deepEqual(actual, { cancelled: true, calls: 1, confirms: 2, busy: 'true', ready: true, texts: true });
});

test('Nút lưu mục tiêu chỉ áp dụng cho tài khoản đã chọn, giữ nháp riêng khi chuyển tài khoản', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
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
  const [name, sub, side] = path.split('/');
  await page.waitForFunction(path => location.hash === '#' + path, path);
  assert.deepEqual(await page.evaluate(() => ({
    selected: [...document.querySelectorAll('#nav button.on[aria-current=page]')].map(b => b.dataset.t),
    visible: [...document.querySelectorAll('main > section.on')].map(b => b.id)
  })), {selected: [name], visible: [name]});
  if (name === 'post') {
    assert.equal(await page.locator('#po_sub .on[aria-selected=true]').getAttribute('data-p'), sub);
    assert.equal(await page.locator('#post .popane.on').getAttribute('data-p'), sub);
    if (sub === 'wait') assert.equal(await page.locator('#pw_side .on').getAttribute('data-s'), side || 'mine');
  }
  if (name === 'sales') assert.equal(await page.locator('[data-sales-mode].on').getAttribute('data-sales-mode'), sub);
}

test('đường dẫn thắng lựa chọn cũ, F5 và Lùi/Tiến theo đúng tab con, không lặp trang', async t => {
  const page = await navigationPage(t);
  await page.addInitScript(() => {
    localStorage.setItem('lcr_posub', 'cust');
    localStorage.setItem('lcr_tab', 'raw');
    localStorage.setItem('lcr_pwside', 'mine');
    localStorage.setItem('lcr_salesmode', 'inbox');
  });
  await page.goto(base + '/#post/rep');
  await expectPage(page, 'post/rep');
  await page.locator('#po_sub [data-p=wait]').click();
  await page.locator('#pw_side [data-s=kg]').click();
  await page.reload();
  await expectPage(page, 'post/wait/kg');
  await page.goBack();
  await expectPage(page, 'post/wait');
  await page.goBack();
  await expectPage(page, 'post/rep');
  await page.goForward();
  await expectPage(page, 'post/wait');
  await page.locator('#nav [data-t=sales]').click();
  await page.locator('[data-sales-mode=leads]').click();
  await page.reload();
  await expectPage(page, 'sales/leads');
  const length = await page.evaluate(() => history.length);
  await page.locator('[data-sales-mode=leads]').click();
  assert.equal(await page.evaluate(() => history.length), length);
  await page.goBack();
  await expectPage(page, 'sales/inbox');
  await page.goBack();
  await expectPage(page, 'post/wait');
  await page.locator('#po_sub .on').press('End');
  await expectPage(page, 'post/cfg');
  await page.keyboard.press('ArrowLeft');
  await expectPage(page, 'post/lists');
  await page.keyboard.press('Home');
  await expectPage(page, 'post/cal');
  await page.evaluate(() => { location.hash = 'post/missing'; });
  await expectPage(page, 'post/cal');
  await page.evaluate(() => { location.hash = 'raw'; });
  await expectPage(page, 'raw');
  assert.equal(await page.locator('#navMoreBtn').getAttribute('aria-expanded'), 'true');
  await page.evaluate(() => { location.hash = 'not-a-page'; });
  await expectPage(page, 'radar');
});

test('Alt+1…8 theo menu, đúng gợi ý phím và không đổi trang khi có hộp thoại', async t => {
  const page = await navigationPage(t);
  await page.goto(base + '/#radar');
  const expected = ['sales/inbox','radar','cmt','post/cal','mkt','grp','ctl','set'];
  assert.equal(await page.locator('#nav > button[data-t="web"]').getAttribute('aria-keyshortcuts'), null);
  for (const [i, path] of expected.entries()) {
    const key = 'Alt+' + (i + 1);
    const b = page.locator('#nav > button[data-t="' + path.split('/')[0] + '"]');
    assert.equal(await b.getAttribute('aria-keyshortcuts'), key);
    assert.ok((await b.getAttribute('title')).includes(key));
    await page.keyboard.press(key);
    await expectPage(page, path);
  }
  for (const key of ['Alt+9', 'Control+Alt+2', 'Alt+Shift+2']) await page.keyboard.press(key);
  await expectPage(page, 'set');
  await page.keyboard.press('Control+k');
  await page.locator('#ck_in').waitFor();
  await page.keyboard.press('Alt+2');
  await expectPage(page, 'set');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getElementById('sale_record').showModal());
  await page.keyboard.press('Alt+2');
  await expectPage(page, 'set');
});

test('màn hẹp cuộn menu riêng, không đè tiêu đề và giữ tab đã chọn trong khung', async t => {
  const page = await navigationPage(t, {isMobile:true, hasTouch:true, viewport:{width:390,height:844}});
  await page.goto(base + '/#post/lists');
  const density = page.locator('#densBtn');
  await density.waitFor({state:'visible'});
  assert.equal(await density.locator('.dv').isVisible(),false);
  assert.equal(await density.locator('.density-icon').isVisible(),true);
  assert.match(await density.getAttribute('aria-label'),/Đổi sang bảng gọn/);
  await density.click();
  assert.equal(await density.getAttribute('aria-pressed'),'true');
  assert.match(await density.getAttribute('aria-label'),/Đổi sang bảng thoáng/);
  for (const name of ['mkt','set','ctl','tools','post/lists']) {
    await page.evaluate(name => { location.hash = name; }, name);
    await expectPage(page, name);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal(await page.evaluate(() => window.scrollY), 0, 'đầu trang ' + name);
  }
  for (const width of [320,390,700,701,900,1366]) {
    await page.setViewportSize({width,height:844});
    await page.keyboard.press('Alt+8');
    await page.keyboard.press('Alt+4');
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
    const badges = [...parent.querySelectorAll('.cnt')];
    badges.forEach(el => navBadge(el, 123, 'món'));
    const two = badges.map(el => el.getBoundingClientRect());
    return {radar, fits:parent.scrollWidth <= parent.clientWidth && two[0].right < two[1].left,
      exact:parent.lastElementChild.getAttribute('aria-label')};
  });
  assert.deepEqual(result, {radar:[['0',false,'0 bài'],['1',true,'1 bài'],['99',true,'99 bài'],
    ['99+',true,'100 bài'],['99+',true,'247 bài']], fits:true, exact:'123 món'});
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
  await page.locator('#pw_kg').getByText(/Bấm lại Ký gửi/).waitFor();
  const length = await page.evaluate(() => history.length);
  await page.locator('#pw_side [data-s=kg]').click();
  await page.locator('#kg_per').waitFor();
  await expectPage(page, 'post/wait/kg');
  assert.equal(await page.evaluate(() => history.length), length);
});

/* Ctrl+K — đọc kho thử của tệp này. Chặn mọi lượt ghi trừ phản hồi giả của từng ca. */
async function commandPage(t, width = 1366, theme = 'light') {
  const page = await navigationPage(t, {viewport:{width, height:width === 1366 ? 900 : 844},
    colorScheme:theme, isMobile:width !== 1366, hasTouch:width !== 1366, reducedMotion:'reduce'});
  await page.goto(base + '/#radar');
  return page;
}
async function findCommand(page, text, id) {
  if (!await page.locator('#cmdk').isVisible()) await page.keyboard.press('Control+k');
  await page.locator('#ck_in').fill(text);
  await page.locator('#ck_list .on[data-command="' + id + '"]').waitFor();
}
async function chooseCommand(page, text, id) {
  await findCommand(page, text, id);
  await page.keyboard.press('Enter');
}
async function stockForCommand(page, number = '087') {
  // Hai POST tính bản xem trước thuần cục bộ của trình sửa, không lưu và không gửi bài.
  await page.route(base + '/api/post/{preview,groups}', r => r.continue());
  await page.route('**/api/post/waiting', async route => {
    const response = await route.fetch(), data = await response.json();
    const row = data.rows.find(r => r.id === 'ui-stock');
    row.name = 'Chuôi Peri PS05';
    row.dir = number ? 'Kho/1. Chuôi/' + number + ' Chuôi Peri PS05' : 'Kho/1. Chuôi/Chuôi Peri PS05';
    data.rows.push({...row, id:'khac', name:'Chuôi Peri PS05', dir:'Kho/Chuôi/088 Chuôi Peri PS05', jobs:[]});
    await route.fulfill({response, json:data});
  });
}

for (const width of [1366,390]) test('Ctrl+K · tìm không dấu, số thư mục và bảo vệ bản đang sửa ở ' + width + 'px', async t => {
  const page = await commandPage(t,width,width === 390 ? 'dark' : 'light');
  await stockForCommand(page);
  const origin = page.locator('#cmdkBtn');
  if (width === 390) await origin.tap();
  else { await origin.focus(); await page.keyboard.press('Control+k'); }
  const input = page.locator('#ck_in');
  await input.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ck_in');
  await input.fill('CHUOI peRi');
  const products = page.locator('#ck_list [data-command=open]');
  await products.first().waitFor();
  assert.equal(await products.count(),2);
  assert.match(await products.nth(0).innerText(), /087/);
  await page.keyboard.press('ArrowDown');
  assert.match(await page.locator('#ck_list .on').innerText(), /088/);
  await page.keyboard.press('ArrowUp');
  await input.fill('STT 87');
  assert.equal(await products.count(),1);
  await page.keyboard.press('Enter');
  await page.locator('#po_ed').waitFor();
  await expectPage(page,'post/jobs');
  assert.equal(await page.locator('#pe_item').inputValue(), 'ui-stock');
  assert.equal(await page.locator('#pe_title').inputValue(), 'Món thử lịch');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pe_title');
  await page.locator('#pe_title').fill('Nội dung chưa lưu');
  await chooseCommand(page,'mo mon','open');
  await chooseCommand(page,'087','open');
  await page.locator('#cmdk').waitFor({state:'hidden'});
  assert.equal(await page.locator('#pe_title').inputValue(),'Nội dung chưa lưu');
  let asked = false;
  page.once('dialog', async d => { asked = true; await d.dismiss(); });
  await chooseCommand(page,'088','open');
  await page.waitForFunction(() => !document.querySelector('#ck_in').readOnly);
  assert.ok(asked);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pe_title').inputValue(),'Nội dung chưa lưu');
});

test('Ctrl+K · thư mục không số chỉ tìm theo tên, Esc hủy tìm chậm và Enter nhanh mở đúng món',async t=>{
  const page = await commandPage(t);
  await stockForCommand(page, '');
  await chooseCommand(page,'mo mon','open');
  const input = page.locator('#ck_in');
  await input.fill('001');
  await page.locator('#ck_status').getByText(/Không tìm thấy món/).waitFor();
  await input.fill('chuoi');
  await page.locator('#ck_list .on').waitFor();
  assert.doesNotMatch(await page.locator('#ck_list .on').innerText(),/STT/);
  await page.keyboard.press('Escape');
  const delayed = async route => { await wait(250); await route.fallback(); };
  await page.route('**/api/post/waiting', delayed);
  await page.keyboard.press('Control+k');
  await input.fill('peri');
  await page.keyboard.press('Enter');
  await wait(170);
  await page.keyboard.press('Escape');
  await wait(370);
  await expectPage(page,'radar');
  assert.equal(await page.locator('#cmdk').isVisible(),false);
  await page.keyboard.press('Control+k');
  await input.fill('peri');
  await page.keyboard.press('Enter');
  await page.locator('#po_ed').waitFor();
  await expectPage(page,'post/jobs');
});

test('Ctrl+K · lọc mua, từ 0 giờ, đối soát, màu sắc, mật độ và lịch sử sau F5', async t => {
  const page = await commandPage(t);
  await page.clock.setFixedTime(new Date('2026-12-13T15:30:00'));
  await page.keyboard.press('Alt+8');
  await chooseCommand(page,'chi can mua','buy');
  await expectPage(page,'radar');
  assert.equal(await page.locator('#r_int .on').getAttribute('data-i'), 'MUA');
  const read = page.waitForRequest(req => req.url().includes('/api/posts?') && +new URL(req.url()).searchParams.get('days') < 1);
  await chooseCommand(page,'hom nay','today');
  const params = new URL((await read).url()).searchParams;
  assert.equal(params.get('pick'),'MUA');
  assert.ok(Math.abs(Number(params.get('days')) - 15.5 / 24) < .000001);
  assert.equal(await page.locator('#r_days').inputValue(),'today');
  assert.equal(await page.locator('#r_days option[value="1"]').innerText(),'24 giờ');
  await chooseCommand(page,'doi soat','review');
  await expectPage(page,'post/rep');
  await page.locator('#po_reviewPanel').waitFor();
  await chooseCommand(page,'doi sang toi','theme');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await chooseCommand(page,'mat do','density');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.equal(await page.locator('#densBtn').getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#ck_list .on').getAttribute('data-command'),'density');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#ck_list .on').getAttribute('data-command'),'theme');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  await chooseCommand(page,'mau theo he thong','system');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
});

test('Ctrl+K · hỏi trước khi xếp lịch hoặc đổi tự chạy, không gửi lặp, không nhớ lệnh huỷ', async t => {
  const page = await commandPage(t);
  const sent = [], questions = [];
  let auto = true, approve = false;
  page.on('dialog', async d => { questions.push(d.message()); if (approve) await d.accept(); else await d.dismiss(); });
  await page.route('**/api/post/state', async route => {
    const response=await route.fetch(), data=await response.json();
    if (data.settings) data.settings.on=auto;
    await route.fulfill({response,json:data});
  });
  await page.route('**/api/post/{settings,replan}',async route=>{
    const body = route.request().postDataJSON();
    sent.push(body);
    if ('postAuto' in body) auto=body.postAuto;
    await wait(130);
    await route.fulfill({json:{ok:true}});
  });
  for (const [key,id] of [['tat tu chay','auto'],['xep lai lich','replan']]) {
    await chooseCommand(page,key,id);
    await page.waitForFunction(()=>!document.querySelector('#ck_in').readOnly);
    await page.keyboard.press('Escape');
  }
  assert.deepEqual(sent,[]);
  assert.match(questions[0],/Tắt tự chạy/);
  assert.match(questions[1],/Xếp lại lịch/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('lcr_commands_recent')),null);
  approve=true;
  for (const [key,id] of [['tat tu chay','auto'],['bat tu chay','auto'],['xep lai lich','replan']]) {
    await chooseCommand(page,key,id);
    await page.keyboard.press('Enter');
    await page.locator('#cmdk').waitFor({state:'hidden'});
  }
  assert.deepEqual(sent,[{postAuto:false},{postAuto:true},{}]);
  assert.match(questions[3],/Bật tự chạy/);
});

test('Ctrl+K · tạo thư mục cho món chưa nối, chọn loại bằng phím, hủy không tạo', async t => {
  const page = await commandPage(t,390,'dark');
  const sent=[];
  let linked=false, approve=false;
  page.on('dialog',async d=>{if(approve) await d.accept(); else await d.dismiss();});
  await page.route('**/api/post/waiting',async route=>{
    const response=await route.fetch(), data=await response.json();
    data.root='Kho thử';
    data.rows[0].dir=linked?'Kho/Ngọn/012 Món thử lịch':'';
    await route.fulfill({response,json:data});
  });
  await page.route('**/api/drive/create',async route=>{
    const body=route.request().postDataJSON();sent.push(body);
    linked=!!body.cat;
    await route.fulfill({json:linked?{ok:true,created:true,dir:'Kho/Ngọn/012 Món thử lịch'}:{needCat:true,cats:['Chuôi','Ngọn']}});
  });
  await chooseCommand(page,'tao thu muc','folder');
  await chooseCommand(page,'mon thu lich','folder');
  await page.waitForFunction(()=>!document.querySelector('#ck_in').readOnly);
  assert.equal(sent.length,0);
  approve=true;
  await page.keyboard.press('Enter');
  await page.getByText('Chọn loại cho Món thử lịch',{exact:true}).waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.locator('#cmdk').waitFor({state:'hidden'});
  assert.deepEqual(sent,[{itemId:'ui-stock',cat:''},{itemId:'ui-stock',cat:'Ngọn'}]);
  await chooseCommand(page,'tao thu muc','folder');
  await page.locator('#ck_status').getByText(/Không có món/).waitFor();
  assert.equal(await page.locator('#ck_list [data-command=folder]').count(),0);
});

test('Ctrl+K · tab trong bảng, trả focus, nội dung dài, lỗi kho và phím mở lại ở 320px',async t=>{
  const page=await commandPage(t,320,'dark');
  const button=page.locator('#cmdkBtn');
  await button.focus();
  await page.keyboard.press('Control+k');
  for(const id of ['ck_close','ck_in']) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(()=>document.activeElement.id),id);
  }
  await page.keyboard.press('Control+k');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'cmdkBtn');
  await page.route('**/api/post/waiting',r=>r.fulfill({status:503,json:{error:'Lỗi đọc'}}),{times:1});
  await chooseCommand(page,'mo mon','open');
  await page.locator('#ck_status').getByText(/Không đọc được kho/).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('#ck_list .on').waitFor();
  await page.keyboard.press('Escape');
  await button.tap();
  const raw='<img src=x onerror=alert(1)>'+'a'.repeat(175);
  await page.locator('#ck_in').fill(raw);
  await page.locator('#ck_list .on').waitFor();
  assert.equal(await page.locator('#ck_list img').count(),0);
  assert.equal(await page.locator('#ck_list').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>localStorage.getItem('lcr_commands_recent')),null);
});

for (const [width,theme] of [[1366,'light'],[390,'dark']]) {
  test('Đăng bài gọn · tìm, sửa, lọc, mở công cụ và giữ cài đặt ở '+width+'px', async t => {
    const page = await navigationPage(t, {viewport:{width,height:850}, colorScheme:theme});
    await page.route(base + '/api/post/preview', r => r.continue());
    await page.route(base + '/api/drive', r => r.fulfill({json:{rows:[{id:'ui-stock',dir:'Kho/087 Món thử lịch'}]}}));
    const writes = [], requests = [];
    page.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/api/post/') && path !== '/api/post/preview' && r.method() !== 'GET') writes.push(path);
      requests.push(path);
    });
    await page.goto(base+'/#post/cal');
    await page.locator('#pc_tabs button').first().waitFor();
    const go = pane => page.locator('#po_sub [data-p='+pane+']').click();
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
    await job.getByRole('button',{name:'Sửa',exact:true}).click();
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
    await page.locator('#pw_root .po-tools summary').click();
    await page.locator('#pw_scan').waitFor();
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
    await go('cust');
    assert.equal(requests.includes('/api/post/mycomments'),false);
    await Promise.all([page.waitForRequest('**/api/post/mycomments?*'),page.locator('#po_activity summary').click()]);
    await go('cfg');
    await page.locator('#po_first > summary').click();
    await page.locator('#pb_firstT').fill('Mẫu chưa lưu');
    await page.locator('#po_safe > summary').click();
    await fits();
    await go('rep');
    await page.locator('#po_history > summary').click();
    await page.locator('#po_runs tr').first().waitFor();
    await go('cfg');
    await page.locator('#po_first > summary').click();
    assert.equal(await page.locator('#pb_firstT').inputValue(),'Mẫu chưa lưu');
    assert.equal(await page.locator('#pc_msg').textContent(),'Chưa lưu');
    assert.deepEqual(writes,[]);
  });
}
