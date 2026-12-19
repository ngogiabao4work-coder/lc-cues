'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=data=>createHash('sha256').update(data).digest('hex');
const limit=16*1024*1024;

// Nhận dạng ảnh gốc đầu tiên. Không lưu bản sao và không đọc lại ảnh cho từng lần mở danh sách.
async function describe(files) {
  if(!files?.length)return '{"n":0}';
  try{
    const file=files[0],st=await fs.promises.stat(file);
    if(!st.isFile()||st.size>limit)return '';
    const hash=createHash('sha256');
    for await(const chunk of fs.createReadStream(file,{signal:AbortSignal.timeout(900)}))hash.update(chunk);
    return JSON.stringify({n:files.length,file:path.basename(file),id:hash.digest('hex')});
  }catch{return '';}
}
async function preview(x,root,id){
  if(!Number.isSafeInteger(id)||id<=0)return;
  const p=x.prepare('SELECT jobId,coverInfo FROM ppost WHERE id=?').get(id);
  if(!Number.isSafeInteger(p?.jobId)||!p.coverInfo)return;
  try {
    const meta=JSON.parse(p.coverInfo);
    if(!meta.id||!meta.file||/[\\/:]/.test(meta.file)||!meta.file.match(/\.(?:png|jpe?g|gif|webp)$/i))return;
    const file=path.join(root,String(p.jobId),meta.file);
    const st=await fs.promises.lstat(file);
    if(!st.isFile()||st.size>limit)return;
    const bytes=await fs.promises.readFile(file);
    if(digest(bytes)!==meta.id)return;
    return await require('sharp')(bytes,{limitInputPixels:45000000}).rotate().resize(124,124,{fit:'inside'}).jpeg().toBuffer();
  }catch{return;}
}
module.exports={describe,preview};
