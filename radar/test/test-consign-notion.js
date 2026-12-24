'use strict';
// Ký gửi trên Kho Notion: mỗi món một dòng KG, trạng thái trên Radar đổi thì đúng dòng đó đổi theo.
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'lcr-kgn-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const { Consign } = require('../src/consign');
const { SalesStore } = require('../src/sales');
const { DriveLink } = require('../src/drive');
const { ConsignPages, ownItems } = require('../src/consign-notion');
const { closeSold } = require('../src/job-close');
const finance = require('../src/order-finance');
const { connection } = require('../src/web/notion');
const { mockNotionSale, INVENTORY, CSKH } = require('./notion-sale-fixture');
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const SOURCE = 'b'.repeat(32), MIN = 60000;
const text = p => p.properties['Tên'].title.map(t => t.plain_text).join('');
const state = p => p.in_trash ? 'thùng rác' : p.properties['Trạng Thái'].select.name;

function fakeNotion() {
  const pages = [], calls = [], ctl = { fail: null };
  const full = props => ({
    'Tên': { type: 'title', title: [] }, 'Trạng Thái': { type: 'select', select: { name: 'Còn hàng' } }, 'Giá bán đề xuất': { type: 'number', number: null },
    'Giá Bán': { type: 'number', number: null }, 'Giá Thu': { type: 'number', number: null }, 'Ngày Bán': { type: 'date', date: null },
    'Khách Hàng.': { type: 'relation', relation: [] }, ...props });
  const apply = (page, props = {}) => {
    for (const [name, value] of Object.entries(props)) {
      const v = structuredClone(value);
      if (v.title) v.title = v.title.map(t => ({ ...t, plain_text: t.plain_text || t.text.content }));
      Object.assign(page.properties[name], v);
    }
  };
  const add = props => {
    const page = { id: String(pages.length + 1).padStart(32, '0'), parent: { data_source_id: SOURCE }, properties: full() };
    apply(page, props); pages.push(page);
    return page;
  };
  const row = (name, status = 'Còn hàng') => add({ 'Tên': { title: [{ plain_text: name }] }, 'Trạng Thái': { select: { name: status } } });
  const request = async (_, url, method, body) => {
    calls.push(method + ' ' + url.replace(/[0-9a-f]{32}/, '*'));
    if (url.endsWith('/query')) {
      const { filter } = body, wants = filter.or ? filter.or.map(f => f.title.starts_with) : [];
      return { results: structuredClone(pages.filter(p => !p.in_trash && (filter.or ? wants.some(w => text(p).startsWith(w)) : text(p) === filter.title.equals))) };
    }
    if (url === '/v1/data_sources/' + SOURCE) return { properties: {
      'Tên': { type: 'title' }, 'Trạng Thái': { type: 'select', select: { options: [{ name: 'Còn hàng' }, { name: 'Đã bán' }] } }, 'Giá bán đề xuất': { type: 'number' } } };
    if (url === '/v1/pages') {
      const page = add(body.properties), fail = ctl.fail;
      ctl.fail = null;
      if (fail) throw fail;
      return structuredClone(page);
    }
    const page = pages.find(p => url.endsWith(p.id));
    if (!page) throw Object.assign(Error('Không thấy trang'), { status: 404 });
    if (method === 'PATCH') { if (body.in_trash) page.in_trash = true; apply(page, body.properties); }
    return structuredClone(page);
  };
  return { pages, calls, ctl, row, request };
}

function fixture(t) {
  const db = new DB(':memory:'), poster = new PostEngine(db, { recover: false }), x = db.db;
  clearInterval(poster.timer);
  new DriveLink(db);
  t.after(() => { clearTimeout(kg.timer); x.close(); });
  const root = fs.mkdtempSync(path.join(dir, 'drive-')), sales = new SalesStore(db), notion = fakeNotion();
  const kg = new Consign({ poster, drive: { root: () => root }, mediaDir: path.join(root, 'media') });
  db.saveSettings({ notionToken: 'fixture', notionSyncedSource: SOURCE });
  const inventory = { notions: {}, notionWrites: 0, writableScope: () => 'scope' }, clock = { at: Date.parse('2026-12-24T05:00:00Z') };
  const pages = new ConsignPages({ db, inventory, consign: kg, request: notion.request, now: () => clock.at });
  const folder = (name, files = ['a.jpg']) => {
    const to = path.join(root, 'Ký Gửi/Chủ', name);
    fs.mkdirSync(to, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(to, f), 'demo');
    return to;
  };
  const row = id => kg.view().rows.find(r => r.id === id);
  const change = (id, action, extra = {}) => { const r = row(id); return kg.change({ action, id, rev: r.rev, expected: r.price, ...extra }); };
  const priced = id => change(id, 'edit', { name: row(id).name, price: '3tr', due: '2tr5' });
  // Mỗi lượt đồng bộ chỉ ghi một dòng. Lượt đầu chờ 3 phút cho em kịp sửa tên thư mục.
  const settle = async () => { await pages.push(); clock.at += 4 * MIN; for (let i = 0; i < 4; i++) await pages.push(); };
  const page = id => x.prepare('SELECT * FROM kg_page WHERE item=?').get(id);
  return { db, x, kg, sales, poster, notion, pages, inventory, clock, folder, row, change, priced, settle, page, root };
}

