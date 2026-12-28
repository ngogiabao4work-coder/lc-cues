'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lc-home-'));
process.env.LCR_DATA_DIR=dir;
process.env.LCR_TEST='1';
const {DB} = require('../src/db');
const {PostStore,dayKey} = require('../src/poster');
const {SalesStore} = require('../src/sales');
const {Consign} = require('../src/consign');
const {createDashboard,period} = require('../src/dashboard');
const {publicationReport} = require('../src/post-report');
const {seed} = require('./dashboard-fixture');
const now = new Date(2026,11,19,10,0).getTime();
const params = s => new URLSearchParams(s);
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));

function fixture(t,withData=true,scans=[]) {
  const db = new DB(':memory:');
  t.after(()=>db.db.close());
  const poster={store:new PostStore(db), runners:{}, activity:()=>({active:2,queued:1})};
  new (require('../src/drive').DriveLink)(db);
  new SalesStore(db,{});
  new Consign({poster});
  db.db.exec(`CREATE TABLE web_settings(k TEXT PRIMARY KEY, v TEXT);
    INSERT INTO web_settings VALUES('published','{"at":123,"hash":"PRIVATE_HASH"}')`);
  if(withData) seed(db,now);
  const inventory = {status:()=>({drive:{configured:true,error:'PRIVATE_PATH'},notion:{configured:true,customerUrl:'PRIVATE_URL',backlog:3}})};
  const read = createDashboard({db,poster,inventory,scanner:{status:{running:true,accounts:scans}},saleCheck:{count:()=>4},newBuyerCount:()=>3,webRequests:()=>2});
  return {sql:db.db, store:poster.store, home:(p='',at=now)=>read(params(p),at)};
}

