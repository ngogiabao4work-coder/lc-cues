'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const labels = { clean:'Ảnh sạch', price:'Tên và giá', collage:'Ghép chi tiết' };
  const source = $('#source');
  const strict = $('#strict');
  const detail = $('#detail');
  const player = $('#player');
  const editor = $('#editor');
  const confirmDialog = $('#confirm');
  const rendered = new Map();
  let state, filter = 'all', busy = false, toastTimer;
  let started;
  const product = id => state.products.find(item => item.id === id);
  const visible = () => state.profiles.filter(p => filter === 'all' || filter === p.id);
  const ready = slot => !slot.skipped && !slot.issue && rendered.has(slot.id);
  const selected = () => visible().flatMap(p => p.slots.filter(ready));
  const pending = () => selected().filter(s => !s.approved);
  const profileFor = slot => state.profiles.find(p => p.slots.includes(slot));
  const canExport = () => !strict.checked || state.profiles.every(p =>
    p.slots.every(s => s.skipped || (!s.productId && !s.issue) || (ready(s) && s.approved)));

  function node(tag, text, style) {
    const el = document.createElement(tag);
    if (style) el.className = style;
    if (text) el.textContent = text;
    return el;
  }

  function notify(message) {
    const alert = $('#alert');
    (document.querySelector('dialog[open]') || document.body).append(alert);
    alert.textContent = message;
    alert.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { alert.hidden = true; }, 5500);
  }

  async function request(body) {
    const options = { cache:'no-store', signal:AbortSignal.timeout(45000) };
    if (body) {
      const { day, version, revision } = state;
      options.method = 'POST';
      options.headers = { 'Content-Type':'application/json' };
      options.body = JSON.stringify({ day, version, revision, ...body });
    }
    const result = await fetch('/api/post/story/day?source=' + source.value, options);
    const data = await result.json();
    if (!result.ok) throw Object.assign(new Error(data.error), { status:result.status });
    return data;
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    document.body.classList.add('busy');
    const controls = [$('#board'), $('header'), ...document.querySelectorAll('dialog[open]')];
    for (const el of controls) el.inert = true;
    try {
      await action();
    } catch (err) {
      if (err.status === 409) {
        closeAll();
        try { await update(await request()); } catch { clearBoard(); }
      }
      notify(err.message || 'Chưa kết nối được với Radar. Hãy thử lại.');
    } finally {
      for (const el of controls) el.inert = false;
      document.body.classList.remove('busy');
      busy = false;
    }
  }

  function closeAll() {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  }

  const dirty = new Map();
  function confirmClose(dialog) {
    return !dirty.get(dialog)?.() || confirm('Bỏ các thay đổi chưa lưu?');
  }

  for (const dialog of [editor, detail, $('#settings')]) {
    // Chrome có thể phát thêm một cancel không hủy được khi Esc mở hộp xác nhận.
    dialog.onkeydown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat && confirmClose(dialog)) dialog.close();
    };
    dialog.oncancel = event => {
      if (!confirmClose(dialog)) event.preventDefault();
    };
  }
  window.addEventListener('beforeunload', event => {
    for (const [dialog, changed] of dirty) {
      if (!dialog.open || !changed()) continue;
      event.preventDefault();
      event.returnValue = true;
      break;
    }
  });

  async function fresh() {
    const next = await request();
    if (['day','version','revision'].every(key => next[key] === state[key])) return true;
    closeAll();
    await update(next);
    notify('Dữ liệu đã thay đổi. Đã cập nhật lịch, em xem lại trước khi tải nhé.');
    return false;
  }

  async function image(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }

  async function jpeg(item, doc, logo) {
    const images = [];
    await Promise.all(doc.photos.map(async photo => {
      images[photo.index] = await image(item.photos[photo.index]);
    }));
    const canvas = node('canvas');
    StoryRender.draw(canvas, doc, item, images, logo);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .95));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error('Chưa xuất được JPEG.');
    return URL.createObjectURL(blob);
  }

  function clearBoard() {
    for (const url of rendered.values()) URL.revokeObjectURL(url);
    rendered.clear();
    state = null;
    $('#profiles').replaceChildren();
    $('#issues').hidden = true;
    $('#progress').textContent = 'Chưa đọc được lịch. Bấm cập nhật để thử lại.';
    for (const id of ['watch','zip','review']) $('#' + id).disabled = true;
  }

  // Chỉ dựng lại JPEG có thay đổi. Mỗi ô dùng cùng một tệp để xem, duyệt và tải.
  async function update(next) {
    const previous = state;
    const old = new Map(rendered);
    rendered.clear();
    state = next;
    const [year, month, date] = state.day.split('-');
    $('#date').textContent = date + '/' + month + '/' + year + ' · Giờ Việt Nam';
    $('#progress').textContent = 'Đang chuẩn bị ảnh…';
    const logo = await image('/logo-lc.svg');
    const sample = 'Sản phẩm có mã ĐỎ đ 123';
    await Promise.all(['Spectral','Inter'].map(font => document.fonts.load('500 72px ' + font, sample)));
    for (const profile of state.profiles) {
      for (const slot of profile.slots) {
        if (slot.issue || !slot.productId || !product(slot.productId)) continue;
        const was = previous?.profiles.find(p => p.id === profile.id).slots.find(s => s.id === slot.id);
        if (old.has(slot.id) && was?.fingerprint === slot.fingerprint && JSON.stringify(was.doc) === JSON.stringify(slot.doc)) {
          rendered.set(slot.id, old.get(slot.id));
          old.delete(slot.id);
          continue;
        }
        try {
          rendered.set(slot.id, await jpeg(product(slot.productId), slot.doc, logo));
        } catch {
          slot.issue = 'Chưa đọc được ảnh. Đổi ảnh hoặc cập nhật nguồn.';
        }
      }
    }
    for (const url of old.values()) URL.revokeObjectURL(url);
    paint();
  }

  async function save(body) {
    const next = await request(body);
    closeAll();
    await update(next);
  }

  function tile(profile, slot, index) {
    const item = product(slot.productId);
    const button = node('button', '', 'tile');
    button.dataset.id = slot.id;
    button.classList.toggle('skipped', slot.skipped);
    const row = node('div', '', 'row');
    const status = slot.skipped ? 'Bỏ qua' : slot.issue ? 'Cần kiểm tra' : !item ? 'Dự phòng'
      : slot.approved ? '✓ Đã duyệt' : slot.notice ? 'Duyệt lại' : 'Chờ duyệt';
    row.append(node('span', slot.time), node('small', status, slot.approved ? 'ok' : slot.issue || slot.notice ? 'warn' : ''));
    button.append(row);
    if (rendered.has(slot.id)) {
      const img = node('img');
      img.src = rendered.get(slot.id);
      img.alt = item.name;
      img.draggable = false;
      button.append(img);
    } else button.append(node('div', slot.issue || slot.notice || 'Chọn món', 'empty'));
    const label = item ? item.code + ' · ' + labels[slot.doc.layout] : 'Chọn sản phẩm';
    button.append(node('span', label + (slot.locked ? ' · Khóa' : ''), 'label'));
    button.onclick = () => openDetail(profile, index);
    button.draggable = !slot.locked;
    button.ondragstart = e => e.dataTransfer.setData('text/plain', slot.id);
    button.ondragover = e => {
      if (slot.locked) return;
      e.preventDefault();
      button.classList.add('over');
    };
    button.ondragleave = () => button.classList.remove('over');
    button.ondrop = e => {
      e.preventDefault();
      button.classList.remove('over');
      const from = profile.slots.findIndex(s => s.id === e.dataTransfer.getData('text/plain'));
      if (from < 0) return notify('Chỉ đổi chỗ hai tin trong cùng hồ sơ.');
      if (from !== index && !profile.slots[from].locked && !slot.locked) openDetail(profile, from, index);
    };
    return button;
  }

  function paint() {
    const issues = [...state.issues];
    $('#profiles').replaceChildren();
    for (const profile of visible()) {
      const section = node('section', '', 'profile');
      const info = node('div', '', 'info');
      const slots = profile.slots.filter(ready);
      const settings = node('button');
      settings.innerHTML = '<svg><use href="#adjust"/></svg>Chỉnh lịch';
      settings.onclick = () => configure(profile);
      info.append(node('h2', profile.name), node('p', slots.length + '/' + profile.max + ' tin'),
        node('small', profile.audience === 'public' ? 'Công khai' : 'Bạn bè'), settings);
      const reel = node('div', '', 'reel');
      const notices = new Map();
      profile.slots.forEach((slot, index) => {
        const reason = slot.issue || slot.notice;
        if (!slot.skipped && reason) {
          if (!notices.has(reason)) notices.set(reason, []);
          notices.get(reason).push(slot.time);
        }
        reel.append(tile(profile, slot, index));
      });
      for (const [reason, times] of notices) {
        const when = times.length === profile.max && times.length > 1 ? 'cả hàng' : times.join(', ');
        issues.push(profile.name + ' · ' + when + ' — ' + reason);
      }
      if (!profile.max) reel.append(node('p','Đang nghỉ. Mở Chỉnh lịch để thêm tin.'));
      section.append(info, reel);
      $('#profiles').append(section);
    }
    $('#issues').hidden = !issues.length;
    $('#issues').open = issues.length > 0 && !selected().length;
    $('#issues summary').textContent = issues.length + ' lưu ý';
    $('#issues ul').replaceChildren(...issues.map(text => node('li',text)));
    const count = selected().length;
    const left = pending().length;
    $('#progress').textContent = (count - left) + '/' + count + ' tin đã duyệt' +
      (strict.checked && !canExport() ? ' · Cần duyệt đủ hai hồ sơ để tải' : '');
    $('#watch').disabled = !count;
    $('#zip').disabled = !count || !canExport();
    $('#review').disabled = !left;
    $('#review span').textContent = left ? 'Duyệt ' + left + ' tin' : count ? 'Đã duyệt' : 'Duyệt tin';
    const reserve = state.reserves.map(id => product(id).code).join(', ');
    $('#note').textContent = 'Lịch thử ngoại tuyến · Giờ Việt Nam' + (reserve ? ' · Dự phòng ' + reserve : '');
  }

  function configure(profile) {
    const dialog = $('#settings');
    const form = dialog.querySelector('form');
    const fields = form.elements;
    $('#settings h2').textContent = 'Lịch của ' + profile.name;
    for (const key of ['min','max','repeatDays','audience']) fields[key].value = profile[key];
    $('#repeat').hidden = source.value === 'demo';
    const times = profile.times.slice();
    const minutes = time => {
      const [hour, minute] = time.split(':').map(Number);
      return hour * 60 + minute;
    };
    function validateHours() {
      const inputs = [...$('#times').children];
      inputs.forEach((input, i) => {
        input.setCustomValidity(i && input.value <= inputs[i-1].value ?
          'Chọn giờ muộn hơn lượt trước.' : '');
      });
    }
    function rebuild() {
      const count = Math.min(12, Math.max(0, Math.floor(+fields.max.value)));
      $('#times').replaceChildren();
      let lastMinute = minutes(profile.id === 'long' ? '07:00' : '07:30');
      for (let i = 0; i < count; i++) {
        const input = node('input');
        input.type = 'time';
        input.required = true;
        input.ariaLabel = 'Giờ thứ ' + (i + 1);
        if (!times[i]) {
          const step = Math.min(60, Math.floor((1439 - lastMinute) / (count - i)));
          if (step > 0) {
            lastMinute += step;
            input.value = new Date(lastMinute * 60000).toISOString().slice(11,16);
          }
        } else {
          input.value = times[i];
          lastMinute = minutes(input.value);
        }
        input.oninput = () => {
          times[i] = input.value;
          validateHours();
        };
        $('#times').append(input);
      }
      validateHours();
      const removed = profile.slots.slice(count);
      $('#delta').textContent = $('#times input:invalid') ? 'Chưa đủ giờ trống. Chỉnh các lượt cuối sớm hơn trước khi lưu.' :
        removed.length ? 'Sẽ bỏ ' + removed.length + ' tin cuối, gồm ' +
        removed.filter(s => s.approved).length + ' tin đã duyệt.' :
        'Ưu tiên đủ số tối thiểu. Chỉ thêm tin khi còn món phù hợp.';
    }
    fields.max.oninput = rebuild;
    fields.max.onchange = () => {
      if (+fields.max.value < +fields.min.value) fields.min.value = fields.max.value;
    };
    fields.min.onchange = () => {
      if (+fields.min.value > +fields.max.value) fields.max.value = fields.min.value;
      rebuild();
    };
    rebuild();
    const values = () => JSON.stringify(Array.from(fields, field => field.value));
    const initial = values();
    dirty.set(dialog, () => values() !== initial);
    form.onsubmit = e => {
      e.preventDefault();
      const profiles = structuredClone(state.profiles);
      const changed = profiles.find(p => p.id === profile.id);
      for (const key of ['min','max','repeatDays']) changed[key] = Number(fields[key].value);
      changed.audience = fields.audience.value;
      changed.times = Array.from($('#times').children, input => input.value);
      if (profile.slots.slice(changed.max).some(s => s.locked)) return notify('Mở khóa tin ở cuối lịch trước khi giảm số tin.');
      run(() => save({profiles}));
    };
    dialog.showModal();
  }

  function openDetail(profile, index, destination = index) {
    const original = profile.slots[index];
    const draft = structuredClone(original);
    const img = $('#detail img');
    const pick = $('#pick');
    $('#demoTest').open = false;
    const move = $('#move');
    const lock = $('#lock');
    const skip = $('#skip');
    const time = $('#time');
    let temporary, sequence = 0;
    const taken = state.profiles.flatMap(p => p.slots.filter(s => !s.skipped).map(s => s.productId));
    const options = state.products.filter(p => p.id === draft.productId || !taken.includes(p.id));
    pick.replaceChildren(...options.map(p => new Option(p.code + ' · ' + p.name, p.id)));
    if (!product(draft.productId)) pick.add(new Option('Chọn món thay thế', ''),0);
    pick.value = draft.productId || '';
    time.value = original.time;
    move.replaceChildren();
    profile.slots.forEach((s, i) => {
      if (!s.locked || index === i) move.add(new Option(i === index ? 'Giữ chỗ' : s.time, i));
    });
    move.value = destination;
    lock.checked = draft.locked;
    skip.checked = draft.skipped;
    $('#detail h2').textContent = profile.name + ' · ' + original.time;

    function sync() {
      const item = product(draft.productId);
      const dirty = JSON.stringify(draft) !== JSON.stringify(original) ||
        +move.value !== index || time.value !== original.time || lock.checked !== original.locked || skip.checked !== original.skipped;
      const swapped = +move.value !== index;
      pick.disabled = lock.checked || skip.checked;
      move.disabled = lock.checked || skip.checked;
      time.disabled = swapped || skip.checked;
      $('#edit').disabled = pick.disabled || !item;
      $('#single').disabled = dirty || !ready(original) || !canExport();
      $('#demoTest').hidden = source.value !== 'demo' || dirty || !item;
      $('#apply').disabled = !dirty;
      $('#hint').textContent = swapped ? 'Đổi chỗ với tin ' + profile.times[+move.value] + '. Cả hai tin cần duyệt lại.' :
        item ? item.price.toLocaleString('vi-VN') + ' đ · ' + labels[draft.doc.layout] + (dirty ? ' · Chưa lưu' : '') :
          original.issue || original.notice;
    }
    async function preview() {
      const token = ++sequence;
      img.hidden = true;
      sync();
      if (!product(draft.productId)) return;
      try {
        const url = await jpeg(product(draft.productId), draft.doc, await image('/logo-lc.svg'));
        if (token !== sequence || !detail.open) return URL.revokeObjectURL(url);
        if (temporary) URL.revokeObjectURL(temporary);
        img.src = temporary = url;
        img.hidden = false;
      } catch {
        if (token === sequence) $('#hint').textContent = 'Thiếu ảnh. Chọn lại góc chụp hoặc đổi món.';
      }
    }
    detail.onclose = () => {
      sequence++;
      if (temporary) URL.revokeObjectURL(temporary);
      img.removeAttribute('src');
    };
    for (const input of [lock, skip, time, move]) input.oninput = () => {
      if (lock.checked || skip.checked) move.value = index;
      if (+move.value !== index || skip.checked) time.value = original.time;
      sync();
    };
    pick.onchange = () => {
      draft.productId = pick.value || null;
      const item = product(pick.value);
      draft.doc = !item ? null : draft.productId === original.productId ? structuredClone(original.doc)
        : original.doc ? StoryModel.apply(StoryModel.template(original.doc), item.photos.length)
        : StoryModel.create('price', item.photos.length);
      preview();
    };
    $('#edit').onclick = () => {
      const item = product(draft.productId);
      window.storySlot = {
        product:item, doc:StoryModel.apply(draft.doc, item.photos.length),
        cancel:() => { if (confirmClose(editor)) editor.close(); },
        apply:doc => {
          draft.doc = doc;
          editor.close();
          preview();
        },
      };
      // Tạo khung đúng lúc mở để Back không quay vào một trình soạn đã đóng.
      const frame = node('iframe');
      frame.title = 'Sửa ảnh Story';
      frame.src = '/story.html?slot=1';
      frame.onload = () => {
        frame.contentDocument.onkeydown = event => {
          if (!frame.contentDocument.querySelector('dialog[open]')) editor.onkeydown(event);
        };
      };
      editor.append(frame);
      editor.showModal();
    };
    $('#single').onclick = () => run(async () => {
      if (await fresh()) download(rendered.get(original.id), filename(original));
    });
    $('#apply').onclick = () => {
      if (!time.reportValidity()) return;
      const profiles = structuredClone(state.profiles);
      const changed = profiles.find(p => p.id === profile.id);
      changed.times[index] = time.value;
      changed.slots[index] = {...draft, locked:lock.checked, skipped:skip.checked};
      const slots = changed.slots;
      const destinationIndex = Number(move.value);
      [slots[index], slots[destinationIndex]] = [slots[destinationIndex], slots[index]];
      run(() => save({ profiles }));
    };
    $('#price').value = product(original.productId)?.price || '';
    const initialPrice = $('#price').value;
    dirty.set(detail, () => !$('#apply').disabled || $('#price').value !== initialPrice);
    $('#demoTest form').onsubmit = e => {
      e.preventDefault();
      run(() => save({priceChange:{ id:original.productId, price:Number($('#price').value) }}));
    };
    img.hidden = !rendered.has(original.id);
    if (!img.hidden) img.src = rendered.get(original.id);
    sync();
    detail.showModal();
  }

  dirty.set(editor, () => window.storySlot?.dirty?.());
  editor.onclose = () => {
    editor.replaceChildren();
    delete window.storySlot;
  };

  $('#review').onclick = () => {
    const slots = pending();
    $('#confirm h2').textContent = 'Duyệt ' + slots.length + ' tin';
    $('#confirm p').textContent = 'Xác nhận ảnh và giờ trong lịch thử trên máy. Các tin bị bỏ qua hoặc có lỗi được giữ riêng.';
    $('#proofs').replaceChildren();
    for (const slot of slots) {
      const box = node('div');
      const img = node('img');
      img.src = rendered.get(slot.id);
      img.alt = product(slot.productId).name;
      box.append(img, profileFor(slot).name + ' · ' + slot.time);
      $('#proofs').append(box);
    }
    $('#yes').textContent = 'Xác nhận duyệt';
    $('#yes').onclick = () => run(async () => {
      await save({ profiles:state.profiles, approveIds:slots.map(s => s.id) });
      const elapsed = Math.round((performance.now() - started) / 1000);
      notify('Đã duyệt ' + slots.length + ' tin · Thời gian từ khi mở lịch ' + Math.floor(elapsed / 60) + ' phút ' + elapsed % 60 + ' giây.');
    });
    confirmDialog.showModal();
  };

  function filename(slot) {
    return profileFor(slot).id + '-' + slot.time.replace(':','') + '-' +
      product(slot.productId).code.replace(/[^a-zA-Z0-9_-]/g,'') + '.jpg';
  }

  function download(href, name) {
    const link = node('a');
    link.href = href;
    link.download = name;
    link.click();
  }

  $('#zip').onclick = () => run(async () => {
    const zipName = 'Story-' + state.day + '-' + filter + '.zip';
    const {downloadZip} = await import('/client-zip.js');
    const files = await Promise.all(selected().map(async slot => ({
      name:filename(slot), input:await fetch(rendered.get(slot.id)),
    })));
    const blob = await downloadZip(files).blob();
    if (!await fresh()) return;
    const url = URL.createObjectURL(blob);
    download(url, zipName);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

  $('#watch').onclick = () => {
    const slots = selected();
    let index = 0, paused = false, timer;
    function show() {
      clearTimeout(timer);
      const slot = slots[index];
      $('#player img').src = rendered.get(slot.id);
      $('#player span').textContent = profileFor(slot).name + ' · ' + slot.time + ' · ' + (index + 1) + '/' + slots.length;
      $('#prev').disabled = index === 0;
      $('#next').disabled = index === slots.length - 1;
      $('#pause').textContent = paused ? 'Tiếp tục' : 'Tạm dừng';
      if (!paused) timer = setTimeout(() => {
        if (index === slots.length - 1) return player.close();
        index++;
        show();
      }, 5000);
    }
    $('#next').onclick = () => { index++; show(); };
    $('#prev').onclick = () => { index--; show(); };
    $('#pause').onclick = () => { paused = !paused; show(); };
    player.onkeydown = event => {
      if (event.key === 'ArrowLeft') $('#prev').click();
      if (event.key === 'ArrowRight') $('#next').click();
    };
    player.onclose = () => clearTimeout(timer);
    show();
    player.showModal();
  };

  for (const button of document.querySelectorAll('[data-close]')) {
    const dialog = button.closest('dialog');
    button.onclick = () => { if (confirmClose(dialog)) dialog.close(); };
  }
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.onclick = () => {
      filter = button.dataset.filter;
      for (const choice of $('#filters').children) choice.setAttribute('aria-pressed', choice === button);
      if (state) paint();
    };
  }

  function load() {
    run(async () => {
      clearBoard();
      $('#progress').textContent = 'Đang chuẩn bị ảnh…';
      try {
        await update(await request());
        started = performance.now();
      } catch (err) {
        clearBoard();
        throw err;
      }
    });
  }

  const tone = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  try {
    document.documentElement.dataset.theme = localStorage.getItem('lcr_theme') || tone;
    strict.checked = localStorage.getItem('story_review') === '1';
  } catch { document.documentElement.dataset.theme = tone; }
  strict.onchange = () => {
    try { localStorage.setItem('story_review', strict.checked ? '1' : '0'); } catch {}
    if (state) paint();
  };
  source.onchange = load;
  window.canLeaveStory = () => {
    if (busy) notify('Chờ Radar xử lý lịch xong rồi quay lại.');
    return !busy;
  };
  $('#inspect').onclick = () => $('#destinations').showModal();
  $('#reload').onclick = load;
  load();
})();
