'use strict';
// Tính chỗ đặt ảnh trong khung ghép. Chỉ có số học.
const bad = message => Object.assign(new Error(message), {http:400});

/* chia thành `frames` nhóm liên tiếp, đều nhất có thể (10/3 → 4+3+3) */
function splitEven(n, frames) {
  const k = Math.max(1, Math.min(frames, n)), base = Math.floor(n / k), extra = n % k, out = [];
  let at = 0;
  for (let i = 0; i < k; i++) { const size = base + (i < extra ? 1 : 0); out.push([at, at + size]); at += size; }
  return out;
}

// Quy hoạch động theo số hàng và số ảnh đã xếp. Giữ thứ tự món, không liệt kê
// mọi hoán vị cắt hàng (cách cũ có thể kẹt luồng giao diện chỉ với 24 ảnh).
function bestRows(ratios, width, height, gap) {
  const n = ratios.length;
  const prefix = [0];
  for (const ratio of ratios) prefix.push(prefix.at(-1) + ratio);
  const maxPerRow = Math.max(4, Math.ceil(Math.sqrt(n) * 1.4));
  const maxRows = Math.min(n, Math.ceil(Math.sqrt(n) * 2.5), Math.floor(height / (gap + 2)));
  let best;
  for (let count = Math.ceil(n / maxPerRow); count <= maxRows; count++) {
    const target = (height - (count - 1) * gap) / count;
    const states = Array.from({length:count + 1}, () => []);
    states[0][0] = {cost:0};
    for (let row = 1; row <= count; row++) {
      const first = Math.max(row, n - maxPerRow * (count - row));
      const last = Math.min(n - (count - row), row * maxPerRow);
      for (let end = first; end <= last; end++) {
        for (let size = 1; size <= Math.min(end, maxPerRow); size++) {
          const prev = states[row - 1][end - size];
          if (!prev) continue;
          const sum = prefix[end] - prefix[end - size];
          const h = (width - (size - 1) * gap) / sum;
          const cost = prev.cost + Math.log(h / target) ** 2;
          if (!states[row][end] || cost < states[row][end].cost) {
            states[row][end] = {cost, prev, size, h};
          }
        }
      }
    }
    const last = states[count][n];
    if (!last) continue;
    const rows = [];
    for (let state = last; state.prev; state = state.prev) rows.unshift(state);
    const sumH = rows.reduce((sum, row) => sum + row.h, 0);
    const scale = Math.min(1, count * target / sumH);
    const fill = Math.min(sumH / (count * target), scale);
    const score = 1 - fill + .18 * Math.sqrt(last.cost / count);
    if (!best || score < best.score) best = {rows, scale, score};
  }
  if (!best) throw bad('Khung quá nhỏ, hãy chia ảnh thành nhiều khung.');
  return best;
}

function layout(ratios, {width, height, gap}) {
  const {rows, scale} = bestRows(ratios, width, height, gap);
  const heights = rows.map(row => Math.max(1, Math.floor(row.h * scale)));
  const contentH = heights.reduce((a,b) => a + b, 0) + (rows.length - 1) * gap;
  const cells = [];
  let y = Math.round((height - contentH) / 2), at = 0;
  for (const [r, row] of rows.entries()) {
    const h = heights[r];
    const widths = ratios.slice(at, at + row.size).map(ratio =>
      Math.min(width, Math.max(1, Math.round(row.h * scale * ratio))));
    const rowW = widths.reduce((a,b) => a + b, 0) + (row.size - 1) * gap;
    if (rowW > width) {
      const largest = widths.indexOf(Math.max(...widths));
      widths[largest] -= rowW - width;
    }
    let x = Math.max(0, Math.round((width - rowW) / 2));
    for (const w of widths) {
      cells.push({i:at++, x, y, w, h});
      x += w + gap;
    }
    y += h + gap;
  }
  return cells;
}

/* ---------- hai kiểu khung mới ---------- */
const SIDE = 2048;   // cạnh dài của khung, đúng cỡ Facebook giữ nên ảnh gốc chỉ bị thu nhỏ một lần
const COVER = {width:1640, height:SIDE, gap:12, strip:154};   // khung đứng 4:5, dải logo dưới cùng
const STYLES = {luoi:1, chuluc:1};

/* Các ô đều nhau trong một vùng. Hàng ít ảnh hơn thì ô giãn cho kín. */
function gridCells(n, x0, y0, width, height, gap) {
  let best;
  for (let rows = 1; rows <= n; rows++) {
    const h = (height - (rows - 1) * gap) / rows, cells = [];
    // Hàng trên nhận phần dư: 5 ảnh hai hàng là 3 + 2.
    splitEven(n, rows).forEach(([a, b], r) => {
      const w = (width - (b - a - 1) * gap) / (b - a);
      for (let i = a; i < b; i++) cells.push({i, x:x0 + (i - a) * (w + gap), y:y0 + r * (h + gap), w, h});
    });
    // Ô gần tỉ lệ 4:5 nhất thì cây nằm chéo vừa đẹp.
    const score = cells.reduce((t, c) => t + Math.abs(Math.log(c.w / c.h / .8)), 0) / n;
    if (!best || score < best.score) best = {score, cells};
  }
  return best.cells;
}
/* Cây chủ lực: ô lớn bên trái, tối đa 3 ô xếp cột bên phải, còn lại xuống các hàng dưới. */
function heroCells(n, x, y, width, height, gap) {
  if (n < 3) return gridCells(n, x, y, width, height, gap).map(c => ({...c, hero:!c.i}));
  const side = n < 5 ? n - 1 : 2, below = n - 1 - side, rows = Math.ceil(below / 4);
  const low = below ? height * [0, .3, .44, .56][Math.min(3, rows)] : 0, h = height - (below ? low + gap : 0), w = (width - gap) * .66;
  const column = Array.from({length:side}, (_, i) => ({x:x + w + gap, y:y + i * (h + gap) / side, w:width - w - gap, h:(h - (side - 1) * gap) / side}));
  return [{x, y, w, h, hero:true}, ...column, ...below ? gridCells(below, x, y + h + gap, width, low, gap) : []].map((c, i) => ({...c, i}));
}
/* Chia n ảnh vào các khung. Kiểu chủ lực: ảnh đầu của cây chính đứng đầu khung thứ nhất, còn lại theo thứ tự số. */
function coverFrames(n, {style, frames, first = 0, edge = COVER.gap}) {
  const list = Array.from({length:n}, (_, i) => i), {width, height, strip} = COVER, gap = edge;
  if (style === 'chuluc') list.unshift(...list.splice(first, 1));
  return splitEven(n, frames).map(([a, b], f) => ({...COVER, gap,
    cells:(style === 'chuluc' && !f ? heroCells : gridCells)(b - a, gap, gap, width - 2 * gap, height - strip - 2 * gap, gap).map(c => {
      const x = Math.round(c.x), y = Math.round(c.y);
      return {...c, i:list[a + c.i], x, y, w:Math.round(c.x + c.w) - x, h:Math.round(c.y + c.h) - y};
    })}));
}

module.exports = {bad, splitEven, layout, coverFrames, SIDE, STYLES};
