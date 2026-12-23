'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { publishable } = require('./imprint');

const tokenPattern = /^[a-f0-9]{32}$/;
const canShow = r => !r.sold && publishable(r);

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
    return {token, html:comparisonPage(selected, escape, token)};
  });
}

function productCell(p, escape) {
  const photos = p.photos.map(({thumb, src}, i) =>
    `<a href="../..${escape(src)}" class="photo" aria-label="Xem ảnh ${i+1} của #${p.code}">
      <img loading="lazy" src="../..${escape(thumb)}" alt="${escape(p.name)} · Ảnh ${i+1}">
    </a>`).join('');
  return `<td><article>
    <div class="photos">${photos}</div>
    <h2><a href="../../p/${p.code}/">${escape(p.name)}</a></h2>
    <a class="detail" href="../../p/${p.code}/">Chi tiết và liên hệ</a>
  </article></td>`;
}

function productRows(products, escape) {
  const grams = n => n ? n.toLocaleString('vi-VN') + ' g' : '';
  const rows = [
    ['Giá', p => p.displayPrice ? p.displayPrice.toLocaleString('vi-VN') + ' đ' : 'Liên hệ'],
    ['Loại', p => p.type],
    ['Hãng', p => p.brand],
    ['Tình trạng', p => p.condition && p.condition + '%'],
    ['Ren', p => p.joint && (p.jointVerified === true ? p.joint : p.joint + ' · Cần kiểm tra')],
    ['Chất liệu', p => p.material],
    ['Đầu tẩy', p => p.tip],
    ['Đường kính tẩy', p => p.tipMm && p.tipMm.toLocaleString('vi-VN') + ' mm'],
    ['Kích cỡ', p => p.size],
    ['Khối lượng', p => grams(p.profile?.weightG)],
    ['Chuôi', p => grams(p.profile?.buttG)],
    ['Ngọn', p => grams(p.profile?.shaftG)],
    ['Cân bằng', p => p.profile?.balanceCm && p.profile.balanceCm.toLocaleString('vi-VN') + ' cm từ đuôi'],
    ['Mô tả', p => p.conditionNote],
    ['Đi kèm', p => p.profile?.accessories],
    ['Sửa chữa', p => p.profile?.repairs]
  ];
  return rows.map(([label, read]) => {
    const cells = products.map(read);
    if (!cells.some(Boolean)) return '';
    const common = label !== 'Giá' && new Set(cells).size === 1;
    return `<tr${common ? ' class="same"' : ''}><th scope="row">${label}</th>
      ${cells.map(value => `<td>${value ? escape(value) : '<span class="muted">Hỏi em</span>'}</td>`).join('')}</tr>`;
  }).join('');
}

function comparisonPage(products, escape, token) {
  // Trình duyệt lưu mã theo từng bộ, không cần ghi đường dẫn riêng vào bộ nhớ.
  const scope = createHash('sha256').update(token).digest('hex').slice(0,24);
  const headers = products.map(p => `<th scope="col">
    <label><input type="checkbox" value="${p.code}" aria-label="Chọn #${p.code}" hidden>#${p.code}</label>
  </th>`).join('');
  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow,noarchive">
  <meta name="referrer" content="no-referrer">
  <title>So sánh sản phẩm · LC Cues</title>
  <link rel="icon" href="../../assets/img/favicon-64.png">
  <link rel="stylesheet" href="../../assets/fonts/be-vietnam-pro.css">
  <link rel="stylesheet" href="../../assets/showroom.css">
  <link rel="stylesheet" href="../../assets/consultation.css">
  <script defer src="../../assets/consultation.js"></script>
</head>
<body>
  <main data-scope="${scope}">
    <header>
      <a href="../../"><img src="../../assets/img/logo-41-dark.webp" width="60" height="46" alt="LC Cues"></a>
      <a href="../../#hang">Xem kho cơ ↗</a>
    </header>
    <section class="head">
      <h1>So sánh sản phẩm</h1>
      <div class="options">
        <label id="differences" hidden><input type="checkbox"> Chỉ xem khác biệt</label>
        <div class="move" hidden>
          <button id="earlier" aria-label="Xem cột trước" class="icon">‹</button>
          <span id="position"></span>
          <button id="later" aria-label="Xem cột sau" class="icon">›</button>
        </div>
      </div>
    </section>
    ${!products.length ? '<p class="empty">Các sản phẩm trong danh sách này đã hết hoặc ngừng bán.</p>' : `
    <div id="sheet" role="region" aria-label="Bảng so sánh sản phẩm" tabindex="0">
      <table>
        <thead><tr><th scope="col">Mã cơ</th>${headers}</tr></thead>
        <tbody>
          <tr><th scope="row">Sản phẩm</th>${products.map(p => productCell(p,escape)).join('')}</tr>
          ${productRows(products,escape)}
        </tbody>
      </table>
    </div>
    <div id="selection" hidden>
      <span id="summary" role="status"></span>
      <button class="pill dark" id="copy" disabled>Chép tin cho Long</button>
    </div>
    <dialog id="draft" aria-labelledby="draft-title">
      <h2 id="draft-title">Gửi lựa chọn cho Long</h2>
      <p id="copy-state" role="status"></p>
      <textarea aria-label="Nội dung tin nhắn" readonly rows="5"></textarea>
      <div class="actions"><button class="pill dark" id="retry">Chép lại</button>
        <button class="pill outline" data-close>Đóng</button></div>
    </dialog>
    <dialog id="gallery" aria-labelledby="caption">
      <div class="gallery-head"><strong id="caption"></strong><button class="icon" data-close aria-label="Đóng ảnh">×</button></div>
      <div class="view"><img alt=""></div>
      <div class="controls">
        <button class="icon" id="prev" aria-label="Ảnh trước">‹</button>
        <span id="counter" role="status"></span>
        <button class="icon" id="next" aria-label="Ảnh sau">›</button>
        <button id="zoom" class="pill outline">Phóng to</button>
      </div>
    </dialog>`}
  </main>
</body>
</html>`;
}

module.exports = {comparisons, comparisonPages};
