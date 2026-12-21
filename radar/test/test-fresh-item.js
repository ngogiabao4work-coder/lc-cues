'use strict';
// v5.32.8: hỏi Kho Notion đúng món sắp đăng; lỗi thì dùng dữ liệu trên máy
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-fresh-'));
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');
const {createFreshCheck}=require('../src/fresh-item');
const ID='3fd6cfbac6be818fa9d4c67c97717184';
const page=(status,price,extra={})=>({id:ID,archived:false,in_trash:false,...extra,properties:{
  'Tên':{type:'title',title:[{plain_text:'Nhảy JP2'}]},
  'Trạng Thái':{type:'status',status:{name:status}},
  'Giá bán đề xuất':{type:'number',number:price}}});
function setup(t,reply){
  const db=new DB(':memory:'); t.after(()=>db.db.close());
  db.saveSettings({notionToken:'secret'});
  db.upsertItems([{id:ID,name:'Nhảy JP2',status:'Còn hàng',price:2900000}]);
  let clock=1e12, calls=0;
  const check=createFreshCheck({db,now:()=>clock,request:async()=>{calls++;return reply();}});
  return {db,st:new PostStore(db),check,tick:ms=>{clock+=ms;},calls:()=>calls};
}
test('món vừa bán trên Notion thì chặn đăng ngay, giá mới thì dùng giá mới',async t=>{
  let reply=()=>page('Còn hàng',2700000);
  const {db,st,check,tick,calls}=setup(t,()=>reply());
  await check([ID]);
  assert.equal(st.rawPrice({itemId:ID}),2700000);
  assert.equal(db.db.prepare('SELECT newPrice FROM item_price_log WHERE itemId=?').get(ID).newPrice,2700000);
  reply=()=>page('Đã bán',2700000);
  await check([ID]); assert.equal(calls(),1);          // trong 5 phút không hỏi lại
  tick(5*60e3); await check([ID,ID]);
  assert.equal(calls(),2);
  assert.match(st.itemStockIssue(ID),/bán/i);
});
test('Notion lỗi hoặc chưa cấu hình thì giữ dữ liệu trên máy, không chặn',async t=>{
  const {db,st,check,tick,calls}=setup(t,()=>{throw Error('500');});
  const r=await check([ID]);
  assert.equal(r[0].error,'500');
  assert.equal(st.itemStockIssue(ID),'');
  await check([ID]); assert.equal(calls(),1);
  tick(61e3); await check([ID]); assert.equal(calls(),2);   // 1 phút sau thử lại
  db.saveSettings({notionToken:''}); tick(10*60e3);
  assert.deepEqual(await check([ID]),[]);
});
test('trang trong thùng rác hoặc thiếu tên thì coi như chưa xác nhận',async t=>{
  const {st,check}=setup(t,()=>page('Còn hàng',2900000,{in_trash:true}));
  await check([ID]);
  assert.match(st.itemStockIssue(ID),/xác nhận/);
});
