'use strict';
/* v3.7 – THƯ MỤC ẢNH (Google Drive đồng bộ về máy) ↔ KHO NOTION
   Gốc: G:\My Drive\Long\03_Gay-co  →  Kho/<loại>/<tên món>/ảnh…   và   Đã Bán/<loại>/<tên món>/…
   - Khi tự ghi bán, thư mục dùng chung chờ xác nhận từng mã trong Kho hàng.
   - Mỗi món Notion được nối với 1 thư mục (tự dò theo tên, em sửa tay thì app nhớ).
   - Chỉ đọc tên file, không mở / sửa / xoá gì trong Drive.
   - v4.3.14: món MỚI thêm trên Notion (chưa có thư mục) → app TẠO thư mục Kho/<loại>/<tên món> rồi nối luôn. Không bao giờ xoá / đổi tên thư mục. */
const fs = require('fs');
const path = require('path');
const M = require('./match');
const { Worker } = require('node:worker_threads');

function readFolders(root) {
  return new Promise((resolve, reject) => {
    const reader = new Worker(path.join(__dirname, 'drive-reader.js'), { workerData: root });
    let result, failure;
    reader.once('message', folders => { result = folders; });
    reader.once('error', error => { failure = error; });
    reader.once('exit', code => {
      if (failure) reject(failure);
      else if (code || !Array.isArray(result)) reject(new Error('Lượt đọc Drive kết thúc trước khi có kết quả'));
      else resolve(result);
    });
  });
}

const ROOTS = { kho: 'Kho', ban: 'Đã Bán' };
const PHOTO = /\.(jpe?g|png|webp)$/i, HEIC = /\.hei[cf]$/i;
const CAT = { ngon: 'Ngọn', chuoi: 'Chuôi', pha: 'Phá', nhay: 'Nhảy', 'pha nhay': 'Phá nhảy', bao: 'Bao', 'nguyen bo': 'Nguyên bộ', 'linh tinh': 'Linh tinh' };
const CAT_ORDER = ['ngon', 'chuoi', 'pha', 'nhay', 'pha nhay', 'bao', 'nguyen bo'];   // v4.3.17: thứ tự thư mục loại "1. Ngọn" … "7. Nguyên bộ"
// v4.3.17: số thứ tự ở đầu tên thư mục món: "087 Phá …" (STT Notion) / "K03 Chuôi …" (ký gửi)
const NUM = /^\s*(K?)(\d{1,4})\s+(?=\S)/i;
const folderNum = name => { const m = String(name || '').match(NUM); return m ? { k: !!m[1], n: Number(m[2]) } : null; };
const stripNum = name => String(name || '').replace(NUM, '');
const pad3 = n => String(n).padStart(3, '0');
// chữ không giúp phân biệt món (loại hàng, tình trạng chung chung)
const STOP = new Set(['ngon', 'chuoi', 'pha', 'nhay', 'bao', 'new', 'moi', 'cu', 'dep', 'keng', 'ren', 'the', 'va', 'kem', 'di', 'voi']);

const catKey = name => { const n = M.norm(String(name).replace(/^\s*\d+\s*[.)-]\s*/, '')).trim(); return Object.keys(CAT).find(k => k === n) || n; };
const toks = s => M.norm(s).replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(t => t && !STOP.has(t));
// loại hàng theo CHỮ ĐẦU tên (vd "Peri PS05 – ngọn P20S" không phải ngọn)
const typeLead = s => { const n = M.norm(s).trim(); if (/^pha nhay/.test(n)) return ['pha', 'nhay']; if (/^ngon pha/.test(n)) return ['ngon', 'pha'];
  const w = n.split(/[^a-z]+/)[0]; return ['ngon', 'chuoi', 'pha', 'nhay', 'bao'].includes(w) ? [w] : []; };
const exactKey = s => M.norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
/* v4.3.17: loại của món theo tên (Long chốt 11/12): ngọn phá / chuôi phá → Phá; "Nguyên bộ …" → Nguyên bộ; tên hãng phá (The Crack, BK…) → Phá */
function catOf(name) {
  const n = exactKey(name);
  if (/^(nguyen bo|tron bo|bo can|full bo)\b/.test(n)) return 'nguyen bo';
  if (/^pha nhay\b/.test(n)) return 'pha nhay';
  const lead = n.split(' ')[0];
  if (['ngon', 'chuoi'].includes(lead) && /\bpha\b/.test(n.slice(lead.length))) return 'pha';
  if (['ngon', 'chuoi', 'pha', 'nhay', 'bao'].includes(lead)) return lead;
  if (/\b(crack|bkr|bk ?\d|break)\b/.test(n)) return 'pha';
  if (/\bjump\b/.test(n)) return 'nhay';
  return '';
}

function listDir(p) { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return null; } }

