'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { notionDriveSold } = require('../src/match');
const { mockNotionSale, ITEM, INVENTORY, CSKH, RELATION } = require('./notion-sale-fixture');

const day = '2026-12-20';
const run = (mock, guard = () => true) => notionDriveSold('test', ITEM, INVENTORY, day, guard, mock.request);
const patches = mock => mock.calls.filter(c => c.method === 'PATCH');

for (const type of ['select','status']) {
  test('Drive → Notion · chỉ ghi trạng thái và ngày một lần, kiểu ' + type, async () => {
    const mock = mockNotionSale();
    const props = mock.pages[ITEM].properties;
    mock.stock['Trạng Thái'] = { type, [type]:{ options:[{name:'Đã bán'}] } };
    props['Trạng Thái'] = { type, [type]:{name:'Còn hàng'} };
    props['Giá Bán'].number = 42;
    props[RELATION].relation.push({id:'b'.repeat(32)});
    let guards = 0;
    const guard = () => {
      assert.equal(mock.calls.at(-1).path, '/v1/pages/' + ITEM);
      assert.equal(mock.calls.at(-1).method, 'GET');
      guards++;
      return true;
    };
    assert.deepEqual(await run(mock, guard), {date:day, changed:true, addedDate:true});
    assert.deepEqual(await run(mock, guard), {date:day, changed:false});
    assert.equal(guards, 1);
    assert.deepEqual(patches(mock), [{
      path:'/v1/pages/' + ITEM, method:'PATCH', body:{properties:{
        'Trạng Thái':{[type]:{name:'Đã bán'}}, 'Ngày Bán':{date:{start:day}}
      }}
    }]);
    assert.equal(props['Giá Bán'].number, 42);
    assert.deepEqual(props[RELATION].relation, [{id:'b'.repeat(32)}]);
  });
}

test('Drive → Notion · giữ nguyên ngày đã nhập, kể cả giờ và múi giờ', async () => {
  const mock = mockNotionSale();
  const old = '2026-12-18T22:30:00.000+07:00';
  mock.pages[ITEM].properties['Ngày Bán'].date = {start:old};
  assert.deepEqual(await run(mock), {date:old, changed:true, addedDate:false});
  assert.deepEqual(patches(mock)[0].body.properties, {'Trạng Thái':{select:{name:'Đã bán'}}});
});

test('Drive → Notion · đã bán nhưng thiếu ngày thì chỉ thêm ngày, không cần quyền CSKH', async () => {
  const mock = mockNotionSale();
  mock.pages[ITEM].properties['Trạng Thái'].select.name = 'Đã bán';
  mock.other.denied = true;
  delete mock.stock[RELATION];
  delete mock.stock['Giá Bán'];
  assert.deepEqual(await run(mock), {date:day, changed:true, addedDate:true});
  assert.deepEqual(patches(mock)[0].body.properties, {'Ngày Bán':{date:{start:day}}});
});

test('Drive → Notion · chặn ngày sai trước khi đọc kho', async () => {
  const mock = mockNotionSale();
  for (const invalid of ['2026-02-29', '20/12/2026', '', undefined]) {
    await assert.rejects(notionDriveSold('test', ITEM, INVENTORY, invalid, () => true, mock.request), {status:409});
  }
  assert.equal(mock.calls.length, 0);
});

test('Drive → Notion · ngừng ghi nếu sai trang, nguồn, trạng thái hoặc cấu trúc', async () => {
  for (const change of [
    page => { page.id = 'c'.repeat(32); },
    page => { page.parent.data_source_id = CSKH; },
    page => { page.archived = true; },
    page => { page.in_trash = true; },
    page => { page.properties['Trạng Thái'].select.name = 'Giữ cọc'; },
    page => { delete page.properties['Ngày Bán']; },
    page => { page.properties['Ngày Bán'].date = {}; },
    page => { page.properties['Ngày Bán'].date = {start:123}; },
    (_, stock) => { stock['Trạng Thái'].select.options = []; },
    (_, stock) => { stock['Trạng Thái'].select.options = {}; },
    (_, stock) => { stock['Ngày Bán'].type = 'rich_text'; }
  ]) {
    const mock = mockNotionSale();
    change(mock.pages[ITEM], mock.stock);
    await assert.rejects(run(mock), {status:409});
    assert.equal(patches(mock).length, 0);
  }
});

test('Drive → Notion · thay liên kết trong lúc đọc, buộc kiểm tra lại trước mỗi lần ghi', async () => {
  const mock = mockNotionSale();
  const offline = Object.assign(new Error('Tạm ngắt'), {status:429, retryAfter:5000});
  const fail = (...args) => {
    if (args[2] === 'PATCH') throw offline;
    return mock.request(...args);
  };
  await assert.rejects(run({request:fail}), error => error === offline);
  await assert.rejects(run(mock, () => false), {status:409});
  assert.equal(patches(mock).length, 0);
});

test('Drive → Notion · phản hồi ghi thành công nhưng dữ liệu đọc lại chưa khớp', async () => {
  const mock = mockNotionSale();
  mock.other.unverifiedPatch = true;
  await assert.rejects(run(mock), {status:409});
  assert.equal(patches(mock).length, 1);
});

test('Drive → Notion · mất phản hồi sau khi ghi, chạy lại không gửi PATCH trùng', async () => {
  const mock = mockNotionSale();
  const lost = (...args) => {
    const result = mock.request(...args);
    if (args[2] === 'PATCH') throw Object.assign(new Error('Mất phản hồi'), {status:504});
    return result;
  };
  await assert.rejects(run({request:lost}), {status:504});
  assert.deepEqual(await run(mock), {date:day,changed:false});
  assert.equal(patches(mock).length, 1);
});
