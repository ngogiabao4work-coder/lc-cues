'use strict';

window.backgroundEditor = (root, initial, post, safe, preview) => {
  const config = structuredClone(initial || {seconds:8,slides:[]});
  const slides = config.slides;
  const q = selector => root.querySelector(selector);
  const photo = slide => '/api/web/photo?background='+slide.id;
  const button = (key,label,extra='') => `<button type="button" class="btn" data-bg="${key}" ${extra}>${label}</button>`;
  const defaults = {x:50,y:50,zoom:100,light:100};
  let selected = 0, uploading = false, products, dragged;
  root.innerHTML = `
    <div class="wbar"><h3>Ảnh nền trang chủ</h3><small class="bg-count"></small></div>
    <label class="wc bg-custom"><input type="checkbox">Dùng ảnh trình chiếu thay cho tranh theo ngày</label>
    <div class="wa">${button('file','Thêm từ máy')}${button('stock','Chọn từ kho web')}
      <input type="file" hidden accept="image/png,image/jpeg,image/webp" multiple></div>
    <div class="bg-stock" hidden></div>
    <div role="status" class="bg-status"></div>
    <div class="bg-strip"></div>
    <div class="bg-editor"></div>
    <label class="bg-time">Chuyển ảnh sau mỗi <input type="number" min="3" max="120" required value="${config.seconds}" aria-label="Thời gian chuyển ảnh"> giây</label>`;

  function paint() {
    const slide = slides[selected], image = q('.bg-frame img');
    if (!image) return;
    image.style.objectPosition = image.style.transformOrigin = slide.x+'% '+slide.y+'%';
    image.style.transform = 'scale('+slide.zoom/100+')';
    image.style.filter = 'brightness('+slide.light+'%)';
  }
  function redraw() {
    q('.bg-count').textContent = slides.length+' / 12';
    q('.bg-custom').hidden = !slides.length;
    q('.bg-custom input').checked = config.useSlides === true;
    q('.bg-strip').innerHTML = slides.map((slide,i)=>`
      <button type="button" draggable="true" data-index="${i}" aria-label="Ảnh nền ${i+1}" aria-pressed="${i===selected}">
        <img draggable="false" src="${photo(slide)}" alt=""><span>${i+1}</span></button>`).join('');
    const slide = slides[selected];
    if (!slide) {
      q('.bg-editor').innerHTML = '<p class="mut">Trang chủ dùng tranh theo ngày. Ảnh cây nổi bật nằm cạnh tên cây. Thêm ảnh ở đây để thay tranh bằng ảnh trình chiếu riêng.</p>';
      return;
    }
    const range = (key,label,min,max) => `<label>${label} <output>${slide[key]}%</output>
      <input type="range" data-field="${key}" min="${min}" max="${max}" value="${slide[key]}"></label>`;
    q('.bg-editor').innerHTML = `
      <div class="wbar"><div class="wa">
        ${button('left','←','aria-label="Đưa ảnh về trước" '+(selected===0?'disabled':''))}
        ${button('right','→','aria-label="Đưa ảnh về sau" '+(selected===slides.length-1?'disabled':''))}
        ${button('remove','Gỡ ảnh')}</div>${button('reset','Đặt lại khung')}</div>
      <div class="bg-frame"><img src="${photo(slide)}" alt="Căn ảnh nền"></div>
      <div class="bg-sliders">${range('zoom','Phóng to',100,200)}${range('light','Độ sáng',30,150)}
        ${range('x','Vị trí ngang',0,100)}${range('y','Vị trí dọc',0,100)}</div>
      <label>Tên hiển thị trên ảnh<input type="text" data-field="title" maxlength="80" value="${safe(slide.title)}"></label>
      ${slide.unitKey ? '<small>Tên ảnh dẫn đến sản phẩm khi còn trong kho web.</small>' :
        '<label class="wc"><input type="checkbox" data-field="sold" '+(slide.sold?'checked':'')+'>Hiện “Đã bán”</label>'}`;
    paint();
  }
  function changed() {
    redraw();
    root.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function move(from,to) {
    if (from === to || to < 0 || to >= slides.length) return;
    slides.splice(to,0,slides.splice(from,1)[0]);
    selected = to;
    changed();
  }
  function readPhoto(file) {
    if (file.size > 20*1024*1024) throw Error('Chọn ảnh tối đa 20 MB.');
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('Không đọc được ảnh.'));
      reader.readAsDataURL(file);
    });
  }
  async function add(files, product) {
    if (slides.length + files.length > 12) throw Error('Chọn tối đa 12 ảnh nền.');
    uploading = true;
    const status = q('.bg-status');
    try {
      const pending = [];
      for (const file of files) {
        status.textContent = 'Đang xử lý ảnh '+(pending.length+1)+' / '+files.length+'…';
        const {id} = await post('background',{data:await readPhoto(file)});
        pending.push({...defaults,id,title:product?.name || '',unitKey:product?.unitKey});
      }
      if (!slides.length) config.useSlides = true;
      slides.push(...pending);
      selected = slides.length - pending.length;
      q('.bg-stock').hidden = true;
      status.textContent = '';
      changed();
    } finally { uploading = false; }
  }
  const stock = q('.bg-stock');
  async function catalog() {
    if (!products) {
      const response = await fetch('/web-preview/catalog.json',{cache:'no-store'});
      if (!response.ok) throw Error('Lưu và xem trước để tạo kho web trên máy.');
      products = (await response.json()).products;
    }
    if (!products.length) throw Error('Kho web chưa có sản phẩm.');
    stock.hidden = false;
    stock.innerHTML = '<label>Sản phẩm<select class="bg-product">'+products.map((p,i)=>
      '<option value="'+i+'">#'+safe(p.code)+' · '+safe(p.name)+'</option>').join('')+'</select></label><div class="bg-options"></div>';
    q('.bg-product').onchange = options;
    options();
  }
  function options() {
    const product = products[q('.bg-product').value];
    q('.bg-options').innerHTML = product.photos.map((p,i)=>
      `<button type="button" data-photo="${i}" aria-label="Chọn ảnh ${i+1}"><img loading="lazy" src="/web-preview${safe(p.thumb || p.src)}" alt=""></button>`).join('');
  }
  const fileInput = q('[type=file]');
  const error = e => { q('.bg-status').textContent = e.message; };
  fileInput.onchange = () => {
    const files = [...fileInput.files];
    fileInput.value = '';
    if (files.length && !uploading) add(files).catch(error);
  };
  root.onclick = async e => {
    const target = e.target.closest('button');
    if (!target || uploading) return;
    q('.bg-status').textContent = '';
    const {bg,index,photo} = target.dataset;
    try {
      if (index != null) {
        selected = Number(index);
        redraw();
        preview();
      } else if (photo != null) {
        const product = products[q('.bg-product').value];
        const response = await fetch('/web-preview'+product.photos[photo].src);
        if (!response.ok) throw Error('Không đọc được ảnh kho web.');
        if (!uploading) await add([await response.blob()],product);
      } else if (bg === 'stock') {
        if (stock.hidden) await catalog();
        else stock.hidden = true;
      } else if (bg === 'file') fileInput.click();
      else if (bg === 'left') move(selected,selected-1);
      else if (bg === 'right') move(selected,selected+1);
      else if (bg === 'remove') {
        slides.splice(selected,1);
        selected = Math.max(0,Math.min(selected,slides.length-1));
        changed();
      } else if (bg === 'reset') {
        Object.assign(slides[selected],defaults);
        changed();
      }
    } catch (e) { error(e); }
  };
  root.oninput = e => {
    const el = e.target, field = el.dataset.field;
    if (!field) {
      if (el.type === 'number') config.seconds = el.valueAsNumber;
      else if (el === q('.bg-custom input')) config.useSlides = el.checked;
      else if (el !== root) e.stopPropagation();
      return;
    }
    if (el.type === 'range') {
      slides[selected][field] = el.valueAsNumber;
      el.parentElement.querySelector('output').value = el.value+'%';
      paint();
    } else slides[selected][field] = el.type === 'checkbox' ? el.checked : el.value;
  };
  root.ondragstart = e => {
    const tile = e.target.closest('[data-index]');
    if (!tile || uploading) return e.preventDefault();
    dragged = Number(tile.dataset.index);
    e.dataTransfer.setData('text/plain',String(dragged));
  };
  root.ondragover = e => { if (dragged != null) e.preventDefault(); };
  root.ondrop = e => {
    const tile = e.target.closest('[data-index]');
    if (dragged != null && tile) {
      e.preventDefault();
      move(dragged,Number(tile.dataset.index));
    }
    dragged = null;
  };
  root.ondragend = () => { dragged = null; };
  redraw();
  return {
    index:() => selected,
    read() {
      if (uploading) throw Error('Đang xử lý ảnh. Vui lòng chờ ảnh tải xong.');
      if (!q('.bg-time input').validity.valid) throw Error('Đặt thời gian từ 3 đến 120 giây.');
      return config;
    }
  };
};
