'use strict';

// LCInspection.mount(container, product, { imageUrl(path), openPhoto(index) })
// Mỗi lần mở sản phẩm, các điều khiển chỉ gắn vào phần tử của lần mở đó.
window.LCInspection = (() => {
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, text, label, action) {
    const control = el('button', className, text);
    control.type = 'button';
    if (label) control.setAttribute('aria-label', label);
    control.addEventListener('click', action);
    return control;
  }

  function measurements(info) {
    const table = el('dl', 'lc-i-facts');
    function row(label, value) {
      if (!value) return;
      const line = el('div');
      line.append(el('dt', '', label), el('dd', '', value));
      table.append(line);
    }
    const grams = value => value && value.toLocaleString('vi-VN') + ' g';
    if (info.weightG) {
      const oz = (info.weightG / 28.349523125).toLocaleString('vi-VN', {maximumFractionDigits:2});
      row('Khối lượng', grams(info.weightG) + ' · ' + oz + ' oz');
    }
    row('Chuôi', grams(info.buttG));
    row('Ngọn', grams(info.shaftG));
    if (info.balanceCm) row('Cân bằng', info.balanceCm.toLocaleString('vi-VN') + ' cm từ đuôi');
    const result = {straight:'Thẳng', slight:'Đảo nhẹ', bent:'Cong'}[info.straightness];
    const method = {sight:'nhìn dọc thân', roll:'lăn trên bàn', gauge:'đo bằng dụng cụ'}[info.method];
    if (result) row('Độ thẳng', [result, method].filter(Boolean).join(' · '));
    row('Đi kèm', info.accessories);
    row('Sửa chữa', info.repairs);
    return table;
  }

  function showMarks(marks, photos, imageUrl, openPhoto) {
    const region = el('div', 'lc-i-marks');
    region.append(el('h4', '', 'Dấu vết trên cơ'));
    const stage = el('div', 'lc-i-stage');
    const options = el('div', 'lc-i-options');
    const image = el('img');
    image.loading = 'lazy';
    image.decoding = 'async';
    const pin = el('span', 'lc-i-pin');
    const surface = button('lc-i-photo', '', 'Mở ảnh lớn', () => openPhoto(marks[selected].index));
    surface.append(image, pin);
    stage.append(surface);
    region.append(stage, options);
    let selected = -1;
    function select(index) {
      const mark = marks[index];
      if (selected !== -1) options.children[selected].setAttribute('aria-pressed', 'false');
      selected = index;
      options.children[index].setAttribute('aria-pressed', 'true');
      image.src = imageUrl(photos[mark.index].src);
      image.alt = mark.label;
      surface.setAttribute('aria-label', 'Mở ảnh lớn · ' + mark.label);
      pin.style.left = mark.x + '%';
      pin.style.top = mark.y + '%';
    }
    for (const [i, mark] of marks.entries()) {
      const control = button('lc-i-choice', '', '', () => select(i));
      control.setAttribute('aria-pressed', 'false');
      control.append(el('span', '', i + 1), document.createTextNode(mark.label));
      options.append(control);
    }
    select(0);
    return region;
  }

  function spinViewer(frames, photos, imageUrl, openPhoto) {
    const panel = el('details', 'lc-i-spin');
    panel.append(el('summary', '', 'Xoay 360° · ' + frames.length + ' góc chụp'));
    const stage = el('div', 'lc-i-frame');
    const image = el('img');
    image.draggable = false;
    image.decoding = 'async';
    const expand = button('lc-i-expand', 'Xem lớn', '', () => openPhoto(frames[current]));
    stage.append(image, expand);
    const controls = el('div', 'lc-i-controls');
    const position = el('span');
    const slider = el('input');
    slider.type = 'range';
    slider.min = 1;
    slider.max = frames.length;
    slider.setAttribute('aria-label', 'Góc chụp');
    const prev = button('', '←', 'Góc trước', () => show(current - 1));
    const next = button('', '→', 'Góc sau', () => show(current + 1));
    controls.append(prev, slider, position, next);
    panel.append(stage, controls);

    // Trì hoãn tải bộ xoay đến lần mở đầu tiên, chỉ tải góc đang xem.
    let current = 0;
    function show(index) {
      current = ((index % frames.length) + frames.length) % frames.length;
      const photo = photos[frames[current]];
      const text = 'Góc ' + (current + 1) + ' trên ' + frames.length;
      image.alt = text;
      image.src = imageUrl(photo.thumb || photo.src);
      slider.value = current + 1;
      slider.setAttribute('aria-valuetext', text);
      position.textContent = (current + 1) + ' / ' + frames.length;
    }
    panel.addEventListener('toggle', () => {
      if (panel.open && !image.hasAttribute('src')) show(0);
    });
    slider.addEventListener('input', () => show(slider.valueAsNumber - 1));
    slider.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        show(current + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    });
    let drag;
    image.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      drag = {x:e.clientX, start:current, id:e.pointerId};
      image.setPointerCapture(e.pointerId);
    });
    image.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      const change = Math.round((drag.x - e.clientX) / Math.max(8, image.clientWidth / frames.length));
      if (drag.start + change !== current) show(drag.start + change);
    });
    image.addEventListener('lostpointercapture', () => { drag = null; });
    return panel;
  }

  function mount(container, product, {imageUrl = path => path, openPhoto = () => {}} = {}) {
    container.replaceChildren();
    if (!product?.profile || product.status !== 'ban') return;
    const {profile, photos} = product;
    const block = el('section', 'lc-inspection');
    const header = el('div', 'lc-i-heading');
    header.append(el('h3', '', 'Hồ sơ kiểm tra'));
    if (profile.checkedAt) {
      const time = el('time', '', profile.checkedAt.split('-').reverse().join('/'));
      time.dateTime = profile.checkedAt;
      header.append(time);
    }
    block.append(header);
    const table = measurements(profile);
    if (table.childElementCount) block.append(table);
    const hasPhoto = index => Number.isInteger(index) && !!photos?.[index]?.src;
    const marks = (profile.marks || []).filter(mark => hasPhoto(mark.index));
    if (marks.length) block.append(showMarks(marks, photos, imageUrl, openPhoto));
    if (profile.spin?.length >= 4 && profile.spin.every(hasPhoto)) {
      block.append(spinViewer(profile.spin, photos, imageUrl, openPhoto));
    }
    if (block.childElementCount > 1 || profile.checkedAt) container.append(block);
  }
  return { mount };
})();
