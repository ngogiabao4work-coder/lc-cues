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
  const ids = ['live','ten','caption','old','off','pending','empty','late','hidden'];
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
  db.saveSettings({ postWaitHide:['hidden'] });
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

async function load() {
  const response=await fetch(base+'/api/post/waiting');
  assert.equal(response.status,200);
  const p=await response.json();
  return { ...p, row:id=>p.rows.find(r=>r.id===id) };
}

test('bài có link và đang bật ra khỏi Cần lên bài, kể cả còn thiếu caption hoặc chưa có khách', async () => {
  const p=await load();
  for (const id of ['live','ten','caption']) {
    assert.equal(p.row(id).live,true, id);
    assert.equal(p.row(id).liveAt,recent,id);
    assert.ok(p.filters.live.includes(id),id);
    assert.ok(!p.filters.can.includes(id),id);
  }
  assert.equal(p.row('ten').groups,10);
  assert.equal(p.row('ten').buyers,0);
  assert.ok(p.filters.caption.includes('caption'));
  assert.ok(p.filters.an.includes('hidden'));
  assert.ok(!p.filters.live.includes('hidden'));
});

test('quá số ngày chờ, tắt hết hoặc chưa có cấu hình đều cần lên bài', async () => {
  const p=await load();
  for (const id of ['old','off','empty','pending']) {
    assert.equal(p.row(id).live,false,id);
    assert.ok(p.filters.can.includes(id),id);
  }
  assert.match(p.row('old').why,/^6 ngày chưa đăng$/);
  assert.match(p.row('off').why,/tắt/);
});

test('bài duyệt muộn được tính theo giờ lên và lần tải kế tiếp biết lượt vừa có link', async () => {
  const p=await load();
  assert.equal(p.row('late').liveAt,recent);
  assert.ok(p.filters.live.includes('late'));
  const db=new DatabaseSync(path.join(dir,'radar.db'));
  try { db.prepare("UPDATE ppost SET status='ok', link='https://www.facebook.com/groups/g0/posts/105' WHERE id=?").run(pendingId); } finally { db.close(); }
  const next=await load();
  assert.ok(next.filters.live.includes('pending'));
  assert.ok(!next.filters.can.includes('pending'));
});
