'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { once } = require('node:events');
const net = require('node:net');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { DB } = (() => {
  const temp = fs.realpathSync(os.tmpdir());
  process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(temp, 'lc435-wait-'));
  return require('../src/db');
})();
const { PostStore } = require('../src/poster');
const { DatabaseSync } = require('node:sqlite');
const dir = process.env.LCR_DATA_DIR;
const day = 86400e3;
let server, base, recent, pendingId;

before(async () => {
  const db = new DB(), st = new PostStore(db);
  const drive = path.join(dir, 'drive');
  fs.mkdirSync(path.join(drive, 'Kho'), { recursive: true });
  fs.mkdirSync(path.join(drive, 'Đã Bán'));
  db.saveSettings({ postWaitDays: 5, postDeadGroups: 6, postAuto:false, driveRoot:drive, notionToken:'', aiKey:'' });
  const ids = ['live','ten','caption','old','off','pending','empty','late','hidden','hidehold','bundle','paused'];
  db.upsertItems(ids.map(id => ({ id, name: 'Món ' + id, status: 'Còn hàng' })), { replace:true });
  const add = db.db.prepare('INSERT INTO ppost (jobId,itemId,acc,gid,status,link,postedAt,publishedAt,confirmedAt) VALUES (?,?,?,?,?,?,?,?,?)');
  const now = Date.now();
  recent = now - 60000;
  const allCaptions = { ba:'Mẫu A', gb:'Mẫu B', er:'Mẫu C' };
  const submit = (id, n, t, {status='ok',link=true,active=true,publishedAt=0} = {}) => {
    const job = st.saveJob({ title: 'Món ' + id, itemId:id, acc:'ba', active, captions:id==='caption'?{ba:'Mẫu A'}:allCaptions });
    for (let i=0;i<n;i++) {
      const uri = link ? 'https://www.facebook.com/groups/g'+i+'/posts/'+(100+i) : '';
      pendingId = Number(add.run(job,id,'ba','g'+i,status,uri,t,publishedAt,0).lastInsertRowid);
    }
  };
  submit('live',1,recent);
  submit('ten',10,recent);
  submit('caption',1,recent);
  submit('old',1,now-6*day-3000);
  submit('off',1,recent,{active:false});
  submit('late',1,now-6*day,{publishedAt:recent});
  submit('hidden',1,recent);
  submit('pending',1,recent,{status:'cho_duyet',link:false});
  for (const itemId of ['bundle','paused']) {
    const id = st.saveJob({title:'Bài tổng thử',kind:'tong',active:itemId==='bundle'});
    db.db.prepare('UPDATE pjob SET members=? WHERE id=?').run(JSON.stringify([{itemId},{itemId:'live'}]),id);
  }
  db.saveSettings({ postWaitHide:['hidden','hidehold'] });
  db.db.close();
  const socket=net.createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
  const app = 'const {server}=require("./server");server.on("listening",()=>process.send("ready"))';
  server=spawn(process.execPath,['-e',app],{cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),LCR_TEST:'1'},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  await once(server,'message',{signal:AbortSignal.timeout(15000)});
  base='http://127.0.0.1:'+port;
});

after(async () => {
  if (server?.exitCode===null) {
    const exit = once(server,'exit');
    await fetch(base+'/api/quit',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(2000)}).catch(()=>{});
    if(server.exitCode===null&& !base) server.kill();
    await Promise.race([exit,new Promise(r=>setTimeout(r,2000))]);
    if(server.exitCode===null){server.kill();await exit;}
  }
  if(path.dirname(fs.realpathSync(dir))===fs.realpathSync(os.tmpdir())) fs.rmSync(dir,{recursive:true,force:true});
});

const badge=async()=>(await (await fetch(base+'/api/post/state')).json()).waiting;
async function load() {
  const response=await fetch(base+'/api/post/waiting');
  assert.equal(response.status,200);
  const p=await response.json();
  return { ...p, row:id=>p.rows.find(r=>r.id===id) };
}

test('món có bài đang bật không nằm trong Cần lên bài, kể cả khi trước đây bị ẩn', async () => {
  const p=await load();
  for (const id of ['live','ten','caption','old','late','pending']) {
    assert.equal(p.row(id).hasActive,true, id);
    assert.ok(!p.filters.can.includes(id),id);
  }
  assert.equal(p.row('live').liveAt,recent);
  assert.equal(p.row('ten').groups,10);
  assert.equal(p.row('ten').posted,10);
  assert.equal(p.row('ten').buyers,0);
  assert.equal(p.filters.caption,undefined);
  assert.ok(p.filters.posted.includes('caption'));
  assert.equal(p.filters.posted.length,8);
  assert.ok(p.filters.posted.includes('bundle'));
  assert.ok(p.row('bundle').inBundle);
  assert.ok(p.filters.can.includes('paused'));
  assert.deepEqual(Object.values(p.filters).flat().sort(),p.rows.map(r=>r.id).sort());
  assert.equal(await badge(),p.filters.can.length,'số trên thẻ khớp danh sách');
  assert.equal(p.filters.live,undefined);
  assert.equal(p.filters.an,undefined);
});

test('bài hết hạn dữ liệu cũ: món ẩn có bài chạy bị bỏ, món ẩn không có bài thành Để sau Chờ chụp lại', async () => {
  const p=await load();
  assert.ok(!p.filters.later.includes('hidden'));     // có bài đang bật nên bỏ khỏi danh sách
  assert.ok(p.filters.later.includes('hidehold'));
  assert.equal(p.row('hidehold').later.reason,'Chờ chụp lại');
  assert.ok(!p.filters.can.includes('hidehold'));
});

test('tắt hết bài hoặc chưa có bài thì cần lên bài, kèm số lượt đã đăng', async () => {
  const p=await load();
  for (const id of ['off','empty']) {
    assert.equal(p.row(id).hasActive,false,id);
    assert.ok(p.filters.can.includes(id),id);
  }
  assert.equal(p.row('off').posted,1);
  assert.match(p.row('off').why,/tắt/);
});

test('Ẩn một chạm, vẫn đọc lý do cũ và hiện lại trong Chưa đăng', async () => {
  const post=body=>fetch(base+'/api/post/waiting/later',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post({itemId:'empty'})).status,200);
  assert.equal((await load()).row('empty').later.reason,'Ẩn');
  assert.equal((await post({itemId:'empty',reason:'tuỳ'})).status,400);
  assert.equal((await post({itemId:'empty',reason:'Giá thấp'})).status,200);
  let p=await load();
  assert.ok(p.filters.later.includes('empty'));
  assert.ok(!p.filters.can.includes('empty'));
  assert.equal(p.row('empty').later.reason,'Giá thấp');
  assert.equal(await badge(),p.filters.can.length,'để sau thì số trên thẻ giảm theo');
  assert.equal((await post({itemId:'empty',back:true})).status,200);
  p=await load();
  assert.ok(p.filters.can.includes('empty'));
  assert.ok(!p.filters.later.includes('empty'));
});

test('bài duyệt muộn tính theo giờ lên và lần tải sau biết lượt vừa có link', async () => {
  const p=await load();
  assert.equal(p.row('late').liveAt,recent);
  const db=new DatabaseSync(path.join(dir,'radar.db'));
  try { db.prepare("UPDATE ppost SET status='ok', link='https://www.facebook.com/groups/g0/posts/105' WHERE id=?").run(pendingId); } finally { db.close(); }
  const next=await load();
  assert.equal(next.row('pending').liveAt,recent);
});
