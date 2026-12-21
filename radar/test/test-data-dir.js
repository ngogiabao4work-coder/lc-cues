'use strict';
// v5.36.0: thư mục data ở ổ khác (radar/data-dir.txt) và vòng chạy scripts/chay.js
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {resolveDataDir,configuredDir,RADAR}=require('../src/data-dir');
test('LCR_DATA_DIR > data-dir.txt > radar/data',t=>{
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-dd-')); t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const file=path.join(tmp,'data-dir.txt'), target=path.join(tmp,'E','LC-Radar-data');
  assert.equal(resolveDataDir({},file),path.join(RADAR,'data'));
  fs.writeFileSync(file,'# thư mục data\r\n"'+target+'"\r\n');
  assert.equal(configuredDir(file),target);
  assert.equal(resolveDataDir({},file),target);
  assert.equal(resolveDataDir({LCR_DATA_DIR:'/x/y'},file),path.resolve('/x/y'));
  fs.writeFileSync(file,'data-tuong-doi\n');
  assert.equal(resolveDataDir({},file),path.join(RADAR,'data'));
});
test('Chay-LC-Radar.bat giao vòng khởi động lại cho scripts/chay.js',()=>{
  const bat=fs.readFileSync(path.join(__dirname,'..','Chay-LC-Radar.bat'),'utf8');
  assert.match(bat,/node scripts\\chay\.js/);
  assert.doesNotMatch(bat,/goto chay/);
  assert.match(fs.readFileSync(path.join(__dirname,'..','scripts','chay.js'),'utf8'),/code !== 75/);
});
test('chuyen-data chép, so, ghi data-dir.txt, giữ data cũ', async t=>{
  const {move}=require('../scripts/chuyen-data');
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lcr-mv-')); t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const from=path.join(tmp,'data'), to=path.join(tmp,'E','LC'), cfg=path.join(tmp,'data-dir.txt');
  fs.mkdirSync(path.join(from,'media'),{recursive:true}); fs.writeFileSync(path.join(from,'radar.db'),'db'); fs.writeFileSync(path.join(from,'media','a.jpg'),'xyz');
  await assert.rejects(move(to,{from,config:cfg,checkRunning:async()=>true,log(){}}),/đang chạy/);
  fs.mkdirSync(to,{recursive:true}); // thư mục đích trống có sẵn vẫn chuyển được
  const r=await move(to,{from,config:cfg,checkRunning:async()=>false,log(){}});
  assert.equal(r.files,2); assert.equal(fs.readFileSync(path.join(to,'media','a.jpg'),'utf8'),'xyz');
  assert.equal(configuredDir(cfg),to); assert.ok(!fs.existsSync(from)); assert.ok(fs.existsSync(r.old));
  await assert.rejects(move(to,{from:r.old,config:cfg,checkRunning:async()=>false,log(){}}),/đã có tệp/);
});
