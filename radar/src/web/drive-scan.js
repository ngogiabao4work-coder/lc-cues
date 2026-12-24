'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { norm } = require('../match');
const { stripNum, folderNum, typeMismatch, rootKey, driveSnapshotMatches } = require('../drive');
const { specs, missing } = require('./validate');
const { preferences } = require('./settings');
const { webPrice } = require('./price');
const { mapLimit } = require('../parallel');

// Ổ Google Drive trả lời chậm từng thư mục, nên đọc vài thư mục cùng lúc.
const READS = 4;
async function scan(root) {
  const list = dir => fs.readdir(path.join(root, dir), {withFileTypes:true});
  const dirs = async dir => (await list(dir)).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name);
  const top = await dirs('');
  const kho = top.find(name => norm(name) === 'kho');
  const groups = [kho || '', ...top.filter(name => ['da ban','sgc'].includes(norm(name)))];
  const categories = (await mapLimit(groups, READS, async group => (await dirs(group))
    .filter(category => group || !['da ban','sgc','ky gui','ki gui'].includes(norm(category)))
    .map(category => ({group, category, base:path.posix.join(group, category)})))).flat();
  const found = (await mapLimit(categories, READS, async ({group, category, base}) => {
    const sold = norm(group) === 'da ban', consigned = norm(group) === 'sgc';
    const type = category.replace(/^\d+\s*[.)-]\s*/, '');
    const children = await dirs(base);
    if (consigned) children.push(''); // SGC cho phép đặt ảnh trực tiếp trong thư mục con.
    return children.map(child => ({dir:child ? path.posix.join(base, child) : base, name:child || category,
      type:child ? type : '', sold, consigned, direct:!child}));
  })).flat();
  const folders = await mapLimit(found, READS, async ({direct, ...folder}) => {
    const files = (await list(folder.dir)).filter(e => e.isFile()).map(e => e.name)
      .sort((a,b) => a.localeCompare(b, 'en', {numeric:true}));
    const photos = files.filter(n => /\.(jpe?g|png|webp)$/i.test(n));
    const videos = files.filter(n => /\.(mp4|mov|m4v|webm)$/i.test(n));
    return !direct || photos.length ? {...folder, photos, videos} : null;
  });
  return folders.filter(Boolean);
}

function matchFolders(items, folders, links) {
  const used = new Set(), matches = new Map(), byDir = new Map(folders.map(f => [f.dir,f]));
  function assign(item, folder) {
    if (folder) used.add(folder.dir);
    matches.set(item.id,folder);
  }
  for (const it of items) {
    const link = links.get(it.id);
    if (link?.manual && (!link.dir || byDir.has(link.dir))) assign(it, byDir.get(link.dir));
  }
  // Ưu tiên STT trước tên, không dùng ảnh của món khác chỉ vì tên gần giống.
  for (const it of items) {
    if (matches.has(it.id) || !it.stt) continue;
    const found = folders.filter(f => {
      const id = folderNum(f.name);
      return !f.consigned && !used.has(f.dir) && id && !id.k && id.n === it.stt;
    });
    if (found.length) assign(it,found.find(f => f.sold) || found[0]);
  }
  for (const it of items) {
    if (matches.has(it.id)) continue;
    const link = links.get(it.id), saved = byDir.get(link?.dir);
    const possible = f => {
      const id = folderNum(f.name);
      return !id || id.k || !it.stt || id.n === it.stt;
    };
    const exact = folders.filter(f => !f.consigned && !used.has(f.dir) && possible(f) && norm(stripNum(f.name)) === norm(it.name));
    if (exact.length === 1) assign(it, exact[0]);
    else if (saved && possible(saved) && !used.has(saved.dir) && !link.shared && link.score >= 0.8) assign(it,saved);
  }
  return { matches, orphan: folders.filter(f => !f.sold && f.photos.length && !used.has(f.dir)) };
}

// Lần quét gần nhất đã lưu trên máy, dùng khi chưa đọc được ổ Drive.
function savedFolders(db, settings) {
  const current = db.getSettings();
  if (!driveSnapshotMatches(current) || rootKey(settings.config().driveRoot) !== rootKey(current.driveRoot)) return [];
  return db.db.prepare('SELECT dir,name,catName,photos FROM drivedirs ORDER BY dir').all().map(f => ({
    dir:f.dir, name:f.name, type:(f.catName || '').replace(/^\d+\s*[.)-]\s*/, ''), sold:norm(f.dir.split('/')[0]) === 'da ban',
    consigned:false, photos:JSON.parse(f.photos || '[]'), videos:[]
  }));
}