function photoNames(files) {
  const photos = files.filter(f => PHOTO.test(f)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const stem = name => name.replace(/\.[^.]+$/, '').toLowerCase();
  const available = new Set(photos.map(stem));
  return { photos, heic: files.filter(f => HEIC.test(f) && !available.has(stem(f))).length };
}

/* Quét: trả về danh sách thư mục món { dir (đường dẫn tương đối, dùng làm khoá), name, cat, where, photos[], heic, videos, mtime } */
function scan(root) {
  if (!root) throw new Error('Chưa đặt thư mục ảnh gậy (Cài đặt → Thư mục ảnh gậy)');
  const top = listDir(root); if (!top) throw new Error('Không mở được thư mục ' + root + ' – Google Drive đã chạy và đồng bộ chưa?');
  if (!top.some(entry => entry.isDirectory() && Object.values(ROOTS).includes(entry.name))) {
    throw new Error('Thư mục đã chọn chưa có Kho hoặc Đã Bán');
  }
  const read = dir => {
    const entries = listDir(dir);
    if (!entries) throw new Error('Drive chưa đọc được thư mục ' + path.basename(dir));
    return entries;
  };
  const out = [];
  const hasStock = top.some(entry => entry.isDirectory() && entry.name === ROOTS.kho);
  const hasSold = top.some(entry => entry.isDirectory() && entry.name === ROOTS.ban);
  for (const [where, sub] of Object.entries(ROOTS)) {
    if (!top.some(entry => entry.isDirectory() && entry.name === sub)) continue;
    const base = path.join(root, sub); const cats = read(base);
    for (const c of cats) {
      if (!c.isDirectory()) continue;
      const cdir = path.join(base, c.name); const items = read(cdir);
      for (const it of items) {
        if (!it.isDirectory()) continue;
        const idir = path.join(cdir, it.name); const files = read(idir).filter(f => f.isFile()).map(f => f.name);
        const { photos, heic } = photoNames(files);
        let mtime = 0; try { mtime = fs.statSync(idir).mtimeMs; } catch { }
        out.push({ dir: [sub, c.name, it.name].join('/'), name: it.name, cat: catKey(c.name), catName: c.name, where, photos, heic,
          ...(!hasStock && {stockRootMissing:true}),
          ...(!hasSold && {soldRootMissing:true}),
          videos: files.filter(f => /\.(mov|mp4|m4v)$/i.test(f)).length, mtime });
      }
    }
  }
  return out;
}

/* Điểm giống nhau giữa tên món Notion và tên thư mục: 0..1 */
function score(itemName, f, stt = 0) {
  const fn = folderNum(f.name);
  if (stt && fn && !fn.k && fn.n === stt) return 1;   // v4.3.17: cùng STT Notion → chắc chắn là món này
  if (fn && !fn.k && stt && fn.n !== stt) return 0;    // thư mục đã mang STT của món khác
  const fname = stripNum(f.name);
  if (exactKey(itemName) === exactKey(fname)) return 1;
  const a = toks(itemName), b = toks(fname); if (!a.length || !b.length) return 0;
  // loại hàng phải hợp (bao không khớp chuôi…)
  const ty = typeLead(itemName); const fc = f.cat.split(' ');
  if (ty.length && f.cat && CAT[f.cat] && !ty.some(t => fc.includes(t))) return 0;
  const A = new Set(a), B = new Set(b); let hit = 0, strong = 0;
  for (const t of A) if (B.has(t)) { hit++; if (/\d/.test(t) || t.length >= 3) strong++; }
  if (!strong) return 0;
  const s = hit / Math.min(A.size, B.size), dice = 2 * hit / (A.size + B.size);
  return Math.min(0.99, Math.round((0.5 * s + 0.5 * dice) * 100) / 100);   // trùng tên y hệt mới được 1
}

const placeless = dir => dir.split('/').slice(1).join('/');
/* Nối món ↔ thư mục. manual: Map(itemId → dir | '') em đã chọn tay ('' = món này không có thư mục).
   Ưu tiên: tay → thư mục mang đúng STT. Chỉ giống tên thì không tự nối, để em chọn, vì hai cây trùng tên sẽ lấy nhầm ảnh của nhau.
   previous: Map(itemId → dir) app đã tự nối theo tên từ trước thì giữ, khi thư mục vẫn tên đó. */
function link(items, folders, manual = new Map(), previous = new Map()) {
  const res = new Map(), used = new Map();
  const byDir = new Map(folders.map(f => [f.dir, f]));
  for (const it of items) if (manual.has(it.id)) { const d = manual.get(it.id); const f = d && byDir.get(d); res.set(it.id, { dir: f ? f.dir : '', score: f ? 1 : 0, manual: true, lost: !!d && !f }); if (f) used.set(f.dir, (used.get(f.dir) || 0) + 1); }
  const rest = items.filter(it => !res.has(it.id));
  const pairs = [];
  for (const it of rest) for (const f of folders) {
    const n = folderNum(f.name), own = !!it.stt && !!n && !n.k && n.n === it.stt, before = previous.get(it.id);
    if (!own && !(before && placeless(before) === placeless(f.dir))) continue;
    const s = score(it.name, f, it.stt || 0);
    if (s >= 0.6) pairs.push({ it, f, s: s + (f.where === (it.status === 'Đã bán' ? 'ban' : 'kho') ? 0.001 : 0) });
  }
  pairs.sort((x, y) => y.s - x.s);
  for (const p of pairs) { if (res.has(p.it.id) || used.has(p.f.dir)) continue; res.set(p.it.id, { dir: p.f.dir, score: Math.min(1, p.s), manual: false }); used.set(p.f.dir, 1); }
  for (const p of pairs) { if (res.has(p.it.id) || p.s < 0.7) continue; res.set(p.it.id, { dir: p.f.dir, score: Math.min(1, p.s), manual: false, shared: true }); used.set(p.f.dir, (used.get(p.f.dir) || 0) + 1); }
  for (const it of items) if (!res.has(it.id)) res.set(it.id, { dir: '', score: 0, manual: false });
  return res;
}

// Thư mục chưa mang số, chưa nối món nào mà tên giống món này nhất. Chỉ để gợi ý.
function similar(it, folders, used) {
  let best = null, top = 0.6;
  for (const f of folders) {
    if (f.where !== 'kho' || used.has(f.dir) || folderNum(f.name)) continue;
    const s = score(it.name, f, it.stt || 0);
    if (s >= top && (!best || s > top)) { best = f; top = s; }
  }
  return best;
}

/* Tổng hợp cho giao diện + cảnh báo lệch. Tin thư mục: món ở "Đã Bán" = đã bán dù Notion chưa sửa */
// Kiểm tra nhất quán, không tự ghi đè loại hàng của Kho.
function typeMismatch(name, type) {
  const lead = typeLead(name);
  if (!lead.length || !type) return false;
  const key = catKey(type).replace(/[^a-z]+/g,' ').trim();
  if (!key) return false;
  return ![...lead,catOf(name)].some(part => key === part || key.startsWith(part+' ') || key.endsWith(' '+part));
}
function report(items, folders, links) {
  const byDir = new Map(folders.map(f => [f.dir, f]));
  const allUsed = new Set([...links.values()].map(l => l.dir).filter(Boolean));
  const usedDirs = new Set(); const warns = []; const rows = [];
  // thư mục dùng chung với một món còn hàng (vd "Peri PS05 (1) + (2)") → không báo "chuyển sang Đã Bán"
  const sharedLive = new Set(items.filter(it => it.status !== 'Đã bán').map(it => (links.get(it.id) || {}).dir).filter(Boolean));
  for (const it of items) {
    const l = links.get(it.id) || { dir: '' }; const f = l.dir ? byDir.get(l.dir) : null; if (f) usedDirs.add(f.dir);
    const nSold = it.status === 'Đã bán';
    const sold = nSold || (f && f.where === 'ban');
    rows.push({ id: it.id, stt: it.stt, name: String(it.name || '').trim(), status: it.status, price: it.price, cost: it.cost, url: it.url,
      dir: f ? f.dir : '', where: f ? f.where : '', photos: f ? f.photos : [], heic: f ? f.heic : 0, videos: f ? f.videos : 0,
      score: l.score || 0, manual: !!l.manual, shared: !!l.shared, sold });
    const nm = String(it.name || '').trim();
    let type;
    try { type = JSON.parse(it.webSpec || '{}')?.type; } catch { /* lỗi dữ liệu được báo khi đồng bộ */ }
    if (!sold && typeMismatch(nm, type)) warns.push({kind:'type',itemId:it.id,text:'Loại không khớp tên · ' + nm + ' (' + type + ')'});
    if (!nSold && f && f.where === 'ban') warns.push({ kind: 'notion', itemId: it.id, dir: f.dir, text: `"${nm}": thư mục đã ở Đã Bán nhưng Notion vẫn "Còn hàng" → app ngừng đăng, em sửa Notion thành Đã bán` });
    if (nSold && f && f.where === 'kho' && !sharedLive.has(f.dir)) warns.push({ kind: 'move', itemId: it.id, dir: f.dir, text: `"${nm}": Notion ghi Đã bán nhưng thư mục còn trong Kho → chuyển thư mục sang Đã Bán (nếu chưa bán thì sửa Notion)` });
    if (!nSold && !f && !l.manual) {
      const guess = similar(it, folders, allUsed);
      warns.push({ kind: 'nodir', itemId: it.id, ...(guess && { suggest: guess.dir }), text: guess ? `"${nm}": thư mục "${guess.name}" (${guess.catName}) tên giống món này, xem ảnh rồi nối nếu đúng`
        : `"${nm}": chưa tìm thấy thư mục ảnh → bấm "Chọn thư mục" hoặc tạo thư mục trong Kho` });
    }
    if (!nSold && f && f.where === 'kho' && !f.photos.length) warns.push({ kind: 'nophoto', itemId: it.id, dir: f.dir, text: `"${nm}": thư mục chưa có ảnh JPG${f.heic ? ` (có ${f.heic} ảnh HEIC – xuất sang JPG giúp chị)` : ' (hoặc Drive chưa tải ảnh về máy)'}` });
    if (l.lost) warns.push({ kind: 'lost', itemId: it.id, text: `"${nm}": thư mục em chọn trước đây không còn (đổi tên / chuyển?) → chọn lại` });
  }
  // 14/12 (Mít): 2 món CÒN HÀNG cùng 1 thư mục → bài đăng và web hiện cùng bộ ảnh cho 2 món khác giá
  const liveByDir = new Map();
  for (const r of rows) if (!r.sold && r.dir) liveByDir.set(r.dir, [...(liveByDir.get(r.dir) || []), r]);
  for (const [dir, rs] of liveByDir) if (rs.length > 1) warns.push({ kind: 'sharedlive', itemId: rs[0].id, dir, text: `${rs.map(r => `"${r.name}"`).join(' và ')} cùng còn hàng nhưng dùng chung thư mục "${dir.split('/').pop()}" → web và bài đăng hiện cùng ảnh. Tách ảnh ra thư mục riêng, hoặc xoá món nhập trùng (Chờ lên bài → Xoá món → Nhập nhầm / trùng)` });
  const orphans = folders.filter(f => f.where === 'kho' && !usedDirs.has(f.dir));
  for (const f of orphans) warns.push({ kind: 'orphan', dir: f.dir, text: `Thư mục "${f.name}" (${f.catName}) trong Kho chưa có món nào trên Notion → thêm vào Notion` });
  return { rows, warns, orphans };
}

/* đường dẫn file ảnh thật, chặn thoát ra ngoài thư mục gốc */
function photoPath(root, dir, file) {
  const p = path.resolve(root, ...String(dir).split('/'), path.basename(String(file)));
  const r = path.resolve(root); if (!p.startsWith(r + path.sep) || !PHOTO.test(p)) throw new Error('Đường dẫn ảnh không hợp lệ');
  return p;
}

async function realInside(root, target) {
  const real = await fs.promises.realpath(target);
  const rel = path.relative(root, real);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw Object.assign(new Error('Đường dẫn ảnh nằm ngoài thư mục Drive.'), { http: 404 });
  }
  return real;
}

