'use strict';

const { inventory } = require('./item-insights');

function names(value) {
  try {
    const files = JSON.parse(value);
    return Array.isArray(files) ? files.filter(n => typeof n === 'string' && n) : [];
  } catch { return []; }
}

// Đọc ảnh đã được lập chỉ mục. Mở Kho không khởi động quét Drive hay Notion.
function overview(x, folders = new Map(), now = Date.now()) {
  x.exec('CREATE TABLE IF NOT EXISTS stock_shared (dir TEXT PRIMARY KEY, members TEXT NOT NULL)');
  const links = new Map();
  const jobs = new Map();
  const shared = new Map();
  const approved = new Map(x.prepare('SELECT * FROM stock_shared').all().map(s => [s.dir, s.members]));
  const own = x.prepare(`SELECT i.id, i.status, m.dir, d.place, d.photos
    FROM items i LEFT JOIN itemdir m ON m.itemId=i.id LEFT JOIN drivedirs d ON d.dir=m.dir`);
  for (const item of own.iterate()) {
    links.set('i:' + item.id, { ...item, photos: names(item.photos) });
  }
  const kgKeys = new Map();
  for (const k of x.prepare('SELECT id,dir,job FROM kg_item').iterate()) {
    const key = 'k:' + k.id;
    const folder = folders.get(k.dir);
    links.set(key, { dir: k.dir, place: folder ? 'kg' : '', photos: folder?.photos || [] });
    if (k.job) kgKeys.set(k.job, key);
  }
  for (const j of x.prepare(`SELECT id,title,itemId,kind,images,active,srcDir FROM pjob WHERE archivedAt=0`).iterate()) {
    const key = j.kind === 'kygui' ? kgKeys.get(j.id) || 'j:' + j.id : 'i:' + j.itemId;
    if (j.kind === 'tong') continue;
    if (!jobs.has(key)) jobs.set(key, []);
    jobs.get(key).push({id:j.id, title:j.title, active:!!j.active, cover:names(j.images)[0]});
    if (!links.has(key) && j.srcDir) {
      const folder = folders.get(j.srcDir);
      links.set(key, {dir:j.srcDir, place:folder ? 'kg' : '', photos:folder?.photos || []});
    }
  }
  const items = inventory(x, now).filter(r => r.kind !== 'bundle');
  for (const r of items) {
    const dir = links.get(r.key)?.dir;
    if (!dir) continue;
    if (!shared.has(dir)) shared.set(dir, []);
    shared.get(dir).push(r.key);
  }
  const codes = new Map(items.map(r => [r.key, r.key.startsWith('k:') ? 'KG' + r.key.slice(2).padStart(3,'0') : r.code || r.name]));
  return items.map(r => {
    const folder = links.get(r.key) || {};
    const dir = folder.dir || '';
    const files = folder.photos || [];
    const posts = jobs.get(r.key) || [];
    const withImage = posts.find(p => p.cover);
    const cover = files.length ? '/drive-photo?' + new URLSearchParams({dir, f:files[0]})
      : withImage ? '/media/' + withImage.id + '/' + encodeURIComponent(withImage.cover) : '';
    const members = (shared.get(dir) || []).slice().sort();
    const signature = members.length > 1 ? JSON.stringify(members) : '';
    const confirmed = !!signature && signature === approved.get(dir);
    const alerts = [];
    if (signature && !confirmed) alerts.push('Trùng thư mục ảnh');
    if (folder.status === 'Còn hàng' && r.state === 'sold') alerts.push('Kho còn hàng, đã ghi bán hoặc chuyển ảnh');
    if (folder.place === 'kho' && r.state === 'sold') alerts.push('Ảnh còn trong Kho');
    if (['sold','returned','other'].includes(r.state) && posts.some(p => p.active)) alerts.push('Cần kiểm tra bài đang bật');
    if (r.state === 'available') {
      if (!r.price) alerts.push('Thiếu giá');
      if (!dir) alerts.push('Chưa nối ảnh');
      else if (!folder.place) alerts.push('Chưa thấy thư mục trong lần quét');
      else if (!files.length) alerts.push('Thiếu ảnh Drive');
    }
    return { key:r.key, code:codes.get(r.key), kind:r.kind, state:r.state, name:r.name, price:r.price,
      age:r.age, job:r.job, dir, photos:files.length, cover, alerts, confirmed, signature,
      shared:members.filter(id => id !== r.key).map(id => codes.get(id)),
      jobs:posts.map(({id,title,active}) => ({id,title,active})) };
  });
}

function confirmShare(x, folders, data) {
  const row = overview(x,folders).find(r => r.key === data?.key);
  if (!row?.signature || row.signature !== data.signature || row.dir !== data.dir ||
      typeof data.confirmed !== 'boolean') {
    throw Object.assign(new Error('Liên kết vừa đổi. Làm mới Kho trước khi xác nhận.'), {http:409});
  }
  if (data.confirmed) x.prepare('INSERT OR REPLACE INTO stock_shared VALUES(?,?)').run(row.dir,row.signature);
  else x.prepare('DELETE FROM stock_shared WHERE dir=?').run(row.dir);
  return {ok:true};
}

// Chỉ trả vốn khi người dùng yêu cầu hiển thị trong bảng Giá.
function margins(x, rows) {
  const owned = new Map(x.prepare("SELECT id,cost FROM items WHERE status='Còn hàng'").all()
    .map(r => ['i:'+r.id,{id:r.id, cost:r.cost}]));
  for (const r of x.prepare("SELECT id,job,due FROM kg_item WHERE state='open' AND job IS NOT NULL").iterate()) {
    owned.set('k:'+r.id,{id:'kg:'+r.job,cost:r.due,kg:true});
  }
  const details = [];
  for (const r of rows) {
    const item = owned.get(r.key);
    if (!item || !['available','held'].includes(r.state)) continue;
    details.push({id:item.id, kg:!!item.kg, cost:item.cost>0?item.cost:null, age:r.age, buyers:r.buyers});
  }
  return details;
}

module.exports = {overview,confirmShare,margins};
