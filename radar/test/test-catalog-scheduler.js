'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { scheduler, interval } = require('../src/web/deploy');

test('Bộ cài không còn yêu cầu Firebase, cấu hình Hosting đã ngắt',async () => {
  const installer=await fs.readFile(path.join(__dirname,'../Cai-dat.bat'),'utf8');
  assert.doesNotMatch(installer,/firebase/i);
  assert.match(installer,/hostinger\.exe/);
  await assert.rejects(fs.access(path.join(__dirname,'../firebase.json')));
});

test('Giao diện không còn nút đăng Catalog cũ, vẫn có tab Web',async () => {
  const html=await fs.readFile(path.join(__dirname,'../public/index.html'),'utf8');
  assert.doesNotMatch(html,/catalogRun|catalogOn|CatalogUI|src="\/catalog.js"|exitUpgrade/);
  assert.match(html,/data-t="web"/);
  assert.match(html,/src="\/web.js"/);
});

test('Lịch Hostinger không dùng bất kỳ tùy chọn cũ nào để tự bật',async () => {
  let calls=0;
  const settings = {get:k=>k==='catalogOn' ? true : undefined, set:()=>assert.fail()};
  await scheduler(settings,async()=>calls++).tick();
  assert.equal(calls,0);
});

test('Mốc kiểm tra Hostinger giữ qua lần mở Radar tiếp theo',async () => {
  const config = new Map([['config',{auto:true}]]);
  let now=1000,calls=0;
  const open=()=>scheduler(config,async()=>{calls++;},()=>now);
  await open().tick();
  now+=interval-1; await open().tick();
  assert.equal(calls,1);
  now++; await open().tick();
  assert.equal(calls,2);
});

test('Lỗi đăng không làm mất mốc đã thành công và không lặp tức thì',async () => {
  const config=new Map([['config',{auto:true}],['published',{hash:'old',at:1}]]);
  let calls=0;
  const clock=scheduler(config,async()=>{calls++;throw Error('offline');},()=>1000);
  await assert.rejects(clock.tick(),/offline/);
  await clock.tick();
  assert.deepEqual(config.get('published'),{hash:'old',at:1});
  assert.equal(calls,1);
});

test('Tắt lịch tự đăng chặn các lượt kế tiếp kể cả khi đã đủ 10 phút',async () => {
  const config=new Map([['config',{auto:true}]]);
  let now=100,calls=0;
  const clock=scheduler(config,async()=>{calls++;},()=>now);
  await clock.tick();
  config.set('config',{auto:false});
  now+=interval; await clock.tick();
  assert.equal(calls,1);
});

test('Không chồng lượt tự đăng nếu lệnh trước vẫn chạy',async () => {
  const config=new Map([['config',{auto:true}]]);
  let now=100,calls=0,finish;
  const clock=scheduler(config,()=>new Promise(r=>{calls++;finish=r;}),()=>now);
  const running=clock.tick();
  now+=interval; await clock.tick();
  assert.equal(calls,1);
  finish(); await running;
});

test('Server không nạp mô-đun lịch cũ hay móc chạy theo đồng bộ',async () => {
  const server=await fs.readFile(path.join(__dirname,'../server.js'),'utf8');
  assert.doesNotMatch(server,/CatalogScheduler|catalog\.poke|catalog\.start|catalog\.run/);
  assert.match(server,/web\.start\(\)/);
  assert.match(server,/web\.stop\(\)/);
});

test('API Catalog cũ đã gỡ, dữ liệu nâng cấp có catalogOn không làm Radar lỗi', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-catalog-api-'));
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const setup = `
    const { DB } = require('./src/db');
    const temp = new DB();
    temp.saveSettings({ driveRoot: '', notionToken: '', postAuto: false, aiOn: false });
    temp.db.prepare('INSERT OR REPLACE INTO settings(k,v) VALUES (?,?)').run('catalogOn','true');
    temp.db.close();
    require('./server').server.once('listening', () => process.send('ready'));
  `;
  const child = spawn(process.execPath, ['-e', setup], {
    cwd: path.resolve(__dirname, '..'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    env: { ...process.env, LCR_TEST: '1', LCR_NO_OPEN: '1', LCR_DATA_DIR: dir, LCR_DB: '', PORT: String(port) },
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  await once(child, 'message', { signal: AbortSignal.timeout(15000) });
  async function api(route, data) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/' + route, data && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  assert.equal((await fetch('http://127.0.0.1:' + port + '/api/catalog/status')).status, 404);
  const saved = await api('settings',{catalogOn:true,catalogMarkup:0.1,catalogSite:'test-cues'});
  assert.equal(saved.catalogOn,undefined);
  assert.equal(saved.catalogMarkup,undefined);
  const response=await fetch('http://127.0.0.1:'+port+'/api/catalog/run',{
    method:'POST',headers:{'Content-Type':'application/json'},body:'{}'
  });
  assert.equal(response.status,404);
  assert.equal((await api('web/status')).config.auto,false);
  assert.equal((await api('health')).ok,true);
});
