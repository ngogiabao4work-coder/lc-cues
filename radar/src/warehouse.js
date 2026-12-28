'use strict';
const { categoryOf } = require('./item-prices');
const { label } = require('./consign');
const { inventoryRows, savedFolders } = require('./web/drive-scan');
const { glance, recorded, withheld, compare } = require('./web/imprint');
const { Settings, preferences } = require('./web/settings');
const { specs } = require('./web/validate');

const NO_WEB = {state:'none', live:null, next:null, why:''};
const noPosts = () => ({active:0, jobs:[], groups:0, lastAt:0});
function members(job) {
  try {
    const list = JSON.parse(job.members || '[]');
    return Array.isArray(list) ? [...new Set(list.map(m => m?.itemId).filter(Boolean).map(String))] : [];
  } catch { return []; }
}

// Bài của mọi món trong ba câu đọc, không hỏi lại từng món.
function posts(sql, selling) {
  const ups = new Map(sql.prepare(`SELECT postId,MAX(t) at FROM pact
    WHERE kind='up' AND confirmedAt>0 AND postId>0 GROUP BY postId`).all().map(r => [r.postId,r.at]));
  const sent = new Map();
  for (const p of sql.prepare("SELECT id,jobId,itemId,gid,postedAt FROM ppost WHERE status='ok' AND link!=''").iterate()) {
    if (!sent.has(p.jobId)) sent.set(p.jobId,[]);
    sent.get(p.jobId).push(p);
  }
  const found = new Map();
  for (const job of sql.prepare(`SELECT id,title,itemId,kind,acc,active,members FROM pjob
      WHERE archivedAt=0 AND COALESCE(status,'')!='daban' ORDER BY active DESC,updatedAt DESC,id DESC`).iterate()) {
    const bundle = job.kind === 'tong', consigned = job.kind === 'kygui';
    const ids = bundle ? members(job) : consigned ? ['kg:'+job.id] : job.itemId ? [job.itemId] : [];
    // Bài còn bật nhưng có món đã hết hoặc giữ cọc thì app không đăng, nên không tính là đang đăng.
    const blocked = ids.some(id => !selling.has(id));
    for (const id of ids) {
      if (!found.has(id)) found.set(id,{...noPosts(), groups:new Set()});
      const entry = found.get(id);
      entry.jobs.push({id:job.id, title:consigned ? label(job.title || '').name : job.title || '', kind:job.kind || '',
        acc:job.acc || '', active:!!job.active, ...(blocked && {blocked})});
      if (job.active && !blocked) entry.active++;
      for (const p of sent.get(job.id) || []) {
        // Bài đơn từng gắn món khác: chỉ nhận các lượt đăng của đúng món này.
        if (!bundle && !consigned && p.itemId && p.itemId !== id) continue;
        entry.groups.add(p.gid);
        entry.lastAt = Math.max(entry.lastAt,p.postedAt || 0,ups.get(p.id) || 0);
      }
    }
  }
  for (const entry of found.values()) entry.groups = entry.groups.size;
  return found;
}

// Cây nhận đổi chỉ lưu trên máy, có giá và bài đăng nhưng không lên web.
function traded(sql, folders) {
  const byDir = new Map(folders.map(f => [f.dir,f]));
  return sql.prepare(`SELECT i.id,i.name,i.price,i.priceWeb,i.stt,i.webSpec,m.dir FROM items i LEFT JOIN itemdir m ON m.itemId=i.id
    WHERE i.id LIKE 'trade:%' AND i.status='Còn hàng'
      AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0) ORDER BY i.name`).all().map(r => {
    const folder = byDir.get(r.dir), photos = folder?.photos || [], source = JSON.parse(r.webSpec || '{}');
    return {id:r.id, trade:true, code:r.stt ? String(r.stt).padStart(3,'0') : '', name:r.name, price:r.price, priceWeb:r.priceWeb,
      sold:false, specs:specs(source), updatedAt:source.updatedAt || 0, prefs:preferences(), names:photos, photos,
      dir:folder?.dir || '', clips:[], calculated:null, displayPrice:null, missing:r.price ? [] : ['Giá']};
  });
}

