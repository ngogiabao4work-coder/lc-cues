'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const backgrounds = require('./backgrounds');
const { Settings, preferences } = require('./settings');
const { inventoryRows } = require('./drive-scan');
const { drivePhotoFile, rootKey } = require('../drive');
const { createThumbs } = require('../drive-thumbs');
const { connection } = require('./notion');
const { build } = require('./build');
const { comparisons } = require('./comparisons');
const { deploy, scheduler } = require('./deploy');
const imprint = require('./imprint');
const { fileMarks } = require('./file-marks');
const { warehouse, visibility } = require('../warehouse');
const { invoice, orderInvoice } = require('./invoice');
const { invoiceQr } = require('./invoice-qr');
const { invoiceCart, consignedProducts } = require('./invoice-cart');
const { missing } = require('./validate');
const { ffmpegPath } = require('./video');
const safeMessage = e => String(e.message || 'Lỗi Web').replace(/(?:ntn_|secret_)[\w-]+/g,'•••').slice(0,280);
const mime = {'.js':'text/javascript; charset=utf-8','.ico':'image/x-icon','.mp4':'video/mp4','.xml':'application/xml; charset=utf-8','.txt':'text/plain; charset=utf-8','.html':'text/html; charset=utf-8','.json':'application/json','.css':'text/css','.png':'image/png',
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.woff2':'font/woff2','.webp':'image/webp'};

function createWeb({db, inventory, dataDir, remover, consign, runSaleSync, request, run, live, waits, findEncoder = ffmpegPath}) {
  const settings = new Settings(db);
  const links = comparisons(settings), marks = fileMarks();
  const prices = require('../item-prices').createPrices({db,inventory,settings,request});
  inventory.migratePrices = prices.migrateOverrides;
  const thumbnail = require('./thumbnails').thumbnails(), sized = createThumbs({dataDir});
  const noFolder = 'Không đọc được thư mục ảnh. Kiểm tra Google Drive và đường dẫn ở Quản trị web → Thư mục ảnh.';
  const rows = () => inventoryRows(db,settings).catch(e => { throw e.syscall ? Error(noFolder) : e; });
  const cart = invoiceCart({rows,consign,settings,db,remover});
  const notion = () => connection(db,inventory,request);
  const checkout = require('./invoice-checkout').checkout({db,cart,notion,remover,consign,runSaleSync});
  const log = entry => settings.set('log',[{at:Date.now(),...entry}, ...settings.get('log',[])].slice(0,40));
  let busy = false, published; // Chỉ nhớ lần đăng đã xác nhận trong phiên này.
  const seen = new Map(); // Ảnh đã đọc trong phiên này.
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
      const writes = inventory.notionWrites;
      const config = settings.config(), {rows:list} = await rows();
      if (list.some(r => !r.sold && !r.prefs.hidden && prices.legacy(r.id))) throw Error('Còn giá web cũ chưa chuyển. Vào Kho → Bảng giá để kiểm tra.');
      const amounts = db.db.prepare('SELECT id, cost, price FROM items').all();
      const costs = new Map(amounts.filter(r => r.cost > 0).map(r => [r.id,[r.cost]]));
      const privateNumbers = amounts.flatMap(r => [r.cost,r.price]);
      if (db.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='kg_item'").get()) {
        for (const r of db.db.prepare('SELECT DISTINCT due FROM kg_item WHERE due>0').iterate()) privateNumbers.push(r.due);
      }
      const publishedInput = auto && !settings.get('uploadPending') && published && published.hash === settings.get('published')?.hash ? published.input : undefined;
      // Giá có thể đổi trong lúc tải lên, nên ghi dấu từ chính danh sách đem dựng.
      const items = publish && await imprint.capture(list,config.driveRoot,marks);
      const output = await build({dataDir, config, rows:list, publishedInput, comparisons:links.read(), privateNumbers, costs, seen});
      if (publish && writes !== inventory.notionWrites) throw Error('Kho vừa thay đổi khi dựng web. Hãy đăng lại.');
      if (publish && (!inventory.writableScope() || inventory.notions.error)) throw Error('Mất kết nối Kho, chưa đăng');
      if (publish && !auto) settings.set('lastAuto', Date.now());
      let message = 'Nội dung không đổi', duration = '';
      if (!output.unchanged) {
        published = undefined;
        const start = Date.now();
        message = publish ? await deploy(output,settings,{run,live,waits}) : 'Đã tạo bản xem trước';
        if (message === 'Đã đăng lên lccues.com') duration = ' · ' + ((Date.now()-start)/1000).toFixed(1) + ' giây';
        if (publish && settings.get('published').verified !== false) published = {input:output.input, hash:output.hash};
      }
      if (publish) {
        imprint.record(settings,items,output.problems);
        settings.set('publishState',{at:Date.now(),fails:0,problems:output.problems.map(({code,name,why}) => ({code,name,why}))});
        links.published();
      }
      const { count,sold,skipped } = output, problems = output.problems.map(({code,name,why}) => ({code,name,why}));
      if (output.videoBytes) message += ' · ' + (output.videoBytes/1e6).toFixed(1) + ' MB video';
      if (output.omittedVideos.length) message += ' · Bỏ video vượt 150 MB của mã ' + output.omittedVideos.join(', ');
      const result = {message,count,sold,skipped,problems,auto};
      log({...result,message:message+duration});
      return result;
    } catch (e) {
      const last = settings.get('publishState',{});
      if (publish) settings.set('publishState',{...last,fails:(last.fails || 0)+1,since:last.fails ? last.since : Date.now(),message:safeMessage(e)});
      log({message:safeMessage(e),error:true,auto});
      throw e;
    }
  });
  const timer = scheduler(settings, () => generate({publish:true,auto:true}), Date.now, db);
  // Dò ffmpeg một lần ở nền. Hai lần mở Tổng quan cùng lúc dùng chung tiến trình.
  let encoderProbe;
  function encoder() {
    return encoderProbe ||= Promise.resolve().then(() => findEncoder()).finally(() => { encoderProbe = null; });
  }
  function start() {
    encoder().catch(() => {});
    timer.start();
  }
  const connected = () => !!inventory.writableScope() && !inventory.notions.error;
  // Không gọi Notion/Drive và không gửi dữ liệu ảnh khi mở Tổng quan.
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
    return {config,snapshot,needsEncoder:!(await encoder()),published:settings.get('published',null),publishState:settings.get('publishState',null),log:settings.get('log',[]),
      connected:connected(),busy};
  }
  const routes = {
    'GET /api/warehouse': () => warehouse({db,settings,prices,marks,comparisons:links.read(),busy:()=>busy,connected:connected()}),
    'POST /api/web/visibility': exclusive(b => visibility({db,settings},b)),
    'GET /api/web/overview': overview,
    'GET /api/web/video-count': async () => {
      const unique = new Set();
      for (const row of (await rows()).rows) {
        if (row.sold || row.prefs.hidden) continue;
        for (const name of row.clips) if (!row.prefs.excluded.includes(name)) unique.add(row.dir+'/'+name);
      }
      return {count:unique.size};
    },
    'GET /api/web/status': async (_,url) => {
      let state;
      try { state = await rows(); }
      catch (err) { state = {rows:[],orphan:[],error:noFolder}; }
      const config = settings.config();
      const forInvoice = url?.searchParams.get('invoice')==='1';
      if (forInvoice) {
        state.consigned = consignedProducts(consign);
        state.pendingInvoices = checkout.pending();
      }
      if (!forInvoice || url?.searchParams.get('compact')==='1') {
        config.hasQr = !!config.qr;
        delete config.qr;
      } else if (config.qr) {
        config.qr = await invoiceQr(config.qr);
        config.qrUnreadable = !config.qr;
      }
      return { ...state, config, comparisons:links.read(), published:settings.get('published',null), log:settings.get('log',[]),
        connected:connected(), busy };
    },
    'POST /api/web/refresh': exclusive(async () => { marks.expire(); await refresh(); return {ok:true}; }),
    'POST /api/web/compare': exclusive(async b => links.create(b.ids, (await rows()).rows)),
    'POST /api/web/compare/revoke': exclusive(b => links.revoke(b.token)),
    'POST /api/web/background': exclusive(b => backgrounds.upload(dataDir,b.data)),
    'POST /api/web/config': exclusive(async b => {
      if (b.site?.backgrounds) {
        for (const slide of backgrounds.normalize(b.site.backgrounds).slides) {
          await fs.access(backgrounds.imagePath(dataDir,slide.id)).catch(() => { throw Error('Thiếu ảnh nền, hãy chọn lại ảnh.'); });
        }
      }
      const cropped = b.qr && await invoiceQr(b.qr);
      if (b.qr && !cropped) throw Error('Chưa đọc được mã QR. Chọn ảnh rõ có một mã, đủ bốn góc.');
      const saved = settings.save(cropped ? {...b,qr:cropped} : b);
      if (b.compact === true) {
        saved.hasQr = !!saved.qr;
        delete saved.qr;
      } else if (saved.qr && !cropped) {
        saved.qr = await invoiceQr(saved.qr);
        saved.qrUnreadable = !saved.qr;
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
      const prefs = preferences({...row.prefs,...b.prefs,profileRevision:row.prefs.profileRevision});
      if (['price','priceUp','priceWeb'].some(k => Object.hasOwn(patch,k)) || Object.hasOwn(b.prefs || {},'override')) {
        throw Error('Mở lại Radar để lưu giá trong khung Giá');
      }
      if (Object.hasOwn(b.prefs || {}, 'profile')) {
        if (row.sold || (b.profileRevision ?? '') !== (row.prefs.profileRevision ?? '')) {
          throw Error('Hồ sơ hoặc trạng thái cây vừa thay đổi. Tải lại trước khi sửa.');
        }
        const { bindInspection } = require('./inspection');
        await bindInspection(prefs.profile, row, settings.config().driveRoot, b.renewPhotos === true);
        prefs.profileRevision = randomUUID();
      }
      const changed = Object.keys(patch).length > 0;
      if (changed) {
        if (row.sold || b.updatedAt !== row.updatedAt) throw Error('Kho vừa thay đổi, tải lại cây trước khi sửa');
        await notion().save(row.id,patch,row.updatedAt);
      }
      const old = prices.legacy(row.id);
      if (old) prefs.override = old;
      settings.set('item:'+row.id,prefs);
      if (changed) await refresh();
      return {ok:true};
    }),
    'POST /api/web/create': exclusive(async b => {
      await refresh();
      const folder = (await rows()).orphan.find(f => f.dir === b.dir);
      if (!folder) throw Error('Thư mục không còn trong danh sách chưa nối');
      const importer = inventory.driveImport;
      if (importer && folder.dir.startsWith('Kho/') && rootKey(settings.config().driveRoot) === rootKey(inventory.drive.root())) {
        const row = importer.view().rows.find(r => r.dir === folder.dir);
        if (!row?.canCreate || row.kind === 'review') throw Error('Vào Điều khiển → Drive → Notion để đối chiếu thư mục này.');
        await importer.act({ action:'create', dir:folder.dir, revision:row.revision });
        return {ok:true};
      }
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
    'POST /api/sales/invoice': exclusive(b => orderInvoice(remover,b,settings.config(),{channel:db.getSettings().browserChannel})),
    'POST /api/web/invoice-confirm': exclusive(checkout.confirm),
    'POST /api/web/invoice-retry': exclusive(b => checkout.sync(b.key)),
    'POST /api/web/invoice': exclusive(async b => {
      if (Object.hasOwn(b,'lines')) return cart.preview(b);
      const customers = b.record === true ? notion() : null;
      const row = await find(b.id);
      const options = {channel:db.getSettings().browserChannel};
      const config = settings.config();
      const {sale,image,message,note,pay} = await invoice(row,b,config,options);
      let order;
      if (customers) {
        if (b.confirm !== true || row.sold) throw Error('Kiểm tra trạng thái cây và xác nhận ghi khách');
        const record = b.sold === true ? {
          ...sale, method:b.payMode==='coc' ? 'cod' : b.payMode, deposit:b.deposit,
          ship:pay.total-sale.price, recordKey:randomUUID(), confirm:true
        } : null;
        await customers.customer(sale, link => {
          if (record) remover.sales.newSaleTerms(record, link);
        });
        if (record) {
          try {
            order = checkout.recordOrder(await remover.takeOne(record),pay.price,pay.ship);
            runSaleSync();
          } catch (e) { throw Error('Đã ghi CSKH, chưa ghi bán. '+safeMessage(e)); }
        }
      }
      // Lúc chốt, Radar có thể nhận thêm khoản cọc đã lưu trong hồ sơ khách.
      if (order?.payment && order.deposit && b.payMode==='cod') {
        const receipt = await orderInvoice(remover,{...b,id:order.id,revision:order.payment.revision},config,options);
        return {...receipt,recorded:true,orderId:order.id};
      }
      return {image,message,note:note || '',recorded:b.record === true,orderId:order?.id};
    })
  };
  async function serve(u,res,send) {
    const fail = () => send(res,404,'Không có','text/plain');
    if (u.pathname === '/web-preview') return send(res,302,'','text/plain',{Location:'/web-preview/'});
    let file;
    if (u.pathname === '/api/web/photo' && u.searchParams.has('background')) {
      try {
        file = backgrounds.imagePath(dataDir,u.searchParams.get('background'));
        await fs.access(file);
      } catch { return fail(); }
    } else if (u.pathname === '/api/web/photo') {
      const folder = u.searchParams.get('dir') || '';
      if (!/^[^/\\:]+\/[^/\\:]+(?:\/[^/\\:]+)?$/.test(folder) || folder.split('/').some(s => s.startsWith('.'))) return fail();
      // w=640, w=1280: bản thu nhỏ lưu sẵn trên máy, dùng cho hồ sơ món và màn hình nét.
      if (u.searchParams.has('w')) {
        res.setHeader('X-Content-Type-Options','nosniff');
        return sized.handle(res.req,res,u,settings.config().driveRoot);
      }
      file = await drivePhotoFile(settings.config().driveRoot,u.searchParams.get('dir') || '',u.searchParams.get('f') || '');
    } else {
      const relative = u.pathname.slice('/web-preview/'.length) || 'index.html';
      if (!/^(index\.html|sitemap\.xml|robots\.txt|(?:site|catalog)\.json|(?:assets|img)\/[\w/-]+\.(?:webp|jpg|png|woff2|css|js)|v\/(?:[\w-]+\.mp4|[a-f0-9]{32}-720\.jpg)|(?:p\/K?\d+|so-sanh\/[a-f0-9]{32})\/(?:index\.html)?)$/.test(relative)) return fail();
      if (relative.startsWith('so-sanh/') && !links.read().some(l => !l.revoked && l.token === relative.split('/')[1])) return fail();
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
  return {routes,serve,prices,start,stop:timer.stop};
}
module.exports = { createWeb };
