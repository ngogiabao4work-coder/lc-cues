'use strict';

// Chỉ nhận các đích có thật trong menu. Không dùng chuỗi từ URL làm selector.
const navigation = (() => {
  const menu = $('#nav');
  const links = $$('#nav button[data-t]');
  const sales = $('#salesNav');
  for (const name of ['warehouse','post','web']) {
    const source = links.find(b=>b.dataset.t===name);
    const b = document.createElement('button');
    b.type='button';
    b.append(source.querySelector('.i').cloneNode(true),name==='web'?'Quản trị web':PAGES[name][0]);
    b.dataset.page=name;
    b.onclick=()=>go(name);
    sales.append(b);
  }
  const shortcuts = $$('#nav > button[data-t]').filter(b => !['home','warehouse'].includes(b.dataset.t)).slice(0, 8);
  const postButtons = $$('#po_sub button[data-p]');
  const moreTabs = $('#po_moreTabs');
  function expandPostTabs(open) {
    $('#po_sub').classList.toggle('po-expanded', open);
    moreTabs.setAttribute('aria-expanded', String(open));
  }
  const scrolls = new Map();
  function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function save(key, value) { try { localStorage.setItem(key, value); } catch {} }
  const validPost = value => postButtons.some(b => b.dataset.p === value) ? value : 'cal';
  let lastPost = validPost(read('lcr_posub'));
  let lastSide = read('lcr_pwside') === 'kg' ? 'kg' : 'mine';
  let current = '';

  // Cuộn riêng thanh ngang. scrollIntoView ở đây sẽ làm nhảy cả trang.
  function reveal(box, button) {
    if (!button || !button.offsetWidth) return;
    const r = button.getBoundingClientRect(), view = box.getBoundingClientRect();
    if (box.scrollWidth > box.clientWidth) {
      if (r.left < view.left + 6 || r.right > view.right - 6) {
        box.scrollLeft += (r.left + r.right - view.left - view.right) / 2;
      }
    } else if (box === menu.parentElement) {
      if (r.top < view.top) box.scrollTop += r.top - view.top - 6;
      else if (r.bottom > view.bottom) box.scrollTop += r.bottom - view.bottom + 6;
    }
  }
  function revealActive() {
    reveal(menu.parentElement, menu.querySelector('button.on'));
    if (tab === 'post') reveal($('#po_sub'), $('#po_sub button.on'));
  }

  function go(name, sub, side, restoring = false) {
    if (name === 'post' && sub === 'cust') name = 'home';   // Khách hỏi nằm ở Trang chủ
    if (name === 'stock') name = 'ctl';
    if (name === 'post' && sub === 'prices') name = 'warehouse';   // Bảng giá nằm trong Kho
    if (name === 'post' && (sub || read('lcr_posub')) === 'kg') {
      sub = 'wait';
      side = 'kg';
    }
    const link = links.find(b => b.dataset.t === name) || links.find(b => b.dataset.t === 'radar');
    const next = link.dataset.t;
    let hash = '#' + next;
    const stockTab = next === 'warehouse' && ['prices','issues'].includes(sub) ? sub : '';
    if (stockTab) hash += '/' + stockTab;
    if (next === 'post') {
      lastPost = validPost(sub || lastPost);
      hash += '/' + lastPost;
      if (lastPost === 'wait') {
        if (side) lastSide = side === 'kg' ? 'kg' : 'mine';
        if (lastSide === 'kg') hash += '/kg';
      }
    }
    if (hash !== location.hash) history[restoring ? 'replaceState' : 'pushState'](null, '', hash);
    if (link.closest('#navMore')) navMoreSet(true);
    // Bấm lại trang vẫn làm mới, nhưng không ghi thêm lịch sử.
    const inSales = ['warehouse','post','web'].includes(next);
    document.body.classList.toggle('in-sales',inSales);
    for (const b of sales.children) {
      if (b.dataset.page===next) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    const entering = !current || tab !== next;
    if (current) scrolls.set(current, window.scrollY);
    if (current === '#warehouse/prices' && hash !== current) window.pricePanel?.mask();
    current = hash;
    if (moreTabs.getAttribute('aria-expanded') === 'true') expandPostTabs(false);
    if (tab === 'home' && next !== 'home') window.homePanel.close();
    tab = next;
    save('lcr_tab', tab);
    for (const b of links) {
      b.classList.toggle('on', b === link);
      if (b === link) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    $$('main > section').forEach(s => s.classList.toggle('on', s.id === tab));
    const [title, subtitle] = PAGES[tab];
    $('#pgT').textContent = title;
    $('#pgS').textContent = subtitle;
    $('#densBtn').hidden = tab === 'warehouse' || tab === 'home' || (tab === 'post' && ['wait','cfg'].includes(lastPost));
    document.title = 'LC Radar · ' + title;
    if (entering) helpSync();

    if (tab === 'post') {
      if (entering) loadPost();
      if (lastPost === 'wait') {
        save('lcr_pwside', lastSide);
        window.pwSelectSide(lastSide);
      }
      renderPostTab(lastPost);
    } else {
      ({ warehouse: () => warehouse.open(stockTab), home: window.homePanel.open, web: window.webPanel.open, radar: loadRadar, mkt: loadMkt, grp: loadGrp, who: loadWho, tools: loadTools,
         raw: () => loadRaw(true), set: () => { loadSet(); tick(); }, ctl: () => { tick(); window.stockPanel.refreshImport(); } })[tab]();
    }
    window.scrollTo({top: scrolls.get(hash) || 0, behavior: 'instant'});
    revealActive();
  }

  function restore() {
    if (current && current === location.hash) return; // popstate và hashchange có thể cùng chạy
    const [name, sub, side] = location.hash.slice(1).split('/');
    // Liên kết cũ #post vẫn dùng tab con đã nhớ trên máy.
    go(name || 'home', sub, sub === 'wait' ? side || 'mine' : undefined, true);
    if (name === 'post' && sub === 'jobs' && /^[1-9]\d*$/.test(side)) postJobs.open(Number(side));
  }

  menu.setAttribute('aria-label', 'Điều hướng chính');
  $('#navMoreBtn').addEventListener('click', () => {
    const box = menu.parentElement;
    if (menu.classList.contains('more-open') && box.scrollWidth > box.clientWidth) {
      box.scrollLeft += $('#navMoreBtn').getBoundingClientRect().left - box.getBoundingClientRect().left - 6;
    }
  });
  links.forEach(b => {
    b.setAttribute('aria-controls', b.dataset.t);
    b.onclick = () => go(b.dataset.t);
  });
  shortcuts.forEach((b, i) => {
    const key = 'Alt+' + (i + 1);
    b.title = PAGES[b.dataset.t][0] + ' · ' + key;
    b.setAttribute('aria-keyshortcuts', key);
  });
  document.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || e.repeat || e.defaultPrevented || e.isComposing) return;
    const digit = /^Digit[1-8]$/.test(e.code) ? e.code.slice(-1) : e.key;
    const link = shortcuts[Number(digit) - 1];
    if (!link || $('dialog[open], .pc-modal:not([hidden])') || $('#kbox').offsetWidth) return;
    e.preventDefault();
    go(link.dataset.t);
    link.focus({preventScroll: true});
  });

  $('#po_sub').setAttribute('aria-label', 'Đăng bài');
  moreTabs.addEventListener('click', e => {
    const open = moreTabs.getAttribute('aria-expanded') === 'false';
    expandPostTabs(open);
    if (open && !e.detail) $('#po_advanced button').focus({preventScroll:true});
    if (!open) revealActive();
  });
  $('#po_advanced').addEventListener('keydown', e => {
    if (e.key !== 'Escape' || moreTabs.getAttribute('aria-expanded') !== 'true') return;
    expandPostTabs(false);
    moreTabs.focus({preventScroll:true});
    revealActive();
  });
  postButtons.forEach((b, i) => {
    const pane = $$('#post .popane').find(p => p.dataset.p === b.dataset.p);
    b.id = 'po_tab_' + b.dataset.p;
    pane.id ||= 'po_pane_' + b.dataset.p;
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', b.id);
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', pane.id);
    b.onclick = () => go('post', b.dataset.p);
    b.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const n = postButtons.length;
      const target = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
      if (target === undefined) return;
      e.preventDefault();
      // Một thẻ nâng cao chỉ hiện sau khi được chọn, kể cả khi đi thẳng bằng End.
      postButtons[target].click();
      postButtons[target].focus({preventScroll: true});
    };
  });
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('popstate', restore);
  window.addEventListener('hashchange', restore);
  window.addEventListener('resize', revealActive);
  // Nếu huy hiệu đến sau dữ liệu trang, giữ mục đã chọn trong vùng nhìn thấy.
  // Không kéo ngược khi người dùng đang tự cuộn để tìm mục khác.
  if ('ResizeObserver' in window) {
    for (const [box, items] of [[menu.parentElement, links], [$('#po_sub'), postButtons]]) {
      let following = true;
      const selected = () => items.find(b => b.classList.contains('on'));
      box.addEventListener('scroll', () => {
        const item = selected();
        if (!item?.offsetWidth) return;
        const b = item.getBoundingClientRect(), r = box.getBoundingClientRect();
        following = b.left >= r.left - 1 && b.right <= r.right + 1;
      }, {passive: true});
      const sizes = new ResizeObserver(() => {
        if (following && box.scrollWidth > box.clientWidth) reveal(box, selected());
      });
      for (const item of items) sizes.observe(item);
    }
  }
  restore();
  document.fonts.ready.then(revealActive);
  return { go };
})();

function show(name, sub, side) { navigation.go(name, sub, side); }
function poSubGo(sub) { show('post', sub); }
