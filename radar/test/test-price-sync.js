'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-price-sync-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });

const { DB } = require('../src/db');
const { PostEngine, PostStore, AccountRunner, spin } = require('../src/poster');
const P = require('../src/price-sync');
const { priceSpin } = require('../src/caption-draft');

const COST = 123456789;   // giá thu mồi – không bao giờ được xuất hiện ở chữ đăng / bình luận / cảnh báo

function fixture(t, caption = 'Ngọn Peri\nGiá {giá} nha') {
  const db = new DB(':memory:');
  t.after(() => db.db.close());
  const store = new PostStore(db);
  db.upsertItems([{ id: 'item-a', name: 'Ngọn Peri', status: 'Còn hàng', price: 2500000, cost: COST }]);
  db.saveSettings({ postAuto: true, postWindow: ['00:00', '23:59'], postAccounts: [{ id: 'ba', name: 'Bá Long' }] });
  const id = store.saveJob({ title: 'Ngọn Peri', itemId: 'item-a', acc: 'ba', captions: { ba: caption }, lists: [1], times: ['09:00'], days: [1] });
  const publish = (text, at = Date.now()) => {
    const j = store.job(id);
    const pid = store.beginPublication(j, { gid: 'g' + Math.random().toString(36).slice(2), name: 'Nhóm' }, 'ba', text);
    store.finishPublication(pid, 'ok', 'https://www.facebook.com/groups/1/posts/' + pid, store.settings());
    db.db.prepare('UPDATE ppost SET postedAt = ? WHERE id = ?').run(at, pid);
    return pid;
  };
  const setPrice = price => db.upsertItems([{ id: 'item-a', name: 'Ngọn Peri', status: 'Còn hàng', price, cost: COST }], { replace: true, notion: true });
  return { db, store, id, publish, setPrice, job: () => store.job(id) };
}

test('{giá} viết thẳng kiểu Long, {giá mx} viết ẩn số lẻ, điền lúc đăng', () => {
  assert.equal(P.fillPrice('Giá {giá} nha', 2500000).text, 'Giá 2m5 nha');
  assert.equal(P.fillPrice('Giá {Giá}', 1800000).text, 'Giá 1m8');
  assert.equal(P.fillPrice('{gia} ạ', 950000).text, '950k ạ');
  assert.equal(P.fillPrice('{giá}'.normalize('NFD'), 10000000).text, '10m');   // chữ á gõ kiểu tổ hợp vẫn nhận
  assert.equal(P.fillPrice('Giá {giá mx}', 1500000).text, 'Giá ' + priceSpin(1500000));
  assert.match(P.fillPrice('{giá mx}', 1500000).text, /1mx trung/);
  assert.match(P.fillPrice('{giá mx}', 1300000).text, /1mx nhỏ/);
  assert.match(P.fillPrice('{giá mx}', 950000).text, /9xxk\|.*chưa tới 1m/);
  for (let i = 0; i < 30; i++) assert.match(spin(P.fillPrice('Giá {giá mx}', 2600000).text), /^Giá 2(mx|\.x triệu|mx trung|,x triệu)$/);
  assert.deepEqual(P.fillPrice('Giá {giá}', 0), { text: 'Giá {giá}', missing: true, used: true });
  assert.deepEqual(P.fillPrice('Không ghi giá', 0), { text: 'Không ghi giá', missing: false, used: false });
});

