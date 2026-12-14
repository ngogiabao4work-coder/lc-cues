'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { compileTaxonomy } = require('../src/core');
const { buildCatalog } = require('../src/catalog/model');
const { fetchCatalogRows, ensureCatalogRow, ensureCatalogRowsForActiveJobs } = require('../src/catalog/notion-catalog');
const { INVENTORY, ITEM } = require('./notion-sale-fixture');

const DB = 'd'.repeat(32), SOURCE = 'b'.repeat(32), SECOND = 'c'.repeat(32);
const dashed = id => id.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
const item = { id: ITEM, name: 'Ngọn Revo 12.4', status: 'Còn hàng', price: 10500000 };
const token = 'gia-lap';

function pageFor(...ids) {
  return {
    parent: { data_source_id: dashed(SOURCE) }, last_edited_time: '2026-12-13T01:00:00Z',
    properties: {
      'Món kho': { type: 'relation', relation: ids.map(id => ({ id: dashed(id) })) },
      'Tên hiện trên web': { type: 'title', title: [{ plain_text: 'Ngọn ' }, { plain_text: 'Revo' }] },
      'Loại': { type: 'select', select: { name: 'Ngọn' } },
      'Hãng': { type: 'select', select: { name: 'Predator' } },
      'Tình trạng %': { type: 'number', number: 95 },
      'Ren': { type: 'select', select: { name: 'Radial' } },
      'Size ngọn (mm)': { type: 'number', number: 12.4 },
      'Chất liệu': { type: 'select', select: { name: 'Carbon' } },
      'Đầu tẩy': { type: 'rich_text', rich_text: [{ plain_text: 'M' }] },
      'Mô tả ngắn': { type: 'rich_text', rich_text: [{ plain_text: 'Ảnh ' }, { plain_text: 'thật' }] },
      'Giá bán': { type: 'number', number: 10500000 },
      'Hiện trên web': { type: 'checkbox', checkbox: true },
      'Giá thu': { type: 'number', number: 123456789 },
    },
  };
}

function mockCatalog(...pages) {
  const calls = [], writes = [];
  const schema = Object.fromEntries(Object.entries(pageFor().properties).map(([k, v]) => [k, { type: v.type }]));
  schema['Món kho'].relation = { data_source_id: dashed(INVENTORY) };
  function request(key, path, method = 'GET', body) {
    assert.equal(key, token);
    calls.push({ method, path, body: structuredClone(body) });
    if (path === '/v1/databases/' + DB && method === 'GET') return { data_sources: [{ id: dashed(SOURCE) }] };
    if (path === '/v1/data_sources/' + SOURCE && method === 'GET') return { properties: schema };
    if (path === '/v1/data_sources/' + SOURCE + '/query' && method === 'POST') {
      let result = pages;
      if (body.filter) {
        assert.equal(body.filter.property, 'Món kho');
        const id = body.filter.relation.contains;
        result = pages.filter(p => p.properties['Món kho'].relation.some(r => r.id.replaceAll('-', '') === id));
      }
      // Một dòng mỗi trang, kể cả khi có dòng đã tắt hiển thị.
      const start = Number(body.start_cursor || 0);
      const more = start + 1 < result.length;
      return { results: result.slice(start, start + 1), has_more: more, next_cursor: more ? String(start + 1) : null };
    }
    if (path === '/v1/pages' && method === 'POST') {
      assert.deepEqual(body.parent, { type: 'data_source_id', data_source_id: SOURCE });
      writes.push(body.properties);
      const page = pageFor(body.properties['Món kho'].relation[0].id);
      pages.push(page);
      return page;
    }
    assert.fail('Không được sửa hoặc xóa trang: ' + method + ' ' + path);
  }
  return { request, calls, writes, schema };
}

test('Đọc đủ trang, đúng tên cột tiếng Việt, bỏ dữ liệu riêng và ghép được với model PR1', async () => {
  const hidden = pageFor(SECOND);
  hidden.properties['Hiện trên web'].checkbox = false;
  hidden.properties['Giá bán'].number = null;
  hidden.properties['Hãng'].select = null;
  const mock = mockCatalog({ ...pageFor(), in_trash: true }, pageFor(ITEM), hidden, { ...pageFor(), archived: true });
  const rows = await fetchCatalogRows(token, dashed(DB), mock.request);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    'Món kho': ITEM, 'Tên hiện trên web': 'Ngọn Revo', 'Loại': 'Ngọn', 'Hãng': 'Predator',
    'Tình trạng %': 95, 'Ren': 'Radial', 'Size ngọn (mm)': 12.4, 'Chất liệu': 'Carbon',
    'Đầu tẩy': 'M', 'Mô tả ngắn': 'Ảnh thật', 'Giá bán': 10500000, 'Hiện trên web': true,
    updatedAt: Date.parse('2026-12-13T01:00:00Z'),
  });
  assert.equal(rows[1]['Món kho'], SECOND);
  assert.equal(rows[1]['Hiện trên web'], false);
  assert.equal(rows[1]['Giá bán'], null);
  assert.equal(rows[1]['Hãng'], '');
  assert.doesNotMatch(JSON.stringify(rows), /123456789/);
  rows[0]['Giá bán'] = 1200000; // Giá Catalog cũ không được thay đổi giá lấy từ Kho.
  const { products } = buildCatalog({
    items: [{ ...item, stt: 87 }], catalogRows: rows, itemdir: [{ itemId: ITEM, dir: 'Kho' }],
    drivedirs: [{ dir: 'Kho', photos: ['a.jpg'] }],
  });
  assert.equal(products[0].name, 'Ngọn Revo');
  assert.equal(products[0].webPrice, 10900000);
  assert.deepEqual(mock.writes, []);
});

