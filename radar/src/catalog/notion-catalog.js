'use strict';

const { setTimeout: wait } = require('node:timers/promises');
const { notionId, notionRequestPaced, requireNotionColumns } = require('../match');
const { catOf, catKey } = require('../drive');
const { compileTaxonomy, extractProduct } = require('../core');

const STOCK_SOURCE = '35d87e87109a4ce99f627afd801c0e49';
const COLUMNS = {
  'Món kho': 'relation', 'Tên hiện trên web': 'title', 'Loại': 'select', 'Hãng': 'select',
  'Tình trạng %': 'number', 'Ren': 'select', 'Size ngọn (mm)': 'number', 'Chất liệu': 'select',
  'Đầu tẩy': 'rich_text', 'Mô tả ngắn': 'rich_text', 'Giá bán': 'number', 'Hiện trên web': 'checkbox',
};
const TYPES = {
  ngon: 'Ngọn', chuoi: 'Chuôi', pha: 'Phá', nhay: 'Nhảy', 'pha nhay': 'Phá nhảy',
  bao: 'Bao', 'nguyen bo': 'Nguyên cây', 'nguyen cay': 'Nguyên cây',
};

async function retry429(operation) {
  try {
    return await operation();
  } catch (error) {
    // Mất kết nối lúc tạo có thể đã ghi xong. Chỉ thử lại khi bị từ chối vì hạn mức.
    if (error.status !== 429) throw error;
    await wait(error.retryAfter || 1000);
    return operation();
  }
}

async function openCatalog(token, dbId, request) {
  const call = (...args) => request(token, ...args);
  const database = await retry429(() => call('/v1/databases/' + notionId(dbId)));
  if (database.data_sources?.length !== 1) throw new Error('Database Catalog phải có đúng một data source');
  const sourceId = notionId(database.data_sources[0].id);
  const { properties } = await retry429(() => call('/v1/data_sources/' + sourceId));
  requireNotionColumns(properties, COLUMNS, 'Catalog');
  const stock = properties['Món kho'].relation?.data_source_id;
  if (!stock || notionId(stock) !== STOCK_SOURCE) throw new Error('Cột Món kho của Catalog chưa nối đúng nguồn Kho');
  return { sourceId, call };
}

async function* pages({ sourceId, call }, filter) {
  const body = { page_size: 100 };
  if (filter) body.filter = filter;
  const cursors = new Set();
  while (true) {
    const query = () => call('/v1/data_sources/' + sourceId + '/query', 'POST', body);
    // Khi kiểm tra liên kết trước khi tạo, thử lại cả thao tác ở ensureCatalogRow.
    const result = filter ? await query() : await retry429(query);
    if (!Array.isArray(result.results) || typeof result.has_more !== 'boolean' ||
        (result.has_more && (!result.next_cursor || cursors.has(result.next_cursor)))) {
      throw new Error('Notion trả về danh sách Catalog không đầy đủ');
    }
    for (const page of result.results) {
      if (!page.archived && !page.in_trash) {
        // Cột có thể bị đổi sau khi Radar đã đọc cấu trúc của database.
        requireNotionColumns(page.properties, COLUMNS, 'Catalog');
        yield page;
      }
    }
    if (!result.has_more) return;
    cursors.add(result.next_cursor);
    body.start_cursor = result.next_cursor;
  }
}

function catalogRow(page) {
  const row = { updatedAt: Date.parse(page.last_edited_time) || 0 };
  for (const [name, type] of Object.entries(COLUMNS)) {
    const prop = page.properties[name];
    const value = prop?.[type];
    switch (type) {
      case 'relation':
        // Dòng nối nhầm nhiều món không được dùng để đăng bất kỳ món nào.
        row[name] = value?.length === 1 && !prop.has_more ? notionId(value[0].id) : null;
        break;
      case 'title':
      case 'rich_text': row[name] = (value || []).map(part => part.plain_text).join('').trim(); break;
      case 'select': row[name] = value?.name || ''; break;
      case 'number': row[name] = Number.isFinite(value) ? value : null; break;
      case 'checkbox': row[name] = value === true; break;
    }
  }
  return row;
}

