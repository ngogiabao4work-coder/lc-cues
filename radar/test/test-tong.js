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

test('tạo bài tổng 4 món, 7 ảnh → 2 khung PNG 1638×2048, số 1–4 đúng thứ tự và giá mập mờ', async () => {
  tongId = await st.saveTong({ title: 'Ngọn JF', acc: 'ba', captions: { ba: 'Ngọn JF mới về:\n{ds}\nib e' }, members: members(), frames: 2 }, root);
  const j = st.job(tongId);
  assert.equal(j.kind, 'tong'); assert.equal(j.members.length, 4); assert.deepEqual(j.members.map(m => m.n), [1, 2, 3, 4]);
  assert.equal(j.collage.files.length, 2);
  for (const f of j.collage.files) {
    const m = await sharp(path.join(MEDIA, String(tongId), f)).metadata();
    assert.deepEqual([m.width,m.height,m.format],[1638,2048,'png']);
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

test('đường dẫn ảnh ngoài thư mục Drive bị chặn (400)', async () => {
  await assert.rejects(st.collageFiles([{ n: 1, photos: ['../../etc/passwd'] }], root), e => e.http === 400);
  await assert.rejects(st.collageFiles([{ n: 1, photos: ['Kho/khong-co.jpg'] }], root), e => e.http === 400);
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
  const hash=require('node:crypto').createHash('sha1').update('1');
  for (const rel of source[0].photos) {
    const src=path.resolve(root,rel);
    hash.update(src+':'+fs.statSync(src).mtimeMs);
  }
  legacy.sig=hash.digest('hex').slice(0,16)+':1,1';
  delete legacy.size;
  delete legacy.mode;
  delete legacy.lineTemplate;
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

test('Bài cũ giữ từng ký tự, cả spintax giá và trường hợp chưa có giá',()=>{
  const job={members:[{n:1,itemId:'it1'},{n:2,itemId:'khuyết'}]};
  const old='1. Ngọn JF1 · {1mx|1.x triệu|1mx trung|1,x triệu}\n2. khuyết';
  assert.equal(st.dsLines(job),old);
  assert.equal(st.fillDs('Mời xem\n{ds}\n{ds chi tiết}',job),'Mời xem\n'+old+'\n1. Ngọn JF1 · 1m5\n2. khuyết');
});

test('Mục lục, khung vuông, sửa chữ không ghép, đổi giá, bỏ món bán và giữ số',async t=>{
  const rows=[members()[0],members()[2]];
  rows[1].note='{đẹp|lướt} 95%';
  rows[1].label='Ngọn thử';
  rows[1].showPrice=false;
  const draft={acc:'ba',captions:{ba:'{ds}'},members:rows,mode:'muc-luc',size:'vuong'};
  await assert.rejects(st.saveTong({...draft,limit:2},root),{http:400});
  const id=await st.saveTong(draft,root);
  const j=st.job(id);
  assert.equal(j.images.length,3);
  assert.equal(j.collage.limit,12);
  assert.equal(st.dsLines(j,true),'1. Ngọn JF1 · 1m5\n2. Ngọn thử — {đẹp|lướt} 95%');
  const runner=new AccountRunner({store:st,db},{id:'ba',name:'Thử'});
  const {tmp,imgs}=await runner.prepareImages(j,'ba',st.settings());
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  assert.equal(imgs.length,3);
  for (const [i,file] of imgs.entries()) {
    const m=await sharp(file).metadata();
    assert.deepEqual([m.width,m.height,m.format,m.space,m.exif],[i?1536:2048,2048,'jpeg','srgb',undefined]);
  }
  const lineTemplate='#{số} {tên}\n   {ghi chú}\n   Giá: {giá mx}';
  rows[0].note='Mới';
  await st.saveTong({...draft,id,lineTemplate},root);
  const changed=st.job(id);
  assert.deepEqual(changed.images,j.images);
  assert.equal(changed.collage.builtAt,j.collage.builtAt);
  assert.equal(changed.collage.lineTemplate,lineTemplate);
  x.prepare("UPDATE items SET price=2300000 WHERE id='it1'").run();
  try {
    assert.equal(st.dsLines(changed,true),'#1 Ngọn JF1\n   Mới\n   Giá: 2m3\n#2 Ngọn thử\n   {đẹp|lướt} 95%');
    x.prepare("UPDATE items SET status='Đã bán' WHERE id='it1'").run();
    await st.rebuildTong(id,root);
    const next=st.job(id);
    assert.equal(next.images.length,2);
    assert.equal(st.dsLines(next,true),'#1 Ngọn thử\n   {đẹp|lướt} 95%');
  } finally { x.prepare("UPDATE items SET price=1500000,status='Còn hàng' WHERE id='it1'").run(); }
});

test('Từ cấm, link, xuống dòng, giá gõ tay và ô lạ bị phát hiện trước khi ghép',async()=>{
  for (const fields of [{note:'VIDEO'},{label:'xem hình'},{note:'1m8'},{label:'2mx'},{note:'{nhẹ|đẹp'},
    {label:'a'.repeat(81)},{note:'a'.repeat(301)},{note:'x\ny'},{label:'www.test.com'}]) {
    await assert.rejects(st.saveTong({members:[{...members()[0],...fields}]},root),{http:400});
  }
  await assert.rejects(st.saveTong({members:members(),lineTemplate:'{số}. {tên} {khác}'},root),{http:400});
});

test('Bài bản 2 giữ nguyên caption và giá khi mở lưu, lên bản 3 và dùng lại ảnh đã ghép',async()=>{
  const draft={title:'Thử giữ chữ',acc:'ba',active:false,members:[members()[0]],frames:1,
    captions:{ba:'{Mời xem|Xem qua}\n{ds}',gb:'{ds chi tiết}'}};
  const id=await st.saveTong(draft,root);
  const prior=st.job(id);
  const legacy={...prior.collage,revision:2};
  delete legacy.lineTemplate;
  delete legacy.mode;
  delete legacy.size;
  x.prepare('UPDATE pjob SET collage=? WHERE id=?').run(JSON.stringify(legacy),id);
  const before=st.job(id);
  await st.saveTong({...draft,id,updatedAt:before.updatedAt},root);
  const next=st.job(id);
  assert.equal(next.active,0);
  assert.equal(next.collage.revision,3);
  assert.notEqual(next.images[0],before.images[0]);
  assert.deepEqual(before.captions,next.captions);
  for (const account of ['ba','gb']) assert.equal(st.captionFor(before,account).text,st.captionFor(next,account).text);
  await st.saveTong({...draft,id,updatedAt:next.updatedAt},root);
  assert.deepEqual(st.job(id).images,next.images);
});

test('Gợi ý chỉ lấy thông số hiển thị công khai và để người bán tự sửa',async()=>{
  const {suggest}=require('../src/tong-tasks');
  const spec={condition:95,conditionNote:'Ít dùng',joint:'Radial',tipMm:12.4,internal:'PRIVATE'};
  x.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify(spec),'it1');
  const answer=await suggest(db,root,new URLSearchParams({itemId:'it1',acc:'ba'}));
  assert.equal(answer.note,'95% · Ít dùng · Radial · 12.4 mm');
});
