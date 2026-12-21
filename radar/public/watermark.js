'use strict';

// Mỗi khung giữ riêng bản nháp. Chỉ xem trước khi khung được mở.
const postLogo = (() => {
  const positions = {
    tl:'Trên bên trái', tc:'Trên ở giữa', tr:'Trên bên phải',
    ml:'Giữa bên trái', mc:'Chính giữa', mr:'Giữa bên phải',
    bl:'Dưới bên trái', bc:'Dưới ở giữa', br:'Dưới bên phải'
  };
  const entries = Object.entries(positions);
  const range = (key, label, min, max, step = 1) => `
    <label class="wm-range">${label}<output data-output="${key}"></output>
      <input type="range" data-key="${key}" min="${min}" max="${max}" step="${step}" aria-label="${label}">
    </label>`;
  const presets = {
    soft:{label:'Nhẹ', sizePct:14, opacity:.60, crisp:false},
    clear:{label:'Rõ trên Facebook', sizePct:21, opacity:.98, crisp:true}
  };
  const grid = `<div class="wm-grid" role="group" aria-label="Vị trí logo">
    ${entries.map(([pos,label]) => `<button type="button" data-pos="${pos}" title="${label}" aria-label="${label}"></button>`).join('')}
  </div>`;
  const settingsHead = `
    <label class="wm-check"><input type="checkbox" role="switch" data-key="on">Chèn logo khi đăng bài</label>
    <div class="wm-line">
      <label>Logo<select data-key="logo"><option value="lc51">LC có sẵn</option><option value="custom">Logo của em</option></select></label>
      <button type="button" class="btn wm-upload">Tải logo của em</button>
      <input type="file" accept="image/png,image/webp" hidden>
    </div>
    <span class="mut wm-feedback" role="status">PNG hoặc WebP nền trong, tối đa 2 MB. Nên dùng tệp rộng từ 600 px.</span>`;
  const settingsTail = `
    <div class="wm-line">
      <label>Áp cho<select data-key="apply"><option value="all">Tất cả ảnh</option><option value="first">Ảnh đầu</option><option value="firstN">N ảnh đầu</option></select></label>
      <label class="wm-count">Số ảnh<input type="number" min="1" max="30" data-key="n"></label>
    </div>
    <label class="wm-check"><input type="checkbox" data-key="jitter">Xê dịch nhẹ mỗi lượt</label>`;
  const jobHead = `
    <label>Logo của bài<select data-key="mode">
      <option value="inherit">Theo cài đặt chung</option><option value="off">Không chèn</option><option value="custom">Tuỳ chỉnh</option>
    </select></label>`;
  const jobTail = `<label class="wm-check"><input type="checkbox" data-key="required">Dừng lượt nếu không chèn được logo</label>`;
  const individual = `
    <div class="wm-strip" role="group" aria-label="Chọn ảnh xem trước"></div>
    <div class="wm-line wm-one">
      <label><span class="wm-index"></span><select class="wm-override">
        <option value="">Theo bài</option>
        ${entries.map(([key,text]) => `<option value="${key}">${text}</option>`).join('')}
        <option value="off">Không chèn logo ảnh này</option>
      </select></label>
      <button type="button" class="btn wm-all">Áp góc này cho mọi ảnh</button>
    </div>`;

  function panel(root, isJob) {
    root.insertAdjacentHTML('beforeend', `
      <div class="wm-body">
        <div class="wm-fields">
          ${isJob ? jobHead : settingsHead}
          <div class="wm-adjust">
            <div class="wm-presets" role="group" aria-label="Chỉnh nhanh logo">
              ${Object.entries(presets).map(([key,preset]) => `<button type="button" data-wm-preset="${key}">${preset.label}</button>`).join('')}
            </div>
            <div class="wm-arrange">
              <div><span>Vị trí</span>${grid}</div>
              <div class="wm-sliders">
                ${range('sizePct','Kích thước',6,40,.5)}
                ${range('opacity','Độ đậm',30,100)}
                ${isJob ? '' : range('marginPct','Lề',3,15,.5)}
              </div>
            </div>
            <label class="wm-check"><input type="checkbox" data-key="crisp">Viền mảnh để logo nổi trên nền sáng và tối</label>
            <label>Màu<select data-key="color"><option value="auto">Tự động</option><option value="light">Sáng</option><option value="dark">Tối</option></select></label>
            ${isJob ? jobTail : settingsTail}
          </div>
        </div>
        <div class="wm-sample">
          <div class="wm-heading"><strong>Xem trước</strong><button type="button" class="wm-zoom" aria-pressed="false" hidden>Phóng to logo</button></div>
          <div class="wm-stage"><img alt="Ảnh xem trước khi đăng" hidden><span class="mut"></span></div>
          <span class="wm-note mut" role="status"></span>
          ${isJob ? individual : ''}
        </div>
      </div>`);
    const find = selector => root.querySelector(selector);
    const fields = [...root.querySelectorAll('[data-key]')];
    const photo = find('.wm-stage img'), status = find('.wm-stage span');
    const note = find('.wm-note'), strip = find('.wm-strip');
    const zoom = find('.wm-zoom');
    zoom.onclick = () => {
      const active = zoom.getAttribute('aria-pressed') !== 'true';
      zoom.setAttribute('aria-pressed', String(active));
      zoom.textContent = active ? 'Xem toàn ảnh' : 'Phóng to logo';
      photo.classList.toggle('wm-zoomed',active);
    };
    let model, job, selected, timer, lastUrl, visible = false, pending = false;
    const defaults = () => isJob ? PO.settings.watermark : model;
    const value = key => model[key] ?? defaults()[key];

    function cancel() {
      clearTimeout(timer);
      lastUrl = '';
      photo.removeAttribute('src');
      photo.hidden = true;
      zoom.hidden = true;
      status.textContent = note.textContent = '';
    }
    function preview() {
      if (!root.open || !visible || !model) return cancel();
      const example = isJob ? job : PO.jobs.find(item => item.images.length);
      const name = isJob ? selected : example?.images[0];
      if (!name) {
        cancel();
        status.textContent = isJob ? 'Thêm ảnh vào bài để xem trước.' : 'Thêm ảnh vào một bài để xem trước.';
        return;
      }
      const cfg = JSON.stringify(isJob ? {wm:model} : {global:model});
      const url = '/api/post/watermark/preview?' + new URLSearchParams({job:example.id, img:name, cfg});
      if (lastUrl === url) return;
      cancel();
      lastUrl = url;
      status.textContent = 'Đang tạo bản xem trước…';
      timer = setTimeout(() => {
        photo.onload = () => {
          if (url !== lastUrl) return;
          photo.hidden = false;
          status.textContent = '';
          const g = defaults(), i = example.images.indexOf(name);
          const on = isJob ? model.mode === 'custom' || (model.mode === 'inherit' && g.on) : g.on;
          const pos = model.images?.[name] || (isJob && model.mode === 'inherit' ? g.pos : model.pos || g.pos);
          const anchor = ['0%','50%','100%'];
          if (positions[pos]) photo.style.setProperty('--wm-anchor',anchor['lcr'.indexOf(pos[1])]+' '+anchor['tmb'.indexOf(pos[0])]);
          if (!on) note.textContent = isJob && model.mode === 'inherit' ? 'Cài đặt chung đang tắt. Chọn Tuỳ chỉnh để bật riêng cho bài.' : 'Đang tắt logo.';
          else if (model.images?.[name] === 'off') note.textContent = 'Ảnh này đã tắt logo.';
          else if ((g.apply === 'first' && i > 0) || (g.apply === 'firstN' && i >= g.n)) note.textContent = 'Ảnh này nằm ngoài phạm vi đã chọn trong Cài đặt.';
          else if (Math.min(photo.naturalWidth,photo.naturalHeight) < 300 && Math.max(photo.naturalWidth,photo.naturalHeight) < 900) note.textContent = 'Ảnh nhỏ hơn 300 px nên được bỏ qua.';
          else {
            zoom.hidden = false;
            note.textContent = 'Ảnh xem trước đã thu nhỏ. Logo được chèn trên bản đăng.';
          }
          if (zoom.hidden && photo.classList.contains('wm-zoomed')) zoom.click();
        };
        photo.onerror = () => {
          if (url !== lastUrl) return;
          status.textContent = 'Không tạo được bản xem trước. Kiểm tra ảnh và logo đã chọn.';
          lastUrl = '';
        };
        photo.src = url;
      },300);
    }
    function thumbnails() {
      if (!root.open || !job) return;
      const names = job.images;
      if (strip.children.length !== names.length || names.some((name,i) => strip.children[i].dataset.name !== name)) {
        strip.replaceChildren(...names.map((name,i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.name = name;
          const img = document.createElement('img');
          img.src = '/media/' + job.id + '/' + encodeURIComponent(name);
          img.loading = 'lazy';
          img.alt = 'Ảnh ' + (i+1);
          b.append(img);
          b.onclick = () => { selected = name; draw(); };
          return b;
        }));
      }
      for (const [i,b] of [...strip.children].entries()) {
        const override = model.images[b.dataset.name], index = entries.findIndex(([key]) => key === override);
        b.setAttribute('aria-pressed', String(selected === b.dataset.name));
        b.title = 'Ảnh ' + (i+1) + ' · ' + (positions[override] || (override === 'off' ? 'Không chèn' : 'Theo bài'));
        b.setAttribute('aria-label',b.title);
        b.classList.toggle('wm-muted',override === 'off');
        b.classList.toggle('wm-dot',index >= 0);
        if (index >= 0) {
          b.style.setProperty('--x',[15,50,85][index%3]+'%');
          b.style.setProperty('--y',[15,50,85][Math.floor(index/3)]+'%');
        }
      }
      find('.wm-one').hidden = !selected || model.mode === 'off';
      find('.wm-index').textContent = 'Vị trí ảnh ' + (names.indexOf(selected)+1);
      find('.wm-override').value = model.images[selected] || '';
      find('.wm-all').disabled = names.length < 2 || model.images[selected] === 'off';
    }
    function draw() {
      if (!model) return;
      for (const field of fields) {
        const k = field.dataset.key;
        if (field.type === 'checkbox') field.checked = !!value(k);
        else {
          const v = k === 'opacity' ? Math.round(value(k)*100) : value(k);
          if (field.value !== String(v)) field.value = v;
          if (field.type === 'range') {
            const pct = v.toLocaleString('vi-VN') + '%';
            find('[data-output="'+k+'"]').textContent = pct;
            field.setAttribute('aria-valuetext',pct);
          }
        }
      }
      for (const button of root.querySelectorAll('[data-pos]')) {
        button.setAttribute('aria-pressed',String(button.dataset.pos === value('pos')));
      }
      for (const button of root.querySelectorAll('[data-wm-preset]')) {
        const preset=presets[button.dataset.wmPreset];
        const active=['sizePct','opacity','crisp'].every(k=>value(k)===preset[k]);
        button.setAttribute('aria-pressed',String(active));
      }
      let caption;
      if (isJob) {
        find('.wm-adjust').hidden = model.mode !== 'custom';
        caption = {inherit:'Theo cài đặt chung',off:'Không chèn',custom:'Tuỳ chỉnh'}[model.mode];
        const count = Object.keys(model.images).length;
        if (count && model.mode !== 'off') caption += ' · ' + count + ' ảnh đặt riêng';
        thumbnails();
      } else {
        find('.wm-count').hidden = model.apply !== 'firstN';
        find('option[value="custom"]').disabled = !model.customFile;
        caption = model.on ? 'Đang bật · ' + positions[model.pos] + ' · ' + model.sizePct + '%' : 'Đang tắt · Dùng mặc định cho các bài đăng';
      }
      find('summary small').textContent = caption;
      preview();
    }
    function changed() {
      if (!isJob) postSettingsChanged();
      draw();
    }
    root.addEventListener('input',e => {
      const el = e.target, key = el.dataset.key;
      if (el.matches('.wm-override')) {
        if (el.value) model.images[selected] = el.value;
        else delete model.images[selected];
      } else if (key) {
        if (key === 'n' && (!el.validity.valid || !el.value)) return;
        model[key] = el.type === 'checkbox' ? el.checked : key === 'opacity' ? el.valueAsNumber/100 :
          ['number','range'].includes(el.type) ? el.valueAsNumber : el.value;
        if (key === 'mode' && model.mode === 'custom') {
          for (const k of ['pos','color','sizePct','opacity','crisp']) model[k] ??= defaults()[k];
        }
      } else return;
      changed();
    });
    for (const button of root.querySelectorAll('[data-pos]')) {
      button.onclick = () => { model.pos = button.dataset.pos; changed(); };
    }
    for (const button of root.querySelectorAll('[data-wm-preset]')) {
      button.onclick=()=>{
        const {sizePct,opacity,crisp}=presets[button.dataset.wmPreset];
        Object.assign(model,{sizePct,opacity,crisp});
        changed();
      };
    }
    if (isJob) {
      find('.wm-all').onclick = () => {
        const pos = model.images[selected] || (model.mode === 'custom' ? model.pos : defaults().pos);
        model.images = Object.fromEntries(job.images.map(name => [name,pos]));
        changed();
      };
    } else {
      const file = find('[type="file"]'), upload = find('.wm-upload'), message = find('.wm-feedback');
      find('[data-key="n"]').required = true;
      upload.onclick = () => file.click();
      file.onchange = async () => {
        const logo = file.files[0];
        file.value = '';
        if (!logo) return;
        pending = upload.disabled = true;
        message.textContent = 'Đang đọc logo…';
        try {
          if (logo.size > 2*1024*1024) throw Error('Logo phải nhỏ hơn hoặc bằng 2 MB.');
          const data = await new Promise((resolve,reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(Error('Không đọc được tệp.'));
            reader.readAsDataURL(logo);
          });
          const result = await api('/api/post/watermark/logo','POST',{data},true);
          model.customFile = result.customFile;
          model.logo = 'custom';
          message.textContent = 'Đã tải logo. Lưu cài đặt để dùng phiên bản một màu này.';
          changed();
        } catch (e) { message.textContent = e.message; }
        finally { pending = upload.disabled = false; }
      };
    }
    root.addEventListener('toggle',draw);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      preview();
    }).observe(root);
    return {
      fill(config) {
        root.hidden = !config;
        model = config && {...config};
        draw();
      },
      payload() {
        if (!model) return {};
        if (pending) throw Error('Chờ tải xong logo rồi lưu cài đặt.');
        if (model.apply === 'firstN' && !find('[data-key="n"]').validity.valid) {
          root.open = true;
          find('[data-key="n"]').focus();
          throw Error('Chọn từ 1 đến 30 ảnh.');
        }
        return {postWatermark:{...model}};
      },
      photos(editor) {
        root.hidden = !PO?.settings.watermark;
        if (root.hidden) return;
        if (job !== editor) this.close();
        job = editor;
        model = job.wm ??= {mode:'inherit',images:{}};
        for (const name of Object.keys(model.images)) if (!job.images.includes(name)) delete model.images[name];
        if (!job.images.includes(selected)) selected = job.images[0];
        draw();
      },
      close() {
        cancel();
        if (photo.classList.contains('wm-zoomed')) zoom.click();
        root.open = false;
        selected = model = job = null;
        strip.replaceChildren();
      }
    };
  }
  const settings = panel($('#po_logo'),false), editor = panel($('#pe_logo'),true);
  return {fill:cfg=>settings.fill(cfg),payload:()=>settings.payload(),photos:job=>editor.photos(job),close:()=>editor.close()};
})();
