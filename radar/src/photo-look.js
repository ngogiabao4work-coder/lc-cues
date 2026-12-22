'use strict';
/* Tự dò cây trong ảnh: góc nghiêng, tâm, độ sáng, và ảnh nào của món đáng đưa lên khung nhất.
   Chỉ đo trên bản nhỏ 240 px, không sửa ảnh. Khung ghép dùng số đo này để xoay, căn giữa và cân sáng. */
const sharp = require('sharp');
const SIZE = 240, RAD = Math.PI / 180, SLANT = -55;   // mọi cây nghiêng về cùng một góc
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const at = (sorted, q) => sorted[Math.floor(sorted.length * q)] || 1;

/* Hai cạnh thân cây là hai đường gần song song, liền mạch theo chiều dài. Hoa văn thì đứt quãng nên bị loại. */
function findCue(edges) {
  let best = null;
  for (let deg = -89; deg <= 90; deg++) {
    const u = Math.cos(deg * RAD), v = Math.sin(deg * RAD), votes = new Float32Array(400), bins = new Uint32Array(400);
    for (const e of edges) {
      if (Math.abs(e.dy * u - e.dx * v) < .927) continue;
      const r = Math.round(e.y * u - e.x * v) + 200;
      votes[r] += e.weight;
      bins[r] |= 1 << clamp(Math.floor((e.x * u + e.y * v + 160) / 10), 0, 31);
    }
    const lines = [];
    for (let j = 8; j < 392; j++) {
      if (votes[j] < 5 || votes[j] < votes[j - 1] || votes[j] <= votes[j + 1]) continue;
      const strength = votes[j] + .68 * (votes[j - 1] + votes[j + 1]);
      if (strength > 19) lines.push({r:j - 200, bits:bins[j - 1] | bins[j] | bins[j + 1], strength});
    }
    for (let a = 0; a < lines.length; a++) for (let b = a + 1; b < lines.length; b++) {
      const width = lines[b].r - lines[a].r, both = lines[a].bits & lines[b].bits;
      if (width < 7 || width > 110) continue;
      let overlap = 0, along = 0;
      for (let i = 0; i < 32; i++) if (both & (1 << i)) { overlap++; along += i * 10 - 155; }
      if (overlap < 4) continue;
      const pos = (lines[a].r + lines[b].r) / 2, strength = Math.sqrt(lines[a].strength * lines[b].strength);
      const score = strength * (.4 + overlap / 15) * Math.exp(-Math.abs(pos) / 125);
      if (!best || score > best.score) best = {score, u, v, deg, width, pos, along:along / overlap, overlap};
    }
  }
  return best;
}

