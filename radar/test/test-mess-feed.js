'use strict';
/* Nhận tin từ tiện ích trình duyệt. Tên và mã đều là giả. */
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const dir=process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'lcr-mess-'));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
const {DB}=require('../src/db'),{PostStore}=require('../src/poster'),{SalesStore}=require('../src/sales');
const {createInbox}=require('../src/inbox'),{createFeed,ORIGIN}=require('../src/mess-feed');
const HOUR=3600e3,DAY=24*HOUR;

function fixture(t) {
  const db=new DB(':memory:');t.after(()=>db.db.close());
  const sales=new SalesStore(db),store=new PostStore(db),clock={now:Date.now()},now=()=>clock.now;
  db.saveSettings({postAccounts:[{id:'a1',name:'Acc Một'},{id:'a2',name:'Acc Hai'}]});
  db.upsertItems([{id:'peri',name:'Ngọn Peri',status:'Còn hàng',price:1800000}]);
  const feed=createFeed({db,poster:{store},dataDir:dir,clock:now,hold:200});
  const inbox=createInbox({db,poster:{store},sales,feed,clock:now});
  const get=(tab='can')=>inbox.get(new URLSearchParams({tab}));
  const send=(rows,view='chat',acc='a1')=>feed.take(acc,[{view,state:'ok',rows}]);
  return {db,store,x:db.db,feed,inbox,clock,get,send};
}
const chat=(id,text,more={})=>({id:'10000'+id,name:'Khách '+id,text,unread:true,mine:false,ago:0,link:`https://www.facebook.com/messages/t/10000${id}/`,...more});
const key=(id,acc='a1')=>`mess:${acc}:10000${id}`;

test('lần đầu chỉ lấy tin chưa đọc và tin chờ gần đây, đọc lại không nhân đôi',t=>{
  const {send,get}=fixture(t);
  const first=[chat(1,'Còn không shop',{ago:2*HOUR}),chat(2,'Đã nói chuyện xong',{unread:false}),chat(3,'Quá cũ',{ago:20*DAY})];
  assert.equal(send(first),1);
  assert.equal(send(first),0);
  assert.equal(send([chat(4,'Mình hỏi cây Peri',{unread:false,ago:DAY}),chat(5,'Cũ lắm',{ago:300*DAY})],'cho'),1);
  const rows=get().rows;
  assert.deepEqual(rows.map(p=>[p.key,p.channels[0]]),[[key(4),'cho'],[key(1),'chat']]);
  assert.equal(rows[1].chat,key(1));
  assert.match(rows[1].events[0].link,/\/messages\/t\/100001\/$/);
});

test('tin mới vào cùng một người, em trả lời trong Messenger thì tự qua Xong',t=>{
  const {send,get,clock,x}=fixture(t);
  send([chat(1,'Alo')]);clock.now+=60e3;
  assert.equal(send([chat(1,'Cây này còn không')]),1);
  assert.equal(get().rows.length,1);
  assert.equal(get().rows[0].events.length,2);
  clock.now+=60e3;
  assert.equal(send([chat(1,'Cây này còn không',{unread:false})]),0);
  assert.equal(get().tabs.can,1,'đọc rồi mà chưa trả lời thì vẫn chờ');
  send([chat(1,'Bạn: còn nha',{unread:false,mine:true})]);
  assert.deepEqual([get().tabs.can,get().tabs.xong],[0,1]);
  clock.now+=60e3;
  assert.equal(send([chat(1,'ok')]),1);
  send([chat(1,'Bạn: dạ',{mine:true,unread:false})]);
  assert.equal(send([chat(1,'ok')]),1,'khách lặp lại câu cũ sau khi em trả lời vẫn là tin mới');
  assert.equal(get().tabs.can,1);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM mess_chat').get().n,1);
});

