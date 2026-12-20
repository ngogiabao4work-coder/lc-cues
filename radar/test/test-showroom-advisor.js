'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {budgetOf,parseQuery,recommend,signature,distance} = require('../src/web/template/assets/advisor');

const base = {
  status:'ban', type:'Chuôi', name:'Peri PS-05', code:'001', brand:'Peri',
  displayPrice:5200000, condition:94, joint:'Radial', jointVerified:true,
  profile:{buttG:430,straightness:'slight',marks:[{label:'Vết trầy'}]}
};
const products = [
  base,
  {...base, code:'002', name:'Mezz EC9', brand:'Mezz', displayPrice:7e6, joint:'Wavy II', profile:{buttG:419}},
  {...base, code:'003', name:'Peri PS050', jointVerified:false, displayPrice:3e6, profile:{}},
  {...base, code:'004', name:'Ngọn Predator Revo', type:'Ngọn', brand:'Predator', material:'Carbon',
    displayPrice:4200000, joint:'Uni-loc', tipMm:12.4, condition:96, profile:{shaftG:92}},
  {...base, code:'005', name:'Ngọn gỗ', type:'Ngọn', brand:'', material:'Gỗ', tipMm:12.4, profile:{}},
  {...base, code:'006', name:'Cơ phá', type:'Phá', brand:'', joint:'3/8x10', condition:99, profile:{}},
  {...base, code:'007', name:'Cây phá nhảy', type:'Phá nhảy', brand:'', condition:96, joint:'3/8x11', profile:{}},
  {...base, code:'K01', name:'Cơ nguyên cây', type:'Full cây', brand:'', displayPrice:10e6, profile:{weightG:540}},
  {...base, code:'008', name:'Bao da', type:'Bao', brand:'', displayPrice:960000, joint:'', profile:{}}
];
const codes = (query, options) => recommend(products,query,options).results.map(p => p.code);

test('Giải được khoảng tiền Việt và số tiền viết tắt, bỏ qua số ren, mã cây và cỡ tẩy', () => {
  for (const [text, min, max] of [
    ['từ 5tr đến 7tr5',5e6,7500000], ['8–10 triệu',8e6,10e6],
    ['5.500.000đ - 6,75 triệu',5500000,6750000], ['tầm 3 triệu rưỡi',0,3500000],
    ['tối đa 8m5',0,8500000], ['tối đa 5',0,5e6], ['1 triệu 500k',0,1500000],
    ['1 triệu 50k',0,1050000], ['1tr5k',0,1005000],
    ['5 triệu 50 ngàn',0,5050000], ['5 triệu 50 nghìn',0,5050000],
    ['5tr 3/8x10',0,5000000], ['5 triệu 5/16×14',0,5000000],
    ['mã 200321',0,0], ['tối đa 5tr mã số 200321',0,5000000],
    ['tầm 7 củ',0,7e6], ['khoảng 7 tr 5',0,7500000], ['dưới 950k',0,950000],
    ['800–950k',800000,950000], ['từ 3.000.000',3e6,0], ['6tr trở lên',6e6,0],
    ['gậy #042 9tr 95%',0,9e6], ['ngọn 7tr 12,4mm',0,7e6],
    ['cơ 19oz ren 5/16×18',0,0], ['Revo 12.4mm',0,0], ['PS-05',0,0], ['#200321',0,0],
    ['Mã K02 ngọn 3/8x10',0,0], ['7mx',0,0], ['từ 500k tới 1m8',500000,1800000]
  ]) {
    const budget = budgetOf(text);
    assert.deepEqual([budget.min,budget.max],[min,max],text);
  }
});

