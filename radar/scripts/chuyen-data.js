'use strict';
/* v5.36.0: chuyển thư mục data của Radar sang ổ khác.
   Dùng: node scripts/chuyen-data.js "E:\Long\LC-Radar-data"   (Radar phải đang TẮT)
   Chép → so từng tệp (số tệp + dung lượng) → ghi radar/data-dir.txt → đổi tên thư mục cũ thành data-cu-<ngày> (không xoá). */
const fs = require('node:fs'), path = require('node:path');
const { resolveDataDir, CONFIG } = require('../src/data-dir');

function walk(dir, base = dir, out = new Map()) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.set(path.relative(base, p), fs.statSync(p).size);
  }
  return out;
}
async function radarRunning(port = 5177) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/app/version`, { signal: AbortSignal.timeout(1500) }); return r.status > 0; }
  catch { return false; }
}
async function move(target, { from = resolveDataDir(), config = CONFIG, checkRunning = radarRunning, log = console.log } = {}) {
  if (!target || !path.isAbsolute(target)) throw Error('Cần đường dẫn tuyệt đối, vd "E:\\Long\\LC-Radar-data"');
  target = path.resolve(target); from = path.resolve(from);
  if (target === from) throw Error('Data đã ở ' + target);
  if (target.startsWith(from + path.sep)) throw Error('Thư mục mới không được nằm trong thư mục data cũ');
  if (await checkRunning()) throw Error('Radar đang chạy. Bấm Tắt app trong Radar rồi chạy lại.');
  if (fs.existsSync(target) && fs.readdirSync(target).length) throw Error('Thư mục mới đã có tệp: ' + target + ' (chọn thư mục trống)');
  const src = walk(from); let bytes = 0; for (const n of src.values()) bytes += n;
  log(`Chép ${src.size} tệp (${(bytes / 1e9).toFixed(2)} GB) từ ${from} sang ${target} ...`);
  // v5.36.1: thư mục đích trống (vd lần chạy trước tạo sẵn) thì bỏ đi để cpSync tự tạo, tránh EEXIST
  if (fs.existsSync(target)) fs.rmdirSync(target);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(from, target, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
  const dst = walk(target), bad = [];
  for (const [rel, size] of src) if (dst.get(rel) !== size) bad.push(rel);
  if (bad.length) throw Error(`${bad.length} tệp chép chưa khớp (vd ${bad.slice(0, 3).join(', ')}). Chưa đổi gì, data cũ vẫn dùng.`);
  fs.writeFileSync(config, '# Thư mục data của LC Radar (v5.36.0). Xoá tệp này để dùng lại radar\\data\r\n' + target + '\r\n');
  const old = from + '-cu-' + new Date().toISOString().slice(0, 10);
  try { fs.renameSync(from, old); log('Đã đổi tên data cũ thành ' + old + ' (xoá khi chắc chắn Radar chạy ổn).'); }
  catch (e) { log('Không đổi tên được data cũ (' + e.code + '). Radar vẫn dùng thư mục mới; data cũ để nguyên.'); }
  log('Xong. Radar sẽ dùng ' + target);
  return { target, files: src.size, bytes, old };
}
if (require.main === module) move(process.argv[2]).catch(e => { console.error('Lỗi: ' + e.message); process.exitCode = 1; });
module.exports = { move, walk };
