'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const path=require('node:path'), fs=require('node:fs'), os=require('node:os');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-review-'));
process.env.LCR_DATA_DIR=tmp;
test.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');
const {PostSearch}=require('../src/post-search');
const {weeklyBackup,folder}=require('../src/weekly-backup');
const {backup,lastBackup,BACKUP_DIR}=require('../src/backup');
const {publicationReport}=require('../src/post-report');

function fixture(t) {
  const db=new DB(':memory:');
  t.after(()=>db.db.close());
  return {db,x:db.db,store:new PostStore(db)};
}
test('FTS5 trùng bộ lọc cũ, kể cả đồng giờ, dấu, cập nhật, xoá và rollback',t=>{
  const {db,x}=fixture(t);
  const stmt=x.prepare("INSERT INTO posts (id,text,product,author,intent,capturedAt,own,region,link) VALUES(?,?,?,?,?,1234,0,'HCM','demo')");
  for(let i=0;i<25;i++)stmt.run(String(i),'Bán Đầu tẩy PERI '+i,'Ngọn 12','Người thử','BAN');
  stmt.run('aa','Mua thử','Chuôi','Peri','MUA');
  const ft=new PostSearch(x);
  ft.step(3);
  x.exec("UPDATE posts SET text='thay đổi' WHERE id='1'");
  while(!ft.step(10)){}
  function compare(o) {
    db.search=null;
    const original=db.query(o);
    db.search=ft;
    assert.deepEqual(db.query(o),original);
    assert.equal(db.search,ft);
  }
  for(const q of ['peri','đầu','ĐẦU TẨY','ngọn','Peri 12','xy','"OR"','người thử','đổi']) compare({q,offset:1,limit:7});
  for(const keywords of ['peri','ngon,chuoi','bán;ngọn','đầu tẩy','đ,xx','chữ"đặc biệt']) compare({keywords});
  x.exec("UPDATE posts SET text='Mua khác' WHERE id='2'; UPDATE posts SET text='Mua mới' WHERE id='2'; DELETE FROM posts WHERE id='3'");
  stmt.run('bb','Peri','Cây','Thử','MUA');
  compare({q:'peri',pick:['MUA','BAN']});
  x.exec("BEGIN; DELETE FROM posts; ROLLBACK");
  compare({q:'Mua mới'});
  // v5.15: chỉ mục được dùng lại khi mở Radar, kể cả sau khi đồng bộ trong giao dịch bị huỷ.
  assert.equal(x.prepare('SELECT n FROM main.radar_search_meta').get().n, x.prepare('SELECT count(*) n FROM posts').get().n);
  assert.equal(x.prepare('SELECT count(*) n FROM main.radar_dirty').get().n,0);
});
test('bộ nhớ tạm hết hiệu lực khi dữ liệu hoặc bộ lọc thay đổi', t=>{
  const {db,x}=fixture(t);
  const {ViewRevisions}=require('../src/perf');
  const {SalesStore}=require('../src/sales');
  const {DriveLink}=require('../src/drive');
  new SalesStore(db,new DriveLink(db));
  const rev=new ViewRevisions(x);
  let n=0;
  const get=key=>rev.market(key,()=>++n);
  assert.equal(get('trend'),get('trend'));
  const score=rev.scoreVer,skip=rev.skipVer;
  x.exec("INSERT INTO groupstats(day,gid) VALUES('2026-01-01','demo'); INSERT INTO items(id,name) VALUES('demo','Mẫu')");
  assert.notEqual(rev.scoreVer,score);
  assert.notEqual(rev.skipVer,skip);
  db.saveSettings({skipWords:['mẫu']});
  x.exec("INSERT INTO posts(id) VALUES ('demo')");
  assert.equal(get('trend'),2);
});
test('hai lần sao lưu cùng giây cho hai bản đọc lại được, chỉ dọn tệp đúng mẫu', t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-20T01:02:03.400Z')});
  const {DatabaseSync}=require('node:sqlite');
  const {db,x}=fixture(t);
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const personal=path.join(BACKUP_DIR,'radar-000-ban-cua-toi.db');
  fs.writeFileSync(personal,'giữ riêng');
  const legacy='radar-2026-12-19T01-02-03.db';
  const legacyFile=path.join(BACKUP_DIR,legacy);
  x.prepare('VACUUM INTO ?').run(legacyFile);
  fs.utimesSync(legacyFile,1000,1000);
  assert.equal(lastBackup().file,legacy);
  db.saveSettings({postWaitDays:8});
  const first=backup(db,2);
  assert.equal(fs.existsSync(personal),true);
  assert.equal(fs.existsSync(legacyFile),true);
  db.saveSettings({postWaitDays:9});
  const second=backup(db,2);
  assert.notEqual(first.file,second.file);
  assert.equal(lastBackup().file,second.file);
  assert.equal(second.kept,2);
  assert.equal(fs.existsSync(legacyFile),false);
  assert.equal(fs.readFileSync(personal,'utf8'),'giữ riêng');
  for (const [copy,value] of [[first,8],[second,9]]) {
    const restored=new DatabaseSync(path.join(BACKUP_DIR,copy.file),{readOnly:true});
    try {
      assert.equal(restored.prepare('PRAGMA quick_check').get().quick_check,'ok');
      assert.equal(restored.prepare("SELECT v FROM settings WHERE k='postWaitDays'").get().v,String(value));
    } finally { restored.close(); }
  }
});

