'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-priority-'));
const {DB}=require('../src/db');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
const hour=3600000;
function fixture(t) {
  const db=new DB(':memory:'),x=db.db,now=Date.now();
  t.after(()=>x.close());
  const post=(id,age=1,region='HCM',price=0)=>x.prepare(`INSERT INTO posts
    (id,text,author,link,capturedAt,postedApprox,intent,own,region,price,ptype,brand,model,cmtCnt)
    VALUES(?, 'Ngọn mẫu','Chủ bài','demo',?,?,'BAN',0,?,?,'Ngọn','Peri','P20',5)`).run(id,now,now-age*hour,region,price);
  let n=0;
  const comment=(postId,author,kind='MUA',age=0,status='',text='xin giá ạ')=>x.prepare(`INSERT INTO comments
    (id,postId,akey,cAuthor,kind,capturedAt,status,text) VALUES(?,?,?,?,?,?,?,?)`)
    .run('c'+(++n),postId,author,author,kind,now-age*hour,status,text);
  return {db,x,post,comment,now};
}
test('Hoàn tác Bỏ cả bài giữ lần xử lý sau, mốc đã nhắn và bình luận mới',t=>{
  const {db,x,post,comment}=fixture(t);
  post('p');
  comment('p','a');
  comment('p','b');
  comment('p','c','MUA',1,'xong');
  x.exec("UPDATE posts SET status='xong', statusAt=123");
  const drop=()=>db.postDone('p','xoa',{withUndo:true});
  const first=drop();
  assert.equal(first.n,2);
  db.setCommentStatus('c1','tiemnang','đã gọi lại');
  comment('p','d');
  assert.equal(db.undoPost(JSON.parse(JSON.stringify(first.undo))),1);
  assert.deepEqual(x.prepare('SELECT status FROM comments ORDER BY id').all().map(r=>r.status),['tiemnang','','xong','']);
  assert.equal(x.prepare("SELECT note FROM comments WHERE id='c1'").get().note,'đã gọi lại');
  assert.deepEqual({...x.prepare('SELECT status,statusAt FROM posts').get()},{status:'xong',statusAt:123});
  assert.throws(()=>db.undoPost(first.undo),{http:409});

  const second=drop(), third=drop();
  assert.throws(()=>db.undoPost(second.undo),{http:409});
  db.setStatus('p','xong');
  assert.throws(()=>db.undoPost(third.undo),{http:409});
  assert.equal(x.prepare('SELECT status FROM posts').get().status,'xong');
  const restore=db.postDone('p','',{withUndo:true});
  assert.equal(db.undoPost(restore.undo),3);
  assert.deepEqual(x.prepare('SELECT status FROM comments ORDER BY id').all().map(r=>r.status),['tiemnang','xoa','xong','xoa']);
});

test('Lỗi khi xử lý bình luận thứ hai hoàn lại cả bài và giữ đúng giao dịch ngoài',t=>{
  const {db,x,post,comment}=fixture(t);
  post('p');
  comment('p','a');
  comment('p','b');
  const state=()=>[x.prepare('SELECT status,statusAt FROM posts').get(),...x.prepare('SELECT status,note FROM comments ORDER BY id').all()];
  const original=state();
  const fail=`CREATE TRIGGER fail BEFORE UPDATE ON comments WHEN NEW.id='c2'
    BEGIN SELECT RAISE(ABORT,'lỗi giả lập'); END`;
  x.exec(fail);
  for (const change of [()=>db.setCommentStatus(['c1','c2'],'xong','mới'),()=>db.postDone('p','xoa'),()=>db.setStatus('p','xoa')]) {
    assert.throws(change,/lỗi giả lập/);
    assert.deepEqual(state(),original);
    assert.equal(x.isTransaction,false);
  }
  x.exec('DROP TRIGGER fail');
  const {undo}=db.postDone('p','xoa',{withUndo:true});
  const hidden=state();
  x.exec('BEGIN');
  x.exec(fail);
  assert.throws(()=>db.undoPost(undo),/lỗi giả lập/);
  assert.deepEqual(state(),hidden);
  assert.equal(x.isTransaction,true);
  x.exec('ROLLBACK');
  assert.equal(db.undoPost(undo),2);
  assert.deepEqual(state(),original);
});

test('Ẩn Dealer và danh sách đen, giữ loại khi hoàn tác, đúng số đếm và hạn 48 giờ',t=>{
  const {db,post,comment}=fixture(t);
  post('a');post('b');
  for (const k of ['dealer','black']) {db.setAuthor(k,k);comment('a',k);}
  comment('a','buyer'); comment('b','buyer'); comment('b','buyer','NGUON');
  comment('a','old','MUA',49);
  const q=opts=>db.commentQuery(opts);
  assert.equal(q().rows.length,2);
  assert.equal(q().counts.MUA,2);
  assert.equal(q({includeDealer:true}).total,4);
  assert.equal(q({status:'all'}).total,3);
  assert.equal(q({status:'all',includeDealer:true}).total,5);
  assert.equal(q({q:'buyer'}).counts.NGUON,1);
  db.setAuthor('buyer','white');
  const u=db.setCommentTho('buyer','Khách');
  assert.ok(db.authorList('dealer').has('buyer'));
  assert.equal(q().total,0);
  assert.equal(q({kind:'NGUON'}).total,0);
  assert.equal(q({includeDealer:true}).total,4);
  db.undoCommentDealer(u.undo);
  assert.ok(db.authorList('white').has('buyer'));
  assert.equal(q().total,2);
  assert.throws(()=>db.undoCommentDealer(u.undo));
  for(const k of ['','anon:x','name:'])assert.throws(()=>db.setCommentTho(k),/Không đánh dấu được người ẩn danh/);
});

