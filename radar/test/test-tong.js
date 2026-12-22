'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const sharp = require('sharp');
const collage = require('../src/collage');
const tmp = fs.realpathSync(os.tmpdir());
process.env.LCR_DB = '';
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(tmp, 'lc-tong-'));
const { DB } = require('../src/db');
const { PostStore, AccountRunner } = require('../src/poster');
const db = new DB(), st = new PostStore(db), x = db.db;
const root = fs.mkdtempSync(path.join(tmp, 'lc-drive-'));
const MEDIA = path.join(process.env.LCR_DATA_DIR, 'media');
const NAMES = ['Ngọn JF1', 'Ngọn JF2', 'Ngọn JF3', 'Ngọn JF4'];
let tongId;
const members = () => NAMES.map((n, i) => ({ itemId: 'it' + (i + 1), photos: i === 0 ? ['Kho/1/a.jpg', 'Kho/1/b.jpg'] : i === 1 ? ['Kho/2/a.jpg', 'Kho/2/b.jpg'] : i === 2 ? ['Kho/3/a.jpg'] : ['Kho/4/a.jpg', 'Kho/4/b.jpg'] }));

before(async () => {
  for (let i = 1; i <= 4; i++) {
    x.prepare("INSERT INTO items (id, name, status, cost, price) VALUES (?, ?, 'Còn hàng', 100000, ?)").run('it' + i, NAMES[i - 1], 1000000 + i * 500000);
    fs.mkdirSync(path.join(root, 'Kho', String(i)), { recursive: true });
    for (const f of ['a', 'b']) await sharp({ create: { width: i % 2 ? 600 : 800, height: i % 2 ? 800 : 600, channels: 3, background: { r: 40 * i, g: 100, b: 150 } } }).jpeg().toFile(path.join(root, 'Kho', String(i), f + '.jpg'));
  }
});
after(() => {
  x.close();
  for (const dir of [root, path.dirname(MEDIA)]) {
    assert.equal(path.dirname(dir), tmp);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function snapshot(id) {
  const dir = path.join(MEDIA, String(id));
  return {
    job: st.job(id),
    directories: fs.readdirSync(MEDIA).sort(),
    files: fs.readdirSync(dir).sort().map(name => [name, fs.readFileSync(path.join(dir, name))]),
  };
}

test('tạo bài tổng 4 món, 7 ảnh → 2 khung PNG 2048×2560, số 1–4 đúng thứ tự và giá mập mờ', async () => {
  tongId = await st.saveTong({ title: 'Ngọn JF', acc: 'ba', captions: { ba: 'Ngọn JF mới về:\n{ds}\nib e' }, members: members(), frames: 2 }, root);
  const j = st.job(tongId);
  assert.equal(j.kind, 'tong'); assert.equal(j.members.length, 4); assert.deepEqual(j.members.map(m => m.n), [1, 2, 3, 4]);
  assert.equal(j.collage.files.length, 2);
  for (const f of j.collage.files) {
    const m = await sharp(path.join(MEDIA, String(tongId), f)).metadata();
    assert.deepEqual([m.width,m.height,m.format],[2048,2560,'png']);
  }
  assert.equal(j.collage.revision,collage.REVISION);
  assert.deepEqual(j.images, j.collage.files);
  const cap = st.captionFor(j, 'ba').text;
  const lines = cap.split('\n').filter(l => /^\d\. /.test(l));
  assert.equal(lines.length, 4);
  NAMES.forEach((n, i) => assert.ok(lines[i].startsWith(`${i + 1}. ${n}`), lines[i]));
  assert.ok(/·\s*\{1mx\|/.test(lines[0]) && !/1tr5\b|1\.500\.000/.test(lines[0]), 'giá mập mờ: ' + lines[0]);
  assert.ok(!st.captionFor({ ...j, captions: { ba: '{ds chi tiết}' } }, 'ba').text.includes('mx'), 'ds chi tiết dùng giá đăng');
  assert.ok(/1m5/.test(st.captionFor({ ...j, captions: { ba: '{ds chi tiết}' } }, 'ba').text.split('\n')[0]));
});

test('ảnh nguồn không đổi → không ghép lại; đổi mtime → sig khác → ghép lại', async () => {
  const before = st.job(tongId).collage;
  await st.saveTong({ id: tongId, title: 'Ngọn JF', acc: 'ba', captions: { ba: '{ds}' }, members: members(), frames: 2 }, root);
  assert.equal(st.job(tongId).collage.builtAt, before.builtAt, 'không ghép lại');
  const f = path.join(root, 'Kho', '1', 'a.jpg'); const t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);
  await new Promise(r => setTimeout(r, 15));
  await st.saveTong({ id: tongId, title: 'Ngọn JF', acc: 'ba', captions: { ba: '{ds}' }, members: members(), frames: 2 }, root);
  const after = st.job(tongId).collage;
  assert.notEqual(after.sig, before.sig); assert.ok(after.builtAt > before.builtAt);
});

test('ghép lỗi giữa các khung: giữ nguyên bài, ảnh và logo cũ, không tạo bài dở dang', async t => {
  const first = st.job(tongId).images[0];
  st.setWatermark(tongId, { mode: 'custom', pos: 'tl', images: { [first]: 'off' } });
  const prior = snapshot(tongId), count = st.jobs().length;
  const draft = { title: 'Bản sửa', members: members().slice(1), frames: 2, active: false, wm: { mode: 'off' } };
  t.mock.method(collage, 'makeCollage', async (files, { outDir, prefix }) => {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, prefix + '-1.png'), 'khung đầu');
    throw Error('Lỗi khung sau');
  });
  await assert.rejects(st.saveTong({ ...draft, id: tongId }, root), /Lỗi khung sau/);
  await assert.rejects(st.saveTong(draft, root), /Lỗi khung sau/);
  assert.equal(st.jobs().length, count);
  assert.deepEqual(snapshot(tongId), prior);
});

test('đang ghép: chặn lưu trùng và giữ chỉnh sửa đồng thời kể cả khi updatedAt chưa đổi', async () => {
  const prior = snapshot(tongId);
  const draft = { id: tongId, title: 'Bản sửa', members: members().slice(1), frames: 1 };
  const pending = st.saveTong(draft, root);
  await assert.rejects(st.saveTong(draft, root), e => e.http === 409 && /đang được lưu/.test(e.message));
  x.prepare("UPDATE pjob SET title = 'Tiêu đề mới' WHERE id = ?").run(tongId);
  await assert.rejects(pending, e => e.http === 409 && /vừa thay đổi/.test(e.message));
  prior.job.title = 'Tiêu đề mới';
  assert.deepEqual(snapshot(tongId), prior);
  await assert.rejects(st.saveTong({ ...draft, updatedAt: prior.job.updatedAt - 1 }, root), e => e.http === 409);
});

test('món vừa bán trong lúc ghép chặn lưu bài đang bật', async () => {
  const prior = snapshot(tongId);
  const pending = st.saveTong({ id: tongId, members: members().slice(1), frames: 1 }, root);
  x.prepare("UPDATE items SET status = 'Đã bán' WHERE id = 'it4'").run();
  try {
    await assert.rejects(pending, e => e.http === 409);
    assert.deepEqual(snapshot(tongId), prior);
    assert.match(st.stockIssue(st.job(tongId)), /đã bán/);
  } finally {
    x.prepare("UPDATE items SET status = 'Còn hàng' WHERE id = 'it4'").run();
  }
});

test('ghép lại trả về thiếu tệp: giữ bài cũ và dọn ảnh tạm', async t => {
  const prior = snapshot(tongId);
  t.mock.method(collage, 'makeCollage', async (files, { outDir, prefix }) => {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, prefix + '-1.png'), 'khung đầu');
    return [{ file: prefix + '-1.png' }, { file: prefix + '-2.png' }];
  });
  await assert.rejects(st.rebuildTong(tongId, root), /chưa đủ số khung/);
  assert.deepEqual(snapshot(tongId), prior);
});

