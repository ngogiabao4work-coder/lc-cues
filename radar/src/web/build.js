'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { prepareImage } = require('../catalog/images');
const { specs, clean, videoId } = require('./validate');
const { siteConfig, preferences } = require('./settings');
const { webPrice } = require('./price');
const { comparisonPages } = require('./comparisons');
const { prepareVideo, VIDEO } = require('./video');
const template = path.join(__dirname,'template');
const base = 'https://lccues.com';
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Quy ước của Long: chuôi, ngọn không ghi ren là Radial; món Uni-loc có ghi trong tên.
function defaultJoint(type, name) {
  const t = String(type || '').toLowerCase();
  if (!/chuôi|ngọn|chuoi|ngon/.test(t)) return '';
  return /uni-?loc/i.test(String(name || '')) ? 'Uni-loc' : 'Radial';
}
function publicItem(row, photos, clips = []) {
  const {code, sold} = row, p = specs(row.specs), prefs = preferences(row.prefs);
  const common = {code, name:clean(row.name), type:p.type, brand:p.brand, condition:p.condition, photos};
  if (sold) return common;
  return { ...common, status:'ban', joint:p.joint || defaultJoint(p.type, row.name), conditionNote:p.conditionNote, tipMm:p.tipMm, tip:p.tip,
    material:p.material, size:p.size, spa:p.spa, full:!!p.full, displayPrice:row.priceWeb || webPrice(row.price),
    updatedAt:Number.isSafeInteger(row.updatedAt) ? row.updatedAt : 0, videos:[...clips, ...prefs.videos.map(driveId => ({driveId:videoId(driveId)}))] };
}
function productPage(p) {
  const url = base + '/p/' + p.code + '/', title = escape(p.name) + ' · LC Cues';
  const desc = escape([p.type || 'Hỏi em',p.brand || 'Hỏi em',p.condition ? p.condition+'%' : 'Hỏi em',
    p.status !== 'ban' ? 'Đã bán' : p.displayPrice ? p.displayPrice.toLocaleString('vi-VN')+'đ' : 'Hỏi em'].join(' · '));
  const available = p.status === 'ban';
  const structured = JSON.stringify({
    '@context':'https://schema.org','@type':'Product',name:p.name,
    image:base+'/assets/og/'+p.code+'.jpg',
    offers:{'@type':'Offer',url,priceCurrency:'VND',
      availability:'https://schema.org/'+(available?'InStock':'SoldOut'),
      ...(available && p.displayPrice > 0 ? {price:p.displayPrice} : {})}
  }).replaceAll('<','\\u003c');
  return '<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>'+title+'</title>\n'+
    '<script type="application/ld+json">'+structured+'</script>\n'+
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="'+desc+'">\n'+
    '<meta property="og:type" content="product"><meta property="og:site_name" content="LC Cues"><meta property="og:locale" content="vi_VN">\n'+
    '<meta property="og:title" content="'+title+'"><meta property="og:description" content="'+desc+'">\n'+
    '<meta property="og:url" content="'+url+'"><link rel="canonical" href="'+url+'">\n'+
    '<meta property="og:image" content="'+base+'/assets/og/'+p.code+'.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">\n'+
    "<script>location.replace('/#p-"+p.code+"')</script></head><body><a href=\"/#p-"+p.code+'">'+title+'</a></body></html>';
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
async function hashTree(dir) {
  const hash = createHash('sha256');
  const names = (await fs.readdir(dir, {recursive:true})).sort();
  for (const name of names) {
    const file = path.join(dir,name), stat = await fs.lstat(file);
    if (stat.isDirectory()) continue;
    if (!stat.isFile()) throw Error('Tệp web không hợp lệ');
    hash.update(name.replaceAll('\\','/')).update('\0').update(createHash('sha256').update(await fs.readFile(file)).digest());
  }
  return hash.digest('hex');
}
async function build({dataDir, config, rows, comparisons = [], privateNumbers = [], publishedInput, videoLimit = 150_000_000, encode = prepareVideo}) {
  const root = await fs.realpath(config.driveRoot);
  const cache = path.join(dataDir,'web-cache'), target = path.join(dataDir,'web-dist');
  const site = siteConfig(config.site), catalog = {products:[],sold:[]}, codes = new Set();
  if (!site.policy.show) site.policy = {show:false};
  if (config.analyticsOn && /^G-[A-Z0-9]{4,24}$/.test(config.analyticsId)) site.analyticsId = config.analyticsId;
  await fs.mkdir(dataDir, {recursive:true});
  const blocked = new Set(privateNumbers.filter(x => x > 0).flatMap(n => [String(n), Number(n).toLocaleString('vi-VN')]));
  function guard(value) {
    const s = JSON.stringify(value).replace(/(\d)[ .,  -](?=\d{3}(?:\D|$))/g,'$1');
    if (/ntn_|secret_|notionToken|giá thu|giá vốn|trả chủ|nợ chủ|ghi chú nội bộ|tên khách|customerName|ownerPayment|saleNote|\bcost\b/i.test(s) || [...blocked].some(v => v.length >= 5 && s.includes(v))) {
      throw Error('Dừng xuất web vì có dữ liệu nội bộ trong nội dung công khai');
    }
  }
  const skipped = [], files = new Set(), vcache = path.join(dataDir,'web-video');
  guard(site);
  const sorted = [...rows].sort((a,b) => b.soldAt - a.soldAt || a.code.localeCompare(b.code));
  for (const row of sorted) {
    if (row.prefs.hidden || !row.code || !row.photos.length) continue;
    if (!/^K?\d{1,9}$/.test(row.code) || codes.has(row.code)) throw Error('Mã cây không hợp lệ hoặc trùng');
    codes.add(row.code);
    const photos = [];
    for (const file of row.photos) {
      if (/[\\/:]/.test(file) || !/\.(png|jpe?g|webp)$/i.test(file)) throw Error('Tên ảnh không hợp lệ');
      const names = await prepareImage(path.join(root,row.dir,file), cache, root);
      if (!names) { skipped.push(row.code); continue; }
      files.add(names.thumb); files.add(names.src);
      photos.push({thumb:'/img/'+names.thumb, src:'/img/'+names.src});
    }
    if (!photos.length) continue;
    // 14/12 (Mít): video trong thư mục cây → mp4 720p đăng cùng web (tối đa 2 video/cây, cây đã bán thì bỏ)
    const clips = [];
    if (!row.sold) for (const file of (row.clips || []).filter(n => VIDEO.test(n) && !/[\\/:]/.test(n) && !row.prefs.excluded.includes(n)).slice(0, 2)) {
      const v = await encode(path.join(root,row.dir,file), vcache, root, {ffmpeg:config.ffmpeg});
      if (!v) continue;
      clips.push({src:'/v/'+v.video, poster:'/v/'+v.poster});
    }
    const p = publicItem(row,photos,clips);
    if (p.displayPrice != null && (!Number.isSafeInteger(p.displayPrice) || p.displayPrice < 0)) {
      throw Error('Giá web không hợp lệ cho mã ' + p.code);
    }
    // Giá bán do chủ kho quyết định. Vẫn kiểm tra các con số nội bộ trong nội dung tự do.
    const descriptions = [p.name,p.type,p.brand,p.joint,p.conditionNote,p.tip,p.size,p.material];
    if (descriptions.some(s => /(?:^|\D)(?:0|\+?84)[\s.()-]*[35789](?:[\s.()-]*\d){8}(?!\d)/.test(s))) {
      throw Error('Dừng xuất web vì có số liên hệ trong thông tin sản phẩm ' + p.code);
    }
    guard({...p,displayPrice:undefined,photos:undefined,updatedAt:undefined,videos:p.videos?.filter(v => v.driveId)});
    catalog[row.sold ? 'sold' : 'products'].push(p);
  }
  const {files:clipFiles,bytes:videoBytes,removed:omittedVideos} = await limitVideos(catalog.products, vcache, videoLimit);
  catalog.products.sort((a,b) => (a.displayPrice || Infinity) - (b.displayPrice || Infinity) || a.code.localeCompare(b.code));
  const pages = comparisonPages(comparisons, rows, catalog.products, escape);
  // Các tên WebP chứa SHA-256 của ảnh gốc. Vẫn đọc ảnh và kiểm tra trường riêng tư
  // trước khi bỏ qua việc chép ảnh, tạo trang chia sẻ và thay thư mục xem trước.
  const input = createHash('sha256').update(await hashTree(template))
    .update(await fs.readFile(path.join(__dirname,'hostinger.htaccess')))
    .update(JSON.stringify({site,catalog,pages})).digest('hex');
  const counts = {count:catalog.products.length,sold:catalog.sold.length,skipped,videoBytes,omittedVideos};
  if (input === publishedInput && !skipped.length && (counts.count || counts.sold)) {
    return {...counts,unchanged:true};
  }
  const stage = await fs.mkdtemp(path.join(dataDir,'web-stage-'));
  const dest = (...names) => path.join(stage,...names);
  try {
    await fs.cp(template,stage,{recursive:true});
    await fs.copyFile(path.join(__dirname,'hostinger.htaccess'),dest('.htaccess'));
    await fs.writeFile(dest('index.html'),homePage(await fs.readFile(dest('index.html'),'utf8'),site));
    await fs.writeFile(dest('sitemap.xml'),sitemap(catalog.products));
    await fs.writeFile(dest('robots.txt'),'User-agent: *\nAllow: /\nSitemap: '+base+'/sitemap.xml\n');
    await fs.mkdir(dest('img'));
    await fs.mkdir(dest('assets','og'));
    for (const name of files) await fs.copyFile(path.join(cache,name), dest('img',name));
    if (clipFiles.size) { await fs.mkdir(dest('v')); for (const name of clipFiles) await fs.copyFile(path.join(vcache,name), dest('v',name)); }
    for (const p of [...catalog.products,...catalog.sold]) {
      await fs.mkdir(dest('p',p.code),{recursive:true});
      await fs.writeFile(dest('p',p.code,'index.html'), productPage(p));
      await sharp(await fs.readFile(dest(p.photos[0].src))).resize(1200,630,{fit:'contain',background:'#0e0e0d'})
        .jpeg({quality:88}).toFile(dest('assets','og',p.code+'.jpg'));
    }
    await fs.writeFile(dest('catalog.json'),JSON.stringify(catalog));
    for (const {token,html} of pages) {
      await fs.mkdir(dest('so-sanh',token),{recursive:true});
      await fs.writeFile(dest('so-sanh',token,'index.html'),html);
    }
    if (pages.length) await fs.writeFile(dest('so-sanh','.htaccess'),
      '<IfModule mod_headers.c>\nHeader always set Cache-Control "private, no-store"\n</IfModule>\n');
    await fs.writeFile(dest('site.json'),JSON.stringify(site));
    const hash = await hashTree(stage);
    const old = stage+'-old';
    let previous = false;
    try { await fs.rename(target,old); previous = true; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try { await fs.rename(stage,target); }
    catch (e) { if (previous) await fs.rename(old,target); throw e; }
    // Chỉ thu hồi thư mục tạm do chính lần build này tạo.
    if (previous) await fs.rm(old,{recursive:true,force:true});
    return {dir:target,hash,input,...counts};
  } finally { await fs.rm(stage,{force:true,recursive:true}); }
}
module.exports = { build, hashTree, productPage };
