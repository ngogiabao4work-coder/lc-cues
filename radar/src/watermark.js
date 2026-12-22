'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const {JPEG} = require('./collage');

const FB_SIDE = 2048;   // cạnh dài tối đa Facebook lưu ảnh
const DIR = path.join(require('./data-dir').resolveDataDir(), 'watermark');
const POSITIONS = ['tl','tc','tr','ml','mc','mr','bl','bc','br'];
const DEFAULTS = Object.freeze({on:false, logo:'lc51', customFile:'', color:'auto', pos:'br',
  sizePct:18, marginPct:4, opacity:0.95, crisp:true, apply:'all', n:3, jitter:true});
const CUSTOM = /^custom-[a-f0-9]{8}\.png$/;
const files = {light:'lc51-light.png',dark:'lc51-dark.png'};
const invalid = message => Object.assign(Error(message),{http:400});
const clamp = (num,min,max) => Math.min(max,Math.max(min,num));
function record(v) { return !!v && typeof v==='object' && !Array.isArray(v); }
function normal(input, job=false) {
  if (!record(input)) throw invalid('Cấu hình logo không hợp lệ');
  const out = job ? {mode:'inherit',images:{}} : {...DEFAULTS};
  const choice = (key,values) => {
    if (!Object.hasOwn(input,key)) return;
    if (!values.includes(input[key])) throw invalid('Lựa chọn logo không hợp lệ · '+key);
    out[key]=input[key];
  };
  function number(key,lo,hi,integer=false) {
    const value=input[key];
    if (value===undefined) return;
    if (!Number.isFinite(value) || value<lo || value>hi || (integer&&!Number.isInteger(value))) {
      throw invalid('Giá trị '+key+' phải từ '+lo+' đến '+hi);
    }
    out[key]=value;
  }
  choice('pos',POSITIONS);
  choice('color',['auto','light','dark']);
  choice('crisp',[true,false]);
  number('sizePct',6,40); number('opacity',0.3,1);
  if (job) {
    choice('mode',['inherit','off','custom']);
    choice('required',[true,false]);
    const images=input.images??{};
    if (!record(images) || Object.keys(images).length>30) throw invalid('Danh sách ảnh không hợp lệ');
    for (const [name,pos] of Object.entries(images)) {
      if (!validName(name) || ![...POSITIONS,'off'].includes(pos)) throw invalid('Tên ảnh hoặc vị trí không hợp lệ');
      out.images[name]=pos;
    }
  } else {
    choice('on',[true,false]); choice('jitter',[true,false]);
    choice('logo',['lc51','custom']); choice('apply',['all','first','firstN']);
    number('marginPct',3,15); number('n',1,30,true);
    if (input.customFile !== undefined && input.customFile !== '') {
      if (typeof input.customFile!=='string' || !CUSTOM.test(input.customFile)) throw invalid('Tên logo không hợp lệ');
      out.customFile=input.customFile;
    }
    if (out.logo==='custom' && !out.customFile) throw invalid('Hãy tải logo của em trước');
  }
  return out;
}
function validName(name) {
  return typeof name==='string' && name.length<=255 && !/[\\/:<>"|?*\x00-\x1f]/.test(name) &&
    /^[^.].*\.(?:jpe?g|png|webp|gif)$/i.test(name);
}
function jobConfig(input,names,prune=false) {
  const out=normal(input,true);
  for (const key of Object.keys(out.images)) {
    if (!names.includes(key)) {
      if (!prune) throw invalid('Ảnh không còn thuộc bài này');
      delete out.images[key];
    }
  }
  return out;
}
function resolve(globalCfg,job,imageName,index) {
  if (imageName && !validName(imageName)) return null;
  const g={...DEFAULTS,...globalCfg}, w=job?.wm||{}, custom=w.mode==='custom';
  const override=Object.hasOwn(w.images||{},imageName) ? w.images[imageName] : null;
  const tong=job?.collage, frame=tong?.files?.includes(imageName);
  // Khung đã có dải logo ở dưới, không chèn thêm lần nữa. Khung Lưới kín lưu từ 5.40 chưa có dải này.
  if (tong?.style && frame && (tong.style==='chuluc' || 'tidy' in tong)) return null;
  if (w.mode==='off' || override==='off' || (!g.on&&!custom) ||
      (g.apply==='first' && index!==0) || (g.apply==='firstN' && index>=g.n)) return null;
  const value=k=>custom ? w[k]??g[k] : g[k];
  const color=value('color');
  if (g.logo==='custom' && !CUSTOM.test(g.customFile)) throw invalid('Tên logo không hợp lệ');
  // Góc đã có số món thì logo sang góc bên kia. Ảnh riêng từ 5.42 đánh số ở dưới phải, bài lưu trước đó ở bên trái.
  let pos=override||value('pos');
  if (tong?.style && (frame || tong.details?.includes(imageName))) {
    const taken='tidy' in tong?'br':tong.style==='luoi'?'tl':'bl';
    if (pos===taken) pos=pos[0]+(pos[1]==='l'?'r':'l');
  }
  return {pos,sizePct:value('sizePct'),marginPct:g.marginPct,
    opacity:value('opacity'),crisp:value('crisp'),color,logoFile:g.logo==='custom' ? g.customFile : files[color]||'lc51',
    jitter:g.jitter,required:custom && w.required===true};
}

// Làm tròn lề lên để luôn giữ ít nhất 3% cạnh ngắn.
function place(W,H,logoW,logoH,pos='br',marginPct=4,jitterSeed) {
  const side=Math.min(W,H), margin=Math.ceil(side*clamp(marginPct,3,15)/100);
  const wiggle = (axis) => {
    if (jitterSeed==null || jitterSeed===false) return 0;
    const v=Math.sin((Number(jitterSeed)+axis+1)*78.233)*43758.5453;
    return Math.trunc((2*(v-Math.floor(v))-1)*0.01*side);
  };
  const coord=(space,point,axis)=>{
    const pad=Math.min(Math.floor(space/2),margin), min=Math.min(pad,Math.ceil(side*0.03));
    const start=point===0?pad:point===2?space-pad:Math.round(space/2);
    return clamp(start+wiggle(axis),min,space-min);
  };
  return {left:coord(W-logoW,'lcr'.indexOf(pos[1]),0),top:coord(H-logoH,'tmb'.indexOf(pos[0]),1)};
}

let initializing;
async function writeOnce(file,buf) {
  await fs.mkdir(DIR,{recursive:true});
  const target=path.join(DIR,file);
  const tmp=target+'.'+randomUUID()+'.tmp';
  try {
    await fs.writeFile(tmp,buf,{flag:'wx'});
    await fs.rename(tmp,target);
  } finally { await fs.rm(tmp,{force:true}).catch(()=>{}); }
}
const tone = shade => shade==='light' ? [250,245,231] : [20,20,20];
function ensureLogos() {
  if (!initializing) initializing=(async()=>{
    // SVG cũ chứa một PNG rộng 260 px. Dùng bản LC lớn hơn cho cả hai màu.
    const source=path.join(__dirname,'web/template/assets/img/mark-51-dark.webp');
    const {data,info}=await sharp(source).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    for (const [color,file] of Object.entries(files)) {
      const existing=await sharp(path.join(DIR,file)).metadata().catch(()=>null);
      if (existing?.width===info.width && existing.height===info.height && existing.hasAlpha) continue;
      const [r,g,b]=tone(color);
      for (let i=0;i<data.length;i+=4) {
        data[i]=r; data[i+1]=g; data[i+2]=b;
      }
      await writeOnce(file,await sharp(data,{raw:info}).png().toBuffer());
    }
  })().catch(err=>{initializing=null; throw err;});
  return initializing;
}
async function pickColor(img,box) {
  // stats() đo đầu vào, nên tạo vùng cắt thật trước khi lấy độ sáng.
  const frame=Buffer.isBuffer(img)||typeof img==='string' ? sharp(img) : img.clone();
  const {data,info}=await frame.extract(box).resize({width:64,height:64,fit:'inside',withoutEnlargement:true})
    .removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const {channels}=await sharp(data,{raw:info}).stats();
  const light=(0.2126*channels[0].mean+0.7152*channels[1].mean+0.0722*channels[2].mean)/255;
  return light<0.55?'light':'dark';
}

// Chỉ tạo đường viền tương phản ngoài nét logo. Dùng mặt nạ alpha để giữ lỗ
// trong chữ và màu ảnh, kể cả khi nền có cả vùng sáng lẫn vùng tối.
async function outline(logo, shade, opacity, side) {
  const {width,height}=logo.info;
  const radius=clamp(Math.round(side/740),1,4);
  const [r,g,b]=tone(shade==='light'?'dark':'light');
  const alpha=await sharp(logo.data,{raw:logo.info}).extractChannel('alpha').raw().toBuffer();
  // erode của libvips thu vùng đen trên mặt nạ, tức nới vùng trắng.
  const border=await sharp(alpha,{raw:{width,height,channels:1}})
    .erode(radius).toColourspace('b-w').raw().toBuffer();
  const data=Buffer.alloc(width*height*4);
  for (let i=0;i<border.length;i++) {
    data[i*4]=r; data[i*4+1]=g; data[i*4+2]=b;
    data[i*4+3]=Math.round(Math.max(0,border[i]-alpha[i])*.64*opacity);
  }
  return {input:data,raw:{width,height,channels:4}};
}

async function render(srcPath,outPath,opts,{maxSide}={}) {
  if (outPath && typeof srcPath==='string' && path.resolve(srcPath)===path.resolve(outPath)) throw invalid('Cần một bản sao ảnh riêng');
  const img=sharp(srcPath,{limitInputPixels:64000000}).rotate();
  const meta=await img.metadata();
  const small=Math.min(meta.width,meta.height)<300;
  if (maxSide) {
    img.resize({width:maxSide,height:maxSide,fit:'inside',withoutEnlargement:true,kernel:'lanczos3'});
    // v5.38.0: thu nhỏ mạnh (ảnh điện thoại 4000–6000 px → 2048) làm mềm nét → làm sắc nhẹ lại
    if (Math.max(meta.width||0,meta.height||0)>maxSide*1.3) img.sharpen({sigma:0.6});
  }
  const {data,info}=await img.flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const base=sharp(data,{raw:info}), {width:W,height:H}=info;
  if (opts && !small) {
    const {logoFile='lc51',color='auto',pos='br',marginPct=4,opacity=DEFAULTS.opacity,
      sizePct=18,jitter=false,crisp=DEFAULTS.crisp}=opts;
    const builtin=logoFile==='lc51'||Object.values(files).includes(logoFile);
    if (builtin) await ensureLogos();
    const source=builtin ? path.join(DIR,files.dark) : CUSTOM.test(logoFile) ? path.join(DIR,logoFile) : logoFile;
    const side=Math.min(W,H);
    const width=Math.max(1,Math.min(Math.floor(side*.45),Math.round(side*sizePct/100*(jitter ? .95+Math.random()*.10 : 1))));
    const logo=await sharp(source).resize({width,height:Math.max(1,Math.floor(side*.45)),fit:'inside',kernel:'lanczos3'})
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const position=place(W,H,logo.info.width,logo.info.height,pos,marginPct,jitter?Math.random():null);
    const shade=color==='auto'
      ? await pickColor(base,{...position,width:logo.info.width,height:logo.info.height}) : color;
    const monochrome=builtin || CUSTOM.test(logoFile);
    const [r,g,b]=tone(shade);
    const layers=[];
    if (crisp) layers.push({...await outline(logo,shade,opacity,side),...position});
    for (let i=0;i<logo.data.length;i+=4) {
      if (monochrome) {logo.data[i]=r; logo.data[i+1]=g; logo.data[i+2]=b;}
      const alpha=logo.data[i+3];
      const edge=crisp && builtin ? clamp((alpha-128)*1.35+128,0,255) : alpha;
      logo.data[i+3]=Math.round(edge*opacity);
    }
    layers.push({input:logo.data,raw:logo.info,...position});
    base.composite(layers);
  }
  const output=base.jpeg(JPEG);
  if (!outPath) return output.toBuffer();
  await output.toFile(outPath);
  return outPath;
}
async function apply(paths,job,cfg,tmpDir,{names=job.images||[], warn=()=>{},frames}={}) {
  const result=[];
  for (const [i,file] of paths.entries()) {
    const name=names[i]||path.basename(file);
    const options=resolve(cfg,job,name,i);
    const exportFrame=frames?.has(name) && path.extname(file)==='.png';
    if (!options && !exportFrame) {result.push(file);continue;}
    try {
      const info=await sharp(file,{limitInputPixels:64000000}).metadata();
      if (Math.min(info.width,info.height)<300) {result.push(file);continue;}
      await fs.mkdir(tmpDir,{recursive:true});
      // v5.38.0: xuất đúng 2048 px cạnh dài – Facebook giữ tối đa 2048 px, ảnh lớn hơn bị Facebook tự thu nhỏ + nén lại nên mờ cả ảnh lẫn logo
      result.push(await render(file,path.join(tmpDir,'wm-'+i+'-'+randomUUID()+'.jpg'),options,{maxSide:FB_SIDE}));
    } catch {
      const msg=(!options?'Không xuất được JPEG cho khung ':'Không chèn được logo vào ảnh ')+(i+1)+' của bài #'+job.id;
      if (options?.required) throw Object.assign(Error(msg+' · đã dừng lượt'),{required:true});
      warn(msg+' · dùng ảnh chưa chèn logo');
      result.push(file);
    }
  }
  return result;
}
/* v5.38.0: ảnh gửi lên Facebook – lớn hơn 2048 px, quá nặng hoặc không phải JPEG thì xuất lại 2048 px; ảnh đã vừa thì giữ nguyên (tránh nén 2 lần) */
async function fbReady(paths,tmpDir) {
  const out=[];
  for (const [i,file] of paths.entries()) {
    try {
      const meta=await sharp(file,{limitInputPixels:64000000}).metadata();
      // Ảnh vừa qua apply() đã đúng cỡ và nén một lần. Nén lại cùng mức chỉ mất nét, không nhẹ đi.
      const exported=path.dirname(file)===tmpDir && path.basename(file).startsWith('wm-');
      const big=Math.max(meta.width||0,meta.height||0)>FB_SIDE, heavy=!exported && (meta.size||(await fs.stat(file)).size)>3*1024*1024;
      if (['jpeg','png'].includes(meta.format) && !big && !heavy && !(meta.orientation>1)) { out.push(file); continue; }
      await fs.mkdir(tmpDir,{recursive:true});
      out.push(await render(file,path.join(tmpDir,'fb-'+i+'-'+randomUUID()+'.jpg'),null,{maxSide:FB_SIDE}));
    } catch { out.push(file); }
  }
  return out;
}
async function needsFb(paths) {
  for (const file of paths) {
    try {
      const meta=await sharp(file,{limitInputPixels:64000000}).metadata();
      if (!['jpeg','png'].includes(meta.format) || Math.max(meta.width||0,meta.height||0)>FB_SIDE || meta.orientation>1 || (await fs.stat(file)).size>3*1024*1024) return true;
    } catch { }
  }
  return false;
}
async function upload(value) {
  if (typeof value!=='string') throw invalid('Chọn logo PNG hoặc WebP');
  const base64=value.replace(/^data:image\/(?:png|webp);base64,/i,'');
  if (!base64 || base64.length>2796204 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw invalid('Dùng PNG hoặc WebP tối đa 2 MB');
  const bytes=Buffer.from(base64,'base64');
  if (bytes.length>2*1024*1024 || !bytes.length) throw invalid('Dung lượng tối đa 2 MB');
  let png;
  try {
    const image=sharp(bytes,{limitInputPixels:16000000,failOn:'error'});
    const meta=await image.metadata();
    if (!['png','webp'].includes(meta.format) || (meta.pages||1)>1) throw invalid('Chọn ảnh tĩnh PNG hoặc WebP');
    if (Math.min(meta.width,meta.height)<200) throw invalid('Cả hai cạnh logo phải từ 200 px');
    if (!meta.hasAlpha) throw invalid('Logo thiếu kênh trong suốt, nên dùng PNG nền trong');
    png=await image.rotate().resize(1600,1600,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
    const alpha=(await sharp(png).ensureAlpha().stats()).channels.at(-1);
    if (alpha.max===0) throw invalid('Logo hoàn toàn trong suốt');
  } catch (e) {
    if (e.http) throw e;
    throw invalid('Không đọc được logo. Hãy chọn PNG hoặc WebP hợp lệ.');
  }
  const file='custom-'+createHash('sha256').update(png).digest('hex').slice(0,8)+'.png';
  await writeOnce(file,png);
  return file;
}
async function available() {
  await ensureLogos();
  const files=await fs.readdir(DIR,{withFileTypes:true});
  return ['lc51',...files.filter(f=>f.isFile()&&CUSTOM.test(f.name)).map(f=>f.name).sort()];
}
function validated(input) {
  const cfg=normal(input);
  if (cfg.customFile && !require('node:fs').existsSync(path.join(DIR,cfg.customFile))) {
    throw invalid('Không tìm thấy logo đã tải, hãy chọn lại tệp');
  }
  return cfg;
}
async function preview(store,mediaDir,query) {
  const id=Number(query.get('job')), name=query.get('img');
  const job=Number.isSafeInteger(id) && id>0 && store.job(id);
  if (!job || !validName(name) || !job.images.includes(name)) throw invalid('Chọn ảnh thuộc bài đăng');
  let draft={};
  try { draft=JSON.parse(query.get('cfg')||'{}'); } catch { throw invalid('Cấu hình xem trước không hợp lệ'); }
  if (!record(draft)) throw invalid('Cấu hình xem trước không hợp lệ');
  const global=store.settings().watermark;
  const options=normal({...global,...(draft.global || (draft.mode || draft.wm ? {} : draft))});
  if (draft.wm) job.wm=jobConfig(draft.wm,job.images);
  else if (draft.mode) job.wm=jobConfig(draft,job.images);
  else if (draft.global || Object.hasOwn(draft,'on')) job.wm={mode:'inherit'};
  const opts=resolve(options,job,name,job.images.indexOf(name));
  if (opts) opts.jitter=false;
  try {
    const root=await fs.realpath(mediaDir);
    const file=await fs.realpath(path.join(root,String(id),name));
    if (path.dirname(file)!==path.join(root,String(id))) throw invalid('Ảnh nằm ngoài thư mục bài');
    return await render(file,null,opts,{maxSide:900});
  } catch { throw invalid('Không thể xem trước ảnh. Kiểm tra ảnh và logo đã chọn.'); }
}
module.exports={FB_SIDE,fbReady,needsFb,DIR,DEFAULTS,POSITIONS,validName,normal,jobConfig,ensureLogos,resolve,place,pickColor,render,apply,
  validated,upload,available,preview};
