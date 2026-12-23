'use strict';
// v5.45.1: dòng đánh số không bị Facebook đổi thành danh sách, bài đã lỗi thì nhận ra
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.LCR_DATA_DIR=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'lc-list-'));
const {chunks,lostNumber,shownForms,FIX_NOTE}=require('../src/list-text');
const {assignCards}=require('../src/publication-review'), {spin,spinCount,PostStore}=require('../src/poster');
const {DB}=require('../src/db'), labels=require('../public/price-labels');
const text='Mời anh em xem.\n3. Bao mẫu trắng · 4xxk\n4. Bao mẫu trơn · 7xxk\n5. Bao mẫu cam · 1m\nNhắn em số món nha.';
const shown='Mời anh em xem.\n\n3. Bao mẫu trắng · 4xxk\n\nBao mẫu trơn · 7xxk\n5. Bao mẫu cam · 1m\nNhắn em số món nha.';

test('không cụm gõ nào dừng ngay sau dấu đầu dòng, chữ và emoji còn nguyên',()=>{
  for(const line of ['4. Bao mẫu','12) Bao','- Bao','# Bao','  7. Bao 🎱🎱🎱 đẹp','Bao 4. mẫu','4. ',''])for(let n=1;n<12;n++){
    const parts=chunks(line,()=>n);
    assert.equal(parts.join(''),line);
    if(line.trim().length>2)assert.doesNotMatch(parts[0]||'x',/^\s*(\d+[.)]|[-#])\s*$/);
    for(const p of parts)assert.ok(p.isWellFormed());
  }
});

test('nhận ra bài mất số, không báo nhầm bài đúng hoặc bài thu gọn',()=>{
  assert.equal(lostNumber(shown,text),true);
  assert.equal(lostNumber(text,text),false);
  assert.equal(lostNumber('Mời anh em xem.\n3. Bao mẫu trắng · 4xxk… Xem thêm',text),false);
  assert.equal(lostNumber('Thanh lý ngọn Mẫu Z3\nXem hình… Xem thêm','Thanh lý ngọn Mẫu Z3\nXem hình\n1. Ngọn Mẫu Z3\n2. Bao da · 3xxk'),false);
  assert.equal(lostNumber('Bài lẻ không đánh số','Bài lẻ không đánh số'),false);
  assert.equal(shownForms(text).length,4);
  const now=Date.now(), card={index:0,messages:[shown],reason:'',links:[{href:'https://www.facebook.com/groups/g1/posts/123/',label:'1 phút',machine:''}]};
  const p={id:1,text,gid:'g1',postedAt:now-60e3,facebookId:''};
  const match=cards=>assignCards(cards,[p],new Set(),'ok',now).result.get(1)?.facebookId;
  assert.equal(match([card]),'123','bài lỗi vẫn đối soát được');
  assert.equal(match([{...card,messages:['Bài khác hẳn, không liên quan gì.']}]),undefined);
});

test('ghi chú bài cần sửa, lọc trong Báo cáo, sửa xong thì tự hết',()=>{
  const db=new DB(), st=new PostStore(db);
  const id=Number(st.x.prepare("INSERT INTO ppost(jobId,acc,gid,status,link,text,postedAt) VALUES(1,'ba','g1','ok','https://www.facebook.com/groups/g1/posts/123/',?,?)").run(text,Date.now()-1000).lastInsertRowid);
  const row=()=>st.x.prepare('SELECT * FROM ppost WHERE id=?').get(id);
  const report=()=>require('../src/post-report').publicationReport(st,new URLSearchParams({status:'fix'}));
  st.noteShown(row(),[]);
  assert.equal(row().reviewNote,'');
  st.noteShown(row(),[shown]);
  assert.equal(row().reviewNote,FIX_NOTE);
  assert.deepEqual(report().attempts.map(a=>a.fixText),[text]);
  st.noteShown(row(),['Mời anh em xem.… Xem thêm']);
  assert.equal(row().reviewNote,FIX_NOTE,'bài thu gọn thì chưa biết đã sửa chưa');
  st.noteShown(row(),[text]);
  assert.equal(row().reviewNote,'');
  assert.equal(report().attempts.length,0);
});

test('mỗi bài một kiểu giá, dấu | của người bán giữ nguyên',()=>{
  assert.deepEqual([350000,470000,1000000,1250000,2800000].map(p=>labels.styles.map((_,i)=>labels.priceAs(p,i))),[
    ['3xxk','3xx nghìn','3xx nghìn','3xxk','3xxk'],['4xxk','4xx nghìn','4xx nghìn','4xxk','4xxk'],['1m','1 triệu','1 triệu','1m','1m'],
    ['1mx','1.x triệu','1,x triệu','1mx nhỏ','1mx bé'],['2mx','2.x triệu','2,x triệu','2mx','2mx']]);
  const st=new PostStore(new DB());
  st.memberInfo=m=>({name:m.itemId,price:m.price});
  const j={members:[{n:1,itemId:'Bao A|B',price:1250000},{n:2,itemId:'Bao C',price:350000,note:'{đẹp|lướt}'}]}, raw=st.fillDs('{ds}',j);
  assert.equal(spinCount(raw),10);
  const seen=new Set();
  for(let i=0;i<5;i++)seen.add(spin(raw,n=>n===5?(i+.5)/5:0));
  assert.deepEqual([...seen][1],'1. Bao A|B · 1.x triệu\n2. Bao C · 3xx nghìn — đẹp');
  assert.equal(seen.size,5);
});

test('khung soạn vẫn đổi thành danh sách thì dừng, không đăng',{timeout:60000},async t=>{
  const {chromium}=require('playwright-core');
  if(!require('./has-browser')())return t.skip();
  const b=await chromium.launch({executablePath:process.env.LCR_CHROME});
  t.after(()=>b.close());
  const page=await b.newPage(); let sent=0;
  await page.exposeFunction('sent',()=>{sent++;});
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<div role="button" onclick="d.hidden=false">Bạn viết gì đi...</div><div id="d" role="dialog" hidden>
    <div role="textbox" contenteditable="true" style="min-height:40px"></div><div role="button" aria-label="Đăng" onclick="sent()">Đăng</div></div>
    <script>document.querySelector('[role=textbox]').addEventListener('input',e=>{if(/4\\. Bao/.test(e.target.innerText))e.target.innerHTML='<ol><li>Bao mẫu trơn · 7xxk</li></ol>'})</script>`}));
  const res=await require('../src/poster').postToGroup(page,'https://www.facebook.com/groups/g1','4. Bao mẫu trơn · 7xxk',[],{gid:'g1',presence:0});
  assert.equal(res.status,'loi');
  assert.match(res.msg,/danh sách/);
  assert.equal(sent,0);
});