test('Khoảng giá có cận mở giữ cả hai mốc, kể cả khi khách chỉ ghi đơn vị ở cuối', () => {
  assert.deepEqual(codes('Chuôi Peri từ 5 đến dưới 7 triệu'),['001']);
  assert.deepEqual(codes('Chuôi từ 5tr2 tới dưới 7tr'),['001']);
  assert.deepEqual(codes('Chuôi trên 5tr2 đến 7tr'),['002']);
  assert.deepEqual(codes('Chuôi trên 5tr2 và dưới 7tr'),[]);
  assert.deepEqual(codes('Chuôi ≥5tr2 và ≤7tr'),['001','002']);
  assert.deepEqual(codes('Chuôi >5,2 đến 7 triệu'),['002']);
  assert.deepEqual(codes('Chuôi Peri tối đa 5 triệu 50 nghìn'),['003']);
  assert.deepEqual(codes('Cơ phá 5tr 3/8x10'),[]);
  assert.deepEqual(codes('Cơ phá 5tr2 3/8x10'),['006']);
  assert.deepEqual(recommend([{...base,code:'200321'}],'mã 200321').results.map(p=>p.code),['200321']);
});

test('Không lẫn thông tin ngọn đang giữ với chuôi cần mua, giá bù khác giá niêm yết', () => {
  const advice = recommend(products, 'Anh có 7 triệu, thích đánh đầm tay, đang dùng ngọn carbon, muốn tìm chuôi đẹp, ưu tiên Peri hoặc Mezz.');
  assert.equal(advice.criteria.material,'');
  assert.equal(advice.criteria.type,'Chuôi');
  assert.equal(advice.criteria.preferred,true);
  assert.equal(advice.results.length,3);
  assert.match(advice.notices.join(' '),/Cảm giác/);
  assert.deepEqual(codes('giu ngon Revo, tim chuoi Mezz 7tr'),['002']);
  assert.deepEqual(codes('đổi chuôi, ngọn cũ giữ lại, thích Mezz')[0],'002');
  assert.deepEqual(codes('ngọn carbon cho chuôi Peri ren Uni-Loc, 5tr'),['004']);
  const swap = parseQuery('đổi chuôi, bù thêm tối đa 3 triệu');
  assert.equal(swap.max,0);
  assert.equal(swap.trade,true);
  assert.equal(parseQuery('giữ ngọn, bù không quá 3 triệu').trade,true);
  assert.equal(parseQuery('đổi chuôi bù 2 đến 3 triệu').max,0);
  assert.deepEqual(codes('chuôi đang có ren Uni-loc muốn mua ngọn'),['004']);
});

test('Chỉ lọc ren chính xác đã xác nhận, không suy luận từ ren mặc định hoặc ren gần giống', () => {
  assert.deepEqual(codes('chuôi radial'),['001']);
  assert.deepEqual(codes('ngọn ren UniLoc'),['004']);
  assert.deepEqual(codes('chuôi ren Wavy2'),['002']);
  assert.deepEqual(codes('chuôi ren Wavy'),[]);
  assert.deepEqual(codes('chuôi ren Radial Pro'),[]);
  assert.deepEqual(codes('phá 3/8x10 modified'),[]);
  const wavy = [{...base,joint:'Wavy'}];
  assert.deepEqual(recommend(wavy, 'chuôi Wavy III').results,[]);
  assert.equal(recommend(wavy, 'chuôi Wavy 3 triệu').criteria.unknownJoint,false);
  assert.equal(recommend(wavy, 'chuôi Wavy 2 triệu').criteria.joint,'Wavy');
  assert.equal(recommend([{...base,joint:'Wavy III'}], 'chuôi Wavy III').results.length,1);
  assert.deepEqual(codes('phá 3/8-10'),['006']);
  assert.deepEqual(codes('pha nhay'),['007']);
  for (const value of [0,undefined,false,'true',1]) {
    const list = [{...base,jointVerified:value}];
    assert.deepEqual(recommend(list,'chuôi ren Radial').results,[]);
    const row = recommend(list,'chuôi').results[0];
    assert.ok(row.caveats.includes('Cần xác nhận ren'));
    assert.doesNotMatch(row.facts.join(' '),/Radial/);
  }
});

