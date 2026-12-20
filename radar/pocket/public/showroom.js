import {
  $, $$, main, api, html, icon, options, textarea, money, back, errors,
  working, onSubmit, flash, zoom, showError
} from '/common.js';

const kinds = {
  inquiry: 'Tư vấn', hunt: 'Tìm cơ', alert: 'Theo dõi', trade: 'Đổi bù',
  consign: 'Ký gửi', visit: 'Hẹn thử', hold: 'Giữ chỗ'
};
const statuses = {
  new: 'Mới', reviewing: 'Đang xử lý', confirmed: 'Đã xác nhận', shipping: 'Đang giao',
  completed: 'Hoàn tất', cancelled: 'Đã hủy', expired: 'Hết hạn'
};
const transitions = {
  new: ['reviewing', 'confirmed', 'completed', 'cancelled'],
  reviewing: ['confirmed', 'completed', 'cancelled'],
  confirmed: ['shipping', 'completed', 'cancelled'],
  shipping: ['completed', 'cancelled'],
  completed: [], cancelled: [], expired: []
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stamp = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short'
});
const time = value => value ? stamp.format(new Date(value)) : '';
const heading = item => kinds[item.kind] + (item.code ? ' · #' + item.code : '');
const field = (label, value) => value ? `<div class="line apart">
  <span class="minor">${label}</span><b>${html(value)}</b></div>` : '';

function check(item, id) {
  if (!uuid.test(item?.id) || item.id !== id || !Object.hasOwn(kinds, item.kind) ||
      !Object.hasOwn(statuses, item.status) || !Number.isSafeInteger(item.updatedAt)) {
    throw Error('Thông tin phiếu web chưa đầy đủ. Vui lòng tải lại.');
  }
}

function summary(item) {
  check(item, item.id);
  const title = [heading(item), item.name || item.contact].filter(Boolean).join(' · ');
  return `<a class="pick" href="#web/${item.id}">
    <span class="stretch"><small>${html(title)}</small>
      <strong>${html(item.message || item.contact)}</strong>
      <small>${time(item.updatedAt)}${item.photoCount ? ' · ' + html(item.photoCount) + ' ảnh' : ''}</small>
    </span>
    <span class="status ${item.status}">${statuses[item.status]}</span>${icon('next')}</a>`;
}

