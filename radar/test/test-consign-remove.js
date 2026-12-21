'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
// Windows CI có thể trả tên 8.3 (RUNNER~1). Cấu hình sao lưu luôn dùng đường dẫn thực.
const data=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'kg-remove-'));
process.env.LCR_DATA_DIR=data;
process.env.LCR_TEST='1';
const {DB}=require('../src/db');
const {PostEngine}=require('../src/poster');
const {Consign}=require('../src/consign');
const {ConsignRemover,consignPath}=require('../src/consign-remove');
after(()=>fs.rmSync(data,{recursive:true,force:true}));
function setup(t) {
  const db=new DB(':memory:'),x=db.db,root=fs.mkdtempSync(path.join(data,'drive-'));
  const poster=new PostEngine(db,{recover:false});
  clearInterval(poster.timer);
  const store=poster.store;
  const kg=new Consign({poster,drive:{root:()=>root},mediaDir:path.join(root,'media')});
  t.after(()=>{clearTimeout(kg.timer);x.close();});
  const add=dir=>{
    fs.mkdirSync(path.join(root,dir),{recursive:true});
    fs.writeFileSync(path.join(root,dir,'abc.jpg'),'demo');
  };
  const bin=path.join(root,'trash');
  const remover=new ConsignRemover(kg,async dir=>fs.renameSync(dir,bin));
  return {x,store,kg,add,root,bin,remover};
}

const sample='Ký Gửi/A/Nhảy/Mẫu';
const confirm=({id,token})=>({id,token,confirm:true});

test('ổ Drive gắn lại vẫn xác minh cùng đường dẫn, thiết bị và ngày tạo',async t=>{
  const {kg,add,remover,x,root}=setup(t);
  add(sample);
  await kg.sync();
  const {id}=kg.view().rows[0];
  x.prepare('UPDATE kg_item SET identity=? WHERE id=?').run('1:2:1700000000000',id);
  const folder=kg.folders.get(sample);
  folder.identity='1:3:1700000000000';
  assert.throws(()=>remover.check(id),/thay đổi/);
  kg.drive.root=()=> 'G:\\My Drive\\Kho mẫu';
  assert.equal(remover.check(id).identity,folder.identity);
  for (const other of ['1:3:1700000001000','2:3:1700000000000','']) {
    folder.identity=other;
    assert.throws(()=>remover.check(id),/thay đổi/);
  }
  kg.drive.root=()=>root;
});

test('chuyển đúng thư mục, cất bài nháp, giữ lịch sử và nhận món mới cùng tên',async t=>{
  const {kg,x,add,root,bin,remover}=setup(t);
  add(sample);
  add('Ký Gửi/A/Nhảy/Món khác');
  await kg.sync();
  const {id}=kg.view().rows.find(r=>r.dir===sample);
  const {id:job}=await kg.create(id);
  x.prepare("INSERT INTO ppost(jobId,status,acc,gid,postedAt) VALUES(?,'ok','ba','g1',?)").run(job,Date.now());
  const preview=await remover.preview(id);
  assert.equal(preview.count,1);
  assert.equal(preview.dir,sample);
  assert.ok(fs.existsSync(path.join(root,sample)));
  assert.ok((await remover.remove(confirm(preview))).ok);
  assert.ok(!fs.existsSync(path.join(root,sample)));
  assert.equal(fs.readFileSync(path.join(bin,'abc.jpg'),'utf8'),'demo');
  assert.ok(fs.existsSync(path.join(root,'Ký Gửi/A/Nhảy/Món khác/abc.jpg')));
  assert.ok(x.prepare('SELECT archivedAt FROM pjob WHERE id=?').get(job).archivedAt);
  assert.ok(x.prepare('SELECT 1 FROM ppost WHERE jobId=?').get(job));
  assert.equal(x.prepare('SELECT action FROM kg_event WHERE item=? ORDER BY id DESC').get(id).action,'trash');
  await kg.sync();
  assert.equal(kg.view().rows.length,1);
  add(sample);
  await kg.sync();
  const next=kg.view().rows.find(r=>r.dir===sample);
  assert.notEqual(next.id,id);
  assert.ok(!next.job);
});

test('món chưa có bài, đường dẫn cũ, xác nhận một lần và có hạn',async t=>{
  const {kg,add,remover,bin}=setup(t);
  add('SGC/Phá/Mẫu');
  await kg.sync();
  const {id}=kg.view().rows[0];
  const body=confirm(await remover.preview(id));
  await assert.rejects(remover.remove({...body,confirm:false}),/xác nhận/);
  await assert.rejects(remover.remove({...body,dir:sample}),/xác nhận/);
  await assert.rejects(remover.remove({...body,token:'sai'}),/thay đổi/);
  remover.previews.get(id).expires=Date.now()-1000;
  await assert.rejects(remover.remove(body),/thay đổi/);
  assert.ok(!fs.existsSync(bin));
  const valid=confirm(await remover.preview(id));
  await remover.remove(valid);
  await assert.rejects(remover.remove(valid),/thay đổi/);
  assert.equal(kg.view().rows.length,0);
});

