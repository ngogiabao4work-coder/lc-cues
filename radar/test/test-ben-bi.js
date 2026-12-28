'use strict';
/* Các tình huống từng làm app tắt hẳn, treo hoặc không mở lên: DB bị khoá / ổ đầy, tệp dữ liệu hỏng. */
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),http=require('node:http');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {fixture}=require('./recovery-fixture');
const {DB,DATA_DIR}=require('../src/db');
const quiet=t=>t.mock.method(console,'warn',()=>{});

test('DB đang bị khoá thì ghi nhật ký không ném lỗi, hết khoá ghi lại bình thường',t=>{
  const f=fixture(t),warn=quiet(t);
  f.x.exec('PRAGMA busy_timeout=20');
  const other=new DatabaseSync(f.x.location());
  other.exec('BEGIN IMMEDIATE');
  try { assert.doesNotThrow(()=>f.db.log('warn','Sao lưu lỗi: thử')); }
  finally { other.exec('ROLLBACK');other.close(); }
  assert.equal(warn.mock.callCount(),1);
  f.db.log('info','ghi lại được');
  assert.equal(f.db.logs(1)[0].msg,'ghi lại được');
});

test('DB bị khoá đúng lúc xong phiên đăng thì tài khoản vẫn nhận việc tiếp',async t=>{
  const f=fixture(t);
  quiet(t);
  f.e.recovery.forget=()=>{ throw Error('database is locked'); };
  f.ba.execRun=async()=>{};
  f.ba.queue.push(f.run(f.job()));
  await f.ba.pump().catch(()=>{});
  assert.equal(f.ba.busy,false);
  assert.equal(f.ba.work,null);
  assert.equal(f.ba.phase,'Rảnh');
});

test('Cây sản phẩm hỏng: đọc bản lưu gần nhất, không có thì bản gốc, giữ lại tệp hỏng',t=>{
  const file=path.join(DATA_DIR,'taxonomy.json'),old=path.join(DATA_DIR,'taxonomy-cu');
  const clean=()=>{for(const n of fs.readdirSync(DATA_DIR))if(n.startsWith('taxonomy'))fs.rmSync(path.join(DATA_DIR,n),{recursive:true});};
  clean();t.after(clean);
  const f=fixture(t);
  quiet(t);
  const good=f.db.getDict();
  fs.writeFileSync(file,'\ufeff'+JSON.stringify(good));
  assert.deepEqual(f.db.getDict(),good,'Notepad lưu kèm BOM vẫn đọc được');
  fs.writeFileSync(file,'');
  const back=f.db.getDict();
  assert.ok(back.brands.length>10);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),back);
  assert.equal(fs.readdirSync(DATA_DIR).filter(n=>n.startsWith('taxonomy-hong-')).length,1);
  const mine={...good,brands:[...good.brands,{name:'Hãng Thử',aliases:[],models:[]}]};
  f.db.saveDict(mine);
  t.mock.timers.tick(1000);
  f.db.saveDict(good);
  fs.writeFileSync(path.join(old,'taxonomy-9999999999999-x.json'),'{cụt');
  fs.writeFileSync(file,'{"types":');
  assert.ok(f.db.getDict().brands.some(b=>b.name==='Hãng Thử'));
});

test('groups.json hỏng không chặn mở app',t=>{
  const file=path.join(DATA_DIR,'groups.json');
  fs.writeFileSync(file,'{x');t.after(()=>fs.rmSync(file));
  const db=new DB(path.join(DATA_DIR,'nhom-hong-'+process.pid+'.db'));
  t.after(()=>db.db.close());
  assert.match(db.logs(50).map(l=>l.msg).join('\n'),/groups\.json/);
});

test('Địa chỉ gõ sai trả lời ngay, không treo trang',async t=>{
  const probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(r=>probe.close(r));
  const dir=fs.mkdtempSync(path.join(DATA_DIR,'web-'));
  const child=spawn(process.execPath,['-e',"require('./server').server.once('listening',()=>process.send('ready'))"],{
    env:{...process.env,LCR_DATA_DIR:dir,LCR_DB:'',LCR_TEST:'1',LCR_NO_OPEN:'1',LCR_HEADLESS:'1',PORT:String(port)},
    cwd:path.join(__dirname,'..'),stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  t.after(async()=>{if(child.exitCode===null){const done=once(child,'exit');child.kill('SIGKILL');await done;}});
  await once(child,'message',{signal:AbortSignal.timeout(20000)});
  // Đọc hết câu trả lời rồi mới tắt máy chủ, để Windows không báo đứt kết nối giữa chừng.
  const status=await new Promise((ok,bad)=>http.get({host:'127.0.0.1',port,path:'//',agent:false,signal:AbortSignal.timeout(3000)},
    res=>{res.resume();res.on('error',bad);res.on('close',()=>ok(res.statusCode));}).on('error',bad));
  assert.equal(status,400);
});
