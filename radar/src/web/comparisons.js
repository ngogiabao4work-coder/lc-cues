'use strict';
const { randomBytes } = require('node:crypto');

const tokenPattern = /^[a-f0-9]{32}$/;
const canShow = r => !r.sold && !r.prefs.hidden && r.code && r.photos.length;

// Lưu cả id Kho và mã công khai để không thế cây khác khi STT được dùng lại.
function comparisons(settings) {
  const read = () => settings.get('comparisons', []);
  const save = links => settings.set('comparisons', links);
  function create(ids, rows) {
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 8 || new Set(ids).size !== ids.length) {
      throw Error('Chọn từ 2 đến 8 cây khác nhau.');
    }
    const available = new Map(rows.filter(canShow).map(r => [r.id, r.code]));
    const items = ids.map(id => {
      const code = available.get(id);
      if (!code) throw Error('Cây đã bán, đang ẩn hoặc thiếu ảnh hay mã. Quét lại để chọn cây khác.');
      return {id, code};
    });
    const link = {token:randomBytes(16).toString('hex'), items, createdAt:Date.now(), published:false};
    save([link, ...read()]);
    return {token:link.token};
  }
  function revoke(token) {
    const links = read();
    const link = links.find(l => l.token === token);
    if (!link) throw Error('Không tìm thấy link so sánh.');
    link.revoked = true;
    save(links);
    return {ok:true};
  }
  function published() {
    const links = read();
    if (links.some(l => l.revoked || !l.published)) {
      save(links.filter(l => !l.revoked).map(l => ({...l, published:true})));
    }
  }
  return {read, create, revoke, published};
}

function comparisonPages(links, rows, products, escape) {
  const codes = new Map(rows.filter(canShow).map(r => [r.id, r.code]));
  const catalog = new Map(products.map(p => [p.code, p]));
  return links.filter(link => !link.revoked).map(({token, items}) => {
    if (!tokenPattern.test(token)) throw Error('Mã link so sánh không hợp lệ.');
    const selected = items.filter(i => codes.get(i.id) === i.code).map(i => catalog.get(i.code)).filter(Boolean);
    return {token, html:comparisonPage(selected, escape)};
  });
}

function comparisonPage(products, escape) {
  const cards = products.map(p => {
    const facts = [
      ['Loại', p.type], ['Hãng', p.brand], ['Tình trạng', p.condition && p.condition + '%'],
      ['Ren', p.joint], ['Chất liệu', p.material], ['Đầu tẩy', p.tip],
      ['Đường kính tẩy', p.tipMm && p.tipMm + ' mm'], ['Kích cỡ', p.size],
      ['Mô tả', p.conditionNote]
    ].filter(([,value]) => value);
    const pictures = p.photos.map((photo, i) =>
      `<a href="../..${escape(photo.src)}"><img loading="lazy" src="../..${escape(photo.thumb)}" alt="${escape(p.name)} · Ảnh ${i+1}"></a>`).join('');
    const price = p.displayPrice ? p.displayPrice.toLocaleString('vi-VN') + ' đ' : 'Liên hệ';
    return `<article><div class="photos">${pictures}</div>
      <small>#${p.code} · ${p.photos.length} ảnh</small><h2>${escape(p.name)}</h2><strong>${price}</strong>
      <dl>${facts.map(([label,value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join('')}</dl>
      <a href="../../p/${p.code}/">Chi tiết và liên hệ</a></article>`;
  }).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">
    <title>So sánh sản phẩm · LC Cues</title><style>
    *{box-sizing:border-box}body{margin:auto;padding:24px 16px;max-width:1160px;font:16px/1.5 system-ui,sans-serif;background:#f8f3e8;color:#24211c}
    a{color:inherit}h1{font-size:24px}main{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
    article{padding:16px;background:#fffcf5;border-radius:16px;min-width:0;overflow-wrap:anywhere}
    .photos{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:6px;margin-bottom:8px}
    .photos a{flex:0 0 100%;scroll-snap-align:start}img{width:100%;height:280px;object-fit:contain;display:block}
    small,dt{color:#675f54}h2{margin:6px 0;font-size:18px}strong{font-size:20px}
    dl{display:grid;grid-template-columns:auto 1fr;gap:8px 16px}dd{margin:0;text-align:right}
    </style></head><body><a href="../../">LC Cues</a><h1>So sánh sản phẩm</h1>
    <main>${cards || '<p>Các sản phẩm trong danh sách này đã hết hoặc ngừng bán.</p>'}</main></body></html>`;
}

module.exports = {comparisons, comparisonPages};