test('Ngày trên máy, kỳ so sánh cùng độ dài, đầu năm và năm nhuận',()=>{
  const first = new Date(2024,0,1,0,0).getTime();
  assert.deepEqual(period(params('period=month'),first),{today:'2024-01-01',from:'2024-01-01',to:'2024-01-01',
    days:1,prevFrom:'2023-12-31',prevTo:'2023-12-31',chartFrom:'2023-12-26'});
  const feb = period(params('period=lastMonth'),new Date(2024,2,20).getTime());
  assert.equal(feb.days,29);
  assert.equal(feb.to,'2024-02-29');
  assert.equal(period(params('period=days30'),now).days,30);
  assert.equal(period(params('period=week'),now).from,'2026-12-13');
  for(const input of ['period=invalid','period=custom','period=custom&from=2026-02-29&to=2026-03-01',
    'period=custom&from=2025-01-01&to=2026-11-30','period=custom&from=2026-12-18&to=2026-12-17',
    'period=custom&from=2026-12-19&to=2026-12-20']) assert.throws(()=>period(params(input),now),{http:400});
});
test('Không nhân đôi đơn hoặc cộng đơn hủy. Ngày bán ưu tiên hơn thời điểm nhập',t=>{
  const {home,sql} = fixture(t);
  const d = home();
  assert.deepEqual(d.current,{amount:8700000,orders:2,cost:6900000,gross:1800000,priced:2,missing:0,unpriced:0});
  assert.equal(d.previous.amount,3500000);
  assert.equal(d.series.length,7);
  assert.equal(d.series.at(-1).orders,2);
  assert.equal(home('period=week').current.orders,8);
  assert.equal(d.stock.available,19);
  assert.equal(d.stock.missingPrice,2);
  assert.equal(d.stock.capital,46500000);
  sql.exec("DELETE FROM item_sold_local WHERE itemId='2'");
  assert.equal(home().current.orders,3);
  assert.equal(home('period=yesterday').current.orders,0);
});
test('Loại thư mục Đã Bán, giữ vốn món cọc và tách số có thể bán',t=>{
  const {sql,home} = fixture(t);
  sql.exec("INSERT INTO itemdir(itemId,dir) VALUES('k1','ban'); INSERT INTO drivedirs(dir,place) VALUES('ban','ban'); UPDATE sales_lead SET itemId='k3',stage='deposit' WHERE id=9");
  const stock=home().stock;
  assert.equal(stock.available,18);
  assert.equal(stock.held,1);
  assert.equal(stock.capital,44000000);
  assert.equal(stock.missingPrice,1);
  // Món giữ cọc chưa có giá: Kho không nhắc giá nữa nên Trang chủ cũng không đếm. Dòng còn cây khác thì vẫn nhắc.
  sql.exec("UPDATE items SET price=NULL WHERE id='k3'");
  assert.equal(home().stock.missingPrice,1);
  sql.exec("UPDATE items SET qty=2 WHERE id='k3'");
  assert.equal(home().stock.missingPrice,2);
});
test('Đếm riêng acc quét dừng vì cảnh báo và acc không đọc được bài',t=>{
  const {home} = fixture(t,true,[{alert:'PRIVATE_ALERT',blind:'x'},{alert:'',blind:'3 nhóm'},{alert:''}]);
  const {tasks} = home();
  assert.deepEqual([tasks.scanStopped,tasks.blind],[1,1]);
  assert.doesNotMatch(JSON.stringify(home()),/PRIVATE_ALERT/);
});
test('Giữ đơn cũ, loại khoản thiếu vốn khỏi lãi, ghi nhận lỗ và liệt kê đúng chi tiết',t=>{
  const {sql,home} = fixture(t);
  sql.prepare('INSERT INTO item_sold_local(itemId,soldAt,saleDate,price) VALUES(?,?,?,?)').run('legacy',now,dayKey(now),700000);
  sql.exec("UPDATE items SET cost=5600000 WHERE id='1'");
  const d=home();
  assert.equal(d.current.gross,700000);
  assert.equal(d.current.missing,1);
  assert.equal(d.current.amount,9400000);
  assert.equal(home('detail=1').rows.length,3);
  assert.deepEqual(home('detail=1').rows.map(r=>r.id).sort(),[0,1,8],'có mã đơn để mở lại, bản ghi cũ không có đơn thì 0');
  assert.equal(home('detail=1&page=1').rows.length,0);
  sql.exec("UPDATE items SET cost=NULL WHERE id='8'");
  assert.equal(home().current.gross,-200000);
  assert.equal(home().current.missing,2);
});
test('Tách doanh số ký gửi, khoản còn phải trả và chênh lệch theo ngày',t=>{
  const {sql,home} = fixture(t);
  assert.deepEqual({...home().consign},{orders:1,amount:3600000,gross:400000,missing:0});
  assert.deepEqual({...home('period=yesterday').kg},{available:1,unpaid:1,owed:3200000,unknown:0});
  assert.equal(home('period=week').consign.gross,650000);
  sql.exec("UPDATE kg_item SET due=NULL WHERE dir='a'");
  assert.equal(home().kg.unknown,1);
  assert.equal(home().consign.missing,1);
  assert.equal(home().consign.gross,0);
});
test('Tỷ lệ up: đếm theo giờ gửi và giờ bỏ, đúng kỳ, giữ acc đã gỡ, không đưa mã bài ra ngoài',t=>{
  const {sql,home} = fixture(t);
  const vn = Date.parse('2026-12-19T17:00:00+07:00'), day = 86400000, midnight = Date.parse('2026-12-19T00:00:00+07:00');
  sql.exec("DELETE FROM pact; DELETE FROM pup; DELETE FROM ppost; INSERT INTO ppost(id,acc) VALUES(1,'A'),(2,'gone')");
  const act = sql.prepare("INSERT INTO pact(acc,kind,t,postId,facebookCommentId) VALUES(?,?,?,1,?)");
  const slot = sql.prepare("INSERT INTO pup(postId,n,at,doneAt,skipNote) VALUES(?,1,?,?,?)");
  act.run('A','up',midnight,'1'); act.run('A','up',vn,''); act.run('A','first',vn,'2'); act.run('A','reply',vn,'3');
  act.run('A','up',midnight-1,'4');
  slot.run(1,vn,vn,'bài đang tự nổi'); slot.run(1,vn,vn,''); slot.run(1,vn+day,0,''); slot.run(1,vn,vn,'món đã bán');
  slot.run(2,vn-2*day,vn-2*day,'hết lượt hôm nay');
  const up = q => home(q,vn).up, sum = u => [u.total.done,u.total.unsure,u.total.skipped];
  assert.deepEqual(sum(up('posting=today')),[1,1,1]);
  assert.deepEqual(sum(up('posting=yesterday')),[1,0,0]);
  const week = up('posting=7');
  assert.deepEqual(sum(week),[2,1,2]);
  assert.deepEqual([week.total.full,week.total.hot,week.total.busy],[1,1,0]);
  assert.deepEqual([week.accounts.at(-1).name,week.accounts.at(-1).removed,week.accounts.at(-1).skipped],['gone',true,1]);
  assert.ok(week.accounts.every(r=>!('acc' in r)));
});
test('Thẻ Đăng bài: mỗi acc một dòng, ba kết quả cộng đủ số gửi, theo kỳ giờ Việt Nam',t=>{
  const {sql,store,home} = fixture(t);
  const vn = Date.parse('2026-12-19T17:00:00+07:00'), day = 86400000, midnight = Date.parse('2026-12-19T00:00:00+07:00');
  sql.exec('DELETE FROM ppost; DELETE FROM pact');
  const post = sql.prepare("INSERT INTO ppost(acc,gid,postedAt,status,link,buyers,reviewNote) VALUES(?,'g1',?,?,?,?,?)");
  const add = (acc,at,status,link='',buyers=0,note='') => post.run(acc,at,status,link,buyers,note);
  add('A',midnight,'ok','PRIVATE_LINK',2);
  add('A',vn,'ok','PRIVATE_LINK',1,'Sai số thứ tự 2');
  add('A',vn,'cho_duyet'); add('A',vn,'khong_ro'); add('A',vn,'ok');           // gửi rồi mà chưa có link: còn chờ
  for (const status of ['tu_choi','khong_len','da_go','mat','khong_thay','het_han']) add('B',vn,status);
  add('A',midnight-1,'ok','PRIVATE_LINK',4); add('gone',vn-3*day,'ok','PRIVATE_LINK'); add('A',vn-8*day,'khong_thay');
  add('A',midnight+day,'ok','PRIVATE_LINK');
  store.db.saveSettings({postPausedUntil:{B:vn+3600000}});
  const d = home('period=yesterday',vn), row = (r,...keys) => keys.map(k=>r[k]);
  assert.equal(d.posting.period,'today');
  assert.deepEqual(d.posting.accounts.map(r=>row(r,'name','sent','live','waiting','failed','buyers','target')),
    [['Tài khoản A',5,2,3,0,3,24],['Tài khoản B',6,0,0,6,0,20],['Tài khoản C',0,0,0,0,0,12]]);
  assert.deepEqual(d.posting.total,{sent:11,live:2,waiting:3,failed:6,buyers:3});
  assert.equal(d.posting.activity.queued,1);
  assert.match(d.posting.autoReview,/^còn 1 nhóm chờ, đang tắt tự chạy$/);
  assert.deepEqual(d.posting.accounts.map(r=>r.pausedUntil),[0,vn+3600000,0]);
  assert.deepEqual([d.tasks.paused,d.tasks.fix],[1,1]);
  assert.deepEqual(home('posting=yesterday',vn).posting.total,{sent:1,live:1,waiting:0,failed:0,buyers:4});
  const week = home('posting=7',vn).posting;
  assert.equal(week.total.sent,13);
  assert.deepEqual([week.accounts.at(-1).removed,week.accounts.at(-1).sent,week.accounts.at(-1).target],[true,1,0]);
  // Cùng kỳ thì khớp với danh sách lượt gửi.
  for (const period of ['today','yesterday','7','30']) {
    const list = publicationReport(store,params('compact=1&days='+period),vn).total, sum = home('posting='+period,vn).posting.total;
    assert.deepEqual([sum.sent,sum.live,sum.waiting],[list.attempts,list.posts,list.pending+list.uncertain]);
  }
  assert.equal(home('',vn+2*3600000).tasks.paused,0);
  assert.equal(d.systems.published,123);
  assert.deepEqual([d.systems.web,d.tasks.webHeld,d.tasks.webRequests],[{failing:0,unchecked:false},0,2]);
  const web = (k,v) => sql.prepare('INSERT OR REPLACE INTO web_settings VALUES(?,?)').run(k,JSON.stringify(v));
  web('publishState',{fails:2,since:456,message:'PRIVATE_ERROR',problems:[{code:'001',name:'PRIVATE_NAME',why:'x'}]});
  web('published',{at:123,verified:false});
  const broken = home('',vn);
  assert.deepEqual([broken.systems.web,broken.tasks.webHeld],[{failing:456,unchecked:true},1]);
  assert.doesNotMatch(JSON.stringify(broken),/PRIVATE_/);
  assert.equal(d.systems.drive.error,true);
});
test('Qua 0 giờ vẫn nhắc đủ lượt cần đối soát như bảng đối soát',t=>{
  const {sql,store,home} = fixture(t);
  const add = sql.prepare("INSERT INTO ppost(acc,postedAt,status,link) VALUES('A',?,?,?)");
  add.run(now-2*86400000,'ok','');
  for (const status of ['ok','khong_len','khong_thay','het_han']) add.run(now-2*86400000,status,'PRIVATE_LINK');
  for (const at of [now,new Date(2026,11,19,23,59).getTime(),new Date(2026,11,20,0,1).getTime(),new Date(2026,11,22,9,0).getTime()]) {
    const d = home('',at);
    assert.equal(d.tasks.publications,4);
    assert.equal(d.tasks.publications,store.reviewPublications().length);
  }
  store.skipReviews();
  assert.equal(home().tasks.publications,0);
});
test('Chỉ đọc dữ liệu tổng hợp, loại tên khách, link, ghi chú, đường dẫn và cấu hình',t=>{
  const {sql,home} = fixture(t);
  sql.exec('PRAGMA query_only=ON');
  for(const query of ['','detail=1','period=month','period=custom&from=2026-11-01&to=2026-12-01'])
    assert.doesNotMatch(JSON.stringify(home(query)),/PRIVATE_/);
});
test('Mục tiêu tháng độc lập kỳ lọc, loại đơn hủy và COD đã thu',t=>{
  const {sql,home}=fixture(t);
  const expected=home('period=month').current.amount;
  assert.equal(expected,30600000);
  sql.exec(`INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery,receivedAt)
    VALUES('o:1','zalo','','cod',0,'shipping',0), ('o:2','store','','cod',0,'delivered',111),
      ('o:9','store','','cod',0,'returned',0)`);
  const historical=home('period=custom&from=2024-02-01&to=2024-02-29');
  assert.equal(historical.current.amount,0);
  assert.equal(historical.monthAmount,expected);
  assert.equal(historical.tasks.pending,1);
  sql.exec("UPDATE sales_order SET notionState='undo_blocked' WHERE id=1");
  assert.equal(home().monthAmount,expected-5400000);
  assert.equal(home('period=lastMonth',new Date(2027,0,1).getTime()).monthAmount,0);
});

test('Kho trống và lịch sử xuất bản lỗi không chặn Trang chủ',t=>{
  const {sql,home}=fixture(t,false);
  sql.exec("UPDATE web_settings SET v='?'");
  const d=home();
  assert.equal(d.systems.published,0);
  assert.equal(d.current.orders,0);
  assert.equal(d.stock.capital,0);
  assert.equal(d.kg.owed,0);
  assert.equal(d.series.every(r=>r.amount===0),true);
});

test('vốn tồn theo ngày nhập thật, ngưỡng lồng nhau, không tính đã bán hoặc ký gửi',t=>{
  const {sql,home}=fixture(t);
  sql.exec("INSERT INTO item_entry VALUES('i:k1','2026-11-19'),('i:k2','2026-11-18'),('i:k3','2026-10-01'),('i:1','2026-10-01'),('k:1','2026-10-01')");
  const s=home().stock;
  assert.deepEqual([s.older30,s.older60,s.capital30,s.capital60,s.undated],[2,1,5000000,2500000,16]);
});
