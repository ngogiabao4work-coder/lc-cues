'use strict';
const {spin,spinCount,capIssues}=require('./poster');
const P=require('./price-sync');
const wm=require('./watermark');
const collage=require('./collage');
const tong=require('./tong');
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const sharp=require('sharp');
const invalid=msg=>{throw Object.assign(Error(msg),{http:400});};
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);
function seededRandom(seed){
  let n=Math.imul((Number(seed)>>>0)^0x9e3779b9,0x85ebca6b)>>>0;
  return ()=>{ n=(Math.imul(1664525,n)+1013904223)>>>0;return n/4294967296; };
}
const exists=async file=>fs.stat(file).catch(()=>null);
async function safeFile(root,name){
  if(!root||typeof name!=='string'||!name||name.includes('\0')||!wm.validName(path.basename(name))||name.split(/[\\/]/).includes('..'))invalid('Ảnh phải thuộc Drive hoặc bài đang xem');
  try{
    const base=await fs.realpath(root), src=await fs.realpath(path.resolve(root,name));
    const rel=path.relative(base,src);
    if(!rel||rel.startsWith('..')||path.isAbsolute(rel)||!(await fs.stat(src)).isFile())invalid('Ảnh nằm ngoài thư mục');
    return src;
  }catch{invalid('Ảnh không thuộc thư mục cho phép hoặc không còn trên máy');}
}
async function directory(root,...names){
  await fs.mkdir(root,{recursive:true});
  let dir=await fs.realpath(root);
  for(const name of names){
    const next=path.join(dir,name);
    await fs.mkdir(next).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if((await fs.lstat(next)).isSymbolicLink()||await fs.realpath(next)!==next)invalid('Thư mục ảnh không hợp lệ');
    dir=next;
  }
  return dir;
}
function createPreview({store,mediaDir,dataDir,drive}){
  const pending=new Map();
  async function once(key,fn){
    if(!pending.has(key))pending.set(key,Promise.resolve().then(fn).finally(()=>pending.delete(key)));
    return pending.get(key);
  }
  const avatarFile=id=>path.join(dataDir,'fb-avatars',hash(id)+'.jpg');
  async function avatar(id,data){
    if(!store.settings().accs.some(a=>a.id===id))invalid('Chọn tài khoản');
    const file=avatarFile(id);
    if(data===undefined)return fs.readFile(file).catch(()=>null);
    if(data===null){await fs.rm(file,{force:true});return {ok:true};}
    if(typeof data!=='string'||data.length>2800000||!/^data:image\/(png|jpeg|webp);base64,/.test(data))invalid('Chọn ảnh PNG, JPEG hoặc WebP dưới 2 MB');
    const dest=await directory(dataDir,'fb-avatars');
    const bytes=Buffer.from(data.split(',')[1],'base64');
    const photo=await sharp(bytes,{limitInputPixels:32000000}).rotate().resize(160,160).jpeg().toBuffer().catch(()=>invalid('Không đọc được ảnh'));
    const tmp=path.join(dest,crypto.randomUUID()+'.tmp');
    await fs.writeFile(tmp,photo,{flag:'wx'});await fs.rename(tmp,file);
    return {ok:true};
  }
  async function realFrame(body) {
    const j = body.jobId ? store.job(Number(body.jobId)) : {images:[]};
    if (!j || (body.jobId && j.kind!=='tong')) invalid('Bài tổng không còn tồn tại.');
    if (!Array.isArray(body.members) || !body.members.length || body.members.length>24 ||
        body.members.some(m=>!Array.isArray(m?.photos) || !m.photos.length || m.photos.length>4))
      invalid('Chọn 1–24 món, mỗi món từ 1 đến 4 ảnh.');
    const {frames,mode,size}=tong.options(body,j.collage);
    const index=body.index??0;
    const cfg=store.settings().watermark,root=drive.root();
    const refs=body.members.flatMap((m,i)=>m.photos.map(rel=>({rel,n:i+1})));
    const files=await Promise.all(refs.map(r=>safeFile(root,r.rel)));
    const order=refs.map(r=>r.n);
    const id=String(j.id||0);
    const dir=await directory(mediaDir,id,'fbprev');
    const name=j.collage?.files?.[index]||'collage-'+index+'.png';
    const opts=wm.resolve(cfg,j,name,index);
    if (opts) opts.jitter=false;
    const signature=async()=>Promise.all(files.map(async f=>{
      const stat=await fs.stat(f);
      return [f,stat.size,stat.mtimeMs];
    }));
    const key=hash([id,await signature(),order,frames,size,mode,index,opts,collage.REVISION]);
    return once('real-'+key,async()=>{
      const dest=path.join(dir,'real-'+key+'.jpg');
      const cached=await exists(dest);
      if (!cached) {
        const [frame]=await collage.makeCollage(files,{frames,order,size,mode,only:index,lossless:true});
        const tmp=path.join(dir,crypto.randomUUID()+'.tmp');
        try {
          await wm.render(frame.buf,tmp,opts,{maxSide:wm.FB_SIDE});
          if (key!==hash([id,await signature(),order,frames,size,mode,index,opts,collage.REVISION]))
            invalid('Ảnh nguồn vừa thay đổi, mở lại bản đăng.');
          await fs.rename(tmp,dest);
        } finally { await fs.rm(tmp,{force:true}).catch(()=>{}); }
        for (const file of await fs.readdir(dir)) {
          if (!/^real-[a-f0-9]{32}\.jpg$/.test(file)) continue;
          const old=path.join(dir,file);
          if ((await exists(old))?.mtimeMs < Date.now()-86400000) await fs.unlink(old).catch(()=>{});
        }
      }
      const {width,height}=await sharp(dest).metadata();
      return {url:'/media/'+id+'/fbprev/'+path.basename(dest),width,height};
    });
  }

  async function imageList(j,b,settings,issues){
    const id=String(j.id||0), cfg=settings.watermark, root=drive.root();
    const names=b.images??j.images??[];
    if(!Array.isArray(names)||names.length>100)invalid('Danh sách ảnh không hợp lệ');
    const bundle=b.kind==='tong'&&Array.isArray(b.members);
    if(bundle&&names.length&&b.images)invalid('Dùng danh sách ảnh của từng món trong bài tổng');
    if (bundle) {
      if (!j.members.length || j.members.some(m=>!m.photos?.length)) return [];
      const options=tong.options(b,j.collage);
      const count=options.mode==='muc-luc'?1+j.members.length:
        Math.min(options.frames,j.members.reduce((n,m)=>n+m.photos.length,0));
      const urls=[];
      for (let i=0;i<count;i++) urls.push((await realFrame({...b,index:i})).url);
      return urls;
    }
    let inputs=[];
    {
      for(const name of names){
        const media=j.id&&j.images.includes(name);
        if(media&&!wm.validName(name))invalid('Tên ảnh không hợp lệ');
        if(!media&&(!b.images||typeof name!=='string'||!name.includes('/')&&!name.includes('\\')))invalid('Ảnh không thuộc bài');
        const file=media?await safeFile(mediaDir,path.join(id,name)):await safeFile(root,name);
        if(media&&path.dirname(file)!==path.join(await fs.realpath(mediaDir),id))invalid('Ảnh không thuộc bài');
        inputs.push({file,name:path.basename(file)});
      }
    }
    if(!inputs.length)return [];
    if(!bundle&&inputs.length>30){issues.push('Vượt giới hạn 30 ảnh, chỉ dùng 30 ảnh đầu');inputs=inputs.slice(0,30);}
    const dir=await directory(mediaDir,id,'fbprev');
    const urls=files=>files.map(f=>'/media/'+id+'/fbprev/'+path.basename(f));
    const sig=await Promise.all(inputs.map(async i=>{const f=await fs.stat(i.file);return [i.file,f.size,f.mtimeMs,i.n];}));
    const key=hash([id,sig,j.wm,cfg,collage.REVISION]);
    return once(key,async()=>{
      const marker=path.join(dir,key+'.json');
      const cached=await fs.readFile(marker,'utf8').then(JSON.parse).catch(()=>null);
      if(cached&&Array.isArray(cached)&&cached.every(f=>wm.validName(f))&&(await Promise.all(cached.map(f=>exists(path.join(dir,f))))).every(Boolean))return urls(cached);
      const tmp=await fs.mkdtemp(path.join(dir,'build-'));
      try{
        const out=[];
        for(const [i,input] of inputs.entries()){
          const result=key+'-'+i+'.jpg', target=path.join(dir,result);
          const opts=wm.resolve(cfg,j,input.name,i);
          if(opts)opts.jitter=false;
          const preview=path.join(tmp,result);
          try {
            await wm.render(input.file,preview,opts,{maxSide:600});
          } catch (error) {
            if(!opts || opts.required)throw error;
            issues.push('Không thể chèn logo lên ảnh '+(i+1)+', xem lại cài đặt logo.');
            await wm.render(input.file,preview,null,{maxSide:600});
          }
          await fs.rename(path.join(tmp,result),target);
          out.push(result);
        }
        await fs.writeFile(path.join(tmp,'index'),JSON.stringify(out));
        await fs.rename(path.join(tmp,'index'),marker);
        for(const f of await fs.readdir(dir)){
          if(!/^[a-f0-9]{32}(?:-\d+\.jpg|\.json)$/.test(f)||f.startsWith(key))continue;
          const stat=await exists(path.join(dir,f));
          if(stat&&(id!=='0'||Date.now()-stat.mtimeMs>3600000))await fs.unlink(path.join(dir,f)).catch(()=>{});
        }
        return urls(out);
      }finally{await fs.rm(tmp,{recursive:true,force:true});}
    });
  }
  async function preview(b){
    const settings=store.settings(),saved=b.jobId?store.job(Number(b.jobId)):null;
    if(b.jobId&&!saved)invalid('Bài đăng không còn tồn tại');
    const acc=settings.accs.find(a=>a.id===(b.acc||saved?.acc||settings.accs[0]?.id));
    if(!acc)invalid('Chọn tài khoản');
    const j={images:[],lists:[],groupMode:'auto',title:'',...saved};
    for(const k of ['title','itemId','groupMode','kind'])if(typeof b[k]==='string')j[k]=b[k];
    if(Array.isArray(b.lists))j.lists=b.lists;
    if(b.members!==undefined){
      if(!Array.isArray(b.members)||b.members.length>24)invalid('Bài tổng tối đa 24 món');
      j.members=tong.previewMembers(b.members);
      if (typeof b.lineTemplate==='string') j.collage={...j.collage,lineTemplate:b.lineTemplate};
    }
    if(b.wm)j.wm=wm.jobConfig(b.wm,j.images);
    if(b.extraPrices)j.extraPrices=P.extraPrices(b.extraPrices);
    if(Array.isArray(b.ignoredPrices))j.ignoredPrices=b.ignoredPrices;
    j.acc=acc.id;
    j.captions={...j.captions,...b.captions};
    if(typeof b.caption==='string')j.captions[acc.id]=b.caption;
    const ctx=store.priceContext(j), issues=[];
    const converted=P.convertText(j.captions[acc.id]||'',ctx);
    j.captions[acc.id]=converted.text;
    const filled=store.captionFor(j,acc.id), combos=spinCount(filled.text);
    const seed=b.seed==null?crypto.randomInt(0,4294967296):Number(b.seed)>>>0;
    const random=seededRandom(seed), text=spin(filled.text,random);
    if(!text.trim())issues.push('Chưa có caption cho tài khoản này');
    if(filled.missing)issues.push('Có ô giá chưa được điền');
    for(const item of converted.unsure)issues.push('Giá gõ tay '+item.text+' · '+item.why);
    issues.push(...capIssues(filled.text,settings.banned));
    if(/(?<![\p{L}\p{N}])(hình|video)(?![\p{L}\p{N}])/iu.test(text))issues.push('Caption có chữ “hình” hoặc “video”');
    if(combos<20)issues.push('Dưới 20 cách viết');
    const groups=store.groupsOf(j,settings).map(g=>({gid:String(g.gid),name:g.name,privacy:g.privacy||''}));
    if(b.gid&&!groups.some(g=>g.gid===String(b.gid))){
      const known=store.lists().flatMap(l=>l.groups).find(g=>String(g.gid)===String(b.gid));
      groups.push({gid:String(b.gid),name:known?.name||String(b.groupName||'Nhóm '+b.gid),privacy:known?.privacy||''});
    }
    const group=groups.find(g=>g.gid===String(b.gid))||groups[0];
    const comment=(action,override)=>{
      const custom=b[action+'Texts']??j[action+'Texts'];
      const templates=override||(Array.isArray(custom)&&custom.length?custom:settings[action+'Texts']);
      const main=action==='up'?ctx.up:ctx.main;
      return store.commentText({id:0,jobId:j.id||0,acc:acc.id},action,settings,P.exactLabel(main),templates,random,j);
    };
    const firstComment=comment('first'),upSamples=[comment('up'),comment('up',settings.upPriceTexts)];
    for(const [label,content] of [['Bình luận đầu',firstComment],['Câu up',upSamples[0]],['Up có giá',upSamples[1]]]){
      for(const item of P.convertText(content,ctx).unsure)issues.push(label+' · Giá gõ tay '+item.text+' · '+item.why);
    }
    const images=j.kind==='tong' && b.textOnly ? [] : await imageList(j,b,settings,issues);
    const photo=b.includeAvatar!==false && await exists(avatarFile(acc.id));
    return {text,seed,combos,groups,gid:group?.gid||'',groupName:group?.name||'Nhóm Facebook',groupPrivacy:group?.privacy||'public',
      accName:acc.name,avatar:photo?'/api/post/fb-avatar?acc='+encodeURIComponent(acc.id)+'&v='+photo.mtimeMs:'',
      images,firstComment,upSamples,issues:[...new Set(issues)],priceUsed:{main:ctx.main||null,up:ctx.up||null,extra:ctx.extra},title:j.title};
  }
  return {preview,avatar,realFrame};
}
module.exports={createPreview,seededRandom};
