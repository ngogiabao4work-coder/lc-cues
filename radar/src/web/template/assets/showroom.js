'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[ch]);
  const imageUrl = path => String(path || '').replace(/^\/+/, '');
  const {price, money, lookup, names, categories, featured, joint, facts} = window.LCCatalog;
  const icons = {
    search:'M21 21l-5.2-5.2 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
    heart:'M20.7 5.7a5.4 5.4 0 0 0-7.7 0l-1 1-1-1a5.45 5.45 0 0 0-7.7 7.7L12 21l8.7-7.6a5.4 5.4 0 0 0 0-7.7Z',
    chat:'M4.8 17.1 3 21l5.3-1.4a10 10 0 0 0 3.7.7c5.4 0 9.5-3.7 9.5-8.6S17.4 3 12 3s-9.5 3.8-9.5 8.7a8 8 0 0 0 2.3 5.4ZM8 10h8M8 14h5',
    menu:'M3 6h18M3 12h18M3 18h18',
    close:'M5 5l14 14M5 19 19 5',
    arrow:'M4 12h16m-7-7 7 7-7 7',
    down:'M12 4v16m-7-7 7 7 7-7',
    upRight:'M5 19 19 5M6 5h13v13',
    left:'m15 5-7 7 7 7',
    right:'m9 5 7 7-7 7',
    chevron:'m5 9 7 7 7-7',
    spark:'M10 4q1 9 8 9-7 0-8 9-1-9-8-9 7 0 8-9ZM18 1q.5 4 4 4-3.5 0-4 4-.5-4-4-4 3.5 0 4-4Z',
    filter:'M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    sort:'M7 4v16m-4-4 4 4 4-4M17 20V4m-4 4 4-4 4 4',
    compare:'M3 5h6v14H3zM15 5h6v14h-6z',
    check:'m4 12 5 5L20 6',
    share:'M12 3v12M7 8l5-5 5 5M5 11H3v10h18V11h-2',
    zoom:'M21 21l-5.2-5.2 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M7 10.5h7M10.5 7v7',
    link:'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2',
    download:'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5'
  };
  function icon(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
  }
  $$('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });

  function load(key, fallback) {
    try {
      const result = JSON.parse(localStorage.getItem('lc.shop.' + key));
      return Array.isArray(result) ? result : fallback;
    } catch { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem('lc.shop.' + key, JSON.stringify(value)); return true; }
    catch { return false; }
  }

  const panel = $('#panel');
  const body = $('#panel-body');
  let returnLink = '';
  $('#hang-h').tabIndex = -1;
  const state = {
    products:[], sold:[], held:new Set(), online:false, current:null, site:{}, ready:false,
    favorites:new Set(), recent:[], compare:new Set(),
    filters:{}, query:'', category:'', limit:16, slide:0, lastScroll:0
  };
  const find = code => state.products.find(p => p.code === code);
  const any = code => find(code) || state.sold.find(p => p.code === code);
  const knownCode = code => /^K?\d{1,9}$/.test(code);
  // Mã bán có thể chuyển sang cây khác. Giữ khóa cũ khi cây tạm chuyển sang Đã bán.
  const savedUnits = new Map();
  function reference(code) {
    const key = find(code)?.unitKey || savedUnits.get(code);
    return key ? code + '~' + key : code;
  }
  function readReference(value) {
    if (typeof value !== 'string') return;
    const match = /^(K?\d{1,9})(?:~([a-f0-9]{32}))?$/.exec(value);
    if (!match) return;
    const [,code,key] = match;
    const item = any(code);
    if (!item || (key && find(code) && item.unitKey !== key)) return;
    if (key && !find(code)) savedUnits.set(code,key);
    return code;
  }
  function restoreList(name) {
    const stored = load(name,[]);
    const codes = [...new Set(stored.map(readReference).filter(Boolean))];
    const refs = codes.map(reference);
    if (stored.length !== refs.length || refs.some((v,i)=>v !== stored[i])) save(name,refs);
    return codes;
  }

  function toast(message) {
    const el = panel.open ? panel.querySelector('.notice') : $('#toast');
    clearTimeout(el.timer);
    el.textContent = message;
    el.hidden = false;
    el.timer = setTimeout(() => { el.hidden = true; }, 3400);
  }
  function close() { if (panel.open) panel.close(); }
  function open(title, markup='', mode='') {
    $('#panel-title').textContent = title;
    panel.querySelector('[data-act=close]').disabled = false;
    panel.className = mode;
    panel.querySelector('.notice').hidden = true;
    body.innerHTML = markup;
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    body.scrollTop = 0;
    panel.querySelector('.panel-top button').focus({preventScroll:true});
    return body;
  }
  panel.addEventListener('close', () => { if (!panel.open) body.replaceChildren(); });
  panel.addEventListener('click', e => {
    if (e.target !== panel || panel.querySelector('[data-act=close]').disabled) return;
    const rect = panel.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close();
  });

  const assetVersion = new URL(document.currentScript.src).search;
  const loaded = new Map();
  async function moduleAt(name) {
    if (!loaded.has(name)) {
      const promise = new Promise((resolve,reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'assets/' + name + '.css' + assetVersion;
        const script = document.createElement('script');
        script.src = 'assets/' + name + '.js' + assetVersion;
        script.onload = resolve;
        script.onerror = () => {
          loaded.delete(name);
          link.remove();
          script.remove();
          reject(Error('Tải tính năng chưa thành công. Vui lòng thử lại.'));
        };
        document.head.append(link,script);
      });
      loaded.set(name,promise);
    }
    return loaded.get(name);
  }

  // Cố định gốc trước khi đổi URL, để ảnh, mô-đun và API luôn trỏ về đúng kho.
  const base = $('base');
  const root = new URL('./',document.baseURI).href;
  if (base) base.href = root;
  const preview = location.pathname.startsWith('/web-preview/');
  const shareBase = preview ? 'https://lccues.com/' : root;
  const cleanLinks = !!base && !preview;
  function itemLink(code) { return cleanLinks ? 'p/' + code + '/' : '#p-' + code; }
  function currentCode() {
    if (location.hash) return location.hash.match(/^#p-(K?\d{1,9})$/)?.[1];
    return location.pathname.match(/\/p\/(K?\d{1,9})\/(?:index\.html)?$/)?.[1];
  }
  function navigate(dest) {
    const url = new URL(dest,root);
    if (location.href === url.href) return window.scrollTo(0,0);
    history.pushState(null,'',url);
    route(true);
  }
  function productUrl(code) { return shareBase + 'p/' + code + '/'; }
  function go(code) {
    close();
    navigate(itemLink(code));
  }
  async function copy(value, note) {
    try {
      await navigator.clipboard.writeText(value);
      toast(note);
    } catch {
      open('Sao chép thủ công',`<textarea readonly rows="4" aria-label="Nội dung">${esc(value)}</textarea>`);
      body.querySelector('textarea').select();
    }
  }

  let appearance = preview ? '' : load('appearance', [])[0];
  if (!['modern','classic','olive'].includes(appearance)) appearance = '';

  function applyAppearance() {
    const mode = appearance || state.site.layout?.appearance || 'modern';
    const classic = mode === 'classic';
    document.documentElement.dataset.appearance = mode;
    $('#modern-css').media = classic ? 'not all' : 'all';
    const labels = {classic:'Khám phá kho cơ ', modern:'Xem kho cơ ', olive:'Xem cơ còn hàng '};
    $('.hero .pill').firstChild.textContent = labels[mode];
    $('.hero .advisor-link').lastChild.textContent = classic ? 'Tìm cơ phù hợp' : 'Tư vấn';
    window.LC.syncProductLayout();
    syncAppearanceButtons(mode);
  }

  function syncAppearanceButtons(mode) {
    for (const button of $$('[data-act=appearance]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      if (!button.dataset.mode) button.hidden = !appearance;
    }
  }

  function appearancePicker() {
    return `<div class="appearance" role="group" aria-label="Giao diện">
      <span>Giao diện</span>
      <button data-act="appearance" data-mode="olive">Ô liu</button>
      <button data-act="appearance" data-mode="modern">Mới</button>
      <button data-act="appearance" data-mode="classic">Cũ</button>
      <button data-act="appearance" data-mode="" hidden>Theo cửa hàng</button>
    </div>`;
  }

  function chooseAppearance(button) {
    appearance = button.dataset.mode;
    const saved = preview || save('appearance', appearance ? [appearance] : []);
    applyAppearance();
    if (!state.current) grid();
    if (panel.open) close();
    if (!saved) toast('Trình duyệt chỉ cho phép đổi giao diện ở trang này.');
  }

  $('footer .wrap').insertAdjacentHTML('beforeend', appearancePicker());

  function applySite(site) {
    state.site = site;
    if (preview) appearance = '';
    applyAppearance();
    const root = document.documentElement.style;
    const fonts = {'be-vietnam-pro':'Be Vietnam Pro',archivo:'Archivo',barlow:'Barlow','plus-jakarta-sans':'Plus Jakarta Sans',montserrat:'Montserrat'};
    if (Object.hasOwn(fonts,site.font)) {
      const url = 'assets/fonts/' + site.font + '.css' + assetVersion;
      if ($('#font-css').getAttribute('href') !== url) $('#font-css').href = url;
      root.setProperty('--font',fonts[site.font]);
    }
    for (const key of ['bg','ink','paper','case']) {
      const value = site.colors?.[key];
      if (/^#[a-f0-9]{6}$/i.test(value)) root.setProperty('--'+key,value);
    }
    if (site.logoSize) root.setProperty('--logo', Math.min(100,Math.max(42,site.logoSize / 4))+'px');
    if ([2,3,4].includes(site.layout?.columns)) root.setProperty('--columns',site.layout.columns);
    if (site.hero?.title) {
      const [first,...rest] = site.hero.title.split('\n');
      $('#hero-h').innerHTML = esc(first) + (rest.length ? `<em>${rest.map(esc).join('<br>')}</em>` : '');
    }
    if (typeof site.hero?.sub === 'string') $('#hero-sub').textContent = site.hero.sub;
    if (site.buy?.title) $('#buy-h').textContent = site.buy.title;
    $('#buy-text').textContent = site.buy?.text || '';
    $('#terms').hidden = !(site.policy?.show && site.policy.text);
    $('#terms-h').textContent = site.policy?.title || '';
    $('#terms-text').textContent = site.policy?.text || '';
    $$('#trade, .primary [data-act=trade], .services [data-act=consign]').forEach(el => { el.hidden = site.layout?.buy === false; });
    const ct = site.contact || {};
    if (/^https:\/\/(m\.me|www\.facebook\.com)\/[\w.-]+\/?$/.test(ct.messenger)) $('.js-mess').href = ct.messenger;
    if (/^\d{9,11}$/.test(ct.zalo)) $('.js-zalo').href = 'https://zalo.me/' + ct.zalo;
    $('#area').textContent = ct.area || '';
    hero();
    sold();
  }

  const hero = window.createHero({$,state,featured,itemLink,icon,esc,imageUrl});

  function toggleIcon(code, action, showLabel=false) {
    const saved = action === 'favorite';
    const on = saved ? state.favorites.has(code) : state.compare.has(code);
    const label = saved ? 'Yêu thích' : 'So sánh';
    return `<button class="icon ${action}" data-code="${code}" data-act="${action}" aria-pressed="${on}"
      aria-label="${label} #${code}" title="${label}">${icon(saved ? 'heart' : 'compare')}${showLabel ? `<span>${label}</span>` : ''}</button>`;
  }
  function card(p, isSold=false, canRemove=false) {
    const cover = p.photos[p.coverIndex] || p.photos[0];
    const second = cover === p.photos[0] ? p.photos[1] : p.photos[0];
    const label = isSold ? 'Đã bán' : state.held.has(p.code) ? 'Đang giữ' : '';
    const meta = [window.LCCatalog.unclearBundle(p) ? 'Cần xác nhận bộ cơ' : p.type,p.condition ? p.condition + '%' : '',p.jointVerified ? p.joint : ''].filter(Boolean);
    return `<article class="card" data-product="${p.code}">
      <a href="${itemLink(p.code)}">
        <div class="ph">
          <img src="${esc(imageUrl(cover.thumb || cover.src))}" width="600" height="800" alt="${esc(p.name)}" loading="lazy" decoding="async"
            ${second ? `data-hover="${esc(imageUrl(second.thumb))}"` : ''}>
          ${label ? `<span class="tag">${label}</span>` : ''}
          <span class="code">#${p.code}</span>
        </div>
        <div class="card-body"><div class="muted"><span class="standard-only">${esc(meta.join(' · '))}</span><span class="olive-only">#${p.code} · ${p.photos.length} ảnh</span></div>
          <h3>${esc(p.name)}</h3>${isSold ? '' : `<strong>${money(price(p))}</strong>`}</div>
      </a>
      ${isSold ? (canRemove ? toggleIcon(p.code,'favorite') : '') : toggleIcon(p.code,'favorite') + toggleIcon(p.code,'compare')}
    </article>`;
  }
  document.addEventListener('pointerover', e => {
    if (e.pointerType !== 'mouse') return;
    const img = e.target.closest('.card')?.querySelector('img[data-hover]');
    if (!img) return;
    const extra = new Image();
    extra.className = 'alternate';
    extra.alt = '';
    extra.src = img.dataset.hover;
    delete img.dataset.hover;
    img.after(extra);
  }, {passive:true});
  function sold() {
    const config = state.site.sold;
    $('#daban').hidden = config?.show === false || !state.sold.length;
    if ($('#daban details').open) $('#soldgrid').innerHTML = state.sold.slice(0,config?.max || 8).map(p=>card(p,true)).join('');
  }
  $('#daban details').addEventListener('toggle', sold);
  function recent() {
    const visible = new Set($$('#grid a').map(a=>a.getAttribute('href')));
    const rows = state.recent.map(find).filter(p=>p && !visible.has(itemLink(p.code))).slice(0,4);
    $('#recent').hidden = !rows.length;
    $('#recent-grid').innerHTML = rows.map(p=>card(p)).join('');
  }
  function tabs() {
    const types = new Set(state.products.flatMap(categories));
    $('#tabs').innerHTML = ['',...names.filter(n=>types.has(n))].map(name =>
      `<button class="tab" data-act="category" data-t="${name}" aria-pressed="${name === state.category}">${name || 'Tất cả'}</button>`
    ).join('');
  }
  function grid(reset=true, appendFrom=0) {
    if (!state.ready) return;
    if (reset) state.limit = 16;
    const {query,category,filters,limit} = state;
    const sort = $('#sort');
    const list = lookup(state.products,{query,category,...filters,sort:sort.value},state.held);
    const picks = state.site.showcase;
    const featuredFirst = document.documentElement.dataset.appearance === 'olive' && picks?.show && picks.codes?.length;
    sort.options[0].textContent = featuredFirst ? 'Nổi bật' : 'Mới nhất';
    $('#sort-name').textContent = sort.selectedOptions[0].textContent;
    if (featuredFirst && sort.selectedIndex === 0) {
      const rank = new Map(picks.codes.map((code,i)=>[code,i]));
      list.sort((a,b)=>(rank.get(a.code) ?? rank.size) - (rank.get(b.code) ?? rank.size));
    }
    $('#total').textContent = list.length;
    $('#results').textContent = list.length + ' sản phẩm';
    const markup = list.length ? list.slice(appendFrom,limit).map(p=>card(p)).join('') :
      `<div class="empty"><h3>Chưa có cây phù hợp</h3>
        <div class="actions"><button class="pill outline" data-act="clear">Xóa bộ lọc</button>
        <button class="pill dark" data-act="hunt">Nhờ Long tìm</button></div></div>`;
    if (appendFrom) $('#grid').insertAdjacentHTML('beforeend',markup);
    else $('#grid').innerHTML = markup;
    recent();
    $('#more-stock').hidden = list.length <= limit;
    $('#more-stock').textContent = 'Xem thêm ' + Math.min(16,list.length-limit) + ' sản phẩm';
    const labels = {query,brand:filters.brand, pin:filters.pin, min:filters.min && 'Từ ' + money(filters.min),
      max:filters.max && 'Đến ' + money(filters.max), ready:filters.ready && 'Chưa có người giữ'};
    const active = Object.entries(labels).filter(([,value]) => value);
    const count = active.filter(([key])=>key !== 'query').length;
    $('#filter-count').textContent = count ? ` (${count})` : '';
    $('#active-filters').innerHTML = active.map(([key,label]) =>
      `<button data-act="remove" data-key="${key}" aria-label="Bỏ lọc ${esc(label)}">${esc(label)} ${icon('close')}</button>`).join('');
  }
  function focusStock() {
    $('#hang').scrollIntoView();
    $('#hang-h').focus({preventScroll:true});
  }
  function atStock() {
    close();
    returnLink = '';
    state.lastScroll = 0;
    if (state.current || location.hash !== '#hang') navigate('#hang');
    else focusStock();
  }
  function filters() {
    const current = state.filters;
    const options = (values, selected) => '<option value="">Tất cả</option>' + [...new Set(values.filter(Boolean))]
      .sort((a,b) => a.localeCompare(b,'vi')).map(value=>`<option ${value === selected ? 'selected' : ''}>${esc(value)}</option>`).join('');
    const pins = new Map();
    for (const p of state.products) if (p.joint && p.jointVerified) pins.set(joint(p.joint),p.joint);
    open('Bộ lọc',`<form class="shop-form" id="filters">
      <fieldset><legend>Khoảng giá (đồng)</legend>
        <div class="duo"><label>Từ<input name="min" type="number" inputmode="numeric" min="0" max="9999999999" value="${current.min || ''}"></label>
        <label>Đến<input name="max" type="number" inputmode="numeric" min="0" max="9999999999" value="${current.max || ''}"></label></div>
        <div class="presets"><button type="button" data-max="3000000">Đến 3 triệu</button><button type="button" data-max="5000000">Đến 5 triệu</button><button type="button" data-max="10000000">Đến 10 triệu</button></div>
      </fieldset>
      <label>Hãng<select name="brand">${options(state.products.map(p=>p.brand),current.brand)}</select></label>
      ${pins.size ? `<label>Ren đã xác nhận<select name="pin">${options([...pins.values()],current.pin)}</select></label>` : ''}
      ${state.held.size ? `<label class="check"><input type="checkbox" name="ready" ${current.ready ? 'checked' : ''}> Chưa có người giữ</label>` : ''}
      <p role="alert" hidden></p><div class="actions"><button type="button" class="pill outline" data-act="clear">Đặt lại</button><button class="pill dark" type="submit">Xem kết quả</button></div></form>`);
    const form = $('#filters');
    form.onclick = e => {
      if (!e.target.dataset.max) return;
      form.elements.min.value = '';
      form.elements.max.value = e.target.dataset.max;
    };
    form.onsubmit = e => {
      e.preventDefault();
      const data = new FormData(form);
      const min = Number(data.get('min')), max = Number(data.get('max'));
      if (max && min > max) {
        const error = form.querySelector('[role=alert]');
        error.hidden = false;
        error.textContent = 'Giá tối đa cần lớn hơn hoặc bằng giá tối thiểu.';
        return;
      }
      state.filters = {brand:data.get('brand'),pin:data.get('pin'),min,max,ready:data.has('ready')};
      grid();
      atStock();
    };
  }

  function updateMarks() {
    for (const el of $$('button[data-act=favorite], button[data-act=compare]')) {
      const group = el.dataset.act === 'favorite' ? state.favorites : state.compare;
      el.setAttribute('aria-pressed',group.has(el.dataset.code));
    }
    $('#saved-count').textContent = state.favorites.size;
    $('#saved-count').hidden = state.favorites.size === 0;
    const bar = $('#compare-bar');
    const n = state.compare.size;
    bar.hidden = !n;
    if (!n) return;
    // Giữ nút mở bảng trong DOM để Escape về đúng nút khi đóng hộp thoại.
    if (!bar.firstElementChild) bar.innerHTML = `<span role="status"></span>
      <button class="pill cream" data-act="table"></button>
      <button class="icon" data-act="clearCompare" aria-label="Bỏ chọn tất cả">${icon('close')}</button>`;
    bar.querySelector('span').textContent = 'Đã chọn ' + n + ' cây';
    const action = bar.querySelector('[data-act=table]');
    action.disabled = n < 2;
    action.textContent = n === 1 ? 'Chọn thêm 1 cây' : 'So sánh';
  }
  async function bag(button) {
    const product = button.dataset.code ? any(button.dataset.code) : null;
    const target = open('Túi cơ của tôi','<div>Đang mở túi cơ…</div>','wide').firstElementChild;
    await moduleAt('aftercare');
    if (target.isConnected) window.LCAftercare.mount(target,{
      products:state.products,held:[...state.held],product,openProduct:go,request:window.LC.request,imageUrl
    });
  }
  function favorites() {
    const items = [...state.favorites].map(any).filter(Boolean);
    const available = items.filter(p=>find(p.code)?.displayPrice);
    open('Yêu thích', items.length ? `<div class="saved-grid">${items.map(p=>card(p,!find(p.code),true)).join('')}</div>
      <div class="actions">
        ${available.length ? '<button class="pill outline" data-act="alert" data-list="favorites">Báo khi giảm giá</button>' : ''}
        ${state.compare.size >= 2 ? '<button class="pill dark" data-act="table">So sánh</button>' : ''}
      </div>` : `<p>Bấm biểu tượng trái tim trên cây bạn thích để xem lại ở đây.</p>
      <button class="pill dark" data-act="browse">Xem kho cơ</button>`, 'wide favorites-panel');
  }
  function toggle(group, code) {
    if (group.has(code)) group.delete(code);
    else if (find(code)) group.add(code);
  }
  function table(codes) {
    const data = [...new Set(codes)].map(find).filter(Boolean).slice(0,8);
    if (!data.length) {
      open('So sánh','<p>Các cây đã hết hoặc ngừng bán.</p><button class="pill dark" data-act="hunt">Nhờ tìm cây tương tự</button>');
      return;
    }
    state.compare = new Set(data.map(p=>p.code));
    updateMarks();
    const columns = data.map(p => new Map(facts(p).concat([
      ['Trọng lượng',p.profile?.weightG && p.profile.weightG + ' g'],['Nhận xét',p.conditionNote]
    ])));
    const keys = new Set(columns.flatMap(col=>[...col.keys()]));
    const rows = [...keys].map(key => {
      const values = columns.map(col=>col.get(key));
      if (!values.some(Boolean)) return '';
      return `<tr><th scope="row">${esc(key)}</th>${values.map(v=>`<td>${esc(v || '—')}</td>`).join('')}</tr>`;
    });
    open('So sánh sản phẩm',`<div class="comparison" tabindex="0"><table>
      <thead><tr><th scope="col">${data.length} sản phẩm</th>${data.map(p=>`<th scope="col">
        <a href="${itemLink(p.code)}"><img src="${esc(imageUrl(p.photos[0].thumb))}" alt="">${esc(p.name)} · #${p.code}</a>
        <button class="icon" data-act="drop" data-code="${p.code}" aria-label="Bỏ #${p.code}">${icon('close')}</button>
      </th>`).join('')}</tr></thead>
      <tbody><tr><th scope="row">Giá</th>${data.map(p=>`<td><b>${money(price(p))}</b>${state.held.has(p.code) ? '<br>Đang giữ' : ''}</td>`).join('')}</tr>
      ${rows.join('')}</tbody>
      <tfoot><tr><th scope="row">Lựa chọn</th>${data.map(p=>`<td><button class="pill outline" data-act="inquiry" data-code="${p.code}">Hỏi #${p.code}</button></td>`).join('')}</tr></tfoot>
      </table></div>
      <div class="actions">
        <button class="pill dark" data-act="shareList">${icon('link')}Chép link so sánh</button>
      </div>`, 'table-panel');
  }
  async function advisor() {
    const target = open('Tìm cơ phù hợp','<div id="consult">Đang mở tư vấn…</div>','wide').firstElementChild;
    await moduleAt('advisor');
    if (!target.isConnected) return;
    window.LCAdvisor.mount(target,{
      products:state.products, held:[...state.held], initialQuery:state.query, openProduct:go,
      compare:table, request:window.LC.request, imageUrl
    });
  }
  function search() {
    const el = open('Tìm trong kho',`<form id="search-dialog" class="shop-form">
      <label class="search-box">${icon('search')}<input type="search" maxlength="90" placeholder="Tên, hãng hoặc mã cơ" aria-label="Từ khóa" value="${esc(state.query)}"></label>
      <div id="matches"></div><button class="pill dark" type="submit">Xem trong kho</button>
      <button type="button" data-act="advisor">${icon('spark')} Nhờ chọn theo nhu cầu hoặc hình ảnh</button>
      </form>`);
    const input = el.querySelector('input');
    input.focus();
    const render = () => {
      const matches = lookup(state.products,{query:input.value}).slice(0,5);
      $('#matches').innerHTML = matches.map(p=>`<a href="${itemLink(p.code)}">
        <img src="${esc(imageUrl(p.photos[0].thumb))}" alt=""><span>${esc(p.name)}<small>#${p.code}</small></span><strong>${money(price(p))}</strong>
      </a>`).join('') || '<p>Chưa có cây khớp. Thử tìm theo nhu cầu.</p>';
    };
    input.oninput = render;
    render();
    el.querySelector('form').onsubmit = event => {
      event.preventDefault();
      state.filters = {};
      state.category = '';
      $('#query').value = state.query = input.value;
      tabs();
      grid();
      atStock();
    };
  }
  function menu() {
    open('LC Cues',`${appearancePicker()}<nav class="menu-list">
      <a href="#hang">Kho cơ ${icon('right')}</a>
      <button data-act="advisor">Tư vấn chọn cơ ${icon('spark')}</button>
      <button data-act="hunt">Nhờ tìm cơ ${icon('right')}</button>
      ${state.site.layout?.buy === false ? '' : `<button data-act="trade">Thu cũ lên đời ${icon('right')}</button>
        <button data-act="consign">Ký gửi ${icon('right')}</button>`}
      <button data-act="bag">Túi cơ của tôi ${icon('right')}</button>
      <button data-act="track">Tra cứu yêu cầu ${icon('right')}</button>
      <button data-act="contact">Liên hệ ${icon('chat')}</button>
    </nav>`);
    syncAppearanceButtons(document.documentElement.dataset.appearance);
  }
  function contact() {
    const ct = state.site.contact || {};
    open('Liên hệ LC Cues',`<p>${esc(ct.area)}</p><div class="menu-list">
      <a target="_blank" rel="noopener" href="${esc($('.js-mess').href)}">Messenger ${icon('upRight')}</a>
      <a target="_blank" rel="noopener" href="${esc($('.js-zalo').href)}">Zalo ${esc(ct.zalo)} ${icon('upRight')}</a>
      <button data-act="inquiry">Gửi lời nhắn ${icon('chat')}</button></div>`);
  }

  const commands = {
    appearance:chooseAppearance,close,menu,bag,advisor,contact,filters,search,saved:favorites,browse:atStock,
    nextProduct(){
      const visible = [...document.querySelectorAll('#grid .card')].map(card => card.dataset.product);
      const code = state.current?.code;
      const codes = visible.length > 1 && visible.includes(code) ? visible : state.products.map(p => p.code);
      if (codes.length) go(codes[(codes.indexOf(code)+1) % codes.length]);
    },
    prev(){ state.slide--; hero(); $('#picked [data-act=prev]')?.focus({preventScroll:true}); },
    next(){ state.slide++; hero(); $('#picked [data-act=next]')?.focus({preventScroll:true}); },
    category(button) {
      state.category = button.dataset.t;
      button.scrollIntoView({inline:'nearest',block:'nearest'});
      $$('.tab').forEach(el=>el.setAttribute('aria-pressed',el === button));
      grid();
    },
    more(){
      const firstNew = state.limit;
      state.limit += 16;
      grid(false,firstNew);
      $('#grid').children[firstNew]?.querySelector('a')?.focus();
    },
    remove(button) {
      const next = button.nextElementSibling || button.previousElementSibling;
      if (button.dataset.key === 'query') state.query = $('#query').value = '';
      else delete state.filters[button.dataset.key];
      grid();
      const target = next && $('#active-filters [data-key="' + next.dataset.key + '"]');
      (target?.offsetWidth ? target : $('#open-filters')).focus();
    },
    clear(){
      state.category = '';
      state.query = $('#query').value = '';
      state.filters = {};
      close();
      tabs();
      grid();
      $('#open-filters').focus();
    },
    favorite(button) {
      toggle(state.favorites,button.dataset.code);
      if (!save('favorites',[...state.favorites].map(reference))) toast('Trình duyệt chỉ giữ lựa chọn đến khi đóng trang.');
      updateMarks();
      if (panel.classList.contains('favorites-panel') && panel.open) favorites();
    },
    compare(button) {
      const code = button.dataset.code;
      if (state.compare.size >= 8 && !state.compare.has(code)) return toast('Chọn tối đa 8 cây mỗi lần.');
      toggle(state.compare,code);
      updateMarks();
      if (panel.classList.contains('favorites-panel') && panel.open) favorites();
    },
    table(){ table([...state.compare]); },
    drop(button){
      state.compare.delete(button.dataset.code);
      updateMarks();
      if (state.compare.size) table([...state.compare]);
      else close();
    },
    clearCompare(){ state.compare.clear(); updateMarks(); },
    shareList(){
      return copy(shareBase + '#so-sanh-' + [...state.compare].map(reference).join('-'),'Đã chép link so sánh');
    }
  };
  document.addEventListener('click', e => {
    const link = e.target.closest('a[href^="#"],a[href^="p/"]');
    if (link && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      if (panel.open) close();
      const dest = link.getAttribute('href');
      if (dest === '#hang' && (link.id !== 'back' || !returnLink.startsWith('#grid '))) {
        e.preventDefault();
        atStock();
      } else if (dest === '#hang') {
        e.preventDefault();
        navigate(dest);
      } else if (/^#p-K?\d{1,9}$/.test(dest) || /^p\/K?\d{1,9}\/$/.test(dest)) {
        e.preventDefault();
        // Một cây có thể xuất hiện ở nhiều khu vực, kể cả danh sách vừa xem được dựng lại.
        const section = link.closest('#picked, #grid, #recent-grid, #soldgrid');
        if (!state.current) returnLink = section ? '#' + section.id + ' a[href="' + dest + '"]' : '';
        navigate(dest);
      }
    }
    const button = e.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    const cmd = commands[button.dataset.act];
    if (!Object.hasOwn(commands,button.dataset.act)) return;
    Promise.resolve().then(()=>cmd(button)).catch(error => { toast(error.message); });
  });
  $('#query').oninput = e => { state.query = e.target.value; grid(); };
  $('#sort').onchange = e => {
    $('#sort-name').textContent = e.target.selectedOptions[0].textContent;
    grid();
  };

  const originalImage = $('meta[property="og:image"]').content;
  const originalCard = originalImage.match(/\/og\/(K?\d+)\.jpg\?v=([a-f0-9]+)$/);
  function updateShareDetails(product) {
    const revision = originalCard && product?.code === originalCard[1] ? originalCard[2] : '';
    const {url,title,tags,structured} = window.LCCatalog.shareDetails(product,revision,state.site.seo || {});
    document.title = title;
    $('link[rel=canonical]').href = url;
    for (const [key,value] of Object.entries(tags)) {
      const attr = key.startsWith('og:') ? 'property' : 'name';
      let meta = document.head.querySelector(`meta[${attr}="${key}"]`);
      if (!meta) {
        meta = document.createElement('meta');
        meta.setAttribute(attr,key);
        document.head.append(meta);
      }
      meta.content = value;
    }
    let schema = $('script[type="application/ld+json"]');
    if (!structured) {
      schema?.remove();
      $$('meta[property="og:image:width"],meta[property="og:image:height"]').forEach(node=>node.remove());
      return;
    }
    if (!schema) {
      schema = document.createElement('script');
      schema.type = 'application/ld+json';
      document.head.append(schema);
    }
    schema.textContent = JSON.stringify(structured).replaceAll('<','\\u003c');
  }

  let routedUrl;
  function route(event) {
    if (!state.ready || routedUrl === location.href) return;
    const hash = location.hash;
    const code = currentCode();
    const product = any(code);
    if (cleanLinks && product && hash) history.replaceState(null,'',productUrl(code));
    routedUrl = location.href;
    const previous = state.current;
    if (!previous && product) state.lastScroll = scrollY;
    state.current = product || null;
    updateShareDetails(product);
    recordView();
    close();
    $('#home').hidden = !!product;
    $('#item').hidden = !product;
    if (product) {
      if (find(code)) {
        state.recent = [code,...state.recent.filter(c=>c !== code)].slice(0,8);
        save('recent',state.recent.map(reference));
      }
      window.LC.renderProduct(product,!find(code));
      if (lastStatus && Date.now()-lastStatus > 10000) refreshStatus();
      window.scrollTo(0,0);
      if (event) $('#back').focus({preventScroll:true});
      return;
    }
    $('#item').replaceChildren();
    if (previous) {
      hero();
      recent();
    }
    const origin = previous && returnLink && $(returnLink);
    returnLink = '';
    if (origin) {
      window.scrollTo(0,state.lastScroll);
      origin.focus({preventScroll:true});
      origin.scrollIntoView({block:'nearest'});
    } else if (previous && state.lastScroll > 0 && hash !== '#hang') window.scrollTo(0,state.lastScroll);
    else if (hash === '#hang') focusStock();
    else if (previous) window.scrollTo(0,0);
    if (code) {
      open('Mã #' + code,`<p>Cây này hiện đã rời kho. Long có thể tìm cây tương tự cho bạn.</p>
        <button class="pill dark" data-act="hunt" data-reference="${code}">Nhờ tìm cơ</button>`);
    }
    if (hash.startsWith('#so-sanh-')) {
      const refs = hash.slice(9).split('-');
      if (refs.length > 8) return;
      const codes = refs.map(readReference).filter(code => code && find(code));
      table(codes);
      if (codes.length && codes.length < refs.length) {
        const note = document.createElement('p');
        note.textContent = 'Một số cây đã rời kho hoặc đổi mã. Bảng chỉ hiển thị những cây còn khớp.';
        body.prepend(note);
      }
    }
    if (hash === '#tra-cuu') commands.track();
    if (hash === '#tu-van') advisor().catch(err=>toast(err.message));
  }

  let recordView = () => {};
  function enableAnalytics(id) {
    if (!/^G-[A-Z0-9]{4,24}$/.test(id || '') || window !== window.top ||
        location.protocol !== 'https:' || !['lccues.com','www.lccues.com'].includes(location.hostname)) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
    window.dataLayer = window.dataLayer || [];
    function tag(){ window.dataLayer.push(arguments); }
    tag('js',new Date());
    tag('config',id,{allow_google_signals:false,allow_ad_personalization_signals:false,page_location:location.origin+location.pathname});
    document.head.appendChild(script);
    document.addEventListener('click', e => {
      const a = e.target.closest('a.js-mess,#i-mess,#bar-mess,a[href^="https://zalo.me/"]');
      if (a) tag('event','contact_click',{method:a.hostname==='zalo.me'?'zalo':'messenger',
        ...(state.current ? {item_id:state.current.code} : {})});
    });
    let last;
    function view() {
      const item = state.current;
      if (item && item.code !== last) tag('event','view_item',{currency:'VND',items:[{item_id:item.code,item_name:item.name}]});
      last = item?.code;
    }
    view();
    recordView = view;
  }

  let statusSequence = 0;
  let lastStatus = 0;
  let statusTimer;
  let failures = 0;
  const retryDelays = [3000, 10000, 30000];
  // Cây khách đã đặt cọc, ghi sẵn trong danh sách lúc đăng web.
  const reserved = () => state.products.filter(p => p.held).map(p => p.code);
  async function refreshStatus() {
    if (location.pathname.startsWith('/web-preview/')) return;
    clearTimeout(statusTimer);
    const sequence = ++statusSequence;
    let held = null;
    let staticSite = false;
    try {
      const response = await fetch('api/showroom/status',{cache:'no-store',signal:AbortSignal.timeout(5000)});
      const type = response.headers.get('content-type') || '';
      staticSite = response.status === 404 || response.status === 405 || (response.ok && type.includes('text/html'));
      if (response.ok && type.includes('application/json')) {
        const result = await response.json();
        if (result.ok && Array.isArray(result.held) && result.held.every(knownCode)) held = result.held;
      }
    } catch { /* Web tĩnh vẫn có thể soạn lời nhắn khi máy chủ tạm ngưng. */ }
    if (sequence !== statusSequence) return;
    const before = [...state.held].join();
    const deposits = reserved();
    const clearReady = !held?.length && !deposits.length && state.filters.ready;
    if (clearReady) delete state.filters.ready;
    state.statusStale = held === null && (state.online || state.statusStale || !staticSite);
    state.online = held !== null;
    lastStatus = Date.now();
    if (state.online) {
      failures = 0;
      state.held = new Set([...deposits,...held]);
    } else {
      // Giữ kết quả gần nhất khi mất mạng. Trang tĩnh trả HTML hoặc 404 ngay từ đầu.
      if (state.statusStale && failures < retryDelays.length) {
        statusTimer = setTimeout(() => {
          if (!document.hidden) refreshStatus();
        }, retryDelays[failures]);
        failures++;
      }
    }
    $('#status-warning').hidden = !state.statusStale;
    if (clearReady || before !== [...state.held].join()) {
      const active = document.activeElement;
      const section = active.closest('#grid, #recent-grid, #picked');
      const link = active.closest('.card')?.querySelector('a');
      hero();
      grid(false);
      // Trạng thái giữ chỗ có thể đổi trong khi khách đang duyệt danh sách bằng Tab.
      if (section && !active.isConnected) {
        const card = link ? section.querySelector(`a[href="${link.getAttribute('href')}"]`)?.closest('.card') : section;
        const selector = active.dataset.act ? `[data-act="${active.dataset.act}"]` : 'a';
        (card?.querySelector(selector) || $('#open-filters')).focus({preventScroll:true});
      }
    }
    window.LC.updateAvailability();
  }

  function start([site,data]) {
    state.ready = Array.isArray(data?.products);
    const visible = p => p && knownCode(p.code) && p.photos?.length;
    state.products = state.ready ? data.products.filter(p => visible(p) && p.status !== 'daban') : [];
    state.sold = Array.isArray(data?.sold) ? data.sold.filter(visible) : [];
    state.held = new Set(reserved());
    if (state.ready) {
      state.favorites = new Set(restoreList('favorites'));
      state.recent = restoreList('recent').slice(0,8);
    }
    const directCode = currentCode();
    $('#home').hidden = !!directCode && !!any(directCode);
    applySite(site || {});
    if (!state.ready) {
      $('.hero').hidden = true;
      $('#hang .tools').hidden = true;
      $('#grid').innerHTML = `<div class="empty" role="alert">Chưa tải được kho cơ.
        <div class="actions"><button class="pill dark" id="reload-shop">Tải lại</button>
        <a class="pill outline" href="${esc($('.js-mess').href)}" target="_blank" rel="noopener">Nhắn Long</a></div></div>`;
      $('#reload-shop').onclick = () => location.reload();
      return;
    }
    tabs();
    grid();
    updateMarks();
    route();
    addEventListener('popstate',route);
    addEventListener('hashchange',route);
    if (!location.hash.startsWith('#tra-cuu-')) enableAnalytics(site?.analyticsId);
    refreshStatus();
    function reconnect() {
      if (document.hidden) return;
      failures = 0;
      refreshStatus();
    }
    addEventListener('online',reconnect);
    setInterval(() => {
      if (state.online && !document.hidden && (state.current || state.held.size)) refreshStatus();
    },45000);
    document.addEventListener('visibilitychange',reconnect);
    if (location.pathname.startsWith('/web-preview/') && window.parent !== window) {
      addEventListener('message', e => {
        if (e.origin !== location.origin || e.source !== window.parent || e.data?.type !== 'lc-preview') return;
        window.previewIdentity(e.data.identity);
        state.slide = e.data.slide || 0;
        applySite(e.data.site);
      });
      window.parent.postMessage({type:'lc-ready'},location.origin);
    }
  }
  window.LC = {state,commands,find,any,knownCode,go,atStock,open,close,panel,body,toast,copy,load,save,productUrl,
    imageUrl,card,toggleIcon,icon,esc,moduleAt,refreshStatus,updateMarks};
  document.addEventListener('DOMContentLoaded', () => window.shopData.then(start), {once:true});
})();
