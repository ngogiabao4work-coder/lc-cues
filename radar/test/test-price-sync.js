'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-price-sync-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });

const { DB } = require('../src/db');
const { PostEngine, PostStore, AccountRunner, spin } = require('../src/poster');
const P = require('../src/price-sync');
const { priceSpin } = require('../src/caption-draft');

const COST = 123456789;   // giá thu mồi – không bao giờ được xuất hiện ở chữ đăng / bình luận / cảnh báo

function fixture(t, caption = 'Ngọn Peri\nGiá {giá} nha') {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const store = new PostStore(db);
  db.upsertItems([{ id: 'item-a', name: 'Ngọn Peri', status: 'Còn hàng', price: 2500000, cost: COST }]);
  db.saveSettings({ postAuto: true, postWindow: ['00:00', '23:59'], postAccounts: [{ id: 'ba', name: 'Bá Long' }] });
  const id = store.saveJob({ title: 'Ngọn Peri', itemId: 'item-a', acc: 'ba', captions: { ba: caption }, lists: [1], times: ['09:00'], days: [1] });
  const publish = (text, at = Date.now()) => {
    const j = store.job(id);
    const pid = store.beginPublication(j, { gid: 'g' + Math.random().toString(36).slice(2), name: 'Nhóm' }, 'ba', text);
    store.finishPublication(pid, 'ok', 'https://www.facebook.com/groups/1/posts/' + pid, store.settings());
    db.db.prepare('UPDATE ppost SET postedAt = ? WHERE id = ?').run(at, pid);
    return pid;
  };
  const setPrice = price => db.upsertItems([{ id: 'item-a', name: 'Ngọn Peri', status: 'Còn hàng', price, cost: COST }], { replace: true, notion: true });
  return { db, store, id, publish, setPrice, job: () => store.job(id) };
}

test('{giá} viết thẳng kiểu Long, {giá mx} viết ẩn số lẻ, điền lúc đăng', () => {
  assert.equal(P.fillPrice('Giá {giá} nha', 2500000).text, 'Giá 2m5 nha');
  assert.equal(P.fillPrice('Giá {Giá}', 1800000).text, 'Giá 1m8');
  assert.equal(P.fillPrice('{gia} ạ', 950000).text, '950k ạ');
  assert.equal(P.fillPrice('{giá}'.normalize('NFD'), 10000000).text, '10m');   // chữ á gõ kiểu tổ hợp vẫn nhận
  assert.equal(P.fillPrice('Giá {giá mx}', 1500000).text, 'Giá ' + priceSpin(1500000));
  assert.match(P.fillPrice('{giá mx}', 1500000).text, /1mx trung/);
  assert.match(P.fillPrice('{giá mx}', 1300000).text, /1mx nhỏ/);
  assert.match(P.fillPrice('{giá mx}', 950000).text, /9xxk\|.*chưa tới 1m/);
  for (let i = 0; i < 30; i++) assert.match(spin(P.fillPrice('Giá {giá mx}', 2600000).text), /^Giá 2(mx|\.x triệu|mx trung|,x triệu)$/);
  assert.deepEqual(P.fillPrice('Giá {giá}', 0), { text: 'Giá {giá}', missing: true, used: true });
  assert.deepEqual(P.fillPrice('Không ghi giá', 0), { text: 'Không ghi giá', missing: false, used: false });
});

test('đổi giá gõ tay đúng giá Kho sang ô giá, chỗ khác giá thì để Long xem', () => {
  const draftGroup = priceSpin(2500000);
  const r = P.convertText(`Ngọn Peri dài 1m47, size 12.4mm\nGiá ${draftGroup} 🌾\nGiá 2m5 · 2.500.000đ · 2tr5 · 2,5 triệu\nShip 30k\nĐầu cũ bán 1m8`, 2500000);
  assert.equal(r.text, 'Ngọn Peri dài 1m47, size 12.4mm\nGiá {giá mx} 🌾\nGiá {giá} · {giá} · {giá} · {giá}\nShip 30k\nĐầu cũ bán 1m8');
  assert.equal(r.changed, 5);
  assert.deepEqual(r.unsure.map(u => u.text), ['1m8']);
  // nhóm giá ẩn soạn theo giá cũ → không tự đổi
  const old = P.convertText(`{Giá : ${priceSpin(1800000)}|💰 ${priceSpin(1800000)}}`, 2500000);
  assert.equal(old.changed, 0);
  assert.equal(old.unsure.length, 2);
  // giá ẩn đứng riêng: cùng khoảng triệu thì đổi
  assert.equal(P.convertText('Em để 2mx nha', 2500000).text, 'Em để {giá mx} nha');
  assert.equal(P.convertText('Em để 3mx nha', 2500000).text, 'Em để 3mx nha');
  // đã có ô giá thì giữ nguyên, chạy lại không đổi gì
  assert.deepEqual(P.convertText('Giá {giá} · {giá mx}', 2500000), { text: 'Giá {giá} · {giá mx}', changed: 0, unsure: [] });
  // chưa có giá thì không đoán
  assert.equal(P.convertText('Giá 2m5', 0).changed, 0);
});

