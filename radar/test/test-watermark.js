'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const sharp=require('sharp');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-logo-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const wm=require('../src/watermark');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
const sample=(width,height,background='#808080')=>sharp({create:{width,height,channels:3,background}});
const pixel=async(buf,x,y)=>(await sharp(buf).extract({left:x,top:y,width:1,height:1}).raw().toBuffer())[0];
const white=path.join(dir,'white.png');
test.before(async()=>{await sample(260,160,'#fff').png().toFile(white);});
test('9 vị trí trên ảnh ngang, dọc và vuông, giữ lề khi xê dịch',()=>{
  for(const [W,H] of [[1600,1200],[1200,1600],[1200,1200]]) for(const [i,pos] of wm.POSITIONS.entries()) {
    assert.deepEqual(wm.place(W,H,200,100,pos,4),{
      left:[48,(W-200)/2,W-248][i%3],top:[48,(H-100)/2,H-148][Math.floor(i/3)]});
    for(let seed=0;seed<50;seed++) {
      const {left,top}=wm.place(W,H,200,100,pos,3,seed);
      assert.ok(left>=36 && top>=36 && left+200<=W-36 && top+100<=H-36);
    }
  }
});
test('JPEG có logo ở góc đã chọn, vùng khác giữ màu, độ đậm theo alpha',async()=>{
  const input=await sample(800,600).png().toBuffer();
  const result=await wm.render(input,null,{pos:'br',logoFile:white,color:'light',opacity:.5});
  assert.ok(Math.abs((await pixel(result,740,540))-192)<5);
  assert.ok(Math.abs((await pixel(result,30,30))-128)<3);
  assert.equal((await sharp(result).metadata()).format,'jpeg');
  const small=await wm.render(await sample(299,900).png().toBuffer(),null,{logoFile:white,pos:'mc'});
  assert.equal(await pixel(small,149,450),128);
});
test('Orientation 6 xoay trước khi đặt logo, bỏ EXIF và thu nhỏ preview',async()=>{
  const input=await sample(1600,1200).jpeg().withMetadata({orientation:6}).toBuffer();
  const result=await wm.render(input,null,{pos:'br',logoFile:white,color:'light'},{maxSide:900});
  const m=await sharp(result).metadata();
  assert.deepEqual([m.width,m.height,m.orientation,m.exif],[675,900,undefined,undefined]);
  assert.ok(await pixel(result,600,820)>208);
  assert.equal(await pixel(result,30,30),128);
});
test('đo đúng vùng nền của logo và tạo hai phiên bản LC có nền trong',async()=>{
  const buf=await sample(800,500,'#fff').composite([{input:await sample(150,150,'#000').png().toBuffer(),left:0,top:0}]).png().toBuffer();
  const box={left:0,top:0,width:100,height:100};
  assert.equal(await wm.pickColor(buf,box),'light');
  assert.equal(await wm.pickColor(buf,{...box,left:500}),'dark');
  await wm.ensureLogos();
  for(const shade of ['light','dark']) {
    const logo=path.join(wm.DIR,'lc51-'+shade+'.png');
    assert.equal((await sharp(logo).metadata()).hasAlpha,true);
    assert.ok((await sharp(logo).stats()).channels[3].max>200);
  }
  assert.ok(await wm.render(buf,null,wm.resolve({on:true},{},'1.jpg',0)));
});
test('ưu tiên ảnh, bài, mặc định chung và phạm vi số ảnh',()=>{
  const g={on:true,pos:'br',apply:'firstN',n:2};
  const resolve=(mode,i=0,option='tl',cfg=g)=>wm.resolve(cfg,{wm:{mode,pos:'mc',images:{'a.png':option}}},'a.png',i);
  assert.equal(wm.resolve({}, {},'a.png',0),null);
  assert.equal(resolve('off'),null);
  assert.equal(wm.resolve(g,{},'clip.mp4',0),null);
  assert.equal(resolve('custom',0,'off'),null);
  assert.equal(resolve('custom',0,'tl',{on:false}).pos,'tl');
  assert.equal(resolve('inherit',0,'tl',{on:false}),null);
  assert.equal(resolve('custom',2),null);
  assert.equal(resolve('custom',1,'tl',{on:true,apply:'first'}),null);
  assert.equal(wm.resolve(g,{wm:{mode:'custom',pos:'mc'}},'b.png',0).pos,'mc');
  assert.equal(wm.resolve(g,{wm:{mode:'inherit',pos:'mc'}},'b.png',1).pos,'br');
  for(const item of [{sizePct:41},{marginPct:2},{opacity:.2},{n:31},{color:'bad'}])assert.throws(()=>wm.normal(item));
});