test('bán món số 2 → bài tạm dừng có thông báo; "Bỏ món đã bán và ghép lại" → còn 3 món, đánh số 1–3, bật lại, bỏ up có giá', async () => {
  const pid = Number(x.prepare("INSERT INTO ppost (jobId, acc, gid, status, link, postedAt) VALUES (?, 'ba', 'g1', 'ok', 'https://www.facebook.com/groups/1/posts/2', ?)").run(tongId, Date.now() - 3600e3).lastInsertRowid);
  x.prepare("INSERT INTO pup (postId, n, at, kind) VALUES (?, 3, ?, 'price'), (?, 4, ?, 'up')").run(pid, Date.now() + 3600e3, pid, Date.now() + 7200e3); st.syncUp(pid);
  x.prepare("UPDATE items SET status = 'Đã bán' WHERE id = 'it2'").run();
  const issue = st.stockIssue(st.job(tongId));
  assert.match(issue, /Món 2 \(Ngọn JF2\) đã bán\. Sửa bài tổng trước khi đăng tiếp/);
  st.setJobActive(tongId, false, 'Chờ ghép');
  const prior = snapshot(tongId);
  const pending = st.rebuildTong(tongId, root);
  x.prepare("UPDATE items SET status = 'Đã bán' WHERE id = 'it3'").run();
  await assert.rejects(pending, e => e.http === 409);
  assert.deepEqual(snapshot(tongId), prior);
  x.prepare("UPDATE items SET status = 'Còn hàng' WHERE id = 'it3'").run();

  // Lỗi cuối giao dịch, sau khi đã chuyển đủ ảnh và sửa lịch up.
  x.exec("CREATE TEMP TRIGGER failCollage BEFORE UPDATE OF collage ON pjob BEGIN SELECT RAISE(ABORT, 'Lỗi ghi ảnh'); END");
  try {
    await assert.rejects(st.rebuildTong(tongId, root), /Lỗi ghi ảnh/);
    assert.deepEqual(snapshot(tongId), prior);
    assert.equal(x.prepare('SELECT COUNT(*) n FROM pup WHERE postId = ? AND doneAt = 0').get(pid).n, 2);
  } finally {
    x.exec('DROP TRIGGER failCollage');
  }
  const r = await st.rebuildTong(tongId, root);
  assert.equal(r.left, 3);
  const j = st.job(tongId);
  assert.deepEqual(j.members.map(m => [m.itemId, m.n]), [['it1', 1], ['it3', 2], ['it4', 3]]);
  assert.equal(st.stockIssue(j), ''); assert.equal(j.active, 1);
  assert.equal(j.wm.pos, 'tl');
  assert.deepEqual(j.wm.images, { [j.images[0]]: 'off' });
  assert.deepEqual(fs.readdirSync(path.join(MEDIA, String(tongId))).sort(), j.images.slice().sort());
  assert.equal(st.dsLines(j).split('\n').length, 3);
  const slots = x.prepare('SELECT kind, skipNote FROM pup WHERE postId = ? ORDER BY n').all(pid);
  assert.equal(slots[0].skipNote, 'món đã bán'); assert.equal(slots[1].skipNote, '');
});

