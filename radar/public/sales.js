'use strict';

(() => {
  const root = document.getElementById('sales');
  if (!root) return;
  const $sl = id => document.getElementById(id);
  const detail = $sl('sl_detail');
  const labels = { new: 'Mới', contacted: 'Đã liên hệ', quoted: 'Đã báo giá', deposit: 'Đã cọc', won: 'Đã chốt', lost: 'Mất cơ hội' };
  const sources = { radar: 'Radar', comment: 'Bình luận', publication: 'Đăng bài' };
  const state = { mode: 'inbox', source: '', stage: 'open', q: '', offset: 0, selected: '', listSeq: 0, detailSeq: 0 };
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
      : `<div class="sales-filter"><label for="sl_stage">Giai đoạn</label><select id="sl_stage">${options([['open','Hồ sơ đang mở'],['all','Tất cả'], ...Object.entries(labels)], state.stage)}</select>
        <label for="sl_q">Tìm tên khách hoặc món</label><input id="sl_q" type="search" value="${esc(state.q)}"></div>`;
  }
  async function loadList() {
    const seq = ++state.listSeq, l = $sl('sl_list'), pag = $sl('sl_pages');
    try {
      const inbox = state.mode === 'inbox';
      const query = inbox ? { offset: state.offset, source: state.source } : { offset: state.offset, stage: state.stage, q: state.q };
      const data = await api(endpoint(inbox ? '/api/sales/inbox' : '/api/sales/leads', query), 'GET', null, true);
      if (seq !== state.listSeq) return;
      if (!data.rows.length && state.offset) { state.offset = Math.max(0, state.offset - 50); return loadList(); }
      l.innerHTML = data.rows.map(r => {
        const key = inbox ? r.source + ':' + r.sourceId : 'lead:' + r.id;
        const attr = inbox ? `data-sales-source="${esc(r.source)}" data-sales-id="${esc(r.sourceId)}"` : `data-lead="${r.id}"`;
        const text = (r.text || '').replace(/\s+/g, ' ');
        const question = text.length > 240 ? text.slice(0, 240).trimEnd() + '…' : text;
        const product = inbox ? r.product : r.itemName;
        const meta = inbox ? [r.name, sources[r.source], time(r.seenAt)].filter(Boolean).join(' · ')
          : labels[r.stage] + (r.nextAt ? ' · Nhắc ' + time(r.nextAt) : '');
        return `<button type="button" class="sales-row" ${attr} aria-current="${key === state.selected}">
          <strong class="${inbox ? 'sales-question' : ''}">${esc(inbox ? question || 'Chưa đọc được nội dung' : r.name)}</strong>
          ${product ? `<span class="sales-product">${esc(product)}</span>` : ''}<small>${esc(meta)}</small></button>`;
      }).join('') || `<p class="mut">${inbox ? 'Hết nguồn mới ở bộ lọc này. Bài hỏi mua mới sẽ hiện sau lần quét tiếp theo.' : 'Chưa có hồ sơ khớp bộ lọc. Chọn khách từ Nguồn mới để bắt đầu.'}</p>`;
      pag.innerHTML = state.offset || data.more ? `<button type="button" class="btn" data-sales-page="-1"${state.offset ? '' : ' disabled'}>Trang trước</button><button type="button" class="btn" data-sales-page="1"${data.more ? '' : ' disabled'}>Trang sau</button>` : '';
    } catch {
      if (seq === state.listSeq) { l.textContent = 'Chưa tải được khách. Bấm Làm mới danh sách để thử lại.'; pag.innerHTML = '<button type="button" class="btn" data-sales-page="0">Làm mới danh sách</button>'; }
    }
  }
  function focusDetail() {
    detail.focus({ preventScroll: true });
    if (innerWidth <= 1050) detail.scrollIntoView({ block: 'start' });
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
    state.selected = source + ':' + sourceId;
    detail.textContent = 'Đang tải nguồn…';
    try {
      const data = await api(endpoint('/api/sales/options', { source, sourceId }), 'GET', null, true);
      if (seq !== state.detailSeq) return;
      if (data.id) { await openLead(data.id); return; }
      detail.innerHTML = `<h2>${esc(data.name)}</h2>${sourceCard(data.preview)}
        <form id="sl_capture" data-source="${esc(source)}" data-id="${esc(sourceId)}" class="sales-block">
          ${data.options.length ? `<label class="sales-field">Đã có hồ sơ cùng tài khoản<select name="targetId">${options([['','Tạo hồ sơ cho nhu cầu này'], ...data.options.map(l => [String(l.id), [l.name,l.itemName,labels[l.stage]].filter(Boolean).join(' · ')])], '')}</select></label>` : ''}
          <div class="sales-actions"><button class="btn pri" type="submit">Lưu vào hồ sơ khách</button></div>
          <p class="sales-msg" role="status"></p>
        </form>`;
      focusDetail();
      loadList();
    } catch (err) { if (seq === state.detailSeq) detail.textContent = err.message; }
  }

  async function openLead(id, focus = true) {
    const seq = ++state.detailSeq;
    state.selected = 'lead:' + id;
    detail.textContent = 'Đang tải hồ sơ…';
    try {
      const data = await api(endpoint('/api/sales/lead', { id }), 'GET', null, true);
      if (seq !== state.detailSeq) return;
      renderLead(data);
      if (focus) focusDetail();
      loadList();
    } catch (err) { if (seq === state.detailSeq) detail.textContent = err.message; }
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
    return `<div class="sales-block sales-linked"><h3>Món đã gắn</h3><p><strong>${esc(it.name)}</strong> · ${price(it.price)}
      ${it.issue && !sold ? `<span class="down"> · ${esc(it.issue)}</span>` : ''}</p>
      ${actions || link ? `<div class="sales-actions">${actions}${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Mở món trên Notion</a>` : ''}</div>` : ''}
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
        <label class="sales-field">Nhắc lại lúc<input name="nextAt" type="datetime-local" value="${localDate(lead.nextAt)}"></label>
        <label class="sales-field sales-wide">Ghi chú<textarea name="note" maxlength="3000">${esc(lead.note)}</textarea></label>
      </div><div class="sales-actions"><button class="btn pri" type="submit">Lưu hồ sơ</button>
        ${lead.item && lead.quote && !lead.item.issue ? '<button class="btn" type="button" id="sl_copyQuote">Sao chép báo giá</button>' : ''}</div>
      <p class="sales-msg" role="status"></p>
    </form>`;
    const close = canFinish && !order ? `<button class="btn pri" type="button"
      data-record-lead="${lead.id}" data-record-item="${esc(lead.itemId)}">Ghi bán</button>` : '';
    const [latest, ...earlier] = data.sources;
    const context = latest ? sourceCard(latest, !lead.item?.name || latest.product !== lead.item.name) : '';
    detail.innerHTML = `<h2>${esc(lead.name)} ${chip(lead.stage)}</h2>
      ${lead.nextAt ? `<p class="${lead.nextAt < Date.now() ? 'down' : 'mut'}">Nhắc lại ${time(lead.nextAt)}</p>` : ''}
      ${order ? renderOrder(lead, order) : ''}
      ${context}
      ${renderItem(lead, close, !!order)}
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
    button.disabled = true; ButtonUI.busy(button, true);
    showMessage(msg, 'Đang lưu…');
    try {
      const r = await api(url, 'POST', body, true);
      await done(r);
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
        state.stage = 'open'; state.offset = 0; state.q = '';
        if (tab === 'sales') show('sales', 'leads');
        return openLead(r.id);
      });
    } else if (form.id === 'sl_edit') {
      d.nextAt = d.nextAt ? new Date(d.nextAt).getTime() : 0;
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
    if (e.target.id === 'sl_stage') { state.stage = e.target.value; state.offset = 0; loadList(); }
    if (e.target.name === 'stage') $sl('sl_depositField').hidden = e.target.value !== 'deposit';
  });
  let searchTimer;
  root.addEventListener('input', e => {
    if (e.target.id !== 'sl_q') return;
    clearTimeout(searchTimer);
    state.q = e.target.value; state.offset = 0;
    searchTimer = setTimeout(loadList, 260);
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.recordLead) {
      saleRecord.open(b.dataset.recordItem, { leadId: +b.dataset.recordLead, trigger: b, saved: order => openLead(order.leadId, false) });
      return;
    }
    if (b.dataset.viewRecord) { saleRecord.view(+b.dataset.viewRecord, b); return; }
    if (b.dataset.salesMode) { show('sales', b.dataset.salesMode); return; }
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
    ButtonUI.run(b, () => openSource(b.dataset.salesSource, b.dataset.salesId));
  }, true);
  $sl('sl_syncNow').onclick = syncNow;
  window.salesView = {
    open(mode) {
      if (mode !== state.mode) { state.mode = mode; state.offset = 0; }
      renderFilters(); loadList(); loadSync();
    },
    updateOrder,
    showOrderLead(id) {
      state.stage = 'won'; state.q = ''; state.offset = 0;
      if (tab !== 'sales' || state.mode !== 'leads') show('sales', 'leads');
      else renderFilters();
      return openLead(id);
    }
  };
  setInterval(() => {
    if (!root.classList.contains('on') || document.hidden) return;
    loadSync();
    if (state.mode === 'inbox' && !state.offset && !$sl('sl_list').contains(document.activeElement)) loadList();
  }, 15000);
})();
