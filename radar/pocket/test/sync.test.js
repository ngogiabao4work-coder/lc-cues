import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inventorySync} from '../src/sync.js';
import {checkVersion,toShowroom,labSubmit} from '../src/lab.js';
import {createPocket} from '../src/http.js';

function item(code='064'){
  return {code,name:'Cơ mẫu '+code,status:'ban',displayPrice:4800000,
    photos:[{thumb:'/img/'+'a'.repeat(64)+'-600.webp'}],cost:111111,note:'private-test'};
}
async function setup(t){
  const dir=await mkdtemp(join(tmpdir(),'lc-sync-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const catalog={products:[]};
  const state={dir,catalog,items:[item()],status:null,calls:0,file:join(dir,'private/inventory-v1.json')};
  state.sources=async()=>{
    state.calls++;
    if(state.offline)throw Error('network error');
    const web={products:structuredClone(state.items),sold:state.sold??[]};
    return {web,radar:state.radar??structuredClone(web),status:state.status};
  };
  state.cacheImages=async (path,images)=>{
    assert.equal(path,dir);
    state.images=images;
    if(state.broken)throw Error('invalid image');
  };
  state.sync=await inventorySync(state);
  return state;
}

test('Chỉ lấy dữ liệu công khai, gộp đồng bộ và công bố cùng một lần',async t=>{
  const s=await setup(t);
  let publications=0;
  const run=()=>s.sync.run(async products=>{
    assert.equal(products.length,1);
    assert(s.sync.status().busy);
    publications++;
  });
  const first=run();
  const second=run();
  assert.equal(first,second);
  const report=await first;
  assert.equal(s.calls,1);
  assert.equal(publications,1);
  assert.equal(s.images.size,1);
  assert.equal(report.metadata.holds,false);
  assert.equal(report.metadata.matched,1);
  assert.equal(s.catalog.products[0].jointVerified,false);
  assert.doesNotMatch(await readFile(s.file,'utf8'),/private-test|111111/);
  checkVersion(s.sync,report.revision);
});

test('Giá đổi hai nguồn, chặn thao tác từ trang cũ và khóa khi quá 15 phút',async t=>{
  const s=await setup(t);
  const original=await s.sync.run();
  s.items[0].displayPrice=4200000;
  const next=await s.sync.run();
  assert.deepEqual(next.metadata.changes,[{code:'064',reason:'Đổi giá',before:4800000,after:4200000}]);
  assert.throws(()=>checkVersion(s.sync,original.revision),{status:409});
  checkVersion(s.sync,next.revision);
  s.catalog.asOf-=901000;
  assert.throws(()=>checkVersion(s.sync,next.revision),{status:409});
});

test('Showroom thử không nhận được kho thì lần mở sau vẫn dùng bản đã khớp',async t=>{
  const s=await setup(t);
  const old=await s.sync.run();
  s.items[0].displayPrice=4200000;
  const failed=await s.sync.run(async()=>{throw Error('Lỗi ghi thư mục thử')});
  assert.equal(failed.fresh,false);
  const restarted=await inventorySync(s);
  assert.equal(restarted.status().revision,old.revision);
  assert.equal(s.catalog.products[0].displayPrice,4800000);
});

test('Mất mạng, lỗi ảnh hoặc tệp hỏng đều không làm lộ giá cũ cho khách',async t=>{
  const s=await setup(t);
  const good=await s.sync.run();
  s.items[0].displayPrice=3500000;
  s.broken=true;
  assert.equal((await s.sync.run()).fresh,false);
  assert.equal(s.catalog.products[0].displayPrice,4800000);
  s.offline=true;
  const restart=await inventorySync(s);
  const failed=await restart.run();
  assert.equal(failed.lastGood,good.lastGood);
  assert.equal(failed.revision,good.revision);
  assert(!failed.fresh);
  assert.throws(()=>checkVersion(restart,good.revision),{status:409});
  const app=createPocket({file:':memory:',catalog:s.catalog,sync:restart,demo:true});
  t.after(()=>app.close());
  const {base}=await app.listen();
  const data=await (await fetch(base+'/api/catalog')).json();
  assert(data.cached);
  assert.deepEqual(data.products,[]);
  assert.equal((await fetch(base+'/api/sync')).status,401);
  assert.equal((await fetch(base+'/api/web')).status,401);
  await writeFile(s.file,'{"products":[]}');
  const invalid=await inventorySync(s);
  assert.equal(invalid.status().lastGood,null);
  assert.deepEqual(s.catalog.products,[]);
});

test('Tách trùng mã, chênh giá, đang giữ và đã bán khỏi danh sách đề xuất',async t=>{
  const s=await setup(t);
  s.items=['001','001','002','003','004','005'].map(item);
  s.status={ok:true,held:['003']};
  s.sold=[{code:'004'}];
  s.radar={products:structuredClone(s.items)};
  s.radar.products[2].displayPrice=2000000;
  const report=await s.sync.run();
  assert(report.fresh);
  assert(report.metadata.holds);
  assert.deepEqual(s.catalog.products.map(p=>p.code),['005']);
  assert.deepEqual(report.metadata.conflicts.map(p=>p.code).sort(),['001','002','003','004']);
});

test('Nhớ mã cũ đã biến mất, chặn tái sử dụng và mất khóa nhận diện',async t=>{
  const s=await setup(t);
  s.items[0].unitKey='a'.repeat(32);
  await s.sync.run();
  s.items=[];
  s.sold=[{code:'064'}];
  assert.equal((await s.sync.run()).metadata.matched,0);
  s.sold=[];
  s.items=[item()];
  const restart=await inventorySync(s);
  assert.equal((await restart.run()).metadata.matched,0);
  s.items[0].unitKey='b'.repeat(32);
  assert.equal((await restart.run()).metadata.matched,0);
  s.items[0].unitKey='a'.repeat(32);
  s.items[0].photos=[{thumb:'/img/'+'b'.repeat(64)+'-600.webp'}];
  assert.equal((await restart.run()).metadata.matched,1);
});

test('Dữ liệu cũ thiếu khóa, đổi ảnh hay tên phải xác minh lại',async t=>{
  const s=await setup(t);
  await s.sync.run();
  s.items[0].name='Khác';
  assert.equal((await s.sync.run()).metadata.matched,0);
  s.items[0]=item();
  s.items[0].photos.push({thumb:'/img/'+'b'.repeat(64)+'-600.webp'});
  assert.equal((await s.sync.run()).metadata.matched,0);
});

test('Không bật dịch vụ thử trên mạng hoặc sổ riêng. Chỉ chuyển trường khách đã đồng ý',()=>{
  for(const options of [{demo:false},{demo:true,host:'0.0.0.0'},{demo:true,file:'disk'}]){
    assert.throws(()=>createPocket({sync:{},file:':memory:',...options}),/đồng bộ thử/);
  }
  const request={key:crypto.randomUUID(),kind:'find',codes:['064','068'],need:'Thử',contact:'Mẫu',budget:6000000,notes:'private'};
  assert.throws(()=>toShowroom(request),/đồng ý/);
  const translated=toShowroom({...request,consent:true});
  assert.equal(translated.message,'#064 + #068\nThử');
  assert.equal(translated.kind,'inquiry');
  assert(!Object.hasOwn(translated,'notes'));
});

test('Hai tab gửi cùng nội dung, mất phản hồi rồi tải lại vẫn dùng UUID ban đầu',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const keys=[];
  const submit=labSubmit({async submit(input){
    keys.push(input.requestId);
    if(keys.length===1)throw Object.assign(Error('Mất phản hồi'),{status:502});
    return {id:input.requestId};
  }},db);
  const message=()=>({requestId:crypto.randomUUID(),contact:'Khách mẫu',message:'Xem ngọn',consent:true});
  const first=message();
  const pair=await Promise.allSettled([submit(first),submit(message())]);
  assert(pair.every(r=>r.status==='rejected'));
  assert.deepEqual(keys,[first.requestId]);
  const second=await submit(message());
  assert.equal(second.id,first.requestId);
  assert.equal((await submit(message())).id,first.requestId);
  assert.deepEqual(keys,[first.requestId,first.requestId]);
  assert.notEqual((await submit({...message(),contact:'Khách mẫu B'})).id,first.requestId);
});