test('Notion đổi Giá bán đề xuất → items.price đổi và ghi lịch sử, không ghi giá thu', t => {
  const { db, setPrice } = fixture(t);
  setPrice(2500000);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM item_price_log').get().n, 0);
  setPrice(2200000);
  const log = db.db.prepare('SELECT * FROM item_price_log').all();
  assert.equal(log.length, 1);
  assert.equal(log[0].oldPrice, 2500000);
  assert.equal(log[0].newPrice, 2200000);
  assert.ok(log[0].at > 0);
  assert.equal(db.db.prepare('SELECT price FROM items WHERE id = ?').get('item-a').price, 2200000);
  assert.doesNotMatch(JSON.stringify(log), new RegExp(String(COST)));
  db.upsertItems([{ id: 'item-b', name: 'Chuôi mới', status: 'Còn hàng', price: 900000 }]);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM item_price_log').get().n, 1);   // món mới không tính là đổi giá
});

test('caption, bình luận đầu và up sắp chạy dùng giá mới; giá thu không lọt ra', t => {
  const { store, setPrice, job } = fixture(t, 'Ngọn Peri\nGiá {giá} · {giá mx}');
  assert.equal(store.captionFor(job(), 'ba').text, `Ngọn Peri\nGiá 2m5 · ${priceSpin(2500000)}`);
  setPrice(2200000);
  const caption = store.captionFor(job(), 'ba').text;
  assert.equal(caption, `Ngọn Peri\nGiá 2m2 · ${priceSpin(2200000)}`);
  assert.equal(store.priceOf(job()), '2m2');
  const s = { ...store.settings(), firstTexts: ['{giá} nha ae'], upTexts: ['còn nha, {giá}'] };
  const p = { id: 0, acc: 'ba', jobId: job().id, firstText: '' };
  assert.equal(store.commentText(p, 'first', s, store.priceOf(job())), '2m2 nha ae');
  assert.equal(store.commentText(p, 'up', s, store.priceOf(job())), 'còn nha, 2m2');
  const all = [caption, spin(caption), store.priceOf(job())].join('\n');
  assert.doesNotMatch(all, /123456789|123\.456\.789|123m|123tr/);
});

test('món chưa có giá mà caption có {giá} thì không đăng, ghi lỗi rõ ràng', async t => {
  const { db, store, setPrice, job } = fixture(t);
  setPrice(null);
  assert.equal(store.captionFor(job(), 'ba').missing, true);
  const engine = new PostEngine(db, { recover: false });
  t.after(() => clearInterval(engine.timer));
  const runner = new AccountRunner(engine, { id: 'ba', name: 'Bá Long' });
  const r = await runner.postOne(job(), { gid: 'g1', url: 'https://www.facebook.com/groups/1', name: 'Nhóm' }, { dry: true });
  assert.equal(r.status, 'loi');
  assert.match(r.msg, /chưa có giá bán trong Kho Notion/);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM ppost").get().n, 0);
  const pre = store.preflight(job(), 'ba', []);
  assert.ok(pre.some(w => /chưa có giá bán/.test(w)));
});

