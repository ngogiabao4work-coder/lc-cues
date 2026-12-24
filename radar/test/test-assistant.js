'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {DatabaseSync} = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lcr-ask-'));
process.env.LCR_DATA_DIR = dir;
process.env.LCR_TEST = '1';
process.env.LCR_DB = '';
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));

const {DB} = require('../src/db');
const {SalesStore} = require('../src/sales');
const {DriveLink} = require('../src/drive');
const {PostStore} = require('../src/poster');
const {Consign} = require('../src/consign');
const {Needs} = require('../src/needs');
const {customerNeeds} = require('../src/needs-worker');
const {DAY} = require('../src/needs-match');
const {change} = require('../src/order-finance');

const now = Date.parse('2026-01-15T11:00:00');
function fixture(t,file=':memory:') {
  const db = new DB(file), x = db.db, local = new DatabaseSync(':memory:');
  t.after(()=>{ x.close(); local.close(); });
  const sales = new SalesStore(db,new DriveLink(db));
  new Consign({poster:{store:new PostStore(db)}});
  const engine = new Needs(x,local,db.cdict());
  const ask = (question,offset=0)=>engine.run('ask',{question,offset},now);
  function sale(id,name,price,cost,date='2026-01-01') {
    const key = 'sample'+id;
    x.prepare("INSERT INTO items(id,name,stt,cost,status) VALUES(?,?,?,?,'Đã bán')").run(key,name,id,cost);
    x.prepare("INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(?,'PRIVATE_BUYER','won',?,?)").run(id,now,now);
    x.prepare('INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at) VALUES(?,?,?,?,?,?,?)')
      .run(id,id,key,name,price,500000,now);
    x.prepare("INSERT INTO item_sold_local(itemId,orderId,soldAt,price,saleDate,customerName,saleNote) VALUES(?,?,?,?,?,'PRIVATE_BUYER','PRIVATE_NOTE')")
      .run(key,id,now,price,date);
  }
  return {db,x,local,sales,engine,ask,sale};
}

test('Lãi gộp theo hãng, kỳ lịch, đơn bị hủy, gỡ trùng, thiếu vốn và dữ liệu cũ',t=>{
  const {ask,sale,x} = fixture(t);
  sale(1,'Mezz EC9',7000000,5000000);
  sale(2,'Mezz EC9P',6000000,5000000);
  sale(3,'Peri PS05',5000000,2500000);
  sale(4,'Peri PS05',9000000,null);
  sale(5,'Peri PS05',11000000,5000000,'2025-12-31');
  sale(6,'Peri PS05',40000000,1000000);
  sale(7,'Không có nhãn',6000000,1000000);
  x.exec('UPDATE sales_order SET cancelledAt=1 WHERE id=6');
  x.exec("INSERT INTO items(id,name,status,cost,soldPrice) VALUES('old','Peri PS05','Đã bán',1000000,5000000)");
  const result = ask('Tháng này hãng nào lãi nhiều nhất?');
  assert.match(result.title,/Mezz.*3\.000\.000/);
  assert.match(result.warning,/thiếu ngày bán.*chưa rõ hãng.*thiếu vốn/);
  assert.deepEqual(result.rows.map(r=>r.orderId).sort(),[1,2,3,4,7]);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|customer|cost|contact/);
  assert.match(ask('hang nao loi nhat thang truoc').title,/Peri.*6\.000\.000/);
  assert.match(ask('Doanh thu Mezz EC9 tháng 1/2026 là bao nhiêu?').title,/7\.000\.000/);
  assert.match(ask('Tháng này bán được bao nhiêu cây?').title,/33\.000\.000.*5 giao dịch/);
  assert.match(ask('Lãi gộp Mezz EC9P').title,/1\.000\.000/);
  assert.match(ask('Mẫu nào lãi nhất tháng này?').title,/Peri PS05.*2\.500\.000/);
  assert.match(ask('Cho tôi biết đơn nào có lãi cao nhất trong 30 ngày').title,/Đơn #5.*6\.000\.000/);
  assert.match(ask('Năm nay hãng nào lời nhất?').title,/Mezz.*3\.000\.000/);
  assert.match(ask('Doanh số hôm nay').title,/Chưa có/);
  assert.match(ask('Doanh thu Peri').title,/30\.000\.000/);
});