test('một cuộc chat hiện ở cả hai tab không tạo tin lặp, kể cả sau khi bấm Đã đáp',t=>{
  const {feed,get,inbox}=fixture(t);
  const both=()=>feed.take('a1',[{view:'cho',state:'ok',rows:[chat(1,'Hi',{unread:false})]},{view:'chat',state:'ok',rows:[chat(1,'Hi')]}]);
  assert.equal(both(),1);assert.equal(both(),0);
  inbox.post({action:'answered',key:key(1)});
  assert.equal(both(),0);assert.equal(get().tabs.can,0);
});

test('bỏ qua thì tin sau không hiện, hoàn tác và hiện lại đều được; cùng mã ở acc khác là chat khác',t=>{
  const {send,get,inbox,feed}=fixture(t);
  send([chat(1,'Đi ăn không')]);send([chat(1,'Còn hàng không')],'chat','a2');
  assert.equal(get().tabs.can,2);
  const {undo}=inbox.post({action:'notbuyer',key:key(1)});
  assert.equal(send([chat(1,'Ê')]),0);assert.equal(get().tabs.can,1);
  assert.deepEqual(feed.routes['GET /api/mess/skip']().rows,[{key:key(1),name:'Khách 1',acc:'Acc Một'}]);
  inbox.post({action:'undo',token:undo});
  assert.equal(get().tabs.can,2);
  inbox.post({action:'notbuyer',key:key(1)});
  assert.equal(get().skipped,1);
  assert.equal(send([chat(1,'Mua cây Peri')]),0);
  inbox.post({action:'unskip',key:key(1)});
  assert.equal(get().skipped,0);
  assert.deepEqual(get().rows.find(p=>p.key===key(1)).events.map(e=>[e.text,e.state]),[['Đi ăn không','open']],'câu lúc bấm nhầm hiện lại ngay');
  assert.equal(send([chat(1,'Mua cây Peri')]),1,'câu khách nhắn trong lúc bị bỏ qua cũng vào');
  assert.throws(()=>inbox.post({action:'unskip',key:key(1)}),e=>e.http===404);
});

test('bỏ qua nhầm, khách nhắn tiếp rồi mới hoàn tác thì câu đó vẫn vào',t=>{
  const {send,get,inbox,clock}=fixture(t);
  send([chat(1,'Alo')]);
  const {undo}=inbox.post({action:'notbuyer',key:key(1)});
  clock.now+=20e3;assert.equal(send([chat(1,'Lấy cây đó nha')]),0);
  inbox.post({action:'undo',token:undo});
  assert.equal(send([chat(1,'Lấy cây đó nha')]),1);
  assert.equal(get().rows[0].events.length,2);
});

test('khách mới mà chủ app đọc trước trên điện thoại vẫn vào; chat cũ lúc mới nối thì không',t=>{
  const {send,get,clock}=fixture(t);
  assert.equal(send([chat(1,'Chuyện cũ',{unread:false,ago:3*HOUR}),chat(2,'Không rõ giờ',{unread:false,ago:null})]),0);
  clock.now+=DAY;
  assert.equal(send([chat(3,'Cây này còn không',{unread:false,ago:2*HOUR}),chat(1,'Chuyện cũ',{unread:false,ago:DAY}),chat(4,'Kéo xuống thấy chat rất cũ',{unread:false,ago:5*DAY})]),1);
  assert.equal(get().rows[0].key,key(3));
});

test('tới giờ hẹn, trả lời trong Messenger là xong; hẹn chưa tới thì giữ',t=>{
  const {send,get,inbox,clock}=fixture(t);
  send([chat(1,'Mai em ghé')]);
  inbox.post({action:'snooze',key:key(1),at:clock.now+HOUR});
  clock.now+=10*60e3;send([chat(1,'Bạn: dạ anh',{mine:true,unread:false})]);
  assert.equal(get().tabs.hen,1);
  clock.now+=HOUR;assert.equal(get().rows[0].due,true);
  send([chat(1,'Bạn: anh tới chưa',{mine:true,unread:false})]);
  assert.deepEqual([get().tabs.can,get().tabs.hen,get().tabs.xong],[0,0,1]);
});