test('bài đã lên nhóm không bị sửa, chỉ đếm bài còn ghi giá cũ để cảnh báo', t => {
  const { db, store, publish, setPrice, job } = fixture(t);
  const posted = spin(store.captionFor(job(), 'ba').text);
  publish(posted);
  publish(posted);
  publish('Ngọn Peri còn nha, ib em');                           // bài không ghi giá → không cần báo
  publish(posted, Date.now() - 40 * 86400e3);                    // bài quá cũ → không báo
  assert.equal(db.db.prepare('SELECT priceAt FROM ppost LIMIT 1').get().priceAt, 2500000);
  assert.equal(store.stalePricePosts(job()).posts.length, 0);
  setPrice(2200000);
  const stale = store.stalePricePosts(job());
  assert.equal(stale.posts.length, 2);
  assert.equal(stale.change.oldPrice, 2500000);
  publish(spin(store.captionFor(job(), 'ba').text));            // lượt đăng mới mang giá mới
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  // bài đăng trước bản này (chưa ghi giá lúc đăng) mà giá đổi sau đó → vẫn báo
  db.db.prepare('UPDATE ppost SET priceAt = 0, postedAt = ? WHERE id = (SELECT MIN(id) FROM ppost)').run(Date.now() - 86400e3);
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  // đổi giá về như cũ → các bài 2m5 hết lệch, bài 2m2 thành lệch
  setPrice(2500000);
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  const rows = db.db.prepare("SELECT text FROM ppost ORDER BY id").all().map(r => r.text);
  assert.equal(rows[0], posted);   // chữ bài cũ giữ nguyên, Radar không gọi sửa Facebook
});

test('cảnh báo trong vùng Cảnh báo sẵn có và nút đổi giá gõ tay', t => {
  const { db, store, publish, setPrice, job } = fixture(t, 'Ngọn Peri\nGiá 2m5 nha\nĐầu cũ bán 1m8');
  const engine = new PostEngine(db, { recover: false });
  t.after(() => clearInterval(engine.timer));
  publish('Ngọn Peri\nGiá 2m5 nha');
  setPrice(2200000);
  let warns = engine.calWarns(store.jobs(), store.settings());
  assert.ok(warns.find(w => w.kind === 'gia' && /2m5 → 2m2/.test(w.text) && /1 bài/.test(w.text)));
  assert.ok(warns.find(w => w.kind === 'giaxem' && /"1m8"/.test(w.text)));
  assert.match(job().captions.ba,/\{giá\}/);
  db.db.prepare("UPDATE pjob SET captions=? WHERE id=?").run(JSON.stringify({ba:'Ngọn Peri\\nGiá 2m5 nha\\nĐầu cũ bán 1m8'.replaceAll('\\n','\n')}),job().id);
  setPrice(2500000);
  warns = engine.calWarns(store.jobs(), store.settings());
  const tay = warns.find(w => w.kind === 'giatay');
  assert.equal(tay.convert, job().id);
  const r = store.convertJobPrices(job().id);
  assert.equal(r.changed, 1);
  assert.deepEqual(r.unsure.map(u => u.text), ['1m8']);
  assert.equal(job().captions.ba, 'Ngọn Peri\nGiá {giá} nha\nĐầu cũ bán 1m8');
  assert.equal(job().caption, job().captions.ba);
  assert.equal(store.convertJobPrices(job().id).changed, 0);
  setPrice(2800000);
  assert.equal(store.captionFor(job(), 'ba').text, 'Ngọn Peri\nGiá 2m8 nha\nĐầu cũ bán 1m8');
  warns = engine.calWarns(store.jobs(), store.settings());
  assert.ok(!warns.some(w => w.kind === 'giatay'));
  assert.doesNotMatch(JSON.stringify(warns), /123456789|123m/);
});

test('câu bình luận đầu / up riêng của món gõ giá tay cũng đổi được sang {giá}', t => {
  const { store, id, job } = fixture(t, 'Ngọn Peri {giá}');
  store.saveJobTexts(id, { firstTexts: ['2m5 nha ae, ib e'], upTexts: ['up', 'còn nha 2tr5'] });
  const r = store.convertJobPrices(id);
  assert.equal(r.changed, 2);
  assert.deepEqual(job().firstTexts, ['{giá} nha ae, ib e']);
  assert.deepEqual(job().upTexts, ['up', 'còn nha {giá}']);
});

const { Settings } = require('../src/web/settings');
const { createPrices } = require('../src/item-prices');
const { priceVnd } = require('../public/sale-input');
const { webPrice } = require('../src/web/price');