test('Giữ đúng giới hạn, loại, mã cây và model, bỏ qua món thiếu giá khi lọc ngân sách', () => {
  assert.deepEqual(codes('chuoi Mezz duoi 7 trieu'),[]);
  assert.deepEqual(codes('chuoi Mezz toi da 7tr'),['002']);
  assert.deepEqual(codes('Chuôi trên 7 triệu'),[]);
  assert.deepEqual(codes('chuôi Mezz <7tr'),[]);
  assert.deepEqual(codes('chuôi Mezz >=7tr'),['002']);
  assert.deepEqual(codes('Tu 5 den 7 trieu, chuoi'),['001','002']);
  assert.deepEqual(codes('chuôi không lấy Peri'),['002']);
  assert.deepEqual(codes('mình cần Peri ps05'),['001']);
  assert.deepEqual(codes('Peri ps 050'),['003']);
  assert.deepEqual(codes('#1'),['001']);
  assert.deepEqual(codes('mã K01'),['K01']);
  assert.deepEqual(codes('bao dưới 1tr'),['008']);
  assert.deepEqual(codes('ngon go'),['005']);
  assert.deepEqual(codes('hàng 7tr đến 5tr'),[]);
  assert.deepEqual(recommend([{...base,displayPrice:0}],'tầm 7tr').results,[]);
  assert.equal(recommend(products,'tư vấn giúp mình').unclear,true);
});

test('Đối chiếu tẩy, trọng lượng, tình trạng và công bố hạn chế theo hồ sơ thật', () => {
  assert.deepEqual(codes('ngọn 12,4 mm 95%'),['004']);
  assert.deepEqual(codes('nguyên bộ 19oz'),['K01']);
  assert.deepEqual(codes('ngọn 92g'),['004']);
  assert.deepEqual(codes('ngon 12.5mm'),[]);
  const results = recommend(products,'chuôi 430g').results;
  assert.equal(results.length,1);
  assert.match(results[0].caveats.join(' '), /Hơi cong.*đánh dấu/);
  assert.match(results[0].facts.join(' '), /430 g/);
});

test('Chỉ trả ba mã đang bán, loại mã đang giữ và đã bán, chặn trường nguồn riêng', () => {
  const input = [
    {...base, code:'031', status:'daban'},
    {...base, code:'032', status:undefined},
    {...base, code:'033', internal:'ghi chú riêng', profile:{internal:1234567}},
    {...base, code:'034'}
  ];
  const suggestion = recommend(input,'chuôi',{held:['034']});
  assert.deepEqual(suggestion.results.map(p=>p.code),['033']);
  assert.doesNotMatch(JSON.stringify(suggestion),/ghi chú riêng|1234567|internal/);
  assert.equal(codes('10tr').length,3);
  assert.deepEqual(codes('chuôi',{held:['001','002','003']}),[]);
});

test('Ảnh dùng màu và họa tiết, xét cả ràng buộc chữ và tình trạng giữ chỗ', () => {
  const buffer = new Uint8ClampedArray(48 * 48 * 4).fill(255);
  const white = signature(buffer);
  assert.equal(distance(white,signature(buffer)),0);
  for (let i=0; i<buffer.length; i+=4) buffer[i] = 0;
  const flat = signature(buffer);
  assert.ok(distance(white,flat) > 0);
  for (let i=0; i<buffer.length; i+=8) buffer[i] = 255;
  const stripes = signature(buffer);
  assert.notDeepEqual(stripes.slice(64),flat.slice(64));
  const distances = new Map([['001',0.4],['002',0.1],['003',0],['004',0.3]]);
  assert.deepEqual(codes('',{distances,held:['003']}),['002','004','001']);
  assert.deepEqual(codes('chuôi 6tr',{distances}),['003','001']);
});