test('hủy đơn rồi ghi bán riêng trong Kho, doanh số chỉ tính lần bán sau',async t=>{
  t.mock.timers.enable({apis:['Date'],now:now-60000});
  const {db,ask,sale,sales,x} = fixture(t);
  sale(1,'Mezz EC9',7000000,5000000,'2026-01-15');
  sales.cancelOrder(1,1,'Đổi ý');
  x.exec("UPDATE items SET status='Đã bán',soldPrice=7000000,saleDate='2026-01-15' WHERE id='sample1'");
  assert.equal(ask('Doanh số hôm nay').total,0);
  t.mock.timers.tick(30000);
  const {ItemRemover}=require('../src/item-remove');
  const remover=new ItemRemover({
    db,sales,drive:{},poster:{store:new PostStore(db)},inventory:{refreshDrive(){}}
  });
  const result=await remover.remove({
    itemId:'sample1',reason:'ban',confirm:true,only:['post'],date:'2026-01-15',
    price:'8m',facebookLink:'https://www.facebook.com/khach.mau'
  });
  assert.equal(result.ok,true);
  const answer=ask('Doanh số hôm nay');
  assert.equal(answer.total,1);
  assert.match(answer.title,/8\.000\.000.*1 giao dịch/);
  assert.match(ask('Lãi gộp Mezz EC9').title,/3\.000\.000/);
});

test('Không bịa lãi khi thiếu vốn, đồng hạng, lỗ, phân trang theo giao dịch',t=>{
  const {ask,sale,x} = fixture(t);
  sale(1,'Mezz EC9',4000000,null);
  assert.match(ask('Hãng nào lời nhất?').title,/Chưa đủ/);
  x.exec('UPDATE items SET cost=5000000');
  sale(2,'Peri PS05',3000000,4000000);
  assert.match(ask('Lợi nhuận theo hãng').title,/2 hãng đồng hạng.*-1\.000\.000/);
  for(let i=3;i<=20;i++) sale(i,'Peri PS05',3000000,2000000);
  const a = ask('Doanh số'), b = ask('Doanh số',12);
  assert.equal(a.total,20);
  assert.equal(a.rows.length,12);
  assert.equal(b.rows.length,8);
  assert.equal(new Set([...a.rows,...b.rows].map(r=>r.orderId)).size,20);
});

test('Tồn kho tính tuổi thật, phân biệt “trên” và “từ”, loại món đã bán và bài tổng',t=>{
  const {ask,x} = fixture(t);
  x.exec("INSERT INTO items(id,name,stt,status) VALUES('a','Mezz EC9',3,'Còn hàng'),('b','Mezz EC9P',4,'Còn hàng'),('c','Peri PS05',5,'Đã bán')");
  x.exec("INSERT INTO item_entry VALUES('i:a','2025-12-16'),('i:c','2025-01-01')");
  x.exec("INSERT INTO pjob(id,title,kind) VALUES(2,'Tổng hợp','tong'),(3,'Peri PS05','kygui')");
  x.exec("INSERT INTO item_entry VALUES('j:3','2025-12-01')");
  assert.equal(ask('Cây nào tồn lâu nhất?').rows[0].itemKey,'j:3');
  assert.match(ask('Cây hàng nhà tồn lâu nhất?').title,/003.*30 ngày/);
  assert.match(ask('Hàng ký gửi tồn bao lâu?').title,/45 ngày/);
  assert.equal(ask('Cây nào tồn từ 30 ngày?').total,2);
  assert.equal(ask('Cây nào tồn trên 30 ngày?').total,1);
  assert.equal(ask('Cây nào tồn >30 ngày?').total,1);
  assert.equal(ask('Kho còn bao nhiêu cây?').total,3);
  assert.match(ask('Mã 004 tồn bao nhiêu ngày?').title,/Chưa có ngày/);
  assert.match(ask('Ma 003 ton bao nhieu ngay?').title,/30 ngày/);
  assert.match(ask('Cây nào tồn quá 30 ngày?').warning,/1 món thiếu ngày nhập/);
});

