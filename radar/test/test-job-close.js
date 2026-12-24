'use strict';
const { test, after } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-close-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
const { DB } = require('../src/db');
const { PostEngine } = require('../src/poster');
const { Consign } = require('../src/consign');
const { SalesStore } = require('../src/sales');
const { closeSold } = require('../src/job-close');
const { ownItems } = require('../src/consign-notion');
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

function fixture(t) {
  const db = new DB(':memory:'), eng = new PostEngine(db, { recover: false }), st = eng.store, x = st.x;
  clearInterval(eng.timer);
  new SalesStore(db);
  t.after(() => x.close());
  new Consign({ poster: eng, drive: { root: () => '' }, mediaDir: path.join(dir, 'media') });
  const kho = rows => db.upsertItems(ownItems(x, rows.map(([id, name, status]) => ({ id, name, status, price: 2000000 }))), { replace: true });
  const job = o => st.saveJob({ acc: 'ba', captions: { ba: 'Bán món thử' }, lists: [], times: [], days: [0], groupMode: 'auto', timeMode: 'auto', ...o });
  const consign = (name, state = 'open') => {
    const id = job({ title: name, kind: 'kygui', srcDir: 'Ký Gửi/Chủ/' + name, price: 3000000 });
    return { job: id, item: Number(x.prepare('INSERT INTO kg_item (owner, dir, name, job, state) VALUES (?, ?, ?, ?, ?)').run('Chủ', 'Ký Gửi/Chủ/' + name, name, id, state).lastInsertRowid) };
  };
  const code = n => 'KG' + String(n).padStart(3, '0');
  return { db, st, x, kho, job, consign, code, status: id => [st.job(id).status, st.job(id).active], sweep: () => closeSold(st, db) };
}

test('Kho Notion ghi Đã bán thì đóng bài, món còn hàng giữ nguyên', t => {
  const f = fixture(t);
  f.kho([['a', 'Món A', 'Còn hàng'], ['b', 'Món B', 'Còn hàng']]);
  const a = f.job({ title: 'Món A', itemId: 'a' }), b = f.job({ title: 'Món B', itemId: 'b' });
  assert.deepEqual(f.sweep(), []);
  f.kho([['a', 'Món A', 'Đã bán'], ['b', 'Món B', 'Còn hàng']]);
  assert.deepEqual(f.sweep(), [a]);
  assert.deepEqual(f.status(a), ['daban', 0]);
  assert.deepEqual(f.status(b), ['dang', 1]);
  assert.deepEqual(f.sweep(), []);
});

test('ký gửi đã bán hoặc trả chủ trong sổ thì đóng bài còn sót', t => {
  const f = fixture(t), sold = f.consign('Cây một', 'sold'), back = f.consign('Cây hai', 'returned'), open = f.consign('Cây ba');
  assert.deepEqual(f.sweep(), [sold.job, back.job]);
  assert.deepEqual(f.status(open.job), ['dang', 1]);
});

test('dòng KG ghi Đã bán trên Notion đóng đúng bài ký gửi một lần, không đụng tiền trả chủ', t => {
  const f = fixture(t), one = f.consign('Cây một'), two = f.consign('Cây hai');
  f.kho([['n1', f.code(one.item) + ' · Cây một', 'Đã bán'], ['n2', f.code(two.item) + ' · Cây hai', 'Còn hàng'], ['n3', 'KGB bao da', 'Đã bán'], ['n4', 'KG999 lạ', 'Đã bán']]);
  assert.deepEqual(f.sweep(), [one.job]);
  assert.deepEqual(f.status(two.job), ['dang', 1]);
  assert.deepEqual({ ...f.x.prepare('SELECT state, final, closedAt FROM kg_item WHERE id = ?').get(one.item) }, { state: 'open', final: null, closedAt: null });
  f.st.setSold(one.job, false);
  assert.deepEqual(f.sweep(), [], 'em bật bán lại thì dòng cũ không đóng lần nữa');
});

test('khách trả hàng: dòng ký gửi do app ghi lên Notion không đóng lại bài', t => {
  const f = fixture(t), one = f.consign('Cây một');
  f.x.exec('CREATE TABLE invoice_consigned (ref TEXT PRIMARY KEY, page TEXT)');
  f.x.prepare('INSERT INTO invoice_consigned VALUES (?, ?)').run('k:1:1', 'n1');
  f.kho([['n1', f.code(one.item) + ' · Cây một · LC-0001', 'Đã bán']]);
  assert.deepEqual(f.sweep(), []);
});

test('đơn đã ghi trong app thì phần đơn hàng tự lo bài', t => {
  const f = fixture(t);
  f.kho([['a', 'Món A', 'Đã bán']]);
  const a = f.job({ title: 'Món A', itemId: 'a' });
  f.x.prepare("INSERT INTO sales_lead (id, name, stage, itemId, createdAt, updatedAt) VALUES (1, 'A', 'sold', 'a', 1, 1)").run();
  f.x.prepare("INSERT INTO sales_order (leadId, itemId, itemName, amount, deposit, at, cancelledAt, recordKey) VALUES (1, 'a', 'Món A', 2000000, 0, 1, 0, 'don-1')").run();
  assert.deepEqual(f.sweep(), []);
  assert.deepEqual(f.status(a), ['dang', 1]);
});