test('món ký gửi mới có dòng KG trên Notion sau 3 phút, tạo một lần, không lộ giá hoàn về', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu hoàn về 2tr5'); f.folder('Thư mục trống', []);
  await f.kg.sync(); f.priced(1);
  await f.pages.push();
  assert.equal(f.notion.pages.length, 0, 'chưa đủ 3 phút');
  await f.settle();
  assert.deepEqual(f.notion.pages.map(p => [text(p), state(p), p.properties['Giá bán đề xuất'].number, p.properties['Giá Thu'].number]),
    [['KG001 · Cây mẫu', 'Còn hàng', 3000000, null]]);
  const before = f.notion.calls.length;
  await f.settle();
  assert.equal(f.notion.calls.length, before, 'không gọi Notion khi không có gì đổi');
});

test('em đã tự tạo dòng KG thì Radar nhận lại, khác số mã thì không nhận nhầm', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu');
  const other = f.notion.row('KG0012 · Cây khác'), mine = f.notion.row('KG1 · Tên em đặt');
  await f.kg.sync(); await f.settle();
  assert.equal(f.notion.pages.length, 2);
  assert.equal(f.page(1).page, mine.id);
  assert.equal(text(mine), 'KG1 · Tên em đặt', 'giữ chữ em đặt');
  assert.equal(state(other), 'Còn hàng');
});

test('bán trên Radar thì dòng KG ghi Đã bán đủ số, khách trả thì về Còn hàng và bán lại được', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu'); await f.kg.sync(); f.priced(1); await f.kg.create(1); await f.settle();
  f.change(1, 'sell', { final: '2tr9' });
  await f.settle();
  const [p] = f.notion.pages, v = p.properties;
  assert.deepEqual([state(p), v['Giá Bán'].number, v['Giá Thu'].number, !!v['Ngày Bán'].date.start], ['Đã bán', 2900000, 2500000, true]);
  ownItems(f.x, [{ id: p.id, name: text(p), status: 'Đã bán' }]);

  const sold = f.kg.get(1), ref = 'k:1:' + sold.closedAt, order = finance.report(f.x).rows.find(r => r.ref === ref);
  finance.change(f.sales, { ref, revision: order.revision, action: 'return', confirm: true, reason: 'Khách đổi ý' });
  assert.deepEqual(closeSold(f.poster.store, f.db), [], 'dòng cũ còn ghi Đã bán không đóng lại bài');
  await f.settle();
  assert.deepEqual([state(p), v['Giá Bán'].number, v['Giá Thu'].number, v['Ngày Bán'].date], ['Còn hàng', null, null, null]);

  f.poster.store.setSold(f.kg.get(1).job, false);
  ownItems(f.x, [{ id: p.id, name: text(p), status: 'Đã bán' }]);
  assert.deepEqual(closeSold(f.poster.store, f.db), [f.kg.get(1).job], 'em ghi Đã bán trên Notion lần nữa thì vẫn đóng bài');
});

test('trả chủ thì dòng còn hàng vào thùng rác, em tự ghi Đã bán trên Notion thì Radar không sửa ngược', async t => {
  const f = fixture(t);
  f.folder('Một'); f.folder('Hai'); await f.kg.sync(); f.priced(1); f.priced(2); await f.settle(); await f.settle();
  const [one, two] = f.notion.pages;
  one.properties['Trạng Thái'].select.name = 'Đã bán';
  await f.settle();
  assert.equal(state(one), 'Đã bán');
  f.change(2, 'return');
  await f.settle();
  assert.equal(state(two), 'thùng rác');
});

test('mất mạng lúc tạo dòng: chờ một phút, tìm lại theo mã rồi nhận dòng đã tạo', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu'); await f.kg.sync();
  await f.pages.push(); f.clock.at += 4 * MIN;
  f.notion.ctl.fail = Error('mất phản hồi');
  await f.pages.push();
  assert.equal(f.page(1).page, '');
  assert.match(f.page(1).error, /mất phản hồi/);
  f.clock.at += 2 * MIN;
  await f.pages.push();
  assert.equal(f.notion.pages.length, 1);
  assert.equal(f.page(1).page, f.notion.pages[0].id);
  assert.equal(f.page(1).error, '');
});

test('em xoá dòng KG trên Notion: món còn bán thì tạo lại, tắt trong Cài đặt thì thôi', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu'); await f.kg.sync(); f.priced(1);
  f.db.saveSettings({ kgNotion: false });
  await f.settle();
  assert.equal(f.notion.pages.length, 0);
  f.db.saveSettings({ kgNotion: true });
  await f.settle();
  f.notion.pages[0].in_trash = true;
  f.change(1, 'sell', { final: '3tr' });
  await f.settle();
  assert.equal(f.notion.pages.length, 1, 'đã bán rồi thì không tạo lại dòng');
});

