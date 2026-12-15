'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Settings, preferences } = require('./settings');
const { inventoryRows } = require('./drive-scan');
const { drivePhotoFile } = require('../drive');
const { connection } = require('./notion');
const { build } = require('./build');
const { deploy, scheduler } = require('./deploy');
const { invoice } = require('./invoice');
const { ffmpegPath } = require('./video');
const { missing } = require('./validate');
const safeMessage = e => String(e.message || 'Lỗi Web').replace(/(?:ntn_|secret_)[\w-]+/g,'•••').slice(0,280);
const mime = {'.xml':'application/xml; charset=utf-8','.txt':'text/plain; charset=utf-8','.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.png':'image/png',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.woff2':'font/woff2','.webp':'image/webp','.ico':'image/x-icon','.mp4':'video/mp4'};

function createWeb({db, inventory, dataDir, remover, runSaleSync, request, run, findFfmpeg = ffmpegPath}) {
  const settings = new Settings(db);
  const thumbnail = require('./thumbnails').thumbnails();
  const rows = () => inventoryRows(db,settings);
  const notion = () => connection(db,inventory,request);
  const log = entry => settings.set('log',[{at:Date.now(),...entry}, ...settings.get('log',[])].slice(0,40));
  let busy = false, published; // Chỉ nhớ lần đăng đã xác nhận trong phiên này.
  const exclusive = fn => async b => {
    if (busy) throw Error('Radar đang xử lý Web. Thử lại sau.');
    busy = true;
    try { return await fn(b); }
    catch (e) { throw Object.assign(Error(safeMessage(e)),{http:400}); }
    finally { busy = false; }
  };
  const find = async id => {
    const row = (await rows()).rows.find(r => r.id === id);
    if (!row) throw Error('Không tìm thấy cây trong Kho');
    return row;
  };
  async function refresh() {
    if (inventory.pull) await inventory.pull;
    if (!(await inventory.refreshNotion())) throw Error('Kho vừa thay đổi. Đồng bộ lại trước khi tiếp tục.');
  }
  const generate = exclusive(async ({ publish, auto = false }) => {
    try {
      if (publish) {
        await refresh();
        if (!inventory.writableScope() || inventory.notions.error) throw Error('Kho chưa đồng bộ');
      }
      const config = settings.config(), {rows:list} = await rows();
      const amounts = db.db.prepare('SELECT cost, price FROM items').all();
      const publishedInput = auto && published && published.hash === settings.get('published')?.hash ? published.input : undefined;
      const output = await build({dataDir, config, rows:list, publishedInput,
        privateNumbers:amounts.flatMap(r => [r.cost,r.price]), costs:amounts.map(r => r.cost)});
      if (publish && (!inventory.writableScope() || inventory.notions.error)) throw Error('Mất kết nối Kho, chưa đăng');
      if (publish && !auto) settings.set('lastAuto', Date.now());
      let message = 'Nội dung không đổi';
      if (!output.unchanged) {
        published = undefined;
        message = publish ? await deploy(output,settings,run) : 'Đã tạo bản xem trước';
        if (publish) published = {input:output.input, hash:output.hash};
      }
      const { count,sold,skipped,clipsOmitted } = output;
      if (clipsOmitted) message += ' · Bỏ '+clipsOmitted+' video cũ để giữ tổng dung lượng tối đa 150 MiB';
      const result = {message,count,sold,skipped,auto};
      log(result);
      return result;
    } catch (e) { log({message:safeMessage(e),error:true,auto}); throw e; }
  });
  const timer = scheduler(settings, () => generate({publish:true,auto:true}));
  let videoCheck;
  async function videosWithoutFfmpeg(config) {
    if (await findFfmpeg(config.ffmpeg)) return 0;
    if (!videoCheck || videoCheck.root!==config.driveRoot || videoCheck.until<=Date.now()) {
      const count=rows().then(state=>new Set(state.rows
        .filter(row=>!row.sold && row.code && row.photos.length && !row.prefs.hidden)
        .flatMap(row=>row.clips.filter(name=>!row.prefs.excluded.includes(name)).map(name=>path.join(row.dir,name)))).size)
        .catch(()=>0);
      videoCheck={root:config.driveRoot,until:Date.now()+60000,count};
    }
    return videoCheck.count;
  }
  // Chỉ đếm tệp Drive cho Tổng quan khi ffmpeg chưa sẵn sàng.
  async function overview() {
    const {qr,...config} = settings.config();
    config.hasQr = !!qr;
    let snapshot = null;
    try {
      const file = path.join(dataDir,'web-dist','catalog.json');
      const {products,sold} = JSON.parse(await fs.readFile(file,'utf8'));
      snapshot = {
        at: (await fs.stat(file)).mtimeMs, sold:sold.length,
        products: products.map(p=>({code:p.code,name:p.name,type:p.type,photos:p.photos.length,
          videos:p.videos.length,missing:missing(p).length + (p.displayPrice ? 0 : 1)}))
      };
    } catch { /* Chưa dựng trên máy này. */ }
    return {config,snapshot, videosWithoutFfmpeg:await videosWithoutFfmpeg(config),published:settings.get('published',null),log:settings.get('log',[]),
      connected:!!inventory.writableScope() && !inventory.notions.error,busy};
  }
  const routes = {
    'GET /api/web/overview': overview,
    'GET /api/web/status': async (_,url) => {
      let state;
      try { state = await rows(); }
      catch (err) { state = {rows:[],orphan:[],error:'Không đọc được thư mục ảnh. Kiểm tra Drive và đường dẫn ở mục Từ Drive.'}; }
      const config = settings.config();
      if (url?.searchParams.get('compact')==='1') {
        config.hasQr = !!config.qr;
        delete config.qr;
      }
      return { ...state, config, published:settings.get('published',null), log:settings.get('log',[]),
        connected:!!inventory.writableScope() && !inventory.notions.error, busy };
    },
    'POST /api/web/refresh': exclusive(async () => { await refresh(); return {ok:true}; }),
    'POST /api/web/config': exclusive(b => {
      const saved = settings.save(b);
      if (b.compact === true) {
        saved.hasQr = !!saved.qr;
        delete saved.qr;
      }
      return saved;
    }),
    'POST /api/web/prepare': exclusive(async b => {
      if (b.confirm !== true) throw Error('Cần xác nhận thêm cột Kho và CSKH');
      const added = await notion().prepare();
      await refresh();
      return {added};
    }),
    'POST /api/web/item': exclusive(async b => {
      const row = await find(b.id), patch = b.patch || {};
      const prefs = preferences({...row.prefs,...b.prefs});
      if (prefs.override && prefs.override === (patch.price ?? row.price)) throw Error('Giá web trùng giá Kho');
      const changed = Object.keys(patch).length > 0;
      if (changed) {
        if (row.sold || b.updatedAt !== row.updatedAt) throw Error('Kho vừa thay đổi, tải lại cây trước khi sửa');
        await notion().save(row.id,patch,row.updatedAt);
      }
      settings.set('item:'+row.id,prefs);
      if (changed) await refresh();
      return {ok:true};
    }),
    'POST /api/web/create': exclusive(async b => {
      await refresh();
      const folder = (await rows()).orphan.find(f => f.dir === b.dir);
      if (!folder) throw Error('Thư mục không còn trong danh sách chưa nối');
      const id = await notion().create(folder);
      settings.set('folder:'+id,{root:settings.config().driveRoot,dir:folder.dir});
      await refresh();
      return {ok:true};
    }),
    'POST /api/web/build': () => generate({publish:false}),
    'POST /api/web/deploy': b => {
      if (b.confirm !== true) throw Error('Cần xác nhận đăng lên lccues.com');
      return generate({publish:true});
    },
    'POST /api/web/invoice': exclusive(async b => {
      const row = await find(b.id);
      const {sale,image,message} = await invoice(row,b,settings.config());
      let order;
      if (b.record === true) {
        if (b.confirm !== true || row.sold) throw Error('Kiểm tra trạng thái cây và xác nhận ghi khách');
        await notion().customer(sale);
        if (b.sold === true) {
          try {
            order = remover.record({...sale,recordKey:randomUUID(),confirm:true});
            runSaleSync();
          } catch (e) { throw Error('Đã ghi CSKH, chưa ghi bán. '+safeMessage(e)); }
        }
      }
      return {image,message,recorded:b.record === true,orderId:order?.id};
    })
  };
  async function serve(u,res,send) {
    const fail = () => send(res,404,'Không có','text/plain');
    if (u.pathname === '/web-preview') return send(res,302,'','text/plain',{Location:'/web-preview/'});
    let file;
    if (u.pathname === '/api/web/photo') {
      const folder = u.searchParams.get('dir') || '';
      if (!/^[^/\\:]+\/[^/\\:]+(?:\/[^/\\:]+)?$/.test(folder) || folder.split('/').some(s => s.startsWith('.'))) return fail();
      file = await drivePhotoFile(settings.config().driveRoot,u.searchParams.get('dir') || '',u.searchParams.get('f') || '');
    } else {
      const relative = u.pathname.slice('/web-preview/'.length) || 'index.html';
      if (!/^(index\.html|sitemap\.xml|robots\.txt|(?:site|catalog)\.json|(?:assets|img)\/[\w/-]+\.(?:webp|jpg|png|woff2|css)|p\/K?\d+\/(?:index\.html)?)$/.test(relative)) return fail();
      const root = await fs.realpath(path.join(dataDir,'web-dist')).catch(() => '');
      if (!root) return fail();
      file = await fs.realpath(path.join(root,relative, relative.endsWith('/') ? 'index.html' : '')).catch(() => '');
      if (!file.startsWith(root + path.sep)) return fail();
    }
    if (!file) return fail();
    if (u.pathname==='/api/web/photo' && u.searchParams.get('thumb')==='1') {
      try { return send(res,200,await thumbnail(file),'image/webp',{'X-Content-Type-Options':'nosniff'}); }
      catch { return fail(); }
    }
    let bytes = await fs.readFile(file);
    if (u.pathname.startsWith('/web-preview/p/')) bytes = bytes.toString().replaceAll('/#p-', '/web-preview/#p-');
    return send(res,200,bytes,mime[path.extname(file).toLowerCase()],{'X-Content-Type-Options':'nosniff'});
  }
  return {routes,serve,start:timer.start,stop:timer.stop};
}
module.exports = { createWeb };
