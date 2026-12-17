'use strict';
/* v5.11.0 – THỊ TRƯỜNG 2 KHU (Long chốt 17/12/2026)
   khach: cách đếm cũ – chỉ người mua / bán lẻ (bỏ bài của em, Dealer, Black list, bài không phải gậy pool).
   tong : mọi bài mua bán gậy pool khác nhau Radar thấy, chia lớp: bán lẻ · Dealer · của em · Black list.
   Kèm "đường đi của số liệu" (đọc bao nhiêu lượt → còn bao nhiêu bài) để con số không bị ảo. */
const C = require('./core');

const DAY = 86400e3;
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const median = a => { const v = a.filter(x => x > 0).sort((p, q) => p - q); if (!v.length) return 0; const m = v.length >> 1; return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2); };
const LAYERS = ['le', 'dealer', 'em', 'black'];
const LAYER_NAME = { le: 'Bán lẻ', dealer: 'Dealer', em: 'Của em', black: 'Black list' };

function rowsOf(db, days, { region = '', ptype = '' } = {}) {
  const s = db.getSettings();
  const { where, args } = db._base({ days, intents: ['MUA', 'BAN'], status: 'all', includeOwn: true, region, ptype });
  const all = db.db.prepare(`SELECT id, intent, author, brand, model, ptype, region, capturedAt, postedApprox, text, price, own, copyOf, akey
    FROM posts WHERE ${where.join(' AND ')}`).all(...args);
  const dealers = db.dealerSet(s), black = db.authorList('black');
  const out = [], drop = { noise: { MUA: 0, BAN: 0 } };
  for (const r of all) {
    if (C.skipCatsOf(r.text, r.ptype || '', r.brand ? [r.brand] : []).some(c => c === 'doi' || c === 'lip' || c === 'khac')) { drop.noise[r.intent]++; continue; }
    r.layer = r.own ? 'em' : black.has(r.akey) ? 'black' : dealers.has(r.akey) ? 'dealer' : 'le';
    r.at = r.postedApprox || r.capturedAt;
    out.push(r);
  }
  return { rows: out, drop };
}

/* lượt đọc mỗi ngày của cả 4 acc + đánh dấu ngày cách quét thay đổi mạnh (so trung vị 5 ngày trước) */
function scanDays(db, from, to) {
  const rows = db.db.prepare('SELECT day, SUM(read) read, SUM(new) new FROM accstats WHERE day >= ? AND day <= ? GROUP BY day ORDER BY day').all(dayKey(from - 6 * DAY), dayKey(to));
  const marks = [];
  rows.forEach((r, i) => {
    const prev = rows.slice(Math.max(0, i - 5), i).map(x => x.read).filter(Boolean);
    if (prev.length < 3 || !r.read) return;
    const m = median(prev);
    if (m && (r.read >= m * 2 || r.read <= m / 2) && r.day >= dayKey(from) && r.day < dayKey(to)) marks.push({ day: r.day, read: r.read, before: m });
  });
  return { rows: rows.filter(r => r.day >= dayKey(from)), marks };
}