function three(t) {
  const db = new DB(':memory:');
  t.after(()=>db.db.close());
  const store = new PostStore(db), settings = new Settings(db);
  const id = 'a'.repeat(32), source = 'b'.repeat(32);
  const inventory = {writableScope:()=>source, notionWrites:0};
  const item = {id,name:'Ngọn mẫu',status:'Còn hàng',price:2200000,stt:7};
  db.saveSettings({notionSyncedSource:source,notionSyncAt:1});
  db.upsertItems([item,{...item,id:'other',cost:COST}],{notion:true});
  const page = {id,parent:{data_source_id:source},last_edited_time:'2026-01-01T00:00:00Z',
    properties:{'Giá bán đề xuất ':{type:'number',number:item.price}}};
  const fake = {writes:[],columns:[],page,calls:0};
  const request = async (_,url,method,body)=>{
    fake.calls++;
    if (url.startsWith('/v1/data_sources/')) {
      if (method === 'PATCH') {
        fake.columns.push(Object.keys(body.properties));
        for (const k of Object.keys(body.properties)) page.properties[k]={type:'number',number:null};
      }
      return structuredClone(page);
    }
    assert.ok(url.endsWith(id));
    if (method === 'PATCH') {
      if (fake.fail) throw Error('Lỗi ghi thử '+COST);
      fake.writes.push(body.properties);
      for (const [key,val] of Object.entries(body.properties)) page.properties[key]={type:'number',...val};
      if (fake.lost) throw Error('mất phản hồi');
    }
    return structuredClone(page);
  };
  const prices = createPrices({db,inventory,settings,request});
  return {db,id,item,settings,store,prices,fake,page,read:()=>prices.list().find(r=>r.id===id),
    save:(values,options)=>prices.setItemPrices(id,values,options)};
}
const trio = {dang:7500000,up:900000,web:1200000};
test('Giá phân loại theo tên món và loại kho, bỏ qua mã đầu tên', t=>{
  const {db,prices,item}=three(t);
  const samples=[
    ['Ngọn mẫu','ngon'], ['004 Bao xanh','bao'], ['Chuôi mới','chuoi'],
    ['Cơ phá mẫu','pha'], ['Ngọn phá mẫu','pha'], ['Phá nhảy mẫu','pha nhay'],
    ['Nhảy mẫu','nhay'], ['Găng tay mẫu','phu kien'], ['Nguyên bộ mẫu','nguyen bo'],
    ['Tên chưa rõ','khac']
  ];
  db.upsertItems(samples.map(([name],index)=>({...item,id:'example-'+index,name})));
  const result = new Map(prices.list().map(row=>[row.name,row.category]));
  for (const [name,category] of samples) assert.equal(result.get(name),category,name);
});
test('ba giá ghi Notion trước, tạo đúng 2 cột số, nhật ký theo từng ô, đồng bộ lại không nhân đôi',async t=>{
  const {db,id,prices,read,save,fake,item} = three(t);
  assert.deepEqual(['7m5','900k','1tr2'].map(priceVnd),Object.values(trio));
  await save({dang:'7m5',up:'900k',web:'1tr2'});
  assert.deepEqual(fake.columns,[['Giá up','Giá web']]);
  assert.deepEqual(fake.writes,[{'Giá bán đề xuất ':{number:trio.dang},'Giá up':{number:trio.up},'Giá web':{number:trio.web}}]);
  for (const k of Object.keys(trio)) assert.equal(read()[k],trio[k]);
  assert.deepEqual(prices.history(id).map(r=>[r.kind,r.by]),[['web','app'],['up','app'],['dang','app']]);
  const update = {...item,price:trio.dang,priceUp:trio.up,priceWeb:trio.web};
  db.upsertItems([update],{notion:true});
  assert.equal(prices.history(id).length,3);
  db.upsertItems([{...update,priceWeb:null,priceUp:7600000}],{notion:true});
  assert.equal(read().web,null);
  assert.equal(prices.history(id).length,5);
  assert.equal(prices.history(id)[0].by,'notion');
  assert.ok(!JSON.stringify(prices.list()).includes(String(COST)));
});
test('Notion lỗi, thử lại, mất xác nhận PATCH và xoá hai giá tuỳ chọn', async t=>{
  const {id,prices,read,save,fake,item} = three(t);
  fake.fail = true;
  await assert.rejects(save(trio),e=>e.http===502 && !e.message.includes(String(COST)));
  assert.equal(read().dang,item.price);
  assert.equal(prices.history(id).length,0);
  fake.fail = false;
  fake.lost = true;
  await assert.rejects(save(trio),/Notion/);
  assert.equal(read().dang,item.price);
  fake.lost = false;
  await save(trio);
  assert.equal(fake.writes.length,1);
  await save({dang:trio.dang,up:null,web:null});
  assert.equal(fake.writes[1]['Giá up'].number,null);
  assert.equal(fake.writes[1]['Giá web'].number,null);
  assert.equal(read().up,null);
  assert.equal(read().web,null);
});
test('xung đột có hai lựa chọn, sửa lần nữa khi đang hỏi phải xác nhận lại',async t=>{
  const {save,read,fake,page} = three(t);
  const change = n=>{page.properties['Giá bán đề xuất '].number=n;page.last_edited_time=new Date(n).toISOString();};
  change(2600000);
  const ask = await save(trio).catch(e=>e);
  assert.equal(ask.http,409);
  assert.equal(ask.conflict.snapshot.dang,2600000);
  assert.equal(fake.columns.length,0);
  const resolve = {...ask.conflict,choice:'app'};
  change(2700000);
  const newer = await save(trio,{resolve}).catch(e=>e);
  assert.equal(newer.http,409);
  await save(trio,{resolve:{...newer.conflict,choice:'notion'}});
  assert.equal(read().dang,2700000);
  assert.equal(fake.writes.length,0);
  change(2800000);
  const last = await save(trio).catch(e=>e);
  await save(trio,{resolve:{...last.conflict,choice:'app'}});
  assert.equal(fake.writes.length,1);
  assert.equal(read().up,trio.up);
});
test('giá bán do chủ kho chọn, cho phép trùng số nội bộ ở đăng, up, web và ký gửi',async t=>{
  const {id,save,read,fake,db,store,prices} = three(t);
  const job = store.saveJob({title:'Mẫu',itemId:id});
  await save({...trio,up:COST,web:COST});
  assert.equal(read().up,COST);
  assert.equal(read().web,COST);
  const j=store.job(job), snapshot=store.upSnapshot(j);
  assert.equal(store.canSendUp(j,snapshot),true);
  await save({dang:COST,up:null,web:null});
  assert.equal(read().dang,COST);
  assert.equal(store.canSendUp(j,snapshot),false);
  assert.equal(store.canSendUp(j,store.upSnapshot(j)),true);
  db.db.prepare("UPDATE items SET cost=? WHERE id='other'").run(webPrice(trio.dang));
  await save({...trio,web:null});
  assert.equal(read().web,null);
  assert.equal(fake.writes.length,3);
  const kg=store.saveJob({title:'Ký gửi',kind:'kygui',price:trio.dang});
  await prices.setItemPrices('kg:'+kg,{dang:COST,up:webPrice(trio.dang)});
  assert.equal(store.rawUpPrice(store.job(kg)),webPrice(trio.dang));
  assert.equal(fake.writes.length,3);
  assert.ok(!Object.hasOwn(read(),'cost'));
});
test('chuyển giá web cũ đúng một lần, giữ lại khi Notion lỗi, không đụng cột khác',async t=>{
  const {id,settings,prices,read,fake} = three(t);
  settings.set('item:'+id,{hidden:false,override:trio.web});
  fake.fail=true;
  await prices.migrateOverrides();
  assert.equal(read().legacy,trio.web);
  assert.equal(read().web,null);
  fake.fail=false;
  await prices.migrateOverrides();
  await prices.migrateOverrides();
  assert.deepEqual(fake.writes,[{'Giá web':{number:trio.web}}]);
  assert.deepEqual(settings.get('item:'+id),{hidden:false});
  assert.equal(read().web,trio.web);
});
test('giá riêng cho up, kiểm lại cả hai giá trước khi gửi, ký gửi chỉ lưu cục bộ',async t=>{
  const {id,store,prices,save,fake} = three(t);
  const job = store.saveJob({title:'Mẫu',itemId:id,captions:{ba:'Chốt {giá}'},firstTexts:['Giá {giá}'],upTexts:['Up {giá}']});
  const p = {id:1,jobId:job,acc:'ba'}, j = store.job(job), s = store.settings();
  await save(trio);
  assert.equal(store.captionFor(j,'ba').text,'Chốt 7m5');
  assert.equal(store.commentText(p,'first',s,store.priceOf(j)),'Giá 7m5');
  assert.equal(store.upComment(p,s).text,'Up 900k');
  const snapshot = store.upSnapshot(j);
  assert.equal(snapshot.up,900000);
  assert.equal(store.canSendUp(j,snapshot),true);
  await save({...trio,up:null});
  assert.equal(store.rawUpPrice(j),trio.dang);
  assert.equal(store.upComment(p,s).text,'Up 7m5');
  store.saveJobTexts(job,{upTexts:['Lên {giá mx}']});
  assert.match(store.upComment(p,s).text,/^Lên 7/);
  assert.equal(store.canSendUp(j,snapshot),false);
  assert.equal(store.stalePricePosts(j).change.newPrice,trio.dang);
  const calls = fake.calls, kg = store.saveJob({title:'Ký gửi',kind:'kygui',price:2000000});
  await prices.setItemPrices('kg:'+kg,{dang:trio.dang,up:trio.up});
  assert.equal(store.rawPrice(store.job(kg)),trio.dang);
  assert.equal(store.rawUpPrice(store.job(kg)),trio.up);
  await assert.rejects(prices.setItemPrices('kg:'+kg,trio),/Ký gửi/);
  assert.equal(fake.calls,calls);
});

