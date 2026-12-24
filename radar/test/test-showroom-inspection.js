'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const sharp = require('sharp');
const { preferences, Settings } = require('../src/web/settings');
const { createWeb } = require('../src/web/routes');

const id = 'a'.repeat(32);
const files = ['PRIVATE_A.png', 'PRIVATE_B.png', 'PRIVATE_C.png', 'PRIVATE_D.png'];
const info = {
  checkedAt:'2024-02-29', weightG:552.5, buttG:430, shaftG:122.5, balanceCm:48,
  straightness:'slight', method:'roll', accessories:'Nắp ren', repairs:'Đã thay đầu tẩy'
};
const mark = { file:files[1], x:0, y:75.5, label:'Vết xước gần đuôi' };
const image = background => sharp({create:{width:24,height:36,channels:3,background}}).png().toBuffer();

async function fixture(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-inspect-'));
  const driveRoot = path.join(dataDir, 'drive');
  const dir = path.join(driveRoot, 'Kho', 'Chuôi', '001 PRIVATE_TREE');
  const sql = new DatabaseSync(':memory:');
  t.after(async () => {
    sql.close();
    await fs.rm(dataDir, {recursive:true,force:true,maxRetries:3});
  });
  await fs.mkdir(dir, {recursive:true});
  for (const [i,file] of files.entries()) {
    await fs.writeFile(path.join(dir,file), await image({r:150,g:120,b:40*i}));
  }
  sql.exec('CREATE TABLE items(id,name,price,status,stt,webSpec,saleDate,cost,priceWeb); CREATE TABLE drivedirs(dir); CREATE TABLE itemdir(itemId,dir,manual,shared,score)');
  sql.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?,NULL)').run(
    id, 'Cây mẫu', 3100000, 'Còn hàng', 1, JSON.stringify({type:'Chuôi'}), '', 2134567
  );
  const db = {db:sql,getSettings:() => ({driveRoot})};
  const settings = new Settings(db);
  settings.save({driveRoot});
  const {routes} = createWeb({db, inventory:{writableScope:()=>false}, dataDir});
  const saved = () => settings.get('item:'+id);
  const save = (prefs, options={}) => routes['POST /api/web/item']({id,prefs,...options});
  const built = () => routes['POST /api/web/build']();
  const catalog = async () => {
    await built();
    return JSON.parse(await fs.readFile(path.join(dataDir, 'web-dist', 'catalog.json'), 'utf8'));
  };
  return {dir,sql,save,saved,built,catalog,settings};
}

test('Hồ sơ chỉ nhận ô công khai, số đo hợp lệ, đúng ngày và đúng ảnh', () => {
  const parse = profile => preferences({profile}).profile;
  assert.equal(parse({cust:'PRIVATE_USER'}),undefined);
  assert.deepEqual(parse({...info, sellerName:'PRIVATE_USER', cost:2134567}),info);
  for (const profile of [
    {weightG:'540'}, {weightG:Infinity}, {buttG:-50}, {shaftG:52.54}, {balanceCm:800},
    {checkedAt:'2026-02-29'}, {checkedAt:'2999-01-01'}, {straightness:'tốt'},
    {accessories:'thông tin PRIVATE_A.png'}, {repairs:'Giá thu ...'}, {repairs:'<b>x</b>'},
    {marks:[{...mark,file:'../v.png'}]}, {marks:[{...mark,label:''}]},
    {marks:[{...mark,x:-1}]}, {marks:[{...mark,y:101}]},
    {spin:files.slice(1)}, {spin:[...files,files[0]]}
  ]) assert.throws(() => parse(profile));
});

test('Chặn số liên hệ khi lưu và xuất hồ sơ cũ, vẫn sửa được hồ sơ trong Radar', async t => {
  const {save,saved,built,catalog,settings} = await fixture(t);
  const safe = {
    ...info, accessories:'Nắp ren 3/8–10 (2 chiếc)', repairs:'Tẩy 12,5 mm (đã thay tháng 03/2024)',
    marks:[mark]
  };
  await save({profile:safe});
  const original = saved();
  const options = {profileRevision:original.profileRevision};
  const tail = '0'.repeat(4);
  for (const patch of [
    {accessories:'Khách (090) 000 ' + tail},
    {repairs:'Gọi +84 (90) 000-' + tail},
    {marks:[{...mark,label:'Xước · (090) 000·' + tail}]},
    {repairs:'Liên hệ (028) 0000–' + tail}
  ]) {
    await assert.rejects(save({profile:{...safe,...patch}},options),/số liên hệ/);
    assert.deepEqual(saved(),original);
    settings.set('item:'+id,{...original,profile:{...original.profile,...patch}});
    assert.match((await built()).problems[0].why,/số liên hệ/);
    settings.set('item:'+id,original);
  }
  settings.set('item:'+id,{...original,profile:{...original.profile,repairs:'(090) 000 ' + tail}});
  await save({profile:safe},options);
  assert.equal((await catalog()).products[0].profile.repairs,safe.repairs);
});