test('đổi giá gõ tay đúng giá Kho sang ô giá, chỗ khác giá thì để Long xem', () => {
  const draftGroup = priceSpin(2500000);
  const r = P.convertText(`Ngọn Peri dài 1m47, size 12.4mm\nGiá ${draftGroup} 🌾\nGiá 2m5 · 2.500.000đ · 2tr5 · 2,5 triệu\nShip 30k\nĐầu cũ bán 1m8`, 2500000);
  assert.equal(r.text, 'Ngọn Peri dài 1m47, size 12.4mm\nGiá {giá mx} 🌾\nGiá {giá} · {giá} · {giá} · {giá}\nShip 30k\nĐầu cũ bán 1m8');
  assert.equal(r.changed, 5);
  assert.deepEqual(r.unsure.map(u => u.text), ['1m8']);
  // nhóm giá ẩn soạn theo giá cũ → không tự đổi
  const old = P.convertText(`{Giá : ${priceSpin(1800000)}|💰 ${priceSpin(1800000)}}`, 2500000);
  assert.equal(old.changed, 0);
  assert.equal(old.unsure.length, 2);
  // giá ẩn đứng riêng: cùng khoảng triệu thì đổi
  assert.equal(P.convertText('Em để 2mx nha', 2500000).text, 'Em để {giá mx} nha');
  assert.equal(P.convertText('Em để 3mx nha', 2500000).text, 'Em để 3mx nha');
  // đã có ô giá thì giữ nguyên, chạy lại không đổi gì
  assert.deepEqual(P.convertText('Giá {giá} · {giá mx}', 2500000), { text: 'Giá {giá} · {giá mx}', changed: 0, unsure: [] });
  // chưa có giá thì không đoán
  assert.equal(P.convertText('Giá 2m5', 0).changed, 0);
});

test('Notion đổi Giá bán đề xuất → items.price đổi và ghi lịch sử, không ghi giá thu', t => {
  const { db, setPrice } = fixture(t);
  setPrice(2500000);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM item_price_log').get().n, 0);
  setPrice(2200000);
  const log = db.db.prepare('SELECT * FROM item_price_log').all();
  assert.equal(log.length, 1);
  assert.equal(log[0].oldPrice, 2500000);
  assert.equal(log[0].newPrice, 2200000);
  assert.ok(log[0].at > 0);
  assert.equal(db.db.prepare('SELECT price FROM items WHERE id = ?').get('item-a').price, 2200000);
  assert.doesNotMatch(JSON.stringify(log), new RegExp(String(COST)));
  db.upsertItems([{ id: 'item-b', name: 'Chuôi mới', status: 'Còn hàng', price: 900000 }]);
  assert.equal(db.db.prepare('SELECT COUNT(*) n FROM item_price_log').get().n, 1);   // món mới không tính là đổi giá
});

test('caption, bình luận đầu và up sắp chạy dùng giá mới; giá thu không lọt ra', t => {
  const { store, setPrice, job } = fixture(t, 'Ngọn Peri\nGiá {giá} · {giá mx}');
  assert.equal(store.captionFor(job(), 'ba').text, `Ngọn Peri\nGiá 2m5 · ${priceSpin(2500000)}`);
  setPrice(2200000);
  const caption = store.captionFor(job(), 'ba').text;
  assert.equal(caption, `Ngọn Peri\nGiá 2m2 · ${priceSpin(2200000)}`);
  assert.equal(store.priceOf(job()), '2m2');
  const s = { ...store.settings(), firstTexts: ['{giá} nha ae'], upTexts: ['còn nha, {giá}'] };
  const p = { id: 0, acc: 'ba', jobId: job().id, firstText: '' };
  assert.equal(store.commentText(p, 'first', s, store.priceOf(job())), '2m2 nha ae');
  assert.equal(store.commentText(p, 'up', s, store.priceOf(job())), 'còn nha, 2m2');
  const all = [caption, spin(caption), store.priceOf(job())].join('\n');
  assert.doesNotMatch(all, /123456789|123\.456\.789|123m|123tr/);
});

test('món chưa có giá mà caption có {giá} thì không đăng, ghi lỗi rõ ràng', async t => {
  const { db, store, setPrice, job } = fixture(t);
  setPrice(null);
  assert.equal(store.captionFor(job(), 'ba').missing, true);
  const engine = new PostEngine(db, { recover: false });
  t.after(() => clearInterval(engine.timer));
  const runner = new AccountRunner(engine, { id: 'ba', name: 'Bá Long' });
  const r = await runner.postOne(job(), { gid: 'g1', url: 'https://www.facebook.com/groups/1', name: 'Nhóm' }, { dry: true });
  assert.equal(r.status, 'loi');
  assert.match(r.msg, /chưa có giá bán trong Kho Notion/);
  assert.equal(db.db.prepare("SELECT COUNT(*) n FROM ppost").get().n, 0);
  const pre = store.preflight(job(), 'ba', []);
  assert.ok(pre.some(w => /chưa có giá bán/.test(w)));
});