test('dòng KG không lọt vào kho của em, trừ dòng em đang đăng như hàng của mình', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu'); await f.kg.sync();
  const rows = [['a', 'Cây của em', 'Còn hàng'], ['b', 'KG001 · Cây mẫu', 'Còn hàng'], ['c', 'KG001 · Cây mẫu · LC-0009', 'Đã bán'], ['d', 'KG999 không có trong sổ', 'Còn hàng']]
    .map(([id, name, status]) => ({ id, name, status }));
  assert.deepEqual(ownItems(f.x, rows).map(r => r.id), ['a', 'd']);
  f.poster.store.saveJob({ title: 'KG001', acc: 'ba', itemId: 'b', captions: {}, lists: [], times: [], days: [0], groupMode: 'auto', timeMode: 'auto' });
  assert.deepEqual(ownItems(f.x, rows).map(r => r.id), ['a', 'b', 'd']);
});

test('hoá đơn ghi bán vào dòng KG đang có, không tạo dòng thứ hai', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu'); await f.kg.sync(); f.priced(1); await f.settle();
  const remote = connection(f.db, f.inventory, f.notion.request);
  const line = { title: 'KG001 · Cây mẫu · LC-0009', due: 2500000, price: 2900000, date: '2026-12-24', customerId: 'c'.repeat(32) };
  const id = await remote.soldConsignment(line, 'select', () => {}, f.pages.pageOf(1));
  assert.equal(id, f.notion.pages[0].id);
  assert.equal(f.notion.pages.length, 1);
  assert.deepEqual([text(f.notion.pages[0]), state(f.notion.pages[0])], [line.title, 'Đã bán']);
  assert.equal(await remote.soldConsignment(line, 'select', () => assert.fail('đã ghi rồi'), id), id);
});

test('dùng lại tên thư mục cho cây khác: cây mới có mã KG riêng, món cũ giữ nguyên sổ', async t => {
  const f = fixture(t), to = f.folder('Cây mẫu', ['1.jpg', '2.jpg']);
  await f.kg.sync(); f.priced(1); await f.kg.create(1);
  f.change(1, 'sell', { final: '2tr9' });
  await f.kg.sync();
  fs.rmSync(to, { recursive: true }); await f.kg.sync();
  f.folder('Giữ chỗ'); f.folder('Cây mẫu', ['1.jpg', 'moi.jpg']);
  await f.kg.sync(); await f.kg.sync();
  const rows = f.kg.view().rows.filter(r => r.name === 'Cây mẫu');
  assert.deepEqual(rows.map(r => [r.state, r.final, r.missing]), [['sold', 2900000, true], ['open', null, false]]);
  assert.notEqual(rows[0].code, rows[1].code);
  const made = await f.kg.create(rows[1].id);
  assert.notEqual(made.id, f.kg.get(1).job);
  assert.equal(f.kg.view().rows.length, 3);
});

test('thư mục món đã bán còn nguyên, chụp thêm ảnh hay Drive gắn lại thì vẫn là món cũ', async t => {
  const f = fixture(t);
  f.folder('Cây mẫu', ['1.jpg', '2.jpg']); await f.kg.sync(); f.priced(1);
  f.change(1, 'sell', { final: '2tr9' });
  await f.kg.sync();
  f.folder('Cây mẫu', ['3.jpg']);
  f.x.prepare("UPDATE kg_item SET identity='0:9:9' WHERE id=1").run();
  await f.kg.sync();
  assert.deepEqual(f.kg.view().rows.map(r => r.state), ['sold']);
});

test('hoá đơn nhận đúng khách cũ dù link Facebook trong CSKH dán kiểu khác', async t => {
  const f = fixture(t), n = mockNotionSale(), customer = 'c'.repeat(32);
  n.customers['Giá chốt LC'] = { type: 'number' };
  n.makeCustomer(customer, 'https://m.facebook.com/Demo.Buyer/?mibextid=abc', null, '2026-10-01T00:00:00Z');
  const twin = n.makeCustomer('d'.repeat(32), 'https://www.facebook.com/demo.buyer', null, '2026-11-01T00:00:00Z');
  for (const page of [n.pages[customer], twin]) page.properties['Giá chốt LC'] = { type: 'number', number: null };
  f.db.saveSettings({ notionSyncedSource: INVENTORY, notionCustomerSource: CSKH });
  const remote = connection(f.db, f.inventory, async (...a) => n.request(...a));
  const id = await remote.customer({ facebookLink: 'facebook.com/demo.buyer', price: 2900000, buyer: 'Khách thử', date: '2026-12-24' });
  assert.equal(id, customer, 'trùng khách thì lấy dòng tạo trước');
  assert.equal(n.pages[customer].properties['Giá chốt LC'].number, 2900000);
  assert.equal(n.calls.filter(c => c.path === '/v1/pages').length, 0, 'không tạo khách thứ hai');
});
