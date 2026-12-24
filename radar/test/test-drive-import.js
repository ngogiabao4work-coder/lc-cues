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
async function setup(t, persistent = false) {
  const root = fs.mkdtempSync(path.join(temp,'root-'));
  const file = persistent ? path.join(temp,path.basename(root)+'.sqlite') : ':memory:';
  fs.mkdirSync(path.join(root,dir),{recursive:true});
  const photo = path.join(root,dir,'a.jpg');
  await require('sharp')({create:{width:12,height:12,channels:3,background:'white'}}).jpeg().toFile(photo);
  const records = [];
  const writes = [];
  const io = {now:Date.now(),incomplete:0};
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
    await io.beforeResponse?.();
    if (io.timeout) throw Error('timeout');
    return {id:itemId,parent:{data_source_id:source}};
  };
  async function open() {
    const db = new DB(file);
    new PostStore(db);
    if (!db.getSettings().notionToken) {
      db.saveSettings({notionDb:'a'.repeat(32),notionToken:'fixture',notionSource:source,driveRoot:root});
    }
    const drive = new DriveLink(db);
    const sync = new InventorySync(db,drive,{
      sales:new SalesStore(db,drive),watch:()=>({on(){},close(){}}),
      readDrive: async root => scan(root),
      fetchInventory:async () => ({items:records,sourceId:source,incomplete:io.incomplete})
    });
    const close = () => {
      if (sync.closed) return;
      sync.stop();
      db.db.close();
    };
    t.after(close);
    const imp = sync.driveImport = new DriveImport(sync,{request,now:()=>io.now});
    await sync.refreshNotion();
    return {imp,sync,db,drive,writes,records,io,photo,open,close};
  }
  return open();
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
  const {imp,io,writes,open,close}=await setup(t,true);
  io.timeout=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}),/Chưa xác nhận/);
  close();
  const reopened=await open();
  assert.equal(reopened.imp.view().recent[0].stt,33);
  assert.equal(writes.length,1);
});

test('Kết quả chưa rõ tồn tại qua lần mở lại, từ chối gửi lại',async t=>{
  const {imp,io,writes,open,close}=await setup(t,true);
  io.timeout=io.lost=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}));
  close();
  const reopened=await open();
  const row=reopened.imp.view().rows[0];
  assert.equal(row.kind,'uncertain');
  assert.equal(row.canCreate,false);
  await assert.rejects(reopened.imp.act({...row,action:'create'}));
  assert.equal(writes.length,1);
});

test('Đổi tên thư mục sau mất phản hồi hoặc xóa mã đã nhập không tạo bản thứ hai',async t=>{
  for (const lost of [true,false]) {
    const {imp,io,writes,records,photo,open,close}=await setup(t,true);
    await imp.act({action:'toggle',enabled:true});
    io.timeout=io.lost=lost;
    const send=imp.act({...imp.view().rows[0],action:'create'});
    if (lost) await assert.rejects(send,/Chưa xác nhận/);
    else await send;
    close();
    records.length=0;
    io.timeout=io.lost=false;
    const folder=path.dirname(photo);
    const moved=path.join(path.dirname(folder),'Bao Omega  Alpha');
    fs.renameSync(folder,moved);
    const next=await open();
    // Gỡ cả liên kết tay vì Drive có thể đã theo tên mới dù mã đã xóa.
    if (!lost) next.drive.setLink(itemId,null);
    await next.imp.auto();
    io.now+=90000;
    await next.imp.auto();
    assert.equal(writes.length,1);
    const row=next.imp.view().rows.find(r=>r.dir.endsWith('Omega  Alpha'));
    assert.equal(row.kind,lost ? 'uncertain' : 'blocked');
    assert.equal(row.canCreate,false);
    assert.equal(row.canIgnore,false);
    await assert.rejects(next.imp.act({...row,action:'create'}));
    assert.equal(writes.length,1);
  }
});

