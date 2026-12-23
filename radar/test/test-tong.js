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
const watermark = require('../src/watermark');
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

/* Đưa một bài về dáng cũ (khung viền 2048×2560, không ảnh riêng) như bài lưu trước khi có hai kiểu mới. */
async function legacy(id) {
  const j = st.job(id), dir = path.join(MEDIA, String(id)), { files, order } = st.collageFiles(j.members, root), frames = j.collage.frames;
  const shots = await collage.makeCollage(files, { frames, order, outDir: dir, prefix: 'tong-cu-' + id, lossless: true });
  for (const f of j.images) fs.unlinkSync(path.join(dir, f));
  const names = shots.map(s => s.file), old = { frames, files: names, builtAt: 1, sig: st.collageSig(files, frames, order), revision: collage.REVISION };
  x.prepare('UPDATE pjob SET collage = ?, images = ? WHERE id = ?').run(JSON.stringify(old), JSON.stringify(names), id);
}

test('tạo bài tổng 4 món, 7 ảnh → 2 khung PNG cạnh dài 2048 rồi 4 ảnh riêng, số 1–4 đúng thứ tự và giá mập mờ', async () => {
  tongId = await st.saveTong({ title: 'Ngọn JF', acc: 'ba', captions: { ba: 'Ngọn JF mới về:\n{ds}\nib e' }, members: members(), frames: 2 }, root);
  const j = st.job(tongId);
  assert.equal(j.kind, 'tong'); assert.equal(j.members.length, 4); assert.deepEqual(j.members.map(m => m.n), [1, 2, 3, 4]);
  assert.equal(j.collage.files.length, 2);
  for (const f of j.collage.files) {
    const m = await sharp(path.join(MEDIA, String(tongId), f)).metadata();
    assert.deepEqual([Math.max(m.width,m.height),m.format],[2048,'png']);
  }
  assert.deepEqual([j.collage.style,j.collage.own,j.collage.max],['luoi',true,12],'bài mới mặc định Lưới kín, có ảnh riêng, tối đa 12 ảnh');
  assert.equal(j.collage.revision,collage.REVISION);
  assert.equal(j.collage.details.length, 4);
  assert.deepEqual(j.images, [...j.collage.files, ...j.collage.details]);
  assert.deepEqual(j.collage.details.map(f => +f.match(/-(\d+)\.png$/)[1]), [1, 2, 3, 4]);
  const cap = st.captionFor(j, 'ba').text;
  assert.deepEqual([...cap.matchAll(/1\. Ngọn JF1 · ([^\n]+)/g)].map(m => m[1]), ['1mx', '1.x triệu', '1,x triệu'], 'mỗi bài một kiểu giá');
  const lines = require('../src/poster').spin(cap, () => 0).split('\n').filter(l => /^\d\. /.test(l));
  assert.equal(lines.length, 4);
  NAMES.forEach((n, i) => assert.ok(lines[i].startsWith(`${i + 1}. ${n}`), lines[i]));
  assert.ok(/·\s*1mx$/.test(lines[0]) && !/1tr5\b|1\.500\.000/.test(lines[0]), 'giá mập mờ: ' + lines[0]);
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
  await legacy(tongId);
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

test('bài cũ giữ nguyên dáng và số ảnh khi bỏ món đã bán, chỉ đổi khi Long sửa rồi lưu',async()=>{
  const wide=async j=>{const m=await sharp(path.join(MEDIA,String(tongId),j.images[0])).metadata();return [m.width,m.height];};
  await st.rebuildTong(tongId,root);
  let j=st.job(tongId);
  assert.equal(j.collage.style,undefined);
  assert.equal(j.images.length,j.collage.frames);
  assert.deepEqual(await wide(j),[2048,2560]);
  const draft={id:tongId,title:j.title,acc:'ba',captions:j.captions,members:j.members,frames:2};
  await st.saveTong(draft,root);
  assert.equal(st.job(tongId).collage.style,undefined,'lưu không kèm kiểu mới thì không tự đổi dáng');
  await st.saveTong({...draft,style:'chuluc',own:true},root);
  j=st.job(tongId);
  assert.equal(j.collage.style,'chuluc');
  assert.equal(j.images.length,2+j.members.length);
});

test('ảnh gửi đi: khung và ảnh riêng đều nén một lần, không cắt; không chèn logo lên khung đã có dải logo',async t=>{
  const runner=new AccountRunner({store:st,db},{id:'ba',name:'Thử'});
  runner.ctx={newPage(){throw Error('Không được cắt ảnh có số');}};
  const pixels=async file=>sharp(file).greyscale().raw().toBuffer();
  for(const style of ['luoi','chuluc']) {
    const id=await st.saveTong({acc:'ba',captions:{ba:'{ds}'},members:members().filter(m=>m.itemId!=='it2'),frames:1,style,hero:'it3'},root);
    const j={...st.job(id),wm:{mode:'inherit'}}, sent={};
    for(const on of [false,true]) {
      const {imgs,tmp}=await runner.prepareImages(j,'ba',{...st.settings(),imgVary:true,watermark:{on,jitter:false,pos:'br'}});
      t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
      assert.equal(imgs.length,4);
      assert.equal(fs.readdirSync(tmp).length,4,'mỗi ảnh một tệp, không nén chồng');
      for(const [i,file] of imgs.entries()) {
        const a=await sharp(file).metadata(), b=await sharp(path.join(MEDIA,String(id),j.images[i])).metadata();
        assert.deepEqual([a.format,a.width,a.height],['jpeg',b.width,b.height],'gửi đúng cỡ bản lưu, không thu thêm lần nào');
      }
      sent[on]=await Promise.all(imgs.map(pixels));
    }
    const changed=i=>!sent[true][i].equals(sent[false][i]);
    assert.equal(changed(0),false,style+' khung');
    assert.ok([1,2,3].every(changed),style+' ảnh riêng có logo');
    // Logo đặt trùng góc số thì tự sang góc bên kia, số còn nguyên.
    assert.equal(watermark.resolve({on:true,pos:'br'},j,j.images[1],1).pos,'bl');
    // Bài lưu từ 5.40: số ở góc trái, khung Lưới kín chưa có dải logo.
    const {tidy,...before}=j.collage, old={...j,collage:before}, corner=style==='luoi'?'tl':'bl';
    assert.equal(watermark.resolve({on:true,pos:corner},old,j.images[1],1).pos,style==='luoi'?'tr':'br');
    assert.equal(!!watermark.resolve({on:true,pos:'br'},old,j.images[0],0),style==='luoi');
  }
});

test('số trên ảnh riêng, khung và {ds} luôn khớp sau khi đổi thứ tự hoặc bỏ món đã bán',async t=>{
  const drawn=[], detail=collage.makeDetail, make=collage.makeCollage;
  t.mock.method(collage,'makeDetail',(file,n,o)=>{drawn.push([n,path.relative(root,file)]);return detail(file,n,o);});
  let frame;
  t.mock.method(collage,'makeCollage',async(files,o)=>{const r=await make(files,o);frame=r.flatMap(f=>f.cells).map(c=>[c.n,path.relative(root,c.src)]);return r;});
  const three=members().filter(m=>m.itemId!=='it2'), base={acc:'ba',captions:{ba:'{ds}'},frames:1,style:'chuluc',hero:'it4'};
  const id=await st.saveTong({...base,members:three},root);
  st.setWatermark(id,{mode:'custom',images:{[st.job(id).collage.details[1]]:'off'}});
  const check=ids=>{
    const j=st.job(id), names=st.dsLines(j).split('\n').map(l=>l.replace(/ ·.*/,''));
    assert.deepEqual(names,ids.map((k,i)=>`${i+1}. ${NAMES[k-1]}`));
    assert.deepEqual(drawn.splice(0),ids.map((k,i)=>[i+1,path.join('Kho',String(k),'a.jpg')]));
    for(const [n,file] of frame)assert.equal(file.split(path.sep)[1],String(ids[n-1]));
    assert.deepEqual(fs.readdirSync(path.join(MEDIA,String(id))).sort(),[...j.images].sort(),'không sót tệp cũ');
    return j;
  };
  check([1,3,4]);
  assert.equal(frame[0][0],3,'cây chính là món 3');
  await st.saveTong({...base,id,members:[three[2],three[0],three[1]]},root);
  let j=check([4,1,3]);
  assert.equal(frame[0][0],1);
  assert.deepEqual(j.wm.images,{[j.collage.details[2]]:'off'},'chỗ logo đi theo đúng món');
  x.prepare("UPDATE items SET status='Đã bán' WHERE id='it4'").run();
  await st.rebuildTong(id,root);
  j=check([1,3]);
  assert.deepEqual([j.collage.style,frame[0][0]],['chuluc',1],'cây chính bán rồi thì lấy món đầu');
  x.prepare("UPDATE items SET status='Còn hàng' WHERE id='it4'").run();
});

test('ảnh riêng chọn khác ảnh trong khung: lưu, ghép lại và nhận ra tệp vừa sửa',async t=>{
  const other=path.join(root,'Kho/1/rieng.jpg'), drawn=[], detail=collage.makeDetail;
  await sharp({create:{width:900,height:700,channels:3,background:'#456'}}).jpeg().toFile(other);
  t.mock.method(collage,'makeDetail',(file,n,o)=>{drawn.push([n,path.relative(root,file).split(path.sep).join('/')]);return detail(file,n,o);});
  const [a,b]=members().filter(m=>m.itemId!=='it2'), base={acc:'ba',captions:{ba:'{ds}'},frames:1,style:'luoi'};
  const id=await st.saveTong({...base,members:[{...a,own:'Kho/1/rieng.jpg'},{...b,own:b.photos[0]}]},root);
  assert.deepEqual(drawn.splice(0),[[1,'Kho/1/rieng.jpg'],[2,b.photos[0]]]);
  let j=st.job(id);
  assert.deepEqual(j.members.map(m=>m.own),['Kho/1/rieng.jpg',undefined],'trùng ảnh khung thì không lưu thừa');
  const m=await sharp(path.join(MEDIA,String(id),j.collage.details[0])).metadata();
  assert.deepEqual([m.width,m.height],[900,700]);
  await st.saveTong({...base,id,members:j.members,title:'Đổi tên'},root);
  assert.equal(drawn.length,0,'chỉ đổi chữ thì dùng lại ảnh');
  const later=new Date(Date.now()+60000);
  fs.utimesSync(other,later,later);
  await st.saveTong({...base,id,members:st.job(id).members},root);
  assert.equal(drawn.splice(0).length,2,'ảnh riêng vừa sửa thì ghép lại');
  await st.rebuildTong(id,root);
  assert.equal(st.job(id).members[0].own,'Kho/1/rieng.jpg');
  await assert.rejects(st.saveTong({...base,members:[{...a,own:'../ngoai.jpg'}]},root),e=>e.http===400);
});

test('mức ảnh một bài: 13 món còn 12 ảnh, nâng tối đa 30, tắt ảnh riêng thì chỉ có khung',async()=>{
  for(let i=5;i<=17;i++)x.prepare("INSERT INTO items (id,name,status,price) VALUES (?,?,'Còn hàng',1000000)").run('it'+i,'Món '+i);
  const list=Array.from({length:13},(_,i)=>({itemId:'it'+(i+5),photos:['Kho/1/a.jpg']})), base={acc:'ba',members:list,frames:2};
  const id=await st.saveTong(base,root), count=()=>[st.job(id).collage.files.length,st.job(id).collage.details.length];
  assert.deepEqual(count(),[2,10]);
  await st.saveTong({...base,id,max:99},root);
  assert.deepEqual([...count(),st.job(id).collage.max],[2,13,30]);
  await st.saveTong({...base,id,own:false},root);
  assert.deepEqual(count(),[2,0]);
  await assert.rejects(st.saveTong({...base,id,style:'la'},root),e=>e.http===400);
});

test('bài cũ nâng độ nét từ Drive khi ảnh khớp, ảnh đã đổi thì dùng bản lưu', async t=>{
  const source=members().slice(0,1);
  const id=await st.saveTong({members:source,frames:1,acc:'ba'},root);
  await legacy(id);
  const {revision,...stored}=st.job(id).collage;
  assert.equal(revision,collage.REVISION);
  const folder=path.join(MEDIA,String(id));
  const file=path.join(folder,'tong-cu.jpg');
  await sharp(path.join(folder,stored.files[0])).resize(1080,1350).jpeg().toFile(file);
  stored.files=[path.basename(file)];
  x.prepare('UPDATE pjob SET collage=?,images=? WHERE id=?').run(JSON.stringify(stored),JSON.stringify(stored.files),id);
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
  const id=await st.saveTong({acc:'ba',members:[{itemId:'it1',photos:[rel]}],frames:1,own:false},root);
  assert.deepEqual(sources[0][0],[path.join(root,rel)]);
  assert.equal(sources[0][1].scale??1,1);
  assert.equal(sources[0][1].lossless,true);
  const job=st.job(id), frame=path.join(MEDIA,String(id),job.images[0]);
  const {format,width,height}=await sharp(frame).metadata();
  assert.deepEqual([format,Math.max(width,height)],['png',2048]);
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
  assert.deepEqual([sent.format,sent.width,sent.height],['jpeg',width,height]);
  assert.ok(await contrast(imgs[0])>30,'ảnh gửi vẫn thấy sọc');
  assert.equal(fs.existsSync(path.join(process.env.LCR_DATA_DIR,'thumbs')),false,'lưu và đăng không dùng ảnh thu nhỏ');
});

test('Tên, ghi chú, ẩn giá và mẫu dòng: vào {ds}, sửa chữ không ghép lại ảnh',async()=>{
  const rows=()=>[{...members()[0],note:'Mới'},{...members()[2],label:'Ngọn thử',note:'{đẹp|lướt} 95%',showPrice:false}];
  const draft={acc:'ba',captions:{ba:'{ds}'},frames:1,members:rows()};
  const id=await st.saveTong(draft,root), j=st.job(id);
  assert.equal(st.dsLines(j,true),'1. Ngọn JF1 · 1m5 — Mới\n2. Ngọn thử — {đẹp|lướt} 95%');
  const lineTemplate='#{số} {tên}{\n   {ghi chú}}{\n   Giá: {giá mx}}', changed=rows();
  changed[0].note='Còn mới';
  await st.saveTong({...draft,id,members:changed,lineTemplate},root);
  const k=st.job(id);
  assert.deepEqual(k.images,j.images);
  assert.equal(k.collage.builtAt,j.collage.builtAt);
  assert.equal(st.dsLines(k,true),'#1 Ngọn JF1\n   Còn mới\n   Giá: 1m5\n#2 Ngọn thử\n   {đẹp|lướt} 95%');
  await st.saveTong({...draft,id,members:changed,frames:2},root);
  assert.equal(st.job(id).collage.lineTemplate,lineTemplate,'lưu không kèm mẫu dòng thì giữ mẫu cũ');
});

test('Chữ cấm, link, xuống dòng, giá gõ tay trong tên và ghi chú bị chặn',async()=>{
  for (const f of [{note:'VIDEO'},{label:'xem hình'},{note:'1m8'},{label:'2mx'},{note:'{nhẹ|đẹp'},{label:'a'.repeat(81)},{note:'x\ny'},{label:'www.test.com'}])
    await assert.rejects(st.saveTong({members:[{...members()[0],...f}]},root),{http:400});
  await assert.rejects(st.saveTong({members:members(),lineTemplate:'{số}. {tên} {khác}'},root),{http:400});
});

test('Sửa riêng từng dòng: giữ số và giá Kho, không ghép lại ảnh, chặn giá gõ tay và ô lạ, bán món thì dòng mất theo',async()=>{
  const draft={acc:'ba',captions:{ba:'{ds}'},frames:1,members:[members()[0],members()[2]]}, id=await st.saveTong(draft,root), built=st.job(id).collage.builtAt;
  const rows=[{...members()[0],showPrice:false,line:'{số}) JF1 {zin|đẹp}, {giá mx} nha'},members()[2]];
  await st.saveTong({...draft,id,members:rows},root);
  const j=st.job(id);
  assert.equal(j.collage.builtAt,built);
  assert.equal(st.dsLines(j,true),'1) JF1 {zin|đẹp}, 1m5 nha\n2. Ngọn JF3 · 2m5');
  for(const line of ['JF1 giá 1m5','{số}. {khác}','{số}. www.test.com','a'.repeat(401)])
    await assert.rejects(st.saveTong({...draft,id,members:[{...members()[0],line},members()[2]]},root),{http:400});
  await st.saveTong({...draft,id,members:[members()[2],rows[0]]},root);
  assert.equal(st.dsLines(st.job(id),true),'1. Ngọn JF3 · 2m5\n2) JF1 {zin|đẹp}, 1m5 nha');
  x.prepare("UPDATE items SET status='Đã bán' WHERE id='it3'").run();
  try {
    await st.rebuildTong(id,root);
    assert.equal(st.dsLines(st.job(id),true),'1) JF1 {zin|đẹp}, 1m5 nha');
  } finally { x.prepare("UPDATE items SET status='Còn hàng' WHERE id='it3'").run(); }
});

test('Dòng nháp để sửa: ra đúng chữ như mẫu, ẩn giá thì không có ô giá',()=>{
  const c=require('../public/tong-caption'), item={name:'Peri PS05',price:1500000};
  assert.equal(c.draft('',{note:'95%'},item),'{số}. Peri PS05 · {giá mx} — 95%');
  assert.equal(c.draft('',{showPrice:false},item),'{số}. Peri PS05');
  for(const [,template] of c.presets) {
    const m={n:3,label:'PS05',note:'ren {Uni|Radial}'};
    assert.equal(c.line(template,{...m,line:c.draft(template,m,item)},item),c.line(template,m,item));
    assert.equal(c.line(template,{...m,line:c.draft(template,m,item)},{...item,price:0}),c.line(template,m,{...item,price:0}));
  }
});

test('Mẫu theo loại hàng: loại lấy từ thư mục Drive rồi tới tên, lưu và bỏ caption mẫu, nhớ kiểu ảnh',()=>{
  const kit=require('../src/tong-kit');
  new (require('../src/drive').DriveLink)(db);
  x.prepare("INSERT INTO items (id,name,status,price) VALUES ('kit1','Peri PS05','Còn hàng',1),('kit2','Bao Uran 3x5','Còn hàng',1),('kit3','Lạ','Còn hàng',1)").run();
  x.prepare("INSERT INTO drivedirs(dir,name,cat) VALUES('Kho/2. Chuôi/PS05','PS05','chuoi')").run();
  x.prepare("INSERT INTO itemdir(itemId,dir) VALUES('kit1','Kho/2. Chuôi/PS05')").run();
  const {cats}=kit.read(db);
  assert.deepEqual([cats.kit1,cats.kit2,cats.kit3,cats.it1],['chuoi','bao',undefined,'ngon']);
  kit.save(db,st,{type:'bao',caption:' Bao đẹp\n{ds} '});
  kit.save(db,st,{look:{style:'chuluc',hero:'it1',edge:99,numbers:false,tint:'trang'}});
  assert.deepEqual(kit.read(db).captions,{bao:'Bao đẹp\n{ds}'});
  assert.deepEqual(kit.read(db).look,{style:'chuluc',own:true,tidy:true,max:12,numbers:false,edge:48,tint:'trang',tone:false});
  assert.deepEqual(kit.save(db,st,{type:'bao',caption:''}).captions,{});
  assert.throws(()=>kit.save(db,st,{type:'lạ',caption:'a'}),{http:400});
  x.prepare("DELETE FROM items WHERE id LIKE 'kit%'").run();
});

test('Tắt số, đổi viền, lưới trắng: lưu lại đúng và mặc định không làm bài cũ đổi dáng',async()=>{
  const draft={acc:'ba',captions:{ba:'{ds}'},frames:1,members:[members()[0],members()[2]]}, id=await st.saveTong(draft,root), first=st.job(id).collage;
  assert.deepEqual(Object.keys(first).filter(k=>['numbers','edge','tint'].includes(k)),[]);
  await st.saveTong({...draft,id,numbers:true,edge:12,tint:'be'},root);
  assert.equal(st.job(id).collage.builtAt,first.builtAt);
  await st.saveTong({...draft,id,numbers:false,edge:0,tint:'trang'},root);
  const now=st.job(id).collage;
  assert.deepEqual([now.numbers,now.edge,now.tint],[false,0,'trang']);
  await st.saveTong({...draft,id},root);
  assert.equal(st.job(id).collage.builtAt,now.builtAt);
});

test('Đồng bộ nền: bật, giữ màu gốc từng món thì ghép lại; bài cũ không tự bật; nhớ cả khi tắt',async()=>{
  const draft={acc:'ba',captions:{ba:'{ds}'},frames:1,members:[members()[0],members()[2]]}, id=await st.saveTong(draft,root), first=st.job(id).collage;
  assert.equal('tone' in first,false);
  await st.saveTong({...draft,id,tone:true},root);
  const on=st.job(id).collage;
  assert.equal(on.tone,true);
  assert.notDeepEqual(on.files,first.files);
  await st.saveTong({...draft,id,tone:true,members:[{...members()[0],keepTone:true},members()[2]]},root);
  const kept=st.job(id);
  assert.deepEqual([kept.members[0].keepTone,kept.collage.files[0]!==on.files[0]],[true,true]);
  const kit=require('../src/tong-kit');
  assert.equal(kit.save(db,st,{look:{style:'luoi',tone:false}}).look.tone,false);
  assert.equal(kit.save(db,st,{look:{style:'luoi',tone:true}}).look.tone,true);
});

test('Gợi ý chỉ lấy thông số công khai',async()=>{
  x.prepare('UPDATE items SET webSpec=? WHERE id=?').run(JSON.stringify({condition:95,conditionNote:'Ít dùng',joint:'Radial',tipMm:12.4,internal:'PRIVATE'}),'it1');
  assert.equal((await require('../src/tong').suggest(db,root,new URLSearchParams({itemId:'it1',acc:'ba'}))).note,'95% · Ít dùng · Radial · 12.4 mm');
});