async function analyze(file) {
  const {data, info:{width:w, height:h}} = await sharp(file, {limitInputPixels:64000000}).rotate()
    .resize(SIZE, SIZE, {fit:'inside'}).flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const lum = new Float32Array(w * h), edges = [];
  for (let i = 0; i < lum.length; i++) lum[i] = .2126 * data[i * 3] + .7152 * data[i * 3 + 1] + .0722 * data[i * 3 + 2];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, dx = lum[i + 1] - lum[i - 1], dy = lum[i + w] - lum[i - w], m = Math.hypot(dx, dy);
    if (m > 6) edges.push({x:x - w / 2, y:y - h / 2, dx:dx / m, dy:dy / m, weight:Math.min(1, Math.sqrt((m - 5) / 32))});
  }
  const cue = findCue(edges), {u, v, deg, width, pos, along, overlap} = cue || {u:1, v:0, deg:0, width:60, pos:0, along:0, overlap:0};
  const fg = [], bg = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const dist = Math.abs((y - h / 2) * u - (x - w / 2) * v - pos);
    if (dist < width * .44) fg.push(lum[y * w + x]);
    if (dist > width * .75) bg.push(lum[y * w + x]);
  }
  fg.sort((a, b) => a - b);
  bg.sort((a, b) => a - b);
  const detail = at(fg, .84), floor = at(bg, .5), turn = cue ? (SLANT - deg + 270) % 180 - 90 : 0;
  let score = 0, colour = 0, off = 0, all = 0;
  // Vân gỗ, họa tiết có màu đáng xem hơn khúc quấn da trơn.
  for (let i = 0; i < lum.length; i++) if (Math.abs(((i / w | 0) - h / 2) * u - (i % w - w / 2) * v - pos) < width * .44) {
    colour += Math.max(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]) - Math.min(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
  }
  colour /= Math.max(1, fg.length * 4);
  if (cue) {
    // Ưu tiên ảnh có hoa văn, thân cây đủ lớn, nền gọn và phải xoay ít.
    const long = overlap * 10 / width, area = lum.reduce((n, p) => n + (p > floor + 50 ? 1 : 0), 0) / lum.length;
    let features = 0;
    for (const e of edges) if (Math.abs(e.y * u - e.x * v - pos) < width * .43 && Math.abs(e.dy * u - e.dx * v) < .8) features += e.weight;
    score = 39 * clamp((colour - 12) / 40, 0, 1) + clamp((area - .04) * 140, 0, 10) + clamp(features / (width * overlap) * 40, 0, 14) + clamp((overlap - 20) * 1.7, 0, 7)
      + 32 * Math.exp(-Math.abs(Math.log(width / 58)) * .92) + 22 * clamp((detail - at(fg, .12)) / 125, 0, 1)
      + 18 * Math.min(1, cue.score / 240) + 18 * Math.min(1, overlap / 20) + 11 * Math.min(1, long / 6) + 11 * clamp((long - 4) / 5, 0, 1)
      - 18 * clamp((at(bg, .89) - floor) / 105, 0, 1) - 9 * clamp((at(bg, .99) - floor) / 105, 0, 1)
      - 4 * Math.abs(Math.sin(2 * turn * RAD)) - clamp((long - 11) * .7, 0, 12) - clamp((11 - width) * 5, 0, 16);
  }
  // Dò không chắc hoặc phải xoay quá nhiều thì giữ ảnh như chụp, không đoán.
  const sure = !!cue && overlap >= 9 && Math.abs(turn) <= 45;
  // Nét nằm ngoài thân cây: phía sau còn món khác hoặc nền rối.
  for (const e of edges) { all += e.weight; if (Math.abs(e.y * u - e.x * v - pos) > width * .62) off += e.weight; }
  // Cây nằm từ trên trái xuống dưới phải: số phải sang góc bên kia để khỏi đè lên cây.
  const lie = cue ? deg + (sure ? turn : 0) : 0;
  return {score, clutter:off / Math.max(1, all), flip:lie > 15 && lie < 75, detail, floor, turn:sure ? turn : 0, x:sure ? clamp(.5 + (along * u - pos * v) / w, 0, 1) : .5, y:sure ? clamp(.5 + (along * v + pos * u) / h, 0, 1) : .5};
}

/* Ảnh có thấy trọn món không: vật trải rộng trong ảnh mà không chạm mép, và không phải ảnh cận đầy nét. */
async function wholeness(file) {
  const {data, info:{width:w, height:h}} = await sharp(file).resize(SIZE, SIZE, {fit:'inside'}).greyscale().blur(1).raw().toBuffer({resolveWithObject:true});
  const xs = [], ys = [];
  let rim = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (Math.hypot(data[i + 1] - data[i - 1], data[i + w] - data[i - w]) <= 14) continue;
    xs.push(x); ys.push(y);
    if (x < w * .05 || x > w * .95 || y < h * .05 || y > h * .95) rim++;
  }
  if (!xs.length) return -9;
  ys.sort((a, b) => a - b); xs.sort((a, b) => a - b);
  const span = list => at(list, .98) - at(list, .02);
  return Math.hypot(span(xs) / w, span(ys) / h) / Math.SQRT2 - 5 * rim / xs.length - xs.length / 1e4;
}
const BAG = /(^|[/. ])bao([/ ]|$)/iu;   // bao đựng không có thân tròn để dò
/* Chọn cho một món: ảnh riêng thấy trọn cây, ảnh trong khung cận hoa văn. Món một ảnh thì hai chỗ dùng chung. */
function pick(looks, bag = false) {
  const top = (list, value) => list.reduce((best, l) => value(l) > value(best) ? l : best);
  const seen = looks.filter(l => l.score);
  if (!seen.length) return {frame:'', whole:''};
  const whole = top(seen, l => l.whole), rest = seen.length > 1 ? seen.filter(l => l !== whole) : seen;
  return {frame:top(rest, l => l.score - (bag ? 0 : 35 * Math.max(0, l.clutter - .5))).name, whole:whole.name};
}