test('không nhận đường dẫn ngoài ký gửi, thư mục con, liên kết hoặc thư mục bị tráo',async t=>{
  const {kg,add,root,bin,remover}=setup(t);
  for(const bad of ['Kho/A/B','SGC/../Kho','../x/y','SGC','SGC/a/b/c','SGC/a\\b','Ký Gửi/A','Ký Gửi/A/../B']){
    assert.throws(()=>consignPath(root,bad),/thư mục/);
  }
  const name='Ký Gửi/A/Món';
  const dir=path.join(root,name);
  add(name);
  await kg.sync();
  const body=confirm(await remover.preview(1));
  fs.writeFileSync(path.join(dir,'new.jpg'),'other');
  await assert.rejects(remover.remove(body),/thay đổi/);
  const next=confirm(await remover.preview(1));
  const old=path.join(root,'old');
  fs.renameSync(dir,old);
  fs.symlinkSync(old,dir,process.platform==='win32'?'junction':'dir');
  await assert.rejects(remover.remove(next),/thay đổi/);
  fs.unlinkSync(dir);
  add(name);
  await assert.rejects(remover.preview(1),/thay đổi/);
  fs.renameSync(dir,path.join(root,'new'));
  fs.renameSync(old,dir);
  fs.mkdirSync(path.join(dir,'nested'));
  await assert.rejects(remover.preview(1),/thư mục con/);
  assert.ok(!fs.existsSync(bin));
});

test('chặn bài đang chạy, chờ khôi phục, chờ đăng, liên kết dùng chung và món đã đóng',async t=>{
  const {kg,x,store,add,bin,remover}=setup(t);
  add(sample);
  await kg.sync();
  const {id:job}=await kg.create(1);
  const body=confirm(await remover.preview(1));
  x.prepare('UPDATE pjob SET active=1 WHERE id=?').run(job);
  await assert.rejects(remover.remove(body),/Tạm dừng/);
  x.prepare('UPDATE pjob SET active=0 WHERE id=?').run(job);
  x.prepare("INSERT INTO prun(jobId,status) VALUES(?,'dang')").run(job);
  await assert.rejects(remover.preview(1),/Tạm dừng/);
  x.exec('DELETE FROM prun');
  const tasks=[{jobId:job}];
  x.prepare("INSERT INTO pplan(status,tasks) VALUES('cho',?)").run(JSON.stringify(tasks));
  await assert.rejects(remover.preview(1),/Tạm dừng/);
  x.exec('DELETE FROM pplan');
  x.prepare("INSERT INTO pupdate_work(acc,pos,payload) VALUES('ba',1,?)").run(JSON.stringify({resume:{tasks}}));
  await assert.rejects(remover.preview(1),/Tạm dừng/);
  x.exec('DELETE FROM pupdate_work');
  x.exec('CREATE TABLE IF NOT EXISTS itemdir(itemId TEXT PRIMARY KEY,dir TEXT)');
  x.prepare("INSERT INTO itemdir(itemId,dir) VALUES('abc',?)").run(sample);
  await assert.rejects(remover.preview(1),/dùng chung/);
  x.exec('DELETE FROM itemdir');
  store.saveJob({title:'Bài khác',kind:'kygui',acc:'ba',srcDir:sample,active:false});
  await assert.rejects(remover.preview(1),/dùng chung/);
  x.exec("UPDATE kg_item SET state='sold'");
  await assert.rejects(remover.preview(1),/thay đổi/);
  assert.ok(!fs.existsSync(bin));
});

test('lỗi ổ đĩa, ổ chưa hỗ trợ, bấm trùng hoặc thư mục còn nguyên đều giữ món',async t=>{
  const {kg,add,root}=setup(t);
  add(sample);
  await kg.sync();
  const {id:job}=await kg.create(1);
  const unsupported=new ConsignRemover(kg);
  const remove=async r=>r.remove(confirm(await r.preview(1)));
  await assert.rejects(remove(unsupported),/Google Drive/);
  const fail=new ConsignRemover(kg,async()=>{
    assert.throws(()=>kg.guard(job,'active',{on:true}),/Thùng rác/);
    await assert.rejects(fail.preview(1),/cập nhật/);
    throw Error('disk');
  });
  await assert.rejects(remove(fail),/disk/);
  await assert.rejects(remove(new ConsignRemover(kg,async()=>{})),/chưa cất/);
  assert.ok(fs.existsSync(path.join(root,sample)));
  assert.equal(kg.view().rows[0].state,'open');
  assert.equal(kg.view().rows[0].job.id,job);
});

test('Windows so khớp lại tên có dấu, kích thước và thời gian ngay trước thao tác', {skip:process.platform!=='win32'},async t=>{
  const {kg,add,root}=setup(t);
  add(sample);
  fs.writeFileSync(path.join(root,sample,'Ảnh (2).jpg'),'second');
  await kg.sync();
  const check=new ConsignRemover(kg,async (dir,fingerprint)=>{
    // Chỉ đọc thông tin thư mục tạm qua .NET.
    const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    const script=[
      "$ErrorActionPreference='Stop'",
      "Add-Type -Path $env:LC_RECYCLE_SOURCE",
      "[RadarRecycle]::Fingerprint($env:LC_RECYCLE_DIR)"
    ].join('\n');
    const digest=require('node:child_process').execFileSync(shell,['-NoProfile','-NonInteractive','-Command',script],{
      env:{...process.env,LC_RECYCLE_DIR:dir,LC_RECYCLE_SOURCE:path.resolve(__dirname,'../src/consign-recycle.cs')},
      encoding:'utf8',windowsHide:true,timeout:20000
    });
    assert.equal(digest.trim(),fingerprint);
    throw Error('test-finished');
  });
  await assert.rejects(check.remove(confirm(await check.preview(1))),/test-finished/);
});