test('Giá chia hai tab theo bài đang bật, gộp trùng, bỏ lưu trữ và tính cả ký gửi với bài tổng',t=>{
  const {db,id,store,prices}=three(t);
  const draft=store.saveJob({title:'Nháp',itemId:id,active:false});
  const kg=store.saveJob({title:'Ký gửi',kind:'kygui',price:1800000,active:true});
  const rows=()=>prices.list(), active=()=>rows().filter(r=>r.posting).map(r=>r.id).sort();
  assert.deepEqual(active(),['kg:'+kg]);
  const enabled=store.saveJob({title:'Bài lẻ',itemId:id,active:true});
  assert.deepEqual(active(),[id,'kg:'+kg]);
  db.db.prepare("UPDATE pjob SET active=1 WHERE id=?").run(draft);
  assert.equal(rows().filter(r=>r.id===id).length,1);
  db.db.prepare('UPDATE pjob SET archivedAt=1 WHERE id=?').run(enabled);
  db.db.prepare("UPDATE pjob SET status='daban' WHERE id=?").run(draft);
  db.db.prepare('UPDATE pjob SET active=0 WHERE id=?').run(kg);
  assert.deepEqual(active(),[]);
  const bundle=store.saveJob({title:'Bài tổng',kind:'tong',active:true});
  db.db.prepare('UPDATE pjob SET members=? WHERE id=?').run(JSON.stringify([{itemId:id},{itemId:'other'}]),bundle);
  assert.deepEqual(active(),[id,'other']);
  db.db.prepare("UPDATE items SET status='Đã bán' WHERE id='other'").run();
  assert.deepEqual(active(),[]);
  assert.equal(rows().length,2);
});