test('Khách hỏi, khách đang tìm, không gộp trùng tên, không đưa ghi chú hoặc liên hệ ra câu trả lời',t=>{
  const {x,ask,engine} = fixture(t);
  x.exec("INSERT INTO items(id,name,stt,status) VALUES('a','Mezz EC9',14,'Còn hàng')");
  x.exec("INSERT INTO ppost(id,itemId,title,status,link) VALUES(1,'a','Mezz EC9','ok','https://www.facebook.com/groups/test/posts/a')");
  const add = x.prepare("INSERT INTO pcmt(postId,author,authorId,text,seenAt,buyer,verified,dismissedAt) VALUES(1,'Khách thử',?,?,?,1,?,?)");
  add.run('sample','1',now,1,0);
  add.run('sample','2',now,1,0);
  add.run('other','3',now-DAY,1,0);
  add.run('','4',now,1,0);
  add.run('dismiss','5',now,1,1);
  add.run('invalid','6',now,0,0);
  engine.sync([],now);
  const need = {name:'Trùng tên',source:'Zalo',model:'EC9',brand:'Mezz',contact:'PRIVATE_CONTACT',note:'PRIVATE_NOTE'};
  engine.run('save',need,now);
  engine.run('save',need,now);
  engine.run('save',{...need,status:'won'},now);
  engine.run('save',{...need,model:'EC9P'},now);
  const result = ask('Khách nào từng hỏi mã 014?');
  assert.match(result.title,/2 khách.*4 lượt/);
  assert.match(result.warning,/1 lượt thiếu mã/);
  assert.equal(ask('Ai đã hỏi Mezz EC9 hôm nay?').total,3);
  assert.match(ask('Mẫu nào nhiều khách hỏi nhất?').title,/Mezz EC9.*2 khách/);
  const found = ask('Ai đang tìm Mezz EC9?');
  assert.equal(found.total,2);
  assert.notEqual(found.rows[0].needId,found.rows[1].needId);
  assert.doesNotMatch(JSON.stringify(found),/PRIVATE|contact|person|note":".*PRIVATE/);
});

test('COD, đã nhận, chi phí và hủy đơn khớp sổ, câu hỏi không thay đổi dữ liệu',t=>{
  const {x,local,sales,ask,sale} = fixture(t);
  sale(1,'Peri PS05',4000000,3000000);
  change(sales,{action:'cod',ref:'o:1',revision:0});
  const changes = ()=>[x,local].map(db=>db.prepare('SELECT total_changes() n').get().n);
  const before = changes();
  const cod = ask('Đơn nào đang chờ thu COD?');
  assert.match(cod.title,/3\.500\.000/);
  assert.equal(cod.rows[0].orderId,1);
  assert.match(ask('Đơn #1 còn thu bao nhiêu?').rows[0].value,/3\.500\.000/);
  assert.match(ask('Đã thu bao nhiêu?').title,/500\.000/);
  assert.match(ask('Còn nợ chủ ký gửi bao nhiêu?').title,/Chưa ghi nhận/);
  assert.deepEqual(changes(),before);
  x.exec('BEGIN');
  x.exec("UPDATE sales_payment SET receivedAt=1 WHERE ref='o:1'");
  assert.equal(ask('COD').rows.length,0);
  x.exec('ROLLBACK');
  assert.equal(ask('COD').rows.length,1);
  change(sales,{action:'receive',ref:'o:1',confirm:true,revision:1});
  assert.equal(ask('COD đang chờ thu').rows.length,0);
  assert.match(ask('Đã nhận bao nhiêu tiền?').title,/4\.000\.000/);
  change(sales,{action:'expense',ref:'o:1',amount:'30k',note:'PRIVATE_NOTE',revision:2,requestId:'demo-expense-test'});
  const expense = ask('Tổng chi phí');
  assert.equal(expense.rows[0].orderId,1);
  assert.match(expense.title,/30\.000/);
  assert.doesNotMatch(JSON.stringify(expense),/PRIVATE/);
  x.exec('UPDATE sales_order SET cancelledAt=1');
  assert.equal(ask('Thực thu').rows.length,0);
  assert.match(ask('Đơn #1').title,/Đã hủy/);
  assert.match(ask('Đơn #2').title,/Chưa tìm thấy/);
});

test('Giá rao có căn cứ, thiếu giá, phân biệt mẫu, bỏ bài lặp và nguồn không an toàn',t=>{
  const {x,engine,ask} = fixture(t);
  const offer = x.prepare("INSERT INTO posts(id,author,authorId,akey,link,text,intent,own,capturedAt,brand,model) VALUES(?,'PRIVATE_SELLER',?,?,?,?,'BAN',0,?,'Mezz','EC9')");
  for (const n of [6,8,9,10]) {
    const id = 'post'+n;
    offer.run(id,id,id,'https://www.facebook.com/groups/test/posts/'+id,'Bán Mezz EC9 98% '+n+'tr',now);
  }
  offer.run('repost','post6','post6','https://www.facebook.com/groups/test/posts/x','Bán Mezz EC9 98% 6tr',now-DAY);
  offer.run('dubious','d','d','javascript:alert(1)','Bán Mezz EC9 98% 5mx',now);
  offer.run('other','p','p','','Bán Mezz EC9P 98% 5tr',now);
  engine.sync([],now);
  const result = ask('Giá rao Mezz EC9 7 ngày qua?');
  assert.match(result.title,/8\.500\.000/);
  assert.equal(result.total,5);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|javascript:|EC9P/);
  assert.match(ask('Giá thị trường Mezz?').title,/nhiều mẫu/);
  const low = ask('Bài nào rao giá thấp?');
  assert.equal(low.total,1);
  assert.equal(low.rows[0].sources.length,3);
  assert.match(low.rows[0].url,/posts\/post6$/);
});

