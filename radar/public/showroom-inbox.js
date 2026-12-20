'use strict';

// Chỉ tải module và truy vấn dịch vụ sau khi mở hộp thư trong Tổng quan.
window.showroomInbox = (root, products, setDirty) => {
  const kinds = {
    inquiry:'Tư vấn', hunt:'Săn cơ', alert:'Theo dõi', trade:'Lên đời',
    consign:'Ký gửi', visit:'Hẹn thử', hold:'Giữ chỗ'
  };
  const statuses = {
    new:'Mới', reviewing:'Đang xử lý', confirmed:'Đã xác nhận', shipping:'Đang giao',
    completed:'Hoàn tất', cancelled:'Đã hủy', expired:'Hết hạn'
  };
  const next = {
    new:['reviewing','confirmed','completed','cancelled'],
    reviewing:['confirmed','completed','cancelled'], confirmed:['shipping','completed','cancelled'],
    shipping:['completed','cancelled']
  };
  const date = new Intl.DateTimeFormat('vi-VN', {timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',
    month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const stamp = value => date.format(new Date(value));
  const amount = value => Number(value).toLocaleString('vi-VN') + ' đ';
  const options = values => Object.entries(values).map(([key,name]) =>
    `<option value="${esc(key)}">${esc(name)}</option>`).join('');
  const request = (action, data={}) => api('/api/web/inbox','POST',{action,...data},true);
  const q = selector => root.querySelector(selector);
  const indexed = new Map(products.map(p => [p.code,p]));
  const limit = 12;
  let offset = 0, busy = false, editing, unsaved = false;
  let filter = {status:'active',kind:'',q:'',code:''};

  root.innerHTML = `<div class="wbar"><h2>Yêu cầu từ website</h2>
    <div class="wa"><button class="btn" type="button" data-box="compare">Đối chiếu kho</button>
    <button class="btn" type="button" data-box="refresh">Làm mới hộp thư</button>
    <button class="btn" type="button" data-web="reload">Đóng hộp thư</button></div></div>
    <div class="inbox-compare" role="status" hidden></div>
    <div class="inbox-stats"></div>
    <form class="wa inbox-filter">
      <label>Nhu cầu<select name="kind">${options({'':'Tất cả',...kinds})}</select></label>
      <label>Trạng thái<select name="status">${options({active:'Đang mở','':'Tất cả',...statuses})}</select></label>
      <label>Mã cây<input name="code" placeholder="Ví dụ 007" maxlength="10" pattern="([kK])?[0-9]{1,9}"></label>
      <label>Từ khóa<input type="search" name="q" placeholder="Tên, liên hệ, nội dung" maxlength="150"></label>
      <button type="submit" class="btn">Lọc</button>
      <button type="button" class="btn" data-box="reset">Đặt lại</button>
    </form>
    <div class="inbox-note" role="status"></div>
    <div class="inbox-split"><div class="inbox-list"></div><div class="inbox-detail" hidden></div></div>`;

  const note = q('.inbox-note');
  const detail = q('.inbox-detail');
  const filters = q('.inbox-filter');
  function message(value, error=false) {
    note.textContent = value;
    note.classList.toggle('down',error);
    if (error) note.scrollIntoView({block:'nearest'});
  }

  function dirty(on) {
    unsaved = on;
    if (root.isConnected) setDirty(on);
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy','true');
    root.inert = true;
    message('Đang xử lý…');
    try { await work(); }
    catch (error) { message(error.message,true); }
    finally {
      busy = false;
      root.inert = false;
      root.removeAttribute('aria-busy');
    }
  }

  const dimensions = {topic:'Theo nhu cầu',code:'Mã hàng',brand:'Hãng',model:'Dòng cơ',type:'Loại'};
  const scope = {dimension:'topic',mode:'all',query:''};
  function market(report) {
    const host = q('.inbox-market');
    const section = document.createElement('details');
    section.open = !!host.querySelector('details[open]');
    const summary = report.hasCatalog ? report.waiting + ' liên hệ chưa có cây khớp' : 'Chưa đọc được kho';
    section.innerHTML = `<summary>Đang tìm hoặc theo dõi · ${report.count} liên hệ · ${summary}</summary>
      <div class="wa">
        <label>Nhóm<select name="dimension">${options(dimensions)}</select></label>
        <label>Đối chiếu<select name="mode">${options({all:'Tất cả',waiting:'Cần tìm thêm',ready:'Có gợi ý'})}</select></label>
        <label>Tìm nhóm<input type="search" name="query" placeholder="Peri, PS05, 064…"></label>
      </div>
      <p class="mut">Ưu tiên nhóm có nhiều liên hệ săn cơ chưa có cây khớp. Mỗi liên hệ tính một lần trong từng nhóm. Các yêu cầu theo dõi chỉ tính vào tổng. Ngân sách là mức tối đa khách nêu.</p>
      <div class="wa" data-groups></div>
      <button class="btn" type="button" data-more>Xem thêm</button>`;
    host.replaceChildren(section);
    const list = section.querySelector('[data-groups]');
    const more = section.querySelector('[data-more]');
    const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replaceAll('đ','d');
    let limit = 6;
    function draw() {
      const term = normalize(scope.query.trim());
      const groups = report.topics.filter(g => g.dimension === scope.dimension && normalize(g.label).includes(term)
        && (scope.mode !== 'waiting' || g.waiting) && (scope.mode !== 'ready' || g.codes.length));
      more.hidden = groups.length <= limit;
      list.innerHTML = groups.slice(0,limit).map(group => {
        const budget = [...new Set([group.minBudget,group.maxBudget].filter(Boolean))].map(amount).join(' – ');
        const suggestions = group.codes.map(code => '#' + esc(code)).join(', ');
        const examples = group.examples.map((id,i) =>
          `<button class="btn" data-box="read" data-id="${esc(id)}" type="button">Yêu cầu ${i+1}</button>`);
        return `<div class="inbox-demand"><strong>${esc(group.label)} · ${group.count} liên hệ</strong>
          ${group.waiting ? `<div>${group.waiting} cần tìm thêm</div>` : ''}
          ${budget ? `<div>Ngân sách ${budget}</div>` : ''}
          ${suggestions ? `<div>Gợi ý ${suggestions}</div>` : ''}
          <div class="wa">${examples.join('')}</div></div>`;
      }).join('') || '<small>Chưa có nhóm phù hợp.</small>';
    }
    for (const control of section.querySelectorAll('select,input')) {
      control.value = scope[control.name];
      control.oninput = () => {
        scope[control.name] = control.value;
        limit = 6;
        draw();
      };
    }
    more.onclick = () => { limit += 6; draw(); };
    section.ontoggle = () => { if (section.open) draw(); };
    if (section.open) draw();
  }

  function stats(report) {
    if (!q('.inbox-market')) q('.inbox-stats').innerHTML = '<div class="wa" data-summary></div><div class="inbox-market"></div>';
    q('[data-summary]').innerHTML = `<b>${esc(report.byStatus.new || 0)} mới</b>
      <span>${esc(report.active)} đang mở</span>
      <span>${esc(report.held)} mã đang giữ</span>
      <span>${esc(report.total)} yêu cầu</span>`;
    if (report.overview) {
      if (report.overview.count) market(report.overview);
      else q('.inbox-market').replaceChildren();
      return;
    }
    const demand = report.demand.map(row => {
      const product = indexed.get(row.code);
      const budget = [...new Set([row.minBudget,row.maxBudget].filter(Boolean))].map(amount).join(' – ');
      return `<button type="button" class="inbox-demand" data-box="demand" data-code="${esc(row.code)}">
        <strong>#${esc(row.code)} · ${esc(row.count)} khách</strong> ${budget}
        <small>${product ? 'Bản trên máy · ' + esc(product.name) : 'Chưa có trong bản trên máy'}</small></button>`;
    }).join('');
    q('.inbox-market').innerHTML = demand ? `<details><summary>Khách đang tìm hoặc theo dõi · ${report.demand.length} mã</summary>
      <div class="wa">${demand}</div></details>` : '';
  }

  async function compareCatalog() {
    const host = q('.inbox-compare');
    host.hidden = true;
    const {local,remote,rows} = await request('compare');
    const summary = 'Bản xem thử ' + local + ' cây · Máy chủ ' + remote + ' cây';
    const price = item => item ? esc(item.name) + ' · ' + (item.price ? amount(item.price) : 'Hỏi giá') : '—';
    const differences = rows.map(row => `<div class="inbox-demand">
      <b>#${esc(row.code)} · ${esc(row.reasons.join(', '))}</b>
      <div>Máy · ${price(row.local)}</div><div>Máy chủ · ${price(row.remote)}</div>
    </div>`);
    host.innerHTML = differences.length
      ? `<details open><summary>${summary} · ${rows.length} mã cần xem</summary>${differences.join('')}</details>`
      : `<div>${summary} · Khớp mã, cây, tên và giá đang bán.</div>`;
    host.hidden = false;
    message('');
  }

  function rows(result) {
    const items = result.items.map(item => `<button type="button" class="inbox-row"
        data-box="read" data-id="${esc(item.id)}" aria-pressed="${editing?.id===item.id}">
      <span><b>${esc(kinds[item.kind])} ${item.code ? '#' + esc(item.code) : ''}</b>
        <small>${esc(item.name || item.contact)} · ${stamp(item.createdAt)}</small></span>
      <span class="${item.status==='new'?'up':'mut'}">${esc(statuses[item.status])}</span>
      </button>`);
    q('.inbox-list').innerHTML = items.join('') +
      `<div class="wbar"><small>${items.length ? `${offset+1}–${offset+items.length} / ${result.total}` : 'Chưa có yêu cầu phù hợp.'}</small>
      <div class="wa">${offset ? '<button class="btn" type="button" data-box="prev">Trước</button>' : ''}
      ${offset+limit < result.total ? '<button class="btn" type="button" data-box="next">Sau</button>' : ''}</div></div>`;
  }

  function holdInfo(hold) {
    const price = value => value ? amount(value) : 'Hỏi giá';
    const lines = [];
    if (hold.name || hold.price) lines.push('Lúc giữ · ' + [hold.name, price(hold.price)].filter(Boolean).join(' · '));
    if (hold.state === 'same' && hold.price !== hold.currentPrice) {
      lines.push('Giá web hiện tại · ' + price(hold.currentPrice) + '. Kiểm tra lại với khách trước khi chốt.');
    }
    if (hold.state === 'removed') lines.push('Cây đã rời danh sách đang bán.');
    if (hold.state === 'replaced') lines.push('Mã này hiện thuộc cây khác. Đối chiếu cây ban đầu trước khi giao.');
    if (hold.state === 'unknown') lines.push('Chưa đối chiếu được cây lúc giữ. Kiểm tra lại trước khi chốt.');
    return lines.map(line => '<div><b>' + esc(line) + '</b></div>').join('');
  }

  function show(item) {
    editing = item;
    dirty(false);
    detail.hidden = !item;
    for (const button of root.querySelectorAll('.inbox-row')) {
      button.setAttribute('aria-pressed',button.dataset.id === item?.id);
    }
    if (!item) {
      detail.replaceChildren();
      return;
    }
    const product = indexed.get(item.code);
    const photos = Array.from({length:item.photoCount},(_,index) => {
      const url = '/api/web/inbox/photo?' + new URLSearchParams({id:item.id,index});
      return `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="Ảnh khách gửi ${index+1}" loading="lazy"></a>`;
    });
    const states = Object.fromEntries([item.status,...(next[item.status] || [])].map(key => [key,statuses[key]]));
    const row = (label,value) => value ? `<div><span class="mut">${label}</span> ${esc(value)}</div>` : '';
    detail.innerHTML = `<div class="wbar"><b>${esc(kinds[item.kind])} ${item.code ? '#' + esc(item.code) : ''}</b>
      <button type="button" class="btn" data-box="reload">Tải lại yêu cầu</button></div>
      ${item.hold ? holdInfo(item.hold) : row('Bản trên máy',product?.name)}
      ${(item.matches || []).map(match => row('Gợi ý từ kho web', '#' + match.code + ' · ' + match.reason)).join('')}
      ${row('Khách',item.name)}${row('Liên hệ',item.contact)}
      ${row('Ngân sách',item.budget && amount(item.budget))}
      ${row('Giá mong muốn',item.asking && amount(item.asking))}
      ${row('Hẹn thử',item.appointment && stamp(item.appointment))}
      ${row('Giữ đến',item.expiresAt && next[item.status] && stamp(item.expiresAt))}
      <p>${esc(item.message)}</p><div class="wa">${photos.join('')}</div>
      <form class="inbox-answer">
        <label>Trạng thái<select name="status">${options(states)}</select></label>
        <label>Phản hồi khách sẽ thấy khi tra cứu<textarea rows="3" name="reply" maxlength="1000">${esc(item.reply)}</textarea></label>
        <div class="wbar"><small>Cập nhật ${stamp(item.updatedAt)} · Giờ Việt Nam</small>
          <button type="submit" class="btn pri" disabled>Lưu thay đổi</button></div>
      </form>`;
  }

  async function refresh(selection, position=0, savedItem=null) {
    const [list,summary] = await Promise.allSettled([
      request('list',{...selection,offset:position,limit}),request('stats')
    ]);
    if (list.status === 'rejected') throw list.reason;
    q('.inbox-compare').hidden = true;
    filter = selection;
    offset = position;
    for (const [key,value] of Object.entries(filter)) filters.elements[key].value = value;
    if (summary.status === 'fulfilled') stats(summary.value);
    else q('.inbox-stats').textContent = 'Chưa tải được thống kê.';
    // Lọc, phân trang và làm mới chỉ đổi danh sách. Giữ đúng người nhận
    // và mốc updatedAt gốc để máy chủ vẫn phát hiện sửa cùng lúc ở hai cửa sổ.
    if (unsaved) {
      rows(list.value);
      const row = list.value.items.find(item => item.id === editing.id);
      if (row && row.updatedAt !== editing.updatedAt) {
        message('Yêu cầu đang soạn vừa thay đổi. Hãy tải lại trước khi lưu.',true);
      } else {
        message(row ? 'Đã giữ bản nháp.' : 'Yêu cầu đang soạn nằm ngoài danh sách này. Bản nháp vẫn còn.');
      }
      return;
    }
    show(savedItem);
    rows(list.value);
    message(savedItem ? 'Đã lưu. Khách có thể xem phản hồi khi tra cứu.' : '');
  }

  async function save(form) {
    const status = form.elements.status.value;
    const reply = form.elements.reply.value.trim();
    if (status !== editing.status) {
      const extra = editing.kind === 'hold' && status === 'confirmed' ? ' Cây sẽ được giữ trong 24 giờ.' : '';
      if (!confirm('Chuyển sang “'+statuses[status]+'” và lưu phản hồi cho khách?'+extra)) {
        message('');
        return;
      }
    }
    const saved = await request('update',{id:editing.id,updatedAt:editing.updatedAt,status,reply});
    show(saved);
    try { await refresh(filter,offset,saved); }
    catch { message('Đã lưu. Làm mới hộp thư để cập nhật danh sách.',true); }
  }

  const discard = () => !unsaved || confirm('Bỏ thay đổi chưa lưu trong yêu cầu này?');
  root.addEventListener('input', event => {
    event.stopPropagation();
    const form = event.target.closest('.inbox-answer');
    if (!form) return;
    dirty(form.elements.status.value !== editing.status || form.elements.reply.value.trim() !== editing.reply);
    form.querySelector('button[type=submit]').disabled = !unsaved;
  });
  root.addEventListener('submit', event => {
    event.stopPropagation();
    event.preventDefault();
    if (event.target === filters) {
      run(() => refresh(Object.fromEntries(new FormData(filters))));
    } else if (unsaved) run(() => save(event.target));
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-box]');
    if (!button) return;
    const action = button.dataset.box;
    if (action === 'compare') return run(compareCatalog);
    if (unsaved && action === 'read' && button.dataset.id === editing.id) {
      detail.scrollIntoView({block:'nearest'});
      return;
    }
    if ((action === 'read' || action === 'reload') && !discard()) return;
    run(async () => {
      if (action === 'read' || action === 'reload') {
        show(await request('detail',{id:button.dataset.id || editing.id}));
        message('');
        detail.scrollIntoView({block:'nearest'});
        return;
      }
      if (action === 'demand' || action === 'reset') {
        return refresh({status:'active',kind:'',q:'',code:button.dataset.code || ''});
      }
      const pageDelta = action === 'prev' ? -limit : action === 'next' ? limit : 0;
      return refresh(filter,offset + pageDelta);
    });
  });
  run(() => refresh(filter));
};