test('sao lưu gián đoạn không thay bản gần nhất hay để lại tệp đang ghi',()=>{
  fs.mkdirSync(BACKUP_DIR,{recursive:true});
  const before=fs.readdirSync(BACKUP_DIR).sort(), latest=lastBackup();
  const broken={db:{prepare:()=>({run(file) {
    fs.writeFileSync(file,'dở dang',{flag:'wx'});
    throw Error('Mô phỏng hết dung lượng');
  }})}};
  assert.throws(()=>backup(broken),/hết dung lượng/);
  assert.deepEqual(lastBackup(),latest);
  assert.deepEqual(fs.readdirSync(BACKUP_DIR).sort(),before);
});

test('sao lưu tuần mặc định tắt, giữ hai bản và không đụng tệp khác',async t=>{
  const {db}=fixture(t);
  const target=path.join(tmp,'drive'), src=path.join(tmp,'source.db');
  fs.writeFileSync(src,'demo');
  assert.throws(()=>folder('../relative'));
  let day=Date.now();
  const copy=weeklyBackup(db,()=>day);
  assert.equal(await copy(src),false);
  db.saveSettings({driveBackupOn:true,driveBackupDir:target});
  assert.deepEqual(await Promise.all([copy(src),copy(src)]),[true,true]);
  assert.equal(await copy(src),false);
  fs.writeFileSync(path.join(target,'user.db'),'keep');
  for(let i=0;i<2;i++){day+=7*86400e3;assert.equal(await copy(src),true);}
  assert.equal(fs.readdirSync(target).length,3);
  assert.equal(fs.readFileSync(path.join(target,'user.db'),'utf8'),'keep');
  assert.equal(db.getSettings().driveBackupState.at,day);
  day+=8*86400e3;
  assert.equal(await copy(path.join(tmp,'missing')),false);
  assert.equal(db.getSettings().driveBackupState.error,true);
  assert.equal(fs.readdirSync(target).length,3);
});
test('sau 14 ngày chưa xác minh thì chuyển Không rõ và giữ trong báo cáo, ghi log một lần', t=>{
  const {x,store}=fixture(t);
  const now=Date.now(), old=now-15*86400e3;
  const add=x.prepare("INSERT INTO ppost(acc,gid,postedAt,status,link) VALUES('ba','demo',?,?,?)");
  add.run(old,'cho_duyet','');add.run(old,'khong_ro','');add.run(old,'ok','');
  add.run(old,'ok','https://www.facebook.com/groups/demo/posts/123');add.run(now-100,'khong_ro','');
  assert.equal(store.expireReviews(now),3);
  assert.equal(store.expireReviews(now),0);
  assert.equal(store.reviewPublications().length,1);
  assert.equal(x.prepare("SELECT COUNT(*) n FROM logs WHERE msg LIKE 'Đối soát · Chuyển %quá hạn%'").get().n,1);
  const rep=publicationReport(store,new URLSearchParams('days=30&status=expired'));
  assert.equal(rep.matched,3);
  assert.equal(rep.total.uncertain,1);
  assert.equal(rep.total.posts,1);
});