test('tin đọc trễ không bị giấu dưới Hẹn; bấm nút không đụng câu chưa kịp hiện',t=>{
  const {send,get,inbox,clock}=fixture(t);
  send([chat(1,'Còn không')]);const seen=get().now;
  clock.now+=5*60e3;inbox.post({action:'snooze',key:key(1),at:clock.now+DAY,seen:clock.now});
  assert.equal(get().tabs.hen,1);
  clock.now+=30*60e3;send([chat(1,'À thôi tối nay em qua luôn',{ago:33*60e3})]);   // gửi trước lúc bấm Hẹn, giờ mới đọc được
  assert.equal(get().tabs.can,1);
  const loaded=get().now;clock.now+=8e3;send([chat(1,'Gửi em số tài khoản')]);
  inbox.post({action:'answered',key:key(1),seen:loaded});
  assert.deepEqual(get().rows[0].events.map(e=>[e.text,e.state]),[['Gửi em số tài khoản','open'],['À thôi tối nay em qua luôn','answered'],['Còn không','answered']]);
  assert.ok(seen<loaded);
});

test('khách gửi lại y câu cũ vẫn là tin mới, đọc lại nhiều lần thì không',t=>{
  const {send,get,inbox,clock}=fixture(t);
  send([chat(1,'Alo')]);inbox.post({action:'answered',key:key(1)});
  for(const m of [1,5,30,59]){clock.now+=0;assert.equal(send([chat(1,'Alo',{ago:0})]),0);}
  const start=clock.now;
  for(const ago of [60e3,30*60e3,HOUR,5*HOUR,DAY]){clock.now=start+ago+(ago<HOUR?59e3:ago<DAY?59*60e3:23*HOUR);assert.equal(send([chat(1,'Alo',{ago})]),0,'cùng một câu, đọc sau '+ago);}
  clock.now=start+3*DAY;
  assert.equal(send([chat(1,'Alo',{ago:60e3})]),1);assert.equal(get().tabs.can,1);
});

test('chat đã xong để yên 60 ngày, giờ ghi kiểu phút, giờ, ngày, tuần, tháng đều không bật lại',t=>{
  const {send,get,inbox,clock}=fixture(t),start=clock.now;
  const ago=ms=>{const day=Math.floor(ms/DAY);return ms<HOUR?Math.floor(ms/60e3)*60e3:ms<DAY?Math.floor(ms/HOUR)*HOUR:day<7?day*DAY:day<31?Math.floor(day/7)*7*DAY:Math.floor(day/31)*30*DAY;};
  send([chat(1,'Alo')]);inbox.post({action:'answered',key:key(1)});
  for(let age=0;age<60*DAY;age+=age<HOUR?7*60e3:age<DAY?HOUR/2:5*HOUR){
    clock.now=start+age;assert.equal(send([chat(1,'Alo',{unread:false,ago:ago(age)})]),0,'sau '+age/DAY+' ngày');
  }
  assert.equal(get().tabs.can,0);
});

test('dòng cũ còn sót bên Tin chờ và câu bị cắt khác nhau không kéo khách về Cần đáp',t=>{
  const {feed,get,clock}=fixture(t),long='Mình muốn mua cây Peri P3 màu nâu còn mới, ship về Dĩ An được không shop ơi';
  feed.take('a1',[{view:'cho',state:'ok',rows:[chat(1,long)]}]);
  clock.now+=60e3;
  feed.take('a1',[{view:'chat',state:'ok',rows:[chat(1,'Bạn: được nha',{mine:true,unread:false})]}]);
  assert.equal(get().tabs.can,0);
  clock.now+=60e3;
  assert.equal(feed.take('a1',[{view:'chat',state:'ngu',rows:[]},{view:'cho',state:'ok',rows:[chat(1,long,{ago:2*60e3})]}]),0);
  assert.equal(get().tabs.can,0);
  feed.take('a1',[{view:'cho',state:'ok',rows:[chat(2,long.slice(0,40)+'…')]}]);
  assert.equal(feed.take('a1',[{view:'chat',state:'ok',rows:[chat(2,long)]}]),0);
});

