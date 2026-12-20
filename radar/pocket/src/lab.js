import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createShowroom} from './showroom.js';
import {replaceFile} from '../scripts/catalog.js';
import {fail,today} from './store.js';
import {normalizeOrder,verifyOrder} from './orders.js';

const require=createRequire(import.meta.url);

// Use a separate copy of the existing service with a fresh key, port and database.
export async function startLab(catalog){
  const {createShowroom:service,createInbox}=require('../vendor/showroom.cjs');
  const root=await mkdtemp(join(tmpdir(),'pocket-showroom-'));
  const publicDir=join(root,'public');
  const token=randomBytes(32).toString('hex');
  let server,attempts;
  async function close(){
    if(server)await server.close();
    attempts?.close();
    attempts=null;
    await rm(root,{recursive:true,force:true,maxRetries:3});
  }
  async function publishLocal(rows=catalog.products){
    const products=rows.map(p=>({
      name:p.name,code:p.code,unitKey:p.unitKey,displayPrice:p.displayPrice,status:'ban',
      brand:p.brand,type:p.type,joint:p.joint,jointVerified:p.jointVerified,material:p.material,
      condition:Number(p.condition)||null,tipMm:Number(p.tipMm)||null,
      photos:p.photos.map(thumb=>({thumb}))
    }));
    await replaceFile(join(publicDir,'catalog.json'),JSON.stringify({products,sold:[]}));
  }
  try{
    await mkdir(publicDir);
    await publishLocal();
    server=service({publicDir,dataDir:join(root,'database'),adminToken:token});
    server.server.listen(0,'127.0.0.1');
    await once(server.server,'listening');
    const url='http://127.0.0.1:'+server.server.address().port;
    const showroom=createShowroom({url,token});
    const inbox=createInbox({LC_SHOWROOM_URL:url,LC_SHOWROOM_ADMIN_TOKEN:token},publicDir);
    attempts=new DatabaseSync(join(root,'attempts.sqlite'));
    return {showroom,inbox,close,publishLocal,order:sampleOrder(catalog),submit:labSubmit(showroom,attempts)};
  }catch(e){
    await close();
    throw e;
  }
}

// Record the UUID before making the request. A fresh adapter can replay it
// against the same showroom database even after losing the first response.
export function labSubmit(showroom,db){
  db.exec(`PRAGMA busy_timeout=1500;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS attempts(
      digest TEXT PRIMARY KEY, requestId TEXT NOT NULL, expires INTEGER NOT NULL, receiptId TEXT
    )`);
  const expire=db.prepare('DELETE FROM attempts WHERE expires<=?');
  const reserve=db.prepare(`INSERT INTO attempts(digest,requestId,expires) VALUES(?,?,?)
    ON CONFLICT(digest) DO UPDATE SET requestId=attempts.requestId RETURNING requestId,receiptId`);
  const confirm=db.prepare('UPDATE attempts SET expires=?,receiptId=? WHERE digest=? AND requestId=?');
  const discard=db.prepare('DELETE FROM attempts WHERE digest=? AND requestId=?');
  const pending=new Map();
  return async function submit({requestId,...payload}){
    if(typeof requestId!=='string'||!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/.test(requestId))
      fail('Mã gửi không hợp lệ.');
    const fingerprint=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    if(pending.has(fingerprint))return pending.get(fingerprint);
    const now=Date.now();
    expire.run(now);
    const {requestId:original,receiptId}=reserve.get(fingerprint,requestId,now+300000);
    if(receiptId)return {id:receiptId};
    const operation=showroom.submit({...payload,requestId:original});
    pending.set(fingerprint,operation);
    try{
      const receipt=await operation;
      confirm.run(Date.now()+60000,receipt.id,fingerprint,original);
      return receipt;
    }catch(error){
      if([400,409,413].includes(error.status))discard.run(fingerprint,original);
      throw error;
    }finally{
      pending.delete(fingerprint);
    }
  };
}

// A single simulated sale per lab. A public product code is not a Radar itemId.
function sampleOrder(catalog){
  let sample;
  return function preview(){
    if(!sample){
      const products=catalog.products.filter(p=>p.displayPrice>0);
      const product=products.find(p=>p.code==='064')||products[0];
      if(!product)fail('Cần một sản phẩm đã có giá để thử đơn Radar.',409);
      const amount=product.displayPrice;
      const deposit=Math.min(500000,Math.floor(amount/2));
      const itemId='sample:'+randomBytes(12).toString('hex');
      const order=normalizeOrder({
        id:27,itemId,itemName:product.name,date:today(),amount,deposit,
        unified:true,notionState:'sent',notionWriteUncertain:0,cancelledAt:0,
        payment:{ref:'o:27',revision:1,delivery:'shipping',method:'cod',receivedAt:0,
          ship:30000,received:deposit,left:amount+30000-deposit}
      },27);
      sample={order,itemId,product};
    }
    const {order,itemId,product}=sample;
    const current=catalog.products.find(p=>p.code===product.code);
    if(!current||current.unitKey!==product.unitKey||current.photoSet!==product.photoSet)
      fail('Cây của đơn mẫu đã rời kho hoặc đổi thông tin.',409);
    const input=verifyOrder(order,current,itemId);
    return {input,name:current.name,due:order.due,revision:order.revision,catalogRevision:catalog.revision};
  };
}

export function checkVersion(sync,revision){
  if(!sync)return;
  const current=sync.status();
  if(!current.fresh||current.busy||!revision||current.revision!==revision)
    fail('Kho đã đổi hoặc mất kết nối. Đồng bộ rồi mở lại sản phẩm.',409);
}

const intents={buyout:'Muốn bán lại',consign:'Ký gửi',swap:'Đổi bù',unsure:'Nhờ tư vấn'};
const conditions={unknown:'Chưa rõ tình trạng',clean:'Chưa thấy lỗi',changed:'Đã thay, sửa hoặc có lỗi'};
export function toShowroom(input){
  if(input.consent!==true)fail('Bác xác nhận đồng ý liên hệ trước khi gửi.');
  const common={requestId:input.key,contact:input.contact,consent:true};
  if(input.kind==='find'){
    const codes=input.codes;
    if(!Array.isArray(codes)||codes.length>2||codes.some(c=>typeof c!=='string'||!/^K?\d{1,9}$/.test(c)))fail('Kiểm tra lại mã cơ.');
    return {...common,kind:codes.length?'inquiry':'hunt',code:codes[0]||'',budget:input.budget,
      message:[codes.map(c=>'#'+c).join(' + '),input.need].filter(Boolean).join('\n')};
  }
  if(input.kind!=='trade'||!Object.hasOwn(intents,input.intent)||!Object.hasOwn(conditions,input.condition)||
     !Array.isArray(input.photos)||!input.photos.length)fail('Kiểm tra lại thông tin và ảnh cơ.');
  const message=[intents[input.intent],input.model,conditions[input.condition],input.changes,input.target].filter(Boolean).join('\n');
  if(message.length>2000)fail('Rút gọn thông tin cây xuống 2.000 ký tự.');
  return {...common,kind:input.intent==='consign'?'consign':'trade',message,asking:input.wish,photos:input.photos};
}
