'use strict';
const caption = require('../public/tong-caption');
const prices = require('./price-sync');

function invalid(message) {
  throw Object.assign(Error(message),{http:400});
}

function options(body,previous={}) {
  const mode = body.mode ?? previous.mode ?? 'khung';
  const size = body.size ?? previous.size ?? '4x5';
  const limit = Number(body.limit ?? previous.limit ?? 12);
  if (!['khung','muc-luc'].includes(mode) || !['4x5','vuong'].includes(size)) invalid('Chọn lại chế độ và tỉ lệ ảnh.');
  if (!Number.isInteger(limit) || limit<2 || limit>30) invalid('Giới hạn cần từ 2 đến 30 ảnh.');
  if (mode==='muc-luc' && body.members.length+1>limit)
    invalid('Mục lục và '+body.members.length+' món vượt giới hạn '+limit+' ảnh. Tăng giới hạn hoặc chọn khung ghép.');
  const frames = mode==='muc-luc' ? 1 : Math.max(1,Math.min(4,Math.round(Number(body.frames ?? previous.frames))||1));
  const lineTemplate = body.lineTemplate ?? previous.lineTemplate ?? caption.standard;
  const error = caption.check(lineTemplate);
  if (error) invalid(error);
  return {mode,size,limit,frames,lineTemplate};
}

function fields(raw,n,issues) {
  const result = {};
  for (const [field,label,length] of [['label','Tên',80],['note','Ghi chú',300]]) {
    const value = String(raw[field]??'').trim();
    if (!value) continue;
    const message = label+' món '+n+' ';
    if (Array.from(value).length>length || /[\r\n]/.test(value))
      invalid(message+'tối đa '+length+' ký tự trên một dòng.');
    const errors = issues(value);
    if (errors.length) invalid(message+errors.join(', '));
    if (prices.textHasPrice(value) || prices.hasPriceSlot(value))
      invalid(message+'có giá gõ tay hoặc ô giá. Dùng ô giá trong mẫu dòng để theo giá Kho.');
    result[field]=value;
  }
  if (raw.showPrice===false) result.showPrice=false;
  return result;
}

function previewMembers(members) {
  return members.slice(0,24).map((m,i)=>({
    n:i+1,itemId:String(m.itemId),photos:m.photos||[],
    label:String(m.label||'').trim(),note:String(m.note||'').trim(),showPrice:m.showPrice!==false
  }));
}

async function signature(files,order,{frames,size,mode},legacy=false) {
  const fs=require('node:fs/promises');
  const stats=await Promise.all(files.map(file=>fs.stat(file)));
  const hash=require('node:crypto').createHash('sha1');
  // Trước bản 3 chữ ký chỉ có số khung, đường dẫn, mốc sửa và số thứ tự.
  hash.update(legacy ? String(frames) : JSON.stringify([frames,size,mode]));
  for (const [i,file] of files.entries()) {
    const stat=stats[i];
    hash.update(file+':'+stat.mtimeMs+(legacy?'':':'+stat.size));
  }
  return (legacy?'':'v3:')+hash.digest('hex').slice(0,16)+':'+order.join(',');
}

function previousFile(job,mode,members,index) {
  if (!job?.collage?.files) return;
  if (index===0) return job.collage.files[0];
  const wasIndex=job.collage.mode==='muc-luc';
  if (mode!=='muc-luc') return wasIndex ? undefined : job.collage.files[index];
  if (!wasIndex) return;
  const itemId=members[index-1]?.itemId;
  const old=job.members.findIndex(m=>m.itemId===itemId);
  if (old>=0) return job.collage.files[old+1];
}

module.exports={signature,previousFile,options,fields,previewMembers};
