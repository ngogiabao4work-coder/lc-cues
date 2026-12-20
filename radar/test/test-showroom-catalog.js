'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {lookup, categories, featured, related, price} = require('../src/web/template/assets/catalog-tools');

const make = (code, type, amount, extras={}) => ({
  code,type,displayPrice:amount,brand:'Peri',name:'Mẫu thử',photos:[{src:code}],...extras
});
const one = make('001','Chuôi',2000000,{joint:'Uni-Loc',jointVerified:true});
const two = make('002','Chuôi',3000000,{joint:'Radial'});
const three = make('K01','Phá nhảy',null);
const all = [one,two,three];
test('Mã ký gửi, tên không dấu, giá trống và bộ lọc ren xác minh',()=>{
  assert.deepEqual(lookup(all,{query:'#1'}),[one]);
  assert.deepEqual(lookup(all,{query:'#k01'}),[three]);
  assert.deepEqual(lookup(all,{query:'mau thu',category:'Ngọn'}),[]);
  assert.deepEqual(lookup(all,{pin:'uniloc'}),[one]);
  assert.deepEqual(lookup(all,{pin:'radial'}),[]);
  assert.deepEqual(lookup(all,{min:2000000,max:3000000,sort:'low'}),[one,two]);
  assert.deepEqual(lookup(all,{sort:'high'}),[two,one,three]);
  assert.deepEqual(categories(three),['Phá','Nhảy']);
  assert.equal(price({...one,status:'daban'}),0);
  assert.deepEqual(lookup(all,{ready:true,category:'Chuôi'},new Set(['002'])),[one]);
});
test('Chọn ảnh đại diện tránh lặp, vẫn chọn được từng mã và tôn trọng tắt nổi bật',()=>{
  const repeat = {...one,code:'004'};
  const list = [one,repeat,two];
  const held = new Set(['002']);
  assert.deepEqual(featured(list,{},held),[one]);
  assert.deepEqual(featured(list,{codes:['004','002']},held),[repeat]);
  assert.deepEqual(featured(list,{show:false},held),[]);
  assert.deepEqual(related(one,list,held),[repeat]);
});
