'use strict';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);
const slogan = 'Một cây gậy. Một chất riêng.';
const money = price => price == null ? 'Liên hệ' : price.toLocaleString('vi-VN') + 'đ';
const route = p => '/p/' + p.code + '/';

const paths = {
  search: 'M20 20l-5-5M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0',
  down: 'M6 9l6 6 6-6',
  right: 'M9 5l7 7-7 7',
  left: 'M15 5l-7 7 7 7',
  back: 'M20 12H4m7-7-7 7 7 7',
  filter: 'M4 7h4m4 0h8M4 17h8m4 0h4M8 5h4v4H8zM12 15h4v4h-4z',
  chat: 'M5 17a9 9 0 1 1 4 3l-5 1zM8 12h.1m3.9 0h.1m3.9 0h.1',
  messenger: 'M5 17a9 9 0 1 1 4 3l-5 1zM7 14l4-5 3 3 3-2-4 5-3-3z',
};
const icon = name => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const contacts = `<nav class="contacts" aria-label="Liên hệ LC Cues">
  <a href="https://www.facebook.com/ba.long.998570/" target="_blank" rel="noopener noreferrer">${icon('messenger')}Messenger</a>
  <a href="https://zalo.me/0919448763" target="_blank" rel="noopener noreferrer">${icon('chat')}Zalo</a>
</nav>`;

function layout({ title, url, description, cover, base, body, detail = false, publishedAt }) {
  const date = publishedAt ? new Date(publishedAt) : null;
  const label = date?.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
  });
  return `<!doctype html>
<html lang="vi"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` : ''}
${cover ? `<meta property="og:image" content="${esc(base + cover.src)}">
<meta property="og:image:type" content="image/webp">
<meta property="og:image:width" content="${cover.width}">
<meta property="og:image:height" content="${cover.height}">
<meta property="og:image:alt" content="${esc(title)}">` : ''}
<meta property="og:site_name" content="LC Cues">
<meta property="og:locale" content="vi_VN">
<meta property="og:type" content="website">
<link rel="stylesheet" href="/style.css"><script src="/browser.js" defer></script>
</head><body${detail ? ' class="detail"' : ''}>
<header class="wrap top"><a class="brand" href="/">LC Cues</a>
${detail ? `<a class="back" href="/">${icon('back')}Tất cả sản phẩm</a>` : contacts}</header>
<main class="wrap">${body}</main>
<footer class="wrap"><a class="brand" href="/">LC Cues</a>${date ? `<time id="catalog-release" datetime="${date.toISOString()}">Cập nhật lúc ${esc(label)}</time>` : ''}</footer>
</body></html>`;
}

function select(id, label, values) {
  const options = values.map(v => `<option>${esc(v)}</option>`).join('');
  return `<label class="select"><select id="${id}" aria-label="${label}"><option value="">${label}</option>${options}</select>${icon('down')}</label>`;
}

function filters(all) {
  const unique = key => [...new Set(all.map(p => p[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  return `<form id="filters" role="search">
  <label class="search">${icon('search')}<input id="query" type="search" aria-label="Tìm theo tên" placeholder="Tìm theo tên sản phẩm"></label>
  <button type="button" id="toggle" aria-controls="choices" aria-expanded="false">${icon('filter')}Bộ lọc</button>
  <div id="choices">
    ${select('type', 'Loại', ['Ngọn', 'Chuôi', 'Phá', 'Nhảy', 'Phá nhảy', 'Bao', 'Nguyên cây'])}
    ${select('brand', 'Hãng', unique('brand'))}
    ${select('joint', 'Ren', unique('joint'))}
    <details id="price"><summary><span>Khoảng giá</span>${icon('down')}</summary>
      <div class="range">
        <label>Từ (đ)<input id="min" inputmode="numeric" placeholder="0"></label>
        <label>Đến (đ)<input id="max" inputmode="numeric" placeholder="Tối đa"></label>
        <p role="alert" id="error" hidden>Giá tối đa phải lớn hơn hoặc bằng giá tối thiểu.</p>
        <button type="button" id="apply">Xong</button>
      </div>
    </details>
  </div>
  <button hidden id="clear" type="reset">Xóa bộ lọc</button>