async function inventoryRows(db, settings, folders) {
  const { driveRoot } = settings.config();
  const sql = db.db;
  folders ??= await scan(driveRoot);
  const items = sql.prepare("SELECT id,name,price,priceWeb,status,stt,webSpec,saleDate FROM items WHERE id NOT LIKE 'trade:%' ORDER BY stt DESC").all();
  const soldIds = new Set();
  if (sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sales_order'").get()) {
    for (const order of sql.prepare('SELECT itemId FROM sales_order WHERE cancelledAt=0').iterate()) soldIds.add(order.itemId);
  }
  // Khách đã cọc cây duy nhất của dòng: vẫn cho xem trên web, ghi Đang giữ.
  const held = new Set(sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sales_lead'").get() ? sql.prepare(`SELECT l.itemId
    FROM sales_lead l JOIN items i ON i.id=l.itemId WHERE l.stage='deposit' AND i.qty<2`).all().map(r => r.itemId) : []);
  const links = new Map();
  const guarded = new Set();
  const current = db.getSettings();
  if (driveSnapshotMatches(current) && rootKey(driveRoot) === rootKey(current.driveRoot)) {
    for (const row of sql.prepare('SELECT i.* FROM itemdir i LEFT JOIN drivedirs d ON d.dir=i.dir WHERE i.manual=1 OR d.dir IS NOT NULL').all()) links.set(row.itemId,row);
    if (sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='drive_sold'").get()) {
      for (const row of sql.prepare("SELECT dir FROM drivedirs WHERE place='review'").all()) guarded.add(row.dir);
    }
  }
  for (const it of items) {
    const link = settings.get('folder:'+it.id);
    if (link?.root && rootKey(link.root) === rootKey(driveRoot)) links.set(it.id, {manual:true,dir:link.dir});
  }
  // Web có thể thấy ảnh chuyển trước lượt quét Drive. Theo đúng đường dẫn cũ,
  // giữ ảnh cho từng mã dùng chung, và chỉ tin trạng thái bán của từng mã đó.
  const present = new Set(folders.map(f=>f.dir));
  const owners = new Set();
  for (const [id,link] of links) {
    if (!link.dir) continue;
    const target = link.dir.replace(/^Kho\//,'Đã Bán/');
    if (!target.startsWith('Đã Bán/')) continue;
    if (owners.has(target) || present.has(target.replace(/^Đã Bán\//,'Kho/'))) guarded.add(target);
    owners.add(target);
    const other = link.dir === target ? target.replace(/^Đã Bán\//,'Kho/') : target;
    if (link.manual && !present.has(link.dir) && present.has(other)) links.set(id,{...link,dir:other});
  }
  const { matches, orphan } = matchFolders(items,folders,links);
  const rows = items.filter(it => ['Còn hàng','Đã bán'].includes(it.status)).map(it => {
    const f = matches.get(it.id), prefix = folderNum(f?.name);
    const code = it.stt > 0 ? String(it.stt).padStart(3,'0') : prefix?.k ? 'K'+String(prefix.n).padStart(2,'0') : '';
    const source = JSON.parse(it.webSpec || '{}');
    const data = specs({...source, type:source.type || f?.type});
    const prefs = preferences(settings.get('item:'+it.id));
    const names = f?.photos || [], ordered = [...new Set([...prefs.order.filter(n => names.includes(n)), ...names])];
    const photos = ordered.filter(n => !prefs.excluded.includes(n));
    const sold = it.status === 'Đã bán' || (f?.sold && !guarded.has(f.dir)) || soldIds.has(it.id);
    const calculated = sold ? null : webPrice(it.price);
    const displayPrice = sold ? null : it.priceWeb || calculated;
    const lack = sold ? [] : missing(data);
    if (!sold && typeMismatch(it.name, data.type)) lack.push('Loại không khớp tên');
    if (!sold && !displayPrice) lack.push('Giá');
    if (!photos.length) lack.push('Ảnh');
    if (!code) lack.push('STT');
    return { id:it.id, code, name:it.name, price:sold ? null : it.price, priceWeb:sold ? null : it.priceWeb, sold, ...(!sold && held.has(it.id) && {held:true}), specs:data, updatedAt:source.updatedAt || 0,
      soldAt:Date.parse(it.saleDate) || 0, prefs, names:ordered, photos, dir:f?.dir || '', clips:f?.videos || [],
      calculated, displayPrice, missing:lack };
  });
  // 14/12 (Mít): báo khi 2 món còn hàng lấy cùng thư mục ảnh (web sẽ hiện 2 sản phẩm giống hệt ảnh)
  const live = new Map();
  for (const r of rows) if (!r.sold && r.dir) live.set(r.dir, [...(live.get(r.dir) || []), r]);
  for (const rs of live.values()) if (rs.length > 1) for (const r of rs) r.missing.push('Ảnh dùng chung với ' + rs.filter(x => x !== r).map(x => '#' + (x.code || x.name)).join(', '));
  return { rows, orphan };
}
module.exports = { scan, matchFolders, inventoryRows, savedFolders };
