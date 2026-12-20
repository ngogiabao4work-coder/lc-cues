import {createHash} from 'node:crypto';
import {mkdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {loadImages,parseCatalog,replaceFile} from '../scripts/catalog.js';
import {reconcile} from './inventory.js';

const webUrl='https://lccues.com/catalog.json';
const statusUrl='https://lccues.com/api/showroom/status';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validCode=code=>typeof code==='string'&&/^K?\d{1,9}$/.test(code);

async function get(url){
  const r=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7500)});
  if(url===statusUrl&&r.status===404){
    await r.body?.cancel();
    return null;
  }
  if(!r.ok||!r.headers.get('content-type')?.includes('application/json')||!r.body){
    await r.body?.cancel();
    throw Error('Phản hồi không hợp lệ.');
  }
  const chunks=[];
  let size=0;
  for await(const chunk of r.body){
    size+=chunk.length;
    if(size>4_000_000)throw Error('Danh mục quá lớn.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function readSources(port=5177){
  const radarUrl='http://127.0.0.1:'+port+'/web-preview/catalog.json';
  const results=await Promise.allSettled([get(radarUrl),get(webUrl),get(statusUrl)]);
  const failed=results.findIndex(r=>r.status==='rejected');
  if(failed!==-1)throw Error(['Chưa đọc được bản xem trước của Radar.','Chưa đọc được kho lccues.com.','Chưa kiểm tra được trạng thái giữ hàng.'][failed]);
  const [radar,web,status]=results.map(r=>r.value);
  if(status!==null&&(status?.ok!==true||!Array.isArray(status.held)||!status.held.every(validCode)))
    throw Error('Trạng thái giữ hàng chưa hợp lệ.');
  return {radar,web,status};
}

function sameItem(old,p){
  if(old.unitKey)return old.unitKey===p.unitKey;
  // For catalogs without a stable key, only price changes can pass automatically.
  return ['name','type','brand','joint','material','tipMm','condition'].every(k=>String(old[k]??'')===String(p[k]??''))&&
    JSON.stringify(old.photos)===JSON.stringify(p.photos);
}

function prepare(previous,{radar,web,status}){
  if(!Array.isArray(radar?.products)||!Array.isArray(web?.products)||
     !Array.isArray(web.held??[])||!Array.isArray(status?.held??[]))throw Error('Danh mục không hợp lệ.');
  // Leave duplicate detection to reconcile, so only ambiguous codes are quarantined.
  const candidates=new Map();
  for(const p of web.products){
    if(p.status==='ban'&&!p.hidden&&!p.sold&&!p.prefs?.hidden)candidates.set(p.code,p);
  }
  const incoming=[...candidates.values()];
  const {products,images}=incoming.length?parseCatalog({products:incoming}):{products:[],images:new Map()};
  const report=reconcile({products},{...web,held:[...(web.held||[]),...(status?.held||[])]},radar);
  const known=new Map(previous.map(p=>[p.code,p]));
  const webByCode=new Map(web.products.map(p=>[p.code,p]));
  const radarByCode=new Map(radar.products.map(p=>[p.code,p]));
  const changes=[];
  const approved=[];
  for(const product of report.products){
    const code=product.code;
    const old=known.get(code);
    const source=webByCode.get(code);
    const peer=radarByCode.get(code);
    product.jointVerified=source.jointVerified===true&&peer.jointVerified===true;
    product.photoSet=digest(source.photos.map(p=>p.thumb));
    if(old&&(!sameItem(old,product)||(!old.unitKey&&old.photoSet&&old.photoSet!==product.photoSet))){
      report.conflicts.push({code,reason:'Mã có thể đã dùng lại. Cần kiểm tra cây.'});
      continue;
    }
    if(!old)changes.push({code,reason:'Thêm từ Radar và website'});
    else if(old.displayPrice!==product.displayPrice)
      changes.push({code,reason:'Đổi giá',before:old.displayPrice,after:product.displayPrice});
    approved.push(product);
    known.set(code,product);
  }
  const seen=new Set([...approved,...report.conflicts].map(p=>p.code));
  for(const old of previous){
    if(!seen.has(old.code))report.conflicts.push({code:old.code,reason:'Đã rời kho công khai'});
  }
  const paths=new Set(approved.flatMap(p=>p.photos));
  const selected=new Map([...images].filter(([path])=>paths.has(path)));
  const metadata={radar:radar.products.length,web:web.products.length,matched:approved.length,
    conflicts:report.conflicts,changes,holds:status?.ok===true};
  return {products:approved,known:[...known.values()],metadata,images:selected};
}

// A single atomic file contains the last good public catalog and its reconciliation.
export async function inventorySync({dir,catalog,sources=readSources,cacheImages=loadImages}){
  const folder=join(dir,'private');
  const file=join(folder,'inventory-v1.json');
  await mkdir(folder,{recursive:true});
  let known=catalog.products;
  let metadata=null;
  let error='';
  let active;
  let fresh=false;
  function install(snapshot){
    catalog.products=snapshot.products;
    catalog.asOf=snapshot.asOf;
    catalog.revision=digest(snapshot.products);
    known=snapshot.known;
    metadata=snapshot.metadata;
  }
  try{
    const saved=JSON.parse(await readFile(file,'utf8'));
    if(!Array.isArray(saved.products)||!Array.isArray(saved.known)||!saved.metadata||
       !Number.isSafeInteger(saved.asOf)||saved.check!==digest([saved.asOf,saved.products,saved.known,saved.metadata]))
      throw Error('Bản lưu bị lỗi.');
    install(saved);
  }catch(e){
    if(e.code!=='ENOENT')error='Bản lưu bị lỗi. Hãy đồng bộ lại.';
    catalog.products=[];
    catalog.revision='';
  }
  function status(){
    const current=fresh&&Date.now()-catalog.asOf<15*60_000;
    return {lastGood:metadata?catalog.asOf:null,metadata,busy:!!active,fresh:current,revision:catalog.revision,
      error:error||(!current?'Hãy đồng bộ để kiểm tra giá và tồn kho.':'')};
  }
  async function refresh(publish){
    try{
      const {products,metadata:next,known:items,images}=prepare(known,await sources());
      await cacheImages(dir,images);
      const asOf=Date.now();
      const snapshot={asOf,products,known:items,metadata:next,check:digest([asOf,products,items,next])};
      if(publish)await publish(products);
      await replaceFile(file,JSON.stringify(snapshot));
      install(snapshot);
      error='';
      fresh=true;
    }catch(e){
      fresh=false;
      error=/^(Chưa đọc được|Chưa kiểm tra được|Trạng thái giữ hàng)/.test(e.message)?e.message:
        'Lỗi dữ liệu hoặc ảnh. Kiểm tra lại kho và kết nối.';
    }
  }
  function run(publish){
    if(!active)active=refresh(publish).finally(()=>{active=null}).then(status);
    return active;
  }
  return {status,run,idle:()=>active};
}
