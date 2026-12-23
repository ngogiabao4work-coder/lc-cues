'use strict';
const {dayKey} = require('../src/poster');

// Chỉ gọi với DB thử. Không chép thông tin tài khoản, giá hay liên hệ thật.
function seed(db, now = Date.now()) {
  db.saveSettings({driveRoot:'',driveAutoCreate:false,postAuto:false,commentBg:false,
    postAccounts:['A','B','C'].map(id=>({id,name:'Tài khoản '+id})), postAccTargets:{A:24,B:20,C:12}});
  const x=db.db, at = days => {const d=new Date(now); d.setDate(d.getDate()-days); return d.getTime();};
  const item = x.prepare("INSERT INTO items(id,name,status,cost,price) VALUES(?,?,'Còn hàng',?,?)");
  const sold = x.prepare(`INSERT INTO item_sold_local(itemId,soldAt,saleDate,price,orderId,customerName,saleNote)
    VALUES(?,?,?,?,?,'PRIVATE_CLIENT','PRIVATE_NOTE')`);
  const sale = x.prepare(`INSERT INTO sales_order(id,leadId,itemId,itemName,amount,deposit,at,cancelledAt)
    VALUES(?,?,?,?,?,100000,?,?)`);
  const lead = x.prepare("INSERT INTO sales_lead(id,name,stage,createdAt,updatedAt) VALUES(?,'PRIVATE_LEAD','won',?,?)");
  const amounts=[5400,3500,6200,3200,5100,2700,1200,3300,2400];
  amounts.forEach((thousands,i)=>{
    const days=i===7 ? 0 : i, id=i+1, name='Gậy mẫu '+id, value=thousands*1000;
    item.run(String(id),name,value-900000,value);
    lead.run(id,now,now);
    sale.run(id,id,String(id),name,value,now,i===8?now:0);
    if (i!==8) sold.run(String(id),now,dayKey(at(days)),value,id);
  });
  for (let i=0;i<18;i++) item.run('k'+i,'Cơ mẫu '+i,2500000,i<2?null:3200000);
  const kg=x.prepare(`INSERT INTO kg_item(owner,dir,name,due,state,final,closedAt,paidAt)
    VALUES('PRIVATE_OWNER',?,'Ký gửi mẫu',?,?,?,?,?)`);
  kg.run('a',3200000,'sold',3600000,now,null);
  kg.run('b',2200000,'sold',2450000,at(1),now);
  kg.run('c',1800000,'open',null,null,null);
  const post=x.prepare("INSERT INTO ppost(acc,gid,postedAt,status,link) VALUES(?,'g1',?,?,?)");
  const sent=x.prepare("INSERT INTO pact(acc,kind,t) VALUES(?,'post',?)");
  for(const [acc,n] of [['A',18],['B',10],['C',4]]) for(let i=0;i<n;i++) {
    sent.run(acc,now);
    post.run(acc,now,i ? 'ok' : acc==='C'?'khong_ro':'cho_duyet',i?'PRIVATE_LINK':'');
  }
  // Up: 4 lượt đã lên, 1 chưa xác nhận, 3 bỏ vì hết lượt hoặc bận. Lượt chưa tới giờ và món đã bán không tính.
  const up=x.prepare("INSERT INTO pact(acc,kind,t,postId,facebookCommentId) VALUES(?,'up',?,?,?)");
  for(const [acc,t,id,mark] of [['A',now,2,'11'],['A',now,3,'12'],['A',now,4,'13'],['A',now,5,''],['B',now,20,'14'],['A',at(3),2,'15']]) up.run(acc,t,id,mark);
  const slot=x.prepare("INSERT INTO pup(postId,n,at,doneAt,skipNote) VALUES(?,1,?,?,?)");
  for(const [id,done,note] of [[2,now,'hết lượt hôm nay'],[3,now,'lỡ giờ (acc bận, không kịp mở bài)'],[20,now,'hết lượt hôm nay'],[4,now,'món đã bán'],[5,0,''],[6,now,'']]) slot.run(id,now,done,note);
  x.exec("INSERT INTO pcmt(postId,facebookId,buyer,verified,author,text) VALUES(2,'demo1',1,1,'PRIVATE_AUTHOR','PRIVATE_COMMENT'),(2,'demo2',1,1,'',''),(3,'demo3',1,1,'','')");
}
module.exports = {seed};
