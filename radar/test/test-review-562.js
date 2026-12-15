'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path'), os=require('node:os');
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');
const {publicationReport}=require('../src/post-report');
const {report,typeMismatch}=require('../src/drive');
const {build,productPage}=require('../src/web/build');
const {prepareVideo}=require('../src/web/video');
const {createBackupCopy}=require('../src/backup-drive');
const sharp=require('sharp');

test('Tìm FTS khớp kết quả JS: dấu, chuỗi con, nháy, OR, và thay đổi bài',async t=>{
  const db=new DB(':memory:');
  t.after(()=>db.db.close());
  const seed=db.db.prepare("INSERT INTO posts(id,text,author,product,capturedAt,intent,own) VALUES (?,?,?,?,?,'MUA',0)");
  const now=Date.now();
  seed.run('1','Cần Ngọn Predator "Revo", gửi ảnh','Bảo','12.4',now);
  seed.run('2','Tìm chuôi khác','Bảo Peri','PS05',now-1000);
  seed.run('3','Hỏi giá','An','Chuôi Schon',now-2000);
  seed.run('4','Đổi cán','Nhãn','Cue',now-3000);
  const indexed=db.searchCandidates;
  const building=indexed.warm();
  seed.run('6','Tìm riêng trong lúc dựng','An','',now);
  assert.deepEqual(db.query({q:'trong luc dung'}).rows.map(r=>r.id),['6']);
  assert.equal(await building,true);
  assert.deepEqual(db.query({q:'trong luc dung'}).rows.map(r=>r.id),['6']);
  const same=opts=>{
    const actual=db.query(opts);
    db.searchCandidates=()=>null;
    const expected=db.query(opts);
    db.searchCandidates=indexed;
    assert.deepEqual(actual,expected);
    return actual.rows.map(r=>r.id);
  };
  for(const opts of [{q:'ngon predator'},{q:'bao'},{q:'"revo"'},{q:'an'},{q:'eri',keywords:'tim, pred'},{keywords:'12.4,Schon'},{keywords:'x;peri',pick:['MUA']},
    {q:'bao',offset:1,limit:1},{q:'predator "revo", gui'},{q:'❌❌❌'}]) same(opts);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM temp.sqlite_schema WHERE name='radar_post_search'").get().n,1);
  db.db.prepare('UPDATE posts SET product=? WHERE id=?').run('Chuôi mới lạ','1');
  assert.deepEqual(same({q:'moi la'}),['1']);
  db.db.prepare('DELETE FROM posts WHERE id=?').run('1');
  assert.deepEqual(same({q:'moi la'}),[]);
  seed.run('5','Chuôi mới lạ','An','',now);
  assert.deepEqual(same({q:'moi la'}),['5']);
});

test('Cảnh báo loại giống ở Drive và Quản trị web, không gán lại loại',()=>{
  assert.equal(typeMismatch('#068 Chuôi Peri','Nguyên bộ'),true);
  assert.equal(typeMismatch('068 Chuôi Peri','Nguyên bộ'),true);
  assert.equal(typeMismatch('Ngọn phá LC','Phá'),false);
  assert.equal(typeMismatch('Phá nhảy LC','Nhảy'),true);
  assert.equal(typeMismatch('Bao LC',''),false);
  assert.equal(typeMismatch('Chuoique','Ngọn'),false);
  const r=report([{id:'068',name:'Chuôi Peri',status:'Còn hàng',webSpec:'{"type":"Nguyên bộ"}'}],[],new Map());
  assert.match(r.warns.find(w=>w.kind==='type').text,/Loại không khớp tên/);
});

test('prepareVideo không cần ffmpeg thật để kiểm cache, đối số, và thiếu ảnh bìa',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lcr-video-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const cache=path.join(root,'cache'), video=path.join(root,'clip.mov');
  await fs.writeFile(video,'mov giả');
  const args=[];
  const options={find:async()=> 'ffmpeg-mau',execute:async(bin,a)=>{
    assert.equal(bin,'ffmpeg-mau');
    args.push(a);
    await fs.writeFile(a.at(-1),'file giả');
  }};
  const result=await prepareVideo(video,cache,root,options);
  assert.ok(result.video.endsWith('.mp4') && result.poster.endsWith('.jpg'));
  assert.ok(args[0].includes('+faststart') && args[0].includes('45') && args[0].includes('-map_metadata'));
  assert.deepEqual(await prepareVideo(video,cache,root,options),result);
  assert.equal(args.length,2);
  await fs.writeFile(video,'clip dài khác');
  assert.equal(await prepareVideo(video,cache,root,{...options,execute:async(_,a)=>{if(a.at(-1).endsWith('.mp4')) await fs.writeFile(a.at(-1),'video');}}),null);
  assert.equal((await fs.readdir(cache)).some(name=>name.includes('.tmp.')),false);
});

