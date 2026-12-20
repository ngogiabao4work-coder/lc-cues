'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.LCR_DATA_DIR = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lc-mk2-'));
const { DB } = require('../src/db');
const { market, median } = require('../src/market');
const db = new DB(), x = db.db, H = 3600e3, now = Date.now();
let k = 0;
const post = (intent, o = {}) => x.prepare(`INSERT INTO posts (id, author, akey, text, intent, brand, model, ptype, price, own, capturedAt, postedApprox, region, dupOf)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('p' + (++k), o.author || 'Khách ' + k, o.akey || 'name:Khách ' + k, o.text || 'pass ngọn gậy pool', intent, o.brand || '', o.model || '', o.ptype || 'Ngọn',
  o.price || null, o.own ? 1 : 0, now - (o.ago ?? 30 * H), now - (o.ago ?? 30 * H), o.region || '', o.dupOf || null);

test('khu tổng tính đủ Dealer và bài của em; khu khách chỉ người lẻ; đường đi số liệu cộng khớp', () => {
  db.saveSettings({ dealerMin: 3, dealerDays: 14 });
  for (let i = 0; i < 4; i++) post('BAN', { author: 'Shop A', akey: 'name:Shop A', brand: 'Peri', model: 'VK', price: 5e6, text: 'pass VK số ' + i });
  post('BAN', { own: true, author: 'Bá Long', akey: 'name:Bá Long', brand: 'Peri', model: 'VK', price: 5.5e6 });
  post('BAN', { brand: 'Peri', model: 'VK', price: 4e6 });
  post('MUA', { brand: 'Peri', model: 'VK', price: 4.5e6 });
  post('MUA', {});                                      // chưa rõ hãng
  post('BAN', { dupOf: 'p1' });                          // bài trùng → không tính
  db._ds = null;
  const tong = market(db, { zone: 'tong', days: 7 }), khach = market(db, { zone: 'khach', days: 7 });
  assert.equal(tong.BAN, 6); assert.equal(tong.MUA, 2);
  assert.equal(tong.byLayer.dealer.BAN, 4); assert.equal(tong.byLayer.em.BAN, 1); assert.equal(tong.byLayer.le.BAN, 1);
  assert.equal(khach.BAN, 1); assert.equal(khach.MUA, 2);
  const f = Object.fromEntries(tong.funnel.map(r => [r.key, r]));
  assert.equal(f.uniq.BAN - f.noise.BAN - f.em.BAN - f.black.BAN - f.dealer.BAN, f.le.BAN);
  const vk = tong.models.find(m => m.model === 'VK');
  assert.equal(vk.BAN, 6); assert.equal(vk.sellers, 3); assert.equal(vk.dealer, 4); assert.equal(vk.priceBan, 5e6);
  assert.equal(tong.noBrand.MUA, 1);
  assert.equal(tong.sellers[0].name, 'Shop A'); assert.equal(tong.sellers[0].layer, 'dealer');
});

test('biểu đồ theo ngày không vẽ hôm nay (chưa hết ngày) nhưng số tổng vẫn tính', () => {
  post('BAN', { ago: 60e3, brand: 'Cuetec', model: 'SVB' });
  const t = market(db, { zone: 'tong', days: 3 });
  const today = new Date(); const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  assert.ok(!t.daily.labels.includes(key));
  assert.ok(t.BAN >= 7);
});

test('hãng chưa rõ đứng riêng cuối danh sách, không bị gộp vào "Khác"', () => {
  for (let i = 0; i < 14; i++) post('BAN', { brand: 'Hãng' + i, model: 'M' + i });
  const t = market(db, { zone: 'tong', days: 7 });
  assert.equal(t.brands.at(-1).name, '(chưa rõ)');
  assert.ok(t.brands.some(b => b.name.startsWith('Khác (')));
  assert.ok(t.brands.length <= 13);
});

test('Cây Thị trường giữ hãng và model có người tìm mua khi gộp dòng ít bài bán', t => {
  const sample = new DB(':memory:');
  t.after(() => sample.db.close());
  const insert = sample.db.prepare(`INSERT INTO posts
    (id,author,akey,text,intent,own,status,brand,model,ptype,capturedAt,postedApprox)
    VALUES(?,?,?,'Ngọn gậy pool',?,0,'',?,?,'Ngọn',?,?)`);
  const rows = [
    ['MUA', 'Mezz', 'EC9'], ['BAN', 'Mezz', 'ZZ2'], ['BAN', 'Peri', 'P20'],
    ['MUA', 'Cuetec', 'SVB'], ['BAN', 'Joss', 'J1'], ['BAN', 'Joss', 'J1']
  ];
  for (const [i, row] of rows.entries()) insert.run('p'+i, 'Khách '+i, 'k'+i, ...row, now, now);
  function checkTotals(parent) {
    if (!parent.kids.length) return;
    for (const key of ['MUA', 'BAN']) {
      assert.equal(parent.kids.reduce((sum, child) => sum + child[key], 0), parent[key], parent.name);
    }
    parent.kids.forEach(checkTotals);
  }
  for (const min of [0, 1, 2, 10]) {
    const result = sample.stats(7, '', '', min);
    assert.deepEqual([result.MUA, result.BAN], [2, 4]);
    checkTotals({ ...result, name:'Tổng', kids:result.tree });
    const brands = result.tree.filter(row => !row.small).map(row => row.name);
    assert.ok(brands.includes('Mezz') && brands.includes('Cuetec'));
    assert.equal(brands.includes('Joss'), min <= 2);
    assert.equal(brands.includes('Peri'), min <= 1);
    assert.match(JSON.stringify(result.tree), /"name":"EC9"/);
  }
});

test('trung vị bỏ số 0 và không bị kéo lệch', () => {
  assert.equal(median([0, 1, 2, 100]), 2); assert.equal(median([0, 0]), 0); assert.equal(median([1, 3]), 2);
});

test('Ngưỡng Dealer trống từ bản cũ không gắn nhãn hàng loạt, luật sai không ghi dở', () => {
  post('MUA', { akey:'mot-bai', ago:1000 });
  x.exec("UPDATE settings SET v='0' WHERE k='dealerMin'");
  db._ds = null;
  assert.equal(db.authorsOverview().dealer.some(a => a.akey === 'mot-bai'), false);
  db.saveSettings({dealerMin:'2',dealerDays:'7'});
  for (const bad of [0, 1, 2.5, '', null, 'lỗi', [3]]) {
    assert.throws(() => db.saveSettings({dealerDays:9,dealerMin:bad}), {http:400});
  }
  assert.throws(() => db.saveSettings({dealerMin:6,dealerDays:false}), {http:400});
  const s = db.getSettings();
  assert.deepEqual([s.dealerMin, s.dealerDays], [2, 7]);
});