test('giá phụ theo bài, ô lồng, thiếu giá, ghi lịch sử và nhận lại từ Kho',t=>{
  const {store,job,db}=fixture(t);
  const extraPrices=[{key:'Chuôi',price:'5tr2'},{key:'ngọn',price:'950k'}];
  store.saveJob({...job(),extraPrices,captions:{ba:'{Bộ {giá}, chuôi {giá chuôi mx}|Ngọn {giá ngọn}}'}});
  const f=store.captionFor(job(),'ba');
  assert.equal(f.missing,false);
  assert.match(spin(f.text,()=>0),/^Bộ 2m5, chuôi 5mx/);
  assert.equal(spin(f.text,()=>.99),'Ngọn 950k');
  assert.ok(P.fillPrices('{giá foo}',store.priceContext(job())).missing);
  assert.throws(()=>P.extraPrices([{key:'a|b',price:'1m'}]));
  assert.equal(db.db.prepare("SELECT newPrice FROM item_price_log WHERE kind='phu:chuôi'").get().newPrice,5200000);
  db.db.prepare("UPDATE pjob SET extraRef='a'").run();
  require('../src/job-prices').pull(db.db,'item-a',JSON.stringify({a:[{key:'chuôi',price:5300000}]}));
  assert.equal(job().extraPrices[0].price,5300000);
});
test('Giá phụ Radar tạo riêng một cột, giữ bài khác và từ chối ghi đè khi lệch',async()=>{
  const J=require('../src/job-prices'),source='a'.repeat(32),id='b'.repeat(32);
  const schema={},page={parent:{data_source_id:source},properties:{}},writes=[];
  const api=require('../src/web/notion').connection({getSettings:()=>({notionSyncedSource:source})},{writableScope:()=>source,notionWrites:0},async(_,url,method,body)=>{
    const table=url.includes('data_sources');
    if(method==='PATCH'){
      writes.push(Object.keys(body.properties));
      if(table)schema[J.column]={type:'rich_text'};
      else page.properties[J.column]={...body.properties[J.column],type:'rich_text'};
    }
    return table?{properties:schema}:page;
  });
  const next=[{key:'ngọn',price:1100000}];
  await api.jobExtras(id,'a',[],next);
  await api.jobExtras(id,'b',[],next);
  assert.deepEqual(writes,[[J.column],[J.column],[J.column]]);
  assert.deepEqual(J.decode(J.parsePage(page.properties[J.column])),{a:next,b:next});
  await assert.rejects(api.jobExtras(id,'a',[],[]),/vừa đổi/);
});

