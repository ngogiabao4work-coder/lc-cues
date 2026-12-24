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
const dir = fs.mkdtempSync(path.join(temp, 'lcr-health-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const H=3600000;
let child, base, browser;

// Bá Long bị chặn riêng: cùng 5 nhóm mà Gia Bảo lên đều.
function seed(db) {
  const st=new PostStore(db), add=db.db.prepare('INSERT INTO ppost (acc,gid,groupName,status,link,postedAt,confirmedAt,reviewedAt) VALUES (?,?,?,?,?,?,?,?)');
  let n=1;
  for(let g=1;g<=5;g++) for(let i=0;i<3;i++) for(const acc of ['gb','ba']){
    const at=Date.now()-(40+n++)*H, live=acc==='gb';
    add.run(acc,'9'+g,'Nhóm '+g,live?'ok':'cho_duyet',live?`https://www.facebook.com/groups/9${g}/posts/${n}`:'',at,live?at+H:0,at+24*H);
  }
  st.onWarn('er',{kind:'refused',text:'4 nhóm <img src=x onerror=boom()> khác nhau liền nhau không cho acc này đăng.',hours:72});
}

test.before(async () => {
  const db = new DB();
  db.saveSettings({postAuto:false,commentBg:false,notionToken:'',aiKey:'',driveRoot:''});
  seed(db);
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

async function open(t, options={}) {
  const page=await browser.newPage({viewport:{width:1280,height:900},...options}), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base+'/#post/cal');
  await page.waitForFunction(()=>PO && !/Đang tải/.test($('#po_status').textContent));
  await page.click('#po_controlsSummary');
  await page.waitForSelector('#po_accs .ah-level',{timeout:8000});
  return page;
}
const row=(page,acc)=>page.locator(`#po_accs .ah-card[data-acc=${acc}]`);
const shot=async(page,name)=>{ if(process.env.LCR_SHOT) await page.locator('.po-controls').screenshot({path:path.join(process.env.LCR_SHOT,name)}); };

test('thấy ngay acc nào nên dừng, vì sao, và acc nào đang nghỉ', async t => {
  const page=await open(t);
  assert.match(await row(page,'ba').innerText(),/Nên dừng[\s\S]*Lên 0\/15[\s\S]*acc khác lên bình thường/);
  assert.match(await row(page,'gb').innerText(),/Ổn[\s\S]*Lên 15\/15/);
  assert.match(await row(page,'er').innerText(),/Đang nghỉ tới[\s\S]*4 nhóm <img/);
  assert.equal(await page.locator('#po_accs .ah-card').count(),await page.evaluate(()=>PO.accs.length),'mỗi acc một khung');
  assert.equal((await row(page,'er').innerText()).match(/ tới /g).length,1,'ngày nghỉ chỉ ghi một lần');
  await shot(page,'health-pc.png');
});

test('ghi ngày Facebook hạn chế rồi bỏ tạm nghỉ', async t => {
  const page=await open(t,{viewport:{width:640,height:844}});
  await row(page,'ba').getByRole('button',{name:'Báo bị hạn chế'}).click();
  const day=new Date(Date.now()+9*24*H).toLocaleDateString('sv');
  await page.fill('.ah-form input',day);
  await shot(page,'health-phone.png');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'không tràn ngang');
  await page.click('.ah-form .pri');
  await page.waitForFunction(()=>/Đang nghỉ tới/.test(document.querySelector('#po_accs [data-acc=ba]').innerText));
  assert.match(await row(page,'ba').innerText(),new RegExp('23:59 '+day.slice(8)+'[-/]'+day.slice(5,7)));
  page.on('dialog',d=>d.accept());
  await row(page,'ba').getByRole('button',{name:'Bỏ tạm nghỉ'}).click();
  await page.waitForFunction(()=>!/Đang nghỉ tới/.test(document.querySelector('#po_accs [data-acc=ba]').innerText));
  assert.match(await row(page,'ba').innerText(),/Chưa đủ số/);
});

test('đăng dò: thấy lượt kế tiếp của acc đang nghỉ, tắt mở được', async t => {
  const set=o=>fetch(base+'/api/post/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o)});
  await set({postAuto:true});
  t.after(()=>set({postAuto:false,postProbe:true}));
  const page=await open(t), box=page.locator('[data-ah-probe]');
  assert.equal(await box.isChecked(),true);
  assert.match(await row(page,'er').innerText(),/Lượt dò kế tiếp khoảng/);
  assert.doesNotMatch(await row(page,'gb').innerText(),/Lượt dò/);
  await shot(page,'health-probe.png');
  await box.click();
  await page.waitForFunction(()=>!/Lượt dò/.test(document.querySelector('#po_accs').innerText));
  assert.equal(await box.isChecked(),false);
  assert.equal((await (await fetch(base+'/api/post/health')).json()).probeOn,false);
});
