import {mkdir, readFile} from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {directory as dir} from './scripts/data.js';
import {refreshCatalog} from './scripts/catalog.js';
import {createInterface} from 'node:readline';
import {createPocket} from './src/http.js';
import {inventorySync} from './src/sync.js';
import {startLab} from './src/lab.js';

const wifi=process.argv.includes('--wifi');
const syncing=process.argv.includes('--sync');
const demo=wifi||syncing||process.argv.includes('--demo');
const launch=process.argv.includes('--open');

function wifiAddress(){
  const nics=Object.entries(networkInterfaces()).flatMap(([name,ips])=>(ips??[]).map(p=>({...p,name})))
    .filter(p=>p.family==='IPv4'&&!p.internal&&/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(p.address))
    .sort((a,b)=>Number(!/wi-?fi|wlan|wireless/i.test(a.name))-Number(!/wi-?fi|wlan|wireless/i.test(b.name)));
  if(!nics.length)throw Error('Kết nối cùng mạng Wi-Fi với iPhone rồi mở lại.');
  return nics[0].address;
}

async function seedDemo(shop,catalog){
  if(!catalog.products.length)return;
  const photo=await readFile(join(dir,'public',catalog.products[0].photo));
  shop.db.create({key:'LC-PHIEU-MAU-001',kind:'trade',intent:'swap',condition:'unknown',model:'Cơ chơi đã thay tẩy',
    target:'Muốn lên đời trong tầm 7 triệu',angles:['full'],contact:'Khách A · minh họa'},[photo]);
  shop.db.create({key:'LC-PHIEU-MAU-002',kind:'find',need:'Tìm ngọn Radial, muốn xem hai lựa chọn',budget:3000000,
    contact:'Khách B · minh họa',codes:[]});
}
const openBrowser = url => {
  if(process.platform==='win32')execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},error=>{
    if(error)console.error('Sao chép đường dẫn mới nhất ở trên vào trình duyệt.');
  });
};

let shop;
let lab;
try {
  if(wifi&&syncing)throw Error('Chạy bản đồng bộ riêng trên máy tính.');
  const lanAddress=wifi?wifiAddress():'';
  const catalog = {products:[],asOf:null};
  const sync = syncing ? await inventorySync({dir,catalog}) : null;
  if(sync){
    console.log('Đang đọc kho công khai của Radar và lccues.com…');
    lab = await startLab(catalog);
    const report = await sync.run(lab.publishLocal);
    console.log(report.error || ('Khớp '+report.metadata.matched+' mã.'));
  } else {
    const file = join(dir,'catalog.json');
    try {
      Object.assign(catalog,JSON.parse(await readFile(file,'utf8')));
    } catch (error) {
      if(error.code !== 'ENOENT') throw error;
      try {
        await refreshCatalog(dir);
        Object.assign(catalog,JSON.parse(await readFile(file,'utf8')));
      } catch {
        console.warn('Chưa tải được kho. Dùng Cap-nhat-kho.cmd khi có mạng.');
      }
    }
  }
  if(!demo)await mkdir(join(dir,'private'),{recursive:true});
  shop=createPocket({
    imageDir:join(dir,'public','images'),
    catalog,demo,sync,lab,
    file:demo?':memory:':join(dir,'private','pocket.sqlite'),
    host:wifi?'0.0.0.0':'127.0.0.1',lanAddress,
    port:syncing?53130:wifi?53129:demo?53128:53127
  });
  if(demo)await seedDemo(shop,catalog);
  const {base,entry}=await shop.listen();
  let input;
  let closing=false;
  async function stop(){
    if(closing)return;
    closing=true;
    input?.close();
    await shop.close();
    await lab?.close();
  }
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
  console.log('\nLC Pocket · '+(demo?'Bản thử, dữ liệu tự xóa khi đóng':'Sổ riêng trên máy này'));
  console.log('Trang khách',base);
  console.log('Mở quyền chủ cửa hàng trên máy tính một lần trong 5 phút',entry);
  if(wifi)console.log('Trên máy tính, vào Pocket rồi chọn Kết nối iPhone. Bản Wi-Fi chỉ dùng dữ liệu minh họa.');
  console.log('Để cửa sổ này mở khi dùng. Nhấn Ctrl+C để dừng.');
  if(launch)openBrowser(entry);
  if(process.stdin.isTTY) {
    console.log('Nhấn Enter để lấy đường dẫn mới. Mỗi đường dẫn dùng một lần trong 5 phút.');
    input=createInterface({input:process.stdin,output:process.stdout,terminal:true});
    input.on('SIGINT',stop);
    input.on('close',stop);
    input.on('line',()=>{
      if(closing)return;
      const again=shop.entry();
      console.log('Đường dẫn mới của chủ cửa hàng',again);
      if(launch)openBrowser(again);
    });
  }
} catch(e){
  console.error(e.code==='EADDRINUSE'?'Pocket đang mở hoặc cổng đã được dùng. Nhấn Enter ở cửa sổ Pocket trước đó để lấy đường dẫn mới.':e.message);
  await shop?.close();
  await lab?.close();
  process.exitCode=1;
}
