'use strict';

const warehouse = (() => {
  const root = $('#wh_main'), prices = $('#wh_prices');
  const picked = new Set();
  let rows = [], filter = '', category = '', query = '', revision = 0;
  const issue = row => row.missing.includes('Loại không khớp tên');
  const checks = [
    ['all','Tất cả',r=>r.missing.length || !r.code],
    ['photo','Thiếu ảnh',r=>!r.photos.length],
    ['type','Sai loại',issue],
    ['code','Thiếu mã',r=>!r.code]
  ];
  const money = price => price ? price.toLocaleString('vi-VN') + ' ₫' : 'Chưa có giá';
  const type = r => r.specs.type || 'Chưa phân loại';
  const find = id => rows.find(r=>r.id===id);
  function photo(r, file) {
    if (!file) return '<span class="mut">Chưa có ảnh</span>';
    const url = new URLSearchParams({dir:r.dir, f:file, thumb:'1'});
    return `<img loading="lazy" src="/api/web/photo?${esc(url)}" alt="">`;
  }
  function card(r) {
    const cover = r.photos.includes(r.prefs.gridCover) ? r.prefs.gridCover : r.photos[0];
    const id = esc(r.id), name = esc(r.name);
    return `<article data-item="${id}">
      <button class="wh-photo" data-wh="detail" aria-label="Xem ${name}">${photo(r,cover)}
        ${cover ? '<span>'+r.photos.length+' ảnh</span>' : ''}</button>
      <button class="wh-pick" data-wh="pick" aria-label="Chọn ${name}" aria-pressed="${picked.has(r.id)}">${svgIco(picked.has(r.id)?'check':'plus')}</button>
      <small>${r.code?'#'+esc(r.code)+' · ':''}${esc(type(r))}</small>
      <h3><button data-wh="detail">${name}</button></h3>
      <button data-price-id="${id}" title="Chỉnh giá">${money(r.price)} ${svgIco('pencil')}</button>
      ${r.displayPrice && r.displayPrice!==r.price ? '<small>Web · '+money(r.displayPrice)+'</small>' : ''}
      ${filter ? '<small class="wh-issue">'+esc([...(!r.code?['Mã']:[]),...r.missing].join(' · '))+'</small>':''}
    </article>`;
  }
  function selection() {
    const bar = $('#wh_selection');
    bar.hidden = !picked.size;
    bar.innerHTML = `<button class="btn" data-wh="clear" aria-label="Bỏ chọn tất cả">${svgIco('x')} ${picked.size} món</button>
      ${picked.size===1?'<button class="btn" data-wh="single">Bài đơn</button>':''}
      <button class="btn pri" data-wh="bundle">Tạo bài tổng</button>`;
  }
  function draw() {
    const check = checks.find(([key])=>key===filter);
    const text = strip(query.trim());
    const list = rows.filter(r=>(!category || type(r)===category) &&
      (!check || check[2](r)) && strip(['#'+(r.code||''),r.name,r.specs.brand].join(' ')).includes(text));
    $('#wh_count').textContent = list.length+' / '+rows.length+' món';
    $('#wh_grid').innerHTML = list.map(card).join('') || '<p class="mut">Không có món phù hợp.</p>';
    selection();
  }
  function tabBar() {
    const table = !prices.hidden;
    return `<div class="wh-tabs">
      <button data-wh="catalog" aria-pressed="${!table && !filter}">Sản phẩm</button>
      <button data-wh="prices" aria-pressed="${table}">Bảng giá</button>
      <button data-wh="issues" aria-pressed="${!table && !!filter}">Cần kiểm tra</button>
      <button data-wh="kg">Ký gửi</button>
    </div>`;
  }
  function render() {
    const types = [...new Set(rows.map(type))];
    if (!types.includes(category)) category='';
    root.innerHTML = tabBar() + `
    <div class="wh-tools">
      <label>${svgIco('search')}<input id="wh_query" type="search" placeholder="Tìm tên hoặc mã cây" aria-label="Tìm trong kho" value="${esc(query)}"></label>
      <small id="wh_count" role="status"></small>
      <button data-wh="refresh" class="btn" aria-label="Làm mới">${svgIco('refresh-cw')}</button>
    </div>
    ${filter?'<div class="wh-chips">'+checks.map(([key,title,test])=>`<button data-wh="check" data-key="${key}" aria-pressed="${key===filter}">${title} · ${rows.filter(test).length}</button>`).join('')+'</div>':''}
    <div class="wh-chips">${['',...types].map(t=>`<button data-wh="type" data-key="${esc(t)}" aria-pressed="${t===category}">${esc(t||'Tất cả')}</button>`).join('')}</div>
    <div id="wh_grid"></div><div id="wh_selection" hidden></div>`;
    $('#wh_query').oninput = e=>{ query=e.target.value; draw(); };
    draw();
  }
  async function open(sub) {
    const request = ++revision;
    prices.hidden = sub !== 'prices';
    if (sub === 'prices') {
      root.innerHTML = tabBar();
      return pricePanel.open();
    }
    if (sub === 'issues' && !filter) filter = 'all';
    if (rows.length) render();
    else root.innerHTML=tabBar()+'<p role="status">Đang đọc kho…</p>';
    try {
      const data=await api('/api/web/status?compact=1');
      if (request!==revision) return;
      if (data.error) throw Error(data.error);
      const featured = data.config.site.showcase?.codes || [];
      const rank = r => {
        if (!r.photos.length) return featured.length+1;
        const i = featured.indexOf(r.code);
        return i<0 ? featured.length : i;
      };
      rows=data.rows.filter(r=>!r.sold).sort((a,b)=>rank(a)-rank(b));
      for(const id of picked) if (!find(id)) picked.delete(id);
      render();
    } catch(e) {
      if (request!==revision) return;
      root.innerHTML=tabBar()+'<p role="alert">'+esc(e.message)+'</p><button class="btn" data-wh="refresh">Thử lại</button>';
    }
  }
  function detail(r) {
    const dlg=document.createElement('dialog');
    dlg.className='wh-dialog';
    dlg.setAttribute('aria-label',r.name);
    dlg.innerHTML=`<div class="wh-tools"><h2>${esc(r.name)}</h2><button class="btn" aria-label="Đóng">${svgIco('x')}</button></div>
      <div class="wh-large">${photo(r,r.photos[0])}</div>
      <div class="wh-chips">${r.photos.map((file,i)=>`<button data-n="${i}" aria-label="Ảnh ${i+1}" aria-pressed="${i===0}">${photo(r,file)}</button>`).join('')}</div>
      <p>${esc(type(r))} · Giá kho ${money(r.price)} · Giá web ${money(r.displayPrice)}</p>
      ${r.missing.length?'<p class="mut">Cần kiểm tra · '+esc(r.missing.join(', '))+'</p>':''}
      <div class="row"><button class="btn" data-where="web">Ảnh và thông số web</button>
      <button class="btn pri" data-where="post">Bài đăng và ghi bán</button></div>`;
    dlg.onclose=()=>dlg.remove();
    dlg.onclick=e=>{
      const b=e.target.closest('button');
      if (!b) return;
      if (b.dataset.n!==undefined) {
        dlg.querySelector('.wh-large').innerHTML=photo(r,r.photos[Number(b.dataset.n)]);
        for(const el of dlg.querySelectorAll('[data-n]')) el.setAttribute('aria-pressed',String(b===el));
        return;
      }
      dlg.close();
      if (b.dataset.where==='post') pwOpenMatch(r.id);
      if (b.dataset.where==='web') {
        if (webPanel.selectItem(r.id)) show('web');
        else flash('Mở Quản trị web và hoàn tất chỉnh sửa trước.');
      }
    };
    document.body.append(dlg);
    dlg.showModal();
  }
  root.onclick=e=>{
    const b=e.target.closest('[data-wh]');
    if (!b) return;
    const item=find(b.closest('article')?.dataset.item);
    const ids=[...picked];
    switch(b.dataset.wh) {
      case 'refresh': return open();
      case 'catalog': filter=''; category=''; break;
      case 'issues': filter='all'; category=''; break;
      case 'type': category=b.dataset.key; break;
      case 'check': filter=b.dataset.key; break;
      case 'prices': return show('warehouse','prices');
      case 'kg': return show('post','wait','kg');
      case 'detail': return detail(item);
      case 'clear': picked.clear(); return draw();
      case 'pick':
        if (!picked.delete(item.id)) {
          if (picked.size>=ptLimit) return flash('Một bài tổng tối đa '+ptLimit+' món.');
          picked.add(item.id);
        }
        b.setAttribute('aria-pressed',String(picked.has(item.id)));
        b.innerHTML=svgIco(picked.has(item.id)?'check':'plus');
        return selection();
      case 'single': return ButtonUI.run(b,()=>pwCompose(ids[0]).catch(e=>flash(e.message)));
      case 'bundle':
        return ButtonUI.run(b,async()=>{
          try {
            await loadPost(true);
            if (tab!=='warehouse') return;
            show('post','tong');
            await ptEdit(null,ids);
          } catch(e) { flash(e.message,5000,true); }
        });
    }
    if (!prices.hidden) return show('warehouse');
    render();
    root.querySelectorAll('.wh-chips [aria-pressed=true]').forEach(el=>el.scrollIntoView({block:'nearest',inline:'nearest'}));
  };
  window.addEventListener('pricesaved',()=>{ if(tab==='warehouse' && prices.hidden) open(); });
  return {open};
})();
