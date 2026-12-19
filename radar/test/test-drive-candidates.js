'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {classifyFolders} = require('../src/drive-candidates');
const {catKey, ROOTS} = require('../src/drive');

function folder(name, catName = '1. Ngọn', where = 'kho') {
  return {dir:[ROOTS[where], catName, name].join('/'), name, catName, where,
    cat:catKey(catName), photos:['01.JPG', '02.png', '03.webp']};
}
function classify(folders, items = [], links = new Map()) {
  return classifyFolders(items, folders, links);
}

test('Tạo tên theo loại và giữ tên đã có loại, chỉ trả số ảnh hợp lệ', () => {
  const rows = classify([folder('Nova Z17'), folder('Bao Orion xanh', '6. Bao'),
    folder('Ngọn phá Solar 450', '3. Phá'), folder('Eclipse A45','7. Nguyên bộ')]);
  assert.deepEqual(rows.map(r => [r.title,r.kind]), [
    ['Ngọn Nova Z17','new'], ['Bao Orion xanh','new'], ['Ngọn phá Solar 450','new'],
    ['Nguyên bộ Eclipse A45','new']
  ]);
  assert.deepEqual(rows[0], {dir:'Kho/1. Ngọn/Nova Z17', name:'Nova Z17', title:'Ngọn Nova Z17',
    catName:'1. Ngọn', photos:3, kind:'new', reason:'', matches:[]});
});

test('Loại bỏ hàng bán, ký gửi và liên kết cũ, kể cả khi mã Notion đã biến mất', () => {
  const a = folder('Alpha A13'), b = folder('Beta B23');
  const links = new Map([['gone',{dir:a.dir.toLowerCase(), manual:true}], ['b',{dir:b.dir, manual:false}]]);
  assert.deepEqual(classify([a,b,folder('K03 Đỏ'),folder('KG09 Xanh'),folder('SGC Đen'),
    folder('Mẫu thử','Ký gửi'),folder('Nova Z17','1. Ngọn','ban'),{...a, where:'kg'}], [], links), []);
});

test('Chặn sai đường dẫn và ảnh không dùng được, không mở tệp để đếm', () => {
  const a = folder('Alpha A13');
  for (const f of [folder('..'), folder('Alpha','..'), folder('a\\b'), folder('~a'), folder('a\u0000b'),
    {...a,dir:'Đã Bán/1. Ngọn/Alpha A13'}, {...a,dir:'Kho/1. Ngọn/Alpha A130'},
    {...a,photos:[]}, {...a,photos:['../photo.JPG','a.mp4','x.HEIC','.tmp.jpg','a.jpg.tmp']}]) {
    const [row] = classify([f]);
    assert.equal(row.kind,'blocked',f.dir);
    assert.ok(row.reason);
  }
});

test('Tên tạm, khác loại, mã không tồn tại hoặc chứa nội dung nội bộ đều bị chặn', () => {
  for (const name of ['Ngọn', 'Thư mục mới (2)', 'Untitled 4', 'Ảnh 1', 'Alpha - Copy', 'Chuôi Alpha A1',
    '051 Alpha', '099-Alpha', 'Nova khách gửi', 'Nova thu 2m5', 'Nova - 750k', 'Nova 123 456 789',
    'Nova ai@example.com', 'Nova ghi chú nội bộ', 'Nova đã bán']) {
    assert.equal(classify([folder(name)])[0].kind,'blocked',name);
  }
  assert.equal(classify([folder('Nova Blue', 'Khác')])[0].kind,'review');
});

test('Cùng mã hoặc tên kể cả món đã bán và mã bị tách dấu, chỉ trả trường phục vụ đối chiếu', () => {
  const sold = {id:'a', name:'Ngọn Nova ZZ-07', stt:8, status:'Đã bán'};
  const items = [{...sold, cost:999, price:333, customerIds:['a'], webSpec:'private'}];
  for (const name of ['008 Orion Blue','NOVA ZZ07','Ngon Nova ZZ 07']) {
    const [row] = classify([folder(name)],items);
    assert.equal(row.kind,'blocked',name);
    assert.deepEqual(row.matches,[sold]);
  }
});

test('Biến thể cùng mã mẫu hoặc tên gần giống phải kiểm tra, không nối theo tên tự động', () => {
  const item = {id:'old',name:'Ngọn Nova ZZ07 đen',status:'Đã bán',stt:22};
  const [row] = classify([folder('ZZ7 xanh tẩy mềm')],[item]);
  assert.equal(row.kind,'review');
  assert.deepEqual(row.matches,[item]);
  const [other] = classify([folder('Orion Carbon Xám')],[{...item,name:'Ngọn Orion Carbon'}]);
  assert.equal(other.kind,'review');
});

test('Trùng tên với thư mục đã nối hoặc đã bán bị chặn, hai thư mục cùng mẫu phải kiểm tra', () => {
  const existing = folder('034 Ngọn Orion C55', '1. Ngọn', 'ban');
  const dir = folder('orion C-55');
  const links = new Map([['a',{dir:existing.dir, manual:true}]]);
  const [row] = classify([dir,existing],[],links);
  assert.equal(row.kind,'blocked');
  const variants = [folder('Orion C55 đỏ'),folder('Orion C55 xanh')];
  assert.deepEqual(classify(variants).map(r => r.kind),['review','review']);
  assert.deepEqual(classify([...variants].reverse()).map(r => r.kind),['review','review']);
});