async function inbox(valid) {
  main.innerHTML = `<section class="desk">
    ${back('pocket','Hộp thư Pocket')}
    <div class="line apart headline"><h1>Hộp thư web</h1><small>Bản thử</small></div>
    <form id="web-filter" class="stack compact-stack">
      <div class="line">
        <input type="search" name="q" maxlength="150" aria-label="Tìm phiếu web" placeholder="Tìm khách, mã hoặc lời nhắn">
        <button type="submit" class="round" aria-label="Làm mới danh sách">${icon('reload')}</button>
      </div>
      <div class="grid">
        <select name="status" aria-label="Lọc trạng thái">${options({active:'Đang mở', '':'Mọi trạng thái', ...statuses},'active')}</select>
        <select name="kind" aria-label="Lọc loại yêu cầu">${options({'':'Mọi yêu cầu', ...kinds},'')}</select>
      </div>
      ${errors}<small id="web-count" role="status"></small>
    </form>
    <div id="web-list"></div>
    <button id="web-more" class="textlink" hidden>Tải thêm</button>
  </section>`;
  const form = $('#web-filter');
  const list = $('#web-list');
  const counter = $('#web-count');
  const more = $('#web-more');
  const seen = new Set();
  let timer, offset = 0, sequence = 0;
  async function load(append = false) {
    clearTimeout(timer);
    const current = ++sequence;
    const params = new URLSearchParams(new FormData(form));
    params.set('q', params.get('q').trim());
    params.set('offset', String(append ? offset : 0));
    $('.error', form).hidden = true;
    more.disabled = true;
    counter.textContent = 'Đang tải…';
    if (!append) {
      list.replaceChildren();
      seen.clear();
      more.hidden = true;
    }
    try {
      const page = await api('web?' + params);
      if (!valid() || current !== sequence) return;
      const rows = page.items.filter(item => !seen.has(item.id));
      list.insertAdjacentHTML('beforeend', rows.map(summary).join(''));
      for (const row of rows) seen.add(row.id);
      offset = page.offset + page.items.length;
      more.hidden = offset >= page.total || !page.items.length;
      counter.textContent = page.total ? `Đang xem ${seen.size} / ${page.total} phiếu` : 'Chưa có phiếu phù hợp.';
    } catch (error) {
      if (!valid() || current !== sequence) return;
      counter.textContent = '';
      showError(form, error);
    } finally {
      if (valid() && current === sequence) more.disabled = false;
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    load();
  };
  form.elements.kind.onchange = form.elements.status.onchange = () => load();
  form.elements.q.oninput = () => {
    clearTimeout(timer);
    sequence++;
    more.hidden = true;
    list.replaceChildren();
    counter.textContent = 'Đang tìm…';
    timer = setTimeout(() => { if (valid()) load() }, 260);
  };
  more.onclick = () => load(true);
  await load();
}

function holdInfo(item) {
  if (item.kind !== 'hold') return '';
  const hold = item.hold || {};
  const warnings = {
    replaced: 'Mã đang thuộc cây khác. Kiểm tra cây ban đầu trước khi giao.',
    removed: 'Cây đã rời kho web.',
    unknown: 'Cần đối chiếu cây khách đã giữ.'
  };
  const same = hold.state === 'same';
  const warning = same ? (hold.price !== hold.currentPrice ? 'Giá đã thay đổi. Xác nhận lại với khách.' : '')
    : warnings[hold.state] || warnings.unknown;
  return field('Cây đã giữ', hold.name) +
    field('Giá khi giữ', hold.price === undefined ? '' : money(hold.price)) +
    field('Giá hiện tại', same ? money(hold.currentPrice) : '') +
    field('Giữ đến', transitions[item.status].length ? time(item.expiresAt) : '') +
    (warning ? `<p class="warn">${html(warning)}</p>` : '');
}

function detail(item, valid, draft) {
  const path = 'web/' + item.id;
  const choices = [item.status, ...transitions[item.status]];
  const states = Object.fromEntries(choices.map(key => [key, statuses[key]]));
  const photos = Array.from({length: Math.min(item.photoCount || 0, 4)}, (_, index) =>
    `<button type="button" class="thumb"><img src="/api/${path}/photo/${index}" loading="lazy" alt="Ảnh khách gửi ${index+1}"></button>`);
  const initial = item.reply || '';
  main.innerHTML = `<section class="desk">
    ${back('web','Hộp thư web')}
    <div class="line apart headline"><h1>${html(heading(item))}</h1><small>Bản thử</small></div>
    <div class="columns">
      <section class="stack compact-stack">
        <h2>${html(item.name || item.contact)}</h2>
        ${item.name ? field('Liên hệ', item.contact) : ''}
        <p>${html(item.message)}</p>
        ${field('Ngân sách', item.budget && money(item.budget))}
        ${field('Giá mong muốn', item.asking && money(item.asking))}
        ${field('Hẹn thử', time(item.appointment))}
        ${holdInfo(item)}
        ${(item.matches || []).map(match => field('Gợi ý từ kho', '#' + match.code + ' · ' + match.reason)).join('')}
        ${photos.length ? `<div class="album">${photos.join('')}</div>` : ''}
      </section>
      <form id="web-edit" class="paper stack compact-stack">
        <small>Cập nhật ${time(item.updatedAt)} · Giờ Việt Nam</small>
        <label class="field">Trạng thái<select name="status" ${choices.length === 1 ? 'disabled' : ''}>${options(states, item.status)}</select></label>
        ${textarea('reply','Phản hồi khách sẽ thấy khi tra cứu','Chỉ nhập nội dung dành cho khách thử', initial, 1000)}
        ${draft !== undefined && draft !== initial ? `<details open><summary>Lời nháp chưa lưu</summary>
          <p>${html(draft || 'Xóa phản hồi')}</p>
          <button class="textlink" id="web-restore" type="button">Dùng lời nháp</button></details>` : ''}
        ${errors}
        <button class="btn primary" type="submit">Lưu thay đổi</button>
        <button class="textlink" id="web-reload" type="button">${icon('reload')} Tải lại yêu cầu</button>
      </form>
    </div>
  </section>`;
  for (const button of $$('.thumb', main)) {
    button.onclick = () => zoom($('img', button).src, 'Ảnh khách gửi');
  }
  const form = $('#web-edit');
  const {reply, status} = form.elements;
  const dirty = () => status.value !== item.status || reply.value.trim() !== initial;
  const restore = $('#web-restore');
  if (restore) restore.onclick = () => {
    if (reply.value !== initial && !confirm('Thay phản hồi đang soạn bằng lời nháp?')) return;
    reply.value = draft;
    reply.focus();
  };
  const lock = busy => {
    status.disabled = busy || choices.length === 1;
    reply.readOnly = busy;
    if (restore) restore.disabled = busy;
  };
  $('#web-reload').onclick = event => working(form, event.currentTarget, async () => {
    if (dirty() && !confirm('Đọc lại trạng thái mới nhất? Lời nháp sẽ hiện bên dưới phản hồi để đối chiếu.')) return;
    const previous = reply.value !== initial ? reply.value : draft;
    lock(true);
    try {
      const latest = await api(path);
      check(latest, item.id);
      if (valid()) detail(latest, valid, previous);
    } finally {
      lock(false);
    }
  });
  onSubmit(form, async () => {
    if (!dirty()) return flash('Phiếu chưa có thay đổi.');
    const next = status.value;
    if (!choices.includes(next)) throw Error('Tải lại để kiểm tra trạng thái.');
    if (next !== item.status) {
      const hold = item.kind === 'hold' && next === 'confirmed' ? ' Cây sẽ được giữ trong 24 giờ.' : '';
      if (!confirm(`Chuyển sang “${statuses[next]}” và lưu phản hồi cho khách thử?${hold}`)) return;
    }
    lock(true);
    try {
      const updated = await api(path, {updatedAt:item.updatedAt, status:next, reply:reply.value.trim()});
      check(updated, item.id);
      if (!valid()) return;
      detail(updated, valid);
      flash('Đã lưu phiếu web.');
    } catch (error) {
      throw Error(error.message + ' Lời nháp vẫn còn trong ô phản hồi.');
    } finally {
      lock(false);
    }
  });
  $('.back', main).onclick = event => {
    if (form.hasAttribute('aria-busy') || (dirty() && !confirm('Rời phiếu và bỏ thay đổi chưa lưu?'))) event.preventDefault();
  };
}

export async function showroom(id, valid) {
  if (!id) return inbox(valid);
  if (!uuid.test(id)) throw Error('Mã phiếu web chưa đúng.');
  const item = await api('web/' + id);
  check(item, id);
  if (valid()) detail(item, valid);
}
