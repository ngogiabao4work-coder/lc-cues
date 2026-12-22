'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-frame-'));
process.env.LCR_DATA_DIR=temp;
const {DB}=require('../src/db');
const {PostStore,spin}=require('../src/poster');
const {createPreview,seededRandom}=require('../src/fb-preview');
const {layout,overflow,cut,late}=require('../public/fb-frame');
const calib=require('../public/fb-frame-calib');
const sharp=require('sharp');
const collage=require('../src/collage');
sharp.cache(false);
const db=new DB(':memory:'),store=new PostStore(db),mediaDir=path.join(temp,'media'),root=path.join(temp,'drive');
fs.mkdirSync(root);
const service=createPreview({store,dataDir:temp,mediaDir,drive:{root:()=>root}});
const s=store.settings(), acc=s.accs[0].id, other=s.accs[1].id;
const id=store.saveJob({kind:'kygui',title:'Mẫu',price:7500000,extraPrices:[{key:'chuôi',price:'5m2'}],acc,captions:{[acc]:'{Mẫu|Gậy} {giá} · {giá chuôi mx}',[other]:'Còn {giá mx} video'},firstTexts:['Giá {giá chuôi}'],active:false});
test.after(()=>{db.db.close();fs.rmSync(temp,{recursive:true,force:true});});
test('cùng seed cho cùng caption thật, chuyển tài khoản và điền cả bình luận',async()=>{
  const input={jobId:id,acc,seed:672};
  const original=store.job(id);
  const count=()=>db.db.prepare('SELECT (SELECT COUNT(*) FROM prun) runs,(SELECT COUNT(*) FROM ppost) posts,(SELECT COUNT(*) FROM pact) comments').get();
  const before=count();
  const r=await service.preview(input),j=store.job(id);
  assert.equal(r.text,spin(store.captionFor(j,acc).text,seededRandom(input.seed)));
  assert.equal(r.firstComment,'Giá 5m2');
  assert.equal(r.upSamples.length,2);
  assert.deepEqual(await service.preview(input),r);
  const b=await service.preview({...input,acc:other,firstTexts:['Bản khác {giá}']});
  assert.notEqual(r.accName,b.accName);assert.notEqual(r.text,b.text);
  assert.equal(b.firstComment,'Bản khác 7m5');
  assert.deepEqual(store.job(id),original);
  assert.deepEqual(count(),before);
  assert.ok(b.issues.some(i=>i.includes('video')));
  assert.ok((await service.preview({...input,caption:'Còn 3m5 {giá lạ}'})).issues.some(i=>i.includes('3m5')));
});
test('giữ ảnh trong Drive và media, dùng cache 600px và loại ảnh cũ',async()=>{
  const outside=path.join(temp,'ngoai.jpg'), folder=path.join(root,'Kho');
  fs.mkdirSync(folder);const f=path.join(folder,'a.jpg');
  const img=color=>sharp({create:{width:680,height:720,channels:3,background:color}}).jpeg().toFile(f);
  await img('red');fs.copyFileSync(f,outside);
  for(const images of [[outside],['../ngoai.jpg'],['https://example.org/a.jpg'],['Kho/../../ngoai.jpg']])
    await assert.rejects(service.preview({jobId:id,acc,images}),e=>e.http===400);
  const input={jobId:id,acc,images:['Kho/a.jpg']};
  const a=await service.preview(input),full=url=>path.join(temp,url);
  assert.equal((await sharp(full(a.images[0])).metadata()).height,600);
  assert.deepEqual((await service.preview(input)).images,a.images);
  await img('blue');
  const b=await service.preview(input);assert.notDeepEqual(b.images,a.images);
  assert.equal(fs.existsSync(full(a.images[0])),false);
  const data='data:image/jpeg;base64,'+fs.readFileSync(outside).toString('base64');
  await service.avatar(acc,data);
  assert.match((await service.preview(input)).avatar,/fb-avatar/);
  assert.equal((await service.preview({...input,includeAvatar:false})).avatar,'');
  assert.equal((await sharp(await service.avatar(acc)).metadata()).height,160);
});
test('bố cục 1–10 ảnh và mốc Xem thêm khi đã đo',()=>{
 const tall=[3,4],wide=[4,3],sq=[2,2];
 for(const [list,type] of [[[wide],'single'],[[wide,wide],'stack'],[[tall,tall],'pair'],[[wide,tall],'pair'],[[tall,wide,wide],'left3'],[[wide,tall,tall],'above3'],[[sq,sq,sq,sq],'square'],[[wide,tall,tall,sq],'above4'],[[tall,sq,sq,sq],'left4']])assert.equal(layout(list),type);
 for(const n of [5,7,10]){assert.equal(layout(Array(n).fill(sq)),'many');assert.equal(overflow(n),n-5);}
 const str='Một\nHai\nGiá 7m5';
 assert.equal(cut(str,calib.desktop).hidden,'');
 const c=cut(str,{...calib.desktop,seeMoreLines:2});assert.equal(c.visible,'Một\nHai');
 assert.deepEqual(late(c.hidden,''),['Giá nằm sau Xem thêm']);
 assert.equal(cut('A🎱 B',{...calib.desktop,seeMoreChars:2}).visible,'A🎱');
});