test('bài đã lên nhóm không bị sửa, chỉ đếm bài còn ghi giá cũ để cảnh báo', t => {
  const { db, store, publish, setPrice, job } = fixture(t);
  const posted = spin(store.captionFor(job(), 'ba').text);
  publish(posted);
  publish(posted);
  publish('Ngọn Peri còn nha, ib em');                           // bài không ghi giá → không cần báo
  publish(posted, Date.now() - 40 * 86400e3);                    // bài quá cũ → không báo
  assert.equal(db.db.prepare('SELECT priceAt FROM ppost LIMIT 1').get().priceAt, 2500000);
  assert.equal(store.stalePricePosts(job()).posts.length, 0);
  setPrice(2200000);
  const stale = store.stalePricePosts(job());
  assert.equal(stale.posts.length, 2);
  assert.equal(stale.change.oldPrice, 2500000);
  publish(spin(store.captionFor(job(), 'ba').text));            // lượt đăng mới mang giá mới
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  // bài đăng trước bản này (chưa ghi giá lúc đăng) mà giá đổi sau đó → vẫn báo
  db.db.prepare('UPDATE ppost SET priceAt = 0, postedAt = ? WHERE id = (SELECT MIN(id) FROM ppost)').run(Date.now() - 86400e3);
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  // đổi giá về như cũ → các bài 2m5 hết lệch, bài 2m2 thành lệch
  setPrice(2500000);
  assert.equal(store.stalePricePosts(job()).posts.length, 2);
  const rows = db.db.prepare("SELECT text FROM ppost ORDER BY id").all().map(r => r.text);
  assert.equal(rows[0], posted);   // chữ bài cũ giữ nguyên, Radar không gọi sửa Facebook
});

test('cảnh báo trong vùng Cảnh báo sẵn có và nút đổi giá gõ tay', t => {
  const { db, store, publish, setPrice, job } = fixture(t, 'Ngọn Peri\nGiá 2m5 nha\nĐầu cũ bán 1m8');
  const engine = new PostEngine(db, { recover: false });
  t.after(() => clearInterval(engine.timer));
  publish('Ngọn Peri\nGiá 2m5 nha');
  setPrice(2200000);
  let warns = engine.calWarns(store.jobs(), store.settings());
  assert.ok(warns.find(w => w.kind === 'gia' && /2m5 → 2m2/.test(w.text) && /1 bài/.test(w.text)));
  assert.ok(warns.find(w => w.kind === 'giaxem' && /"2m5"/.test(w.text)), 'giá cũ gõ tay khác giá Kho thì nhắc em xem');
  setPrice(2500000);
  warns = engine.calWarns(store.jobs(), store.settings());
  const tay = warns.find(w => w.kind === 'giatay');
  assert.equal(tay.convert, job().id);
  const r = store.convertJobPrices(job().id);
  assert.equal(r.changed, 1);
  assert.deepEqual(r.unsure.map(u => u.text), ['1m8']);
  assert.equal(job().captions.ba, 'Ngọn Peri\nGiá {giá} nha\nĐầu cũ bán 1m8');
  assert.equal(job().caption, job().captions.ba);
  assert.equal(store.convertJobPrices(job().id).changed, 0);
  setPrice(2800000);
  assert.equal(store.captionFor(job(), 'ba').text, 'Ngọn Peri\nGiá 2m8 nha\nĐầu cũ bán 1m8');
  warns = engine.calWarns(store.jobs(), store.settings());
  assert.ok(!warns.some(w => w.kind === 'giatay'));
  assert.doesNotMatch(JSON.stringify(warns), /123456789|123m/);
});

test('câu bình luận đầu / up riêng của món gõ giá tay cũng đổi được sang {giá}', t => {
  const { store, id, job } = fixture(t, 'Ngọn Peri {giá}');
  store.saveJobTexts(id, { firstTexts: ['2m5 nha ae, ib e'], upTexts: ['up', 'còn nha 2tr5'] });
  const r = store.convertJobPrices(id);
  assert.equal(r.changed, 2);
  assert.deepEqual(job().firstTexts, ['{giá} nha ae, ib e']);
  assert.deepEqual(job().upTexts, ['up', 'còn nha {giá}']);
});
