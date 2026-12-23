'use strict';

(() => {
  const app = window.LC;
  const {commands, state, body, open, esc, any, copy, toast, icon, refreshStatus} = app;
  const {price, money} = window.LCCatalog;
  const labels = {
    hunt:'Nhờ tìm cơ', visit:'Hẹn thử cơ', hold:'Giữ cây 30 phút', alert:'Nhận thông báo',
    trade:'Thu cũ lên đời', consign:'Ký gửi', inquiry:'Gửi lời nhắn'
  };
  const stages = {
    new:'Đã tiếp nhận', reviewing:'Đang xử lý', confirmed:'Đã xác nhận',
    shipping:'Đang giao', completed:'Hoàn tất', cancelled:'Đã hủy', expired:'Hết hạn'
  };
  const tokenPattern = /^[\w-]{43}$/;
  const time = ms => new Date(ms).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
  const titleFor = record => labels[record.kind] + (record.code ? ' · #' + record.code : '');

  // Khi mất phản hồi, cùng mã gửi sẽ trả lại biên nhận cũ, kể cả khi cây đã bị khóa.
  // Lưu mốc giá và khóa công khai để khôi phục đúng lần gửi khi tải lại tab.
  // Ảnh, liên hệ, lời nhắn và mã tra cứu chỉ tồn tại trong bộ nhớ.
  function snapshot(item) {
    return {code:item.code, unitKey:item.unitKey || null, displayPrice:item.displayPrice || null};
  }
  function validTarget(item) {
    return item && typeof item.code === 'string' && app.knownCode(item.code) &&
      (item.unitKey === null || typeof item.unitKey === 'string' && /^[a-f0-9]{32}$/.test(item.unitKey)) &&
      (item.displayPrice === null || Number.isSafeInteger(item.displayPrice) && item.displayPrice > 0);
  }
  const releaseText = 'Báo khi có thể giữ lại cây này.';
  const priceText = codes => 'Báo khi giảm giá' + (codes.length === 1 ? '.' : ' các mã ' + codes.map(c=>'#'+c).join(', '));
  const pendingKey = 'lc.shop.pending.v1';
  const pending = new Map();
  const keyFor = row => row.kind + ':' + row.code;
  const recent = row => row.startedAt <= Date.now() && Date.now() - row.startedAt < 86400000;
  try {
    const rows = JSON.parse(sessionStorage.getItem(pendingKey) || '[]');
    for (const row of rows) {
      if (row && Object.hasOwn(labels,row.kind) && (row.code === '' || app.knownCode(row.code)) &&
          /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(row.requestId) &&
          Number.isSafeInteger(row.startedAt) && recent(row)) {
        const {kind,code,requestId,startedAt} = row;
        const attempt = {kind,code,requestId,startedAt};
        if (['hold','alert'].includes(kind) && Array.isArray(row.targets) &&
            row.targets.length && row.targets.length <= 500 && row.targets.every(validTarget)) {
          attempt.targets = row.targets.map(snapshot);
          if (row.template === 'release' || row.template === 'price') attempt.template = row.template;
        }
        pending.set(keyFor(row),attempt);
      }
    }
  } catch { /* Tab riêng tư vẫn có thể thử lại ngay trong trang. */ }

  function savePending() {
    try {
      if (!pending.size) return sessionStorage.removeItem(pendingKey);
      const rows = [...pending.values()].filter(recent).map(({kind,code,requestId,startedAt,targets,template}) =>
        ({kind,code,requestId,startedAt,targets,template}));
      sessionStorage.setItem(pendingKey,JSON.stringify(rows));
    } catch { /* Giữ mã trong bộ nhớ nếu trình duyệt chặn lưu. */ }
  }

  // Sau hai lần mất phản hồi, cửa hàng có thể đã nhận bản đầu hoặc bản đã sửa.
  // Chỉ giữ hai bản trong trang hiện tại. Mỗi lần thử lại vẫn dùng chung mã gửi.
  function rememberDraft(attempt, fields, photos) {
    const draft = {fields,photos:photos.slice()};
    const first = attempt.first;
    if (!first) {
      attempt.first = draft;
      return;
    }
    const changed = Object.keys(fields).some(name=>fields[name] !== first.fields[name]) ||
      photos.length !== first.photos.length || photos.some((photo,i)=>photo !== first.photos[i]);
    if (changed) attempt.edited = draft;
  }

  async function api(endpoint, token, payload) {
    const headers = {};
    if (payload) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch('api/showroom/' + endpoint,{
      method:endpoint === 'track' ? 'GET' : 'POST', headers,
      cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
      body:payload ? JSON.stringify(payload) : undefined,
      signal:AbortSignal.timeout(35000)
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw Error('Dịch vụ đang bận. Hãy thử lại sau.');
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || 'Hãy thử lại sau.'),{status:response.status});
    return data;
  }
  function explain(e) {
    if (e instanceof TypeError || e.name === 'TimeoutError') return 'Chưa nhận được phản hồi. Thử lại tại đây để kiểm tra cùng yêu cầu.';
    return e.message;
  }

  // Người mua tự giữ mã bí mật, không đưa mã vào URL, lịch sử trình duyệt hoặc GA.
  function showReceipt(data, token) {
    const mayCancel = ['new','reviewing'].includes(data.status) ||
      (['alert','hunt'].includes(data.kind) && data.status === 'confirmed');
    const matches = (data.matches || []).filter(row => {
      const product = app.find(row.code);
      return product && (!row.unitKey || product.unitKey === row.unitKey);
    });
    const stale = matches.length < (data.matches?.length || 0);
    open(titleFor(data),`<div class="shop-form">
      <h3>${esc(stages[data.status])}</h3>
      ${['hunt','alert'].includes(data.kind) && ['new','reviewing','confirmed'].includes(data.status) ? '<p>Tra cứu lại bằng mã bên dưới để xem cây phù hợp và phản hồi của Long.</p>' : ''}
      <p>Cập nhật lúc ${time(data.updatedAt)} (giờ Việt Nam)</p>
      ${data.expiresAt && data.expiresAt > Date.now() ? `<p>Giữ đến ${time(data.expiresAt)}.</p>` : ''}
      ${data.reply ? `<div class="shop-reply"><b>Phản hồi từ LC Cues</b><p>${esc(data.reply)}</p></div>` : ''}
      ${stale ? '<p class="shop-reply">Kho có cây phù hợp vừa cập nhật. Hãy chép mã bên dưới, tải lại trang rồi tra cứu lại để xem đúng cây.</p>' : ''}
      ${matches.map(row=>
        `<a class="shop-reply" href="#p-${row.code}"><b>#${row.code} · ${esc(app.find(row.code).name)}</b>
          <p>${esc(row.reason)}</p></a>`).join('')}
      <label>Lưu mã này để tra cứu riêng
        <input readonly id="ticket" autocomplete="off" value="${esc(token)}">
      </label>
      <div class="actions">
        <button class="pill dark" id="copy-ticket">Chép mã</button>
        <button class="pill outline" id="check-ticket">Cập nhật</button>
      </div>
      ${mayCancel ? `<details><summary>Hủy yêu cầu</summary>
        <p>Long sẽ dừng xử lý yêu cầu này.</p><button class="text-btn" id="cancel-ticket">Xác nhận hủy</button></details>` : ''}
      <p role="alert" hidden></p>
    </div>`);
    const field = body.querySelector('#ticket');
    field.onclick = () => field.select();
    body.querySelector('#copy-ticket').onclick = async () => {
      try { await navigator.clipboard.writeText(token); toast('Đã chép mã tra cứu'); }
      catch { field.select(); toast('Đã chọn mã. Hãy sao chép để lưu lại.'); }
    };
    body.querySelector('#check-ticket').onclick = e=>check(token,e.currentTarget);
    const cancel = body.querySelector('#cancel-ticket');
    if (cancel) cancel.onclick = e=>check(token,e.currentTarget,true);
  }

  async function check(token, button, cancel=false) {
    if (button.disabled) return;
    if (!tokenPattern.test(token)) return toast('Mã tra cứu phải gồm 43 ký tự.');
    const controls = [button, ...body.querySelectorAll('#cancel-ticket,#check-ticket')];
    controls.forEach(control=>{control.disabled=true;});
    try {
      const record = await api(cancel ? 'cancel' : 'track',token);
      if (button.isConnected) showReceipt(record,token);
      if (cancel) refreshStatus();
    } catch (e) {
      if (button.isConnected) toast(explain(e));
    } finally { controls.forEach(control=>{control.disabled=false;}); }
  }
  function receive(row) {
    showReceipt(row.receipt,row.receipt.token);
    pending.delete(keyFor(row));
    savePending();
  }

  commands.track = () => {
    const retries = [...pending.values()].filter(recent);
    const ready = retries.find(row=>row.receipt);
    if (ready) return receive(ready);
    const choices = retries.flatMap(row=>row.edited
      ? [{row,label:'Bản đã sửa'},{row,label:'Bản đầu',first:true}]
      : [{row,label:'Thử lại'}]);
    const form = open('Tra cứu yêu cầu',`<form class="shop-form">
      ${retries.length ? '<b>Yêu cầu chưa nhận được mã</b>' : ''}
      ${choices.map(({row,label})=>`<button type="button" class="pill outline" data-retry>${label} · ${esc(titleFor(row))}</button>`).join('')}
      <label>Mã riêng nhận được khi gửi yêu cầu<input type="password" autocomplete="off" name="ticket" required maxlength="64"></label>
      <button type="submit" class="pill dark">Tra cứu</button>
      <button type="button" data-act="contact" class="text-btn">Liên hệ Long nếu quên mã</button>
    </form>`).querySelector('form');
    form.querySelectorAll('[data-retry]').forEach((button,index)=>{
      const {row,first} = choices[index];
      button.onclick = () => {
        if (!pending.has(keyFor(row))) return commands.track();
        request(row.kind,{code:row.code,first});
      };
    });
    form.onsubmit = e => {
      e.preventDefault();
      check(form.elements.ticket.value.trim(),form.querySelector('[type=submit]'));
    };
  };

  async function prepare(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16000000) throw Error('Chọn JPG, PNG hoặc WebP dưới 16 MB.');
    const image = await createImageBitmap(file).catch(()=>null);
    if (!image) throw Error('Ảnh này không đọc được. Chọn ảnh khác.');
    const canvas = document.createElement('canvas');
    try {
      const scale = Math.min(1,1440/Math.max(image.width,image.height));
      canvas.width = Math.max(1,Math.round(image.width * scale));
      canvas.height = Math.max(1,Math.round(image.height * scale));
      const ctx = canvas.getContext('2d',{alpha:false});
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for (const quality of [.86,.72,.55]) {
        const photo = canvas.toDataURL('image/jpeg',quality);
        if (photo.length < 1398100) return photo;
      }
      throw Error('Ảnh quá lớn. Vui lòng chọn ảnh nhỏ hơn.');
    } finally { image.close(); }
  }
  function attachPhotos(form, initial=[]) {
    const picker = form.elements.photos;
    const photos = initial.slice();
    if (!picker) return photos;
    const row = form.querySelector('.attachments');
    const render = () => {
      row.innerHTML = photos.map((src,i)=>`<button type="button" aria-label="Gỡ ảnh ${i+1}"><img alt="" src="${src}">${icon('close')}</button>`).join('');
      [...row.children].forEach((button,i)=>{button.onclick=()=>{photos.splice(i,1);render();};});
    };
    render();
    picker.onchange = async () => {
      const files = [...picker.files];
      picker.value = '';
      if (photos.length+files.length > 4) return toast('Chọn tối đa 4 ảnh.');
      const submit = form.querySelector('[type=submit]');
      picker.disabled = submit.disabled = true;
      try {
        for (const file of files) photos.push(await prepare(file));
      } catch (e) { toast(explain(e)); }
      finally {
        render();
        picker.disabled = submit.disabled = false;
      }
    };
    return photos;
  }

  function compose(kind, options) {
    const code = options.code || '';
    const item = any(code);
    const trade = kind === 'trade';
    const sell = trade || kind === 'consign';
    const budget = kind === 'hunt' || trade;
    const message = options.message || '';
    const required = kind === 'visit' ? ' *' : '';
    const amount = (key, title, value='') => `<label>${title} (đồng)
      <input type="number" inputmode="numeric" name="${key}" min="0" max="1000000000000" value="${esc(value)}"></label>`;
    return `<form class="shop-form" id="new-request">
      ${kind === 'visit' ? '<small class="required-note">Các mục có dấu * là bắt buộc.</small>' : ''}
      ${code ? `<p><b>#${esc(code)} ${esc(item?.name)}</b>${item && price(item) ? ' · ' + money(price(item)) : ''}</p>` : ''}
      ${kind === 'hold' ? '<p>Giữ tạm 30 phút kể từ khi tiếp nhận. Long sẽ liên hệ để xác nhận trước khi đặt cọc.</p>' : ''}
      ${sell ? `<label>Tên cây của bạn<input name="model" value="${esc(options.model || '')}" maxlength="100" placeholder="Hãng và dòng cơ" required></label>
      ${amount('asking',trade ? 'Giá mong muốn cho cây cũ' : 'Số tiền muốn nhận')}
      <output class="muted" id="difference"></output>` : ''}
      ${budget ? amount('budget',trade ? 'Ngân sách bù tối đa' : 'Ngân sách tối đa',options.budget) : ''}
      ${kind === 'visit' ? `<label>Giờ muốn thử (giờ Việt Nam) *<input type="datetime-local" required name="appointment"></label>
        <small>Long sẽ xác nhận giờ và địa điểm với bạn.</small>` : ''}
      <label>${sell ? 'Tình trạng, thông số và phụ kiện' : kind === 'hunt' ? 'Bạn đang tìm cây nào?' : kind === 'visit' ? 'Lời nhắn (tùy chọn)' : 'Lời nhắn'}
        <textarea name="message" rows="3" maxlength="1600" ${['hunt','inquiry'].includes(kind) ? 'required' : ''}>${esc(message)}</textarea>
      </label>
      ${sell && state.online ? `<label>Ảnh thực tế (tối đa 4 ảnh)<input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple></label>
        <div class="attachments"></div>` : ''}
      ${state.online ? `<label>Tên của bạn (tùy chọn)<input name="name" autocomplete="given-name" maxlength="100"></label>
        <label>Số điện thoại, Zalo hoặc link Messenger${required}<input name="contact" autocomplete="tel" minlength="3" maxlength="150" required></label>
        <label class="check"><input type="checkbox" name="consent" required> Tôi đồng ý để LC Cues lưu thông tin và liên hệ về yêu cầu này.${required}</label>` :
        '<p class="muted">Bạn có thể chép yêu cầu rồi dán vào Zalo hoặc Messenger. Gửi kèm ảnh nếu cần.</p>'}
      <p role="alert" hidden></p>
      <button type="submit" class="pill dark">${state.online ? 'Gửi yêu cầu' : 'Soạn tin nhắn'}</button>
    </form>`;
  }

  function manual(payload) {
    const message = [titleFor(payload),payload.message,
      payload.budget && 'Ngân sách tối đa ' + money(payload.budget),
      payload.asking && 'Mong muốn nhận ' + money(payload.asking),
      payload.appointment && 'Hẹn thử ' + payload.appointment.replace('T',' ')].filter(Boolean).join('\n');
    open('Gửi qua tin nhắn',`<div class="shop-form">
      <textarea rows="6" aria-label="Tin nhắn">${esc(message)}</textarea>
      <button type="button" class="pill dark" id="copy-draft">Chép tin nhắn</button>
      <p>Dán vào cuộc trò chuyện với Long để gửi.</p>
      <div class="actions">
        <a class="pill outline" href="${esc(document.querySelector('.js-zalo').href)}" target="_blank" rel="noopener">Zalo</a>
        <a class="pill outline" href="${esc(document.querySelector('.js-mess').href)}" target="_blank" rel="noopener">Messenger</a>
      </div></div>`);
    body.querySelector('#copy-draft').onclick = () => copy(body.querySelector('textarea').value,'Đã chép tin nhắn');
  }

  function prepareVisit(form) {
    form.noValidate = true;
    const fields = [...form.querySelectorAll('[required]')];
    function validate(input) {
      const error = form.querySelector('#error-'+input.name);
      let message = '';
      if (input.name === 'appointment') {
        const time = Date.parse(input.value+'+07:00');
        if (!Number.isFinite(time) || !input.validity.valid) message = 'Chọn ngày và giờ bạn muốn thử cơ.';
        else if (time <= Date.now()) message = 'Chọn giờ thử trong tương lai.';
      } else if (input.name === 'contact' && input.value.trim().length < 3) {
        message = 'Nhập số điện thoại, Zalo hoặc link Messenger để Long xác nhận.';
      } else if (input.name === 'consent' && !input.checked) {
        message = 'Bạn cần đồng ý để Long liên hệ xác nhận lịch.';
      }
      error.textContent = message;
      error.hidden = !message;
      input.setAttribute('aria-invalid',String(!!message));
      return !message;
    }
    for (const input of fields) {
      const error = document.createElement('small');
      error.className = 'field-error';
      error.hidden = true;
      error.id = 'error-'+input.name;
      input.setAttribute('aria-describedby',error.id);
      input.closest('label').after(error);
      input.addEventListener('input',()=>validate(input));
    }
    return () => {
      const invalid = fields.filter(input=>!validate(input));
      invalid[0]?.focus();
      return !invalid.length;
    };
  }

  function request(kind, options={}) {
    if (!Object.hasOwn(labels,kind)) return;
    const code = options.code || '';
    const key = keyFor({kind,code});
    const prior = pending.get(key);
    if (prior?.sending) return toast('Đang chờ LC Cues phản hồi.');
    if (prior && !recent(prior)) pending.delete(key);
    const retry = pending.get(key);
    if (retry?.receipt) return receive(retry);
    if (retry && !state.online) return toast('Kết nối lại rồi mở Tra cứu để thử lại yêu cầu trước.');
    if (retry?.template === 'release') options = {...options,message:releaseText};
    if (retry?.template === 'price') options = {...options,message:priceText(retry.targets.map(p=>p.code))};
    const form = open(labels[kind],compose(kind,options)).querySelector('form');
    const online = !!form.elements.consent;
    const validateVisit = kind === 'visit' && !retry ? prepareVisit(form) : null;
    const amount = price(any(options.code) || {});
    if (form.elements.asking && amount && kind === 'trade') {
      const hint = form.querySelector('output');
      form.elements.asking.oninput = e => {
        const ask = Number(e.target.value);
        const diff = amount - ask;
        hint.textContent = ask > 0 ? (diff > 0 ? 'Dự tính bù ' + money(diff) : 'Giá mong muốn đã đủ bù') +
          ' theo số bạn nhập. Long sẽ định giá sau khi kiểm tra cây.' : '';
      };
    }
    const draft = options.first ? retry?.first : retry?.edited || retry?.first;
    const photos = attachPhotos(form,draft?.photos);
    if (retry) {
      const hint = document.createElement('p');
      hint.textContent = draft ? 'Kiểm tra lại thông tin rồi thử gửi lại yêu cầu trước.' :
        'Nhập lại đúng thông tin và ảnh đã gửi để nhận mã. LC Cues sẽ kiểm tra yêu cầu trước để tránh tạo trùng.';
      if (code && retry.targets?.length) {
        const target = retry.targets[0];
        const title = form.querySelector('p');
        title.textContent = 'Đã gửi cho #' + code + (target.displayPrice ? ' · ' + money(target.displayPrice) : '');
      }
      form.prepend(hint);
      if (draft) {
        for (const name of ['model','name','contact','message','appointment','asking','budget']) {
          if (form.elements[name]) form.elements[name].value = draft.fields[name] || '';
        }
        form.elements.asking?.dispatchEvent(new Event('input'));
      }
    }
    const submit = form.querySelector('[type=submit]');
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled || (validateVisit && !validateVisit())) return;
      const fields = Object.fromEntries(new FormData(form));
      delete fields.photos;
      const message = [fields.model?.trim(),fields.message.trim()].filter(Boolean).join('\n');
      const payload = {
        kind,code,message,name:fields.name,contact:fields.contact,
        asking:Number(fields.asking) || null,budget:Number(fields.budget) || null,
        appointment:fields.appointment,consent:!!fields.consent,photos
      };
      if (!online) return manual(payload);
      if (!payload.message && ['hunt','inquiry'].includes(kind)) return toast('Nhập nội dung để Long có thể tư vấn.');
      if (payload.contact.trim().length < 3) return toast('Kiểm tra lại thông tin liên hệ.');
      if (!crypto.randomUUID) return toast('Vui lòng mở trang bằng HTTPS hoặc liên hệ trực tiếp với Long.');
      const old = pending.get(key);
      if (old?.sending) return;
      const attempt = old || {kind,code,startedAt:Date.now(),requestId:crypto.randomUUID()};
      if (kind === 'hold') {
        if (!attempt.targets) {
          const item = app.find(code);
          if (!item) return toast('Mã này đã rời kho.');
          attempt.targets = [snapshot(item)];
        }
        const target = attempt.targets[0];
        payload.expectedUnit = target.unitKey || undefined;
        payload.expectedPrice = target.displayPrice;
      }
      if (kind === 'alert') {
        // Các lần gửi trước khi nâng cấp chưa có mốc đối chiếu. Gửi lại đúng định dạng cũ.
        if (!old) {
          const codes = code ? [code] : [...new Set(Array.from(message.matchAll(/#(K?\d{1,9})\b/gi),m=>m[1].toUpperCase()))];
          const items = codes.map(app.find);
          if (!items.length || items.some(item => !item)) return toast('Kiểm tra lại mã cây muốn theo dõi.');
          attempt.targets = items.map(snapshot);
          if (message === releaseText) attempt.template = 'release';
          if (message === priceText(codes)) attempt.template = 'price';
        }
        payload.expectedTargets = attempt.targets;
      }
      attempt.sending = true;
      pending.set(key,attempt);
      savePending();
      const error = form.querySelector('[role=alert]');
      error.hidden = true;
      const frozen = [...form.elements].filter(field=>!field.disabled);
      frozen.forEach(field=>{field.disabled=true;});
      const prevent = e=>e.preventDefault();
      const cancelClose = e => { if (form.isConnected) prevent(e); };
      app.panel.addEventListener('cancel',cancelClose);
      const closeButton = app.panel.querySelector('[data-act=close]');
      closeButton.disabled = true;
      submit.textContent = 'Đang gửi…';
      try {
        const data = await api('requests',null,{...payload,requestId:attempt.requestId});
        if (!tokenPattern.test(data.token)) throw Error('Chưa nhận được mã tra cứu. Vui lòng thử lại.');
        attempt.receipt = data;
        if (form.isConnected && app.panel.open) receive(attempt);
        else toast('Đã nhận yêu cầu. Mở Tra cứu để lấy mã của bạn.');
        refreshStatus();
      } catch (e) {
        // Một phản hồi từ chối lần gửi đầu cho phép sửa và gửi yêu cầu mới.
        // Sau lỗi mạng, giữ mã cũ ngay cả khi khách sửa nội dung và gặp 409.
        if (![400,403,409,413,429].includes(e.status)) {
          rememberDraft(attempt,fields,photos);
        } else if (!old) {
          pending.delete(key);
          savePending();
        }
        error.textContent = explain(e);
        if (pending.has(key)) error.textContent += ' Bạn cũng có thể mở Tra cứu để thử lại.';
        error.hidden=false;
        if (!form.isConnected) toast(error.textContent);
        refreshStatus();
      } finally {
        attempt.sending = false;
        app.panel.removeEventListener('cancel',cancelClose);
        if (form.isConnected) closeButton.disabled = false;
        frozen.forEach(field=>{field.disabled=false;});
        submit.textContent = pending.has(key) ? 'Thử gửi lại' : 'Gửi yêu cầu';
      }
    };
  }
  app.request = request;
  for (const kind of Object.keys(labels)) {
    commands[kind] = async button => {
      const current = state.current?.code;
      let code = button.dataset.code || (app.find(current) ? current : '');
      if (button.id === 'reserve') {
        await refreshStatus();
        if (!button.isConnected || state.current?.code !== code) return;
        if (!state.online) return toast('Chưa kiểm tra được kho. Vui lòng hỏi Long trực tiếp.');
        if (button.dataset.act !== kind) return toast('Trạng thái vừa thay đổi. Hãy chọn lại.');
      }
      if (kind === 'consign') code = '';
      let message = '';
      if (kind === 'hunt') {
        const ref = button.dataset.reference || code;
        message = ref ? 'Mình tìm cây tương tự #' + ref : [state.category,state.query,state.filters.brand,state.filters.pin].filter(Boolean).join(' ');
      }
      if (kind === 'visit' && app.panel.classList.contains('table-panel') && app.panel.open) {
        code = '';
        message = 'Muốn thử ' + [...state.compare].map(c=>'#'+c).join(', ');
      }
      if (kind === 'alert') {
        const saved = [...state.favorites].filter(c=>app.find(c)?.displayPrice);
        if (button.dataset.list === 'favorites') {
          code = saved.length === 1 ? saved[0] : '';
          if (!saved.length) return toast('Chưa có cây đang bán với giá công khai.');
        }
        message = button.id === 'reserve' && state.held.has(code) ? releaseText : priceText(code ? [code] : saved);
      }
      request(kind,{code,message,budget:kind === 'hunt' ? state.filters.max : undefined});
    };
  }
})();
