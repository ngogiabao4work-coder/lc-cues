'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const controls = [...document.querySelectorAll('thead input')];
  if (!controls.length) return;
  const articles = [...document.querySelectorAll('article')];
  const key = 'lc.comparison.' + $('main').dataset.scope;
  const summary = $('#summary');
  const draft = $('#draft');
  const text = $('#draft textarea');
  const copy = $('#copy');
  let canStore = true;

  // Quay lại từ bộ nhớ điều hướng thì kiểm tra cả trường hợp Long đã thu hồi link.
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });

  function selected() {
    return controls.filter(box => box.checked).map(box => box.value);
  }

  function refresh(save) {
    const codes = selected();
    if (save) {
      try {
        if (codes.length) localStorage.setItem(key,JSON.stringify(codes));
        else localStorage.removeItem(key);
      } catch { canStore = false; }
    }
    summary.textContent = codes.length
      ? (canStore ? 'Đã lưu trên máy ' : 'Đã chọn ') + codes.map(code => '#' + code).join(', ')
      : 'Chọn mã cơ bạn thích';
    copy.disabled = !codes.length;
  }

  const sheet = $('#sheet');
  const move = $('.move');
  const earlier = $('#earlier');
  const later = $('#later');
  function showPosition() {
    const max = sheet.scrollWidth - sheet.clientWidth;
    move.hidden = max <= 1;
    if (move.hidden) return;
    earlier.disabled = sheet.scrollLeft <= 1;
    later.disabled = sheet.scrollLeft >= max-1;
    const width = controls[0].closest('th').getBoundingClientRect().width;
    const start = Math.round(sheet.scrollLeft / width) + 1;
    const end = controls.length - Math.round((max - sheet.scrollLeft) / width);
    $('#position').textContent = (start < end ? start + '–' + end : start) + ' / ' + controls.length;
  }
  function shiftColumn(direction) {
    const width = controls[0].closest('th').getBoundingClientRect().width;
    const next = Math.round(sheet.scrollLeft / width) + direction;
    sheet.scrollTo({left: next * width, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }
  earlier.onclick = () => shiftColumn(-1);
  later.onclick = () => shiftColumn(1);
  sheet.addEventListener('scroll',showPosition,{passive:true});
  window.addEventListener('resize',showPosition);
  showPosition();

  let previous;
  try { previous = JSON.parse(localStorage.getItem(key)); }
  catch { canStore = false; }
  for (const box of controls) {
    box.checked = Array.isArray(previous) && previous.includes(box.value);
    box.hidden = false;
    box.addEventListener('change', () => refresh(true));
  }
  refresh(Array.isArray(previous));
  $('#selection').hidden = false;
  const differences = $('#differences');
  if (controls.length > 1 && $('tr.same')) {
    differences.hidden = false;
    differences.onchange = e => {
      for (const row of document.querySelectorAll('tr.same')) row.hidden = e.target.checked;
    };
  }

  async function copyDraft() {
    const status = $('#copy-state');
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = 'Đã chép. Dán vào cuộc trò chuyện với Long để gửi.';
    } catch {
      status.textContent = 'Giữ và sao chép phần tin nhắn đã chọn rồi gửi cho Long.';
      text.focus();
      text.select();
    }
  }
  copy.onclick = () => {
    const links = selected().map(code => `#${code} · https://lccues.com/p/${code}/`);
    if (!links.length) return;
    text.value = 'Chào Long, mình muốn hỏi thêm về ' + (links.length === 1 ? 'cây này' : 'các cây này') +
      '.\n' + links.join('\n');
    draft.showModal();
    copyDraft();
  };
  $('#retry').onclick = copyDraft;
  document.querySelectorAll('[data-close]').forEach(button => {
    button.onclick = () => button.closest('dialog').close();
  });

  const gallery = $('#gallery');
  const photo = gallery.querySelector('img');
  const view = gallery.querySelector('.view');
  const zoom = $('#zoom');
  let links = [];
  let index = 0;
  function magnify(large) {
    view.classList.toggle('large',large);
    zoom.textContent = large ? 'Thu nhỏ' : 'Phóng to';
    if (large) {
      view.scrollLeft = (view.scrollWidth-view.clientWidth)/2;
      view.scrollTop = (view.scrollHeight-view.clientHeight)/2;
    }
  }
  function show(position) {
    index = (position + links.length) % links.length;
    const link = links[index];
    magnify(false);
    photo.src = link.href;
    photo.alt = link.querySelector('img').alt;
    $('#counter').textContent = (index+1) + ' / ' + links.length;
    $('#prev').hidden = $('#next').hidden = links.length < 2;
  }
  photo.onclick = zoom.onclick = () => magnify(!view.classList.contains('large'));
  $('#prev').onclick = () => show(index-1);
  $('#next').onclick = () => show(index+1);
  gallery.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show(index + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  if (typeof gallery.showModal !== 'function') return;
  articles.forEach((article,i) => {
    const pictures = [...article.querySelectorAll('a.photo')];
    pictures.forEach((picture,j) => {
      picture.onclick = e => {
        if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        links = pictures;
        $('#caption').textContent = '#' + controls[i].value + ' · ' + article.querySelector('h2').textContent;
        show(j);
        gallery.showModal();
      };
    });
    if (pictures.length > 1) {
      const count = document.createElement('span');
      count.textContent = pictures.length + ' ảnh';
      pictures[0].append(count);
      pictures.slice(1).forEach(picture => { picture.hidden = true; });
    }
  });
})();
