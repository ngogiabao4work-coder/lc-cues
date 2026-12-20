import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile} from '../src/inventory.js';

const photo = hash => ({thumb:'/img/' + hash + '-600.webp', src:'/img/' + hash + '-1600.webp'});
const images = ['a', 'b', 'a', 'd'].map(letter => photo(letter.repeat(64)));
const props = {
  name:'Cơ mẫu', status:'ban', displayPrice:500000, type:'Nguyên bộ', brand:'',
  joint:'Radial', material:'Gỗ', tipMm:'12.5', condition:'95'
};

function fixture(codes = ['001']) {
  const web = {products:codes.map(code => ({
    code, ...props, photos:structuredClone(images), tipMm:12.5, condition:95
  })), sold:[{code:'002'}]};
  const photos = [...new Set(images.slice(0, 3).map(p => '/images/' + p.thumb.slice(5, 29) + '.webp'))];
  const local = {products:codes.map(code => ({code, ...props, photo:photos[0], photos:[...photos]}))};
  return [local, web, structuredClone(web)];
}

test('Đối chiếu bản cũ, cùng ảnh khác mã, giữ thứ tự Pocket và chỉ xuất trường công khai', () => {
  const [local, web, radar] = fixture(['K03', '001']);
  const expected = structuredClone(local.products);
  web.products.reverse();
  radar.products[1].name = props.name.normalize('NFD');
  for (const c of [local, web, radar]) Object.assign(c.products[0], {cost:123456789, privateNote:'nội bộ'});
  const inputs = [local, web, radar];
  const copy = structuredClone(inputs);
  const result = reconcile(...inputs);
  assert.deepEqual(result, {products:expected, conflicts:[]});
  result.products[0].photos.pop();
  assert.deepEqual(inputs, copy);
});

test('Mã trùng hoặc thiếu ở một nguồn chỉ chặn mã liên quan, kể cả khi đồng thời nằm trong sold', () => {
  const inputs = fixture(['001','003','004','005','006']);
  inputs[0].products.push({...inputs[0].products[0]});
  inputs[1].sold.push({code:'003'});
  inputs[2].products.splice(2, 1);
  inputs[0].products.splice(3, 1);
  const {products, conflicts} = reconcile(...inputs);
  assert.deepEqual(products.map(p => p.code), ['006']);
  assert.deepEqual(conflicts.map(p => p.code).sort(), ['001','003','004','005']);
  assert.ok(conflicts.every(c => Object.keys(c).length === 2 && c.reason));
});

test('Loại trạng thái thiếu, đã bán, ẩn, đang giữ từ bất kỳ nguồn nào', () => {
  for (const i of [0,1,2]) {
    for (const update of [{status:undefined}, {status:'daban'}, {hidden:true}, {prefs:{hidden:true}},
        {sold:true}, {held:true}, {reserved:true}]) {
      const inputs = fixture();
      Object.assign(inputs[i].products[0], update);
      assert.equal(reconcile(...inputs).products.length, 0);
    }
    const inputs = fixture();
    inputs[i].held = ['001'];
    assert.equal(reconcile(...inputs).products.length, 0);
  }
});

test('Mã được dùng lại, mất khóa hoặc trùng khóa đều cần xác minh', () => {
  const inputs = fixture();
  const [local, web, radar] = inputs.map(c => c.products[0]);
  web.unitKey = 'b'.repeat(32);
  assert.equal(reconcile(...inputs).products.length, 0);
  radar.unitKey = web.unitKey;
  assert.equal(reconcile(...inputs).products[0].unitKey, web.unitKey);
  local.unitKey = 'a'.repeat(32);
  assert.equal(reconcile(...inputs).products.length, 0);
  delete radar.unitKey;
  delete web.unitKey;
  assert.equal(reconcile(...inputs).products.length, 0);
  delete local.unitKey;
  web.id = 'first';
  radar.id = 'second';
  assert.equal(reconcile(...inputs).products.length, 0);
  const repeated = fixture(['001','003']);
  for (const c of repeated) for (const p of c.products) p.unitKey = 'a'.repeat(32);
  assert.equal(reconcile(...repeated).conflicts.length, 2);
});

test('Đổi tên, ren, giá hoặc sai định dạng giá không chuyển thành giá liên hệ', () => {
  for (const update of [{name:'Khác'}, {joint:'Uni-Loc'}, {displayPrice:0}, {displayPrice:null},
      {displayPrice:490000}, {displayPrice:'500000'}, {displayPrice:undefined}, {displayPrice:-1}]) {
    const inputs = fixture();
    Object.assign(inputs[1].products[0], update);
    assert.equal(reconcile(...inputs).conflicts.length, 1);
  }
  const inputs = fixture();
  for (const c of inputs) c.products[0].displayPrice = null;
  assert.equal(reconcile(...inputs).products[0].displayPrice, null);
});

test('Kiểm tra cả bộ ảnh gốc, hậu tố băm, ảnh thu nhỏ và đường dẫn được phép', () => {
  for (const edit of [
    (l,w,r) => { r.photos[3] = photo('c'.repeat(64)); },
    (l,w,r) => { r.photos[1] = photo('b'.repeat(63) + '1'); },
    (l,w) => { w.photos[0].src = images[1].src; },
    (l,w,r) => { w.photos[1] = r.photos[1] = photo('a'.repeat(63) + 'c'); },
    (l,w) => { w.photos = []; },
    l => { l.photo = '/private/x'; },
    l => { l.photos[1] = 'x'; }
  ]) {
    const inputs = fixture();
    edit(...inputs.map(c => c.products[0]));
    assert.equal(reconcile(...inputs).products.length, 0);
  }
});

test('Thiếu danh mục hoặc cấu trúc sai dừng đối chiếu, không coi là kho rỗng', () => {
  const [local, web] = fixture();
  for (const invalid of [undefined, {}, {products:'x'}, {products:[{code:1}]}, {...web,held:'001'}, {...web,sold:[{}]}]) {
    assert.throws(() => reconcile(local, web, invalid));
  }
});