async function fetchCatalogRows(token, dbId, request = notionRequestPaced) {
  const api = await openCatalog(token, dbId, request);
  const rows = [];
  for await (const page of pages(api)) rows.push(catalogRow(page));
  return rows;
}

let defaultDict;
function newProperties(item, id, dict) {
  const name = item.name.trim();
  if (!dict) defaultDict ??= compileTaxonomy(require('../taxonomy.default.json'));
  const guess = extractProduct(name, dict || defaultDict);
  const folder = (item.dir || '').split(/[\\/]/).at(-2) || '';
  const inferred = TYPES[catOf(guess.type)] || TYPES[catKey(guess.type)];
  const type = TYPES[catOf(name)] || (guess.typeSrc === 'bai' && inferred) || TYPES[catKey(folder)] || inferred;
  const properties = {
    'Tên hiện trên web': { title: [{ type: 'text', text: { content: name } }] },
    'Món kho': { relation: [{ id }] },
    'Giá bán': { number: Number.isFinite(item.price) ? item.price : null },
    'Hiện trên web': { checkbox: true },
  };
  if (type) properties['Loại'] = { select: { name: type } };
  if (guess.brand) properties['Hãng'] = { select: { name: guess.brand } };
  return properties;
}

async function createIfMissing(api, item, id, batch) {
  // Kiểm tra ngay trước khi ghi, kể cả dòng bị ẩn hoặc có nhiều liên kết.
  const filter = { property: 'Món kho', relation: { contains: id } };
  for await (const page of pages(api, filter)) return false;
  // Kho hoặc lịch đăng có thể đã đổi trong lúc chờ Notion.
  if (batch) {
    item = batch.current.get(item.id);
    if (!item?.name?.trim()) return false;
  }
  const result = await api.call('/v1/pages', 'POST', {
    parent: { type: 'data_source_id', data_source_id: api.sourceId },
    properties: newProperties(item, id, batch?.dict),
  });
  const link = result.properties?.['Món kho']?.relation;
  if (result.archived || result.in_trash || notionId(result.parent?.data_source_id) !== api.sourceId ||
      link?.length !== 1 || notionId(link[0].id) !== id) {
    throw new Error('Notion chưa xác nhận dòng Catalog vừa tạo');
  }
  return true;
}

const pending = new Map();
async function ensureCatalogRow(token, dbId, item, request = notionRequestPaced, batch) {
  if ((item.status && item.status !== 'Còn hàng') || !item.name?.trim()) return false;
  const id = notionId(item.id);
  if (batch?.linked.has(id)) return false;
  const api = batch?.api || await openCatalog(token, dbId, request);
  const key = api.sourceId + ':' + id;
  if (pending.has(key)) {
    await pending.get(key);
    return false;
  }
  const task = retry429(() => createIfMissing(api, item, id, batch));
  pending.set(key, task);
  try { return await task; }
  finally { pending.delete(key); }
}

// Một lượt cho bộ lên lịch Catalog. Nhiều tài khoản có thể cùng đăng một món.
async function ensureCatalogRowsForActiveJobs(token, dbId, db, request = notionRequestPaced) {
  const eligible = `SELECT DISTINCT i.id, i.name, i.status, i.price, d.dir
    FROM pjob j JOIN items i ON i.id = j.itemId LEFT JOIN itemdir d ON d.itemId = i.id
    WHERE j.active = 1 AND j.archivedAt = 0 AND j.itemId <> '' AND i.status = 'Còn hàng'`;
  const items = db.db.prepare(eligible).all();
  if (!items.length) return 0;
  const api = await openCatalog(token, dbId, request);
  // Đọc chung một lượt để không phải hỏi Notion cho từng món đã có dòng.
  const linked = new Set();
  for await (const page of pages(api)) {
    for (const ref of page.properties['Món kho'].relation) linked.add(notionId(ref.id));
  }
  const batch = { api, linked, dict: db.cdict(), current: db.db.prepare(eligible + ' AND i.id = ?') };
  let created = 0;
  for (const item of items) {
    if (await ensureCatalogRow(token, dbId, item, request, batch)) {
      linked.add(notionId(item.id));
      created++;
    }
  }
  return created;
}

module.exports = { fetchCatalogRows, ensureCatalogRow, ensureCatalogRowsForActiveJobs };
