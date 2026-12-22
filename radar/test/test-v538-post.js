'use strict';
// v5.38.0: ảnh gửi Facebook đúng 2048 px cạnh dài, ảnh vừa thì giữ nguyên
const assert=require('node:assert/strict'),{test}=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lc-v538-'));
const sharp=require('sharp');
const wm=require('../src/watermark');
test('ảnh lớn / PNG khung bài tổng xuất 2048 px, ảnh JPEG vừa giữ nguyên tệp',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-fb-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const big=path.join(dir,'big.jpg'), ok=path.join(dir,'ok.jpg'), frame=path.join(dir,'tong-1.png');   // khung bài tổng 2048×2560 > 2048 px
  await sharp({create:{width:5712,height:4284,channels:3,background:'#888'}}).jpeg().toFile(big);
  await sharp({create:{width:1536,height:2048,channels:3,background:'#777'}}).jpeg().toFile(ok);
  await sharp({create:{width:2048,height:2560,channels:3,background:'#222'}}).png().toFile(frame);
  assert.equal(await wm.needsFb([ok]),false);
  assert.equal(await wm.needsFb([ok,big]),true);
  const out=await wm.fbReady([big,ok,frame],path.join(dir,'tmp'));
  assert.equal(out[1],ok);
  const a=await sharp(out[0]).metadata(), c=await sharp(out[2]).metadata();
  assert.deepEqual([a.width,a.height,a.format],[2048,1536,'jpeg']);
  assert.deepEqual([c.width,c.height,c.format],[1638,2048,'jpeg']);
});
test('logo chèn trên ảnh đã thu về 2048 px',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-wm-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const big=path.join(dir,'a.jpg');
  await sharp({create:{width:4032,height:3024,channels:3,background:'#999'}}).jpeg().toFile(big);
  const [out]=await wm.apply([big],{id:1,images:['a.jpg'],wm:{mode:'custom',images:{}}},{...wm.DEFAULTS,on:true},path.join(dir,'t'));
  const m=await sharp(out).metadata(); assert.deepEqual([m.width,m.height],[2048,1536]);
});

test('khung đã xuất nặng hơn 3 MB không bị nén JPEG lần hai',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lc-once-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const frame=path.join(dir,'tong-1.png'), tmp=path.join(dir,'t');
  await sharp({create:{width:2048,height:2560,channels:3,background:'#888',noise:{type:'gaussian',mean:128,sigma:60}}}).png({compressionLevel:1}).toFile(frame);
  const [out]=await wm.apply([frame],{id:1,images:['tong-1.png'],wm:{mode:'off'}},wm.DEFAULTS,tmp,{frames:new Set(['tong-1.png'])});
  assert.ok(fs.statSync(out).size>3*1024*1024);
  assert.deepEqual(await wm.fbReady([out],tmp),[out]);
  assert.equal(fs.readdirSync(tmp).length,1);
});