test('Giá rao theo ngày dùng chung dữ liệu nhưng tính đúng đầu kỳ và bài đăng lại',t=>{
  const {x,engine,ask} = fixture(t);
  const insert = x.prepare("INSERT INTO posts(id,author,authorId,akey,text,intent,own,capturedAt,brand,model) VALUES(?,'Mẫu',?,?,'Bán Mezz EC9 8tr','BAN',0,?,'Mezz','EC9')");
  const start = Date.parse('2026-01-09T00:00:00');
  insert.run('before','a','a',start-1);
  insert.run('start','b','b',start);
  insert.run('yesterday','c','c',Date.parse('2026-01-14T23:59:59.999'));
  insert.run('repost','c','c',Date.parse('2026-01-15T00:00:00'));
  engine.sync([],now);
  assert.equal(ask('Giá rao Mezz EC9').total,3);
  const cache = engine.market.cache;
  assert.equal(ask('Giá rao Mezz EC9 7 ngày qua').total,2);
  assert.equal(engine.market.cache,cache);
  assert.equal(ask('Giá rao Mezz EC9 hôm nay').rows[0].detail,'15/01/2026');
  assert.equal(ask('Giá rao Mezz EC9 hôm qua').rows[0].detail,'14/01/2026');
  assert.equal(ask('Giá rao Mezz EC9 hôm nay').total,1);
});

test('Hỏi giá qua worker thấy bài mới và bỏ bài đã bán sau khi quét',async t=>{
  const {db,x} = fixture(t,path.join(dir,'ask.db'));
  const service = customerNeeds(db,dir);
  const ask = question=>service.run('ask',{question});
  const regular = 'Giá rao Mezz EC9', calendar = regular+' 7 ngày qua';
  try {
    assert.equal((await ask(regular)).total,0);
    assert.equal((await ask(calendar)).total,0);
    x.exec("INSERT INTO accstats(day,acc,read) VALUES('test','a',1),('test','b',1),('test','c',1)");
    x.prepare("INSERT INTO posts(id,text,intent,own,capturedAt,brand,model) VALUES('new','Bán Mezz EC9 8tr','BAN',0,?,'Mezz','EC9')").run(Date.now());
    assert.equal((await ask(calendar)).total,1);
    assert.match((await ask(regular)).title,/8\.000\.000/);
    x.exec("UPDATE posts SET text='Bán Mezz EC9 9tr' WHERE id='new'");
    assert.match((await ask(calendar)).title,/9\.000\.000/);
    x.exec("UPDATE posts SET sold=1 WHERE id='new'");
    assert.equal((await ask(regular)).total,0);
    assert.equal((await ask(calendar)).total,0);
  } finally { await service.close(); }
});

test('Câu mơ hồ, ngoài phạm vi, điều kiện không hỗ trợ và đầu vào sai',t=>{
  const {ask} = fixture(t);
  for (const q of ['Thời tiết?', 'Xóa đơn #2', 'Gửi thông tin khách', 'Doanh thu tháng 20/2025',
    'Đơn nào chưa cọc?', 'COD đã về?', 'Doanh thu 30 ngày', 'Doanh thu 2025',
    'Lãi 400 ngày qua', 'Lãi hôm qua và hôm nay', 'COD tháng trước', 'Đã thu COD bao nhiêu?',
    'Lãi ròng', 'Đơn nào chưa thu tiền?', 'Giá thị trường?', 'Vốn tồn hôm qua', 'DELETE FROM items',
    'Có khách nào hỏi cây này chưa?', 'Doanh thu hàng ký gửi', 'Tỷ suất lãi trung bình']) {
    assert.equal(ask(q).clarify,true,q);
  }
  for (const question of [null,'',' ','x'.repeat(241),[]]) assert.throws(()=>ask(question),{http:400});
  assert.throws(()=>ask('Doanh số',-1),{http:400});
});
