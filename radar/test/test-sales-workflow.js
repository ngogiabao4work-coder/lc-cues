'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(temp, 'lcr-workflow-'));
process.env.LCR_DATA_DIR = dir;
test.after(() => { if (path.dirname(fs.realpathSync(dir)) === temp) fs.rmSync(dir, { recursive: true, force: true }); });

const { DB } = require('../src/db');
const { SalesStore } = require('../src/sales');
const { PostStore } = require('../src/poster');

function fixture(t) {
  const db = new DB(':memory:'), x = db.db, posts = new PostStore(db);
  const drive = { dirSold: id => id === 'drive-sold', photosOf: id => ({ dir: 'Kho/' + id, photos: ['anh.jpg'] }) };
  const sales = new SalesStore(db, drive);
  t.after(() => x.close());
  const now = Date.now();
  db.upsertItems([
    { id: 'it-a', name: 'Ngọn Predator Revo 12.4', price: 7600000, status: 'Còn hàng' },
    { id: 'it-b', name: 'Chuôi Peri PS05', price: 6000000, status: 'Còn hàng' },
    { id: 'drive-sold', name: 'Ngọn đã bán', price: 1000000, status: 'Còn hàng' }
  ], { replace:true });
  const pdata = x.prepare(`INSERT INTO posts(id,author,authorId,text,link,groupName,capturedAt,postedApprox,intent,status,own,source)
    VALUES(?,?,?,?,?,'Nhóm A',?,?,'MUA',?,0,'rule')`);
  const link = 'https://www.facebook.com/groups/123/posts/456';
  pdata.run('r1', 'Khách A', '100', 'Tìm ngọn Revo 12.4 ở HCM', link, now, now, '');
  pdata.run('r2', 'Khách B', '200', 'Tìm cùng mẫu Revo 12.4', link, now, now, 'xong');
  x.prepare("UPDATE posts SET product='Ngọn Predator Revo 12.4' WHERE id='r1'").run();
  x.prepare(`INSERT INTO comments(id,postId,cAuthor,cAuthorId,text,kind,capturedAt,status)
    VALUES('c1','r1','Khách A','100','xin giá','MUA',?,'')`).run(now);
  const job = posts.job(posts.saveJob({ title: 'Món A', itemId: 'it-a', acc: 'ba', captions: { ba: 'Bán ngọn Revo' } }));
  const pub = posts.beginPublication(job, { gid:'123', name:'Nhóm A' }, 'ba', 'Bán ngọn Revo');
  posts.finishPublication(pub, 'ok', link, posts.settings());
  const buyer = String(x.prepare(`INSERT INTO pcmt(postId,author,authorId,text,kind,buyer,seenAt,handled,replied,verified)
    VALUES(?,'Khách A','100','còn không','MUA',1,?,1,0,1)`).run(pub,now).lastInsertRowid);
  posts.salesStockIssue = id => sales.activeOrder(id) ? 'Món đã chốt trên LC Radar' : sales.hold(id) ? 'Món đang được giữ cọc' : '';
  db.itemUnavailable = id => !!posts.salesStockIssue(id) || drive.dirSold(id);
  return { db, x, sales, posts, job, buyer };
}

test('ba nguồn về một inbox, gộp có chọn, lưu nguồn lặp không tạo hồ sơ mới', t => {
  const { sales, x, buyer } = fixture(t);
  assert.deepEqual(new Set(sales.inbox('').rows.map(r => r.source)), new Set(['radar','comment','publication']));
  assert.equal(sales.inbox('comment').rows.length, 1);
  for (const [source, sourceId] of [['radar','r1'], ['comment','c1'], ['publication',buyer]]) {
    assert.equal(sales.captureOptions(source, sourceId).preview.product, 'Ngọn Predator Revo 12.4');
  }
  const a = sales.capture('radar','r1');
  assert.deepEqual(sales.capture('radar','r1'), { id: a.id, existing: true });
  assert.equal(sales.captureOptions('comment','c1').options[0].id, a.id);
  sales.capture('comment','c1', a.id);
  sales.capture('publication',buyer,a.id);
  assert.equal(sales.detail(a.id).sources.length, 3);
  assert.ok(sales.detail(a.id).suggestions.includes('it-a'));
  assert.equal(sales.inbox('').rows.length, 1);
  assert.throws(() => sales.capture('radar','r2',a.id), /hai tài khoản/i);
  assert.equal(sales.lead(sales.capture('radar','r2').id).stage,'contacted');
  x.prepare("DELETE FROM comments WHERE id='c1'").run();
  const saved = sales.detail(a.id).sources.find(r => r.source === 'comment');
  assert.equal(saved.text, 'xin giá');
  assert.equal(saved.product, 'Ngọn Predator Revo 12.4');
  assert.equal(sales.list('open', 'Khách', 0).rows.length, 2);
});

