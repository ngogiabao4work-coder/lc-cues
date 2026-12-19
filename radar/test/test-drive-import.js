'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'radar-import-'));
process.env.LCR_DATA_DIR = temp;
test.after(() => fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { SalesStore } = require('../src/sales');
const { InventorySync } = require('../src/inventory-sync');
const { DriveLink, scan } = require('../src/drive');
const { DriveImport } = require('../src/drive-import');
const { inventoryRows } = require('../src/web/drive-scan');
const source = 'b'.repeat(32);
const itemId = 'c'.repeat(32);
const dir = 'Kho/6. Bao/Bao Omega Alpha';
async function setup(t) {
  const db = new DB(':memory:');
  new PostStore(db);
  const root = fs.mkdtempSync(path.join(temp,'root-'));
  fs.mkdirSync(path.join(root,dir),{recursive:true});
  const photo = path.join(root,dir,'a.jpg');
  await require('sharp')({create:{width:12,height:12,channels:3,background:'white'}}).jpeg().toFile(photo);
  db.saveSettings({notionDb:'a'.repeat(32),notionToken:'fixture',notionSource:source,driveRoot:root});
  const drive = new DriveLink(db);
  const records = [];
  const writes = [];
  const io = {now:Date.now(),incomplete:0};
  const sync = new InventorySync(db,drive,{
    sales:new SalesStore(db,drive),watch:()=>({on(){},close(){}}),
    readDrive: async root => scan(root),
    fetchInventory:async () => ({items:records,sourceId:source,incomplete:io.incomplete})
  });
  t.after(()=>{sync.stop();db.db.close();});
  const request = async (token,url,method,body) => {
    assert.equal(token,'fixture');
    if (url==='/v1/data_sources/'+source) return {properties:{
      'Tên':{type:'title'}, 'Trạng Thái':{type:'select'}, STT:{type:'unique_id'}
    }};
    if (url.endsWith('/query')) {
      await io.before?.();
      return {results:io.duplicate ? [{}] : []};
    }
    assert.equal(url,'/v1/pages');
    assert.equal(method,'POST');
    writes.push(body);
    if (io.reject) throw Object.assign(Error('denied'),{status:403});
    if (!io.lost) records.push({id:itemId,name:body.properties['Tên'].title[0].text.content,
      status:'Còn hàng',stt:33,notionSaleStatus:'Còn hàng'});
    if (io.timeout) throw Error('timeout');
    return {id:itemId,parent:{data_source_id:source}};
  };
  const make = () => new DriveImport(sync,{request,now:()=>io.now});
  const imp = sync.driveImport = make();
  await sync.refreshNotion();
  return {imp,sync,db,drive,writes,records,io,photo,make};
}

test('Drive → Notion → Web dùng đúng ảnh, mã và tên, không chép giá, chạy lại không tạo thêm', async t=>{
  const {imp,drive,db,writes,sync,io}=await setup(t);
  await imp.auto();
  assert.equal(imp.view().enabled,false);
  await imp.act({action:'toggle',enabled:true});
  await imp.auto();
  assert.equal(writes.length,0);
  assert.equal(imp.view().rows[0].kind,'waiting');
  io.now+=91000;
  sync.notions.nextAt=0;
  await sync.pulse();
  assert.equal(writes.length,1);
  assert.deepEqual(Object.keys(writes[0].properties).sort(),['Trạng Thái','Tên'].sort());
  assert.deepEqual(writes[0].properties['Trạng Thái'],{select:{name:'Còn hàng'}});
  assert.equal(writes[0].parent.data_source_id,source);
  assert.equal(drive.manual().get(itemId),dir);
  assert.equal(imp.view().recent[0].stt,33);
  const web=await inventoryRows(db,imp.web);
  assert.equal(web.orphan.length,0);
  assert.equal(web.rows[0].code,'033');
  assert.equal(web.rows[0].displayPrice,null);
  assert.deepEqual(web.rows[0].photos,['a.jpg']);
  await imp.auto();
  await sync.refreshNotion();
  assert.equal(writes.length,1);
  assert.equal(drive.folders().length,1);
});

test('Nghi trùng cần duyệt, bỏ qua / khôi phục và chống tạo hai lần',async t=>{
  const {imp,records,sync,writes,io,drive}=await setup(t);
  const other='e'.repeat(32);
  records.push({id:other,name:'Bao Omega',stt:4,status:'Còn hàng'});
  drive.setLink(other,'');
  await imp.act({action:'toggle',enabled:true});
  const row=imp.view().rows[0];
  assert.equal(row.kind,'review');
  await imp.auto();
  io.now+=120000;
  await imp.auto();
  assert.equal(writes.length,0);
  const skip=await imp.act({...row,action:'ignore'});
  assert.equal(skip.rows[0].kind,'ignored');
  await assert.rejects(imp.act({...row,action:'create'}),/thay đổi/);
  const ready=await imp.act({...skip.rows[0],action:'restore'});
  const input={...ready.rows[0],action:'create'};
  const create=imp.act(input);
  await assert.rejects(imp.act(input),/Đang xử lý/);
  await create;
  await assert.rejects(imp.act(input),/thay đổi/);
  assert.equal(writes.length,1);
  assert.equal(drive.manual().get(other),'');
  assert.equal(sync.driveImport.view().recent.length,1);
});

test('Tạo mất phản hồi, đồng bộ lại và khởi động lại đều không gửi thêm',async t=>{
  const {imp,io,writes,sync,make}=await setup(t);
  io.timeout=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}),/Chưa xác nhận/);
  sync.driveImport=make();
  await sync.refreshNotion();
  assert.equal(sync.driveImport.view().recent[0].stt,33);
  assert.equal(writes.length,1);
});

