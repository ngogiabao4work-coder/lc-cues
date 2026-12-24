'use strict';
/* v2.2 – KHỚP HÀNG: bài CẦN MUA / bình luận hỏi mua nhắc đúng model một món em đang có trong kho (Notion "Kho gậy billiards của Long").
   Mỗi món có "từ khoá khớp" tự tạo từ tên (mã có số: ps05, p20s, revo 12.4, jf2…; hoặc tên riêng: kbeta, khỉ trắng), em sửa được.
   So khớp trên chữ đã bỏ dấu, viết thường, nối mã ("PS-05", "ps 05" → "ps05"; "12.4" → "124"), có ranh giới chữ (jf2 không khớp jf24). */
const https = require('https');
const C = require('./core');
const { samePerson, findCustomers } = require('./customer-match');

const TYPES = { ngon: /^ngon/, chuoi: /^chuoi/, pha: /^pha(?! nhay)/, nhay: /nhay/, bao: /^bao/ };
const STOP = new Set(['ngon', 'chuoi', 'pha', 'nhay', 'bao', 'cay', 'moi', 'new', 'cu', 'dep', 'keng', 'xau', 'tay', 'tam', 'ren', 'uniloc', 'uni', 'loc', 'radial', 'zin', 'thay', 'phip', 'mem', 'cung',
  'den', 'hong', 'xanh', 'xam', 'sport', 'spa', 'full', 'hop', 'so', 'the', 'lan', 'tan', 'di', 'kem', 'khong', 'hieu', 'tuong', 'doi', 'it', 'nham', 'zan', 'vic', 'sam', 'pilot', 'ppf', 'da', 'va']);
const JOIN_NO = new Set(['ngon', 'tam', 'gia', 'cay', 'can', 'tim', 'mua', 'ban', 'pass', 'bay', 'con', 'co', 'tu', 'den', 'duoi', 'tren', 'tay', 'ren', 'bao', 'pha', 'nhay', 'lan', 'so', 'tr', 'm', 'k', 'x', 'kv', 'q', 'quan', 'the', 'va', 'hoac', 'ib', 'gdtt', 'ship', 'cho', 'em', 'minh', 'anh', 'ai', 'ko', 'k', 'dc', 'luot']);
const BRAND = new Set(['peri', 'predator', 'pre', 'cuetec', 'mezz', 'jflowers', 'dvlm', 'dvl', 'david', 'how', 'fury', 'mit', 'rhino', 'uni', 'cyn', 'cynergy']);
// chuẩn hoá: bỏ dấu, thường, nối chữ-số và số.số ("ps 05"→"ps05", "12.4"→"124", "314³"→"3143")
function norm(s) {
  return C.strip(String(s || '')).toLowerCase().replace(/³/g, '3').replace(/[–—]/g, '-')
    .replace(/(?<![a-z])([a-z]{1,4})[\s\-.]+(\d)(?!\d*x\d)/g, (m, a, d) => JOIN_NO.has(a) ? m : a + d)      // mã ngắn: "ps 05" → ps05 (không nối "ngon 3143", "tam 5tr")
    .replace(/(\d)[.,\-](\d)/g, '$1$2').replace(/(\d)\s+(\d{1,2})(?!\d)/g, '$1$2').replace(/\s+/g, ' ');
}
// v2.3: cách người mua hay viết (rút từ bài CẦN MUA thật 30 ngày): "david cls", "dvl phantom", "bk rush", "k beta", "cynergy 12.5"…
const WORD_ALIAS = { dvlm: ['dvl', 'david'], cyn: ['cynergy'], cynergy: ['cyn'], bkr: ['bk rush', 'bkrush'], kbeta: ['k beta'], roadline: ['road line'], '3143': ['314 3'],
  jflowers: ['jf'], predator: ['pre'], pre: ['predator'], crack: ['the crack'] };
function autoKeys(name) {
  const n = norm(name.replace(/\(\d+\)/g, ''));   // bỏ "(1)", "(2)" đánh số bản
  const toks = n.split(/[^a-z0-9]+/).filter(Boolean);
  let keys = toks.filter(t => (/\d/.test(t) && /[a-z]/.test(t) || /^\d{3,}$/.test(t)) && !/^\d+x\d+$/.test(t));      // mã có số: ps05, p20s, jf2, revo124, 3143 (bỏ kích cỡ bao 2x4)
  if (!keys.length) {   // không có mã số → dùng tên riêng; tên ngắn (< 4 chữ) ghép thêm hãng / chữ kế bên cho đủ rõ
    const w = toks.filter(t => !STOP.has(t) && !/^\d+x\d+$/.test(t) && !/^\d+$/.test(t));
    const i = w.findIndex(t => !BRAND.has(t) && t.length >= 2);
    if (i >= 0) keys = [w[i].length >= 4 ? w[i] : (i > 0 ? w[i - 1] + ' ' + w[i] : w[i] + (w[i + 1] ? ' ' + w[i + 1] : ''))];
    else if (w.length) keys = [w[0]];
    if (keys[0] && keys[0].replace(/ /g, '').length < 3) keys = [];
  }
  // mở rộng biến thể: bỏ số 0 (ps05 → ps5), tách chữ dài khỏi số (cynergy125 → "cynergy 125", khớp cả có / không cách), đổi tên hãng theo cách viết hay gặp (không dùng tên model đứng riêng: "jf 24 cls" ≠ "dvlm cls")
  const out = new Set();
  const add = k => { k = k.trim(); if (k && k.replace(/ /g, '').length >= 3) out.add(k); };
  for (let k of keys) {
    const m = k.match(/^([a-z]{3,})(\d+[a-z]?)$/); if (m && (m[1].length >= 4 || WORD_ALIAS[m[1]])) k = m[1] + ' ' + m[2];
    add(k);
    const z = k.match(/^([a-z]{1,4})0(\d)$/); if (z) add(z[1] + z[2]);
    const ws = k.split(' ');
    ws.forEach((w, i) => (WORD_ALIAS[w] || []).forEach(a => add([...ws.slice(0, i), a, ...ws.slice(i + 1)].join(' '))));
  }
  return [...out];
}
// v2.3: một món có thể thuộc nhiều loại ("Ngọn phá BKR" = ngọn + phá, "Phá nhảy" = phá + nhảy) → trả mảng
// chỉ xét chữ đầu tên: "Peri PS05 – ngọn P20S" là cả cây → không gán loại
function typeOf(name) { const n = norm(name).replace(/^the /, '');
  if (/^pha nhay/.test(n)) return ['pha', 'nhay']; if (/^ngon pha/.test(n)) return ['ngon', 'pha']; if (/^ngon nhay/.test(n)) return ['ngon', 'nhay'];
  for (const [k, re] of Object.entries(TYPES)) if (re.test(n)) return [k]; return []; }
