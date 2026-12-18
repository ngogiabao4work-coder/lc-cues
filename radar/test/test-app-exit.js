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
  const exit = createAppExit({poster,db,version:'test',now:() => clock,shutdown:code => results.push(code)});
  return {db,poster,results,exit,advance(ms) { clock += ms; exit.poll(); }};
}

test('ba phiên lần lượt xong, chờ qua cả khoảng nghỉ trước khi máy đăng lấy việc tiếp', t => {
  const {poster,exit,advance,results,db} = setup(t);
  const a = {busy:true,queue:[{kind:'plan'}]}, b = {busy:true}, c = {busy:true};
  poster.runners = {a,b,c};
  const first = exit.request('quit','Tín hiệu SIGINT');
  assert.equal(first.active,3);
  assert.equal(first.queued,1);
  assert.equal(poster.draining,true);
  advance(7200000);
  assert.deepEqual(results,[]);
  b.busy = c.busy = false;
  advance(5000);
  assert.deepEqual(results,[]);
  a.busy = false;
  advance(500);
  assert.deepEqual(results,[]);
  a.work = a.queue.shift();
  advance(500);
  assert.deepEqual(results,[]);
  a.work = null;
  a.cur = {runId:3};
  advance(500);
  assert.deepEqual(results,[]);
  a.cur = null;
  advance(500);
  advance(3000);
  assert.deepEqual(results,[0]);
  assert.equal(exit.cancel(first.pending.id,'test').ok,false);
  const rows = recentExits(db);
  assert.match(rows[0].msg,/Bắt đầu tắt app/);
  assert.ok(rows.every(r => r.msg.includes(first.pending.id) && r.msg.includes('SIGINT')));
  assert.match(rows[1].msg,/3 đang chạy, 1 đang chờ/);
});

test('cập nhật không ép thoát sau 45 phút và không bị đổi thành tắt bởi yêu cầu trùng', t => {
  const {poster,exit,advance,results} = setup(t);
  poster.runners.a = {busy:true};
  const {pending} = exit.request('restart','Cờ cập nhật');
  const other = exit.request('quit','API');
  assert.deepEqual(other.pending,pending);
  assert.equal(other.duplicate,true);
  advance(86400000);
  assert.deepEqual(results,[]);
  poster.runners.a.busy = false;
  advance(500);
  assert.deepEqual(results,[75]);
});

test('huỷ đúng mã mở lại việc nhận phiên, không huỷ nhầm từ cửa sổ khác', t => {
  const {poster,exit,advance,results,db} = setup(t);
  const old = exit.request('quit','API').pending;
  assert.equal(exit.cancel('stale','test').ok,false);
  assert.equal(poster.draining,true);
  assert.equal(exit.cancel(old.id,'UI').ok,true);
  assert.equal(poster.draining,false);
  advance(7000);
  assert.deepEqual(results,[]);
  assert.match(recentExits(db)[0].msg,/Đã huỷ/);
  exit.request('restart','API');
  assert.equal(exit.cancel(old.id,'test').ok,false);
  advance(200);
  assert.deepEqual(results,[]);
  advance(500);
  assert.deepEqual(results,[75]);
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
