'use strict';
/* v5.10.0 – GHÉP ẢNH cho bài tổng: chia ảnh đều vào N khung, mỗi khung xếp "justified rows" giữ nguyên tỉ lệ từng ảnh,
   xuất JPEG 1080×1350 (4:5). Không cắt ảnh: nếu bố cục cao quá thì co cả khung và chừa viền nền. */
const fs = require('node:fs'), path = require('node:path');
const sharp = require('sharp');

const MAX_ROW = 4, MIN_ROW_H = 0.18;

/* chia thành `frames` nhóm liên tiếp, đều nhất có thể (10/3 → 4+3+3) */
function splitEven(n, frames) {
  const k = Math.max(1, Math.min(frames, n)), base = Math.floor(n / k), extra = n % k, out = [];
  let at = 0;
  for (let i = 0; i < k; i++) { const size = base + (i < extra ? 1 : 0); out.push([at, at + size]); at += size; }
  return out;
}

/* thử mọi cách chia thành các hàng liên tiếp (1–4 ảnh/hàng); chọn cách có tổng chiều cao gần `height` nhất */
function bestRows(ratios, width, height, gap) {
  const n = ratios.length;
  let best = null;
  const rows = [];
  const evaluate = () => {
    let total = (rows.length - 1) * gap, small = 0;
    const hs = [];
    let at = 0;
    for (const size of rows) {
      let A = 0; for (let i = at; i < at + size; i++) A += ratios[i];
      const h = (width - (size - 1) * gap) / A;
      hs.push(h); total += h; if (h < MIN_ROW_H * height) small++; at += size;
    }
    const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
    const spread = Math.sqrt(hs.reduce((a, b) => a + (b - mean) ** 2, 0) / hs.length) / height;
    // vừa khung nhất; nếu bằng nhau thì hàng đều nhau và không có hàng quá thấp
    const fit = Math.abs(total - height) / height;
    const score = fit + small * 0.5 + spread * 0.05 + (total > height ? 0.02 : 0);
    if (!best || score < best.score) best = { score, rows: rows.slice(), hs, total };
  };
  const go = left => {
    if (!left) return evaluate();
    for (let size = 1; size <= Math.min(MAX_ROW, left); size++) { rows.push(size); go(left - size); rows.pop(); }
  };
  go(n);
  return best;
}

function layout(ratios, { width, height, gap }) {
  const { rows, hs, total } = bestRows(ratios, width, height, gap);
  const sumH = hs.reduce((a, b) => a + b, 0), gaps = (rows.length - 1) * gap;
  const s = total > height ? (height - gaps) / sumH : 1;   // quá cao → co cả khung (gap giữ nguyên), không cắt
  const heights = hs.map(h => Math.max(1, Math.floor(h * s)));
  const contentH = heights.reduce((a, b) => a + b, 0) + (rows.length - 1) * gap;
  let y = Math.max(0, Math.round((height - contentH) / 2)), at = 0;
  const cells = [];
  rows.forEach((size, r) => {
    const h = heights[r], widths = [];
    for (let i = at; i < at + size; i++) widths.push(Math.max(1, Math.round(h * ratios[i])));
    const rowW = widths.reduce((a, b) => a + b, 0) + (size - 1) * gap;
    let x = Math.max(0, Math.round((width - rowW) / 2));
    widths.forEach((w, k) => { cells.push({ i: at + k, x, y, w, h }); x += w + gap; });
    y += h + gap; at += size;
  });
  return cells;
}

const badge = (n, size) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="rgba(0,0,0,0.62)"/><text x="50%" y="50%" dy="0.35em" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="${Math.round(size * 0.58)}" fill="#fff">${n}</text></svg>`);

async function meta(file) {
  const m = await sharp(file).metadata();
  const swap = (m.orientation || 1) >= 5;   // EXIF xoay 90° → đổi ngang/dọc
  const w = swap ? m.height : m.width, h = swap ? m.width : m.height;
  if (!w || !h) throw new Error('Ảnh không đọc được: ' + path.basename(file));
  return { w, h };
}

/* files: đường dẫn ảnh theo thứ tự Long sắp. order: số thứ tự (món) cho từng ảnh, mặc định 1..n.
   outDir + prefix: ghi tên prefix-1.jpg …; không có thì chỉ trả buffer. */
async function makeCollage(files, { frames = 1, width = 1080, height = 1350, gap = 8, bg = '#111111', numbers = true, order = null, quality = 88, outDir = '', prefix = 'tong', scale = 1 } = {}) {
  if (!Array.isArray(files) || !files.length) throw Object.assign(new Error('Chưa chọn ảnh để ghép'), { http: 400 });
  frames = Math.max(1, Math.min(4, Math.round(Number(frames)) || 1));
  const W = Math.round(width * scale), Hh = Math.round(height * scale), G = Math.max(1, Math.round(gap * scale));
  const info = [];
  for (const f of files) info.push(await meta(f));
  const parts = splitEven(files.length, frames), out = [];
  for (let k = 0; k < parts.length; k++) {
    const [a, b] = parts[k], idx = Array.from({ length: b - a }, (_, i) => a + i);
    const cells = layout(idx.map(i => info[i].w / info[i].h), { width: W, height: Hh, gap: G });
    const layers = [];
    const record = [];
    for (const c of cells) {
      const src = idx[c.i], buf = await sharp(files[src]).rotate().resize(c.w, c.h, { fit: 'fill' }).toBuffer();
      layers.push({ input: buf, left: c.x, top: c.y });
      const n = order ? order[src] : src + 1;
      if (numbers) { const size = Math.max(18, Math.round(Math.min(W, Hh) * 0.04 * 1.35)); layers.push({ input: badge(n, size), left: c.x + 6, top: c.y + 6 }); }
      record.push({ src: files[src], n, x: c.x, y: c.y, w: c.w, h: c.h });
    }
    const buf = await sharp({ create: { width: W, height: Hh, channels: 3, background: bg } }).composite(layers).jpeg({ quality }).toBuffer();
    let file = '';
    if (outDir) { fs.mkdirSync(outDir, { recursive: true }); file = `${prefix}-${k + 1}.jpg`; fs.writeFileSync(path.join(outDir, file), buf); }
    out.push({ file, buf, cells: record });
  }
  return out;
}

module.exports = { makeCollage, splitEven, layout };
