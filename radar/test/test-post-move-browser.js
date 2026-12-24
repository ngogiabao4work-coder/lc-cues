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
const dir = fs.mkdtempSync(path.join(temp, 'lcr-move-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const { Consign } = require('../src/consign');
const ids = {};
let child, base, browser;

test.before(async () => {
  const db = new DB(), poster = new PostEngine(db, {recover:false}), store = poster.store;
  clearInterval(poster.timer);
  db.saveSettings({postAuto:false,commentBg:false,notionToken:'',aiKey:'',driveRoot:''});
  db.upsertItems([{id:'mv-a',name:'Ngọn thử A',status:'Còn hàng',price:2000000},{id:'mv-b',name:'Cán thử B',status:'Còn hàng',price:3000000}],{replace:true});
  const save = o => store.saveJob({acc:'ba',captions:{ba:'Bán món thử'},lists:[],times:[],days:[0,1,2,3,4,5,6],groupMode:'auto',timeMode:'auto',...o});
  ids.a = save({title:'Ngọn thử A',itemId:'mv-a'});
  ids.b = save({title:'Cán thử B',itemId:'mv-b',captions:{ba:'Một',gb:'Hai'}});
  ids.kg = save({title:'Cơ ký gửi C',kind:'kygui',srcDir:'Ký Gửi/Chủ/K01 Cơ ký gửi C',price:4000000});
  ids.noPrice = save({title:'Cơ ký gửi D',kind:'kygui',srcDir:'Ký Gửi/Chủ/K02 Cơ ký gửi D',active:false});
  // Bảng ký gửi có sẵn dòng cho hai bài, như khi app đã đọc Drive.
  new Consign({poster,drive:{root:()=>''},mediaDir:path.join(dir,'media')});
  db.db.prepare("INSERT OR IGNORE INTO kg_owner(name) VALUES('Chủ')").run();
  for (const [job,name,d] of [[ids.kg,'Cơ ký gửi C','K01'],[ids.noPrice,'Cơ ký gửi D','K02']])
    db.db.prepare('INSERT INTO kg_item(owner,dir,name,job) VALUES(?,?,?,?)').run('Chủ',`Ký Gửi/Chủ/${d} ${name}`,name,job);
  db.db.close();
  const socket=net.createServer(); socket.listen(0,'127.0.0.1'); await once(socket,'listening');
  const port=socket.address().port; await new Promise(r=>socket.close(r));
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
async function open(t, options) {
  const page=await browser.newPage({viewport:{width:1280,height:900},...options}), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post/jobs');
  await page.locator('#po_jobs tr[data-job-row]').first().waitFor();
  return page;
}
const row = (page,id) => page.locator(`#po_jobs [data-job-row="${id}"]`);
const shot = (page,name) => process.env.LCR_SHOTS ? page.screenshot({path:path.join(process.env.LCR_SHOTS,name+'.png')}) : null;

test('Bài đăng hiện cả ký gửi, lọc theo nguồn, không cho xoá hay sao chép ký gửi', async t => {
  const page=await open(t);
  assert.equal(await page.locator('#po_jobs tr[data-job-row]').count(),4);
  assert.match(await row(page,ids.kg).innerText(),/Ký gửi/);
  await shot(page,'jobs');
  assert.deepEqual(await page.locator('#po_jobs th').allTextContents(), ['Bật','Món','Hiệu quả','Thêm']);
  await page.locator('#po_jobMore').press('Enter');
  await page.locator('#po_account').selectOption('gb');
  assert.equal(await page.locator('#po_jobs tr[data-job-row]:visible').count(),0);
  await page.locator('#po_account').selectOption('');
  await page.locator('#po_source').selectOption('kg');
  assert.equal(await page.locator('#po_jobs tr[data-job-row]:visible').count(),2);
  await page.locator('#po_source').selectOption('own');
  assert.equal(await row(page,ids.kg).isVisible(),false);
  await page.locator('#po_source').selectOption('');
  await page.keyboard.press('Escape');
  assert.equal(await row(page,ids.noPrice).locator('input[type=checkbox]').isDisabled(),true);
  await row(page,ids.kg).getByRole('button',{name:'Thêm',exact:true}).click();
  const menu=page.locator('#po_more_'+ids.kg);
  assert.equal(await menu.getByRole('button',{name:'Chuyển tài khoản'}).isVisible(),true);
  assert.equal(await menu.getByRole('button',{name:/Xoá bài|Sao chép/}).count(),0);
  await page.keyboard.press('Escape');
  await row(page,ids.kg).locator('.po-job-more').press('Enter');
  await row(page,ids.kg).getByRole('button',{name:'Bán / trả chủ'}).click();
  await page.locator('#kg_title').waitFor();
  assert.equal(await page.locator('.kg-dialog input[name=name]').inputValue(),'Cơ ký gửi C');
});

test('liên kết tên món mở đúng bài khi mở ở trang mới', async t=>{
  const page=await open(t);
  const href=await row(page,ids.b).locator('.po-job-name').getAttribute('href');
  await page.goto('about:blank');
  await page.goto(base+'/'+href);
  await page.locator('#po_ed').waitFor();
  assert.equal(await page.locator('#pe_title').inputValue(),'Cán thử B');
});

test('chuyển nhiều bài rồi chuyển lại một bài', async t => {
  const page=await open(t), dlg=page.locator('.pm-dialog');
  await page.locator('#po_jobMore').click();
  await page.locator('#po_move').click();
  assert.equal(await dlg.locator('[type=submit]').isDisabled(),true);
  await dlg.locator('[data-pm=find]').fill('thu');
  assert.equal(await dlg.locator('.pm-row').count(),2);
  await dlg.locator('[data-pm=all]').check();
  await dlg.locator('[data-pm=find]').fill('');
  await dlg.locator(`.pm-row input[value="${ids.kg}"]`).check();
  await dlg.locator('[data-pm=to]').selectOption('gb');
  assert.match(await dlg.locator('[type=submit]').innerText(),/^Chuyển 3 bài sang /);
  assert.match(await dlg.locator('.pm-note').innerText(),/2 bài chưa có caption/);
  await shot(page,'move');
  await dlg.locator('[type=submit]').click();
  await dlg.waitFor({state:'hidden'});
  const jobs=async()=>Object.fromEntries((await (await fetch(base+'/api/post/state')).json()).jobs.map(j=>[j.id,j]));
  let now=await jobs();
  assert.deepEqual([ids.a,ids.b,ids.kg,ids.noPrice].map(id=>now[id].acc),['gb','gb','gb','ba']);
  assert.equal(now[ids.b].captions.gb,'Hai');
  await row(page,ids.a).getByRole('button',{name:'Thêm',exact:true}).click();
  await page.locator('#po_more_'+ids.a).getByRole('button',{name:'Chuyển tài khoản'}).click();
  assert.equal(await dlg.locator('.pm-row').count(),1);
  await dlg.locator('[data-pm=to]').selectOption('ba');
  await dlg.locator('[type=submit]').click();
  await dlg.waitFor({state:'hidden'});
  now=await jobs();
  assert.equal(now[ids.a].acc,'ba');
});

test('điện thoại: khung chuyển không tràn ngang', async t => {
  const page=await open(t,{viewport:{width:375,height:740}});
  await page.locator('#po_jobMore').click();
  await page.locator('#po_move').click();
  const wide=await page.locator('.pm-dialog').evaluate(d=>d.scrollWidth-d.clientWidth);
  await shot(page,'move-375');
  assert.ok(wide<=1,'tràn '+wide+'px');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});