test('Không ghép sai dòng thiếu liên kết, nối nhiều món hoặc còn liên kết chưa đọc hết', async () => {
  const truncated = pageFor(ITEM);
  truncated.properties['Món kho'].has_more = true;
  const mock = mockCatalog(pageFor(), pageFor(ITEM, SECOND), truncated);
  const rows = await fetchCatalogRows(token, DB, mock.request);
  assert.deepEqual(rows.map(row => row['Món kho']), [null, null, null]);
  assert.equal(await ensureCatalogRow(token, DB, item, mock.request), false);
  assert.deepEqual(mock.writes, []);
});

test('Tạo đúng một dòng từ giá đề xuất và từ điển Radar, không sao chép trường nội bộ', async () => {
  const mock = mockCatalog();
  const input = { ...item, cost: 123456789, customer: 'Khách mẫu', note: 'Riêng', soldPrice: 999 };
  const ensure = () => ensureCatalogRow(token, DB, input, mock.request);
  const created = await Promise.all([ensure(), ensure()]);
  assert.equal(created.filter(Boolean).length, 1);
  assert.equal(await ensure(), false);
  assert.deepEqual(mock.writes, [{
    'Tên hiện trên web': { title: [{ type: 'text', text: { content: item.name } }] },
    'Món kho': { relation: [{ id: ITEM }] },
    'Giá bán': { number: 10500000 },
    'Hiện trên web': { checkbox: true },
    'Loại': { select: { name: 'Ngọn' } },
    'Hãng': { select: { name: 'Predator' } },
  }]);
});

test('Giữ nguyên dòng đã ẩn, không đoán bừa khi thiếu giá, hãng hoặc loại', async () => {
  const hidden = pageFor(ITEM);
  hidden.properties['Hiện trên web'].checkbox = false;
  const mock = mockCatalog(hidden);
  assert.equal(await ensureCatalogRow(token, DB, { ...item, id: dashed(ITEM) }, mock.request), false);
  await ensureCatalogRow(token, DB, { id: SECOND, name: 'Mẫu chưa rõ', cost: 123456789 }, mock.request);
  assert.equal(mock.writes.length, 1);
  assert.deepEqual(mock.writes[0]['Giá bán'], { number: null });
  assert.equal(mock.writes[0]['Hãng'], undefined);
  assert.equal(mock.writes[0]['Loại'], undefined);
});

test('Dừng khi sai cột, sai nguồn Kho hoặc phân trang hỏng, không tạo dòng từ kết quả thiếu', async () => {
  const mock = mockCatalog();
  delete mock.schema['Giá bán'];
  await assert.rejects(ensureCatalogRow(token, DB, item, mock.request), /Giá bán/);
  await assert.rejects(fetchCatalogRows(token, DB, mock.request), /Catalog thiếu cột Giá bán/);
  mock.schema['Giá bán'] = { type: 'number' };
  mock.schema['Món kho'].relation.data_source_id = DB;
  await assert.rejects(fetchCatalogRows(token, DB, mock.request), /Món kho/);
  mock.schema['Món kho'].relation.data_source_id = INVENTORY;
  const broken = (...args) => args[1].endsWith('/query')
    ? { results: [], has_more: true, next_cursor: 'loop' } : mock.request(...args);
  await assert.rejects(ensureCatalogRow(token, DB, item, broken), /không đầy đủ/);
  assert.deepEqual(mock.writes, []);
});

test('Dừng nếu Notion đổi tên hoặc kiểu cột giữa lúc đọc cấu trúc và đọc món', async () => {
  const renamed = pageFor(ITEM);
  renamed.properties['Kiểu ren'] = renamed.properties.Ren;
  delete renamed.properties.Ren;
  const wrongType = pageFor(ITEM);
  wrongType.properties['Giá bán'] = { type: 'rich_text', rich_text: [] };
  await assert.rejects(fetchCatalogRows(token, DB, mockCatalog(pageFor(ITEM), renamed).request), /Catalog thiếu cột Ren/);
  await assert.rejects(fetchCatalogRows(token, DB, mockCatalog(wrongType).request), /Catalog thiếu cột Giá bán/);
});

