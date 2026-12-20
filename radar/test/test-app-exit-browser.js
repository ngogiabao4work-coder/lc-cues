'use strict';
if (!require('./has-browser')()) return;

// Chạy riêng khi có Chrome. Không chạm cổng mặc định, dữ liệu thật hay tài khoản Facebook.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net');
const { setTimeout: wait } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const fixture = `
  const {PostEngine} = require('./src/poster');
  PostEngine.prototype.recoverInterrupted = function () {
    const fake = () => ({busy:true, queue:[], close:async()=>{}});
    this.runners = {one:fake(), two:fake(), three:fake()};
    this.runners.one.queue.push({kind:'run'});
    process.on('message', command => {
      if (command === 'finish') for (const runner of Object.values(this.runners)) runner.busy = false;
      if (command === 'empty') this.runners.one.queue = [];
      if (command === 'signal') process.emit('SIGINT');
      process.send('done');
    });
  };
  const {server} = require('./server');
  server.once('listening', () => process.send('listening'));
`;

async function setup(t,program=fixture) {
  // Tách bài thử khôi phục khỏi thời điểm ổ Google Drive của máy được mở.
  program="require('./src/db').DEFAULT_SETTINGS.driveRoot='';\n"+program;
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root,'lcr-exit-browser-'));
  const socket = net.createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  assert.ok(port > 1024 && port !== 5177);
  const base = 'http://127.0.0.1:' + port;
  const options = {cwd:path.join(__dirname,'..'),windowsHide:true,stdio:['ignore','ignore','inherit','ipc'],
    env:{...process.env,LCR_TEST:'1',LCR_NO_OPEN:'1',LCR_HEADLESS:'1',LCR_DATA_DIR:dir,LCR_DB:'',PORT:String(port)}};
  const child = spawn(process.execPath,['-e',program],options);
  const exited = once(child,'exit');
  const children = [child];
  t.after(async () => {
    for (const proc of children) if (proc.exitCode === null && !proc.signalCode) {
      const done = once(proc,'exit');
      proc.kill('SIGKILL');
      await done;
    }
    if (path.dirname(fs.realpathSync(dir)) === root) fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  assert.deepEqual(await Promise.race([once(child,'message'),exited]),['listening',undefined]);
  const get = route => fetch(base+route).then(r => r.json());
  const state = async () => (await get('/api/app/version')).exit;
  const post = (route,data={}) => fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const signal = async command => {
    const reply = once(child,'message');
    child.send(command);
    await reply;
  };
  async function openAgain(file = '') {
    const next = spawn(process.execPath,['server.js'],{
      ...options, env:{...options.env, LCR_DB:file}
    });
    children.push(next);
    assert.equal((await once(next,'exit'))[0],0);
  }
  async function reboot() {
    const next=spawn(process.execPath,['-e',program],options);
    children.push(next);
    const done=once(next,'exit');
    assert.deepEqual(await Promise.race([once(next,'message'),done]),['listening',undefined]);
    return {done};
  }
  return {dir,base,child,exited,post,get,state,signal,openAgain,reboot};
}

test('mở lần hai, lệnh cũ, tín hiệu, cờ cập nhật và huỷ đều giữ ba phiên', {timeout:30000}, async t => {
  const {child,state,post,signal,openAgain,dir,exited,get} = await setup(t);
  await openAgain();
  // Cổng đã có Radar thì việc mở lại phải xong trước khi khởi tạo bất kỳ DB nào.
  const unopened = path.join(dir,'second.db');
  await openAgain(unopened);
  assert.equal(fs.existsSync(unopened),false);
  assert.equal((await state()).pending,null);
  const cancel = async () => {
    const s = await state();
    assert.equal(s.active,3);
    assert.equal(s.queued,1);
    const response = await post('/api/app/cancel-exit',{id:s.pending.id});
    assert.equal((await response.json()).ok,true);
  };
  for (const route of ['/api/quit','/api/app/quit','/api/app/restart']) {
    const result = await (await post(route)).json();
    assert.equal(result.pending.action,route.endsWith('restart')?'restart':'quit');
    assert.equal((await post('/api/post/now')).status,409);
    assert.equal((await post('/api/post/review/all')).status,409);
    await cancel();
  }
  await signal('signal');
  assert.equal((await state()).pending.action,'quit');
  assert.match((await get('/api/app/exit-log')).rows[0].msg,/SIGINT/);
  await cancel();
  fs.writeFileSync(path.join(dir,'khoi-dong-lai.flag'),'test');
  for (let i=0; i<50 && !(await state()).pending; i++) await wait(100);
  assert.equal((await state()).pending.action,'restart');
  assert.match((await get('/api/app/exit-log')).rows[0].msg,/Cờ cập nhật/);
  await signal('finish');
  await wait(1100);
  assert.equal(child.exitCode,null);
  assert.equal((await state()).queued,1);
  await signal('empty');
  assert.equal((await exited)[0],75);
});

test('Chrome cho xem nguồn, huỷ, chờ hết việc rồi mới thoát và giữ nhật ký sau khi đóng DB', {timeout:35000}, async t => {
  const {base,state,signal,exited,dir,get} = await setup(t);
  const browser = await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors = [], posted = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror',e => errors.push(e.message));
  page.on('request',req => { if (req.method()==='POST') posted.push(new URL(req.url()).pathname); });
  await page.route('**/*',r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
  let legacy = true;
  await page.route('**/api/app/version',async r => {
    if (!legacy) return r.continue();
    const v = await get('/api/app/version');
    delete v.exit;
    v.version = '5.6.0';
    return r.fulfill({json:v});
  });
  await page.goto(base+'/#ctl');
  const dialogs = [];
  page.on('dialog',d => { dialogs.push(d.message()); d.accept(); });
  const quit = page.locator('#qQuit');
  await quit.click();
  await page.waitForFunction(() => !document.querySelector('#qQuit').hasAttribute('aria-busy'));
  assert.match(dialogs[0],/chưa hỗ trợ/);
  assert.equal(posted.some(r => /quit|exit|restart/.test(r)),false);
  // Phục vụ UI mới từ máy chủ cũ, kiểm tra hai lần để tránh một phiên vừa chạy sau khi xác nhận.
  await page.evaluate(() => document.querySelector('#verAlert').classList.add('on'));
  let idle = false;
  await page.route('**/api/post/state',r => {
    const busy = !idle;
    idle = false;
    return r.fulfill({json:{accs:[{busy,queue:0}],runs:[]}});
  });
  const tryUpgrade = () => page.locator('#exitUpgrade').evaluate(b => b.onclick());
  await tryUpgrade();
  assert.match(dialogs.at(-1),/Chưa gửi lệnh/);
  idle = true;
  await tryUpgrade();
  assert.match(dialogs.at(-2),/Khởi động lại để dùng bản/);
  assert.match(dialogs.at(-1),/Chưa gửi lệnh/);
  assert.equal(posted.some(r => /quit|exit|restart/.test(r)),false);
  await page.unroute('**/api/post/state');
  legacy = false;
  await page.locator('#exitHistory summary').click();
  await page.locator('#exitLog').getByText(/Mở app/).first().waitFor();
  await quit.click();
  const cancel = page.locator('#exitAction');
  await cancel.waitFor();
  assert.match(dialogs.at(-1),/3 việc đang chạy và 1 việc đang chờ/);
  assert.match(await page.locator('.app-update').innerText(),/Huỷ yêu cầu/);
  await page.locator('#exitLog').getByText(/Giao diện · Điều khiển · cửa sổ .*chuột/).first().waitFor();
  await cancel.click();
  await page.locator('#exitLog').getByText(/Đã huỷ yêu cầu/).first().waitFor();
  assert.equal((await state()).pending,null);
  await quit.press('Enter');
  await cancel.waitFor();
  const {pending} = await state();
  await signal('finish');
  await wait(1100);
  assert.equal((await state()).queued,1);
  await signal('empty');
  assert.equal((await exited)[0],0);
  const db = new DatabaseSync(path.join(dir,'radar.db'),{readOnly:true});
  try {
    const rows = db.prepare('SELECT msg FROM logs WHERE msg LIKE ? ORDER BY rowid').all('%#'+pending.id+'%');
    assert.equal(rows.length,2);
    assert.match(rows[0].msg,/bàn phím/);
    assert.match(rows[1].msg,/đã hết việc đăng/);
  } finally { db.close(); }
  assert.deepEqual(errors,[]);
});

test('ngắt tiến trình, mở lại, giữ phiên trên Chrome rồi lưu và đóng', {timeout:45000},async t=>{
  const program=`
    const {PostEngine}=require('./src/poster');
    const original=PostEngine.prototype.recoverInterrupted;
    PostEngine.prototype.recoverInterrupted=function(){
      clearInterval(this.timer);
      const r=this.runner('ba'), st=this.store;
      r.launch=async()=>{};
      r.postOne=async(j,g)=>{
        st.beginPublication(j,g,'ba','test',id=>this.recovery.sending(r,id));
        process.send('ready');
        return new Promise(()=>{});
      };
      original.call(this);
      process.on('message',m=>{
        if(m==='crash') process.exit(91);
        if(m!=='start') return;
        this.db.saveSettings({postAuto:true,postShuffle:false,postSkipDead:false,postWindow:['00:00','23:59']});
        this.db.upsertItems([{id:'stock',name:'Test',price:8000000,status:'Còn hàng'}],{replace:true});
        const list=st.saveList({name:'Test',groups:['demo-a','demo-b','demo-c'].map(gid=>({gid,name:gid,url:'https://www.facebook.com/groups/'+gid}))});
        const id=st.saveJob({itemId:'stock',title:'Test',acc:'ba',captions:{ba:'Test'},lists:[list],groupMode:'list',timeMode:'auto'});
        this.postNow(id);
      });
    };
    const {server}=require('./server');
    server.once('listening',()=>process.send('listening'));
  `;
  const {base,child,signal,exited,get,reboot}=await setup(t,program);
  await signal('start');
  child.send('crash');
  assert.equal((await exited)[0],91);
  const second=await reboot();
  const browser=await chromium.launch({headless:true,executablePath:process.env.LCR_CHROME||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1350,height:860}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  page.setDefaultTimeout(9000);
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post');
  const held=page.locator('#rc_notice'), live=page.locator('#rc_live');
  await held.waitFor({state:'visible'});
  assert.match(await held.innerText(),/1\/3 nhóm/);
  assert.equal((await get('/api/post/recovery')).rows[0].type,'crash');
  await held.locator('[data-action="pause"]').click();
  await page.locator('#rc_duration').selectOption('15');
  // Giữ một lượt đọc nền trước thao tác, rồi trả về sau khi máy chủ đã lưu.
  const delayed = Promise.withResolvers();
  await page.route('**/api/app/version', route => delayed.resolve(route), { times:1 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const route = await delayed.promise;
  const beforePause = await get('/api/app/version');
  await page.locator('#rc_pause [type="submit"]').click();
  await page.locator('#rc_pause').waitFor({state:'hidden'});
  assert.equal((await get('/api/post/recovery')).rows[0].type,'manual');
  await route.fulfill({json:{...beforePause,version:'5.6.1'}});
  await page.waitForFunction(() => !document.querySelector('#exitUpgrade').hidden);
  assert.match(await held.innerText(),/Đã giữ phiên đăng/);
  await page.setViewportSize({width:390,height:840});
  assert.ok(await held.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  const resumed=page.waitForResponse(r=>r.url()===base+'/api/post/recovery' && r.request().method()==='POST');
  await held.locator('[data-action="resume"]').click();
  const response=await resumed;
  assert.equal(response.status(),200,await response.text());
  assert.equal((await response.json()).rows[0].type,'');
  await page.setViewportSize({width:1350,height:860});
  await live.waitFor({state:'visible'});
  await live.locator('[data-action="saveQuit"]').click();
  assert.equal((await second.done)[0],0);
  await reboot();
  const saved=await get('/api/post/recovery');
  assert.equal(saved.rows[0].wake,0);
  assert.equal(saved.rows[0].done,1);
  await page.reload();
  await held.locator('[data-action="cancel"]').click();
  await held.waitFor({state:'hidden'});
  assert.equal((await get('/api/post/recovery')).rows.length,0);
  assert.deepEqual(errors,[]);
});