test('hồ sơ cũ lấy lại tên món từ bài gốc khi còn dữ liệu', t => {
  const { db, x, sales, buyer } = fixture(t);
  const lead = sales.capture('radar','r1').id;
  sales.capture('comment','c1',lead);
  sales.capture('publication',buyer,lead);
  x.exec('ALTER TABLE sales_source DROP COLUMN product');
  const upgraded = new SalesStore(db, sales.drive);
  assert.deepEqual(upgraded.detail(lead).sources.map(s => s.product), Array(3).fill('Ngọn Predator Revo 12.4'));
  assert.equal(upgraded.capture('comment','c1').id, lead);
});

test('báo giá, nhắc lại, cọc và chốt cùng mã món theo một giao dịch', t => {
  const { db, sales, posts, job } = fixture(t);
  const a = sales.capture('radar','r1').id, b = sales.capture('radar','r2').id;
  const form = (stage, deposit = 0) => ({ stage, itemId:'it-a', quote:7500000, deposit, note:'Gọi lại tối', nextAt:Date.now()+3600000 });
  sales.save(a,1,form('quoted'));
  assert.throws(() => sales.save(a,1,form('contacted')), /vừa được cập nhật/);
  assert.equal(sales.detail(a).lead.item.photos[0],'anh.jpg');
  assert.ok(db.itemsInStock().some(it => it.id === 'it-a'));
  sales.save(a,2,form('deposit',1000000));
  assert.match(posts.stockIssue(job), /giữ cọc/);
  assert.ok(!db.itemsInStock().some(it => it.id === 'it-a'));
  assert.throws(() => sales.save(b,1,form('quoted')), /giữ cọc/);
  assert.throws(() => sales.close(a,3,100000), /lớn hơn tiền cọc/);
  const order = sales.close(a,3,7400000);
  assert.deepEqual(sales.close(a,3,7400000), order);
  assert.equal(sales.detail(a).order.amount,7400000);
  assert.equal(sales.lead(a).nextAt,0);
  assert.match(posts.stockIssue(job), /đã chốt/);
  assert.ok(!sales.inventory(b).some(it => it.id === 'it-a' || it.id === 'drive-sold'));
  assert.throws(() => sales.close(a,3,7500000), /giá khác/);
  sales.cancelOrder(a,4,'Khách đổi ý');
  assert.equal(posts.stockIssue(job),'');
  assert.ok(db.itemsInStock().some(it => it.id === 'it-a'));
  assert.equal(sales.detail(a).order,null);
  assert.equal(sales.detail(a).events[0].details.note,'Khách đổi ý');
});

test('giao dịch chốt lỗi giữ trạng thái và tồn kho ban đầu', t => {
  const { sales, x } = fixture(t);
  const a = sales.capture('radar','r1').id;
  sales.save(a,1,{ stage:'quoted', itemId:'it-a', quote:7600000 });
  x.exec("CREATE TRIGGER fail_event BEFORE INSERT ON sales_event WHEN NEW.kind='order' BEGIN SELECT RAISE(ABORT,'fixture commit failure'); END");
  assert.throws(() => sales.close(a,2,7600000), /fixture commit failure/);
  assert.equal(sales.lead(a).stage,'quoted');
  assert.equal(sales.activeOrder('it-a'),undefined);
  assert.ok(sales.inventory(a).some(i => i.id === 'it-a'));
});
