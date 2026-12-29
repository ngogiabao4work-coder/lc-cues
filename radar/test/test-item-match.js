'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const context = vm.createContext({window:{}, strip:s=>String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase()});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/item-match.js'),'utf8'),context);
const find = (query,row) => context.window.itemMatch(query)(row);
const cue = {code:'009',name:'Chuôi Cuetec mẫu thử',brand:'Cuetec',type:'Chuôi'};

test('tìm món theo mã, đảo từ, không dấu',()=>{
  for (const query of ['','009','#009','#9','9 cuetec','cuetec chuoi','CHUÔI','#9 mẫu']) assert.equal(find(query,cue),true,query);
  for (const query of ['010','#90','#19','cuetec 12']) assert.equal(find(query,cue),false,query);
});
test('#9 không ra món 019, món thiếu mã hay thiếu hãng vẫn tìm được theo tên',()=>{
  assert.equal(find('#9',{code:'019',name:'Ngọn thử'}),false);
  assert.equal(find('ngon thu',{code:null,name:'Ngọn thử'}),true);
  assert.equal(find('null',{code:null,name:'Ngọn thử'}),false);
});