function keyRe(keys) {
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s?');
  return keys.length ? new RegExp('(?<![a-z0-9])(' + keys.map(esc).join('|') + ')(?![a-z0-9])') : null;
}
// giá kiểu Long: 7500000 → 7m5 · 10500000 → 10m5 · 1800000 → 1m8 · 900000 → 900k
const {priceLong} = require('../public/price-labels');
function offerText(it) {
  const p = priceLong(it.price);
  return `Chào bạn, mình đang có ${it.name}${p ? ' giá ' + p + ' (thương lượng nhẹ)' : ''}. Hàng có sẵn ảnh thật, gdtt HCM hoặc ship toàn quốc. Bạn quan tâm thì ib mình gửi thêm chi tiết nha!`;
}

const NOTION_VERSION = '2025-09-03';
function notionId(value) {
  const source = String(value || '').trim();
  let candidate = source;
  if (/^https:\/\//i.test(source)) {
    const u = new URL(source);
    candidate = u.pathname.split('/').filter(Boolean).at(-1)?.match(/[a-f\d-]{32,36}$/i)?.[0] || '';
  }
  const id = candidate.replace(/-/g, '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('Mã database hoặc data source Notion không hợp lệ');
  return id;
}

function notionRequest(token, apiPath, method = 'GET', data) {
  return new Promise((res, rej) => {
    const body = data === undefined ? undefined : JSON.stringify(data);
    const headers = { Authorization: 'Bearer ' + token, 'Notion-Version': NOTION_VERSION };
    if (body) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    const rq = https.request({ host: 'api.notion.com', path: apiPath, method, timeout: 20000, headers }, r => {
      const chunks = [];
      r.on('data', c => chunks.push(Buffer.from(c)));
      r.on('error', rej);
      r.on('aborted', () => rej(new Error('Kết nối Notion bị ngắt')));
      r.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let payload;
        try { payload = JSON.parse(raw); } catch { payload = null; }
        if (r.statusCode < 300 && payload) return res(payload);
        const retry = Number(r.headers?.['retry-after']);
        rej(Object.assign(new Error(payload?.message || `Notion trả về ${r.statusCode}`), {
          status: r.statusCode, retryAfter: Number.isFinite(retry) && retry > 0 ? retry * 1000 : 0
        }));
      });
    });
    rq.on('timeout', () => rq.destroy(new Error('Notion không trả lời'))); rq.on('error', rej); rq.end(body);
  });
}
const pv = (p, k) => { const x = p.properties?.[k]; if (!x) return null;
  if (x.type === 'title') return x.title.map(t => t.plain_text).join('');
  if (x.type === 'number') return x.number;
  if (x.type === 'select' || x.type === 'status') return x[x.type]?.name ?? null;
  return null; };
function pagePrices(page) {
  const read = label => {
    const key = Object.keys(page.properties || {}).find(k => k.trim() === label);
    return key ? pv(page,key) : undefined;
  };
  return { price:read('Giá bán đề xuất'), priceUp:read('Giá up'), priceWeb:read('Giá web') };
}
// v5.62.0: cột "Số lượng". Thiếu cột hoặc để trống nghĩa là 1 cây.
const qtyColumn = page => Object.keys(page.properties || {}).find(k => k.normalize('NFC').trim().toLowerCase() === 'số lượng');
function stockQty(page) {
  const n = page.properties?.[qtyColumn(page)]?.number;
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 1;
}
// Trạng thái dùng để đăng và bán. Dòng thiếu tên, thiếu trạng thái hoặc ghi còn hàng mà số lượng 0 thì chưa chắc còn cây.
const stockStatus = (name, status, qty) => !status || (status === 'Còn hàng' && (!name || !qty)) ? 'Chưa xác nhận' : status;
/* v3.7: ghi 1 cột ngày (vd "Ngày đăng") cho 1 món */
function notionSetDate(token, pageId, prop, day) {
  return notionRequest(token, `/v1/pages/${encodeURIComponent(pageId)}`, 'PATCH', { properties: { [prop]: { date: { start: day } } } });
}
// Kho, CSKH và Catalog dùng chung hạn mức của tích hợp Notion.
let nextNotionRequest = 0;
async function waitForNotionSlot() {
  const now = performance.now(), at = Math.max(now, nextNotionRequest);
  nextNotionRequest = at + 350;
  if (at > now) await new Promise(resolve => setTimeout(resolve, at - now));
}
async function notionRequestPaced(token, path, method, body) {
  await waitForNotionSlot();
  return notionRequest(token, path, method, body);
}

