'use strict';

(() => {
  const root = document.getElementById('sales');
  if (!root) return;
  const $sl = id => document.getElementById(id);
  const detail = $sl('sl_detail');
  const labels = { new: 'Mới', contacted: 'Đã liên hệ', quoted: 'Đã báo giá', deposit: 'Đã cọc', won: 'Đã chốt', lost: 'Mất cơ hội' };
  const sources = { radar: 'Radar', comment: 'Bình luận', publication: 'Đăng bài' };
  const state = { agenda: 'all', mode: 'inbox', source: '', stage: 'open', q: '', offset: 0, selected: '', listSeq: 0, detailSeq: 0 };
  const quoteCurrency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
  const DT = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  const time = t => t ? DT.format(t) : 'Chưa có';
  const price = n => saleInput.formatPrice(n) || 'Chưa có giá';
  const endpoint = (url, params) => url + '?' + new URLSearchParams(params);
  const moneyInput = (name, value) => `<input name="${name}" type="number" step="1" min="0" inputmode="numeric" value="${value || ''}">`;
  const options = (items, value) => items.map(([key, title]) => `<option value="${esc(key)}"${key === value ? ' selected' : ''}>${esc(title)}</option>`).join('');
  const chip = stage => `<span class="tag sales-stage" data-stage="${esc(stage)}">${esc(labels[stage] || stage)}</span>`;
  const showMessage = (element, text, error = false) => {
    element.textContent = text;
    element.dataset.error = error ? '1' : '0';
  };
  function localDate(t) {
    if (!t) return '';
    const date = new Date(t);
    return new Date(t - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  function safeLink(value) {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' ? u.href : '';
    } catch { return ''; }
  }
  function syncLabel(label, item) {
    const text = !item.configured ? 'Chưa cấu hình' : item.busy ? 'Đang tải kho…' : item.error ? item.error : 'Cập nhật ' + time(item.lastAt);
    const stale = item.error && item.lastAt ? ' · bản lưu ' + time(item.lastAt) : '';
    const incomplete = item.incomplete ? ' · ' + item.incomplete + ' món thiếu thông tin' : '';
    return `<span><strong>${label}</strong> · <span class="${item.error ? 'down' : 'mut'}">${esc(text + stale + incomplete)}</span></span>`;
  }
  function updateOrder(latest, element = detail.querySelector('[data-order-sync]')) {
    if (!element?.isConnected || Number(element.dataset.orderSync) !== latest.id) return;
    if (latest.cancelledAt) return openLead(Number(element.dataset.orderLead), false);
    saleRecord.paintSteps(element, latest);
    element.dataset.pending = Number(saleRecord.pending(latest));
    detail.querySelector('[data-retry-order]').hidden = !canRetryNotion(latest);
    detail.querySelector('[data-cancel-order]').hidden = !latest.canCancel;
    detail.querySelector('[data-undo-order]').hidden = latest.notionState !== 'sent';
  }
  async function loadSync() {
    try {
      const s = await api('/api/inventory/sync', 'GET', null, true);
      $sl('sl_sync').innerHTML = syncLabel('Notion', s.notion) + syncLabel('Drive', s.drive);
      const customers = $sl('sl_notionCustomers');
      const customerUrl = safeLink(s.notion.customerUrl);
      if (customerUrl) customers.href = customerUrl;
      else customers.removeAttribute('href');
      customers.hidden = !customerUrl;
      const order = detail.querySelector('[data-order-sync]');
      if (order?.dataset.pending === '1') {
        const latest = await api(endpoint('/api/sales/order-sync', { id: order.dataset.orderSync }), 'GET', null, true);
        await updateOrder(latest, order);
      }
    } catch { $sl('sl_sync').textContent = 'Chưa đọc được trạng thái đồng bộ. Bấm Đồng bộ kho để thử lại.'; }
  }
  async function syncNow() {
    const button = $sl('sl_syncNow');
    button.disabled = true; ButtonUI.busy(button, true);
    button.textContent = 'Đang đồng bộ…';
    try {
      const s = await api('/api/inventory/sync', 'GET', null, true);
      const jobs = [];
      if (s.notion.configured) jobs.push(api('/api/items/sync', 'POST', {}, true));
      if (s.drive.configured && !s.notion.configured) jobs.push(api('/api/drive/scan', 'POST', {}, true));
      if (!jobs.length) { flash('Cấu hình kho Notion hoặc đường dẫn Drive trước'); return; }
      const results = await Promise.allSettled(jobs);
      const failed = results.find(r => r.status === 'rejected');
      if (failed && s.drive.configured) await api('/api/drive/scan', 'POST', {}, true).catch(() => {});
      if (failed) flash(failed.reason.message, 5000, true);
      else flash('Đã cập nhật kho');
    } catch (err) { flash(err.message, 5000, true); }
    finally { await loadSync(); button.disabled = false; ButtonUI.busy(button, false); button.textContent = 'Đồng bộ kho'; }
  }

  const list = $sl('sl_list');
  const appointments = { all: 'Tất cả', late: 'Quá hẹn', today: 'Còn hôm nay', later: 'Từ mai' };
  const datePart = t => localDate(t).slice(0, 10);
  function shortTime(t) {
    const [day, clock] = localDate(t).split('T');
    return clock + ' · ' + day.split('-').reverse().slice(0, day.slice(0,4) === datePart(Date.now()).slice(0,4) ? 2 : 3).join('/');
  }
  function dueGroup(row, now) {
    if (!row.nextAt || ['lost','won'].includes(row.stage)) return '';
    if (row.nextAt <= now) return 'late';
    return datePart(row.nextAt) === datePart(now) ? 'today' : 'later';
  }
  function nextLabel(row, now) {
    const key = dueGroup(row, now);
    if (!key) return ['lost','won'].includes(row.stage) ? 'Đã đóng' : 'Chưa hẹn';
    const text = key === 'today' ? 'Hôm nay ' + localDate(row.nextAt).slice(11)
      : (key === 'late' ? 'Quá hẹn · ' : '') + shortTime(row.nextAt);
    return `<span data-due="${key}" title="${time(row.nextAt)}">${svgIco('clock')}${text}</span>`;
  }

  // The list API only knows when the profile was edited. Keep explicit contact marks
  // separate on this browser, without copying customer names, messages or links.
  const contactKey = id => 'lcr_contact_at:' + id;
  function contactTime(id) {
    try {
      const value = Number(localStorage.getItem(contactKey(id)));
      if (Number.isSafeInteger(value) && value > 0 && value <= Date.now()) return shortTime(value);
    } catch { /* Storage may be disabled. */ }
    return 'Chưa ghi nhận';
  }
  function markContact(button) {
    const id = button.dataset.contact, key = contactKey(id);
    try {
      const previous = localStorage.getItem(key);
      if (button.dataset.undo !== undefined) {
        if (previous !== button.dataset.stamp) return flash('Mốc liên hệ đã đổi. Mở lại hồ sơ để kiểm tra.');
        if (button.dataset.undo) localStorage.setItem(key, button.dataset.undo);
        else localStorage.removeItem(key);
        delete button.dataset.undo;
        button.textContent = 'Vừa liên hệ';
      } else {
        const stamp = String(Date.now());
        localStorage.setItem(key, stamp);
        button.dataset.undo = previous || '';
        button.dataset.stamp = stamp;
        button.textContent = 'Hoàn tác';
      }
      root.querySelectorAll('[data-last-contact="' + id + '"]').forEach(el => { el.textContent = contactTime(id); });
    } catch { flash('Không lưu được giờ liên hệ. Kiểm tra quyền lưu trên trình duyệt.', 5000, true); }
  }

  function renderFilters() {
    const f = $sl('sl_filters');
    const isInbox = state.mode === 'inbox';
    root.querySelectorAll('[data-sales-mode]').forEach(b => {
      const active = b.dataset.salesMode === state.mode;
      b.classList.toggle('on', active);
      b.setAttribute('aria-pressed', String(active));
    });
    f.innerHTML = isInbox
      ? `<label class="sales-filter">Nguồn trong 14 ngày<select id="sl_source">${options([['','Tất cả nguồn'], ...Object.entries(sources)], state.source)}</select></label>`
      : `<div class="sales-filter sl-search">
          <label>Giai đoạn<select id="sl_stage">${options([['open','Đang mở'],['all','Tất cả'], ...Object.entries(labels)], state.stage)}</select></label>
          <label>Tìm khách hoặc món<input id="sl_q" type="search" placeholder="Tên khách, tên món" maxlength="160" value="${esc(state.q)}"></label>
        </div>
        <div class="sl-agenda" id="sl_agenda" role="group" aria-label="Lọc lịch hẹn"${['won','lost'].includes(state.stage) ? ' hidden' : ''}>
          ${Object.entries(appointments).map(([key,label]) => `<button type="button" class="btn btn-sm" data-agenda="${key}" aria-pressed="${key === state.agenda}">${label}<span></span></button>`).join('')}
        </div>`;
  }
  function leadRow(r, now) {
    const product = r.itemName || 'Chưa gắn món';
    return `<button type="button" class="sales-row sl-customer" data-lead="${r.id}" aria-current="${state.selected === 'lead:' + r.id}">
      <strong>${esc(r.name)}</strong>
      <span class="sales-product">${esc(product)}${r.quote ? ` <small>· ${price(r.quote)}</small>` : ''}</span>
      <small class="sl-last" title="Giờ liên hệ được đánh dấu trên trình duyệt này"><span>Liên hệ cuối · </span><span data-last-contact="${r.id}">${contactTime(r.id)}</span></small>
      <small class="sl-next">${nextLabel(r, now)}</small>${chip(r.stage)}
    </button>`;
  }
  function inboxRow(r) {
    const text = (r.text || '').replace(/\s+/g, ' ');
    const question = text.length > 240 ? text.slice(0, 240).trimEnd() + '…' : text;
    return `<button type="button" class="sales-row sl-source" data-sales-source="${esc(r.source)}" data-sales-id="${esc(r.sourceId)}" aria-current="${state.selected === r.source + ':' + r.sourceId}">
      <strong>${esc(r.name || 'Khách chưa rõ tên')}</strong>
      <span class="sales-question">${esc(question || 'Chưa đọc được nội dung')}</span>
      <span class="sales-product">${esc(r.product || 'Chưa rõ món')}</span>
      <small>${esc(sources[r.source])} · ${r.seenAt ? shortTime(r.seenAt) : 'Chưa rõ giờ'}</small></button>`;
  }
  let currentPage;
  function paintList(page, refresh = false) {
    const { inbox, data, filtered, offset } = page, now = Date.now();
    const pag = $sl('sl_pages');
    let rows = data.rows, more = data.more;
    if (!inbox) {
      const grouped = rows.map(r => dueGroup(r, now));
      const signature = datePart(now) + grouped.join('|');
      if (refresh && signature === page.signature) return;
      page.signature = signature;
      const complete = filtered || (!offset && !more);
      for (const b of root.querySelectorAll('[data-agenda]')) {
        const key = b.dataset.agenda;
        b.setAttribute('aria-pressed', String(key === state.agenda));
        b.querySelector('span').textContent = complete && key !== 'all' ? ' ' + grouped.filter(g => g === key).length : '';
      }
      if (filtered) {
        const matches = rows.filter((r,i) => grouped[i] === state.agenda);
        state.offset = Math.min(offset, Math.floor(Math.max(0, matches.length - 1) / 50) * 50);
        more = matches.length > state.offset + 50;
        rows = matches.slice(state.offset, state.offset + 50);
      }
    }
    const columns = inbox ? ['Khách hàng','Nội dung hỏi','Món quan tâm','Nguồn · Thời gian']
      : ['Khách hàng','Món quan tâm','Liên hệ cuối','Lịch hẹn','Giai đoạn'];
    const heading = `<div class="sl-head ${inbox ? 'sl-source' : 'sl-customer'}" aria-hidden="true">${columns.map(c => '<span>' + c + '</span>').join('')}</div>`;
    const empty = inbox ? 'Hết nguồn mới ở bộ lọc này. Bài hỏi mua mới sẽ hiện sau lần quét tiếp theo.'
      : filtered ? 'Không có lịch hẹn khớp bộ lọc. Chọn Tất cả để xem lại hồ sơ.'
        : 'Chưa có hồ sơ khớp bộ lọc. Chọn khách từ Nguồn mới để bắt đầu.';
    const prev = list.scrollTop, active = list.contains(document.activeElement) && document.activeElement.dataset.lead;
    list.innerHTML = rows.length ? heading + rows.map(r => inbox ? inboxRow(r) : leadRow(r, now)).join('') : `<p class="mut">${empty}</p>`;
    list.scrollTop = refresh ? prev : 0;
    if (active) list.querySelector('[data-lead="' + active + '"]')?.focus({preventScroll:true});
    pag.innerHTML = state.offset || more ? `<button type="button" class="btn" data-sales-page="-1"${state.offset ? '' : ' disabled'}>Trang trước</button><span>Trang ${state.offset / 50 + 1}</span><button type="button" class="btn" data-sales-page="1"${more ? '' : ' disabled'}>Trang sau</button>` : '';
  }
  async function loadList(keepPosition = false) {
    clearTimeout(searchTimer);
    const seq = ++state.listSeq, inbox = state.mode === 'inbox', offset = state.offset;
    const filtered = !inbox && state.agenda !== 'all';
    const query = inbox ? { offset, source: state.source } : { offset: filtered ? 0 : offset, stage: state.stage, q: state.q };
    const path = inbox ? '/api/sales/inbox' : '/api/sales/leads';
    list.setAttribute('aria-busy', 'true');
    if (keepPosition !== true) {
      $sl('sl_pages').replaceChildren();
      list.textContent = 'Đang tải danh sách…';
    }
    try {
      const data = await api(endpoint(path, query), 'GET', null, true);
      if (seq !== state.listSeq) return;
      // The server places every open appointment before rows with no active appointment.
      // Read further pages only for an explicit schedule filter, never one request per customer.
      while (filtered && data.more && data.rows.length && dueGroup(data.rows.at(-1), Date.now())) {
        if (query.offset >= 100000) throw new Error('Vượt giới hạn danh sách');
        query.offset += 50;
        const next = await api(endpoint(path, query), 'GET', null, true);
        if (seq !== state.listSeq) return;
        data.rows.push(...next.rows);
        data.more = next.more && !!next.rows.length;
      }
      if (!filtered && !data.rows.length && offset) { state.offset = Math.max(0, offset - 50); return loadList(); }
      currentPage = { inbox, data, filtered, offset };
      paintList(currentPage, keepPosition === true);
    } catch {
      if (seq === state.listSeq) {
        currentPage = null;
        list.textContent = 'Chưa tải được khách. Bấm Làm mới danh sách để thử lại.';
        $sl('sl_pages').innerHTML = '<button type="button" class="btn" data-sales-page="0">Làm mới danh sách</button>';
      }
    } finally { if (seq === state.listSeq) list.removeAttribute('aria-busy'); }
  }
  const backButton = `<button type="button" class="btn btn-sm" data-sl-back>${svgIco('chevron-left')}Danh sách</button>`;
  let returnY;
  function selectRow(key) {
    if (key && !state.selected && innerWidth <= 1050) returnY = window.scrollY;
    state.selected = key;
    root.classList.toggle('sl-open', !!key);
    for (const row of list.querySelectorAll('.sales-row')) {
      const id = row.dataset.lead ? 'lead:' + row.dataset.lead : row.dataset.salesSource + ':' + row.dataset.salesId;
      row.setAttribute('aria-current', String(key === id));
    }
  }
  function backToList() {
    ++state.detailSeq;
    const selected = list.querySelector('[aria-current="true"]');
    selectRow('');
    detail.replaceChildren();
    const target = selected || root.querySelector('[data-sales-mode].on');
    target.focus({preventScroll:true});
    if (innerWidth <= 1050 && returnY != null) window.scrollTo({top:returnY,behavior:'instant'});
    returnY = null;
    const bounds = target.getBoundingClientRect();
    if (bounds.top < 125 || bounds.bottom > innerHeight) target.scrollIntoView({block:'center',behavior:'instant'});
    else if (innerWidth > 1050) target.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  function focusDetail() {
    detail.focus({ preventScroll: true });
    if (innerWidth <= 1050 || detail.getBoundingClientRect().top < 65) detail.scrollIntoView({ block: 'start',behavior:'instant' });
    if (innerWidth > 1050) {
      const row = list.querySelector('[aria-current="true"]');
      if (row) {
        const y = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (y < 0 || y + row.offsetHeight > list.clientHeight) list.scrollTop += y - list.clientHeight / 3;
      }
    }
  }
  function loadError(err) {
    detail.innerHTML = backButton + '<p role="alert">' + esc(err.message) + ' Quay lại danh sách và mở lại.</p>';
    focusDetail();
  }
  function profileKey(form) {
    return new URLSearchParams(new FormData(form)).toString();
  }
  let savedProfile;
  function checkDraft() {
    const form = $sl('sl_edit');
    if (!form) return;
    const dirty = profileKey(form) !== savedProfile || !!form.querySelector(':invalid');
    for (const button of detail.querySelectorAll('[data-record-lead],#sl_copyQuote')) button.disabled = !!dirty;
    $sl('sl_draft').hidden = !dirty;
    $sl('sl_reminder').hidden = form.elements.stage.value === 'lost';
    $sl('sl_depositField').hidden = form.elements.stage.value !== 'deposit';
  }
  function editAppointment(action) {
    const input = $sl('sl_edit').elements.nextAt;
    const date = new Date();
    if (action === 'tomorrow') {
      date.setDate(date.getDate() + 1);
      date.setHours(9, 0, 0, 0);
    } else date.setTime(date.getTime() + 3600000);
    input.value = action === 'clear' ? '' : localDate(date.getTime());
    input.dispatchEvent(new Event('input', {bubbles:true}));
  }
  function validateProfile(form) {
    const { name, stage, itemId, quote, deposit, nextAt } = form.elements;
    let field, error;
    if (!name.value.trim()) [field, error] = [name, 'Nhập tên khách.'];
    else if (['quoted','deposit'].includes(stage.value) && !itemId.value) [field, error] = [itemId, 'Chọn món đã báo giá cho khách.'];
    else if (['quoted','deposit'].includes(stage.value) && !Number(quote.value)) [field, error] = [quote, 'Nhập giá báo lớn hơn 0.'];
    else if (stage.value === 'deposit' && (!Number(deposit.value) || +deposit.value > +quote.value)) [field, error] = [deposit, 'Nhập tiền cọc lớn hơn 0 và không vượt giá báo.'];
    else if (stage.value !== 'lost' && nextAt.value && !(nextAt.valueAsNumber > 0 && new Date(nextAt.value).getTime() <= Date.now() + 5 * 365 * 86400000)) {
      [field, error] = [nextAt, 'Chọn ngày hẹn trong vòng 5 năm tới.'];
    }
    if (!field) return true;
    showMessage(form.querySelector('[role=status]'), error, true);
    field.focus();
    return false;
  }
  function sourceCard(row, showProduct = true) {
    const context = [sources[row.source], row.groupName, time(row.seenAt)].filter(Boolean).join(' · ');
    return `<div class="sales-origin"><p class="sales-question">${esc(row.text || 'Chưa đọc được nội dung')}</p>
      ${showProduct && row.product ? `<p class="sales-product">${esc(row.product)}</p>` : ''}
      <div class="sales-origin-meta"><span class="sales-meta">${esc(context)}</span>
      ${originalPostLink(safeLink(row.link))}</div></div>`;
  }
  async function openSource(source, sourceId) {
    if (!root.classList.contains('on')) show('sales');
    const seq = ++state.detailSeq;
    selectRow(source + ':' + sourceId);
    detail.textContent = 'Đang tải nguồn…';
    try {
      const data = await api(endpoint('/api/sales/options', { source, sourceId }), 'GET', null, true);
      if (seq !== state.detailSeq) return;
      if (data.id) { await openLead(data.id); return; }
      detail.innerHTML = `<div class="sl-title">${backButton}<h2>${esc(data.name)}</h2></div>${sourceCard(data.preview)}
        <form id="sl_capture" data-source="${esc(source)}" data-id="${esc(sourceId)}" class="sales-block">
          ${data.options.length ? `<label class="sales-field">Đã có hồ sơ cùng tài khoản<select name="targetId">${options([['','Tạo hồ sơ cho nhu cầu này'], ...data.options.map(l => [String(l.id), [l.name,l.itemName,labels[l.stage]].filter(Boolean).join(' · ')])], '')}</select></label>` : ''}
          <div class="sales-actions"><button class="btn pri" type="submit">Lưu vào hồ sơ khách</button></div>
          <p class="sales-msg" role="status"></p>
        </form>`;
      focusDetail();
    } catch (err) { if (seq === state.detailSeq) loadError(err); }
  }

  async function openLead(id, focus = true) {
    const seq = ++state.detailSeq;
    selectRow('lead:' + id);
    detail.textContent = 'Đang tải hồ sơ…';
    try {
      const data = await api(endpoint('/api/sales/lead', { id }), 'GET', null, true);
      if (seq !== state.detailSeq) return;
      renderLead(data);
      if (focus) focusDetail();
      else loadList(true);
    } catch (err) { if (seq === state.detailSeq) loadError(err); }
  }
  const retryStates = new Set(['queued','blocked','undo_queued','undo_blocked']);
  const canRetryNotion = order => retryStates.has(order.notionState) && (!order.unified || order.notionState.startsWith('undo_'));
  function renderOrder(lead, order) {
    return `<div class="sales-block sales-receipt"><h3>Đơn #${order.id}</h3><p><strong>${esc(order.itemName)}</strong> · ${price(order.amount)}</p>
      <p class="sales-meta">${order.date ? 'Ngày bán ' + esc(order.date.split('-').reverse().join('/')) : 'Chốt ' + time(order.at)}${order.deposit ? ' · Cọc ' + price(order.deposit) : ''}</p>
      <dl class="sr_steps" aria-live="polite" aria-label="Kết quả ghi bán" data-order-sync="${order.id}" data-order-lead="${lead.id}" data-pending="${Number(saleRecord.pending(order))}"></dl>
      ${order.unified ? `<button type="button" class="btn" data-view-record="${order.id}">Xem kết quả ghi bán</button>` : ''}
      <button type="button" class="btn" data-retry-order="${order.id}" data-order-lead="${lead.id}"${canRetryNotion(order) ? '' : ' hidden'}>Thử lại Notion</button>
      <details data-cancel-order${order.canCancel ? '' : ' hidden'}><summary>Hủy đơn đã ghi</summary><form id="sl_cancel" data-id="${lead.id}" data-revision="${lead.revision}">
        <label class="sales-field">Lý do hủy<input name="reason" required maxlength="500"></label>
        <div class="sales-actions"><button class="btn danger" type="submit">Xác nhận hủy đơn</button></div><p class="sales-msg" role="status"></p></form></details>
      <details data-undo-order${order.notionState === 'sent' ? '' : ' hidden'}><summary>${order.unified ? 'Hoàn tác ghi bán' : 'Hoàn tác đơn trên Notion'}</summary><form id="sl_undo" data-id="${lead.id}" data-revision="${lead.revision}" data-unified="${Number(order.unified)}">
        <label class="sales-field">Lý do hoàn tác<input name="reason" required maxlength="500"></label>
        <div class="sales-actions"><button class="btn" type="submit">Xác nhận hoàn tác</button></div><p class="sales-msg" role="status"></p></form></details>
      </div>`;
  }
  function renderItem(lead, actions, sold) {
    if (!lead.itemId) return '';
    const it = lead.item;
    if (!it) return '<p class="down">Món đã gắn không còn trong kho đồng bộ.</p>';
    const link = safeLink(it.url);
    const photos = (it.photos || []).slice(0, 8).map((f,i) => {
      const url = endpoint('/drive-photo', { dir: it.dir, f });
      return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(url)}" alt="Ảnh ${i+1} của ${esc(it.name)}" loading="lazy"></a>`;
    }).join('');
    return `<div class="sales-block sales-linked"><div class="sl-deal"><div><h3>${sold ? 'Món đã bán' : 'Món đã gắn'}</h3><p><strong>${esc(it.name)}</strong> · ${price(it.price)}${!sold && lead.quote ? `<span class="sl-quoted">Đã báo ${price(lead.quote)}${lead.deposit ? ' · Cọc ' + price(lead.deposit) : ''}</span>` : ''}
      ${it.issue && !sold ? `<span class="down"> · ${esc(it.issue)}</span>` : ''}</p></div>
      ${actions || link ? `<div class="sales-actions">${actions}${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Mở món trên Notion</a>` : ''}</div>` : ''}</div>
      ${photos ? `<div class="sales-photo-list">${photos}</div>` : ''}</div>`;
  }
  function renderLead(data) {
    const { lead, order } = data;
    const avail = new Map(data.available.map(it => [it.id, it]));
    const suggested = new Set(data.suggestions);
    const names = [['','Chưa gắn món']];
    if (lead.itemId && !avail.has(lead.itemId)) names.push([lead.itemId, (lead.item?.name || lead.itemId) + ' · hiện không còn khả dụng']);
    const itemList = [...avail.values()].sort((a,b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)));
    for (const it of itemList) names.push([it.id, (suggested.has(it.id) ? 'Khớp nhu cầu · ' : '') + it.name + ' · ' + price(it.price)]);
    const canFinish = lead.item && !lead.item.issue && ['new','contacted','quoted','deposit'].includes(lead.stage);
    const edit = `<form id="sl_edit" data-id="${lead.id}" data-revision="${lead.revision}" class="sales-block">
      <div class="sales-fields">
        <label class="sales-field">Tên khách<input name="name" required maxlength="160" value="${esc(lead.name)}"></label>
        <label class="sales-field">Giai đoạn<select name="stage">${options(Object.entries(labels).filter(([key]) => key !== 'won'), lead.stage)}</select></label>
        <label class="sales-field sales-wide">Món trong kho<select name="itemId">${options(names, lead.itemId)}</select></label>
        <label class="sales-field">Giá báo (VND)${moneyInput('quote', lead.quote)}</label>
        <label class="sales-field" id="sl_depositField"${lead.stage !== 'deposit' ? ' hidden' : ''}>Tiền cọc (VND)${moneyInput('deposit', lead.deposit)}</label>
        <div class="sales-field sales-wide" id="sl_reminder">
          <label class="sales-field">Lịch hẹn<input name="nextAt" type="datetime-local" value="${localDate(lead.nextAt)}"></label>
          <div class="sl-presets">
            <button type="button" class="btn btn-sm" data-remind="hour">Sau 1 giờ</button>
            <button type="button" class="btn btn-sm" data-remind="tomorrow">Mai 9 giờ</button>
            <button type="button" class="btn btn-sm" data-remind="clear">Bỏ hẹn</button>
          </div>
        </div>
        <label class="sales-field sales-wide">Ghi chú<textarea name="note" maxlength="3000">${esc(lead.note)}</textarea></label>
      </div><div class="sales-actions"><button class="btn pri" type="submit">${svgIco('save')}Lưu hồ sơ</button>
        ${lead.item && lead.quote && !lead.item.issue ? '<button class="btn" type="button" id="sl_copyQuote">Sao chép báo giá</button>' : ''}</div>
      <p class="sales-msg" role="status"></p>
    </form>`;
    const close = canFinish && !order ? `<button class="btn pri" type="button"
      data-record-lead="${lead.id}" data-record-item="${esc(lead.itemId)}">${svgIco('handshake')}Ghi bán</button>` : '';
    const [latest, ...earlier] = data.sources;
    const context = latest ? sourceCard(latest, !lead.item?.name || latest.product !== lead.item.name) : '';
    detail.innerHTML = `<div class="sl-title">${backButton}<h2>${esc(lead.name)}</h2>${chip(lead.stage)}</div>
      <div class="sl-follow">
        <span class="sl-next" data-lead-due="${lead.nextAt}" data-stage="${esc(lead.stage)}">${nextLabel(lead, Date.now())}</span>
        <span>Liên hệ cuối · <span data-last-contact="${lead.id}" aria-live="polite">${contactTime(lead.id)}</span></span>
        <button type="button" class="btn btn-sm" data-contact="${lead.id}" aria-describedby="sl_contact_hint">Vừa liên hệ</button>
      </div>
      <small class="sales-meta" id="sl_contact_hint">Giờ liên hệ chỉ lưu trên trình duyệt này.</small>
      <p id="sl_draft" role="status" hidden>Hồ sơ có thay đổi. Lưu hồ sơ trước khi báo giá hoặc ghi bán.</p>
      ${order ? renderOrder(lead, order) : ''}
      ${renderItem(lead, close, !!order)}
      ${context}
      ${order ? '' : edit}
      ${data.related.length ? `<div class="sales-block"><h3>Cùng tài khoản</h3><div class="sales-actions">${data.related.map(r => `<button type="button" class="btn" data-lead="${r.id}">${esc(r.name)} · ${esc(labels[r.stage])}</button>`).join('')}</div></div>` : ''}
      ${earlier.length ? `<details class="sales-block sales-previous"><summary>Trao đổi trước (${earlier.length})</summary>${earlier.map(row => sourceCard(row)).join('')}</details>` : ''}
      <div class="sales-block"><h3>Lịch sử</h3><ol class="sales-history">${data.events.map(r => {
        const d = r.details;
        const text = r.kind === 'source' ? 'Đã lưu nguồn ' + sources[d.source]
          : r.kind === 'order' ? ['Chốt ' + d.itemName, price(d.amount), d.note].filter(Boolean).join(' · ')
            : r.kind === 'undo_requested' ? 'Yêu cầu hoàn tác Notion · ' + d.note
              : r.kind === 'cancel' ? (d.notionRestored ? 'Đã hoàn tác trên Notion · ' : 'Hủy đơn · ') + d.note
              : [labels[d.stage], d.itemName, d.quote ? price(d.quote) : '', d.deposit ? 'Cọc ' + price(d.deposit) : '', d.note].filter(Boolean).join(' · ');
        return `<li><span class="sales-meta">${time(r.at)}</span> · ${esc(text)}</li>`;
      }).join('')}</ol></div>`;
    if (!order) { savedProfile = profileKey($sl('sl_edit')); checkDraft(); }
    if (order) saleRecord.paintSteps(detail.querySelector('[data-order-sync]'), order);
    if (detail.querySelector('#sl_copyQuote')) {
      $sl('sl_copyQuote').onclick = async () => {
        try { await navigator.clipboard.writeText(`Mình đang có ${lead.item.name}, giá ${quoteCurrency.format(lead.quote)}. Bạn quan tâm thì mình gửi thêm ảnh và thông tin nha.`); flash('Đã sao chép báo giá'); }
        catch { flash('Chưa sao chép được, giá báo là ' + price(lead.quote)); }
      };
    }
  }
  async function submit(form, url, body, done) {
    const button = form.querySelector('button[type=submit]'), msg = form.querySelector('[role=status]');
    if (button.disabled) return;
    button.disabled = true; ButtonUI.busy(button, true);
    showMessage(msg, 'Đang lưu…');
    try {
      const r = await api(url, 'POST', body, true);
      if (form.isConnected) await done(r);
      else loadList(true);
    } catch (err) { showMessage(msg, err.message, true); }
    finally { button.disabled = false; ButtonUI.busy(button, false); }
  }
  root.addEventListener('submit', e => {
    const form = e.target;
    if (!['sl_capture','sl_edit','sl_cancel','sl_undo'].includes(form.id)) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    const ref = { id: +form.dataset.id, revision: +form.dataset.revision };
    if (form.id === 'sl_capture') {
      submit(form, '/api/sales/capture', { source: form.dataset.source, sourceId: form.dataset.id, targetId: d.targetId }, r => {
        state.stage = 'open'; state.agenda = 'all'; state.offset = 0; state.q = '';
        if (tab === 'sales') show('sales', 'leads');
        return openLead(r.id);
      });
    } else if (form.id === 'sl_edit') {
      if (!validateProfile(form)) return;
      d.nextAt = d.stage !== 'lost' && d.nextAt ? new Date(d.nextAt).getTime() : 0;
      submit(form, '/api/sales/lead', { ...d, ...ref }, () => { flash('Đã lưu hồ sơ'); return openLead(ref.id, false); });
    } else if (form.id === 'sl_undo') {
      if (!confirm(form.dataset.unified === '1' ? 'Hoàn tác ghi bán, trả ảnh về Kho và mở lại tồn kho?' : 'Hoàn tác đơn và chuyển món về Còn hàng trên Notion?')) return;
      submit(form, '/api/sales/undo-notion', { ...ref, reason: d.reason, confirm: true }, () => {
        flash('Đã đưa yêu cầu hoàn tác vào hàng chờ Notion');
        return openLead(ref.id, false);
      });
    } else {
      submit(form, '/api/sales/cancel', { ...ref, reason: d.reason }, () => { flash('Đã hủy đơn'); return openLead(ref.id, false); });
    }
  });
  root.addEventListener('change', e => {
    if (e.target.id === 'sl_source') { state.source = e.target.value; state.offset = 0; loadList(); }
    if (e.target.id === 'sl_stage') { state.stage = e.target.value; state.agenda = 'all'; state.offset = 0; $sl('sl_agenda').hidden = ['won','lost'].includes(state.stage); loadList(); }
    if (e.target.form?.id === 'sl_edit') checkDraft();
  });
  let searchTimer;
  root.addEventListener('input', e => {
    if (e.target.form?.id === 'sl_edit') checkDraft();
    if (e.target.id !== 'sl_q') return;
    ++state.listSeq;
    clearTimeout(searchTimer);
    state.q = e.target.value; state.offset = 0;
    searchTimer = setTimeout(loadList, 260);
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if ((b.hasAttribute('data-sl-back') || b.dataset.lead || b.dataset.salesMode) &&
        $sl('sl_draft')?.hidden === false && !confirm('Hồ sơ chưa lưu. Bỏ các thay đổi và rời hồ sơ?')) return;
    if (b.hasAttribute('data-sl-back')) { backToList(); return; }
    if (b.dataset.contact) { markContact(b); return; }
    if (b.dataset.remind) { editAppointment(b.dataset.remind); return; }
    if (b.dataset.agenda) {
      state.agenda = b.dataset.agenda;
      state.offset = 0;
      for (const item of root.querySelectorAll('[data-agenda]')) item.setAttribute('aria-pressed', String(item === b));
      loadList();
      return;
    }
    if (b.dataset.recordLead) {
      saleRecord.open(b.dataset.recordItem, { leadId: +b.dataset.recordLead, trigger: b, saved: order => openLead(order.leadId, false) });
      return;
    }
    if (b.dataset.viewRecord) { saleRecord.view(+b.dataset.viewRecord, b); return; }
    if (b.dataset.salesMode) { if (state.selected) backToList(); show('sales', b.dataset.salesMode); return; }
    if (b.dataset.salesPage !== undefined) { state.offset = Math.max(0, state.offset + Number(b.dataset.salesPage) * 50); loadList(); }
    if (b.dataset.lead) ButtonUI.run(b, () => openLead(Number(b.dataset.lead)));
    if (b.dataset.retryOrder) {
      b.disabled = true; ButtonUI.busy(b, true);
      try { await api('/api/sales/notion-retry', 'POST', { id: +b.dataset.retryOrder }); flash('Đã đưa đơn vào hàng chờ Notion'); await openLead(+b.dataset.orderLead, false); }
      catch { }
      finally { b.disabled = false; ButtonUI.busy(b, false); }
    }
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-sales-source]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if ($sl('sl_draft')?.hidden === false && !confirm('Hồ sơ chưa lưu. Bỏ các thay đổi và mở nguồn khác?')) return;
    ButtonUI.run(b, () => openSource(b.dataset.salesSource, b.dataset.salesId));
  }, true);
  $sl('sl_syncNow').onclick = syncNow;
  window.salesView = {
    open(mode) {
      if (mode !== state.mode) { if (state.selected) backToList(); state.mode = mode; state.offset = 0; }
      renderFilters(); loadList(); loadSync();
    },
    updateOrder,
    showOrderLead(id) {
      state.stage = 'won'; state.agenda = 'all'; state.q = ''; state.offset = 0;
      if (tab !== 'sales' || state.mode !== 'leads') show('sales', 'leads');
      else { renderFilters(); loadList(); }
      return openLead(id);
    }
  };
  setInterval(() => {
    if (!root.classList.contains('on') || document.hidden) return;
    loadSync();
    if (state.mode === 'leads' && currentPage && !currentPage.inbox && !list.hasAttribute('aria-busy') && currentPage.filtered === (state.agenda !== 'all')) paintList(currentPage,true);
    const next = detail.querySelector('[data-lead-due]');
    if (next) {
      const row = {nextAt:Number(next.dataset.leadDue),stage:next.dataset.stage};
      if (dueGroup(row, Date.now()) !== (next.firstElementChild?.dataset.due || '')) next.innerHTML = nextLabel(row, Date.now());
    }
    if (state.mode === 'inbox' && !state.offset && !list.contains(document.activeElement)) loadList(true);
  }, 15000);
})();