test('Ưu tiên · 5 người hỏi (3 Dealer), bài toàn Dealer, xử lý hết, hoà điểm và bỏ cả bài',t=>{
  const {db,post,comment,x}=fixture(t);
  for(const id of ['d1','d2','d3'])db.setAuthor(id,'dealer');
  post('hot',10); post('new',1); post('only',3); post('tie',2);
  for(const key of ['d1','d2','d3']){comment('hot',key);comment('only',key);}
  for(const id of ['hot','new','tie'])for(const key of ['b1','b2'])comment(id,key);
  comment('hot','b1');comment('hot','b1','NGUON');comment('hot','b1','THO');
  const d=db.commentQuery();
  assert.deepEqual(d.headers.map(h=>h.postId),['hot','only','new','tie']);
  const h=d.headers[0];
  assert.deepEqual([h.nguoiHoi,h.dealerHoi,h.nguoiChao,h.diem],[5,3,1,61]);
  assert.equal(d.counts.MUA,d.rows.length);
  assert.equal(d.rows.some(r=>r.postId==='only'),false);
  x.exec("UPDATE comments SET status='xong' WHERE postId='hot'");
  assert.equal(db.commentQuery().headers[0].postId,'hot');
  db.postDone('hot','xoa');
  assert.ok(!db.commentQuery().headers.some(h=>h.postId==='hot'));
  assert.equal(db.commentQuery({sort:'new',includeDealer:true}).total,7);
});
test('Điểm tối đa, giá, HCM và mốc thời gian lấy theo bài gốc',t=>{
  const {db,now,post,comment}=fixture(t);
  post('p',1,'HCM',1500);
  for(let i=0;i<12;i++)comment('p','k'+i);
  const points=offset=>db.commentHot(['p'],now+offset*hour).get('p').diem;
  assert.deepEqual([points(0),points(5),points(23)],[125,119,113]);
});

test('Giữ hạn mức, bài HCM 30 phút được ưu tiên, tính độ phủ và trễ lần đầu',t=>{
  const {db,x,now,post,comment}=fixture(t);
  post('old',20); post('fresh',.5); post('recent',4); post('other',1,'KHAC'); post('empty',1);
  x.exec("UPDATE posts SET cmtCnt=0 WHERE id='empty'");
  assert.deepEqual(db.commentQueue(1).map(r=>r.id),['fresh']);
  assert.equal(db.commentQueue(2).length,2);
  // Lượt đọc lại đủ điều kiện của bài còn trong khung hai giờ.
  post('retry',1.8);
  x.prepare("UPDATE posts SET cmtAt=? WHERE id='retry'").run(now-1.5*hour);
  assert.deepEqual(db.commentQueue(2).map(r=>r.id),['fresh','retry']);
  x.prepare("UPDATE posts SET cmtAt=? WHERE id='recent'").run(now);
  comment('recent','buyer','MUA',3.5);
  comment('recent','other','MUA',1);
  comment('retry','buyer','MUA',.8);
  assert.deepEqual(db.commentCoverage(now),{eligible:4,read:2,coverage:50,samples:2,medianMs:45*60000});
});

test('Phân loại lời chào kèm giá và câu hỏi, chỉ sửa nhãn của 14 ngày',t=>{
  const classify=text=>require('../src/core').classifyComment(text).kind;
  const offers=['4mx có Jf-JP2 tẩy infinity (bao nhảy)','ké 470k mua ib tặng kèm đầu tẩy mới',
    'sẵn giá 2tr5','new 600k','lướt 3.500.000','ship 500k'];
  for(const text of offers)assert.equal(classify(text),'NGUON',text);
  for(const text of ['xin giá ạ','còn k ạ','ib e lấy','có 4m không','new 3tr xin giá','500k ship em lấy'])assert.equal(classify(text),'MUA',text);
  const {db,post,comment,x,now}=fixture(t);
  post('p');
  comment('p','a','MUA',0,'xong',offers[0]);
  comment('p','b','MUA',15*24,'',offers[1]);
  assert.equal(db.reclassifyComments(14,now),1);
  assert.equal(db.reclassifyComments(14,now),0);
  assert.deepEqual(x.prepare('SELECT kind,status FROM comments ORDER BY id').all().map(r=>[r.kind,r.status]),[['NGUON','xong'],['MUA','']]);
});