// Kho nối giá, web và bài đăng của từng món. Chỉ đọc máy này, không gọi Notion hay Facebook.
// Cỡ và giờ sửa của ảnh đọc ở nền, web.checking báo còn đang đọc để giao diện tải lại sau vài giây.
async function warehouse({db, settings, prices, marks, comparisons, busy, connected}) {
  const sql = db.db, folders = savedFolders(db,settings), {driveRoot} = settings.config();
  let list, current = null, checking = false, error = '';
  try {
    list = (await inventoryRows(db,settings)).rows;
    // Ổ Drive chưa tải xong có thể trả về thư mục rỗng thay vì báo lỗi.
    if (!list.some(r => r.photos.length) && Object.keys(recorded(settings) || {}).length) error = 'Không thấy ảnh nào trong thư mục gậy.';
  } catch { error = 'Không đọc được thư mục ảnh.'; }
  // Chưa có lần đăng để so thì khỏi đọc tệp.
  if (!error) ({items:current, checking} = recorded(settings) ? glance(list,driveRoot,marks) : {items:{}, checking:false});
  if (error) {
    error += ' Kiểm tra Google Drive và đường dẫn ở Quản trị web → Thư mục ảnh.';
    list = (await inventoryRows(db,settings,folders)).rows;
    for (const r of list) r.missing = r.missing.filter(m => !['Ảnh','STT','Loại'].includes(m));
  }

  // Từ đây đọc SQLite liền một mạch nên dấu lần đăng và bài đăng cùng một thời điểm.
  const working = busy(), config = settings.config(), log = settings.get('log',[])[0];
  const unsure = !settings.get('uploadPending') ? '' : working ? 'Đang đăng web' : 'Chưa xác nhận lần đăng gần nhất';
  const web = compare(list,recorded(settings),current,unsure,withheld(settings));
  if (!error && web.duplicates.length) error = 'Trùng mã #'+web.duplicates.join(', #')+'. Các cây này chưa lên web, sửa STT trên Notion.';
  if (!error && !working) error = log?.error ? log.message : unsure;

  const priced = new Map(prices.list().map(r => [r.id,r]));
  const jobs = posts(sql,priced);
  const held = new Set(sql.prepare("SELECT itemId FROM sales_lead WHERE stage='deposit' AND itemId!=''").all().map(r => r.itemId));
  const extra = sql.prepare('SELECT priceUp,qty FROM items WHERE id=?');
  const own = [...list.filter(r => !r.sold), ...traded(sql,folders).filter(r => priced.has(r.id) || held.has(r.id))];
  const rows = own.map(r => {
    const more = extra.get(r.id), price = priced.get(r.id); // Món giữ cọc trong dữ liệu cũ không có trong bảng giá.
    return {...r, kg:false, category:price?.category || categoryOf(r.name,r.specs), at:price?.at || 0,
      priceUp:price ? price.up : more?.priceUp || null, ...(held.has(r.id) && !(more?.qty>1) && {held:true}), ...(more?.qty>1 && {qty:more.qty}),
      web:web.states.get(r.id) || NO_WEB, posts:jobs.get(r.id) || noPosts()};
  });
  for (const r of priced.values()) {
    if (r.kg) rows.push({id:r.id, kg:true, code:r.code, name:label(r.name || '').name, category:r.category, at:r.at,
      price:r.dang, priceUp:r.up, cover:r.cover, missing:[], photos:[], specs:{type:r.type},
      web:NO_WEB, posts:jobs.get(r.id) || noPosts()});
  }
  return {rows, web:{connected, busy:working, auto:config.auto, publishedAt:settings.get('published')?.at || 0,
    pending:web.pending, counts:web.counts, gone:web.gone, checking, error}, comparisons, featured:config.site.showcase.codes};
}

// Ảnh nhỏ của Bảng giá: cùng thư mục và cùng cách chọn bìa với lưới Kho, bỏ ảnh đã ẩn. Dùng lần quét đã lưu.
async function smallCovers(db) {
  const settings = new Settings(db), folders = savedFolders(db,settings), covers = new Map();
  for (const r of [...(await inventoryRows(db,settings,folders)).rows,...traded(db.db,folders)]) {
    const file = r.photos.includes(r.prefs.gridCover) ? r.prefs.gridCover : r.photos[0];
    if (file) covers.set(r.id,'/drive-thumb?w=160&dir='+encodeURIComponent(r.dir)+'&f='+encodeURIComponent(file));
  }
  return covers;
}

// Ẩn hoặc hiện nhiều món trong một lượt. Dùng lần quét đã lưu nên không cần chờ Drive.
async function visibility({db, settings}, {ids, hidden} = {}) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || typeof hidden !== 'boolean') throw Error('Chọn món cần ẩn hoặc hiện trên web.');
  const rows = new Map((await inventoryRows(db,settings,savedFolders(db,settings))).rows.map(r => [r.id,r]));
  const done = [], failed = [];
  for (const id of new Set(ids.map(String))) {
    try {
      if (id.startsWith('kg:')) throw Error('Món ký gửi không lên web');
      if (id.startsWith('trade:')) throw Error('Cây nhận đổi không lên web');
      if (!rows.has(id)) throw Error('Món không còn trong Kho');
      if (rows.get(id).sold) throw Error('Món đã bán');
      settings.set('item:'+id,{...settings.get('item:'+id,{}),hidden});
      done.push(id);
    } catch (e) { failed.push({id,error:e.message}); }
  }
  return {done,failed};
}
module.exports = { warehouse, smallCovers, visibility };