test('khách nhắc đúng một món trong kho thì gắn món; không rõ món thì không soạn câu hỏi ngớ ngẩn',t=>{
  const {send,get}=fixture(t);
  send([chat(1,'Ngọn Peri còn không anh'),chat(2,'Giá sao shop',{ago:60e3})]);
  const [two,one]=get().rows;
  assert.equal(one.item?.id,'peri');assert.match(one.draft,/Ngọn Peri còn/);
  assert.equal(two.item,null);assert.equal(two.draft,'');
});

test('mở trùng hai tab Tin nhắn thì tin tab đứng trước, tab đứng im không kéo câu cũ về',t=>{
  const {feed,get}=fixture(t),tab=(...rows)=>({view:'chat',state:'ok',rows});
  const live=text=>[tab(chat(1,text)),tab(chat(1,'Alo'),chat(2,'Chỉ tab này thấy'))];
  assert.equal(feed.take('a1',live('Alo')),2);
  assert.equal(feed.take('a1',live('Còn cây Peri không')),1);
  assert.equal(feed.take('a1',live('Còn cây Peri không')),0);
  assert.equal(get().rows.find(p=>p.key===key(1)).events.length,2);
});

test('gộp chat ở hai nick: mở chat của câu đang chờ',t=>{
  const {send,get,inbox,clock}=fixture(t);
  send([chat(1,'Hỏi nick một')]);clock.now+=60e3;send([chat(2,'Hỏi nick hai')],'chat','a2');
  inbox.post({action:'merge',a:key(1),b:key(2,'a2')});clock.now+=60e3;
  send([chat(2,'Bạn: dạ',{mine:true,unread:false})],'chat','a2');
  assert.equal(get().rows[0].chat,key(1));
});

test('gộp với khách khác, đổi món và ghi bán dùng được như khách thường',t=>{
  const {send,get,inbox}=fixture(t);
  send([chat(1,'Lấy cây Peri')]);send([chat(2,'Mình nick phụ')]);
  inbox.post({action:'merge',a:key(1),b:key(2)});
  assert.equal(get().rows.length,1);
  inbox.post({action:'item',key:key(1),itemId:'peri'});
  assert.ok(inbox.post({action:'sell',key:key(1)}).leadId>0);
});

test('dữ liệu lạ bị bỏ, một dòng hỏng không chặn các dòng khác',t=>{
  const {send,x,feed}=fixture(t);
  assert.equal(send([null,{},chat(1,'x',{link:'https://evil.test/messages/t/100001/'}),chat(2,'x',{link:'javascript:alert(1)//t/100002'}),
    chat(3,'x',{id:'100009'}),chat(4,'   '),chat(5,'Hợp lệ',{ago:NaN})]),1);
  assert.equal(x.prepare('SELECT COUNT(*) n FROM inbox_msg').get().n,1);
  assert.throws(()=>feed.routes['POST /api/mess/open']({key:'mess:a1:../x'}),e=>e.http===404);
});

