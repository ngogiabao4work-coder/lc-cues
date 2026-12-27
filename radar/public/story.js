(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const editingSlot = window.parent !== window && new URLSearchParams(location.search).get('slot') === '1';
  const products = editingSlot ? [] : StoryProducts;
  let editor;
  const all = selector => document.querySelectorAll(selector);
  const layouts = {clean:'Ảnh sạch', price:'Tên và giá', collage:'Ghép chi tiết'};
  const palette = {'#fff3db':'Kem', '#171716':'Đen', '#d9ad59':'Vàng', '#a1b96d':'Cốm', '#142e21':'Xanh đậm'};
  const before = [], after = [];
  const images = new Map();
  const logo = new Image();
  let draft, templates, saved, toastTimer, inputTimer;
  let exporting = false;
  let saveLabel = '';
  let tool = 'text', selected = 'price', slot = 0;
  const canvas = storyCanvas({
    select, current:() => tool === 'layout' ? null : selected,
    change:fields => {
      Object.assign(layer(), fields);
      refresh();
    },
    commit, cancel:() => restore(saved),
  });

  const product = () => products.find(item => item.id === draft.productId);
  const layer = () => tool === 'photo' ? draft.doc.photos[slot] : draft.doc[selected];

  function toast(message) {
    clearTimeout(toastTimer);
    $('#toast').textContent = message;
    $('#toast').hidden = false;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000);
  }

  function showProblem(message, retry) {
    $('#problem').hidden = false;
    $('#problem span').textContent = message;
    const button = $('#problem button');
    button.textContent = retry ? 'Thử lại' : 'Tải lại';
    button.onclick = retry || (() => location.reload());
  }

  StoryStorage.onStatus = (state, message, lastTemplates) => {
    $('#problem').hidden = true;
    saveLabel = {saved:'Đã lưu nháp', saving:'Đang lưu…'}[state] || 'Chưa lưu nháp';
    $('#status').textContent = inputTimer ? 'Đang sửa…' : saveLabel;
    if (state === 'error') showProblem(message, StoryStorage.retry);
    if (state === 'conflict') {
      $('#saveDialog').close();
      templates = lastTemplates;
      showTemplates();
      refresh();
      showProblem(message);
    }
  };

  function persist() {
    if (!editingSlot) StoryStorage.save({draft, templates});
  }

  function commit() {
    clearTimeout(inputTimer);
    inputTimer = null;
    $('#status').textContent = saveLabel;
    const next = JSON.stringify(draft);
    if (saved === next) return;
    before.push(saved);
    if (before.length > 60) before.shift();
    after.length = 0;
    saved = next;
    persist();
    refresh();
  }

  function restore(snapshot) {
    const previous = draft.productId;
    draft = JSON.parse(snapshot);
    saved = snapshot;
    slot = Math.min(slot, draft.doc.photos.length - 1);
    if (tool === 'photo') selected = 'photo' + slot;
    if (previous !== draft.productId) populatePhotos();
    refresh();
  }

  function undo(from, to) {
    if (canvas.dragging || !from.length) return;
    to.push(saved);
    restore(from.pop());
    persist();
  }

  function edit(values) {
    if (tool !== 'photo') layer().visible = true;
    Object.assign(layer(), values);
    commit();
  }

  function select(id) {
    if (selected !== id || tool === 'layout') $('.controls').scrollTop = 0;
    selected = id;
    if (id.startsWith('photo')) {
      slot = Number(id.slice(-1));
      tool = 'photo';
    } else {
      tool = id === 'logo' ? 'logo' : 'text';
    }
    refresh();
    return layer();
  }

  function switchTool(next) {
    $('.controls').scrollTop = 0;
    if (next === 'layout') {
      tool = next;
      refresh();
      return;
    }
    if (next !== 'text') return select(next === 'photo' ? 'photo' + slot : 'logo');
    const field = $('#field').value;
    const visible = ['name','price','code','custom'].find(id => draft.doc[id].visible);
    select(draft.doc[field].visible ? field : visible || field);
  }

  function updatePanel() {
    const doc = draft.doc;
    const target = layer();
    for (const button of all('[data-tool]')) {
      const active = button.dataset.tool === tool;
      button.setAttribute('aria-pressed', active);
      $('#' + button.dataset.tool + 'Tools').hidden = !active;
    }
    $('#title').textContent = {text:'Chữ', photo:'Ảnh', layout:'Bố cục', logo:'Logo'}[tool];
    $('#visibility').hidden = tool !== 'text' && tool !== 'logo';
    $('#styles').hidden = tool === 'layout';
    $('#effects').hidden = tool !== 'text';
    $('#resetPhoto').hidden = tool !== 'photo';
    $('#crop').hidden = true;
    if (tool === 'layout') {
      const recipe = JSON.stringify(StoryModel.template(doc));
      for (const button of all('[data-recipe]')) {
        button.setAttribute('aria-pressed', button.dataset.recipe === recipe);
      }
      return;
    }
    if (tool === 'text') {
      $('#field').value = selected;
      $('#bound').hidden = selected === 'custom';
      $('#bound').value = StoryRender.textValue(doc, product(), selected);
      $('textarea').hidden = selected !== 'custom';
      $('#bold').setAttribute('aria-pressed', target.bold);
      for (const button of all('[data-align]')) button.setAttribute('aria-pressed', button.dataset.align === target.align);
    }
    if (tool === 'photo') {
      $('#slotLabel').hidden = doc.photos.length === 1;
      $('#slot').value = selected;
      $('#blur').checked = doc.blur;
      for (const button of all('[data-fit]')) button.setAttribute('aria-pressed', button.dataset.fit === target.fit);
    }
    for (const input of all('[data-field]')) {
      if (input.closest('[hidden]')) continue;
      const key = input.dataset.field;
      const value = target[key];
      if (input.type === 'checkbox') input.checked = value;
      else if (input.type === 'number' && document.activeElement === input) continue;
      else if (input.value !== String(value)) input.value = value;
      if (input.type === 'range') {
        input.previousElementSibling.value = {zoom:Math.round(value * 100) + '%', size:value + ' px', angle:value + '°'}[key];
      }
    }
    const color = tool === 'photo' ? doc.background : target.color;
    $('#paletteTitle').textContent = {text:'Màu chữ', logo:'Màu logo', photo:'Màu nền'}[tool];
    $('#color').value = color;
    for (const button of all('[data-color]')) button.setAttribute('aria-pressed', button.dataset.color === color);
    $('#center').textContent = tool === 'photo' ? 'Căn giữa ảnh' : 'Căn giữa theo chiều ngang';
  }

  function refresh() {
    const item = product();
    $('#product').value = draft.productId;
    $('#undo').disabled = !before.length;
    $('#redo').disabled = !after.length;
    const index = draft.doc.photos[slot].index;
    for (const button of all('[data-photo-index]')) {
      const n = Number(button.dataset.photoIndex);
      const position = draft.doc.photos.findIndex(p => p.index === n);
      button.setAttribute('aria-pressed', n === index);
      if (position >= 0 && draft.doc.layout === 'collage') {
        button.dataset.slot = ['Lớn','Trái','Phải'][position];
        button.title = position === slot ? 'Ô đang chọn' : 'Đổi chỗ với ô ' + button.dataset.slot.toLowerCase();
      } else {
        delete button.dataset.slot;
        button.title = 'Góc chụp ' + (n + 1);
      }
    }
    updatePanel();
    const box = canvas.draw(draft.doc, item, images.get(item.id), logo);
    $('#save').disabled = StoryStorage.conflict || !$('#missing').hidden;
    $('#preview').disabled = exporting || !$('#missing').hidden;
    if (tool === 'photo' && box?.cropped) {
      $('#crop').hidden = false;
      $('#crop').textContent = 'Ảnh đang bị cắt. Bấm “Giữ trọn” để thấy đủ ảnh.';
    }
  }

  function resetPhoto(index) {
    const image = images.get(draft.productId)[index];
    const next = StoryModel.photo(index);
    if (draft.doc.photos.length === 1 && image.naturalWidth > image.naturalHeight) {
      next.fit = 'contain';
      draft.doc.blur = true;
    }
    draft.doc.photos[slot] = next;
  }

  function choosePhoto(index) {
    const photos = draft.doc.photos;
    const other = photos.findIndex(p => p.index === index);
    if (other === -1) {
      resetPhoto(index);
    } else {
      [photos[slot], photos[other]] = [photos[other], photos[slot]];
    }
    select('photo' + slot);
    commit();
  }

  // Vẽ thu nhỏ một lần khi đổi món. Mỗi mẫu chỉ giữ bản xem nhỏ, không giữ cả khung 1080p.
  const sampleCanvas = document.createElement('canvas');
  function layoutButton(name, doc) {
    const item = product();
    const preview = StoryModel.apply(doc, item.photos.length);
    const source = images.get(item.id);
    const button = document.createElement('button');
    if (preview.photos.some(p => !source[p.index]?.naturalWidth)) {
      button.disabled = true;
      button.textContent = name + ' · Thiếu ảnh';
      return button;
    }
    StoryRender.draw(sampleCanvas, preview, item, source, logo);
    const thumb = document.createElement('canvas');
    thumb.width = 144;
    thumb.height = 256;
    const context = thumb.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(sampleCanvas, 0, 0, thumb.width, thumb.height);
    button.append(thumb, name);
    button.dataset.recipe = JSON.stringify(preview);
    button.onclick = () => applyLayout(preview);
    return button;
  }

  function populatePhotos() {
    const item = product();
    $('#photos').replaceChildren();
    images.get(item.id).forEach((img, index) => {
      const button = document.createElement('button');
      button.dataset.photoIndex = index;
      if (img.naturalWidth) {
        img.alt = 'Góc chụp ' + (index + 1);
        button.append(img);
        button.onclick = () => choosePhoto(index);
      } else {
        button.disabled = true;
        button.textContent = 'Lỗi ảnh';
      }
      $('#photos').append(button);
    });
    $('#layouts').replaceChildren();
    for (const [layout, name] of Object.entries(layouts)) {
      const button = layoutButton(name, StoryModel.create(layout, item.photos.length));
      button.dataset.layout = layout;
      $('#layouts').append(button);
    }
    showTemplates();
  }

  function applyLayout(doc) {
    const custom = draft.doc.custom;
    draft.doc = StoryModel.apply(doc, product().photos.length);
    if (custom.text) draft.doc.custom = custom;
    slot = 0;
    commit();
    refresh();
  }

  function showTemplates() {
    const list = $('#templates');
    list.replaceChildren();
    if (!templates.length) {
      const empty = document.createElement('p');
      empty.textContent = editingSlot ? 'Chưa có mẫu đã lưu.' : 'Chọn “Lưu mẫu” để dùng lại bố cục của em.';
      list.append(empty);
    }
    for (const template of templates) {
      const row = document.createElement('div');
      row.className = 'row';
      const use = layoutButton(template.name, template.doc);
      if (editingSlot) {
        row.append(use);
        list.append(row);
        continue;
      }
      const remove = document.createElement('button');
      remove.className = 'icon';
      remove.disabled = StoryStorage.conflict;
      remove.title = 'Xoá mẫu ' + template.name;
      remove.setAttribute('aria-label', remove.title);
      remove.innerHTML = '<svg><use href="#bin"/></svg>';
      remove.onclick = () => {
        if (!confirm('Xoá mẫu “' + template.name + '”?')) return;
        templates = templates.filter(entry => entry !== template);
        row.remove();
        if (!templates.length) showTemplates();
        persist();
      };
      row.append(use,remove);
      list.append(row);
    }
  }

  function setColor(color) {
    if (tool === 'photo') {
      draft.doc.background = color;
      draft.doc.blur = false;
    } else {
      layer().color = color;
      layer().visible = true;
    }
    refresh();
  }

  function listen() {
    window.addEventListener('beforeunload', event => {
      if (JSON.stringify(draft) === saved) return;
      event.preventDefault();
      event.returnValue = true;
    });
    if (!editingSlot) $('#return').onclick = event => {
      // Thẻ do Radar mở có thể đóng để về đúng bộ lọc và bài đang soạn.
      if (history.length === 1 && document.referrer.startsWith(location.origin + '/')) {
        event.preventDefault();
        window.close();
      }
    };
    $('#product').onchange = event => {
      draft.productId = event.target.value;
      draft.doc = StoryModel.apply(StoryModel.template(draft.doc), product().photos.length);
      if (selected === 'custom') selected = 'price';
      populatePhotos();
      commit();
    };
    $('#undo').onclick = () => undo(before, after);
    $('#redo').onclick = () => undo(after, before);
    document.addEventListener('keydown', event => {
      if (event.target.matches('textarea, input[type=number], input[type=text]') || $('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (!(event.ctrlKey || event.metaKey) || !['z','y'].includes(key)) return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) undo(after,before);
      else undo(before,after);
    });
    for (const button of all('[data-tool]')) button.onclick = () => switchTool(button.dataset.tool);
    for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close();
    for (const button of all('[data-align]')) button.onclick = () => edit({align:button.dataset.align});
    for (const button of all('[data-step]')) button.onclick = () => edit({size: Math.min(220,Math.max(24,layer().size + Number(button.dataset.step)))});
    for (const button of all('[data-fit]')) button.onclick = () => edit({fit:button.dataset.fit, zoom:1, x:0, y:0});
    for (const selectBox of all('#field, #slot')) selectBox.onchange = () => select(selectBox.value);
    $('#center').onclick = () => edit(tool === 'photo' ? {x:0, y:0} : {x:540});
    $('#resetPhoto').onclick = () => {
      resetPhoto(layer().index);
      commit();
    };
    $('#bold').onclick = () => edit({bold:!layer().bold});
    $('#blur').onchange = () => {
      draft.doc.blur = $('#blur').checked;
      commit();
    };
    for (const input of all('[data-field]')) {
      const key = input.dataset.field;
      input.oninput = () => {
        if (input.type === 'number' && !input.validity.valid) return;
        if (input.type === 'number' && input.value === '') return;
        if (tool !== 'photo' && key !== 'visible') layer().visible = true;
        if (input.type === 'checkbox') layer()[key] = input.checked;
        else if (input.type === 'range' || input.type === 'number') layer()[key] = input.valueAsNumber;
        else layer()[key] = input.value;
        if (key === 'text' || input.type === 'number') {
          $('#status').textContent = 'Đang sửa…';
          clearTimeout(inputTimer);
          inputTimer = setTimeout(commit, 350);
        }
        refresh();
      };
      input.onchange = () => {
        if (input.type === 'number') {
          const size = Math.min(220, Math.max(24, Math.round(+input.value || layer().size)));
          input.value = size;
          if (size !== layer().size) layer().visible = true;
          layer().size = size;
        }
        commit();
        refresh();
      };
    }
    for (const [color, label] of Object.entries(palette)) {
      const button = document.createElement('button');
      button.dataset.color = color;
      button.title = label;
      button.setAttribute('aria-label', label);
      button.style.setProperty('--swatch',color);
      button.onclick = () => {
        setColor(color);
        commit();
      };
      $('#palette').insertBefore(button, $('#palette label'));
    }
    $('#color').oninput = event => setColor(event.target.value);
    $('#color').onchange = commit;
    $('#preview').onclick = async () => {
      exporting = true;
      $('#preview').disabled = true;
      try {
        await canvas.preview('Story-' + product().code + '-' + draft.doc.layout + '.jpg');
      } catch (err) {
        toast(err.message);
      } finally {
        exporting = false;
        $('#preview').disabled = !$('#missing').hidden;
      }
    };
    if (editingSlot) {
      $('#save').onclick = () => editor.apply(structuredClone(draft.doc));
      return;
    }
    $('#save').onclick = () => {
      if (templates.length >= 24) return toast('Đã có 24 mẫu. Xoá bớt một mẫu trong Bố cục để lưu thêm.');
      $('#templateName').setCustomValidity('');
      $('#templateName').value = '';
      $('#saveDialog').showModal();
      $('#templateName').focus();
    };
    $('#templateName').oninput = event => event.target.setCustomValidity('');
    $('#saveDialog form').onsubmit = event => {
      event.preventDefault();
      const input = $('#templateName');
      const name = input.value.trim();
      if (!name || templates.some(t => t.name.toLowerCase() === name.toLowerCase())) {
        input.setCustomValidity(name ? 'Tên mẫu này đã được dùng.' : 'Em đặt tên mẫu nhé.');
        return input.reportValidity();
      }
      templates.unshift({name, doc:StoryModel.template(draft.doc)});
      showTemplates();
      $('#saveDialog').close();
      persist();
      switchTool('layout');
    };
  }

  async function start() {
    const tone = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    let theme = tone;
    try { theme = localStorage.getItem('lcr_theme') || tone; } catch {}
    document.documentElement.dataset.theme = theme;
    $('#status').textContent = 'Đang mở…';
    $('#product').disabled = true;
    if (editingSlot) {
      editor = window.parent.storySlot;
      $('#today').hidden = $('#status').hidden = $('#download').hidden = true;
      $('#save').textContent = 'Áp dụng';
      const back = $('#return');
      back.ariaLabel = back.title = 'Hủy chỉnh sửa';
      back.href = '#';
      back.onclick = event => {
        event.preventDefault();
        editor.cancel();
      };
      $('.product').firstChild.textContent = 'Sản phẩm';
      $('#product').ariaLabel = 'Sản phẩm';
      $('#product').title = editor.product.name;
      products.push(editor.product);
    }
    const loads = [];
    for (const item of products) {
      $('#product').add(new Option(item.name, item.id));
      const photos = item.photos.map(url => {
        const image = new Image();
        image.src = url;
        // Một ảnh lỗi chỉ chặn việc xuất những bố cục đang dùng chính ảnh đó.
        loads.push(image.decode().catch(() => image.removeAttribute('src')));
        return image;
      });
      images.set(item.id,photos);
    }
    logo.src = '/logo-lc.svg';
    const sample = 'Sản phẩm có mã ĐỎ đ 123';
    loads.push(logo.decode(), document.fonts.load('500 72px Spectral',sample), document.fonts.load('500 72px Inter',sample));
    const [state] = await Promise.all([StoryStorage.load(), ...loads]);
    const item = products[0];
    draft = editingSlot ? {productId:item.id, doc:structuredClone(editor.doc)}
      : state.draft || {productId:item.id, doc:StoryModel.create('price', item.photos.length)};
    templates = state.templates;
    saved = JSON.stringify(draft);
    saveLabel = state.draft ? 'Đã lưu nháp' : '';
    $('#status').textContent = saveLabel;
    if (draft.doc.layout !== 'price') tool = 'layout';
    listen();
    populatePhotos();
    refresh();
    $('main').inert = false;
    $('#product').disabled = editingSlot;
  }

  start().catch(error => {
    $('#status').textContent = '';
    showProblem('Chưa mở được bản nháp hoặc ảnh mẫu. Kiểm tra kết nối với Radar.');
    console.error(error);
  });
})();
