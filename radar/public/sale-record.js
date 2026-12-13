'use strict';

(() => {
  const at = id => document.getElementById('sr_' + id);
  const dialog = document.getElementById('sale_record'), form = at('form');
  const fields = form.elements, save = at('save'), retry = at('retry'), close = at('close');
  const { formatPrice } = saleInput;
  const formatDate = date => date ? date.split('-').reverse().join('/') : '';
  const orderPath = '/api/sales/order-sync?id=';
  const required = ['buyer', 'price', 'date', 'facebookLink'];
  let active;

  function message(text = '', error = false) {
    const el = at('msg');
    el.textContent = text;
    el.hidden = !text;
    el.dataset.error = error ? '1' : '0';
  }

  function begin(trigger, saved) {
    if (dialog.open) return null;
    active = { trigger, saved, key: crypto.randomUUID(), busy: false, timer: null, order: null };
    form.reset();
    form.querySelector('details').open = false;
    form.hidden = at('steps').hidden = at('lead').hidden = at('photos').hidden = save.hidden = retry.hidden = true;
    save.disabled = retry.disabled = close.disabled = false;
    at('title').textContent = 'Ghi bán';
    dialog.scrollTop = 0;
    at('item').textContent = '';
    close.textContent = 'Đóng';
    dialog.showModal();
    at('title').focus();
    message('Đang tải…');
    return active;
  }

  function startForm(state, preview) {
    state.preview = preview;
    for (const key of required) {
      fields[key].value = preview[key] || '';
      showFieldError(key, fields[key].value ? fieldError(key) : '');
    }
    if (!fields.price.value) at('price_hint').textContent = 'Ví dụ 1m8 hoặc 950k';
    at('item').textContent = preview.itemName + (preview.deposit ? ' · Đã cọc ' + formatPrice(preview.deposit) : '');
    at('form_hint').textContent = 'App sẽ ngừng đăng món, ghi giao dịch lên Notion và chuyển ảnh sang Đã Bán.' +
      (!preview.notionReady || !preview.photoReady ? ' Em có thể xem lại các bước đồng bộ trong đơn.' : '');
    form.hidden = save.hidden = false;
    close.textContent = 'Hủy';
    message();
    const missing = required.find(key => !fields[key].value || fields[key].getAttribute('aria-invalid') === 'true');
    fields[missing || 'price'].focus({ preventScroll:true });
    dialog.scrollTop = 0;
  }

  const stepNames = { stock: 'Tồn kho', notion: 'Notion', drive: 'Drive' };
  function paintSteps(element, order) {
    const cancelled = !!order.cancelledAt;
    const stock = cancelled ? ['Đã trả món về Còn hàng', 'done'] : order.unified
      ? ['Đã bán', 'done', 'Đã ngừng đăng món'] : ['Đã khóa tồn cho đơn', 'done'];
    const notionLabels = {
      none: ['Chưa yêu cầu ghi'],
      queued: order.notionError ? ['Chờ thử lại', 'warning']
        : [order.notionReady === false ? 'Chờ kết nối kho' : 'Chờ ghi giao dịch', 'waiting'],
      writing: ['Đang ghi giao dịch', 'waiting'], blocked: ['Cần xử lý', 'warning'],
      sent: ['Đã xác nhận', 'done', order.unified ? 'Giá, ngày bán và khách' : 'Trạng thái Đã bán'],
      undo_queued: ['Chờ hoàn tác', order.notionError ? 'warning' : 'waiting'], undo_writing: ['Đang hoàn tác', 'waiting'],
      undo_blocked: ['Cần xử lý hoàn tác', 'warning'], cancelled: ['Đã hoàn tác', 'done']
    };
    const driveLabels = {
      none: ['Chưa yêu cầu chuyển ảnh'], queued: ['Chờ chuyển ảnh', 'waiting'], moving: ['Đang chuyển ảnh', 'waiting'],
      blocked: ['Cần xử lý', 'warning'], sent: ['Đã chuyển sang Đã Bán', 'done', 'Thư mục trên máy'],
      skipped: ['Không cần chuyển', '', 'Món đã được đánh dấu không có thư mục ảnh']
    };
    const notion = notionLabels[order.notionState] || ['Chưa ghi'];
    const drive = cancelled ? (order.driveState === 'sent' ? ['Đã trả ảnh về Kho', 'done'] : ['Đã dừng xử lý'])
      : driveLabels[order.driveState] || ['Chưa chuyển ảnh'];
    const issues = { notion: order.notionError, drive: order.driveError };
    const uncertain = order.notionWriteUncertain && ['queued', 'blocked', 'writing'].includes(order.notionState);
    if (!element.firstElementChild) {
      element.innerHTML = Object.entries(stepNames).map(([key, name]) => `<div data-step="${key}"><dt>${name}</dt>
        <dd${element.id === 'sr_steps' ? ` id="sr_${key}"` : ''}><strong></strong><small hidden></small></dd></div>`).join('');
    }
    for (const [key, [label, tone = '', description]] of Object.entries({ stock, notion, drive })) {
      const row = element.querySelector('[data-step="' + key + '"]');
      const detail = [description, issues[key], key === 'notion' && uncertain ? 'Chưa xác minh Notion đã nhận thay đổi' : ''].filter(Boolean).join(' · ');
      row.dataset.tone = tone;
      const primary = row.querySelector('strong'), secondary = row.querySelector('small');
      if (primary.textContent !== label) primary.textContent = label;
      if (secondary.textContent !== detail) secondary.textContent = detail;
      secondary.hidden = !detail;
    }
  }

  const pending = order => !order.cancelledAt && (
    !['none', 'sent', 'cancelled'].includes(order.notionState) || ['queued', 'moving'].includes(order.driveState)
  );
  function showOrder(state, order) {
    const first = !state.order;
    if (order.notionReady === undefined) order = { ...order, notionReady: state.order?.notionReady ?? state.preview?.notionReady };
    state.order = order;
    form.hidden = save.hidden = true;
    at('steps').hidden = at('lead').hidden = false;
    const title = (order.cancelledAt ? 'Đã hoàn tác đơn #' : 'Đã ghi đơn #') + order.id;
    at('title').textContent = title;
    at('item').textContent = [order.itemName, order.buyer, formatPrice(order.amount), formatDate(order.date)].filter(Boolean).join(' · ');
    paintSteps(at('steps'), order);
    window.salesView?.updateOrder?.(order);
    at('photos').hidden = !order.canLinkPhotos;
    retry.hidden = order.cancelledAt || order.notionState.startsWith('undo_') || !(
      order.driveState === 'blocked' || order.notionState === 'blocked' ||
      (order.notionState === 'queued' && (order.notionError || order.notionReady === false))
    );
    retry.disabled = close.disabled = false;
    close.textContent = 'Đóng';
    message();
    if (first) at('title').focus();
    queueRefresh(state);
  }

  function queueRefresh(state) {
    clearTimeout(state.timer);
    if (!pending(state.order)) return;
    state.timer = setTimeout(async () => {
      if (active !== state) return;
      if (state.busy || document.hidden) return queueRefresh(state);
      try {
        const next = await api(orderPath + state.order.id, 'GET', null, true);
        if (active !== state || state.busy) return;
        if (JSON.stringify(next) !== JSON.stringify(state.order) || !at('msg').hidden) showOrder(state, next);
        else queueRefresh(state);
      } catch (error) {
        if (active !== state) return;
        message('Chưa đọc được trạng thái đơn. App sẽ kiểm tra lại.', true);
        queueRefresh(state);
      }
    }, state.order.notionError || state.order.notionReady === false ? 5000 : 1600);
  }

  async function load(trigger, url, saved, preview = false) {
    const state = begin(trigger, saved);
    if (!state) return;
    try {
      const data = await api(url, 'GET', null, true);
      if (active !== state) return;
      if (preview && !data.order) startForm(state, data);
      else showOrder(state, preview ? data.order : data);
    } catch (error) { if (active === state) message(error.message, true); }
  }

  function fieldError(name) {
    const value = fields[name].value.trim(), preview = active.preview;
    if (name === 'buyer') return value ? '' : 'Nhập tên khách.';
    if (name === 'date') return saleInput.validSaleDate(value) ? '' : 'Nhập ngày bán hợp lệ.';
    if (name === 'price') {
      const amount = saleInput.priceVnd(value);
      at('price_hint').textContent = amount ? formatPrice(amount) : 'Ví dụ 1m8 hoặc 950k';
      if (!amount) return 'Nhập giá lớn hơn 0, tối đa 1 tỷ. Ví dụ 1m8.';
      if (amount < preview.deposit) return 'Giá bán phải từ ' + formatPrice(preview.deposit) + ' vì khách đã cọc.';
    }
    if (name === 'facebookLink') {
      const profile = saleInput.facebookProfile(value);
      if (!profile) return 'Nhập link trang cá nhân hoặc link Messenger có mã số.';
      if (preview.leadId && preview.facebookLink && profile.url !== preview.facebookLink) {
        return 'Link khác tài khoản trong hồ sơ. Dùng lại link của khách hoặc mở đúng hồ sơ.';
      }
    }
    return '';
  }
  function showFieldError(name, error) {
    const hint = name === 'price' ? at('price_hint') : name === 'facebookLink' ? at('facebook_hint') : null;
    const el = at(name + '_error');
    fields[name].setAttribute('aria-invalid', String(!!error));
    if (hint) hint.hidden = !!error;
    el.textContent = error;
    el.hidden = !error;
  }
  function checkField(event) {
    const key = event.target.name;
    if (!active?.preview || active.order || active.busy || !required.includes(key)) return;
    showFieldError(key, fieldError(key));
  }
  form.addEventListener('input', event => {
    if (at('msg').dataset.error === '1') message();
    checkField(event);
  });
  form.addEventListener('change', checkField);
  form.addEventListener('focusout', checkField);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const state = active;
    if (!state?.preview || state.busy || state.order) return;
    const { buyer, date, facebookLink, note } = Object.fromEntries(new FormData(form));
    let first;
    for (const key of required) {
      const error = fieldError(key);
      showFieldError(key, error);
      if (error && !first) first = fields[key];
    }
    if (first) { first.focus(); return; }
    const amount = saleInput.priceVnd(fields.price.value), customer = saleInput.facebookProfile(facebookLink);
    const { itemId, leadId, revision } = state.preview;
    state.busy = save.disabled = close.disabled = true; ButtonUI.busy(save, true);
    form.querySelectorAll('input').forEach(input => { input.readOnly = true; });
    message('Đang ghi bán…');
    try {
      const order = await api('/api/sales/record', 'POST', {
        itemId, leadId, revision, buyer, price: amount, date, facebookLink: customer.url, note, recordKey: state.key, confirm: true
      }, true);
      if (active !== state) return;
      showOrder(state, order);
      Promise.resolve().then(() => state.saved?.(order)).catch(() => {});
    } catch (error) {
      if (active === state) {
        const field = /link Facebook/i.test(error.message) ? 'facebookLink' : /giá (chốt|bán)/i.test(error.message) ? 'price' : null;
        if (field) { message(); showFieldError(field, error.message); fields[field].focus(); }
        else message(error.message, true);
      }
    }
    finally {
      state.busy = save.disabled = close.disabled = false; ButtonUI.busy(save, false);
      form.querySelectorAll('input').forEach(input => { input.readOnly = false; });
    }
  });

  retry.addEventListener('click', async () => {
    const state = active;
    if (!state?.order || state.busy || retry.hidden) return;
    clearTimeout(state.timer);
    state.busy = retry.disabled = true; ButtonUI.busy(retry, true);
    message('Đang đưa bước còn vướng vào hàng chờ…');
    try {
      const order = await api('/api/sales/record/retry', 'POST', { id: state.order.id }, true);
      if (active === state) showOrder(state, order);
    } catch (error) { if (active === state) { message(error.message, true); queueRefresh(state); } }
    finally { state.busy = retry.disabled = false; ButtonUI.busy(retry, false); }
  });
  at('photos').addEventListener('click', async () => {
    const state = active;
    if (!state?.order?.canLinkPhotos || state.busy) return;
    state.busy = at('photos').disabled = true; ButtonUI.busy(at('photos'), true);
    try {
      const data = await api('/api/drive', 'GET', null, true);
      if (active !== state) return;
      dialog.close();
      window.pwSalePhotos(state.order, data, () => window.saleRecord.view(state.order.id, state.trigger));
    } catch (error) { if (active === state) message(error.message, true); }
    finally { state.busy = at('photos').disabled = false; ButtonUI.busy(at('photos'), false); }
  });
  at('lead').addEventListener('click', () => {
    const lead = active?.order?.leadId;
    if (!lead || active.busy) return;
    dialog.close();
    window.salesView?.showOrderLead(lead);
  });
  close.onclick = () => { if (!active?.busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (active?.busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const state = active;
    active = null;
    clearTimeout(state?.timer);
    if (state?.trigger?.isConnected) state.trigger.focus();
    else if (state) (document.querySelector('#sales.on.sl-open #sl_detail') || document.querySelector('#nav button.on'))?.focus({preventScroll:true});
  });
  window.saleRecord = {
    open(itemId, { leadId, trigger, saved } = {}) {
      const params = new URLSearchParams({ itemId });
      if (leadId) params.set('leadId', leadId);
      return load(trigger, '/api/sales/record?' + params, saved, true);
    },
    view(id, trigger) { return load(trigger, orderPath + id); },
    paintSteps, pending
  };
})();