test('trạng thái đọc và lệnh mở chat',async t=>{
  const {db,store:x,feed,clock,get,send}=fixture(t);
  assert.equal(get().accs[0].mess,null);
  send([chat(1,'Hi')]);
  assert.deepEqual([get().accs[0].mess.chat,get().accs[0].mess.cho],['ok','chuamo']);
  const req={method:'POST',headers:{origin:ORIGIN}};
  const call=(body,r=req)=>new Promise(done=>void feed.handle(r,null,(_,code,json)=>done({code,...json}),async()=>body));
  const held=call({acc:'a1',tabs:[]});
  await new Promise(r=>setImmediate(r));
  feed.routes['POST /api/mess/open']({key:key(1)});
  assert.deepEqual((await held).open,{url:'https://www.facebook.com/messages/t/100001/',view:'chat'});
  assert.equal((await call({acc:'a1',tabs:[]})).open,null,'mỗi lệnh chỉ chạy một lần');
  assert.deepEqual((await call({acc:''})).accs.map(a=>a.id),['a1','a2']);
  assert.equal((await call({acc:'zz',tabs:[]})).code,400);
  for(const origin of [undefined,'https://www.facebook.com','http://localhost:5177','chrome-extension://aaaa'])
    assert.equal((await call({acc:'a1'},{method:'POST',headers:{origin}})).code,403);
  feed.take('a1',[],'chrome');assert.equal(feed.status('a1').twice,false);feed.take('a1',[],'edge');assert.equal(feed.status('a1').twice,true,'hai trình duyệt chọn cùng một nick phải báo');
  assert.equal(feed.take('a1',[{view:'chat',state:'ok',rows:[chat(9,'Tin của nick khác')]}],'edge'),0,'chỉ tin trình duyệt nối trước');
  feed.take('a1',[],'chrome','0.1');assert.equal(feed.status('a1').old,true,'tiện ích bản cũ phải báo');
  clock.now+=2*60e3;
  assert.equal(get().accs[0].mess.chat,'mat');
  assert.equal(createFeed({db,poster:{store:x},dataDir:dir,clock:()=>clock.now}).status('a1').chat,'mat','mở lại Radar thì nick đã nối vẫn được nhắc');
  assert.throws(()=>feed.routes['POST /api/mess/open']({key:key(1)}),e=>e.http===409&&/Acc Một/.test(e.message));
  // Đóng trình duyệt giữa lúc Radar đang giữ câu trả lời: biết ngay, không đợi hết giờ.
  const {EventEmitter}=require('node:events'),res=Object.assign(new EventEmitter(),{writableEnded:false});
  const cut=feed.handle(req,res,()=>{},async()=>({acc:'a1',tabs:[{view:'chat',state:'ok',rows:[]}]}));
  await new Promise(r=>setImmediate(r));assert.equal(feed.status('a1').chat,'ok');
  res.emit('close');await cut;assert.equal(feed.status('a1').chat,'mat');
  await call({acc:'a1',stop:true});assert.equal(feed.status('a1'),null,'bỏ chọn nick thì thôi nhắc');
});

test('mã tiện ích khớp với khoá trong manifest, và tiện ích không bấm hay gửi gì trên Facebook',()=>{
  const root=path.join(__dirname,'../tien-ich-messenger'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
  const m=JSON.parse(read('manifest.json'));
  const id=[...createHash('sha256').update(Buffer.from(m.key,'base64')).digest('hex').slice(0,32)].map(h=>String.fromCharCode(97+parseInt(h,16))).join('');
  assert.equal(ORIGIN,'chrome-extension://'+id);
  assert.deepEqual(m.permissions,['alarms','scripting','storage'],'không xin quyền đọc cookie');
  for(const f of ['doc.js','khuon.js'])assert.doesNotMatch(read(f),/\.click\(|dispatchEvent|fetch\(|XMLHttpRequest|cookie|localStorage|scroll|\.submit\(|\.focus\(/,f);
  assert.doesNotMatch(read('nen.js'),/\.reload\(|cookies/);
});

test('tin từng dán tay kèm link của cuộc chat đó thì vào chung một người, trả lời là xong cả hai',t=>{
  const {send,get,inbox}=fixture(t);
  const paste=(raw,n)=>inbox.post({action:'add',acc:'a1',box:'chat',raw,name:'Khách '+n,link:chat(n).link});
  paste('Còn cây Peri không',1);
  assert.equal(send([chat(1,'Còn cây Peri không')]),1);
  assert.equal(get().rows.length,1);assert.equal(get().rows[0].chat,key(1));
  paste('Khách gửi thêm địa chỉ',1);
  assert.equal(get().rows.length,1);
  send([chat(1,'Bạn: ok anh',{mine:true,unread:false})]);
  assert.deepEqual([get().tabs.can,get().tabs.xong],[0,1]);
  assert.match(require('node:path').basename(fixture(t).feed.routes['GET /api/mess/folder']().dir),/^tien-ich-messenger$/);
});
