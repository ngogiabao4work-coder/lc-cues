'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { shareCard } = require('./share-card');
const { priceLabel, shareDetails } = require('./template/assets/catalog-tools');
const { prepareImage } = require('./images');
const { specs, clean, videoId } = require('./validate');
const { siteConfig, preferences } = require('./settings');
const { webPrice } = require('./price');
const { comparisonPages } = require('./comparisons');
const { publicInspection, hasContactNumber } = require('./inspection');
const { prepareVideo } = require('./video');
const { publishable, publicClips } = require('./imprint');
const { privacy } = require('./privacy');
const template = path.join(__dirname,'template');
const base = 'https://lccues.com';
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Quy ước của Long: chuôi, ngọn không ghi ren là Radial; món Uni-loc có ghi trong tên.
function defaultJoint(type, name) {
  const t = String(type || '').toLowerCase();
  if (!/chuôi|ngọn|chuoi|ngon/.test(t)) return '';
  return /uni-?loc/i.test(String(name || '')) ? 'Uni-loc' : 'Radial';
}
function publicItem(row, photos, clips, published) {
  const {code, sold} = row, p = specs(row.specs), prefs = preferences(row.prefs);
  const common = {code, name:clean(row.name), type:p.type, brand:p.brand, condition:p.condition, photos};
  if (sold) return common;
  const profile = publicInspection(prefs.profile, published);
  const jointVerified = !!p.joint && !/^(?:[-—?]+|hỏi em|chưa rõ|chưa biết|không rõ|khác|n\/?a)$/i.test(p.joint);
  // Các cây cũ chưa có hồ sơ và ren chỉ được suy từ tên vẫn dùng dạng cũ.
  // Chỉ jointVerified === true mới được so khớp tương thích.
  return { ...common, status:'ban', joint:p.joint || defaultJoint(p.type, row.name),
    ...(p.joint || profile ? {jointVerified} : {}), ...(profile ? {profile} : {}),
    conditionNote:p.conditionNote, tipMm:p.tipMm, tip:p.tip,
    material:p.material, size:p.size, spa:p.spa, full:!!p.full, displayPrice:row.priceWeb || webPrice(row.price), ...(row.held && {held:true}),
    updatedAt:Number.isSafeInteger(row.updatedAt) ? row.updatedAt : 0, videos:[...clips, ...prefs.videos.map(driveId => ({driveId:videoId(driveId)}))] };
}
function productPage(p, contact, revision, storefront) {
  if (!/^K?\d{1,9}$/.test(p.code)) throw Error('Mã cây không hợp lệ');
  const {url,title,tags,structured} = shareDetails(p,revision);
  const desc = escape(tags.description);
  const cover = p.photos?.[0]?.src;
  // Giữ ảnh và liên hệ trong HTML cho trình đọc link và khách đã tắt JavaScript.
  const links = contact ? `<nav><a href="${escape(contact.messenger)}">Messenger</a>
    <a href="https://zalo.me/${escape(contact.zalo)}">Zalo</a></nav>` : '';
  const fields = Object.entries(tags).map(([key,value]) => {
    const attr = key.startsWith('og:') ? 'property' : 'name';
    return `<meta ${attr}="${key}" content="${escape(value)}">`;
  });
  const json = JSON.stringify(structured).replaceAll('<','\\u003c');
  const metadata = `<title>${escape(title)}</title>
<link rel="canonical" href="${url}">
${fields.join('\n')}
<script type="application/ld+json">${json}</script>`;
  const prefix = storefront ? '.' : '../..';
  const fallback = `<style>
body{margin:0 auto;max-width:680px;background:#f8f3e8;color:#141714;font:16px/1.55 system-ui;padding:24px}
a{color:inherit}h1{font-size:28px;line-height:1.2;overflow-wrap:anywhere}
img{display:block;width:100%;max-height:52vh;object-fit:contain;background:#0e0e0d;border-radius:16px}
nav{display:flex;flex-wrap:wrap;gap:12px}nav a{padding:12px 24px;border-radius:48px;text-decoration:none;background:#141714;color:white}
</style><main><a href="${prefix}/">LC Cues</a> · #${p.code}
<h1>${escape(p.name)}</h1>
${cover ? `<a href="${prefix}${escape(cover)}"><img src="${prefix}${escape(cover)}" alt="${escape(p.name)}"></a>` : ''}
<p>${desc}</p>${links}
</main>`;
  if (!storefront) {
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${metadata}</head><body>${fallback}</body></html>`;
  }
  // Dùng cùng giao diện, mỗi URL có riêng metadata và thông tin dự phòng khi tắt JS.
  return storefront.replace('<base href="./">','<base href="../../">')
    .replace(/<!-- share:start -->[\s\S]*?<!-- share:end -->/,()=>metadata)
    .replace('<div id="home">','<div id="home" hidden>')
    .replace(/<noscript>.*?<\/noscript>/,'')
    .replace('<body>',()=>`<body><noscript><style>body > :not(noscript){display:none!important}</style>${fallback}</noscript>`);
}
// Hostinger giữ JavaScript lâu hơn HTML. Dùng chung dấu phiên bản cho cả bộ giao diện.
function versionAssets(html, revision) {
  return html.replace(/((?:src|href)="(?:\.\.\/)*assets\/[\w/-]+\.(?:js|css))"/g, '$1?v='+revision+'"');
}

function homePage(html,site) {
  // Trình thu thập liên kết đọc HTML trước khi chạy mã trình duyệt.
  const title = escape(site.seo.title), description = escape(site.seo.description);
  return html.replace(/<title>[^<]*<\/title>/,()=>'<title>'+title+'</title>')
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*"/g,(_,start)=>start+description+'"')
    .replace(/(<meta property="og:title" content=")[^"]*"/,(_,start)=>start+title+'"')
    .replace(/(<meta name="theme-color" content=")[^"]*"/,(_,start)=>start+site.colors.bg+'"')
    .replace('--bg:#F8F3E8;',()=> '--bg:'+site.colors.bg+';')
    .replace(/<h1 id="hero-h">.*?<\/h1>/,()=>'<h1 id="hero-h">'+escape(site.hero.title).replaceAll('\n','<br>')+'</h1>')
    .replace(/<p id="hero-sub">.*?<\/p>/,()=>'<p id="hero-sub">'+escape(site.hero.sub)+'</p>');
}
// Trang cho link cũ. Máy chủ trả trang này ở mọi đường dẫn nên mọi địa chỉ bên trong đều tính từ gốc.
function missingPage(html, {colors,contact}) {
  return html.replaceAll('{{bg}}',colors.bg).replaceAll('{{messenger}}',()=>escape(contact.messenger)).replaceAll('{{zalo}}',()=>escape(contact.zalo));
}
function sitemap(products) {
  const entry = (url, ms) => {
    const date = ms > 0 && ms <= 8640000000000000 ? new Date(ms).toISOString() : '';
    return '<url><loc>'+url+'</loc>'+(date ? '<lastmod>'+date+'</lastmod>' : '')+'</url>';
  };
  const urls = [entry(base+'/',Math.max(0,...products.map(p=>p.updatedAt))),
    ...products.map(p=>entry(base+'/p/'+p.code+'/',p.updatedAt))];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
    urls.join('\n')+'\n</urlset>\n';
}

// Giữ video của các cây cập nhật gần nhất, không tính hai lần tệp dùng chung.
async function limitVideos(products, cache, limit) {
  const files = new Set(), removed = new Set();
  let bytes = 0;
  const order = [...products].sort((a,b)=>b.updatedAt-a.updatedAt || b.code.localeCompare(a.code, 'en', {numeric:true}));
  for (const product of order) {
    const keep = [];
    for (const clip of product.videos) {
      if (!clip.src) { keep.push(clip); continue; }
      const video = path.basename(clip.src), poster = path.basename(clip.poster);
      const size = files.has(video) ? 0 : (await fs.stat(path.join(cache,video))).size + (await fs.stat(path.join(cache,poster))).size;
      if (size + bytes > limit) { removed.add(product.code); continue; }
      bytes += size;
      files.add(video); files.add(poster);
      keep.push(clip);
    }
    product.videos = keep;
  }
  return {files,bytes,removed:[...removed]};
}
async function hashTree(dir, onFile) {
  const hash = createHash('sha256');
  const names = (await fs.readdir(dir, {recursive:true})).sort();
  for (const name of names) {
    const file = path.join(dir,name), stat = await fs.lstat(file);
    if (stat.isDirectory()) continue;
    if (!stat.isFile()) throw Error('Tệp web không hợp lệ');
    const relative = name.replaceAll('\\','/');
    const fingerprint = createHash('sha256').update(await fs.readFile(file)).digest();
    hash.update(relative).update('\0').update(fingerprint);
    onFile?.(relative, fingerprint.toString('hex'), stat);
  }
  return hash.digest('hex');
}
// Windows có thể giữ tệp thêm vài nhịp khi trình duyệt đang đọc ảnh.
async function moveBuild(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { return await fs.rename(from, to); }
    catch (error) {
      if (attempt >= 5 || !['EBUSY','EPERM','EACCES'].includes(error.code)) throw error;
      await delay(75 * attempt);
    }
  }
}

const removeBuild = dir => fs.rm(dir, {recursive:true, force:true, maxRetries:5, retryDelay:100});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Dùng lại JPEG của lần dựng trước chỉ khi cả đầu vào và nội dung ảnh còn khớp.
// Chỉ lưu dấu kiểm tra ngoài web-dist. Bản dựng hỏng vẫn tạo lại được từ ảnh gốc.
async function previousCards(file) {
  try { return JSON.parse(await fs.readFile(file,'utf8')) || {}; }
  catch { return {}; }
}

async function build({dataDir, config, rows, comparisons = [], privateNumbers = [], costs = new Map(), seen, publishedInput, videoLimit = 150_000_000, encode = prepareVideo}) {
  const root = await fs.realpath(config.driveRoot);
  const cache = path.join(dataDir,'web-cache'), target = path.join(dataDir,'web-dist');
  const site = siteConfig(config.site), catalog = {products:[],sold:[]};
  // Giữ bộ ảnh đã cài trong Radar, chỉ xuất ảnh khi chọn trình chiếu.
  if (!site.backgrounds.useSlides) site.backgrounds.slides = [];
  if (!site.policy.show) site.policy = {show:false};
  if (config.analyticsOn && /^G-[A-Z0-9]{4,24}$/.test(config.analyticsId)) site.analyticsId = config.analyticsId;
  await fs.mkdir(dataDir, {recursive:true});
  const guard = privacy(privateNumbers), siteIssue = guard.site(site);
  if (siteIssue) throw Error('Dừng xuất web vì có dữ liệu nội bộ: '+siteIssue+'. Sửa ở Quản trị web.');
  // skipped: ảnh không đọc được. problems: cây ở lại máy kèm lý do, các cây khác vẫn lên web.
  const skipped = [], problems = [], files = new Set(), vcache = path.join(dataDir,'web-video');
  const hold = (row,why,photos = false) => { problems.push({id:row.id,code:row.code,name:clean(row.name),why,...(photos && {photos})}); };
  const shared = new Map();
  for (const row of rows) if (publishable(row)) shared.set(row.code,(shared.get(row.code) || 0)+1);
  const sorted = [...rows].sort((a,b) => b.soldAt - a.soldAt || a.code.localeCompare(b.code));
  for (const row of sorted) {
    if (!publishable(row)) continue;
    if (!/^K?\d{1,9}$/.test(row.code)) { hold(row,'mã không hợp lệ'); continue; }
    if (shared.get(row.code) > 1) { hold(row,'trùng mã với cây khác, sửa STT trên Notion'); continue; }
    const photos = [], published = new Map(), own = [];
    let coverIndex = 0;
    for (const file of row.photos) {
      const names = !/[\\/:]/.test(file) && /\.(png|jpe?g|webp)$/i.test(file) && await prepareImage(path.join(root,row.dir,file), cache, root, seen);
      if (!names) { skipped.push(row.code); continue; }
      own.push(names.thumb,names.src);
      if (row.prefs.profile) published.set(file, {index:photos.length, hash:names.src.split('-')[0]});
      if (file === row.prefs.gridCover) coverIndex = photos.length;
      photos.push({thumb:'/img/'+names.thumb, src:'/img/'+names.src});
    }
    if (!photos.length) { hold(row,'không đọc được ảnh nào',true); continue; }
    // 14/12 (Mít): video trong thư mục cây → mp4 720p đăng cùng web (tối đa 2 video/cây, cây đã bán thì bỏ)
    const clips = [];
    for (const file of publicClips(row)) {
      const v = await encode(path.join(root,row.dir,file), vcache, root, {ffmpeg:config.ffmpeg});
      if (!v) continue;
      clips.push({src:'/v/'+v.video, poster:'/v/'+v.poster});
    }
    const p = publicItem(row,photos,clips,published);
    if (coverIndex) p.coverIndex = coverIndex;
    if (p.displayPrice != null && (!Number.isSafeInteger(p.displayPrice) || p.displayPrice < 0)) { hold(row,'giá web không hợp lệ'); continue; }
    // Giá bán do chủ kho quyết định. Vẫn kiểm tra các con số nội bộ trong nội dung tự do.
    const descriptions = [p.name,p.type,p.brand,p.joint,p.conditionNote,p.tip,p.size,p.material];
    if (hasContactNumber(p.profile, descriptions)) { hold(row,'có số liên hệ trong thông tin sản phẩm'); continue; }
    const leak = guard.item({...p,displayPrice:undefined,photos:undefined,updatedAt:undefined,videos:p.videos?.filter(v => v.driveId)},costs.get(row.id));
    if (leak) { hold(row,leak); continue; }
    for (const file of own) files.add(file);
    // Mã bán có thể dùng lại. Chỉ gửi khóa đối chiếu, không xuất ID nội bộ.
    if (!row.sold && row.id) {
      p.unitKey = createHash('sha256').update('lc-cues:unit:' + String(row.id)).digest('hex').slice(0,32);
    }
    catalog[row.sold ? 'sold' : 'products'].push(p);
  }
  const {files:clipFiles,bytes:videoBytes,removed:omittedVideos} = await limitVideos(catalog.products, vcache, videoLimit);
  catalog.products.sort((a,b) => (a.displayPrice || Infinity) - (b.displayPrice || Infinity) || a.code.localeCompare(b.code));
  const pages = comparisonPages(comparisons, rows, catalog.products, escape);
  // Các tên WebP chứa SHA-256 của ảnh gốc. Vẫn đọc ảnh và kiểm tra trường riêng tư
  // trước khi bỏ qua việc chép ảnh, tạo trang chia sẻ và thay thư mục xem trước.
  const renderer = digest(await fs.readFile(require.resolve('./share-card')));
  const logo = digest(await fs.readFile(path.join(template,'assets/img/logo-41-dark.png')));
  const templateHash = await hashTree(template);
  const assetRevision = templateHash.slice(0,16);
  const input = createHash('sha256').update(templateHash).update(renderer)
    .update(await fs.readFile(path.join(__dirname,'hostinger.htaccess')))
    .update(JSON.stringify({site,catalog,pages})).digest('hex');
  const counts = {count:catalog.products.length,sold:catalog.sold.length,skipped:[...new Set(skipped)],problems,videoBytes,omittedVideos};
  if (input === publishedInput && (counts.count || counts.sold)) {
    return {...counts,unchanged:true};
  }
  const stage = await fs.mkdtemp(path.join(dataDir,'web-stage-'));
  const dest = (...names) => path.join(stage,...names);
  try {
    await fs.cp(template,stage,{recursive:true});
    await fs.copyFile(path.join(__dirname,'hostinger.htaccess'),dest('.htaccess'));
    const page = await fs.readFile(dest('index.html'),'utf8');
    const storefront = homePage(versionAssets(page,assetRevision),site)
      .replace('<head>', '<head><base href="./">');
    await fs.writeFile(dest('index.html'),storefront);
    await fs.writeFile(dest('404.html'),missingPage(await fs.readFile(dest('404.html'),'utf8'),site));
    await fs.writeFile(dest('sitemap.xml'),sitemap(catalog.products));
    await fs.writeFile(dest('robots.txt'),'User-agent: *\nAllow: /\nSitemap: '+base+'/sitemap.xml\n');
    await fs.mkdir(dest('img'));
    for (const {id} of site.backgrounds.slides) {
      await fs.copyFile(require('./backgrounds').imagePath(dataDir,id),dest('img','hero-'+id+'.webp'));
    }
    await fs.mkdir(dest('assets','og'));
    for (const name of files) await fs.copyFile(path.join(cache,name), dest('img',name));
    if (clipFiles.size) { await fs.mkdir(dest('v')); for (const name of clipFiles) await fs.copyFile(path.join(vcache,name), dest('v',name)); }
    const manifest = path.join(dataDir,'web-card-hashes.json');
    const previousCardsByCode = await previousCards(manifest);
    const cards = {};
    for (const p of [...catalog.products,...catalog.sold]) {
      await fs.mkdir(dest('p',p.code),{recursive:true});
      const key = digest(JSON.stringify([renderer,logo,p.code,p.name,priceLabel(p),p.photos[0].src]));
      const oldCard = previousCardsByCode[p.code];
      let card;
      if (oldCard?.key === key) {
        const bytes = await fs.readFile(path.join(target,'assets','og',p.code+'.jpg')).catch(() => null);
        if (bytes && digest(bytes) === oldCard.hash) card = bytes;
      }
      if (!card) card = await shareCard(p, await fs.readFile(dest(p.photos[0].src)));
      cards[p.code] = {key,hash:digest(card)};
      const revision = cards[p.code].hash.slice(0,16);
      await fs.writeFile(dest('assets','og',p.code+'.jpg'), card);
      await fs.writeFile(dest('p',p.code,'index.html'), productPage(p,site.contact,revision,storefront));
    }
    await fs.writeFile(dest('catalog.json'),JSON.stringify(catalog));
    for (const {token,html} of pages) {
      await fs.mkdir(dest('so-sanh',token),{recursive:true});
      await fs.writeFile(dest('so-sanh',token,'index.html'),versionAssets(html,assetRevision));
    }
    if (pages.length) await fs.writeFile(dest('so-sanh','.htaccess'),
      '<IfModule mod_headers.c>\nHeader always set Cache-Control "private, no-store"\n</IfModule>\n');
    await fs.writeFile(dest('site.json'),JSON.stringify(site));
    await fs.writeFile(dest('build.json'),JSON.stringify({build:input}));   // để đọc lại web thật sau khi đăng
    const hash = await hashTree(stage);
    const old = stage+'-old';
    let previous = false;
    try { await moveBuild(target,old); previous = true; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try { await moveBuild(stage,target); }
    catch (e) { if (previous) await moveBuild(old,target); throw e; }
    // Chỉ thu hồi thư mục tạm do chính lần build này tạo.
    if (previous) await removeBuild(old);
    await fs.writeFile(manifest, JSON.stringify(cards)).catch(() => {}); // Có thể dựng lại khi thiếu bộ nhớ đệm.
    return {dir:target,hash,input,...counts};
  } catch (error) {
    try { await removeBuild(stage); }
    catch (cleanupError) { error.cleanupError = cleanupError; }
    throw error;
  }
}
module.exports = { build, hashTree, productPage };