test('Mất phản hồi rồi đổi tên thư mục, chỉ xác nhận liên kết tay duy nhất đúng STT',async t=>{
  const {imp,drive,io,writes,sync,photo}=await setup(t);
  io.timeout=true;
  await assert.rejects(imp.act({...imp.view().rows[0],action:'create'}),/Chưa xác nhận/);
  const original=path.dirname(photo);
  const renamed=dir.replace('Bao Omega Alpha','033 Bao Omega  Alpha');
  const wrong=dir.replace('Bao Omega Alpha','077 Bao Omega Alpha');
  const absolute=relative=>path.join(drive.root(),relative);
  fs.renameSync(original,absolute(wrong));
  drive.sync();
  drive.setLink(itemId,wrong);
  await sync.refreshNotion();
  assert.equal(imp.view().recent.length,0);
  fs.mkdirSync(absolute(renamed));
  drive.sync();
  drive.setLink(itemId,renamed);
  await sync.refreshNotion();
  assert.equal(imp.view().recent.length,0);
  fs.renameSync(path.join(absolute(wrong),'a.jpg'),path.join(absolute(renamed),'a.jpg'));
  fs.rmdirSync(absolute(wrong));
  await sync.refreshNotion();
  assert.equal(imp.view().recent[0].stt,33);
  assert.equal(drive.linkedDir(itemId),renamed);
  assert.equal(imp.view().rows.length,0);
  assert.equal(writes.length,1);
});

test('Hai kết nối SQLite vượt qua kiểm tra Notion cùng lúc chỉ gửi một lần',async t=>{
  const first=await setup(t,true);
  const second=await first.open();
  const input={...first.imp.view().rows[0],action:'create'};
  const gate=Promise.withResolvers();
  let queries=0;
  first.io.before=async()=>{
    if (++queries===2) gate.resolve();
    await gate.promise;
  };
  first.io.beforeResponse=async()=>{
    // Cả hai kết nối đều ghi được trong lúc đợi mạng, kể cả trên Node 22.13.
    for (const connection of [first,second]) {
      connection.db.db.exec('BEGIN IMMEDIATE');
      connection.db.db.exec('ROLLBACK');
    }
    const pending=second.imp.view().rows[0];
    assert.equal(pending.kind,'uncertain');
    assert.equal(pending.canIgnore,false);
  };
  const results=await Promise.allSettled([first.imp.act(input),second.imp.act(input)]);
  assert.equal(queries,2);
  assert.equal(first.writes.length,1);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(second.imp.view().recent.length,1);
});

test('Phản hồi đến muộn giữ mốc đã đối chiếu ở kết nối khác',async t=>{
  const first=await setup(t,true);
  const second=await first.open();
  const confirmedAt=first.io.now;
  first.io.beforeResponse=async()=>{
    await second.sync.refreshNotion();
    assert.equal(second.imp.view().recent[0].at,confirmedAt);
    first.io.now+=30000;
  };
  await first.imp.act({...first.imp.view().rows[0],action:'create'});
  assert.equal(first.imp.view().recent[0].at,confirmedAt);
  assert.equal(first.writes.length,1);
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
  const {imp,db,drive,photo,writes}=await setup(t);
  await imp.act({action:'toggle',enabled:true});
  const oldRoot=drive.root();
  const row=imp.view().rows[0];
  const other=path.join(temp,'other');
  db.saveSettings({driveRoot:other});
  imp.web.set('config',{driveRoot:other});
  assert.equal(imp.enabled(),false);
  assert.match(imp.view().error,/Quét lại Drive/);
  assert.deepEqual(imp.view().rows,[]);
  assert.throws(()=>drive.setLink(itemId,dir),/Quét lại Drive/);
  fs.mkdirSync(path.join(other,dir),{recursive:true});
  fs.copyFileSync(photo,path.join(other,dir,'a.jpg'));
  await assert.rejects(imp.act({...row,action:'create'}),/thay đổi/);
  assert.equal(imp.view().rows[0].canCreate,true);
  assert.equal(writes.length,0);
  db.saveSettings({driveRoot:oldRoot});
  imp.web.set('config',{driveRoot:oldRoot});
  assert.equal(imp.enabled(),true);
  assert.deepEqual(imp.view().rows,[]);
});

test('Mất liên kết tự động sau khi xóa trang không làm Radar tạo lại mã cũ',async t=>{
  const {imp,records,sync,io,writes}=await setup(t);
  records.push({id:itemId,name:'Bao Omega Alpha',status:'Còn hàng',stt:44});
  await imp.act({action:'toggle',enabled:true});
  assert.equal(imp.view().rows[0].kind,'blocked');   // trùng tên thì chờ nối tay, không tạo thêm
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