async function fetchNotionInventory(token, dbId, selectedSource = '', request = notionRequestPaced, { relationCache } = {}) {
  const database = await request(token, `/v1/databases/${notionId(dbId)}`);
  const sources = Array.isArray(database.data_sources) ? database.data_sources : [];
  const selected = selectedSource ? sources.find(s => notionId(s.id) === notionId(selectedSource)) : sources.length === 1 ? sources[0] : null;
  if (!selected) throw new Error(sources.length > 1 ? 'Database Notion có nhiều data source. Dán mã đúng nguồn kho trong Cài đặt.' : 'Không tìm thấy data source kho trong database đã chọn');
  const sourceId = notionId(selected.id);
  const schema = await request(token, `/v1/data_sources/${sourceId}`);
  if (schema.properties?.['Tên']?.type !== 'title' || !['status','select'].includes(schema.properties?.['Trạng Thái']?.type)) {
    throw new Error('Nguồn kho Notion cần cột Tên và Trạng Thái đúng kiểu');
  }
  const relationSchema = schema.properties?.['Khách Hàng.']?.relation;
  const customerSource = relationSchema?.data_source_id ? notionId(relationSchema.data_source_id) : '';
  let customerDb = '';
  try { if (relationSchema?.database_id) customerDb = notionId(relationSchema.database_id); } catch { }
  let relationReads = 0;
  const out = [], incompleteRows = []; let cursor, incomplete = 0;
  const cursors = new Set();
  do {
    const body = cursor ? { start_cursor: cursor, page_size: 100 } : { page_size: 100 };
    const j = await request(token, `/v1/data_sources/${sourceId}/query`, 'POST', body);
    if (!Array.isArray(j.results) || (j.has_more && (!j.next_cursor || cursors.has(j.next_cursor)))) {
      throw new Error('Notion trả về danh sách kho không đầy đủ');
    }
    for (const p of j.results) {
      if (p.archived || p.in_trash) continue;
      const name = (pv(p, 'Tên') || '').trim();
      const status = (pv(p, 'Trạng Thái') || '').trim();
      if (!name || !status) {
        incomplete++;
        const stt = p.properties?.STT?.unique_id?.number ?? pv(p, 'STT');
        if (incompleteRows.length < 10) incompleteRows.push({ stt: stt ?? '', url: p.url || '', missing: !name ? 'Tên' : 'Trạng Thái' });
      }
      const id = notionId(p.id), relation = p.properties?.['Khách Hàng.'], qty = stockQty(p);
      let customerIds = (relation?.relation || []).map(ref => notionId(ref.id));
      let customerPending = !customerSource || !Array.isArray(relation?.relation) || !!relation.has_more;
      if (relation?.has_more) {
        const saved = relationCache?.get(id);
        if (saved && p.last_edited_time && saved.at === p.last_edited_time) {
          customerIds = saved.ids;
          customerPending = false;
        } else if (!relationCache || relationReads < 2) {
          relationReads++;
          try {
            customerIds = [...(await readSaleRelations(token, '/v1/pages/' + id, relation, request)).keys()];
            customerPending = false;
            if (relationCache && p.last_edited_time) relationCache.set(id, { at:p.last_edited_time, ids:customerIds });
          } catch (error) {
            if (error.status !== 403 && error.status !== 404) throw error;
          }
        }
      }
      out.push({ id, name: name || 'Món chưa đặt tên trên Notion',
        status: stockStatus(name, status, qty), qty, cost: pv(p, 'Giá Thu'),
        ...pagePrices(p), ...(p.properties?.['Giá phụ Radar']?.type==='rich_text' ?
          {radarExtras:require('./job-prices').parsePage(p.properties['Giá phụ Radar'])}:{}), url: p.url, notionSaleStatus: status,
        webSpec: require('./web/notion').readSpecs(p), soldPrice: pv(p, 'Giá Bán'), stt: Number(p.properties?.STT?.unique_id?.number) || 0, saleDate: p.properties?.['Ngày Bán']?.date?.start || '', customerIds, customerPending });
    }
    cursor = j.has_more ? j.next_cursor : null;
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (relationCache) {
    const overflow = new Set(out.filter(row => row.customerIds.length > 25 || row.customerPending).map(row => row.id));
    for (const id of relationCache.keys()) if (!overflow.has(id)) relationCache.delete(id);
  }
  return { items: out, sourceId, incomplete, incompleteRows, customerSource, customerDb };
}

async function changeNotionStock(token, itemId, expectedSource, from, to, canWrite, request, expectedSale) {
  const sourceId = notionId(expectedSource), pagePath = '/v1/pages/' + notionId(itemId);
  // Khi hoàn đơn, đọc món sau schema để đối chiếu sát lúc trả tồn.
  const sourcePath = '/v1/data_sources/' + sourceId;
  const schema = expectedSale ? await request(token, sourcePath) : null;
  const page = await request(token, pagePath);
  if (page.in_trash || page.archived || !page.parent?.data_source_id || notionId(page.parent.data_source_id) !== sourceId) {
    throw Object.assign(new Error('Món đã chuyển khỏi nguồn kho đã xác nhận'), { status: 409 });
  }
  const prop = 'Trạng Thái', field = page.properties?.[prop], current = pv(page, prop);
  const properties = {};
  if (expectedSale) {
    const conflict = () => Object.assign(new Error('Thông tin bán trên Notion khác với đơn cần hoàn tác. Kiểm tra lại giá, ngày bán và khách hàng, hoặc sửa món về Còn hàng trên Notion rồi bấm Thử lại.'), { status: 409 });
    const customer = expectedSale.notionCustomerId && notionId(expectedSale.notionCustomerId);
    const property = page.properties[SALE_RELATION];
    let relations = new Map();
    if (customer) {
      if (property?.type !== 'relation' || !Array.isArray(property.relation)) throw conflict();
      relations = await readSaleRelations(token, pagePath, property, request);
    }
    // Món đã về Còn hàng thì chỉ dọn phần còn sót của đúng lần bán này. Lần trước có thể đã ghi xong mà mất phản hồi.
    if (current !== to && (!saleDetailsMatch(page, expectedSale) || (expectedSale.facebookLink && !customer) ||
        (customer && !relations.has(customer)))) throw conflict();
    Object.assign(properties, clearSale(page, expectedSale, relations, customer));
  }
  if (current === to && !Object.keys(properties).length) return;
  if (![from, to].includes(current) || !['status', 'select'].includes(field?.type)) {
    throw Object.assign(new Error('Trạng thái Notion đã đổi. Kiểm tra món trước khi ghi ' + to + '.'), { status: 409 });
  }
  const source = schema || await request(token, sourcePath);
  if (!source.properties?.[prop]?.[field.type]?.options?.some(option => option.name === to)) {
    throw Object.assign(new Error('Kho Notion thiếu tùy chọn ' + to + ' trong cột Trạng Thái'), { status: 400 });
  }
  if (!canWrite()) throw Object.assign(new Error('Cấu hình Notion vừa đổi. Kiểm tra kết nối rồi thử lại.'), { status: 409 });
  const updated = await request(token, pagePath, 'PATCH', { properties: { ...properties, [prop]: { [field.type]: { name: to } } } });
  if (pv(updated, prop) !== to) throw new Error('Notion chưa xác nhận trạng thái vừa ghi');
}

// Giá, ngày và khách của lần bán đã hoàn không được ở lại, nếu không lần bán sau sẽ mang số cũ.
function clearSale(page, sale, relations, customer) {
  const cleared = {};
  if (pv(page, SALE_PRICE) === sale.price) cleared[SALE_PRICE] = { number:null };
  if (page.properties?.[SALE_DATE]?.date?.start === sale.date) cleared[SALE_DATE] = { date:null };
  if (customer && relations.has(customer)) {
    cleared[SALE_RELATION] = { relation:[...relations].filter(([id]) => id !== customer).map(([, id]) => ({ id })) };
  }
  return cleared;
}

function notionMarkSold(token, itemId, expectedSource, canWrite = () => true, request = notionRequest) {
  return changeNotionStock(token, itemId, expectedSource, 'Còn hàng', 'Đã bán', canWrite, request);
}

function notionRestoreStock(token, itemId, expectedSource, canWrite = () => true, request = notionRequest, expectedSale) {
  return changeNotionStock(token, itemId, expectedSource, 'Đã bán', 'Còn hàng', canWrite, request, expectedSale);
}

// loại hàng nhắc trong bài: nếu bài có nói loại (ngọn / chuôi / phá / nhảy / bao) thì phải trùng loại của món
const TYPE_IN = { ngon: /(?<![a-z])ngon(?![a-z])/, chuoi: /(?<![a-z])chuoi(?![a-z])/, pha: /(?<![a-z])pha(?! nhay)(?![a-z])/, nhay: /(?<![a-z])nhay(?![a-z])/, bao: /(?<![a-z])bao(?! (nhieu|gio|lau|ngon|an))(?![a-z])/ };
function typesIn(n) { return Object.keys(TYPE_IN).filter(k => TYPE_IN[k].test(n)); }
// it: { re, type, digitKey } · n: chữ đã norm → khớp chữ gì (hoặc null)
function matchItem(it, n) {
  if (!it.re) return null;
  const m = n.match(it.re); if (!m) return null;
  const own = [].concat(it.type || []);
  if (own.length) { const ts = typesIn(n); if (ts.length ? !ts.some(t => own.includes(t)) : !it.digitKey) return null; }
  return m[1];
}
const SALE_STATUS = 'Trạng Thái', SALE_PRICE = 'Giá Bán', SALE_DATE = 'Ngày Bán';
const SALE_RELATION = 'Khách Hàng.', CUSTOMER_NAME = 'Khách Hàng', CUSTOMER_URL = 'Facebook', CUSTOMER_DATE = 'Ngày Chốt đơn ';
const CSKH_UNAVAILABLE = 'CSKH chưa có cột Facebook (URL) hoặc chưa chia sẻ cho app – thêm rồi bấm Thử lại';

function requireNotionColumns(properties, columns, label) {
  for (const [name, type] of Object.entries(columns)) {
    if (properties?.[name]?.type !== type) throw new Error(`${label} thiếu cột ${name.trimEnd()} (${type})`);
  }
}

async function notionSaleSchema(token, expectedSource, request = notionRequest) {
  const sourceId = notionId(expectedSource);
  const stock = (await request(token, '/v1/data_sources/' + sourceId)).properties;
  const statusType = stock?.[SALE_STATUS]?.type;
  if (!['select', 'status'].includes(statusType) || !stock[SALE_STATUS][statusType]?.options?.some(o => o.name === 'Đã bán')) {
    throw new Error('Kho Notion thiếu tùy chọn Đã bán trong cột Trạng Thái');
  }
  requireNotionColumns(stock, { [SALE_PRICE]:'number', [SALE_DATE]:'date', [SALE_RELATION]:'relation' }, 'Kho Notion');
  const relation = stock[SALE_RELATION].relation;
  let customerSource, customers;
  try {
    customerSource = notionId(relation.data_source_id);
    customers = (await request(token, '/v1/data_sources/' + customerSource)).properties;
  } catch (error) { throw Object.assign(new Error(CSKH_UNAVAILABLE), { status: error.status, retryAfter: error.retryAfter }); }
  if (customers?.[CUSTOMER_URL]?.type !== 'url') throw new Error(CSKH_UNAVAILABLE);
  requireNotionColumns(customers, { [CUSTOMER_NAME]:'title', [CUSTOMER_DATE]:'date' }, 'CSKH');
  const limit = Number.isInteger(relation.limit) && relation.limit > 0 ? Math.min(100, relation.limit) : 100;
  return { sourceId, customerSource, statusType, limit };
}

function pageInNotionSource(page, sourceId) {
  if (!page || page.archived || page.in_trash) return false;
  try { return notionId(page.parent?.data_source_id) === sourceId; } catch { return false; }
}

// Chuyển ảnh sang Đã Bán chỉ xác nhận tồn và ngày. Giá chốt, khách hàng được bổ sung sau.
async function notionDriveSold(token, itemId, expectedSource, date, canWrite, request = notionRequestPaced) {
  const { validSaleDate } = require('../public/sale-input');
  const conflict = message => Object.assign(new Error(message), { status:409 });
  function checkedId(value) {
    try { return notionId(value); }
    catch { throw conflict('Mã món hoặc nguồn kho Notion không hợp lệ.'); }
  }
  if (!validSaleDate(date)) throw conflict('Ngày bán từ Drive không hợp lệ.');
  const sourceId = checkedId(expectedSource), id = checkedId(itemId);
  const pagePath = '/v1/pages/' + id;
  const source = await request(token, '/v1/data_sources/' + sourceId);
  const status = source?.properties?.[SALE_STATUS], type = status?.type;
  const options = status?.[type]?.options;
  if (checkedId(source?.id) !== sourceId || source.archived || source.in_trash ||
      !['select','status'].includes(type) || !Array.isArray(options) || !options.some(o => o?.name === 'Đã bán') ||
      source.properties?.[SALE_DATE]?.type !== 'date') {
    throw conflict('Kiểm tra nguồn Kho, tùy chọn Đã bán và cột Ngày Bán trên Notion.');
  }
  async function readItem() {
    const page = await request(token, pagePath);
    if (!pageInNotionSource(page, sourceId) || checkedId(page.id) !== id) {
      throw conflict('Món không còn trong nguồn kho Notion đã xác nhận.');
    }
    const state = page.properties?.[SALE_STATUS], day = page.properties?.[SALE_DATE];
    const current = state?.[type]?.name;
    const start = day?.date?.start;
    if (state?.type !== type || !['Còn hàng','Đã bán'].includes(current) || day?.type !== 'date' ||
        (day.date !== null && (typeof start !== 'string' || !validSaleDate(start.slice(0,10))))) {
      throw conflict('Kiểm tra Trạng Thái và Ngày Bán của món trên Notion.');
    }
    return { sold:current === 'Đã bán', date:start || '' };
  }
  const item = await readItem();
  if (item.sold && item.date) return { date:item.date, changed:false };
  const properties = {};
  if (!item.sold) properties[SALE_STATUS] = { [type]:{ name:'Đã bán' } };
  if (!item.date) properties[SALE_DATE] = { date:{ start:date } };

  // Kiểm tra lại liên kết ngay sau khi chờ lượt, sát thời điểm gửi PATCH.
  const send = request === notionRequestPaced ? notionRequest : request;
  if (request === notionRequestPaced) await waitForNotionSlot();
  if (await canWrite?.() !== true) throw conflict('Liên kết Drive hoặc nguồn Notion vừa thay đổi. Kiểm tra lại món.');
  await send(token, pagePath, 'PATCH', { properties });
  const confirmed = await readItem();
  if (!confirmed.sold || confirmed.date !== (item.date || date)) {
    throw conflict('Đọc lại Notion chưa xác nhận được trạng thái và ngày bán.');
  }
  return { date:confirmed.date, changed:true };
}

// Lấy lại trang ngay trước khi trả kho. Chỉ so sánh giá chốt, không dùng giá niêm yết.
async function notionDriveReturn(token, itemId, expectedSource, expected, canWrite, request = notionRequestPaced) {
  const invalid = () => Object.assign(new Error('Cần kiểm tra lại nguồn Kho, giá chốt, khách và ngày bán.'), {status:409});
  const changed = () => Object.assign(invalid(), {review:true});
  function id(value) {
    try { return notionId(value); } catch { throw invalid(); }
  }
  const source = id(expectedSource), item = id(itemId), path = '/v1/pages/' + item;
  const schema = await request(token, '/v1/data_sources/' + source);
  const fields = schema?.properties, type = fields?.[SALE_STATUS]?.type;
  if (id(schema?.id) !== source || schema.archived || schema.in_trash ||
      !['select','status'].includes(type) || !fields[SALE_STATUS][type]?.options?.some(o=>o.name==='Còn hàng') ||
      fields[SALE_DATE]?.type !== 'date' || fields[SALE_PRICE]?.type !== 'number' ||
      fields[SALE_RELATION]?.type !== 'relation' ||
      id(fields[SALE_RELATION].relation?.data_source_id) !== id(expected.customerSource)) throw invalid();
  // Khi mất quyền đọc nguồn khách, Notion có thể trả về một liên kết trống.
  const customers = await request(token, '/v1/data_sources/' + id(expected.customerSource));
  if (id(customers?.id) !== id(expected.customerSource) || customers.archived || customers.in_trash) throw invalid();

  async function read(sale = expected) {
    const page = await request(token, path);
    if (!pageInNotionSource(page, source) || id(page.id) !== item) throw invalid();
    const p = page.properties, status = p?.[SALE_STATUS], price = p?.[SALE_PRICE];
    const relation = p?.[SALE_RELATION], day = p?.[SALE_DATE];
    const current = status?.[type]?.name;
    if (status?.type !== type || !['Đã bán','Còn hàng'].includes(current) ||
        price?.type !== 'number' || !(price.number === null || Number.isFinite(price.number)) ||
        relation?.type !== 'relation' || !Array.isArray(relation.relation) || typeof relation.has_more !== 'boolean' ||
        day?.type !== 'date' || (day.date !== null && !day.date?.start) ||
        (p.STT && p.STT.unique_id?.number !== expected.stt)) throw invalid();
    const ids = relation.has_more ? [...(await readSaleRelations(token,path,relation,request)).keys()] :
      relation.relation.map(ref=>id(ref.id));
    if (price.number !== sale.price || JSON.stringify(ids.sort()) !== JSON.stringify(sale.customerIds) ||
        (!expected.approved && (price.number !== null || ids.length))) throw changed();
    return { current, date:day.date?.start || '', ...pagePrices(page) };
  }
  const before = await read();
  if (before.current === 'Còn hàng') {
    if (await canWrite() !== true) throw changed();
    return before;
  }
  if (before.date !== expected.date || expected.status !== 'Đã bán') throw changed();
  const properties = { [SALE_STATUS]:{ [type]:{ name:'Còn hàng' } } };
  // Lần bán đã kết thúc. Giữ lại giá, ngày hay khách cũ thì lần bán sau sẽ mang nhầm số.
  if (before.date) properties[SALE_DATE] = {date:null};
  if (expected.price !== null) properties[SALE_PRICE] = {number:null};
  if (expected.customerIds.length) properties[SALE_RELATION] = {relation:[]};
  const send = request === notionRequestPaced ? notionRequest : request;
  if (request === notionRequestPaced) await waitForNotionSlot();
  if (await canWrite() !== true) throw changed();
  await send(token,path,'PATCH',{properties});
  const after = await read({price:null, customerIds:[]});
  if (after.current !== 'Còn hàng' || after.date) throw invalid();
  return after;
}

async function fetchNotionCustomer(token, value, expectedSource, request = notionRequestPaced) {
  const id = notionId(value), page = await request(token, '/v1/pages/' + id);
  if (!pageInNotionSource(page, notionId(expectedSource)) || page.properties?.[CUSTOMER_NAME]?.type !== 'title' ||
      page.properties?.[CUSTOMER_URL]?.type !== 'url') {
    throw new Error(CSKH_UNAVAILABLE);
  }
  return { id, name:(pv(page,CUSTOMER_NAME) || '').trim(), facebook:page.properties[CUSTOMER_URL].url || '' };
}

async function readSaleRelations(token, pagePath, property, request) {
  if (property?.type !== 'relation' || !Array.isArray(property.relation)) throw new Error('Không đọc được quan hệ Khách Hàng. của món');
  const relations = new Map(property.relation.map(ref => [notionId(ref.id), ref.id]));
  if (!property.has_more) return relations;
  if (!property.id) throw new Error('Notion chưa trả mã cột Khách Hàng.');
  // API đã mã hóa ID cột trong phản hồi. Giữ nguyên các escape hợp lệ.
  const propId = encodeURIComponent(property.id).replace(/%25([\da-f]{2})/gi, '%$1');
  const cursors = new Set();
  let cursor = '';
  do {
    const suffix = cursor ? '?start_cursor=' + encodeURIComponent(cursor) : '';
    const result = await request(token, pagePath + '/properties/' + propId + suffix);
    if (!Array.isArray(result.results) || (result.has_more && (!result.next_cursor || cursors.has(result.next_cursor)))) {
      throw new Error('Notion chưa trả đủ quan hệ Khách Hàng.');
    }
    for (const row of result.results) {
      const id = row.relation?.id;
      relations.set(notionId(id), id);
    }
    cursor = result.has_more ? result.next_cursor : '';
    cursors.add(cursor);
  } while (cursor);
  return relations;
}

async function findSaleCustomer(token, sourceId, link, cachedId, request) {
  const matches = page => pageInNotionSource(page, sourceId) && samePerson(page.properties?.[CUSTOMER_URL]?.url, link);
  let pages;
  try {
    pages = await findCustomers(body => request(token, '/v1/data_sources/' + sourceId + '/query', 'POST', body), link, CUSTOMER_URL);
  } catch (error) { throw Object.assign(new Error(CSKH_UNAVAILABLE), { status: error.status, retryAfter: error.retryAfter }); }
  pages = pages.filter(matches);
  if (pages.length) return { customer: pages[0], duplicate: pages.length > 1 };
  if (cachedId) {
    try {
      const cached = await request(token, '/v1/pages/' + notionId(cachedId));
      if (matches(cached)) return { customer: cached, duplicate: false };
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  return { customer: null, duplicate: false };
}

function saleDetailsMatch(page, sale) {
  return pv(page, SALE_PRICE) === sale.price && page.properties?.[SALE_DATE]?.date?.start === sale.date;
}

async function notionSellItem(token, itemId, expectedSource, sale, request = notionRequest) {
  const { price, date, buyer, facebookLink, customerId, selectedCustomerId, complete, protectExisting,
    saveCustomer = () => {}, canWrite = () => true } = sale;
  const sourceId = notionId(expectedSource), pagePath = '/v1/pages/' + notionId(itemId);
  const readItem = async () => {
    const page = await request(token, pagePath);
    if (!pageInNotionSource(page, sourceId)) throw Object.assign(new Error('Món không còn trong nguồn kho Notion đã xác nhận'), { status: 409 });
    return page;
  };
  const write = (path, method, body) => {
    if (!canWrite()) throw Object.assign(new Error('Nguồn Notion vừa thay đổi. Kiểm tra kết nối rồi thử lại'), { status: 409 });
    return request(token, path, method, body);
  };
  const item = await readItem();
  // Zalo và cửa hàng dùng liên hệ trên máy. Không tra hoặc tạo hồ sơ CSKH theo tên.
  if (['zalo','store'].includes(sale.channel)) {
    const statusType = item.properties?.[SALE_STATUS]?.type;
    if (!['select','status'].includes(statusType)) throw new Error('Kiểm tra cột Trạng Thái của món.');
    requireNotionColumns(item.properties,{ [SALE_PRICE]:'number', [SALE_DATE]:'date' },'Trang món Notion');
    const matches = page => pv(page, SALE_STATUS) === 'Đã bán' && saleDetailsMatch(page, sale);
    // Không có mã khách để phân biệt hai đơn cùng giá, cùng ngày.
    if (matches(item) && (!protectExisting || sale.notionWriteUncertain)) return { localCustomer:true };
    if (pv(item,SALE_STATUS)!=='Còn hàng') throw Object.assign(new Error('Notion đã có giao dịch khác.'),{status:409});
    try {
      await write(pagePath, 'PATCH', { properties: {
        [SALE_STATUS]:{[statusType]:{name:'Đã bán'}}, [SALE_PRICE]:{number:price}, [SALE_DATE]:{date:{start:date}}
      } });
    } catch (error) {
      // Chỉ xét lỗi của PATCH. Lỗi đọc lại sau PATCH vẫn cần đối chiếu khi thử lại.
      if (error.status >= 400 && error.status < 500 && error.status !== 408) error.notionWriteRejected = true;
      throw error;
    }
    if (!matches(await readItem())) throw new Error('Chưa xác nhận được giá và ngày bán trên Notion.');
    return { localCustomer:true };
  }
  const { customerSource, statusType, limit } = await notionSaleSchema(token, sourceId, request);
  const columns = { [SALE_STATUS]:statusType, [SALE_PRICE]:'number', [SALE_DATE]:'date', [SALE_RELATION]:'relation' };
  requireNotionColumns(item.properties, columns, 'Trang món Notion');
  const previous = await readSaleRelations(token, pagePath, item.properties[SALE_RELATION], request);
  let { customer, duplicate } = await findSaleCustomer(token, customerSource, facebookLink, customerId, request);
  const sameSale = (page, relations, id) => pv(page, SALE_STATUS) === 'Đã bán' && saleDetailsMatch(page, sale) && relations.has(id);
  const guardSale = (page, relations, id) => {
    if (protectExisting && pv(page, SALE_STATUS) !== 'Còn hàng' && !sameSale(page, relations, id)) {
      throw Object.assign(new Error('Món trên Notion đã đổi trạng thái hoặc có thông tin bán khác. Kiểm tra trang món trước khi thử lại.'), { status: 409 });
    }
  };
  guardSale(item, previous, customer ? notionId(customer.id) : '');
  if (selectedCustomerId) {
    const selected = notionId(selectedCustomerId);
    if (!previous.has(selected)) throw new Error('Khách em chọn không còn nối với món này');
    const linked = await request(token, '/v1/pages/' + selected);
    if (!pageInNotionSource(linked, customerSource)) throw new Error('Khách em chọn không còn trong CSKH');
    const oldLink = require('../public/sale-input').facebookProfile(linked.properties?.[CUSTOMER_URL]?.url)?.url;
    if (oldLink && oldLink !== facebookLink) throw new Error('Khách em chọn đã có link Facebook khác. Kiểm tra lại người mua.');
    if (!oldLink && customer && notionId(customer.id) !== selected) {
      throw new Error('Link này đã thuộc một trang khách khác. Bỏ chọn khách để nối theo link.');
    }
    customer = linked;
  }
  const enoughRoom = (relations, id) => {
    if (relations.size >= limit && !relations.has(id)) throw new Error('Cột Khách Hàng. đã hết chỗ để thêm quan hệ');
  };
  enoughRoom(previous, customer ? notionId(customer.id) : '');
  if (!customer) {
    customer = await write('/v1/pages', 'POST', {
      parent: { type:'data_source_id', data_source_id:customerSource },
      properties: {
        [CUSTOMER_NAME]: { title: [{ type:'text', text:{content:buyer} }] },
        [CUSTOMER_URL]: { url:facebookLink },
        [CUSTOMER_DATE]: { date:{start:date} }
      }
    });
    if (!pageInNotionSource(customer, customerSource) || customer.properties?.[CUSTOMER_URL]?.url !== facebookLink) {
      throw new Error('CSKH chưa xác nhận trang khách vừa tạo');
    }
  }
  const id = notionId(customer.id);
  let customerRecord = customer;
  saveCustomer(id);
  const needsDate = !customer.properties?.[CUSTOMER_DATE]?.date?.start;
  const needsName = (complete || protectExisting) && !(pv(customer, CUSTOMER_NAME) || '').trim();
  const needsLink = selectedCustomerId && !samePerson(customer.properties?.[CUSTOMER_URL]?.url, facebookLink);
  if (needsDate || needsName || needsLink) {
    const customerPath = '/v1/pages/' + id;
    const current = await request(token, customerPath);
    customerRecord = current;
    const currentUrl = current.properties?.[CUSTOMER_URL]?.url;
    const parsed = require('../public/sale-input').facebookProfile(currentUrl);
    if (!pageInNotionSource(current, customerSource) || (selectedCustomerId ? parsed && parsed.url !== facebookLink : parsed?.url !== facebookLink)) {
      throw new Error('Trang khách CSKH vừa thay đổi, bấm Thử lại để tìm lại');
    }
    const updates = {};
    if (!current.properties?.[CUSTOMER_DATE]?.date?.start) updates[CUSTOMER_DATE] = { date:{start:date} };
    if ((complete || protectExisting) && !(pv(current,CUSTOMER_NAME) || '').trim()) updates[CUSTOMER_NAME] = { title:[{ type:'text',text:{content:buyer} }] };
    if (selectedCustomerId && !parsed) updates[CUSTOMER_URL] = { url:facebookLink };
    if (Object.keys(updates).length) {
      const updated = await write(customerPath, 'PATCH', { properties: updates });
      customerRecord = updated;
      if (updates[CUSTOMER_DATE] && updated.properties?.[CUSTOMER_DATE]?.date?.start !== date) throw new Error('CSKH chưa xác nhận Ngày Chốt đơn');
      if (updates[CUSTOMER_URL] && updated.properties?.[CUSTOMER_URL]?.url !== facebookLink) throw new Error('CSKH chưa xác nhận link Facebook');
      if (updates[CUSTOMER_NAME] && !(pv(updated,CUSTOMER_NAME) || '').trim()) throw new Error('CSKH chưa xác nhận tên khách');
    }
  }
  const currentItem = await readItem();
  requireNotionColumns(currentItem.properties, columns, 'Trang món Notion');
  const relations = await readSaleRelations(token, pagePath, currentItem.properties[SALE_RELATION], request);
  guardSale(currentItem, relations, id);
  let actual = relations;
  if (!sameSale(currentItem, relations, id)) {
    enoughRoom(relations, id);
    if (!relations.has(id)) relations.set(id, customer.id);
    await write(pagePath, 'PATCH', { properties: {
      [SALE_STATUS]: { [statusType]:{name:'Đã bán'} },
      [SALE_PRICE]: { number:price },
      [SALE_DATE]: { date:{start:date} },
      [SALE_RELATION]: { relation:[...relations.values()].map(id=>({id})) }
    } });
    const verified = await readItem();
    actual = await readSaleRelations(token, pagePath, verified.properties[SALE_RELATION], request);
    if (!sameSale(verified, actual, id) || [...relations.keys()].some(ref=>!actual.has(ref))) {
      throw new Error('Đọc lại chưa xác nhận đủ Trạng Thái, Giá Bán, Ngày Bán và Khách Hàng.');
    }
  }
  return { duplicate, selected: !!selectedCustomerId, customerId:id, customerIds:[...actual.keys()], customerName:(pv(customerRecord,CUSTOMER_NAME) || '').trim() };
}
/* v4.3: xoá món khỏi kho Notion = bỏ trang vào Thùng rác Notion (khôi phục được 30 ngày) */
async function notionTrashItem(token, itemId, expectedSource, request = notionRequest) {
  const sourceId = notionId(expectedSource), pagePath = '/v1/pages/' + notionId(itemId);
  const page = await request(token, pagePath);
  if (page.in_trash || page.archived) return { already: true };
  if (!page.parent?.data_source_id || notionId(page.parent.data_source_id) !== sourceId) throw Object.assign(new Error('Món không thuộc nguồn kho Notion đã xác nhận – không xoá'), { status: 409 });
  const updated = await request(token, pagePath, 'PATCH', { in_trash: true });
  if (!updated.in_trash && !updated.archived) throw new Error('Notion chưa xác nhận đã xoá');
  return {};
}
module.exports = { pagePrices, qtyColumn, stockQty, stockStatus, fetchNotionCustomer, notionSaleSchema, notionSellItem, notionTrashItem, matchItem, typesIn, norm, autoKeys, typeOf, keyRe, priceLong, offerText, fetchNotionInventory, notionMarkSold, notionDriveSold, notionDriveReturn, notionRestoreStock, notionId, notionSetDate, notionRequestPaced, requireNotionColumns };
