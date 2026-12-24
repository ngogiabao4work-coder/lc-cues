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
const dir = fs.mkdtempSync(path.join(temp, 'lcr-approval-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
let child, base, browser;

test.before(async () => {
  const db = new DB();
  db.saveSettings({postAuto:false,commentBg:false,notionToken:'',aiKey:'',driveRoot:''});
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

// Số liệu bịa theo đúng hợp đồng của /api/post/group-approval và /api/post/up-blocks.
const acc = (id, live, waiting, more={}) => ({acc:id,name:id==='a1'?'Acc Một':'Acc Hai',sent:live+waiting,live,waiting,notLive:0,unknown:0,typicalHours:null,timed:0,oldestHours:null,...more});
const group = (gid, name, advice, text, accs) => {
  const sum = k => accs.reduce((n,a)=>n+a[k],0);
  return {gid,name,url:'https://www.facebook.com/groups/'+gid,advice,text,sent:sum('sent'),live:sum('live'),waiting:sum('waiting'),notLive:sum('notLive'),unknown:sum('unknown'),oldestHours:Math.max(...accs.map(a=>a.oldestHours||0))||null,accs};
};
const GROUPS = () => [
  group('1','Nhóm A','never','Chưa bài nào lên. Nên bỏ nhóm này khỏi danh sách.',[acc('a1',0,6,{oldestHours:130}),acc('a2',0,2,{notLive:3,oldestHours:50})]),
  group('2','Nhóm <img src=x onerror=boom()> B & bạn','one','Acc Một bị duyệt lâu, Acc Hai lên nhanh. Nên đăng bằng Acc Hai.',[acc('a1',2,5,{typicalHours:52,timed:2}),acc('a2',9,0,{typicalHours:.4,timed:9})]),
  group('3','Nhóm C có tên rất dài để thử xem dòng chữ xuống hàng thế nào','all','Cả hai tài khoản đều chờ lâu. Nên đăng sớm hơn hoặc giảm bài.',[acc('a1',3,4,{typicalHours:30,timed:3}),acc('a2',4,3,{typicalHours:28,timed:4})]),
  ...'DEFGHIK'.split('').map((c,i)=>group('1'+i,'Nhóm '+c,'few','Mới gửi ít bài, xem thêm vài ngày nữa.',i?[acc('a1',1,1,{oldestHours:25+i})]:[acc('a1',1,1),acc('a2',1,0,{waiting:0,oldestHours:30})])),
  group('30','Nhóm L','few','Ít bài.',[acc('a1',1,1,{oldestHours:6})]),
  group('31','Nhóm M','ok','Lên bình thường.',[acc('a1',8,0,{typicalHours:1,timed:8})]),
  group('32','Nhóm N','ok','Lên bình thường.',[acc('a2',7,1,{typicalHours:2,timed:7})])
];
const BLOCKS = () => [
  {acc:'a1',accName:'Acc Một',gid:'41',name:'Nhóm P',url:'https://www.facebook.com/groups/41',until:new Date(2026,11,28,12).getTime(),at:0},
  {acc:'a2',accName:'Acc Hai',gid:'42',name:'Nhóm Q có tên dài hơn một chút',url:'javascript:boom()',until:new Date(2027,0,2,12).getTime(),at:0}
];
async function open(t, options={}, state={}) {
  const page=await browser.newPage({viewport:{width:1280,height:900},...options}), errors=[];
  const mock=Object.assign({groups:GROUPS(),blocks:BLOCKS(),status:200,calls:[],resumed:[],gate:null},state);
  page.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.route('**/api/post/group-approval*',async r=>{
    const days=+new URL(r.request().url()).searchParams.get('days'); mock.calls.push(days);
    const status=mock.status, groups=mock.groups;
    if(mock.gate) await mock.gate;
    return r.fulfill({status,json:status===200?{days,groups}:{error:'lỗi thử'}});
  });
  await page.route('**/api/post/up-blocks',r=>r.fulfill({json:{blocks:mock.blocks}}));
  await page.route('**/api/post/up-blocks/resume',r=>{
    const body=r.request().postDataJSON(); mock.resumed.push(body);
    if(mock.refuse) return r.fulfill({status:500,json:{error:'bận'}});
    mock.blocks=mock.blocks.filter(b=>b.acc!==body.acc||b.gid!==body.gid);
    return r.fulfill({json:{ok:true}});
  });
  await page.goto(base+'/#post/'+(state.at||'lists'));
  return {page,mock,card:page.locator('#pa_root'),say:page.locator('#pa_say')};
}
const says = (say, text) => say.page().waitForFunction(t => document.querySelector('#pa_say').textContent === t, text);
const shot = (page,name) => process.env.LCR_SHOTS ? page.screenshot({path:path.join(process.env.LCR_SHOTS,'approval-'+name+'.png'),fullPage:true}) : null;

test('chỉ tải khi mở Nhóm đăng bài, hiện nhóm cần để ý theo từng tài khoản', async t => {
  const {page,mock,card,say}=await open(t,{},{at:'jobs'});
  await page.locator('#post .popane[data-p="jobs"].on').waitFor();
  await wait(300);
  assert.deepEqual(mock.calls,[]);
  await page.evaluate(()=>poSubGo('lists'));
  await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
  assert.deepEqual(mock.calls,[30]);
  assert.equal(await card.locator('.pa-group').count(),8);
  assert.match(await card.locator('.pa-rest').innerText(),/2 nhóm lên bài bình thường · 1 nhóm còn ít bài/);
  const row=(gid,i)=>card.locator(`.pa-group[data-gid="${gid}"] .pa-accs li`).nth(i).innerText().then(s=>s.replace(/\s+/g,' ').trim());
  assert.equal(await row(1,0),'Acc Một Đã lên 0 Đang chờ 6 Đã chờ khoảng 5 ngày');
  assert.equal(await row(1,1),'Acc Hai Đã lên 0 Đang chờ 2 Đã chờ khoảng 2 ngày Không lên 3');
  assert.equal(await row(2,0),'Acc Một Đã lên 2 Đang chờ 5 Thường chờ khoảng 2 ngày');
  assert.equal(await row(2,1),'Acc Hai Đã lên 9 Đang chờ 0 Thường chờ khoảng 1 giờ');
  assert.equal(await row(3,0),'Acc Một Đã lên 3 Đang chờ 4 Thường chờ khoảng 30 giờ');
  assert.equal(await row(10,0),'Acc Một Đã lên 1 Đang chờ 1 Chưa kiểm lại');
  // Tên nhóm lạ chỉ là chữ, thẻ nằm phía trên Danh sách nhóm.
  assert.equal(await card.locator('img').count(),0);
  assert.match(await card.locator('.pa-group[data-gid="2"] h3').innerText(),/<img src=x onerror=boom\(\)> B & bạn/);
  assert.equal(await card.locator('a[href^="javascript"]').count(),0);
  assert.deepEqual(await page.locator('.popane[data-p="lists"] h2').allInnerTexts(),['Nhóm để đăng bài','Nhóm duyệt lâu','Danh sách nhóm']);
  await shot(page,'rong-sang');
});

test('xem thêm giữ nguyên khi đọc lại, đổi kỳ, kết quả về trễ không ghi đè', async t => {
  // Tắt cuộn mượt để đo đúng chỗ đang đứng.
  const {page,mock,card,say}=await open(t,{reducedMotion:'reduce'});
  await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
  const more=card.locator('[data-key="more:groups"]');
  assert.equal(await more.innerText(),'Xem thêm 2 nhóm');
  await more.focus(); await page.keyboard.press('Enter');
  assert.equal(await card.locator('.pa-group').count(),10);
  assert.equal(await page.evaluate(()=>document.activeElement.closest('.pa-group')?.dataset.gid),'15');
  await more.focus();
  const top=await page.evaluate(()=>{ window.oldRow=document.querySelector('.pa-group'); scrollTo({top:300,behavior:'instant'}); return scrollY; });
  assert.equal(top,300);
  await page.evaluate(()=>postApproval.open());
  assert.equal(await page.evaluate(()=>oldRow.isConnected),true,'số liệu không đổi thì không vẽ lại');
  mock.groups=GROUPS(); mock.groups[0].accs[0].live=1;
  await page.evaluate(()=>postApproval.open());
  assert.equal(await page.evaluate(()=>oldRow.isConnected),false);
  assert.equal(await card.locator('.pa-group').count(),10);
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'more:groups');
  assert.equal(await page.evaluate(()=>scrollY),top);
  // Kỳ 7 ngày về chậm, em đã quay lại 30 ngày.
  let release; mock.gate=new Promise(r=>{release=r;}); mock.groups=[];
  await card.getByRole('button',{name:'7 ngày'}).click();
  await says(say,'Đang tải…');
  assert.equal(await card.getByRole('button',{name:'7 ngày'}).getAttribute('aria-pressed'),'true');
  await page.waitForTimeout(50);
  mock.gate=null; mock.groups=GROUPS();
  await card.getByRole('button',{name:'30 ngày'}).click();
  release();
  await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
  await page.waitForTimeout(150);
  assert.match(await say.innerText(),/^10 nhóm/);
  mock.groups=[];
  await card.getByRole('button',{name:'7 ngày'}).click();
  await says(say,'Chưa có bài nào gửi vào nhóm trong 7 ngày qua.');
  mock.groups=GROUPS().filter(g=>g.advice==='ok');
  await card.getByRole('button',{name:'30 ngày'}).click();
  await says(say,'Không có nhóm nào cần để ý.');
  assert.equal(await card.locator('.pa-group').count(),0);
});

test('lỗi tải có chữ rõ và thử lại được', async t => {
  const {page,mock,card,say}=await open(t,{},{status:500,blocks:[]});
  await card.getByRole('alert').waitFor();
  assert.match(await card.getByRole('alert').innerText(),/Chưa tải được số liệu duyệt bài/);
  await shot(page,'loi');
  mock.status=200;
  await card.getByRole('button',{name:'Thử lại'}).click();
  await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
  assert.equal(await card.getByRole('alert').count(),0);
  assert.equal(await card.locator('.pa-paused').count(),0);
  mock.status=500;
  await page.evaluate(()=>postApproval.open());
  assert.match(await card.getByRole('alert').innerText(),/đang hiện số liệu lần trước/);
  assert.equal(await card.locator('.pa-group').count(),8);
});

test('Up lại gỡ đúng dòng, Chuyển tài khoản mở khung đang có', async t => {
  const {page,mock,card,say}=await open(t,{colorScheme:'dark'});
  await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
  assert.match(await card.locator('.pa-blocks li').first().innerText(),/Nhóm P\s+Acc Một · đến 28\/12/);
  mock.refuse=true;
  await card.getByRole('button',{name:'Up lại ở Nhóm P bằng Acc Một'}).click();
  await page.locator('#flash',{hasText:'Chưa cho up lại được: bận'}).waitFor();
  assert.equal(await card.locator('.pa-blocks li').count(),2);
  mock.refuse=false;
  await card.getByRole('button',{name:'Up lại ở Nhóm P bằng Acc Một'}).click();
  await page.locator('#flash',{hasText:'Đã cho up lại ở Nhóm P'}).waitFor();
  assert.deepEqual(mock.resumed.at(-1),{acc:'a1',gid:'41'});
  assert.equal(await card.locator('.pa-blocks li').count(),1);
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.key),'resume:a2:42');
  await card.locator('[data-pa=resume]').click();
  await card.locator('.pa-paused').waitFor({state:'detached'});
  assert.equal(await card.locator('[data-pa=move]').count(),1);
  await card.locator('[data-pa=move]').click();
  await page.locator('.pm-dialog[open]').waitFor();
});

test('sáng, tối và điện thoại 390px: không tràn ngang, nút đủ lớn', async t => {
  for (const theme of ['light','dark']) {
    const {page,card,say}=await open(t,{viewport:{width:390,height:844},hasTouch:true});
    await page.evaluate(v=>{document.documentElement.dataset.theme=v;},theme);
    await says(say,'10 nhóm cần để ý · 27 bài đang chờ duyệt');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.ok(await card.evaluate(c=>c.scrollWidth<=c.clientWidth+1));
    for (const b of await card.locator('button').all()) assert.ok((await b.boundingBox()).height>=44,await b.innerText());
    await shot(page,'390-'+(theme==='dark'?'toi':'sang'));
    if (theme==='dark') { await page.setViewportSize({width:1280,height:900}); await shot(page,'rong-toi'); }
  }
});