/* Mức nâng hoặc hạ sáng để các món gần bằng nhau. Giới hạn hẹp, gậy không bị đổi khác ngoài đời. */
function lifts(looks) {
  const levels = looks.map(l => l.detail).sort((a, b) => a - b), n = levels.length;
  const target = clamp((levels[(n - 1) >> 1] + levels[n >> 1]) / 2, 125, 176);
  return looks.map(l => clamp(Math.log2(target / Math.max(l.detail, 1)) * .48, -.26, .56));
}
/* Nhân đều ba kênh nên không lệch màu. Chỗ rất tối và rất sáng gần như giữ nguyên. */
function grade(rgb, lift) {
  const gains = new Float32Array(256);
  for (let i = 1; i < 256; i++) {
    const v = i / 255;
    gains[i] = clamp(1 + .45 * (2 ** lift - 1) * v / (v + .07) * (1 - v) * 1.45, .8, 255 / i);
  }
  for (let i = 0; i < rgb.length; i += 3) {
    const gain = gains[Math.max(rgb[i], rgb[i + 1], rgb[i + 2])];
    for (let j = i; j < i + 3; j++) rgb[j] = Math.round(rgb[j] * gain);
  }
}

/* Cắt một ô w × h từ ảnh gốc, cây nằm giữa và nghiêng đúng góc. Xoay ở cỡ lớn gấp đôi rồi mới thu để không mờ. */
async function tile(file, w, h, {turn, x, y}) {
  const open = input => sharp(input, {limitInputPixels:64000000}), {width, height, orientation} = await open(file).metadata();
  const [W, H] = orientation >= 5 ? [height, width] : [width, height];
  const c = Math.abs(Math.cos(turn * RAD)), s = Math.abs(Math.sin(turn * RAD)), bw = w * c + h * s, bh = w * s + h * c;
  const scale = Math.max(bw / W, bh / H), sw = Math.min(W, Math.floor(bw / scale)), sh = Math.min(H, Math.floor(bh / scale));
  const crop = open(file).rotate().extract({left:Math.round(clamp(x * W - sw / 2, 0, W - sw)), top:Math.round(clamp(y * H - sh / 2, 0, H - sh)), width:sw, height:sh});
  const finish = image => {
    if (scale < 1 / 1.3) image.sharpen({sigma:.6});
    return image.flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  };
  const size = {fit:'fill', kernel:'lanczos3', fastShrinkOnLoad:false};
  if (!turn) return finish(crop.resize(w, h, size));
  const k = clamp(1 / scale, 1, 2);
  const big = await crop.resize(Math.ceil(bw * k) + 2, Math.ceil(bh * k) + 2, size).flatten({background:'#fff'}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true});
  const spun = await sharp(big.data, {raw:big.info}).rotate(turn, {background:'#191b1d'}).raw().toBuffer({resolveWithObject:true});
  const tw = Math.min(spun.info.width, Math.round(w * k)), th = Math.min(spun.info.height, Math.round(h * k));
  return finish(sharp(spun.data, {raw:spun.info}).extract({left:(spun.info.width - tw) >> 1, top:(spun.info.height - th) >> 1, width:tw, height:th}).resize(w, h, size));
}

module.exports = {analyze, wholeness, pick, BAG, lifts, grade, tile, PLAIN:{turn:0, x:.5, y:.5}};
