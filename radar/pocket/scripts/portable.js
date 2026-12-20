// Build a self-contained catalog from the public snapshot.
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {directory} from './data.js';
import {refreshCatalog, replaceFile} from './catalog.js';

const root = new URL('../',import.meta.url);
const read = path => readFile(new URL(path,root),'utf8');
const resource = async (path,type) => 'data:'+type+';base64,'+(await readFile(path)).toString('base64');

export async function portable(dir) {
  const input = JSON.parse(await readFile(join(dir,'catalog.json'),'utf8'));
  const products=input.products.filter(p=>p.status==='ban').map(p=>{
    if(!/^K?\d{1,9}$/.test(p.code)||!p.photos.includes(p.photo))throw Error('Kiểm tra mã và ảnh sản phẩm.');
    const {code,name,brand,type,joint,tipMm,material,condition,displayPrice,status,photo,photos}=p;
    return {code,name,brand,type,joint,tipMm,material,condition,displayPrice,status,photo,photos};
  });
  const images={};
  for(const photo of new Set(products.flatMap(p=>p.photos))){
    if(!/^\/images\/[a-f0-9]{24}\.webp$/.test(photo))throw Error('Kiểm tra lại đường dẫn ảnh.');
    images[photo]=await resource(join(dir,'public',photo),'image/webp');
  }
  let fonts=await read('../src/web/template/assets/fonts/archivo.css');
  for(const [,font] of fonts.matchAll(/url\((archivo\/[a-z0-9-]+\.woff2)\)/g)){
    fonts=fonts.replace(font,await resource(new URL('../src/web/template/assets/fonts/'+font,root),'font/woff2'));
  }
  // Local files cannot import /common.js from a server. Keep the same module
  // graph and share the exact same URL for state in the picker and offline entry.
  const moduleUrl = source => 'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
  const common = moduleUrl(await read('public/common.js'));
  const fit = moduleUrl(await read('src/fit.js'));
  const find = moduleUrl((await read('public/find.js')).replace('/common.js',common).replace('/fit.js',fit));
  const js = (await read('scripts/offline.js')).replace('../public/find.js',find)
    .replace('../public/common.js',common).replace(/\r\n/g,'\n');
  const digest=createHash('sha256').update(js).digest('base64');
  const data=JSON.stringify({products,images,asOf:input.asOf}).replaceAll('<','\\u003c');
  const html=`<!doctype html><html lang="vi">
  <head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src data: 'sha256-${digest}'; form-action 'none'; base-uri 'none'">
  <title>Chọn cơ · LC Cues</title>
  <style>${fonts}
  ${await read('public/style.css')}
  .top{justify-content:space-between;gap:10px}
  .top .textlink{font-size:14px}
  </style>
  </head><body>
  <header><div class="top wrap"><a class="brand" href="https://lccues.com/" target="_blank" rel="noreferrer">
    <img alt="LC Cues" src="${await resource(new URL('public/logo.webp',root),'image/webp')}"></a>
    <small id="asof"></small><a class="textlink" href="https://lccues.com/" target="_blank" rel="noreferrer">Xem kho mới</a>
  </div></header>
  <main id="main" class="wrap"><p>Mở tệp bằng Chrome, Edge hoặc Safari để chọn cơ.</p></main>
  <footer class="wrap">Giá và tình trạng có thể thay đổi. Bác hỏi Long trước khi chốt nhé.</footer>
  <dialog id="panel" aria-labelledby="dialog-title"></dialog>
  <div id="toast" role="status" hidden></div>
  <script type="application/json" id="catalog">${data}</script>
  <script type="module">${js}</script></body></html>`;
  const target = join(dir,'Chon-co-LC.html');
  await replaceFile(target,html);
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes('--refresh')) await refreshCatalog(directory);
    console.log('Đã xuất bản chọn cơ ngoại tuyến', await portable(directory));
    console.log('Mở lại Pocket để dùng danh mục vừa cập nhật.');
  } catch {
    console.error('Chưa xuất được kho. Kiểm tra mạng và thử lại.');
    process.exitCode = 1;
  }
}