async function drivePhotoFile(root, dir, file) {
  if (!root || !PHOTO.test(file) || /[\\/:]/.test(file)) return null;
  try {
    const real = await realInside(await fs.promises.realpath(root), photoPath(root, dir, file));
    return PHOTO.test(real) && (await fs.promises.stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/* Đọc đúng thư mục đã nối để thấy cả ảnh vừa đồng bộ, kể cả trước lần quét kho tiếp theo. */
async function postFolderPhotos(root, dir) {
  const result = { dir, photos: [], heic: 0 };
  if (!dir) return { ...result, state: 'unlinked' };
  const base = root && await fs.promises.realpath(root).catch(() => '');
  if (!base) return { ...result, state: 'offline' };
  try {
    const folder = await realInside(base, path.resolve(base, ...dir.split('/')));
    const entries = await fs.promises.readdir(folder, { withFileTypes: true });
    const names = entries.filter(f => f.isFile()).map(f => f.name);
    return { dir, ...photoNames(names), state: 'ready' };
  } catch (error) {
    return { ...result, state: ['ENOENT', 'ENOTDIR'].includes(error.code) ? 'missing' : 'unreadable' };
  }
}

/* v4.3.15: hàng KÝ GỬI (bán giùm) – thư mục SGC/<loại>/<món>/ảnh. Thư mục loại có ảnh nằm thẳng bên trong cũng tính là 1 món. Chỉ đọc. */
const CONSIGN = 'SGC';
function scanConsign(root) {
  if (!root) return [];
  const base = path.join(root, CONSIGN), cats = listDir(base); if (!cats) return [];
  const out = [];
  const photosIn = dir => (listDir(dir) || []).filter(f => f.isFile() && PHOTO.test(f.name)).map(f => f.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  for (const c of cats) {
    if (!c.isDirectory()) continue;
    const cdir = path.join(base, c.name), own = photosIn(cdir);
    if (own.length) out.push({ dir: [CONSIGN, c.name].join('/'), name: c.name, catName: c.name, photos: own, loose: true });
    for (const it of listDir(cdir) || []) {
      if (!it.isDirectory()) continue;
      out.push({ dir: [CONSIGN, c.name, it.name].join('/'), name: it.name, catName: c.name, photos: photosIn(path.join(cdir, it.name)), loose: false });
    }
  }
  return out;
}

/* tên thư mục hợp lệ trên Windows / Drive */
const safeName = n => String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 100);
const AUTO_SETTLE = 3 * 60e3;   // tên món phải đứng yên 3 phút (đang gõ dở trên Notion thì chưa tạo)

function rootKey(root) {
  if (typeof root !== 'string' || !root.trim()) return '';
  const absolute = path.resolve(root.trim());
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function driveSnapshotMatches(settings) {
  return settings.driveSnapshotRoot === undefined || settings.driveSnapshotRoot === rootKey(settings.driveRoot);
}

/* Lưu kết quả quét + nối tay vào DB của app */
class DriveLink {
  constructor(db) {
    this.db = db; const x = this.x = db.db;
    x.exec(`CREATE TABLE IF NOT EXISTS drivedirs (dir TEXT PRIMARY KEY, name TEXT, cat TEXT, catName TEXT, place TEXT, photos TEXT DEFAULT '[]', heic INTEGER DEFAULT 0, videos INTEGER DEFAULT 0, mtime INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS itemdir (itemId TEXT PRIMARY KEY, dir TEXT DEFAULT '', manual INTEGER DEFAULT 0, score REAL DEFAULT 0, shared INTEGER DEFAULT 0, t INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS itemdir_dir ON itemdir(dir);
      CREATE TABLE IF NOT EXISTS drive_manual (
        root TEXT NOT NULL, itemId TEXT NOT NULL, dir TEXT NOT NULL, t INTEGER NOT NULL,
        PRIMARY KEY(root, itemId)
      );`);
    // Bản cũ có thể đã đổi gốc nhưng quét thất bại. Chỉ nhận bộ ảnh sau khi đối chiếu.
    if (db.getSettings().driveSnapshotRoot == null && !x.prepare('SELECT 1 FROM itemdir LIMIT 1').get()) {
      db.saveSettings({driveSnapshotRoot:rootKey(this.root())});
    }
    // Khi duyệt cả kho, mỗi mã chỉ cần kiểm tra hai giá trị của Drive.
    this.snapshotSettings = x.prepare(`SELECT
      (SELECT v FROM settings WHERE k='driveRoot' AND json_valid(v)) AS selected,
      (SELECT v FROM settings WHERE k='driveSnapshotRoot' AND json_valid(v)) AS scanned`);
    this.err = ''; this.busy = false; this.scanRevision = 0;
  }
  root() { const root = this.db.getSettings().driveRoot; return typeof root === 'string' ? root.trim() : ''; }
  folders() { return this.x.prepare('SELECT * FROM drivedirs').all().map(r => ({ ...r, where: r.place, photos: JSON.parse(r.photos || '[]') })); }
  items() { return this.x.prepare('SELECT id, name, status, cost, price, url, webSpec, COALESCE(stt, 0) stt FROM items WHERE TRIM(COALESCE(name, \'\')) != \'\'').all(); }
  manual() { return new Map(this.x.prepare('SELECT itemId, dir FROM itemdir WHERE manual = 1').all().map(r => [r.itemId, r.dir])); }
  currentRoot() {
    const {selected,scanned} = this.snapshotSettings.get();
    const root = selected === null ? require('./db').DEFAULT_SETTINGS.driveRoot : JSON.parse(selected);
    return JSON.parse(scanned) === rootKey(root);
  }
  requireCurrentRoot() {
    if (!this.currentRoot()) throw Error('Đã đổi thư mục gốc. Quét lại Drive trước khi tiếp tục.');
  }
  // Chỉ đổi bộ liên kết sau khi đọc đủ gốc mới. Cả lựa chọn "không có ảnh"
  // và liên kết dùng chung được khôi phục khi chọn lại đúng gốc.
  switchRoot(previous, next, folders) {
    const x = this.x;
    if (previous === null) {
      // Giữ riêng từng liên kết chưa biết gốc, kể cả qua lần khởi động sau.
      x.exec(`CREATE TABLE IF NOT EXISTS drive_legacy AS
        SELECT i.itemId,i.dir,i.t,d.photos,d.mtime
        FROM itemdir i LEFT JOIN drivedirs d ON d.dir=i.dir WHERE i.manual=1`);
    } else {
      x.prepare('DELETE FROM drive_manual WHERE root=?').run(previous);
      x.prepare('INSERT INTO drive_manual(root,itemId,dir,t) SELECT ?,itemId,dir,t FROM itemdir WHERE manual=1').run(previous);
    }
    x.exec('DELETE FROM itemdir');
    x.prepare('INSERT INTO itemdir(itemId,dir,manual,score,t) SELECT itemId,dir,1,1,t FROM drive_manual WHERE root=?').run(next);
    x.prepare('DELETE FROM drive_manual WHERE root=?').run(next);
    this.restoreLegacy(folders);
  }
  restoreLegacy(folders) {
    const x = this.x;
    if (!x.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='drive_legacy'").get()) return;
    const byDir = new Map(folders.map(f => [f.dir,f]));
    const restore = x.prepare('INSERT OR IGNORE INTO itemdir(itemId,dir,manual,score,t) VALUES(?,?,1,1,?)');
    const forget = x.prepare('DELETE FROM drive_legacy WHERE itemId=?');
    for (const row of x.prepare('SELECT * FROM drive_legacy').all()) {
      let dir = row.dir;
      if (dir) {
        // Một cây khớp không đủ để nhận toàn bộ liên kết của một kho khác.
        if (!byDir.has(dir)) {
          const [place,category,name] = dir.split('/');
          dir = [place === ROOTS.kho ? ROOTS.ban : ROOTS.kho,category,name].join('/');
        }
        const folder = byDir.get(dir);
        if (!folder || row.photos !== JSON.stringify(folder.photos) || row.mtime !== Math.round(folder.mtime)) continue;
      }
      restore.run(row.itemId,dir,row.t);
      forget.run(row.itemId);
    }
    if (!x.prepare('SELECT 1 FROM drive_legacy LIMIT 1').get()) x.exec('DROP TABLE drive_legacy');
  }
  followMovedFolders(folders, manual) {
    const present = new Set(folders.map(f => f.dir));
    const linked = new Set(manual.values());
    const update = this.x.prepare('UPDATE itemdir SET dir=?, t=? WHERE itemId=? AND dir=?');
    for (const [id, dir] of manual) {
      if (!dir || present.has(dir)) continue;
      const [place, category, name] = dir.split('/');
      if (!category || !name || !['Kho','Đã Bán'].includes(place)) continue;
      const other = (place === 'Kho' ? 'Đã Bán' : 'Kho') + '/' + category + '/' + name;
      if (!present.has(other) || linked.has(other)) continue;
      update.run(other, Date.now(), id, dir);
      manual.set(id, other);
    }
    for (const dir of manual.values()) linked.add(dir);
    // Thư mục đổi tên hoặc chuyển loại: đi theo đúng STT. Thư mục không mang số thì chỉ theo tên khi có đúng một thư mục khớp
    // và cũng không mang số, để không lấy nhầm thư mục của cây khác trùng tên.
    const stt = new Map(this.items().map(it => [it.id, it.stt]));
    const only = list => list.length === 1 ? list[0].dir : '';
    for (const [id, dir] of manual) {
      if (!dir || present.has(dir)) continue;
      const free = folders.filter(f => !linked.has(f.dir)), name = dir.split('/').pop();
      const next = (stt.get(id) && only(free.filter(f => { const n = folderNum(f.name); return n && !n.k && n.n === stt.get(id); }))) ||
        (!folderNum(name) && only(free.filter(f => !folderNum(f.name) && exactKey(f.name) === exactKey(name))));
      if (!next) continue;
      update.run(next, Date.now(), id, dir); manual.set(id, next); linked.add(next);
    }
    return manual;
  }
  /* quét lại thư mục + nối lại (giữ nối tay). Lỗi (Drive chưa chạy…) thì giữ kết quả cũ */
  sync(snapshot) {
    if (this.busy) return null;
    this.busy = true;
    this.scanRevision++;
    try {
      const root = this.root(), next = rootKey(root);
      const fl = snapshot ?? scan(root), x = this.x;
      x.exec('BEGIN IMMEDIATE');
      try {
        const settings = this.db.getSettings();
        if (rootKey(settings.driveRoot) !== next) throw Error('Đã đổi thư mục gốc trong lúc quét Drive.');
        const switched = settings.driveSnapshotRoot !== next;
        if (switched) this.switchRoot(settings.driveSnapshotRoot,next,fl);
        const manual = this.followMovedFolders(fl, this.manual());
        x.exec('DELETE FROM drivedirs');
        const ins = x.prepare('INSERT INTO drivedirs(dir, name, cat, catName, place, photos, heic, videos, mtime) VALUES(?,?,?,?,?,?,?,?,?)');
        for (const f of fl) ins.run(f.dir, f.name, f.cat, f.catName, f.where, JSON.stringify(f.photos), f.heic, f.videos, Math.round(f.mtime));
        const previous = new Map(x.prepare("SELECT itemId,dir FROM itemdir WHERE manual=0 AND dir!=''").all().map(r => [r.itemId, r.dir]));
        const L = link(this.items(), fl, manual, previous);
        x.exec('DELETE FROM itemdir WHERE manual = 0');
        const up = x.prepare('INSERT OR IGNORE INTO itemdir(itemId, dir, manual, score, shared, t) VALUES(?,?,0,?,?,?)');
        for (const [id, l] of L) if (!l.manual) up.run(id, l.dir, l.score, l.shared ? 1 : 0, Date.now());
        this.db.saveSettings({driveSnapshotRoot:next, driveScanAt:Date.now()});
        this.driveSold?.observe({switched,hasStock:!fl.some(folder => folder.stockRootMissing),
          hasSold:!fl.some(folder => folder.soldRootMissing)});
        x.exec('COMMIT');
      } catch (e) { x.exec('ROLLBACK'); throw e; }
      this.err = '';
      return fl.length;
    } catch (e) { this.err = e.message; throw e; }
    finally { this.busy = false; }
  }
  links() { const m = new Map(); for (const r of this.x.prepare('SELECT * FROM itemdir').all()) m.set(r.itemId, { dir: r.dir, score: r.score, manual: !!r.manual, shared: !!r.shared, lost: false }); return m; }
  state() {
    const current = this.currentRoot();
    const fl = current ? this.folders() : [];
    const L = current ? this.links() : new Map();
    const have = new Set(fl.map(f => f.dir));
    for (const l of L.values()) if (l.manual && l.dir && !have.has(l.dir)) { l.lost = true; }
    const r = report(this.items(), fl, L);
    if (this.driveSold) {
      const waiting = this.driveSold.pendingIds();
      r.warns = r.warns.filter(w=>!['move','notion'].includes(w.kind) || !waiting.has(w.itemId));
    }
    return { root: this.root(), scannedAt: this.db.getSettings().driveScanAt || 0, err: this.err, ...r,
      dirs: fl.map(f => ({ dir: f.dir, name: f.name, catName: f.catName, where: f.where, n: f.photos.length })) };
  }
  /* em chọn tay: dir = '' nghĩa là "món này không có thư mục" ; dir = null → bỏ chọn tay, để app tự dò lại */
  setLink(itemId, dir) {
    this.requireCurrentRoot();
    if (dir === null) { this.x.prepare('DELETE FROM itemdir WHERE itemId = ?').run(itemId); try { this.sync(); } catch { } return; }
    if (dir && !this.x.prepare('SELECT 1 FROM drivedirs WHERE dir = ?').get(dir)) throw new Error('Không có thư mục này – bấm Quét lại');
    this.x.prepare('INSERT INTO itemdir(itemId, dir, manual, score, shared, t) VALUES(?,?,1,1,0,?) ON CONFLICT(itemId) DO UPDATE SET dir = excluded.dir, manual = 1, score = 1, shared = 0, t = excluded.t').run(itemId, dir, Date.now());
  }
  /* v4.3.14: các thư mục loại trong Kho (1. Ngọn, 2. Chuôi…) */
  catDirs() {
    const root = this.root(); if (!root) return [];
    return (listDir(path.join(root, ROOTS.kho)) || []).filter(e => e.isDirectory()).map(e => ({ name: e.name, key: catKey(e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
  }
  guessCat(name) {
    const key = catOf(name);
    return key ? this.catDirs().find(c => c.key === key) || null : null;
  }
  /* tạo thư mục Kho/<loại>/<tên món> cho 1 món rồi nối (cat = tên thư mục loại em chọn; bỏ trống thì đoán theo chữ đầu tên) */
  createFor(itemId, catName = '') {
    const root = this.root(); if (!root) throw new Error('Chưa đặt thư mục ảnh gậy');
    const it = this.x.prepare('SELECT id, name, status FROM items WHERE id = ?').get(String(itemId));
    if (!it) throw new Error('Không thấy món này trong kho');
    if (it.status === 'Đã bán') throw new Error('Món đã bán – không tạo thư mục trong Kho');
    const cats = this.catDirs();
    const cat = catName ? cats.find(c => c.name === catName) : this.guessCat(it.name);
    if (!cat) return { needCat: true, cats: cats.map(c => c.name), name: it.name };
    const stt = Number(this.x.prepare('SELECT COALESCE(stt, 0) n FROM items WHERE id = ?').get(it.id)?.n) || 0;
    const name = safeName((stt ? pad3(stt) + ' ' : '') + it.name); if (!name) throw new Error('Tên món trống');
    const rel = [ROOTS.kho, cat.name, name].join('/'), abs = path.join(root, ROOTS.kho, cat.name, name);
    const r = path.resolve(root); if (!path.resolve(abs).startsWith(r + path.sep)) throw new Error('Đường dẫn không hợp lệ');
    let created = false;
    if (!fs.existsSync(abs)) { fs.mkdirSync(abs); created = true; }
    try { this.sync(); } catch { }
    if (this.x.prepare('SELECT 1 FROM drivedirs WHERE dir = ?').get(rel)) this.setLink(it.id, rel);
    if (created) this.db.log('info', `📁 Tạo thư mục Drive cho món mới "${it.name}": ${rel}`);
    return { ok: true, dir: rel, created };
  }
  /* v4.3.14: chạy sau mỗi lần đồng bộ Notion. Lần đầu: ghi nhận mọi món đang có (không tạo bù cho món cũ). */
  autoCreate(now = Date.now()) {
    if (!this.root() || this.db.getSettings().driveAutoCreate === false) return 0;
    const x = this.x;
    x.exec(`CREATE TABLE IF NOT EXISTS drive_auto (itemId TEXT PRIMARY KEY, name TEXT DEFAULT '', state TEXT, dir TEXT DEFAULT '', t INTEGER DEFAULT 0, note TEXT DEFAULT '')`);
    const items = this.items(), rows = new Map(x.prepare('SELECT * FROM drive_auto').all().map(r => [r.itemId, r]));
    const put = x.prepare(`INSERT INTO drive_auto (itemId, name, state, dir, t, note) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(itemId) DO UPDATE SET name = excluded.name, state = excluded.state, dir = excluded.dir, t = excluded.t, note = excluded.note`);
    if (!this.db.getSettings().driveAutoInit) {
      x.exec('BEGIN'); for (const it of items) put.run(it.id, it.name, 'baseline', '', now, ''); x.exec('COMMIT');
      this.db.saveSettings({ driveAutoInit: now });
      return 0;
    }
    const linked = new Set(x.prepare("SELECT itemId FROM itemdir WHERE dir != '' OR manual = 1").all().map(r => r.itemId));
    const folders = this.folders(), used = new Set(x.prepare("SELECT DISTINCT dir FROM itemdir WHERE dir!=''").all().map(r => r.dir));
    let made = 0;
    for (const it of items) {
      const r = rows.get(it.id);
      if (r && r.state !== 'pending') continue;
      if (it.status === 'Đã bán') { put.run(it.id, it.name, 'sold', '', now, ''); continue; }
      if (linked.has(it.id)) { put.run(it.id, it.name, 'linked', '', now, ''); continue; }
      if (!r || r.name !== it.name) { put.run(it.id, it.name, 'pending', '', now, ''); continue; }   // mới thấy / vừa đổi tên → chờ tên đứng yên
      if (now - r.t < AUTO_SETTLE) continue;
      if (similar(it, folders, used)) continue;   // đã có thư mục tên giống, chờ em xem ảnh rồi nối
      try {
        const res = this.createFor(it.id);
        if (res.needCat) { put.run(it.id, it.name, 'need_cat', '', now, 'Không đoán được loại từ tên'); this.db.log('warn', `📁 Món mới "${it.name}": không đoán được loại → vào Kho → Cần kiểm tra → Thư mục ảnh bấm "Tạo thư mục" chọn loại`); }
        else { put.run(it.id, it.name, 'created', res.dir, now, ''); if (res.created) made++; }
      } catch (e) { put.run(it.id, it.name, 'error', '', now, String(e.message).slice(0, 200)); this.db.log('warn', `📁 Tạo thư mục cho "${it.name}" lỗi: ${e.message}`); }
    }
    return made;
  }
  /* ===== v4.3.17: SẮP XẾP LẠI THƯ MỤC (Long chốt 11/12) =====
     Kho / Đã Bán: <số loại>. <Loại>/<STT 3 số> <tên món Notion>   ·   SGC: <số loại>. <Loại>/K<số> <tên>
     Chỉ tạo thư mục và đổi tên / chuyển chỗ – không xoá file nào. Có nhật ký để hoàn tác. */
  reorgPlan() {
    this.requireCurrentRoot();
    const root = this.root(); if (!root) throw new Error('Chưa đặt thư mục ảnh gậy');
    const ops = [], notes = [], exists = p => fs.existsSync(path.join(root, ...p.split('/')));
    const items = new Map(this.items().map(i => [i.id, i]));
    const byDir = new Map();
    for (const r of this.x.prepare("SELECT itemId, dir FROM itemdir WHERE dir != ''").all()) { if (!byDir.has(r.dir)) byDir.set(r.dir, []); byDir.get(r.dir).push(r.itemId); }
    const linkedIds = new Set([...byDir.values()].flat());
    const byDirHas = id => linkedIds.has(id);
    const sameBase = nm => exactKey(nm).replace(/( \d+)+$/, '');
    const taken = new Set();
    const free = (rel, from = '') => { let t = rel, i = 2; while ((exists(t) && t !== from) || taken.has(t)) t = rel + ` (${i++})`; taken.add(t); return t; };
    // 1) thư mục loại có số cho Kho, Đã Bán, SGC
    const catName = new Map();   // "Kho|ngon" → "1. Ngọn"
    for (const place of [ROOTS.kho, ROOTS.ban, CONSIGN]) {
      const have = (listDir(path.join(root, place)) || []).filter(e => e.isDirectory());
      CAT_ORDER.forEach((key, i) => {
        const want = `${i + 1}. ${CAT[key]}`;
        const cur = have.find(e => catKey(e.name) === key);
        if (cur && cur.name !== want && !/^\d+\s*[.)-]/.test(cur.name)) { ops.push({ op: 'move', from: `${place}/${cur.name}`, to: `${place}/${want}`, why: 'đánh số thư mục loại' }); catName.set(place + '|' + key, want); }
        else if (cur) catName.set(place + '|' + key, cur.name);
        else if (exists(place)) { ops.push({ op: 'mkdir', to: `${place}/${want}`, why: 'thêm thư mục loại' }); catName.set(place + '|' + key, want); }
      });
    }
    const after = rel => { for (const o of ops) if (o.op === 'move' && (rel === o.from || rel.startsWith(o.from + '/'))) return o.to + rel.slice(o.from.length); return rel; };
    // 2) thư mục món của hàng em (Kho + Đã Bán)
    let folders = []; try { folders = scan(root); } catch (e) { throw new Error('Không quét được thư mục: ' + e.message); }
    const done = new Set();
    for (const f of folders) {
      const its = (byDir.get(f.dir) || []).map(id => items.get(id)).filter(Boolean);
      if (!its.length) { notes.push({ kind: 'orphan', dir: f.dir, text: `"${f.name}" (${f.dir.split('/')[0]}) chưa nối món Notion nào – giữ nguyên tên` }); continue; }
      its.sort((a, b) => (a.stt || 1e9) - (b.stt || 1e9));
      const kinds = new Set(its.map(i => catOf(i.name)));
      let key = its.length > 1 && kinds.size > 1 ? 'nguyen bo' : catOf(its[0].name) || f.cat;
      if (!CAT_ORDER.includes(key)) key = f.cat;
      // Notion ghi đã bán hết các món của thư mục mà thư mục còn nằm trong Kho → chuyển sang Đã Bán (ngược lại thì tin thư mục, để nguyên)
      let place = f.where === 'kho' && its.every(i => i.status === 'Đã bán') ? ROOTS.ban : f.dir.split('/')[0];
      if (place !== f.dir.split('/')[0]) {   // có món còn hàng cùng tên (chỉ khác số (1)/(2)) chưa có thư mục → có thể thư mục này là của món đó → để nguyên, báo em
        const twin = sameBase(its[0].name);
        const alive = [...items.values()].find(i => i.status !== 'Đã bán' && sameBase(i.name) === twin && !byDirHas(i.id));
        if (alive) { place = f.dir.split('/')[0]; notes.push({ kind: 'twin', dir: f.dir, text: `"${f.name}": Notion ghi "${its[0].name}" đã bán nhưng "${alive.name}" còn hàng – thư mục để nguyên trong Kho, em xem ảnh là cây nào rồi chọn lại thư mục cho đúng` }); }
      }
      const cat = catName.get(place + '|' + key) || f.catName;
      const stt = its[0].stt;
      const base = its.length > 1 ? stripNum(f.name) : safeName(its[0].name) || stripNum(f.name);
      const name = safeName((stt ? pad3(stt) + ' ' : '') + base);
      const target = `${place}/${cat}/${name}`, from = after(f.dir);
      if (target === from) continue;
      const to = free(target, from);
      if (to === from) continue;
      ops.push({ op: 'move', from, to, orig: f.dir, why: (place !== f.dir.split('/')[0] ? 'Notion ghi đã bán → sang Đã Bán · ' : '') + (its.length > 1 ? `dùng chung cho ${its.length} món` : (stt ? 'STT ' + stt : 'thêm loại / sửa tên')) });
      its.forEach(i => done.add(i.id));
    }
    for (const f of folders) for (const id of byDir.get(f.dir) || []) done.add(id);
    // 3) món còn hàng chưa có thư mục → tạo sẵn (có số), em chỉ việc bỏ ảnh vào
    const none = new Set(this.x.prepare("SELECT itemId FROM itemdir WHERE manual = 1 AND dir = ''").all().map(r => r.itemId));
    for (const it of items.values()) {
      if (it.status === 'Đã bán' || done.has(it.id) || none.has(it.id)) continue;
      if (notes.some(x => x.kind === 'twin' && x.text.includes(`"${it.name}" còn hàng`))) continue;
      const key = catOf(it.name);
      if (!key) { notes.push({ kind: 'nocat', text: `"${it.name}" chưa có thư mục và không đoán được loại – vào Kho → Cần kiểm tra → Thư mục ảnh bấm Tạo thư mục để chọn loại` }); continue; }
      ops.push({ op: 'mkdir', to: free(`${ROOTS.kho}/${catName.get(ROOTS.kho + '|' + key)}/${safeName((it.stt ? pad3(it.stt) + ' ' : '') + it.name)}`), itemId: it.id, why: 'món còn hàng chưa có thư mục' });
    }
    // 4) ký gửi SGC: K01, K02… theo ngày tạo thư mục; ảnh để thẳng trong thư mục loại → gom vào thư mục con
    const sgc = scanConsign(root).map(f => { let t = 0; try { const st = fs.statSync(path.join(root, ...f.dir.split('/'))); t = st.birthtimeMs || st.mtimeMs; } catch { } return { ...f, t }; })
      .sort((a, b) => (folderNum(a.name)?.k ? folderNum(a.name).n : 1e9) - (folderNum(b.name)?.k ? folderNum(b.name).n : 1e9) || a.t - b.t);
    let k = 0;
    for (const f of sgc) {
      k++;
      const key = catKey(f.catName), cat = catName.get(CONSIGN + '|' + key) || f.catName;
      const label = f.loose ? `${CAT[key] || f.catName} ký gửi` : stripNum(f.name);
      const target = `${CONSIGN}/${cat}/K${String(k).padStart(2, '0')} ${safeName(label)}`;
      if (f.loose) { const to = free(target); ops.push({ op: 'mkdir', to, why: 'gom ảnh để thẳng trong thư mục loại' }); for (const p of f.photosAll || f.photos) ops.push({ op: 'move', from: `${after([CONSIGN, f.catName].join('/'))}/${p}`, to: `${to}/${p}`, file: true, orig: f.dir, why: 'ảnh ký gửi' }); continue; }
      const from = after(f.dir); if (from === target) continue;
      const kto = free(target, from); if (kto !== from) ops.push({ op: 'move', from, to: kto, orig: f.dir, why: 'ký gửi' });
    }
    return { root, ops, notes, at: Date.now() };
  }
  reorgApply(logDir) {
    const plan = this.reorgPlan(), root = plan.root, done = [];
    const abs = rel => { const p = path.resolve(root, ...rel.split('/')); if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error('Đường dẫn không hợp lệ'); return p; };
    const logFile = path.join(logDir, `drive-reorg-${plan.at}.json`);
    const save = () => fs.writeFileSync(logFile, JSON.stringify({ root, at: plan.at, done, notes: plan.notes }, null, 1));
    const skipped = []; let error = '';
    for (const o of plan.ops) {
      try {
        if (o.op === 'mkdir') { if (!fs.existsSync(abs(o.to))) { fs.mkdirSync(abs(o.to)); done.push(o); } }
        else if (fs.existsSync(abs(o.to))) { skipped.push(`"${o.from}": đã có "${o.to}" – bỏ qua`); continue; }   // không ghi đè, làm tiếp các thư mục khác
        else { fs.renameSync(abs(o.from), abs(o.to)); done.push(o); }
        save();
      } catch (e) { error = `Dừng ở "${o.from || o.to}": ${e.message}`; break; }   // lỗi đĩa / Drive (đang khoá file…) → dừng, phần đã làm vẫn hoàn tác được
    }
    if (skipped.length) plan.notes.push(...skipped.map(text => ({ kind: 'skip', text })));
    this.afterMoves(done);
    for (const o of done) if (o.op === 'mkdir' && o.itemId) try { this.setLink(o.itemId, o.to); } catch { }
    this.db.log('info', `🗂 Sắp xếp thư mục Drive: ${done.length}/${plan.ops.length} thao tác${error ? ' · ' + error : ''} · nhật ký ${path.basename(logFile)}`);
    return { done: done.length, total: plan.ops.length, error, log: path.basename(logFile), notes: plan.notes };
  }
  /* cập nhật nối món / món ký gửi theo đường dẫn mới, rồi quét lại */
  afterMoves(done, reverse = false) {
    const moves = done.filter(o => o.op === 'move' && !o.file).map(o => reverse ? { from: o.to, to: o.from } : o);
    const x = this.x, up = x.prepare('UPDATE itemdir SET dir = ? WHERE dir = ?');
    let job = null; try { job = x.prepare('UPDATE pjob SET srcDir = ? WHERE srcDir = ?'); } catch { }
    const map = rel => { for (const m of moves) if (rel === m.from || rel.startsWith(m.from + '/')) rel = m.to + rel.slice(m.from.length); return rel; };
    x.exec('BEGIN');
    try {
      const pin = x.prepare('UPDATE itemdir SET manual = 1, score = 1 WHERE dir = ?');   // đã sắp xếp → giữ chắc nối (kể cả thư mục dùng chung)
      for (const r of x.prepare("SELECT DISTINCT dir FROM itemdir WHERE dir != ''").all()) { const n = map(r.dir); if (n !== r.dir) { up.run(n, r.dir); if (!reverse) pin.run(n); } }
      if (job) for (const r of x.prepare("SELECT DISTINCT srcDir d FROM pjob WHERE srcDir != ''").all()) { const n = map(r.d); if (n !== r.d) job.run(n, r.d); }
      x.exec('COMMIT');
    } catch (e) { x.exec('ROLLBACK'); throw e; }
    try { this.sync(); } catch { }
  }
  reorgUndo(logDir, name) {
    const file = path.join(logDir, path.basename(String(name || '')));
    if (!/^drive-reorg-\d+\.json$/.test(path.basename(file)) || !fs.existsSync(file)) throw new Error('Không thấy nhật ký sắp xếp này');
    const log = JSON.parse(fs.readFileSync(file, 'utf8')), root = log.root;
    const abs = rel => path.resolve(root, ...rel.split('/'));
    const undone = []; let error = '';
    for (const o of [...log.done].reverse()) {
      try {
        if (o.op === 'move') { fs.renameSync(abs(o.to), abs(o.from)); undone.push(o); }
        else { try { fs.rmdirSync(abs(o.to)); undone.push(o); } catch { } }   // chỉ xoá thư mục vừa tạo khi nó còn trống
      } catch (e) { error = `Dừng ở "${o.to}": ${e.message}`; break; }
    }
    this.afterMoves(undone, true);
    fs.renameSync(file, file.replace(/\.json$/, '.undone.json'));
    this.db.log('info', `↩️ Hoàn tác sắp xếp thư mục: ${undone.length}/${log.done.length}${error ? ' · ' + error : ''}`);
    return { undone: undone.length, total: log.done.length, error };
  }
  reorgLogs(logDir) { try { return fs.readdirSync(logDir).filter(f => /^drive-reorg-\d+\.json$/.test(f)).sort().reverse(); } catch { return []; } }

  /* món đã bán theo thư mục (thư mục nằm trong Đã Bán) */
  dirSold(itemId) {
    if (!this.currentRoot() || this.returning?.(itemId)) return false;
    return !!this.x.prepare(`SELECT 1 FROM itemdir m JOIN drivedirs d ON d.dir=m.dir
      JOIN items i ON i.id=m.itemId WHERE m.itemId=? AND
      (d.place='ban' OR (d.place='review' AND i.status='Đã bán'))`).get(itemId);
  }
  linkedDir(itemId) {
    if (!this.currentRoot()) return '';
    return this.x.prepare('SELECT dir FROM itemdir WHERE itemId = ?').get(itemId)?.dir || '';
  }
  photosOf(itemId) {
    const r = this.x.prepare('SELECT d.dir, d.photos FROM itemdir i JOIN drivedirs d ON d.dir = i.dir WHERE i.itemId = ?').get(itemId);
    if (!r) return {dir:'',photos:[]};
    const current = this.currentRoot();
    // Khi Drive ngoại tuyến vẫn có thể xem tên tệp đã lưu, không dùng đường dẫn ở gốc khác.
    if (!current && (!this.err || fs.existsSync(this.root()))) return {dir:'',photos:[]};
    return {dir:current ? r.dir : '',photos:JSON.parse(r.photos || '[]')};
  }
}

module.exports = { typeMismatch, DriveLink, rootKey, driveSnapshotMatches, readFolders, safeName, scanConsign, CONSIGN, catOf, folderNum, stripNum, scan, score, link, report, photoPath, drivePhotoFile, postFolderPhotos, catKey, ROOTS };
