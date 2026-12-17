'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');

const DIR = path.resolve(process.env.LCR_DATA_DIR || path.join(__dirname,'..','data'), 'watermark');
const POSITIONS = ['tl','tc','tr','ml','mc','mr','bl','bc','br'];
const DEFAULTS = Object.freeze({on:false, logo:'lc51', customFile:'', color:'auto', pos:'br',
  sizePct:18, marginPct:4, opacity:0.85, apply:'all', n:3, jitter:true});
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
  if (w.mode==='off' || override==='off' || (!g.on&&!custom) ||
      (g.apply==='first' && index!==0) || (g.apply==='firstN' && index>=g.n)) return null;
  const value=k=>custom ? w[k]??g[k] : g[k];
  const color=value('color');
  if (g.logo==='custom' && !CUSTOM.test(g.customFile)) throw invalid('Tên logo không hợp lệ');
  return {pos:override||value('pos'),sizePct:value('sizePct'),marginPct:g.marginPct,
    opacity:value('opacity'),color,logoFile:g.logo==='custom' ? g.customFile : files[color]||'lc51',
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
function ensureLogos() {
  if (!initializing) initializing=(async()=>{
    for (const [color,source] of Object.entries({light:'../public/logo-lc.svg',dark:'web/template/assets/img/mark-51-dark.webp'})) {
      const file=files[color];
      if (await fs.stat(path.join(DIR,file)).then(s=>s.isFile()&&s.size>0,()=>false)) continue;
      const buffer=await sharp(path.join(__dirname,source)).resize({width:520}).png().toBuffer();
      await writeOnce(file,buffer);
    }
  })().catch(err=>{initializing=null; throw err;});
  return initializing;
}
async function pickColor(img,box) {
  // stats() đo đầu vào, nên tạo vùng cắt thật trước khi lấy độ sáng.
  const frame=Buffer.isBuffer(img)||typeof img==='string' ? sharp(img) : img.clone();
  const {data,info}=await frame.extract(box).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const {channels}=await sharp(data,{raw:info}).stats();
  const light=(0.2126*channels[0].mean+0.7152*channels[1].mean+0.0722*channels[2].mean)/255;
  return light<0.55?'light':'dark';
}

async function render(srcPath,outPath,opts,{maxSide}={}) {
  if (outPath && typeof srcPath==='string' && path.resolve(srcPath)===path.resolve(outPath)) throw invalid('Cần một bản sao ảnh riêng');
  const img=sharp(srcPath,{limitInputPixels:64000000}).rotate();
  const meta=await img.metadata();
  const small=Math.min(meta.width,meta.height)<300;
  if (maxSide) img.resize({width:maxSide,height:maxSide,fit:'inside',withoutEnlargement:true});
  const {data,info}=await img.flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const base=sharp(data,{raw:info}), {width:W,height:H}=info;
  if (opts && !small) {
    const {logoFile='lc51',color='auto',pos='br',marginPct=4,opacity=.85,sizePct=18,jitter=false}=opts;
    const builtin=logoFile==='lc51'||Object.values(files).includes(logoFile);
    if (builtin) await ensureLogos();
    const source=key=>builtin ? path.join(DIR,files[key]) : CUSTOM.test(logoFile) ? path.join(DIR,logoFile) : logoFile;
    const side=Math.min(W,H);
    const width=Math.max(1,Math.min(Math.floor(side*.45),Math.round(side*sizePct/100*(jitter ? .95+Math.random()*.10 : 1))));
    const read=shade=>sharp(source(shade)).resize({width,height:Math.max(1,Math.floor(side*.45)),fit:'inside'})
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
    let shade=color==='auto'?'dark':color;
    let logo=await read(shade);
    const seed=jitter?Math.random():null;
    const position=()=>place(W,H,logo.info.width,logo.info.height,pos,marginPct,seed);
    if (color==='auto') {
      shade=await pickColor(base,{...position(),width:logo.info.width,height:logo.info.height});
      if (builtin && shade==='light') logo=await read(shade);
    }
    const custom=CUSTOM.test(logoFile), tone=shade==='light'?[245,239,220]:[20,20,20];
    for (let i=0;i<logo.data.length;i+=4) {
      if (custom) {logo.data[i]=tone[0]; logo.data[i+1]=tone[1]; logo.data[i+2]=tone[2];}
      logo.data[i+3]=Math.round(logo.data[i+3]*opacity);
    }
    base.composite([{input:logo.data,raw:logo.info,...position()}]);
  }
  const output=base.jpeg({quality:90,mozjpeg:true});
  if (!outPath) return output.toBuffer();
  await output.toFile(outPath);
  return outPath;
}
async function apply(paths,job,cfg,tmpDir,{names=job.images||[], warn=()=>{}}={}) {
  const result=[];
  for (const [i,file] of paths.entries()) {
    const options=resolve(cfg,job,names[i]||path.basename(file),i);
    if (!options) {result.push(file);continue;}
    try {
      const info=await sharp(file,{limitInputPixels:64000000}).metadata();
      if (Math.min(info.width,info.height)<300) {result.push(file);continue;}
      await fs.mkdir(tmpDir,{recursive:true});
      result.push(await render(file,path.join(tmpDir,'wm-'+i+'-'+randomUUID()+'.jpg'),options));
    } catch {
      const msg='Không chèn được logo vào ảnh '+(i+1)+' của bài #'+job.id;
      if (options.required) throw Object.assign(Error(msg+' · đã dừng lượt'),{required:true});
      warn(msg+' · dùng ảnh chưa chèn logo');
      result.push(file);
    }
  }
  return result;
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
module.exports={DIR,DEFAULTS,POSITIONS,validName,normal,jobConfig,ensureLogos,resolve,place,pickColor,render,apply,
  validated,upload,available,preview};
