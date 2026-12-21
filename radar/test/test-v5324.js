'use strict';
// v5.32.4: tự đồng bộ giá gõ tay sang ô giá; nhóm hỏng lặp lại thì nghỉ 7 ngày
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-5324-'));
const PS=require('../src/price-sync');
const {DB}=require('../src/db');
const {PostStore}=require('../src/poster');

test('autoSlot đổi nhóm giá ẩn và giá gõ tay cùng một mức sang ô giá',()=>{
  const t='Cond:95%\n{Giá : {3mx nhỏ|3mx bé|3mx (x mầm non)|3.x triệu (x bé tí ti)|3xtr x bé} 🌾|💰 {3mx nhỏ|3mx bé}}';
  const r=PS.autoSlot(t,2900000);
  assert.equal(r.text,'Cond:95%\n{Giá : {giá mx} 🌾|💰 {giá mx}}');
  assert.match(PS.fillPrices(r.text,{main:2900000}).text,/2mx/);
  const b=PS.autoSlot('{Giá : 6xxk 🌾|🏷️ 6xx nghìn|💰 6xxk}',480000);
  assert.equal(b.text,'{Giá : {giá mx} 🌾|🏷️ {giá mx}|💰 {giá mx}}');
  assert.equal(PS.autoSlot('Giá 3m2 nha',3000000).text,'Giá {giá} nha');
});
test('autoSlot không đụng khi đã có ô giá, nhiều mức giá, giá quá xa hoặc món có giá phụ',()=>{
  for (const [t,p,extra] of [
    ['Cây full {giá mx}, lẻ chuôi 5mx bé xíu',7400000],
    ['Giá 5m, chuôi lẻ 2m',4500000],
    ['Tặng bao 300k',2500000],
    ['Giá 5m',5200000,[{key:'chuôi',price:2e6}]],
    ['Không ghi giá',2e6],
  ]) assert.equal(PS.autoSlot(t,{main:p,extra}).changed,0,t);
  assert.equal(PS.autoSlot('Giá 2m5',0).changed,0);
});
test('syncCaptionPrices lưu caption mới và bỏ qua món đang chạy',t=>{
  const db=new DB(':memory:'),st=new PostStore(db); t.after(()=>db.db.close());
  db.upsertItems([{id:'i1',name:'i1',status:'Còn hàng',price:2900000},{id:'i2',name:'i2',status:'Còn hàng',price:2900000}]);
  const a=st.saveJob({title:'A',acc:'ba',itemId:'i1',captions:{ba:'Giá {3mx nhỏ|3mx bé}',gb:'Giá 3mx'},firstTexts:['3mx thương lượng']});
  const b=st.saveJob({title:'B',acc:'ba',itemId:'i2',captions:{ba:'Giá 3mx'}});
  const done=st.syncCaptionPrices(new Set([b]));
  assert.deepEqual(done.map(d=>d.id),[a]);
  const j=st.job(a);
  assert.equal(j.captions.ba,'Giá {giá mx}');
  assert.equal(j.captions.gb,'Giá {giá mx}');
  assert.equal(j.firstTexts[0],'{giá mx} thương lượng');
  assert.equal(st.job(b).captions.ba,'Giá 3mx');
  assert.deepEqual(st.syncCaptionPrices(),[{id:b,changed:1}]);
  assert.deepEqual(st.syncCaptionPrices(),[]);
});
test('escalateGroup: lỗi đầu nghỉ 24 giờ, lỗi lại liền thì nghỉ 7 ngày; lỗi khác kiểu không cộng dồn',t=>{
  const db=new DB(':memory:'),st=new PostStore(db); t.after(()=>db.db.close());
  const log=(msg,status='loi')=>db.db.prepare('INSERT INTO plog (runId,jobId,acc,gid,url,name,status,msg,text,t) VALUES (0,1,?,?,?,?,?,?,?,?)').run('ba','g1','','',status,msg,'',Date.now());
  const miss='Không thấy ô "Bạn viết gì đi…" (nhóm khoá đăng / giao diện khác) · ảnh: x.png';
  const r1={status:'loi',msg:miss};
  assert.equal(st.escalateGroup('ba',{gid:'g1'},r1),'');
  assert.deepEqual(r1.group,{state:'khong_o',hours:24});
  log(miss);
  const r2={status:'loi',msg:miss};
  assert.match(st.escalateGroup('ba',{gid:'g1',name:'Nhóm A'},r2),/Nhóm A.*2 lần liên tiếp.*7 ngày/);
  assert.equal(r2.group.hours,168);
  log('ok','ok');
  const r3={status:'loi',msg:'Không xem được nhóm (có thể bị chặn khỏi nhóm / nhóm đã xoá)',group:{state:'unavailable',hours:24}};
  assert.equal(st.escalateGroup('ba',{gid:'g1'},r3),'');
  assert.equal(r3.group.hours,24);
  const r4={status:'ok'}; assert.equal(st.escalateGroup('ba',{gid:'g1'},r4),''); assert.equal(r4.group,undefined);
});
