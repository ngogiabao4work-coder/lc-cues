import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {Workshop, token, today} from '../src/store.js';

const product={code:'LC-1',name:'Cơ mẫu',photo:'/images/demo.webp',status:'ban'};
const sale={code:product.code,reference:'hd-01',day:today(),price:2500000,deposit:0,shipping:0};

function workshop(t) {
  const store=new Workshop(':memory:',{products:[{...product}]});
  t.after(()=>store.close());
  return store;
}

function twoWindows(t) {
  const dir=mkdtempSync(join(tmpdir(),'.lc-test-'));
  const file=join(dir,'store.sqlite');
  const first=new Workshop(file,{products:[product]});
  const second=new Workshop(file,{products:[product]});
  t.after(()=>{
    first.close();
    second.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return [first,second];
}

// Cho cửa sổ thứ hai ghi ngay giữa lần đọc và lần ghi của cửa sổ đầu.
function afterRead(t,store,method,write) {
  const read=store[method].bind(store);
  t.mock.method(store,method,id=>{
    const snapshot=read(id);
    write(snapshot);
    return snapshot;
  },{times:1});
}

test('Xóa phiếu cuối cùng không khiến đường dẫn cũ trỏ vào khách khác',t=>{
  const store=workshop(t);
  const first=store.create({key:token(),note:'Tìm cơ'},[],true);
  store.editLead(first.id,{revision:1,remove:true});
  const second=store.create({key:token(),note:'Tìm ngọn'},[],true);
  assert.notEqual(first.id,second.id);
  assert.throws(()=>store.editLead(first.id,{revision:1,remove:true}),{status:404});
  assert.equal(store.lead(second.id).notes,'Tìm ngọn');
});

test('Gửi lại phiếu chấp nhận đổi thứ tự trường, phân biệt các tệp ảnh',t=>{
  const store=workshop(t);
  const form={key:token(),kind:'trade',intent:'unsure',condition:'unknown',contact:'Khách thử',angles:['full','joint']};
  const photos=[Buffer.from('abc'),Buffer.from('def')];
  const first=store.create(form,photos);
  const reordered=Object.fromEntries(Object.entries(form).reverse());
  assert.deepEqual(store.create(reordered,photos),first);
  assert.throws(()=>store.create(form,[Buffer.from('ab'),Buffer.from('cdef')]),{status:409});
  assert.throws(()=>store.create({...form,angles:['joint','full']},photos),{status:409});
  assert.equal(store.listLeads().rows.length,1);
});

test('Lỗi giữa lúc lưu ảnh hoặc lập hóa đơn cho phép gửi lại từ đầu',t=>{
  const store=workshop(t);
  store.db.exec("CREATE TRIGGER stop_photo BEFORE INSERT ON photos WHEN NEW.seq=1 BEGIN SELECT RAISE(FAIL,'photo'); END");
  const form={key:token(),kind:'trade',intent:'unsure',condition:'unknown',contact:'Khách thử'};
  const photos=[Buffer.from('abc'),Buffer.from('def')];
  assert.throws(()=>store.create(form,photos),/photo/);
  assert.equal(store.listLeads().rows.length,0);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM photos').get().n,0);
  store.db.exec('DROP TRIGGER stop_photo');
  const lead=store.create(form,photos);
  assert.deepEqual(store.image(lead.id,1),photos[1]);

  store.db.exec("CREATE TRIGGER stop_sale AFTER INSERT ON records BEGIN SELECT RAISE(FAIL,'sale'); END");
  assert.throws(()=>store.issue(sale),/sale/);
  assert.equal(store.records().rows.length,0);
  assert.equal(store.available().length,1);
  store.db.exec('DROP TRIGGER stop_sale');
  assert.equal(store.issue(sale).receipt.code,product.code);
});

test('Cửa sổ đang sửa hoặc xóa phải tải lại khi phiếu vừa được cập nhật',t=>{
  const [first,second]=twoWindows(t);
  const {id}=first.create({key:token(),note:'Tìm ngọn'},[],true);
  for(const change of [{stage:'closed'},{remove:true}]){
    const {revision}=first.lead(id);
    afterRead(t,first,'lead',()=>second.editLead(id,{revision,internal:'Ghi chú '+revision}));
    assert.throws(()=>first.editLead(id,{revision,...change}),{status:409});
    assert.equal(first.lead(id).internal,'Ghi chú '+revision);
    assert.equal(first.lead(id).stage,'new');
  }
});

test('Thao tác đang chờ không thể khôi phục QR hoặc ghi đè phiên bản mới hơn',t=>{
  const [first,second]=twoWindows(t);
  const {id}=first.issue(sale);
  for(const action of ['service','renew','revoke','void']){
    const current=first.record(id);
    afterRead(t,first,'record',()=>second.editRecord(id,{revision:current.revision,action:'revoke'}));
    assert.throws(()=>first.editRecord(id,{revision:current.revision,action,day:sale.day,kind:'Vệ sinh'}),{status:409});
    assert.throws(()=>first.share(current.token),{status:404});
    const revoked=first.record(id);
    assert.equal(revoked.token,null);
    assert.equal(revoked.revision,current.revision+1);
    assert.deepEqual(revoked.services,[]);
    first.editRecord(id,{action:'renew',revision:revoked.revision});
  }
});

test('Mở lại hóa đơn giữ ảnh và tên lúc bán ngay cả khi danh mục đã thay đổi hoặc mất mã',t=>{
  const store=workshop(t);
  const row=store.issue(sale);
  store.catalog.products[0].name='Đã đổi tên';
  store.catalog.products[0].photo='/images/other.webp';
  assert.deepEqual(store.issue({...sale,reference:'HD-01'}),row);
  store.catalog.products=[];
  const revoked=store.editRecord(row.id,{action:'revoke',revision:row.revision});
  assert.deepEqual(store.issue(sale),revoked);
  assert.throws(()=>store.issue({...sale,price:3000000}),{status:409});
  store.editRecord(row.id,{action:'void',revision:revoked.revision});
  assert.throws(()=>store.issue(sale),{status:409});
});

test('Chặn thông tin liên hệ, dãy số riêng tư và lời nhắn quá dài trên hồ sơ QR',t=>{
  const store=workshop(t);
  for(const careText of ['Gọi 090 123-45.67','Zalo +84 (90) 123 4567','a.b@example.com','CCCD １２３４５６７８９','Cọc 500.000 đ','a'.repeat(451)]){
    assert.throws(()=>store.issue({...sale,careText}),{status:400,message:/Điều kiện hỗ trợ/});
  }
  const careText='Kiểm tra sau 30 ngày. Thay đầu tẩy 12,5 mm.';
  const row=store.issue({...sale,careText});
  assert.equal(store.share(row.token).careText,careText);
});