const {DB}=require('../src/db');
const {PostStore,AccountRunner}=require('../src/poster');
const fixture=require('./watermark-fixture');
const hash=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const group={gid:'1',name:'Mẫu',url:'about:blank'};
async function prepare(t,corrupt=false) {
  const db=new DB(':memory:');
  t.after(()=>db.db.close());
  const store=new PostStore(db);
  const id=store.saveJob({title:'Mẫu',captions:{ba:'Ảnh mẫu'},acc:'ba',active:false});
  const png=await sample(800,600).png().toBuffer();
  const buffers=[corrupt?Buffer.from('hỏng'):png,png];
  const images=store.addImages(id,buffers.map(buf=>({name:'anh.png',data:buf.toString('base64')})));
  const runner=new AccountRunner({store,db},{id:'ba',name:'Thử'});
  db.saveSettings({postWatermark:{...wm.DEFAULTS,on:true,jitter:false,color:'light'}});
  return {db,store,id,images,runner};
}

test('đăng thử dùng bản sao, dọn tạm, giữ SHA-256 ảnh gốc và chỉ xoá cấu hình ảnh đã bỏ',async t=>{
  const {store,id,images,runner}=await prepare(t);
  const before=store.job(id);
  store.setWatermark(id,{mode:'inherit',images:{[images[1]]:'off',[images[0]]:'bl'}});
  const j=store.job(id);
  assert.ok(j.updatedAt>before.updatedAt);
  const originals=store.imagePaths(j), sums=originals.map(hash);
  let tmp;
  const prep=runner.prepareImages.bind(runner);
  runner.prepareImages=async(...args)=>{
    const result=await prep(...args);
    tmp=result.tmp;
    assert.ok(tmp && path.dirname(result.imgs[0])===tmp);
    assert.notEqual(hash(result.imgs[0]),sums[0]);
    assert.equal(result.imgs[1],originals[1]);
    runner.stopFlag=true; // Dừng ngay trước khi mở nhóm, không kết nối Facebook.
    return result;
  };
  assert.equal((await runner.postOne(j,group,{dry:true})).status,'dung');
  assert.ok(tmp && !fs.existsSync(tmp));
  assert.deepEqual(originals.map(hash),sums);
  store.setImages(id,[images[1]]);
  assert.deepEqual(store.job(id).wm.images,{[images[1]]:'off'});
});

test('cắt trước, chèn sau, giữ đúng tên gốc cho góc riêng từng ảnh',async t=>{
  const {store,id,images,runner}=await prepare(t);
  store.setWatermark(id,{mode:'inherit',images:{[images[0]]:'tl',[images[1]]:'off'}});
  const cropped=await sample(760,570).jpeg().toBuffer();
  runner.ctx={newPage:async()=>({setContent:async()=>{},close:async()=>{},evaluate:async()=>
    'data:image/jpeg;base64,'+cropped.toString('base64')})};
  const {imgs,tmp}=await runner.prepareImages(store.job(id),'ba',{...store.settings(),imgVary:true});
  const meta=await sharp(imgs[0]).metadata();
  assert.deepEqual([meta.width,meta.height],[760,570]);
  const area=async(left,top)=>(await sharp(await sharp(imgs[0]).extract({left,top,width:130,height:130}).png().toBuffer()).stats()).channels[0].max;
  assert.ok(await area(0,0)>195);
  assert.ok(await area(630,440)<140);
  assert.deepEqual(fs.readFileSync(imgs[1]),cropped);
  fs.rmSync(tmp,{recursive:true,force:true});
});