function market(db, { zone = 'khach', days = 7, region = '', ptype = '' } = {}) {
  days = Math.max(1, Math.min(60, Number(days) || 7));
  const now = Date.now(), from = now - days * DAY;
  const { rows, drop } = rowsOf(db, days, { region, ptype });
  const use = zone === 'tong' ? rows : rows.filter(r => r.layer === 'le');
  const cnt = (list, it) => list.filter(r => r.intent === it).length;

  // đường đi của số liệu (không phụ thuộc khu): đọc → khác nhau → bỏ từng lớp
  const scan = scanDays(db, from, now);
  const reads = scan.rows.reduce((a, r) => a + (r.read || 0), 0);
  const byLayer = Object.fromEntries(LAYERS.map(l => [l, { MUA: 0, BAN: 0 }]));
  for (const r of rows) byLayer[r.layer][r.intent]++;
  const total = { MUA: cnt(rows, 'MUA') + drop.noise.MUA, BAN: cnt(rows, 'BAN') + drop.noise.BAN };
  const funnel = [
    { key: 'read', name: 'Lượt Radar đọc (mọi bài, có lặp)', n: reads },
    { key: 'uniq', name: 'Bài mua bán khác nhau', MUA: total.MUA, BAN: total.BAN },
    { key: 'noise', name: '− Không phải gậy pool (tìm đối, cơ líp/3C, phụ kiện…)', MUA: drop.noise.MUA, BAN: drop.noise.BAN, minus: true },
    { key: 'em', name: '− Bài của em', ...byLayer.em, minus: true },
    { key: 'black', name: '− Black list', ...byLayer.black, minus: true },
    { key: 'dealer', name: '− Dealer', ...byLayer.dealer, minus: true },
    { key: 'le', name: '= Thị trường khách (người mua / bán lẻ)', ...byLayer.le }
  ];
  const copies = use.filter(r => r.copyOf).length;
  const noBrand = { MUA: use.filter(r => r.intent === 'MUA' && !r.brand).length, BAN: use.filter(r => r.intent === 'BAN' && !r.brand).length };

  // theo ngày
  // hôm nay chưa hết ngày → không vẽ (cột / điểm cuối tụt xuống gây hiểu lầm); số tổng vẫn tính
  const dayList = []; for (let t = from; dayKey(t) < dayKey(now); t += DAY) if (!dayList.includes(dayKey(t))) dayList.push(dayKey(t));
  if (!dayList.length) dayList.push(dayKey(now));
  const idx = new Map(dayList.map((d, i) => [d, i]));
  const blank = () => dayList.map(() => 0);
  const daily = { labels: dayList, MUA: blank(), BAN: blank(), layers: Object.fromEntries(LAYERS.map(l => [l, blank()])) };
  for (const r of use) { const i = idx.get(dayKey(r.at)); if (i === undefined) continue; daily[r.intent][i]++; if (r.intent === 'BAN') daily.layers[r.layer][i]++; }

  // hãng, loại, khu vực
  const group = (keyOf, limit = 12) => {
    const m = new Map();
    for (const r of use) { const k = keyOf(r) || '(chưa rõ)'; const o = m.get(k) || { name: k, MUA: 0, BAN: 0 }; o[r.intent]++; m.set(k, o); }
    const unk = m.get('(chưa rõ)'); m.delete('(chưa rõ)');
    let list = [...m.values()].sort((a, b) => (b.MUA + b.BAN) - (a.MUA + a.BAN));
    if (list.length > limit) { const rest = list.slice(limit - 1); list = [...list.slice(0, limit - 1), rest.reduce((a, o) => ({ name: `Khác (${rest.length})`, MUA: a.MUA + o.MUA, BAN: a.BAN + o.BAN }), { MUA: 0, BAN: 0 })]; }
    return unk ? [...list, unk] : list;
  };
  const brands = group(r => r.brand);
  const types = group(r => C.catGroup(r.ptype) || '', 10);
  const regions = group(r => r.region === 'HCM' ? 'TP.HCM' : r.region ? 'Nơi khác' : '', 4);

  // model: người tìm, người bán, giá rao / ngân sách khách (trung vị), số người bán khác nhau
  const mm = new Map();
  for (const r of use) {
    if (!r.brand || !r.model) continue;
    const k = r.brand + '|' + r.model;
    const o = mm.get(k) || { brand: r.brand, model: r.model, MUA: 0, BAN: 0, pb: [], pm: [], sellers: new Set(), dealer: 0 };
    o[r.intent]++;
    if (r.intent === 'BAN') { o.pb.push(r.price || 0); o.sellers.add(r.akey); if (r.layer === 'dealer') o.dealer++; } else o.pm.push(r.price || 0);
    mm.set(k, o);
  }
  const models = [...mm.values()].map(o => ({ brand: o.brand, model: o.model, MUA: o.MUA, BAN: o.BAN, sellers: o.sellers.size, dealer: o.dealer,
    priceBan: median(o.pb), priceMua: median(o.pm), nPriceBan: o.pb.filter(Boolean).length, nPriceMua: o.pm.filter(Boolean).length,
    ratio: o.BAN ? Math.round(o.MUA / o.BAN * 100) / 100 : null }))
    .sort((a, b) => zone === 'tong' ? (b.BAN - a.BAN || b.MUA - a.MUA) : (b.MUA - a.MUA || a.BAN - b.BAN)).slice(0, 30);

  // người bán nhiều nhất (chỉ khu tổng)
  let sellers = [];
  if (zone === 'tong') {
    const sm = new Map();
    for (const r of use) if (r.intent === 'BAN') { const o = sm.get(r.akey) || { name: r.author || '(ẩn danh)', layer: r.layer, n: 0, models: new Map() }; o.n++;
      if (r.model) o.models.set(r.model, (o.models.get(r.model) || 0) + 1); sm.set(r.akey, o); }
    const sum = [...sm.values()].reduce((a, o) => a + o.n, 0);
    sellers = [...sm.values()].sort((a, b) => b.n - a.n).slice(0, 20).map(o => ({ name: o.name, layer: o.layer, n: o.n, pct: sum ? Math.round(o.n / sum * 1000) / 10 : 0,
      top: [...o.models.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m, n]) => `${m} (${n})`) }));
  }

  return { zone, days, region, ptype, MUA: cnt(use, 'MUA'), BAN: cnt(use, 'BAN'), perDay: { MUA: Math.round(cnt(use, 'MUA') / days), BAN: Math.round(cnt(use, 'BAN') / days) },
    byLayer, layerName: LAYER_NAME, funnel, reads, copies, noBrand, daily, brands, types, regions, models, sellers, scan };
}

module.exports = { market, median, scanDays, LAYERS, LAYER_NAME };