test('bài tổng và bài lẻ cùng món không lên cùng nhóm trong ngày; nhóm/ngày khác thì được', () => {
  const le = Number(x.prepare("INSERT INTO pjob (title, itemId, acc, kind, active, status, captions) VALUES ('Lẻ JF3','it3','ba','',1,'dang','{}')").run().lastInsertRowid);
  x.prepare("INSERT INTO ppost (jobId, acc, gid, status, link, postedAt) VALUES (?, 'gb', 'gX', 'ok', 'l', ?)").run(le, Date.now() - 1000);
  const tong = st.job(tongId);
  assert.equal(st.tongClash(tong, 'gX', Date.now()), true);
  assert.equal(st.tongClash(tong, 'gY', Date.now()), false);
  assert.equal(st.tongClash(tong, 'gX', Date.now() + 2 * 86400e3), false);
  assert.equal(st.tongClash(st.job(le), 'gX', Date.now()), false, 'chính bài đã đăng không tự chặn mình');
});

test('đường dẫn ảnh ngoài thư mục Drive bị chặn (400)', () => {
  assert.throws(() => st.collageFiles([{ n: 1, photos: ['../../etc/passwd'] }], root), e => e.http === 400);
  assert.throws(() => st.collageFiles([{ n: 1, photos: ['Kho/khong-co.jpg'] }], root), e => e.http === 400);
});

