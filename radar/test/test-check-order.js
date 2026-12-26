'use strict';
// Thứ tự mở bài đọc bình luận khi tồn đọng vài trăm bài.
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-check-'));
const {DB}=require('../src/db'), {PostStore}=require('../src/poster'), {dueChecks}=require('../src/buyer-reply');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
const H=3600e3, NOW=Date.now();

function fixture(t) {
  const db=new DB(':memory:'), x=db.db; new PostStore(db); t.after(()=>x.close());
  x.prepare("INSERT INTO pjob(id) VALUES(1)").run();
  let n=0;
  const post=(id,{age,read=0,due=1,acc='a'})=>x.prepare(`INSERT INTO ppost(id,jobId,acc,gid,status,link,postedAt,lastCheckAt,nextCheckAt)
    VALUES(?,1,?,'g','ok','https://x',?,?,?)`).run(id,acc,NOW-age*H,read?NOW-read*H:0,NOW-due*H);
  const ask=(postId,{buyer=1,replied=0,dismissedAt=0}={})=>x.prepare(`INSERT INTO pcmt(postId,author,text,buyer,replied,dismissedAt)
    VALUES(?,?,'giá',?,?,?)`).run(postId,'k'+(++n),buyer,replied,dismissedAt);
  const ids=(limit,now=NOW)=>dueChecks(x,'a',now,limit).map(r=>r.id);
  // Một lượt mở bài thật: hẹn đọc lại như maintenance.
  const read=(list,now)=>{for(const id of list){const age=now-x.prepare('SELECT postedAt FROM ppost WHERE id=?').get(id).postedAt;
    x.prepare('UPDATE ppost SET lastCheckAt=?, nextCheckAt=? WHERE id=?').run(now,now+(age<6*H?.6:age<24*H?1.75:4.5)*H,id);}};
  return {x,post,ask,ids,read};
}

test('khách đang chờ, rồi bài mới chưa đọc, rồi bài dưới 24 giờ, rồi bài cũ',t=>{
  const {post,ask,ids}=fixture(t);
  post(1,{age:72,read:50,due:70});   // bài cũ quá hạn rất lâu
  post(2,{age:10,read:5});
  post(3,{age:3});                   // chưa đọc
  post(4,{age:8});                   // chưa đọc, cũ hơn bài 3
  post(5,{age:30,read:5});ask(5);
  post(6,{age:.5});                  // mới đăng chưa tới 1 giờ
  post(7,{age:100,due:90});          // quá 4 ngày
  post(8,{age:3,due:-1});            // chưa tới hạn
  post(9,{age:3,acc:'b'});
  post(10,{age:40,read:9});ask(10,{replied:1});ask(10,{buyer:0});
  post(11,{age:40,read:9,due:2});ask(11,{dismissedAt:1});
  assert.deepEqual(ids(4),[5,3,2,1]);
  assert.deepEqual(ids(20),[5,3,2,1,4,6,11,10]);
});

test('vài trăm bài tồn: bài vừa đăng được đọc ngay, không hàng nào bị bỏ đói',t=>{
  const {post,ask,ids,read}=fixture(t);
  for(let i=1;i<=300;i++)post(i,{age:25+i%60,read:20,due:1+i%70});          // bài cũ tồn đọng
  for(let i=301;i<=500;i++)post(i,{age:2+(i%20)});                          // bài mới chưa đọc
  for(let i=501;i<=530;i++){post(i,{age:30,read:8,due:5});ask(i,{buyer:2});} // câu "có thể là khách" không ai đáp
  for(let i=531;i<=560;i++)post(i,{age:12,read:6,due:3});
  post(600,{age:1.1});
  assert.ok(ids(3).includes(600),'bài mới nhất chưa đọc không bị bài quá hạn 70 giờ chèn');
  const got=[0,0,0,0];
  for(let round=0;round<60;round++){
    const now=NOW+round*5*60e3, size=2+round%3, list=ids(size,now);
    assert.equal(list.length,size,'số bài mở mỗi vòng giữ nguyên');
    for(const id of list)got[id>600?2:id===600||id>300&&id<=500?1:id<=300?3:id<=530?0:2]++;
    read(list,now);
  }
  assert.ok(got[1]>=got[2]&&got.every(n=>n>=15),String(got));
});
