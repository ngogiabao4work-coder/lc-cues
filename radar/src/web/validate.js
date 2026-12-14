'use strict';
const { norm } = require('../match');
const labels = {
  type: 'Loại', brand: 'Hãng', joint: 'Ren', spa: 'BU', condition: 'Tình trạng %',
  tipMm: 'Đường kính tẩy (mm)', tip: 'Đầu tẩy', material: 'Chất liệu', size: 'Kích cỡ',
  conditionNote: 'Mô tả tình trạng', full: 'Full cây'
};
const clean = value => typeof value === 'string' && !/^(chờ xác nhận|không áp dụng)$/i.test(value.trim()) ? value.trim() : '';
function specs(input) {
  const out = {};
  for (const key of Object.keys(labels)) {
    const v = input[key];
    if (key === 'spa' || key === 'full') out[key] = typeof v === 'boolean' ? v : null;
    else if (key === 'condition' || key === 'tipMm') out[key] = Number.isFinite(v) && v > 0 && v <= (key === 'condition' ? 100 : 30) ? v : null;
    else out[key] = clean(v).slice(0, key === 'conditionNote' ? 500 : 120);
  }
  return out;
}
function missing(input) {
  const p = specs(input), t = norm(p.type);
  const required = ['type', 'brand'];
  if (/bao|case|tui/.test(t)) required.push('size');
  else {
    required.push('joint', 'condition');
    if (/ngon|shaft|carbon/.test(t)) required.push('tipMm','tip','material');
    else if (/chuoi|butt/.test(t)) required.push('spa');
    else required.push('tip');
  }
  return required.filter(k => p[k] == null || p[k] === '').map(k => labels[k]);
}
function videoId(value) {
  const s = clean(value);
  const id = s.match(/^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)(?:[/?&]|$)/)?.[1] || s;
  if (!/^[\w-]{10,120}$/.test(id)) throw Error('Link video Drive không hợp lệ');
  return id;
}
module.exports = { labels, specs, missing, clean, videoId };