</form>`;
}

function card(p) {
  const sold = p.status === 'daban';
  return `<a class="product" href="${route(p)}" data-type="${esc(p.type)}" data-brand="${esc(p.brand)}" data-joint="${esc(p.joint)}"${sold ? '' : ` data-price="${p.webPrice ?? ''}"`}>
    <div class="cover"><img src="${p.photos[0].thumb}" width="${p.photos[0].width}" height="${p.photos[0].height}" alt="" loading="lazy"></div>
    <h3>${esc(p.name)}</h3>
    <p>${p.condition}% · Ren ${esc(p.joint)}</p>
    <strong>${sold ? 'Đã bán' : money(p.webPrice)}</strong>
  </a>`;
}

function homePage({ products, sold }, base, publishedAt) {
  const all = products.concat(sold);
  const body = `<h1 class="slogan">Một cây gậy. <em>Một chất riêng.</em></h1>
${filters(all)}
<section aria-labelledby="stock">
  <div class="listing"><h2 id="stock">Đang bán <span id="count" aria-live="polite">(${products.length})</span></h2>
  ${select('sort', 'Mới nhất', ['Giá thấp đến cao', 'Giá cao đến thấp'])}</div>
  <div class="grid" id="products">${products.map(card).join('')}</div>
  <p class="empty" id="empty"${products.length ? ' hidden' : ''}>${products.length ? 'Không có món đang bán phù hợp. Thử đổi bộ lọc hoặc từ khóa.' : 'Hiện chưa có sản phẩm đang bán.'}</p>
</section>
<details id="sold"><summary>Đã bán <span id="sold-count">(${sold.length})</span>${icon('down')}</summary>
  <div class="grid" id="past">${sold.map(card).join('')}</div>
  <p class="empty" id="no-sold"${sold.length ? ' hidden' : ''}>Chưa có món đã bán phù hợp.</p>
</details>`;
  return layout({ title: 'LC Cues · ' + slogan, url: base + '/', description: slogan, body,
    base, cover: all[0]?.photos[0], publishedAt });
}

function gallery(p) {
  const many = p.photos.length > 1;
  const images = p.photos.map((photo, i) => `<img src="${photo.src}" alt="${esc(p.name)}, ảnh ${i + 1}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}>`);
  const thumbs = many ? p.photos.map((photo, i) => `<button aria-label="Xem ảnh ${i + 1}" aria-current="${i === 0}"><img src="${photo.thumb}" alt=""></button>`) : [];
  return `<section aria-label="Ảnh sản phẩm" class="gallery">
    <div id="slides" tabindex="0" style="aspect-ratio: ${p.photos[0].width} / ${p.photos[0].height}">${images.join('')}</div>
    ${many ? `<div class="controls"><button id="prev" aria-label="Ảnh trước">${icon('left')}</button>
      <div id="thumbs">${thumbs.join('')}</div><button id="next" aria-label="Ảnh sau">${icon('right')}</button></div>` : ''}
  </section>`;
}

function productPage(p, base, publishedAt) {
  const sold = p.status === 'daban';
  const specs = [
    ['Loại', p.type], ['Hãng', p.brand], ['Tình trạng', p.condition + '%'], ['Ren', p.joint],
    ['Size ngọn', p.tipMm == null ? '' : p.tipMm.toLocaleString('vi-VN') + ' mm'],
    ['Chất liệu', p.material], ['Đầu tẩy', p.tip],
  ].filter(([, value]) => value).map(([key, value]) => `<div><dt>${key}</dt><dd>${esc(value)}</dd></div>`);
  const body = `<article>${gallery(p)}<div class="info">
    <h1>${esc(p.name)}</h1>
    <p class="amount">${sold ? 'Đã bán' : money(p.webPrice)}</p>
    <p class="description">${esc(p.description)}</p>
    <dl>${specs.join('')}<div><dt>Mã sản phẩm</dt><dd>${p.code}</dd></div></dl>
    ${contacts}
  </div></article>`;
  const summary = [sold ? 'Đã bán' : '', p.description || [p.brand, p.condition + '%', p.joint].join(' · ')].filter(Boolean).join(' · ');
  return layout({ title: p.name + ' · LC Cues', url: base + route(p), base, cover: p.photos[0],
    description: summary, detail: true, body, publishedAt });
}

function notFoundPage() {
  return layout({ title: 'Không tìm thấy trang · LC Cues', description: slogan,
    body: `<section class="missing"><h1>Không tìm thấy trang</h1><a href="/">${icon('back')}Xem các sản phẩm đang bán</a></section>` });
}

module.exports = { homePage, productPage, notFoundPage };
