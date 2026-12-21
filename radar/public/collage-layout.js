'use strict';
(()=>{
const WIDTH=1638, HEIGHT=2048, GAP=10;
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


function dimensions(size) {
  return {width:size === 'vuong' ? HEIGHT : WIDTH, height:HEIGHT, gap:GAP};
}

function geometry(ratios,{width,height,gap=GAP}) {
  const pad = Math.ceil(width * .018);
  const cells = layout(ratios,{width:width-2*pad,height:height-2*pad,gap});
  return {
    inset:Math.round(pad/2), line:Math.max(1,Math.round(width*.002)),
    cells:cells.map(c=>({...c,x:c.x+pad,y:c.y+pad}))
  };
}

function stamp(width,w,h) {
  const size = Math.min(Math.round(width*.052),Math.floor(Math.min(w,h)*.31));
  return {size,offset:Math.round(size*.16)};
}

function density(count,frames,size) {
  const {width,height} = dimensions(size);
  const perFrame = Math.ceil(count/frames);
  const px = Math.floor(Math.sqrt(width*height/Math.max(1,perFrame)));
  return {perFrame,px,suggest:Math.min(4,Math.max(1,Math.ceil(count/6))),
    level:px<380?'red':px<500||perFrame>9?'yellow':''};
}

const api = {dimensions,geometry,stamp,density,splitEven,layout,WIDTH,HEIGHT,GAP};
if (typeof module==='object') module.exports=api;
else window.collageLayout=api;
})();