test('món không có ảnh / trùng món / quá 24 món bị từ chối', async () => {
  await assert.rejects(st.saveTong({ title: 'x', members: [{ itemId: 'it1', photos: [] }] }, root), /chưa chọn ảnh/);
  await assert.rejects(st.saveTong({ title: 'x', members: [{ itemId: 'it1', photos: ['Kho/1/a.jpg'] }, { itemId: 'it1', photos: ['Kho/1/b.jpg'] }] }, root), /1 lần/);
  await assert.rejects(st.saveTong({ title: 'x', members: [] }, root), /1–24/);
});

test('thống kê bài tổng / bài lẻ trong 7 ngày', () => {
  const m = st.tongMix(); assert.ok(m.tong >= 1 && m.le >= 1);
});

test('khung bài tổng tới lúc gửi vẫn đủ viền và độ nét, bật hay tắt logo đều nén JPEG một lần', async t => {
  const runner=new AccountRunner({store:st,db},{id:'ba',name:'Thử'});
  let cropped=false;
  runner.ctx={newPage(){cropped=true;throw Error('Không được cắt khung');}};
  const j=st.job(tongId), before=snapshot(tongId);
  for(const on of [false,true]) {
    const job={...j,wm:{mode:'inherit'}};
    const {imgs,tmp}=await runner.prepareImages(job,'ba',{...st.settings(),imgVary:true,watermark:{on,jitter:false}});
    t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
    for(const file of imgs) {
      assert.equal(path.dirname(file),tmp);
      const meta=await sharp(file).metadata();
      // v5.38.0: gửi Facebook đúng 2048 px cạnh dài (khung 4:5 → 1638×2048)
      assert.deepEqual([meta.width,meta.height,meta.format,meta.chromaSubsampling],[1638,2048,'jpeg','4:4:4']);
      const edge=await sharp(file).extract({left:15,top:960,width:1,height:1}).raw().toBuffer();
      assert.ok(edge[0]>150);
    }
  }
  assert.equal(cropped,false);
  assert.deepEqual(snapshot(tongId),before);
});

test('bài cũ nâng độ nét từ Drive khi ảnh khớp, ảnh đã đổi thì dùng bản lưu', async t=>{
  const source=members().slice(0,1);
  const id=await st.saveTong({members:source,frames:1,acc:'ba'},root);
  const {revision,...legacy}=st.job(id).collage;
  assert.equal(revision,collage.REVISION);
  const folder=path.join(MEDIA,String(id));
  const file=path.join(folder,'tong-cu.jpg');
  await sharp(path.join(folder,legacy.files[0])).resize(1080,1350).jpeg().toFile(file);
  legacy.files=[path.basename(file)];
  x.prepare('UPDATE pjob SET collage=?,images=? WHERE id=?').run(JSON.stringify(legacy),JSON.stringify(legacy.files),id);
  const saved=snapshot(id), job=st.job(id);
  db.saveSettings({driveRoot:root});
  const runner=new AccountRunner({store:st,db},{id:'ba',name:'Thử'});
  const prepare=async()=>{
    const {tmp,imgs}=await runner.prepareImages(job,'ba',st.settings());
    t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
    assert.deepEqual(snapshot(id),saved);
    return (await sharp(imgs[0]).metadata()).width;
  };
  assert.equal(await prepare(),1638);   // v5.38.0: khung 4:5 gửi đúng 2048 px cạnh dài
  const changed=path.join(root,source[0].photos[0]);
  const now=new Date(Date.now()+60000);
  fs.utimesSync(changed,now,now);
  assert.equal(await prepare(),1080);
  assert.ok(db.logs().some(l=>l.level==='warn' && l.msg.includes('dùng khung đã lưu')));
});

