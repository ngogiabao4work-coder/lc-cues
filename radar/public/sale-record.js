'use strict';

(() => {
  const at = id => document.getElementById('sr_' + id);
  const dialog = document.getElementById('sale_record'), form = at('form');
  const fields = form.elements, save = at('save'), retry = at('retry'), close = at('close');
  const { formatPrice } = saleInput;
  const formatDate = date => date ? date.split('-').reverse().join('/') : '';
  const orderPath = '/api/sales/order-sync?id=';
  const required = ['buyer', 'price', 'date', 'facebookLink'];
  const linkHint = at('facebook_hint').textContent;
  let active;

  function message(text = '', error = false) {
    const el = at('msg');
    el.textContent = text;
    el.hidden = !text;
    el.dataset.error = error ? '1' : '0';
  }

  function begin(trigger, saved, contact = '') {
    if (dialog.open) return null;
    active = { trigger, saved, contact, key: crypto.randomUUID(), busy: false, timer: null, order: null };
    form.reset();
    form.querySelectorAll('details').forEach(detail => { detail.open=false; });
    at('finance').hidden = true;
    at('finance').innerHTML = '';
    form.hidden = at('steps').hidden = at('photos').hidden = save.hidden = retry.hidden = true;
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
    // Link chat hoặc số Zalo của khách thì điền sẵn vào ô, vẫn sửa được vì chat nhóm cho ra link sai.
    const known = preview.facebookLink ? '' : state.contact, phone = known.match(/^https:\/\/zalo\.me\/(0\d{9})$/)?.[1];
    const profile = known && saleInput.facebookProfile(known)?.url;
    if (phone) {
      fields.channel.value = 'zalo';
      fields.contact.value = phone;
    }
    at('facebook_hint').textContent = profile ? 'Lấy từ tab Khách, sai thì sửa lại.' : linkHint;
    for (const key of required) {
      fields[key].value = preview[key] || key === 'facebookLink' && profile || '';
      showFieldError(key, fields[key].value ? fieldError(key) : '');
    }
    if (!fields.price.value) at('price_hint').textContent = 'Ví dụ 1m8 hoặc 950k';
    at('item').textContent = preview.itemName + (preview.deposit ? ' · Đã cọc ' + formatPrice(preview.deposit) : '') +
      (preview.qty > 1 ? ' · Còn ' + preview.qty + ' cây, ghi bán 1 cây' : '');
    if (fields.deposit) {
      fields.deposit.value=preview.deposit || '';
      fields.deposit.readOnly=!!preview.deposit;
    }
    updatePayment();
    form.hidden = save.hidden = false;
    close.textContent = 'Hủy';
    message();
    const missing = required.find(key => !(phone && key === 'facebookLink') && !fields[key].value || fields[key].getAttribute('aria-invalid') === 'true');
    fields[missing || 'price'].focus({ preventScroll:true });
    dialog.scrollTop = 0;
  }

  function updatePayment() {
    const preview = active.preview;
    const channel = fields.channel?.value || 'facebook', facebook = channel==='facebook';
    at('link').hidden=!facebook;
    at('contact').hidden=facebook;
    at('contact_label').textContent=channel==='store' ? 'Liên hệ trên hóa đơn (tùy chọn)' : 'Số hoặc tài khoản Zalo';
    at('form_hint').textContent = preview.itemId.startsWith('trade:') ? 'Ghi bán cây nhận đổi và ngừng đăng trên máy.' :
      preview.qty > 1 ? 'Kho còn '+(preview.qty-1)+' cây, bài vẫn đăng và ảnh giữ nguyên. Cây vừa bán có dòng riêng trên Notion.' :
      'Ngừng đăng món, đồng bộ kho và chuyển ảnh sang Đã Bán.' + (facebook ? '' : ' Thông tin khách lưu trên máy.');
    const value = key => saleInput.priceVnd(fields[key]?.value) || 0;
    const price = value('price'), trade = value('tradeValue');
    const due = price - trade + value('ship') - (value('deposit') || preview.deposit || 0);
    const label = fields.method?.value==='cod' ? 'Còn thu COD' : 'Thu sau cọc';
    const cash = n => n.toLocaleString('vi-VN')+' đ';
    at('balance').textContent = !price ? '' : due<0 || trade>price ? 'Kiểm tra giá đổi và tiền cọc.' :
      (trade ? 'Khách bù '+cash(price-trade)+' · ' : '') + label+' '+cash(due);
  }

  const stepNames = { stock: 'Tồn kho', notion: 'Notion', drive: 'Drive' };
  function paintSteps(element, order) {
    const cancelled = !!order.cancelledAt;
    const stock = cancelled ? ['Đã trả món về Còn hàng', 'done', order.left === undefined ? '' : 'Cây này nằm ở dòng riêng trong Kho'] : order.unified
      ? ['Đã bán', 'done', order.left > 0 ? 'Còn ' + order.left + ' cây, bài vẫn đăng' : 'Đã ngừng đăng món'] : ['Đã khóa tồn cho đơn', 'done'];
    const notionLabels = {
      none: ['Chưa yêu cầu ghi'],
      queued: order.notionError ? ['Chờ thử lại', 'warning']
        : [order.notionReady === false ? 'Chờ kết nối kho' : 'Chờ ghi giao dịch', 'waiting'],
      writing: ['Đang ghi giao dịch', 'waiting'], blocked: ['Cần xử lý', 'warning'],
      sent: ['Đã xác nhận', 'done', order.unified ?
        (order.payment?.channel==='facebook' ? 'Giá, ngày bán và khách' : 'Giá và ngày bán · Khách lưu tại máy') : 'Trạng thái Đã bán'],
      undo_queued: ['Chờ hoàn tác', order.notionError ? 'warning' : 'waiting'], undo_writing: ['Đang hoàn tác', 'waiting'],
      undo_blocked: ['Cần xử lý hoàn tác', 'warning'], cancelled: ['Đã hoàn tác', 'done']
    };
    const driveLabels = {
      none: ['Chưa yêu cầu chuyển ảnh'], queued: order.driveError ? ['Chờ thử lại', 'warning', 'Radar tự thử lại'] : ['Chờ chuyển ảnh', 'waiting'], moving: ['Đang chuyển ảnh', 'waiting'],
      blocked: ['Cần xử lý', 'warning'], sent: ['Đã chuyển sang Đã Bán', 'done', 'Thư mục trên máy'],
      skipped: ['Không cần chuyển', '', order.left === undefined ? 'Món đã được đánh dấu không có thư mục ảnh' : 'Ảnh giữ ở dòng gốc trong Kho']
    };
    const notion = notionLabels[order.notionState] || ['Chưa ghi'];
    const drive = cancelled ? (order.photoReturn ? ['Chờ trả ảnh về Kho', order.photoReturn.error ? 'warning' : 'waiting', order.photoReturn.error && 'Radar tự thử lại']
      : order.driveState === 'sent' ? ['Đã trả ảnh về Kho', 'done'] : ['Đã dừng xử lý'])
      : driveLabels[order.driveState] || ['Chưa chuyển ảnh'];
    const issues = { notion: order.notionError, drive: order.photoReturn?.error || order.driveError };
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

  // Web còn hiện cây vừa bán không, theo đúng số Kho đang so. Không có mã thì không dò được.
  function paintWeb(state) {
    const steps = at('steps'), { order } = state;
    let row = steps.querySelector('[data-step="web"]');
    if (order.cancelledAt || order.itemId.startsWith('trade:')) return row?.remove();
    if (!row) {
      steps.insertAdjacentHTML('beforeend', '<div data-step="web"><dt>Web</dt><dd id="sr_web"></dd></div>');
      row = steps.lastElementChild;
    }
    const [label, tone, detail, gone] = state.web || ['Đang kiểm tra', 'waiting'];
    row.dataset.tone = tone;
    setH('#sr_web', `<strong>${label}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}${gone ? '<button type="button" class="btn btn-sm" data-sr-deploy>Đăng web</button>' : ''}`);
  }
  async function checkWeb(state) {
    clearTimeout(state.webTimer);
    const { code, left, cancelledAt } = state.order;
    let again = false;
    if (left > 0) state.web = ['Không cần gỡ', '', 'Món còn ' + left + ' cây'];
    else if (!code) state.web = ['Chưa kiểm tra được', '', 'Món chưa có mã'];
    else if (!cancelledAt) {
      try {
        const { web } = await api('/api/warehouse', 'GET', null, true);
        again = web.checking || web.busy;
        if (web.gone.some(g => g.code === code)) state.web = ['Còn hiện, chờ đăng lại', 'warning', web.error || (web.auto ? 'Radar sẽ tự đăng lại' : ''), true];
        else if (again || web.error || !web.publishedAt) state.web = ['Chưa kiểm tra được', '', web.error || (again ? 'Radar đang xử lý web' : 'Chưa có lần đăng web để so')];
        else state.web = ['Đã gỡ', 'done'];
      } catch { state.web = ['Chưa kiểm tra được', '']; }
    }
    if (active !== state) return;
    paintWeb(state);
    if (again) state.webTimer = setTimeout(() => checkWeb(state), 5000);
  }
  at('steps').addEventListener('click', event => {
    const button = event.target.closest('[data-sr-deploy]'), state = active;
    if (!button || !state) return;
    if (warehouse.deploy) return ButtonUI.run(button, async () => {
      await warehouse.deploy(button);
      if (active === state) await checkWeb(state);
    });
    dialog.close();
    show('warehouse');
  });

  const pending = order => order.photoReturn || !order.cancelledAt && (
    !['none', 'sent', 'cancelled'].includes(order.notionState) || ['queued', 'moving'].includes(order.driveState)
  );
  function showOrder(state, order) {
    const first = !state.order;
    if (order.notionReady === undefined) order = { ...order, notionReady: state.order?.notionReady ?? state.preview?.notionReady };
    state.order = order;
    form.hidden = save.hidden = true;
    at('steps').hidden = false;
    const title = (order.cancelledAt ? 'Đã hoàn tác đơn #' : 'Đã ghi đơn #') + order.id;
    at('title').textContent = title;
    at('item').textContent = [order.itemName, order.buyer, formatPrice(order.amount), formatDate(order.date)].filter(Boolean).join(' · ');
    paintSteps(at('steps'), order);
    paintWeb(state);
    at('finance').hidden = false;
    window.saleFinance.paint(at('finance'),order);
    at('photos').hidden = !order.canLinkPhotos;
    retry.hidden = order.cancelledAt || order.notionState.startsWith('undo_') || !(
      order.driveState === 'blocked' || order.notionState === 'blocked' ||
      (order.notionState === 'queued' && (order.notionError || order.notionReady === false))
    );
    retry.disabled = close.disabled = false;
    close.textContent = 'Đóng';
    message();
    if (first) {
      at('title').focus();
      void checkWeb(state);
    }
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
        if (active !== state) return;
        if (state.busy) return queueRefresh(state);
        if (JSON.stringify(next) !== JSON.stringify(state.order) || !at('msg').hidden) showOrder(state, next);
        else queueRefresh(state);
      } catch (error) {
        if (active !== state) return;
        message('Chưa đọc được trạng thái đơn. App sẽ kiểm tra lại.', true);
        queueRefresh(state);
      }
    }, state.order.notionError || state.order.notionReady === false ? 5000 : 1600);
  }

  async function load(trigger, url, saved, preview = false, contact) {
    const state = begin(trigger, saved, contact);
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
    if (name === 'facebookLink' && (!fields.channel || fields.channel.value==='facebook')) {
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
    if (!active?.preview || active.order || active.busy) return;
    updatePayment();
    if (key==='channel') {
      showFieldError('facebookLink','');
      if (event.type==='change' && fields.contact) fields.contact.value='';
    }
    if (required.includes(key)) showFieldError(key, fieldError(key));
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
    const { buyer, date, facebookLink, note, channel='facebook', contact, method, deposit, ship, tradeName, tradeValue, resale } =
      Object.fromEntries(new FormData(form));
    let first;
    for (const key of required) {
      const error = fieldError(key);
      showFieldError(key, error);
      if (error && !first) first = fields[key];
    }
    if (first) { first.focus(); return; }
    if (channel==='zalo' && !contact.trim()) {
      message('Nhập số hoặc tài khoản Zalo của khách.',true);
      fields.contact.focus();
      return;
    }
    const amount = saleInput.priceVnd(fields.price.value), customer = saleInput.facebookProfile(facebookLink);
    const { itemId, leadId, revision } = state.preview;
    state.busy = save.disabled = close.disabled = true; ButtonUI.busy(save, true);
    form.querySelectorAll('input').forEach(input => { input.readOnly = true; });
    form.querySelectorAll('select').forEach(select => { select.disabled=true; });
    message('Đang ghi bán…');
    try {
      const order = await api('/api/sales/record', 'POST', {
        itemId, leadId, revision, buyer, price: amount, date, facebookLink: channel==='facebook' ? customer.url : '', note,
        channel,contact,method,deposit,ship,tradeName,tradeValue,resale,recordKey: state.key, confirm: true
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
      if (fields.deposit) fields.deposit.readOnly=!!state.preview.deposit;
      form.querySelectorAll('select').forEach(select => { select.disabled=false; });
    }
  });

  at('finance').addEventListener('click', async event => {
    const button = event.target.closest('button[data-finance]');
    const state = active;
    if (!button || !state?.order || state.busy) return;
    state.busy = close.disabled = true;
    ButtonUI.busy(button,true);
    message();
    try {
      const changed = await window.saleFinance.act(button,state.order);
      if (changed) {
        const order = await api(orderPath+state.order.id,'GET',null,true);
        if (active===state) showOrder(state,order);
        Promise.resolve().then(()=>state.saved?.(order)).catch(()=>{});
      }
    } catch(error) { message(error.message,true); }
    finally {
      state.busy = close.disabled = false;
      ButtonUI.busy(button,false);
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
  close.onclick = () => { if (!active?.busy) dialog.close(); };
  dialog.addEventListener('cancel', event => { if (active?.busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const state = active;
    active = null;
    clearTimeout(state?.timer);
    clearTimeout(state?.webTimer);
    if (state?.trigger?.isConnected) state.trigger.focus();
    else if (state) document.querySelector('#nav button.on')?.focus({preventScroll:true});
  });
  window.saleRecord = {
    open(itemId, { leadId, trigger, saved, contact } = {}) {
      const params = new URLSearchParams({ itemId });
      if (leadId) params.set('leadId', leadId);
      return load(trigger, '/api/sales/record?' + params, saved, true, contact);
    },
    view(id, trigger, saved) { return load(trigger, orderPath + id, saved); },
    paintSteps, pending
  };
})();