test('logo đúng cấu hình, ảnh gốc giữ nguyên, bài tổng dùng ảnh ghép và giá của từng món',async()=>{
  const folder=path.join(root,'Bo');fs.mkdirSync(folder);
  const f=path.join(folder,'x.jpg');
  await sharp({create:{width:810,height:700,channels:3,background:'#677878'}}).jpeg().toFile(f);
  const original=fs.readFileSync(f);
  const args={jobId:id,acc,images:['Bo/x.jpg']};
  const plain=await service.preview({...args,wm:{mode:'off'}});
  const a=fs.readFileSync(path.join(temp,plain.images[0]));
  const marked=await service.preview({...args,wm:{mode:'custom',required:true,pos:'br'}});
  assert.notDeepEqual(a,fs.readFileSync(path.join(temp,marked.images[0])));
  assert.deepEqual(original,fs.readFileSync(f));
  db.upsertItems([{id:'test-member',name:'Ngọn mẫu',status:'Còn hàng',price:2400000}]);
  const draft={acc,kind:'tong',caption:'Danh sách {ds chi tiết}',members:[{itemId:'test-member',photos:['Bo/x.jpg']}],frames:1};
  const result=await service.preview(draft);
  assert.match(result.text,/Ngọn mẫu · 2m4/);
  assert.equal(result.images.length,2,'một khung và một ảnh riêng');
  assert.equal((await service.preview({...draft,own:false})).images.length,1);
  await assert.rejects(service.preview({...draft,members:[{itemId:'test-member',photos:['../ngoai.jpg']}]}),e=>e.http===400);
});

test('xem khung đúng cỡ đăng: ghép từ ảnh gốc, cạnh dài 2048 px, trả tệp chứ không trả base64',async t=>{
  db.upsertItems([{id:'full-member',name:'Ngọn cỡ thật',status:'Còn hàng',price:2400000}]);
  await sharp({create:{width:2400,height:3000,channels:3,background:'#8a7040'}}).jpeg().toFile(path.join(root,'goc.jpg'));
  const members=[{itemId:'full-member',photos:['goc.jpg']}], sources=[], make=collage.makeCollage;
  t.mock.method(collage,'makeCollage',(files,options)=>{sources.push([files,options]);return make(files,options);});
  const {frames}=await service.bundleFrames({members,frames:1});
  assert.deepEqual(sources[0][0],[fs.realpathSync.native(path.join(root,'goc.jpg'))]);
  assert.equal(sources[0][1].scale??1,1);
  assert.match(frames[0].url,/^\/media\/0\/fbfull\/[a-f0-9]+-0\.jpg$/);
  assert.deepEqual(frames.map(f=>[f.width,f.height]),[[1640,2048],[1638,2048]]);
  await service.bundleFrames({members,frames:1});
  assert.equal(sources.length,1,'xem lại không phải ghép lại');
  const {sizes}=await service.bundleSizes({members});
  assert.equal(sizes.length,4);
  assert.ok(sizes[0].w>1500&&sizes[0].w<=1640);
  assert.deepEqual(await service.bundleSizes({members:[]}),{sizes:[]});
  for(const run of [service.bundleFrames,service.bundleSizes])
    await assert.rejects(run({members:[{itemId:'full-member',photos:['../ngoai.jpg']}],frames:1}),e=>e.http===400);
});
