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
  for (const change of [()=>db.postDone('p','xoa'),()=>db.setStatus('p','xoa')]) {
    assert.throws(change,/lỗi giả lập/);
    assert.deepEqual(state(),original);
    assert.equal(x.isTransaction,false);
  }
  x.exec('DROP TRIGGER fail');
  x.exec('BEGIN');
  x.exec(fail);
  assert.throws(()=>db.postDone('p','xoa'),/lỗi giả lập/);
  assert.deepEqual(state(),original);
  assert.equal(x.isTransaction,true);
  x.exec('ROLLBACK');
});

test('Bỏ bài thì ẩn bình luận chưa xử lý, lấy lại bài thì bình luận hiện lại',t=>{
  const {db,x,post,comment}=fixture(t);
  post('p');
  comment('p','a');
  comment('p','b','MUA',0,'tiemnang');
  const status=()=>[x.prepare('SELECT status FROM posts').get().status,...x.prepare('SELECT status FROM comments ORDER BY id').all().map(r=>r.status)];
  assert.equal(db.postDone('p','xoa'),1);
  assert.deepEqual(status(),['xoa','xoa','tiemnang']);
  assert.equal(db.postDone('p',''),1);
  assert.deepEqual(status(),['','','tiemnang']);
  assert.equal(db.postDone('','xoa'),0);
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