test('giá tay đổi lúc lưu, giữ lại khoảng khớp hai giá và nhận giá cũ khi đồng bộ',t=>{
  const {db,store,setPrice,job}=fixture(t);
  setPrice(7500000);
  store.saveJob({...job(),captions:{ba:'Nguyên cây 7m5, chuôi lẻ 5m2'},extraPrices:[{key:'chuôi',price:5200000}]});
  assert.equal(job().captions.ba,'Nguyên cây {giá}, chuôi lẻ {giá chuôi}');
  db.db.prepare("UPDATE pjob SET captions=? WHERE id=?").run(JSON.stringify({ba:'Bộ 7mX'}),job().id);
  setPrice(8200000);
  assert.equal(job().captions.ba,'Bộ {giá mx}');
  assert.match(spin(store.captionFor(job(),'ba').text,()=>0),/8mx/);
  const r=P.convertText('5mx',{main:8200000,up:5400000,extra:job().extraPrices});
  assert.equal(r.text,'5mx');
  assert.equal(r.unsure.length,1);
});
test('nâng cấp một lần trên 16 bài, 12 tự đổi và 4 chờ xem lại',t=>{
  const {store,job,db}=fixture(t);
  for(let i=1;i<16;i++)store.saveJob({...job(),id:0,title:'Mẫu '+i});
  db.db.prepare("UPDATE pjob SET captions=CASE WHEN id%4=0 THEN ? ELSE ? END").run(JSON.stringify({ba:'3m5'}),JSON.stringify({ba:'2mx'}));
  db.saveSettings({captionPrice512:false});
  const updated=new PostStore(db);
  assert.equal(updated.jobs().filter(j=>j.captions.ba==='{giá mx}').length,12);
  assert.equal(updated.jobs().filter(j=>updated.priceTextReport(j).unsure.length).length,4);
});

test('giá gõ tay khác chỉ cảnh báo, ưu tiên giá mới cho lượt up sau giảm',t=>{
 const {db,store,job,publish}=fixture(t);
 const id=publish('2m5');
 const post=db.db.prepare('SELECT * FROM ppost WHERE id=?').get(id);
 const s={...store.settings(),upTexts:['bình thường'],upPriceTexts:['còn {giá}']};
 assert.equal(store.upComment(post,s).text,'bình thường');
 db.db.prepare("UPDATE items SET price=2200000").run();
 assert.match(store.priceWarning(job(),'Giá 2m5'),/Vẫn gửi/);
 assert.equal(store.priceWarning(job(),'Giá 2m2'),'');
 assert.equal(store.upComment(post,s).text,'còn 2m2');
 assert.equal(store.job(job().id).active,1);
});