test('Thử lại 429 có giới hạn, không gửi lại lệnh tạo khi mất kết nối lúc ghi', async () => {
  const mock = mockCatalog();
  let attempts = 0;
  const busy = () => {
    attempts++;
    throw Object.assign(new Error('Quá tải'), { status: 429, retryAfter: 1 });
  };
  await assert.rejects(fetchCatalogRows(token, DB, busy), /Quá tải/);
  assert.equal(attempts, 2);
  const lost = (...args) => {
    const response = mock.request(...args);
    if (args[1] === '/v1/pages') throw new Error('Mất kết nối');
    return response;
  };
  await assert.rejects(ensureCatalogRow(token, DB, item, lost), /Mất kết nối/);
  assert.equal(await ensureCatalogRow(token, DB, item, mock.request), false);
  assert.equal(mock.writes.length, 1);
});

test('Gặp 429 khi tạo thì kiểm tra lại liên kết để không ghi trùng dòng vừa thêm thủ công', async () => {
  const mock = mockCatalog();
  let manual = false, attempts = 0;
  const request = (...args) => {
    if (args[1] === '/v1/pages') {
      attempts++;
      manual = true;
      throw Object.assign(new Error('Quá tải'), { status: 429, retryAfter: 1 });
    }
    if (manual && args[1].endsWith('/query')) return { results: [pageFor(ITEM)], has_more: false };
    return mock.request(...args);
  };
  assert.equal(await ensureCatalogRow(token, DB, item, request), false);
  assert.equal(attempts, 1);
  assert.deepEqual(mock.writes, []);
});

function jobDb(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT, price REAL, status TEXT);
    CREATE TABLE itemdir (itemId TEXT PRIMARY KEY, dir TEXT);
    CREATE TABLE pjob (itemId TEXT, active INTEGER, archivedAt INTEGER);
    INSERT INTO pjob VALUES ('', 1, 0), (NULL, 1, 0), ('missing', 1, 0);`);
  const add = db.prepare('INSERT INTO items VALUES (?, ?, ?, ?)');
  const job = db.prepare('INSERT INTO pjob VALUES (?, ?, ?)');
  add.run(ITEM, item.name, item.price, 'Còn hàng');
  job.run(ITEM, 1, 0);
  job.run(ITEM, 1, 0);
  add.run(SECOND, 'Mẫu chưa rõ', null, 'Còn hàng');
  job.run(SECOND, 1, 0);
  db.prepare('INSERT INTO itemdir VALUES (?, ?)').run(SECOND, 'Kho/7. Nguyên bộ/008 Mẫu');
  for (const [id, status, active, archived] of [
    ['1', 'Đã bán', 1, 0], ['2', 'Chưa xác nhận', 1, 0],
    ['3', 'Còn hàng', 0, 0], ['4', 'Còn hàng', 1, 10],
  ]) {
    add.run(id.repeat(32), 'Mẫu', 1000000, status);
    job.run(id.repeat(32), active, archived);
  }
  return { db, cdict: () => compileTaxonomy(require('../src/taxonomy.default.json')) };
}

test('SQLite chỉ tạo một dòng cho mỗi món còn hàng có lịch bật, chưa lưu trữ', async t => {
  const radar = jobDb(t);
  const mock = mockCatalog();
  const run = () => ensureCatalogRowsForActiveJobs(token, DB, radar, mock.request);
  assert.equal(await run(), 2);
  assert.equal(await run(), 0);
  assert.equal(mock.writes.length, 2);
  const byId = new Map(mock.writes.map(p => [p['Món kho'].relation[0].id, p]));
  assert.equal(byId.get(ITEM)['Giá bán'].number, item.price);
  assert.equal(byId.get(SECOND)['Loại'].select.name, 'Nguyên cây');
  assert.equal(byId.get(SECOND)['Giá bán'].number, null);
  assert.equal(mock.calls.filter(c => c.body?.filter).length, 2);
  radar.db.exec('UPDATE pjob SET active = 0');
  const idle = mockCatalog();
  assert.equal(await ensureCatalogRowsForActiveJobs(token, DB, radar, idle.request), 0);
  assert.deepEqual(idle.calls, []);
});

test('Đọc cả dòng ẩn ở trang sau và kiểm tra lại Kho ngay trước khi ghi', async t => {
  const radar = jobDb(t);
  const hidden = pageFor(SECOND);
  hidden.properties['Hiện trên web'].checkbox = false;
  const mock = mockCatalog(pageFor(), hidden);
  const changed = (...args) => {
    if (args[3]?.filter) radar.db.prepare("UPDATE items SET status = 'Đã bán' WHERE id = ?").run(ITEM);
    return mock.request(...args);
  };
  assert.equal(await ensureCatalogRowsForActiveJobs(token, DB, radar, changed), 0);
  assert.deepEqual(mock.calls.filter(c => c.body?.filter).map(c => c.body.filter.relation.contains), [ITEM]);
  assert.deepEqual(mock.writes, []);
});