test('Ghi từ Radar, khóa bản sửa cũ, xuất chỉ số ảnh và giữ riêng đường dẫn Drive', async t => {
  const {sql,save,saved,catalog} = await fixture(t);
  await save({profile:{
    ...info, marks:[{...mark,customerName:'PRIVATE_USER'}], spin:files,
    hashes:{[files[1]]:'f'.repeat(64)}, cost:2134567, buyer:'PRIVATE_USER'
  }});
  const revision = saved().profileRevision;
  assert.ok(revision);
  assert.notEqual(saved().profile.hashes[files[1]],'f'.repeat(64));
  await assert.rejects(save({profile:{weightG:400}}),/vừa thay đổi/);
  await save({hidden:true});
  assert.equal(saved().profileRevision,revision);
  assert.equal(saved().profile.weightG,info.weightG);
  await save({hidden:false,order:[files[1],files[3]]});
  const json = await catalog();
  const p = json.products[0];
  assert.equal(p.joint,'Radial');
  assert.equal(p.jointVerified,false);
  assert.deepEqual(p.profile,{...info,marks:[{index:0,x:0,y:75.5,label:mark.label}],spin:[2,0,3,1]});
  assert.doesNotMatch(JSON.stringify(json),/PRIVATE_|2134567|hashes|profileRevision|customerName|buyer|\.png/);
  sql.prepare('UPDATE items SET webSpec=?').run(JSON.stringify({type:'Chuôi',joint:'Radial'}));
  await save({excluded:[files[1]]});
  const hidden = (await catalog()).products[0];
  assert.equal(hidden.jointVerified,true);
  assert.deepEqual(hidden.profile,info);
  await save({excluded:[]});
  sql.exec("UPDATE items SET status='Đã bán'");
  const sold = (await catalog()).sold[0];
  assert.equal(sold.profile,undefined);
  assert.equal(sold.displayPrice,undefined);
  assert.equal(sold.jointVerified,undefined);
  await assert.rejects(save({profile:info},{profileRevision:revision}),/vừa thay đổi/);
});

test('Thay ảnh cùng tên phải xem lại trước khi dùng dấu cũ hoặc bộ xoay', async t => {
  const {dir,save,saved,catalog} = await fixture(t);
  const profile = {marks:[mark],spin:files};
  await save({profile});
  await fs.writeFile(path.join(dir,files[1]),await image('green'));
  assert.equal((await catalog()).products[0].profile,undefined);
  await save({profile},{profileRevision:saved().profileRevision,renewPhotos:true});
  assert.equal((await catalog()).products[0].profile.marks[0].index,1);
  await fs.unlink(path.join(dir,files[0]));
  const adjusted = (await catalog()).products[0].profile;
  assert.equal(adjusted.marks[0].index,0);
  assert.equal(adjusted.spin,undefined);
  await save({profile:{}},{profileRevision:saved().profileRevision});
  assert.equal(saved().profile,undefined);
});

test('Chặn bộ xoay trùng nội dung, ảnh không thuộc cây và giá nội bộ trong hồ sơ', async t => {
  const {dir,save,saved,built} = await fixture(t);
  await fs.copyFile(path.join(dir,files[0]),path.join(dir,files[1]));
  await assert.rejects(save({profile:{spin:files}}),/trùng nội dung/);
  await assert.rejects(save({profile:{marks:[{...mark,file:'absent.png'}]}}),/không còn/);
  assert.equal(saved(),undefined);
  await save({profile:{accessories:'2.134.567'}});
  assert.match((await built()).problems[0].why,/ô Hồ sơ kiểm tra có số .* nội bộ/);
});