test('Xuất web bỏ video ẩn và video đã bán, giữ clip mới khi chạm giới hạn',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lcr-video-build-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.mkdir(path.join(root,'Kho'));
  await sharp({create:{width:35,height:35,channels:3,background:'#eee'}}).png().toFile(path.join(root,'Kho','mau.png'));
  const at=Date.parse('2026-12-12T00:00:00Z');
  const row=(code,sold,clips,updatedAt)=>({code,sold,clips,updatedAt,soldAt:0,dir:'Kho',photos:['mau.png'],name:'Chuôi thử',price:1250000,specs:{type:'Chuôi'},prefs:{excluded:['an.mov']}});
  const seen=[];
  const input=[row('001',false,['an.mov','cu.mov'],at),row('002',false,['moi.mov'],at+86400000),row('003',true,['ban.mov'],at)];
  const out=await build({dataDir:path.join(root,'state'),config:{driveRoot:root},rows:input,videoLimit:10,
    encodeVideo:async(src,cache)=>{
      const name=path.basename(src,'.mov');seen.push(name);
      const video=name+'.mp4',poster=name+'.jpg';
      await fs.mkdir(cache,{recursive:true});
      await Promise.all([fs.writeFile(path.join(cache,video),'12345'),fs.writeFile(path.join(cache,poster),'12345')]);
      return {video,poster};
    }});
  const catalog=JSON.parse(await fs.readFile(path.join(out.dir,'catalog.json'),'utf8'));
  assert.deepEqual(seen.sort(),['cu','moi']);
  assert.deepEqual(catalog.products.map(x=>x.videos.length),[0,1]);
  assert.equal(catalog.sold[0].videos,undefined);
  assert.equal(out.clipsOmitted,1);
  assert.equal(out.videoBytes,10);
  assert.match(await fs.readFile(path.join(out.dir,'sitemap.xml'),'utf8'),/<lastmod>2026-12-13T00:00:00.000Z<\/lastmod>/);
  const structured=html=>JSON.parse(html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1]);
  const available=structured(productPage({...catalog.products[0],name:'Chuôi </script> mồi'}));
  assert.equal(available.offers.priceCurrency,'VND');
  assert.equal(available.offers.availability,'https://schema.org/InStock');
  assert.equal(available.name,'Chuôi </script> mồi');
  const archived=structured(productPage(catalog.sold[0]));
  assert.equal(archived.offers.availability,'https://schema.org/SoldOut');
  assert.equal(Object.hasOwn(archived.offers,'price'),false);
  const icon=await fs.readFile(path.join(out.dir,'favicon.ico'));
  assert.equal(icon.readUInt16LE(2),1);
  assert.match(await fs.readFile(path.join(out.dir,'.htaccess'),'utf8'),/Header always set X-Content-Type-Options "nosniff"/);
});

test('Chép DB mỗi tuần, giữ hai bản do Radar tạo, giữ bản cũ khi đích lỗi',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lcr-copy-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const local=path.join(root,'data','backup'),remote=path.join(root,'drive');
  await Promise.all([fs.mkdir(local,{recursive:true}),fs.mkdir(remote)]);
  await fs.writeFile(path.join(local,'radar-mau.db'),'sao luu');
  await fs.writeFile(path.join(remote,'giu-lai.db'),'khac');
  const settings={backupDriveDir:remote,backupDriveAt:0}, logs=[];
  const db={getSettings:()=>settings,saveSettings:p=>Object.assign(settings,p),log:(...log)=>logs.push(log)};
  const start=Date.parse('2026-12-01T00:00:00Z'),week=7*86400000;
  let at=start;
  const copy=createBackupCopy(db,local,()=>({file:'radar-mau.db'}),()=>at);
  await Promise.all([copy(),copy()]);
  at++;
  await copy();
  assert.equal(settings.backupDriveAt,start);
  for(at=start+week;at<=start+2*week;at+=week)await copy();
  assert.equal((await fs.readdir(remote)).length,3);
  assert.equal(await fs.readFile(path.join(remote,'giu-lai.db'),'utf8'),'khac');
  settings.backupDriveDir=path.join(remote,'mat-ket-noi');
  await copy();
  assert.equal(settings.backupDriveAt,start+2*week);
  assert.match(settings.backupDriveError,/Kiểm tra Google Drive/);
});

test('Lượt quá 14 ngày báo Không rõ và vẫn còn trong Báo cáo, giữ nguyên lượt xác minh',t=>{
  const db=new DB(':memory:');
  t.after(()=>db.db.close());
  const store=new PostStore(db), now=Date.now();
  const add=store.x.prepare("INSERT INTO ppost (acc,gid,postedAt,status,link,reviewNote) VALUES ('ba','42',?,?,?,'Ghi chú kiểm thử')");
  add.run(now-15*86400000,'khong_ro','');
  add.run(now-16*86400000,'cho_duyet','');
  add.run(now-5*86400000,'cho_duyet','');
  add.run(now-19*86400000,'ok','https://www.facebook.com/groups/42/posts/99');
  assert.equal(store.expireReviews(now),2);
  assert.equal(store.expireReviews(now),0);
  const aged=publicationReport(store,new URLSearchParams({days:'30',status:'aged'}),now);
  assert.equal(aged.matched,2);
  assert.equal(aged.total.uncertain,0);
  assert.equal(aged.total.notFound,0);
  assert.ok(aged.attempts.every(p=>p.status==='doi_soat_het_han' && p.reviewNote==='Ghi chú kiểm thử'));
  assert.equal(db.logs(30).filter(r=>r.msg.includes('Đối soát: 2 lượt')).length,1);
});


test('Khởi động ẩn lỗi có lý do và trả mã 1, không dừng ở pause',{skip:process.platform!=='win32'},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'lcr-hidden-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.copyFile(path.join(__dirname,'../Chay-LC-Radar.bat'),path.join(root,'Chay-LC-Radar.bat'));
  await fs.mkdir(path.join(root,'scripts'));
  await fs.writeFile(path.join(root,'scripts','package-radar.js'),'process.exitCode=2;');
  const {spawnSync}=require('node:child_process');
  const result=spawnSync('cmd.exe',['/d','/c','Chay-LC-Radar.bat'],{cwd:root,windowsHide:true,timeout:6000,
    env:{...process.env,LCR_HEADLESS:'1',LCR_HIDDEN:'1',LCR_DATA_DIR:path.join(root,'data'),PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH}});
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.match(await fs.readFile(path.join(root,'data','loi-khoi-dong.txt'),'utf8'),/Chuan bi dependencies that bai/);
});
