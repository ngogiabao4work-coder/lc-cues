'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');
const sharp = require('sharp');
const {drivePhotoFile, postFolderPhotos} = require('./drive');
const widths = new Set([160,320,640,1280]);
const input = {limitInputPixels:64000000};
const day = 86400000;
const keyOf = (src,stat) => JSON.stringify([src,stat.size,stat.mtimeMs]);
const hashOf = (key,w) => createHash('sha1').update(key+'|'+w).digest('hex');

function limit(max) {
  const waiting = [];
  let active = 0;
  return async task => {
    if (active >= max) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try { return await task(); }
    finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  };
}

function createThumbs(dataDir) {
  const cache = path.join(dataDir, 'thumbs');
  const metadata = new Map(), pending = new Map();
  const inspect = limit(6), resize = limit(4), list = limit(4);
  const cacheDir = () => fs.mkdir(cache,{recursive:true});

  async function describe(root,dir,name) {
    const src = await drivePhotoFile(root,dir,name);
    if (!src) return null;
    const {size,mtimeMs} = await fs.stat(src);
    const key = keyOf(src,{size,mtimeMs});
    return {src,key,size,mtimeMs};
  }

  async function photo(folder, dir, name, warm) {
    // postFolderPhotos đã kiểm tra đường dẫn thật của thư mục và loại liên kết.
    const src=path.join(folder,name);
    const stat=await fs.lstat(src);
    if (!stat.isFile()) return null;
    const {size,mtimeMs}=stat, key=keyOf(src,stat);
    if (!metadata.has(key)) {
      if (metadata.size >= 4096) metadata.delete(metadata.keys().next().value);
      const meta = sharp(src,input).metadata().then(({width,height,orientation}) =>
        orientation >= 5 ? {w:height,h:width} : {w:width,h:height});
      metadata.set(key,meta.catch(error => { metadata.delete(key); throw error; }));
    }
    if (warm && pending.size<96) {
      const hash=hashOf(key,160);
      void thumbnail(src,hash,160).catch(()=>{});
    }
    const thumb = '/drive-thumb?' + new URLSearchParams({dir,f:name,w:160,v:mtimeMs,s:size});
    return {name,...await metadata.get(key),size,mtimeMs,thumb};
  }

  function folder(root,dir,selected=[]) {
    return list(()=>postFolderPhotos(root,dir,async (base,names)=>{
      const entries=await Promise.all(names.map(name=>
        inspect(()=>photo(base,dir,name,selected.includes(name))).catch(()=>null)));
      return entries.filter(Boolean);
    }));
  }

  async function batch(root,ids,dirOf,warm) {
    const keys = [...new Set(ids.split(',').filter(Boolean))];
    if (!keys.length || keys.length > 24) throw Object.assign(Error('Chọn 1–24 món.'),{http:400});
    let selected;
    try { selected=JSON.parse(warm); } catch { selected=null; }
    return Object.fromEntries(await Promise.all(keys.map(async (id,i)=>{
      const names=Array.isArray(selected?.[i]) ? selected[i].slice(0,4) : [];
      return [id,await folder(root,dirOf(id),names)];
    })));
  }

  async function persist(dest,data) {
    await cacheDir();
    const tmp = dest + '.' + randomUUID() + '.tmp';
    try {
      await fs.writeFile(tmp,data,{flag:'wx'});
      await fs.rename(tmp,dest);
    } catch (e) {
      await fs.rm(tmp,{force:true}).catch(()=>{});
      throw e;
    }
    return data;
  }

  // Tận dụng ô vừa ghép khi chưa có thumb. Chỉ dùng ô đủ lớn, không đọc lại ảnh gốc.
  async function seed(src,stat,raw,info) {
    if (Math.max(info.width,info.height)<160) return;
    const key=keyOf(await fs.realpath(src),stat);
    const hash=hashOf(key,160), dest=path.join(cache,hash+'.jpg');
    if (pending.has(hash) || await fs.stat(dest).catch(()=>null)) return;
    const data=await sharp(raw,{raw:info}).resize(160,160,{fit:'inside',withoutEnlargement:true})
      .jpeg({quality:80,mozjpeg:true}).toBuffer();
    await persist(dest,data);
  }

  async function load(src, dest, w) {
    const hit = await fs.stat(dest).catch(()=>null);
    if (hit) {
      if (Date.now()-hit.mtimeMs > day) await fs.utimes(dest,new Date(),new Date()).catch(()=>{});
      return fs.readFile(dest);
    }
    return resize(async () => {
      const data = await sharp(src,input).rotate()
        .resize(w,w,{fit:'inside',withoutEnlargement:true,fastShrinkOnLoad:true})
        .jpeg({quality:80,mozjpeg:true}).toBuffer();
      return persist(dest,data);
    });
  }

  function thumbnail(src,hash,w) {
    if (!pending.has(hash)) {
      const dest=path.join(cache,hash+'.jpg');
      pending.set(hash,load(src,dest,w).finally(()=>pending.delete(hash)));
    }
    return pending.get(hash);
  }

  async function get(root, params, match) {
    const w = Number(params.get('w'));
    if (!widths.has(w)) return {status:400};
    const info = await describe(root,params.get('dir')||'',params.get('f')||'');
    if (!info) return {status:404};
    const hash = hashOf(info.key,w);
    const versioned = params.get('v') === String(info.mtimeMs)
      && (!params.has('s') || params.get('s') === String(info.size));
    const headers = {
      ETag:'"'+hash+'"',
      'Cache-Control':versioned ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      'Cross-Origin-Resource-Policy':'same-origin'
    };
    if (match === headers.ETag) return {status:304,headers};
    return {status:200,headers,body:await thumbnail(info.src,hash,w)};
  }

  async function clean() {
    const cutoff = Date.now()-30*day;
    for (const name of await fs.readdir(cache).catch(()=>[])) {
      if (!/^[a-f0-9]{40}\.jpg(?:\.[a-f0-9-]+\.tmp)?$/.test(name)) continue;
      const file = path.join(cache,name);
      const stat = await fs.lstat(file).catch(()=>null);
      if (stat?.isFile() && stat.mtimeMs < cutoff) await fs.unlink(file).catch(()=>{});
    }
  }
  return {get,folder,batch,clean,seed};
}

module.exports = {createThumbs};
