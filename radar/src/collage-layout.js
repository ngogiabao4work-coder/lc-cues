'use strict';
// Tính chỗ đặt ảnh trong khung ghép. Chỉ có số học: mọi ảnh giữ đúng tỉ lệ, không bao giờ cắt.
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
const BOX = {width:1638, height:SIDE};   // khung đứng 4:5, thấp hơn được nhưng không cao hơn
const STYLES = {
  luoi:{gap:12, pad:20, strip:0},
  chuluc:{gap:10, pad:0, strip:170}   // strip: dải logo dưới cùng
};
const sum = list => list.reduce((a, b) => a + b, 0);

/* Chia các tỉ lệ liên tiếp thành 1, 2, 3… hàng sao cho các hàng cao gần bằng nhau nhất. */
function balancedRows(ratios, most = ratios.length) {
  const n = ratios.length, prefix = [0];
  for (const ratio of ratios) prefix.push(prefix.at(-1) + ratio);
  let costs = Array(n + 1).fill(Infinity);
  costs[0] = 0;
  const cuts = [], out = [];
  for (let count = 1; count <= Math.min(n, most); count++) {
    const next = Array(n + 1).fill(Infinity), cut = cuts[count] = Array(n + 1);
    for (let end = count; end <= n; end++) for (let start = count - 1; start < end; start++) {
      const cost = costs[start] + (prefix[end] - prefix[start]) ** 2;
      if (cost < next[end]) { next[end] = cost; cut[end] = start; }
    }
    costs = next;
    const rows = [];
    for (let end = n, row = count; row; row--) { rows.unshift([cuts[row][end], end]); end = cuts[row][end]; }
    out.push(rows);
  }
  return out;
}
/* Các hàng đầy bề ngang w: chiều cao = k*w + b. */
function stack(rows, ratios, gap) {
  const totals = rows.map(([a, b]) => sum(ratios.slice(a, b)));
  return {rows, totals, k:sum(totals.map(t => 1 / t)),
    b:(rows.length - 1) * gap - sum(rows.map(([a, b], r) => (b - a - 1) * gap / totals[r]))};
}
function placeStack({rows, totals}, ratios, gap, x0, y0, w) {
  const cells = [];
  let y = y0;
  for (const [r, [a, b]] of rows.entries()) {
    const h = (w - (b - a - 1) * gap) / totals[r];
    let x = x0;
    for (let i = a; i < b; i++) {
      cells.push({i, x, y, w:h * ratios[i], h});
      x += h * ratios[i] + gap;
    }
    y += h + gap;
  }
  return cells;
}
const spread = values => {
  const logs = values.map(Math.log), mean = sum(logs) / logs.length;
  return Math.sqrt(sum(logs.map(v => (v - mean) ** 2)) / logs.length);
};
const size = cell => Math.sqrt(cell.w * cell.h);

/* A · Lưới kín: các hàng đều nhau, kín bề ngang. */
function gridCells(ratios, width, height, gap) {
  let best;
  for (const rows of balancedRows(ratios)) {
    const s = stack(rows, ratios, gap), w = Math.min(width, (height - s.b) / s.k), h = s.k * w + s.b;
    if (w < width * .3) continue;
    const cells = placeStack(s, ratios, gap, 0, 0, w);
    const score = 1 - w * h / (width * height) + .18 * spread(cells.map(c => c.h));
    if (!best || score < best.score) best = {score, cells, w, h};
  }
  if (!best) throw bad('Khung quá nhỏ, hãy chia ảnh thành nhiều khung.');
  return best;
}

/* C · Cây chủ lực: ảnh đầu lớn ở góc trái, vài ảnh xếp cột bên phải cao đúng bằng nó, còn lại xếp hàng dưới. */
function heroCells([hero, ...ratios], width, height, gap) {
  const n = ratios.length, wanted = n < 3 ? .5 : n < 6 ? .38 : n < 12 ? .3 : .22;
  let best;
  for (let k = 0; k <= Math.min(n, 12); k++) {
    const side = ratios.slice(0, k), rest = ratios.slice(k);
    const sides = k ? balancedRows(side).map(rows => stack(rows, side, gap)) : [null];
    const belows = rest.length ? balancedRows(rest, 14).map(rows => stack(rows, rest, gap)) : [null];
    for (const s of sides) for (const below of belows) {
      // Cột phải rộng c thì ảnh lớn cao s.k*c + s.b. Mọi kích thước tỉ lệ thẳng với bề ngang khung.
      const column = w => (w - gap - s.b * hero) / (1 + s.k * hero);
      const heroH = w => s ? s.k * column(w) + s.b : w / hero;
      const total = w => heroH(w) + (below ? gap + below.k * w + below.b : 0);
      const slope = (total(width) - total(width / 2)) / (width / 2);
      const w = Math.min(width, width + (height - total(width)) / slope);
      if (w < width * .3 || (s && column(w) < w * .15)) continue;
      const h = heroH(w), big = {i:0, x:0, y:0, w:h * hero, h, hero:true};
      const others = [...s ? placeStack(s, side, gap, big.w + gap, 0, column(w)) : [],
        ...below ? placeStack(below, rest, gap, 0, h + gap, w).map(c => ({...c, i:c.i + k})) : []].map(c => ({...c, i:c.i + 1}));
      const sizes = others.map(size), full = width * height;
      const score = 1 - w * total(w) / full + 1.2 * Math.abs(wanted - big.w * h / full)
        + (n ? .7 * spread(sizes) + 2 * Math.max(0, 1.5 - size(big) / Math.max(...sizes)) : 0);
      if (!best || score < best.score) best = {score, cells:[big, ...others], w, h:total(w)};
    }
  }
  return best || gridCells([hero, ...ratios], width, height, gap);
}

/* Một khung hoàn chỉnh, thu gọn sát ảnh, cạnh dài đúng SIDE px. */
function coverLayout(ratios, style, withHero) {
  const {gap, pad, strip} = STYLES[style], width = BOX.width - 2 * pad, height = BOX.height - 2 * pad - strip;
  const {cells, w, h} = (withHero ? heroCells : gridCells)(ratios, width, height, gap);
  const scale = SIDE / Math.max(w + 2 * pad, h + 2 * pad + strip), at = v => Math.round(v * scale);
  return {width:at(w + 2 * pad), height:at(h + 2 * pad + strip), strip:at(strip), scale, cells:cells.map(c => {
    const x = at(c.x + pad), y = at(c.y + pad);
    return {...c, x, y, w:at(c.x + c.w + pad) - x, h:at(c.y + c.h + pad) - y};
  })};
}

/* Chia ảnh vào các khung. Kiểu chủ lực: ảnh đầu của cây chính đứng đầu khung thứ nhất, còn lại theo thứ tự số. */
function coverFrames(ratios, {style, frames, first = 0}) {
  const list = ratios.map((_, i) => i);
  if (style === 'chuluc') list.unshift(...list.splice(first, 1));
  return splitEven(list.length, frames).map(([a, b], f) => {
    const part = list.slice(a, b), frame = coverLayout(part.map(i => ratios[i]), style, style === 'chuluc' && !f);
    return {...frame, cells:frame.cells.map(c => ({...c, i:part[c.i]}))};
  });
}

module.exports = {bad, splitEven, layout, coverFrames, SIDE, STYLES};
