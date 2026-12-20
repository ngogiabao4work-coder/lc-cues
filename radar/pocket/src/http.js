import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { readFile } from 'node:fs/promises';
import { extname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import QRCode from 'qrcode';
import {checkVersion,toShowroom} from './lab.js';
import { Workshop, fail, token, today } from './store.js';

const mime = {
  '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.woff2':'font/woff2','.png':'image/png',
  '.webp':'image/webp','.webmanifest':'application/manifest+json; charset=utf-8',
};
const publicPath = /^\/(?:[a-z0-9-]+\.(?:html|js|css|webmanifest|png|webp)|images\/[a-f0-9]{24}\.webp|fonts\/archivo\.css|fonts\/archivo\/[a-z0-9-]+\.woff2)$/;
const send=(res,data,status=200,type='application/json; charset=utf-8')=>{
  const content=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
  res.writeHead(status,{'Content-Type':type,'Content-Length':content.length});
  res.end(content);
};
async function staticFile(res,path,req,imageDir){
  if(path==='/')path='/index.html';
  const library = ['/fit.js','/voice.js'].includes(path);
  if(!library&&!publicPath.test(path))fail('Đường dẫn không hợp lệ.',404);
  const folder=path.startsWith('/fonts/')?'../../src/web/template/assets':library?'.':'../public';
  const filename=path.startsWith('/images/')&&imageDir
    ? join(imageDir,basename(path))
    : fileURLToPath(new URL(folder+path,import.meta.url));
  const binary=await readFile(filename).catch(()=>null);
  if(!binary)fail('Không tìm thấy tệp.',404);
  if(path.startsWith('/images/')||path.startsWith('/fonts/')||/\.(png|webp)$/.test(path)) {
    res.setHeader('Cache-Control','public, max-age=604800');
  }
  if(req.method==='HEAD'){
    res.writeHead(200,{'Content-Type':mime[extname(path)],'Content-Length':binary.length});
    return res.end();
  }
  send(res,binary,200,mime[extname(path)]);
}
async function readJSON(req,limit){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail('Chọn lại nội dung để gửi.',415);
  if(Number(req.headers['content-length'])>limit)fail('Ảnh quá lớn. Chọn lại tối đa 4 ảnh.',413);
  const chunks=[];
  let bytes=0;
  for await(const chunk of req){
    bytes+=chunk.length;
    if(bytes>limit)fail('Nội dung quá lớn.',413);
    chunks.push(chunk);
  }
  let data;
  try {data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{fail('Nội dung gửi lên bị thiếu, thử lại.')}
  if(!data||typeof data!=='object'||Array.isArray(data))fail('Dữ liệu không đúng định dạng.');
  return data;
}
async function unpackPhotos(files=[]) {
  if(!Array.isArray(files)||files.length>4)fail('Chỉ nhận tối đa 4 ảnh.');
  const photos=[];
  for(const entry of files) {
    if(typeof entry!=='string'||entry.length>2_200_000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(entry))
      fail('Chọn ảnh JPG, PNG hoặc WebP dung lượng nhỏ hơn 1,5 MB.');
    try {
      const picture=sharp(Buffer.from(entry.split(',')[1],'base64'),{limitInputPixels:12_000_000,failOn:'error'});
      const meta=await picture.metadata();
      if(!['jpeg','png','webp'].includes(meta.format)||meta.pages>1)throw Error();
      const out=await picture.rotate().resize(1440,1440,{fit:'inside',withoutEnlargement:true}).webp({quality:84}).toBuffer();
      photos.push(out);
    } catch {fail('Có ảnh không đọc được. Chọn ảnh khác hoặc chụp lại.')}
  }
  return photos;
}
function safeOffset(params) {
  const offset=Number(params.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>1e6)fail('Trang không hợp lệ.');
  return offset;
}
function privateNetwork(ip){
  return isIPv4(ip)&&/^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(ip);
}

export function createPocket({file,catalog,host='127.0.0.1',port=0,lanAddress='',demo=false,sync,lab,imageDir,book}) {
  const isWifi=host!=='127.0.0.1';
  if(book && (isWifi || demo || lab || sync))throw Error('Sổ Pocket chỉ dùng trên máy tính.');
  if((sync||lab)&&(isWifi||!demo||file!==':memory:'))throw Error('Chỉ bật đồng bộ thử tại máy tính.');
  if(isWifi && (demo!==true||file!==':memory:'||host!=='0.0.0.0'||!privateNetwork(lanAddress)))
    throw Error('Chế độ Wi-Fi chỉ dùng cho bản thử trên mạng nội bộ.');
  const db=new Workshop(file,catalog);
  const tickets=new Map(), sessions=new Map(), bursts=new Map();
  let busy=0;
  let base='', localBase='', cookieName='';
  function endSession(id) {
    const session=sessions.get(id);
    sessions.delete(id);
    if(session?.role!=='local')return;
    for(const [key,ticket] of tickets)if(ticket.issuer===id)tickets.delete(key);
    for(const [key,phone] of sessions)if(phone.issuer===id)sessions.delete(key);
  }
  function issueTicket(role,issuer) {
    for(const [key,ticket] of tickets)if(ticket.role===role&&(role==='phone'||!sync))tickets.delete(key);
    if(tickets.size>=16)tickets.delete(tickets.keys().next().value);
    const secret=token();
    const expires=Math.min(Date.now()+5*60_000,sessions.get(issuer)?.expires??Infinity);
    tickets.set(secret,{role,issuer,expires});
    return secret;
  }
  function limit(key,count=18,duration=60_000) {
    const now=Date.now();
    for(const [id,value] of bursts)if(value.until<now)bursts.delete(id);
    const b=bursts.get(key)??{n:0,until:now+duration};
    if(++b.n>count)fail('Nhiều yêu cầu trong thời gian ngắn. Thử lại sau một phút.',429);
    bursts.set(key,b);
  }
  async function handle(req,res,isLocal){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self'; style-src 'self'; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if(!['GET','POST','HEAD'].includes(req.method))fail('Thao tác chưa được hỗ trợ.',405);
      const origin=isLocal?localBase:base;
      const ip=req.socket.remoteAddress;
      if(ip!=='127.0.0.1'&&(isLocal||!privateNetwork(ip)))fail('Dùng Wi-Fi nội bộ.',403);
      if('http://'+req.headers.host!==origin)fail('Địa chỉ chưa được phép.',403);
      const headers=req.headers;
      if((headers.origin && headers.origin!==origin) || (req.method==='POST'&&headers.origin!==origin))fail('Mở lại từ LC Cues.',403);
      if(!/^\/(?!\/)/.test(req.url))fail('Đường dẫn không hợp lệ.',400);
      const url=new URL(req.url,origin);
      const path=url.pathname;
      const get=req.method==='GET';
      if(!path.startsWith('/api/')) {
        if(req.method==='POST')fail('Sai địa chỉ gửi.',404);
        return await staticFile(res,path,req,imageDir);
      }
      if(headers['sec-fetch-site']==='cross-site')fail('Vui lòng mở LC Cues trực tiếp.',403);
      const now=Date.now();
      for(const map of [tickets,sessions])for(const [k,v] of map)if(v.expires<=now)map.delete(k);
      const sid=(headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
      const current=sessions.get(sid);
      const role=isLocal?'local':'phone';
      const owner=current?.role===role;
      const post=req.method==='POST';
      function requireOwner(){
        if(!owner||sessions.get(sid)!==current||current.expires<=Date.now())
          fail('Hãy mở Pocket bằng mã của cửa hàng.',401);
      }
      async function ownerBody(max){
        const body=await readJSON(req,max);
        // A different device can sign out while this request is still arriving.
        requireOwner();
        return body;
      }
      if(path==='/api/login'&&post){
        limit('code:'+ip,12);
        const {key}=await readJSON(req,800);
        const entry=tickets.get(key);
        const loginTime=Date.now();
        const issuer=sessions.get(entry?.issuer);
        if(entry?.role!==role || entry.expires<=loginTime ||
          (!isLocal && !(issuer?.expires>loginTime)))
          fail('Mã truy cập đã hết hạn hoặc đã dùng. Hãy lấy mã mới từ máy tính.',401);
        tickets.delete(key);
        if(owner)endSession(sid);
        const id=token();
        // Keep the 12 h cookie contract. A phone can never outlive the desktop session.
        const expires=issuer?.expires??loginTime+12*3600000;
        sessions.set(id,{role,issuer:entry.issuer,expires});
        res.setHeader('Set-Cookie',cookieName+'='+id+'; Max-Age=43200; HttpOnly; SameSite=Strict; Path=/');
        return send(res,{ok:true});
      }
      if(path==='/api/logout'&&post){
        if(owner)endSession(sid);
        res.setHeader('Set-Cookie',cookieName+'=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/');
        return send(res,{ok:true});
      }
      if(path==='/api/context'&&get)return send(res,{owner,demo,asOf:catalog.asOf,local:isLocal,wifi:isWifi,day:today(),
        sync:!!sync,web:!!lab,book:!!book&&owner,cached:!!sync&&!sync.status().fresh});
      if(path==='/api/profile'&&post){
        limit('share:'+ip,75);
        const {access}=await readJSON(req,512);
        return send(res,db.share(access));
      }
      if(path==='/api/catalog'&&get){
        const cached=!!sync&&!sync.status().fresh;
        return send(res,{products:cached&&!owner?[]:db.available(),asOf:catalog.asOf,revision:catalog.revision,cached});
      }
      if(path==='/api/request'&&post){
        limit('intake:'+ip);
        if(busy>=3)fail('Đang nhận ảnh. Vui lòng thử lại ít phút nữa.',503);
        busy++;
        try {
          const {photos,...fields}=await readJSON(req,9_000_000);
          if(sync&&fields.codes?.length){
            checkVersion(sync,fields.catalogRevision);
            const available=new Set(db.available().map(p=>p.code));
            if(!Array.isArray(fields.codes)||fields.codes.some(c=>!available.has(c)))
              fail('Sản phẩm đã rời kho. Vui lòng chọn lại.',409);
          }
          if(lab){
            const receipt=await lab.submit(toShowroom({...fields,photos}));
            return send(res,{id:receipt.id,web:true});
          }
          const ready=await unpackPhotos(photos);
          return send(res,db.create(fields,ready));
        } finally {busy--;}
      }
      requireOwner();
      if(book && post && path.startsWith('/api/book/')){
        const body=await ownerBody(512);
        if(path==='/api/book/preview'){
          const order=book.orders.inspect(body.id);
          if(order.cancelled)return send(res,book.orders.refresh(body.id));
          return send(res,order.preview);
        }
        if(path==='/api/book/save')return send(res,book.orders.refresh(body.id,body.stamp));
        if(path==='/api/book/check')return send(res,book.orders.check(body.recordId)||{});
        if(path==='/api/book/refresh'||path==='/api/book/backup'){
          limit('book:'+ip,6);
          const result=await (path.endsWith('backup')?book.backup():book.refresh());
          requireOwner();
          return send(res,result);
        }
      }
      if(sync&&lab&&path==='/api/order-demo'){
        const input=post?await ownerBody(512):null;
        checkVersion(sync,post?input?.catalogRevision:catalog.revision);
        const order=lab.order();
        if(get)return send(res,order);
        if(!post||input?.revision!==order.revision)fail('Đọc lại đơn mẫu trước khi tạo hồ sơ.',409);
        return send(res,{id:db.issue(order.input).id});
      }
      if(sync&&path==='/api/sync'){
        if(get)return send(res,sync.status());
        if(post){
          await ownerBody(512);
          limit('sync:'+ip,6);
          const result=await sync.run(lab?.publishLocal);
          requireOwner();
          return send(res,result);
        }
      }
      if(lab&&path.startsWith('/api/web')){
        const web=lab.showroom;
        const route=path.match(/^\/api\/web\/([a-f0-9-]{36})(?:\/photo\/([0-3]))?$/);
        let result;
        if(get&&path==='/api/web')result=await web.list(Object.fromEntries(url.searchParams));
        else if(route&&get&&route[2]!==undefined){
          const data=await web.photo(route[1],route[2]);
          requireOwner();
          return send(res,data,200,'image/jpeg');
        }else if(route&&get)result=await web.detail(route[1]);
        else if(route&&post&&!route[2])result=await web.update(route[1],await ownerBody(8500));
        else fail('Không tìm thấy phiếu web.',404);
        requireOwner();
        return send(res,result);
      }
      if(path==='/api/connection'&&get){
        if(!isLocal)fail('Mở Pocket từ máy tính để xem đường dẫn.',403);
        if(isWifi&&url.searchParams.get('guest')==='1'){
          const qr=await QRCode.toDataURL(base+'/#gui',{width:380,margin:4});
          requireOwner();
          return send(res,{base,qr});
        }
        return send(res,{base});
      }
      if(path==='/api/pair'&&post){
        if(!isLocal||!isWifi||!demo)fail('Mở bản thử cùng Wi-Fi từ máy tính để lấy mã.',403);
        const qr=await QRCode.toDataURL(base+'/#login/'+issueTicket('phone',sid),{width:380,margin:4});
        requireOwner();
        return send(res,{qr});
      }
      if(get&&(path==='/api/inbox'||path==='/api/records')){
        const params=url.searchParams;
        const offset=safeOffset(params);
        const q=params.get('q')||'';
        if(q.length>200)fail('Nhập tối đa 200 ký tự để tìm.');
        const stage=params.get('stage')||'';
        const page=path==='/api/inbox'?db.listLeads(offset,{q,stage}):db.records(offset,{q});
        if(params.has('q'))page.version=db.listVersion();
        return send(res,page);
      }
      if(path==='/api/quick'&&post)return send(res,db.create(await ownerBody(16000),[],true));
      if(path==='/api/record'&&post){
        const data=await ownerBody(8000);
        checkVersion(sync,data.catalogRevision);
        if((lab||book)&&/^radar-/i.test(data.reference))fail('Dùng mã riêng cho hóa đơn nhập tay.');
        return send(res,db.issue(data));
      }
      const lead=path.match(/^\/api\/lead\/(\d+)(?:\/(quote|photo\/[0-3]))?$/);
      if(lead) {
        const id=Number(lead[1]);
        if(get&&lead[2]?.startsWith('photo/'))return send(res,db.image(id,Number(lead[2].slice(-1))),200,'image/webp');
        if(post&&lead[2]==='quote')return send(res,db.estimate(id,await ownerBody(8000)));
        if(get&&!lead[2])return send(res,db.lead(id));
        if(post&&!lead[2])return send(res,db.editLead(id,await ownerBody(16000)));
      }
      const card=path.match(/^\/api\/record\/(\d+)$/);
      if(card) {
        const id=Number(card[1]);
        if(post)return send(res,db.editRecord(id,await ownerBody(6000)));
        if(get) {
          const row=db.record(id);
          const link=row.token?base+'/#cay/'+row.token:'';
          const qr=link?await QRCode.toDataURL(link,{width:380,margin:4}):'';
          requireOwner();
          return send(res,{...row,link,qr});
        }
      }
      fail('Mục này đã thay đổi, thử tải lại.',404);
    } catch(e) {
      if(res.headersSent||res.destroyed)return;
      send(res,{error:e.status?e.message:'Chưa xử lý được. Vui lòng thử lại.'},e.status||500);
    }
  }
  const servers=[];
  let starting,closing;
  async function bind(address,listenPort,isLocal){
    const options={requestTimeout:30000,headersTimeout:15000};
    const server=createServer(options,(req,res)=>handle(req,res,isLocal));
    await new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(listenPort,address,()=>{
        server.off('error',reject);
        resolve();
      });
    });
    servers.push(server);
    return server.address().port;
  }
  function entry(){
    if(!localBase||closing)throw Error('Hãy mở Pocket trên máy tính.');
    return localBase+'/#login/'+issueTicket('local');
  }
  async function shutdown(){
    // A failed second bind can leave the desktop listener open.
    await starting?.catch(()=>{});
    await Promise.all(servers.map(server=>new Promise(resolve=>{
      const timer=setTimeout(()=>server.closeAllConnections(),2000);
      server.close(()=>{
        clearTimeout(timer);
        resolve();
      });
    })));
    db.close();
  }
  function close(){
    return closing??=shutdown();
  }
  async function open(){
    const localPort=await bind('127.0.0.1',port,true);
    localBase='http://127.0.0.1:'+localPort;
    // Browsers share cookies between ports on the same host.
    cookieName='lcp_sid_'+localPort;
    base=localBase;
    if(isWifi){
      const wifiPort=await bind(lanAddress,localPort,false);
      base='http://'+lanAddress+':'+wifiPort;
    }
    return {base,entry:entry()};
  }
  async function listen(){
    if(starting||closing)throw Error('Hãy mở lại Pocket.');
    starting=open();
    try {
      return await starting;
    } catch(error){
      await close();
      throw error;
    }
  }
  return {db,entry,listen,close};
}