test('Kết quả chưa rõ tồn tại qua lần mở lại, từ chối gửi lại',async t=>{
  const {imp,io,writes,sync,make}=await setup(t);
  io.timeout=io.lost=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}));
  sync.driveImport=make();
  await sync.refreshNotion();
  const row=sync.driveImport.view().rows[0];
  assert.equal(row.kind,'uncertain');
  assert.equal(row.canCreate,false);
  await assert.rejects(sync.driveImport.act({...row,action:'create'}));
  assert.equal(writes.length,1);
});

test('Đổi nguồn, mất ảnh, có tên trên Notion hoặc đổi liên kết giữa lúc tạo đều chặn ghi',async t=>{
  for(const mode of ['source','photo','duplicate','manual']){
    const {imp,io,db,writes,photo,drive}=await setup(t);
    io.duplicate=mode==='duplicate';
    io.before=()=>{
      if(mode==='source')db.saveSettings({notionDb:'f'.repeat(32)});
      if(mode==='photo')fs.unlinkSync(photo);
      if(mode==='manual')drive.setLink('e'.repeat(32),dir);
    };
    await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}));
    assert.equal(writes.length,0,mode);
  }
});

test('Bỏ qua trang đã bán thiếu tên, dừng nhập nếu còn trang chưa rõ trạng thái',async t=>{
  const {imp,io,records,sync}=await setup(t);
  records.push({name:'Món chưa đặt tên trên Notion',status:'Đã bán',notionSaleStatus:'Đã bán',id:'d'.repeat(32)});
  io.incomplete=1;
  await sync.refreshNotion();
  assert.equal(imp.view().error,'');
  io.incomplete=2;
  await sync.refreshNotion();
  assert.match(imp.view().error,/thiếu tên/);
  assert.equal(imp.view().rows[0].canCreate,false);
});

test('Đổi thư mục gốc không mang theo lựa chọn tự động',async t=>{
  const {imp,db}=await setup(t);
  await imp.act({action:'toggle',enabled:true});
  db.saveSettings({driveRoot:path.join(temp,'other')});
  assert.equal(imp.enabled(),false);
});

test('Mất liên kết tự động sau khi xóa trang không làm Radar tạo lại mã cũ',async t=>{
  const {imp,records,sync,io,writes}=await setup(t);
  records.push({id:itemId,name:'Bao Omega Alpha',status:'Còn hàng',stt:44});
  await imp.act({action:'toggle',enabled:true});
  assert.equal(imp.view().rows.length,0);
  records.length=0;
  await sync.refreshNotion();
  await imp.auto();
  io.now+=99000;
  await imp.auto();
  assert.equal(writes.length,0);
  assert.equal(imp.view().rows[0].kind,'review');
});

test('Ảnh chưa tải xong và thay đổi giữa hai lượt quét không tự tạo',async t=>{
  const {imp,photo,io,writes,sync}=await setup(t);
  await imp.act({action:'toggle',enabled:true});
  await imp.auto();
  io.now+=91000;
  fs.writeFileSync(photo,'');
  fs.writeFileSync(path.join(path.dirname(photo),'b.jpg'),'');
  await sync.refreshNotion();
  await imp.auto();
  assert.equal(writes.length,0);
  io.now+=91000;
  await imp.auto();
  assert.equal(writes.length,0);
});

test('Notion từ chối rõ ràng thì cho thử tay, không tự gửi lại',async t=>{
  const {imp,io,writes}=await setup(t);
  io.reject=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}));
  const denied=imp.view().rows[0];
  assert.equal(denied.kind,'error');
  io.reject=false;
  await imp.act({...denied,action:'create'});
  assert.equal(writes.length,2);
  assert.equal(imp.view().recent.length,1);
});