test('bài tổng không bao giờ lên được thì nói rõ lý do và không cho bật đăng',async ()=>{
  const list=st.saveList({name:'Nhóm thử',groups:[{url:'https://www.facebook.com/groups/9001',name:'Nhóm 1'}]});
  const empty=st.saveList({name:'Danh sách trống',groups:[]});
  const draft={title:'Thiếu nhóm',acc:'ba',captions:{ba:'Có:\n{ds}'},members:members().slice(2),frames:1,lists:[],active:true};
  const count=st.jobs().length;
  const refused=(change,why)=>assert.rejects(st.saveTong({...draft,...change},root),error=>error.http===400&&why.test(error.message));
  await refused({},/Chưa chọn danh sách nhóm đăng/);
  await refused({lists:[empty]},/không còn nhóm nào đăng được/);
  await refused({lists:[list],captions:{gb:'{ds}'}},/Tài khoản chính chưa có caption/);
  await refused({lists:[list],captions:{ba:'{ds} xem www.example.test'}},/có link/);
  await refused({lists:[list],captions:{ba:'{ds} {ib|nhắn em'}},/ngoặc/);
  assert.equal(st.jobs().length,count,'không để lại bài dở');
  const id=await st.saveTong({...draft,active:false},root);
  assert.equal(st.job(id).active,0,'lưu nháp vẫn được');
  st.setJobActive(id,true);
  assert.equal(st.tongSetupIssue(st.job(id)),'Chưa chọn danh sách nhóm đăng');
  assert.deepEqual(st.dueGroups(st.job(id),'ba'),[],'bộ xếp lịch không có nhóm nào để đăng');
  await st.saveTong({...draft,id,lists:[list]},root);
  assert.equal(st.tongSetupIssue(st.job(id)),'');
  assert.equal(st.dueGroups(st.job(id),'ba').length,1);
});

test('món không còn đăng được thì báo đúng số và tên món',async ()=>{
  x.prepare("UPDATE items SET status='Chờ kiểm tra' WHERE id='it4'").run();
  await assert.rejects(st.saveTong({acc:'ba',members:members().slice(2),frames:1},root),/Món 2 \(Ngọn JF4\) không còn đăng được/);
  x.prepare("UPDATE items SET status='Còn hàng' WHERE id='it4'").run();
});

test('khung lưu và khung đăng luôn ghép từ ảnh gốc Drive, giữ nét nhỏ, chỉ nén JPEG một lần',async t=>{
  // Sọc 3 px chỉ có trong ảnh gốc 2400×3000. Bản thu nhỏ 640 px sẽ hoà thành một màu xám.
  const w=2400,h=3000,px=Buffer.alloc(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)px[y*w+x]=x%6<3?255:0;
  const rel='Kho/1/soc.png';
  await sharp(px,{raw:{width:w,height:h,channels:1}}).png().toFile(path.join(root,rel));
  const sources=[], make=collage.makeCollage;
  t.mock.method(collage,'makeCollage',(files,options)=>{sources.push([files,options]);return make(files,options);});
  const id=await st.saveTong({acc:'ba',members:[{itemId:'it1',photos:[rel]}],frames:1},root);
  assert.deepEqual(sources[0][0],[path.join(root,rel)]);
  assert.equal(sources[0][1].scale??1,1);
  assert.equal(sources[0][1].lossless,true);
  const job=st.job(id), frame=path.join(MEDIA,String(id),job.images[0]);
  const {format,width,height}=await sharp(frame).metadata();
  assert.deepEqual([format,width,height],['png',2048,2560]);
  const contrast=async file=>{
    const m=await sharp(file).metadata();
    const box={left:Math.round(m.width*.4),top:Math.round(m.height*.4),width:200,height:200};
    return (await sharp(await sharp(file).extract(box).greyscale().toBuffer()).stats()).channels[0].stdev;
  };
  assert.ok(await contrast(frame)>60,'khung lưu giữ được sọc 3 px của ảnh gốc');
  const {imgs,tmp}=await new AccountRunner({store:st,db},{id:'ba',name:'Thử'}).prepareImages(job,'ba',st.settings());
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  assert.deepEqual(fs.readdirSync(tmp),[path.basename(imgs[0])],'một tệp xuất duy nhất, không nén chồng');
  const sent=await sharp(imgs[0]).metadata();
  assert.deepEqual([sent.format,sent.width,sent.height],['jpeg',1638,2048]);
  assert.ok(await contrast(imgs[0])>30,'ảnh gửi vẫn thấy sọc');
  assert.equal(fs.existsSync(path.join(process.env.LCR_DATA_DIR,'thumbs')),false,'lưu và đăng không dùng ảnh thu nhỏ');
});