test('API kiểm tra nguồn, giới hạn logo, bảo vệ đường dẫn, xem trước không ghi và lưu theo bài',async t=>{
  const {base,api,id,images}=await fixture(t);
  const get=async()=> (await api('watermark')).json();
  assert.deepEqual(await get(),{config:wm.DEFAULTS,logos:['lc51']});
  for(const route of ['watermark','watermark/logo','job/wm']) {
    for(const origin of ['',base+'99']) assert.equal((await api(route,{},origin)).status,403);
  }
  assert.equal((await api('job',{id,wm:{}},'')).status,403);
  assert.equal((await api('settings',{postWatermark:{}},'')).status,403);
  for(const cfg of [{opacity:.29},{logo:'custom',customFile:'../x'},{n:0},{sizePct:41}])
    assert.equal((await api('watermark',cfg)).status,400);
  for(const data of ['eHh4',Buffer.alloc(2097153).toString('base64'),(await sample(201,201).png().toBuffer()).toString('base64'),
      (await sample(199,202).ensureAlpha().png().toBuffer()).toString('base64')])
    assert.equal((await api('watermark/logo',{data})).status,400);
  const data=await sample(250,220).ensureAlpha(.7).webp().toBuffer();
  const {customFile}=await (await api('watermark/logo',{data:data.toString('base64')})).json();
  assert.match(customFile,/^custom-[a-f0-9]{8}\.png$/);
  assert.ok((await get()).logos.includes(customFile));
  const draft={global:{on:true,logo:'custom',customFile,color:'dark',pos:'tl'}};
  const preview=img=>api('watermark/preview?'+new URLSearchParams({job:id,img,cfg:JSON.stringify(draft)}));
  for(const img of ['../x','..\\x.jpg','x.jpg','/x.jpg']) assert.equal((await preview(img)).status,400);
  const res=await preview(images[0]);
  assert.equal(res.headers.get('content-type'),'image/jpeg');
  assert.equal(res.headers.get('cache-control'),'no-store');
  const buf=Buffer.from(await res.arrayBuffer());
  assert.equal((await sharp(buf).metadata()).width,900);
  assert.ok(await pixel(buf,70,70)<100);
  assert.equal((await get()).config.on,false);
  assert.equal((await api('watermark',draft.global)).status,200);
  assert.equal((await get()).config.customFile,customFile);
  assert.equal((await api('job/wm',{id,wm:{images:{'bad.png':'br'}}})).status,400);
  const setting={mode:'custom',required:true,images:{[images[0]]:'bl'}};
  assert.deepEqual((await (await api('job/wm',{id,wm:setting})).json()).wm,setting);
  assert.deepEqual((await (await api('state')).json()).jobs.find(j=>j.id===id).wm,setting);
});

test('ảnh lỗi có cảnh báo và dùng ảnh gốc, yêu cầu bắt buộc thì dừng và dọn tạm',async t=>{
  const {db,store,id,runner}=await prepare(t,true);
  const j=store.job(id), originals=store.imagePaths(j);
  const {imgs,tmp}=await runner.prepareImages(j,'ba',store.settings());
  assert.equal(imgs[0],originals[0]);
  assert.notEqual(imgs[1],originals[1]);
  assert.ok(db.logs().some(l=>l.level==='warn' && /ảnh 1/.test(l.msg)));
  fs.rmSync(tmp,{recursive:true,force:true});
  store.setWatermark(id,{mode:'custom',required:true});
  const result=await runner.postOne(store.job(id),group,{dry:true});
  assert.equal(result.status,'dung');
  assert.match(result.msg,/logo/);
  fs.unlinkSync(originals[0]);
  const missing=await runner.postOne(store.job(id),group,{dry:true});
  assert.equal(missing.status,'dung');
  assert.match(missing.msg,/Thiếu ảnh gốc/);
  assert.deepEqual(fs.readdirSync(path.join(dir,'post-tmp')),[]);
});

test('logo rõ có viền tương phản, giữ độ đậm cũ và kết xuất JPEG không giảm mẫu màu',async()=>{
  const old=wm.normal({on:true,opacity:.85,sizePct:18});
  assert.equal(old.crisp,true);
  assert.equal(old.opacity,.85);
  assert.equal(wm.resolve(old,{wm:{mode:'custom',crisp:false}},'anh.jpg',0).crisp,false);
  assert.throws(()=>wm.normal({crisp:'true'}));
  const image=await sample(1200,1000,'#808080').png().toBuffer();
  const render=crisp=>wm.render(image,null,{crisp,opacity:.98,sizePct:21,color:'light'});
  const plain=await render(false), clear=await render(true);
  assert.equal((await sharp(clear).metadata()).chromaSubsampling,'4:4:4');
  const localStats=async bytes=>(await sharp(await sharp(bytes).extract({left:930,top:805,width:250,height:180}).png().toBuffer()).stats()).channels[0];
  const a=await localStats(plain), b=await localStats(clear);
  assert.ok(b.min+30<a.min, 'viền tối bao quanh phần logo sáng');
  assert.ok(b.max>230);
  assert.equal(await pixel(clear,100,100),128);
});
