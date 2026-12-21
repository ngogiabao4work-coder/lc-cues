'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createAppExit, sourceOf, recentExits } = require('../src/app-exit');

test('giao diện và máy chủ cùng phiên bản để không báo cập nhật nhầm', () => {
  const html = require('node:fs').readFileSync(require.resolve('../public/index.html'), 'utf8');
  assert.equal(html.match(/const UI_VERSION\s*=\s*['"]([^'"]+)['"]/u)?.[1], require('../package.json').version);
});

function setup(t) {
  let clock = Date.now();
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec('CREATE TABLE logs(t INTEGER, level TEXT, msg TEXT)');
  const db = {db:sqlite,log(level, msg) {
    sqlite.prepare('INSERT INTO logs VALUES(?,?,?)').run(clock,level,msg);
  }};
  const poster = {runners:{}}, results = [];
  const quits = [];
  const exit = createAppExit({poster,db,version:'test',now:() => clock,shutdown:code => results.push(code),markQuit:at => quits.push(at)});
  return {db,poster,results,exit,quits,advance(ms) { clock += ms; exit.poll(); }};
}

test('v5.32.3: tắt app thì dừng mọi máy đăng, bỏ hàng đợi và thoát ngay, không huỷ được', t => {
  const {poster,exit,results,db,quits} = setup(t);
  const a = {busy:true,queue:[{kind:'plan'},{kind:'run'}]}, b = {busy:true,queue:[]}, c = {cur:{runId:3},queue:[]};
  poster.runners = {a,b,c};
  const first = exit.request('quit','Tín hiệu SIGINT');
  assert.deepEqual(results,[0]);
  assert.equal(quits.length,1);
  assert.equal(first.pending.closing,true);
  assert.equal(poster.draining,true);
  assert.ok([a,b,c].every(r => r.stopFlag === true));
  assert.equal(a.queue.length,0);
  assert.equal(exit.cancel(first.pending.id,'test').ok,false);
  const again = exit.request('quit','UI');
  assert.equal(again.duplicate,true);
  assert.deepEqual(results,[0]);
  const rows = recentExits(db);
  assert.match(rows[0].msg,/Tắt app ngay/);
  assert.match(rows[0].msg,/SIGINT/);
  assert.match(rows[0].msg,/dừng 3 việc đang chạy, bỏ 2 việc đang chờ/);
});

test('v5.32.3: đang chờ cập nhật mà bấm tắt app thì tắt ngay', t => {
  const {poster,exit,results} = setup(t);
  poster.runners.a = {busy:true,queue:[]};
  exit.request('restart','Cờ cập nhật');
  assert.deepEqual(results,[]);
  exit.request('quit','UI');
  assert.deepEqual(results,[0]);
});

test('cập nhật không ép thoát sau 45 phút và không bị đổi bởi yêu cầu lưu phiên trùng', t => {
  const {poster,exit,advance,results} = setup(t);
  poster.runners.a = {busy:true};
  const {pending} = exit.request('restart','Cờ cập nhật');
  const other = exit.request('save','API');
  assert.deepEqual(other.pending,pending);
  assert.equal(other.duplicate,true);
  advance(86400000);
  assert.deepEqual(results,[]);
  poster.runners.a.busy = false;
  advance(500);
  assert.deepEqual(results,[75]);
});

test('lưu phiên và đóng vẫn chờ việc đang chạy; huỷ đúng mã mở lại việc nhận phiên', t => {
  const {poster,exit,advance,results,db} = setup(t);
  poster.runners.a = {busy:true,queue:[]};
  const old = exit.request('save','API').pending;
  advance(7200000);
  assert.deepEqual(results,[]);
  assert.equal(exit.cancel('stale','test').ok,false);
  assert.equal(poster.draining,true);
  assert.equal(exit.cancel(old.id,'UI').ok,true);
  assert.equal(poster.draining,false);
  assert.match(recentExits(db)[0].msg,/Đã huỷ yêu cầu lưu phiên và tắt app/);
  exit.request('save','API');
  poster.runners.a.busy = false;
  advance(500);
  assert.deepEqual(results,[0]);
});

test('nguồn giao diện cần dấu hiệu cùng origin và đường dẫn mới, không lưu nội dung tự do', () => {
  const headers = {origin:'http://localhost','sec-fetch-site':'same-origin','user-agent':'Chrome/111 secret',cookie:'secret'};
  const payload = {control:'qQuit',page:'post',view:'aa11bb22',input:'key',secret:'secret'};
  const ui = sourceOf('/api/app/exit',headers,payload);
  assert.match(ui,/Giao diện · Đăng bài · cửa sổ aa11bb22 · bàn phím · Chrome/);
  assert.doesNotMatch(ui,/secret/);
  assert.match(sourceOf('/api/quit',headers,payload),/Yêu cầu cục bộ/);
  assert.match(sourceOf('/api/app/exit',{'user-agent':'PowerShell'},payload),/không có Origin · PowerShell/);
  assert.doesNotMatch(sourceOf('/api/app/exit',headers,{...payload,page:'secret',view:'secret'}),/secret/);
  assert.doesNotThrow(() => sourceOf('/api/app/quit',{},null));
});

test('nhật ký lọc dữ liệu ngoài phạm vi và bỏ quy kết không chắc chắn từ bản cũ', t => {
  const {exit,db} = setup(t);
  db.db.prepare('INSERT INTO logs VALUES(?,?,?)').run(Date.now()-8*86400e3,'info','Mở app');
  db.log('info','nội dung khác');
  db.log('info','Tắt app (nút Tắt app)');
  exit.record('Mở app');
  const rows = recentExits(db);
  assert.equal(rows.length,2);
  assert.match(rows[0].msg,/Mở app · Radar test · PID/);
  assert.match(rows[1].msg,/bản cũ không xác minh/);
  for (let i = 0; i < 65; i++) exit.record('Sự kiện ' + i);
  assert.equal(recentExits(db).length,60);
  assert.match(recentExits(db)[0].msg,/Sự kiện 64/);
});

test('không khởi tạo thêm phiên tự động khi đã nhận lệnh thoát', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const root = fs.realpathSync(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(root,'lcr-drain-'));
  process.env.LCR_DATA_DIR = dir;
  t.after(() => {
    if (path.dirname(fs.realpathSync(dir)) === root) fs.rmSync(dir,{recursive:true,force:true});
  });
  const {PostEngine} = require('../src/poster');
  await PostEngine.prototype.tick.call({draining:true,get store() { assert.fail('Không được đọc lịch'); }});
});

test('v5.32.9: trong 60 giây sau khi bấm Tắt app, Radar không tự mở lại', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {spawn} = require('node:child_process'), {once} = require('node:events');
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-quitguard-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'da-tat.json'), JSON.stringify({at:Date.now()-5000}));
  const child = spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),windowsHide:true,stdio:'ignore',
    env:{...process.env,LCR_TEST:'1',LCR_NO_OPEN:'1',LCR_DATA_DIR:dir,PORT:'0'}});
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
  const [code] = await once(child,'exit');
  clearTimeout(timer);
  assert.equal(code,0);
  assert.match(fs.readFileSync(path.join(dir,'loi-khoi-dong.txt'),'utf8'),/Bỏ qua lần mở lại Radar/);
});
