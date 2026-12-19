'use strict';

window.stockPanel = (() => {
  const search = $('#stockFind'), group = $('#stockGroup'), filter = $('#stockFilter');
  const result = $('#stockRows'), status = $('#stockStatus');
  const states = {available:'Còn hàng', sold:'Đã bán', held:'Giữ cọc', returned:'Đã trả chủ', other:'Tạm dừng'};
  const pageSize = 24;
  let page = 0, request = 0, rows = [];

  function card(r) {
    const photo = r.cover ? `<a href="${esc(r.cover)}" target="_blank" rel="noopener" aria-label="Xem ảnh ${esc(r.name)}"><img alt="" src="${esc(r.cover)}" loading="lazy"></a>` : '<span class="stockEmpty">Thiếu ảnh</span>';
    const trade = r.key.startsWith('i:trade:');
    const tag = r.kind === 'kg' ? 'Ký gửi' : trade ? 'Đổi bù' : 'Hàng nhà';
    const label = [...new Set([r.code,r.name].filter(Boolean))].join(' · ');
    const shared = r.signature ? `<div class="stockPair">Dùng chung với ${esc(r.shared.join(', '))}
      <button type="button" class="btn" data-share>${r.confirmed?'Đã xác nhận · Hoàn tác':'Xác nhận dùng chung'}</button></div>` : '';
    return `<article data-stock="${esc(r.key)}">
      ${photo}<div class="stockMain"><strong>${esc(label)}</strong>
      <small>${tag} · ${states[r.state]}${r.age==null?'':' · '+r.age+' ngày'}</small>
      ${r.dir ? `<small>${esc(r.dir)} · ${r.photos} ảnh</small>` : ''}
      ${r.alerts.length?'<div class="stockWarn">'+esc(r.alerts.join(' · '))+'</div>':''}${shared}</div>
      <b>${r.price>0?r.price.toLocaleString('vi-VN')+' ₫':'—'}</b>
      <div class="stockActions">
      ${r.jobs.map(j=>`<button type="button" class="btn" data-job-id="${j.id}" title="${esc(j.title)}">${j.active?'Đang bật':'Đã tắt'} · #${j.id}</button>`).join('')}
      ${r.state==='available'?'<button type="button" class="btn" data-open>'+ (trade?'Ghi bán cây đổi':r.kind==='kg'?'Mở ký gửi':'Xem trong kho ảnh')+'</button>':''}
      </div></article>`;
  }

  function matches(row) {
    if (group.value && group.value !== row.kind) return false;
    if (filter.value === 'check') return row.alerts.length > 0;
    if (filter.value === 'older') return row.age > 30 && ['available','held'].includes(row.state);
    return !filter.value || filter.value === row.state;
  }
  const priority = { available:0, held:1, other:2, sold:3, returned:4 };
  function draw() {
    const query = strip(search.value.trim());
    const list = rows.filter(r => matches(r) && (!query || r.searchText.includes(query)));
    if (filter.value === 'older') list.sort((a,b) => b.age - a.age);
    page = Math.max(0, Math.min(page, Math.ceil(list.length / pageSize) - 1));
    const start = page * pageSize;
    status.textContent = list.length ? `${start+1}–${Math.min(list.length,start+pageSize)} trong ${list.length} món` : 'Chưa có món phù hợp';
    $('#stockPrev').disabled = !page;
    $('#stockNext').disabled = start + pageSize >= list.length;
    result.innerHTML = list.slice(start,start+pageSize).map(card).join('');
  }
  async function open() {
    const id = ++request;
    status.textContent = 'Đang đọc kho…';
    result.inert = true;
    result.setAttribute('aria-busy','true');
    try {
      const data = await api('/api/stock', 'GET', null, true);
      if (id !== request) return;
      rows = data.map(row => ({ ...row, searchText:strip([row.code,row.name,row.dir].join(' ')) }));
      rows.sort((a,b) => priority[a.state] - priority[b.state]);
      draw();
    } catch (error) {
      if (id === request) {
        rows = [];
        draw();
        status.textContent = error.message || 'Chưa đọc được kho. Bấm Làm mới để thử lại.';
      }
    } finally {
      if (id === request) {
        result.inert = false;
        result.removeAttribute('aria-busy');
      }
    }
  }
  for (const el of [search, group, filter]) el.oninput = () => { page=0; draw(); };
  $('#stockPrev').onclick = () => { page--; draw(); };
  $('#stockNext').onclick = () => { page++; draw(); };
  $('#stockReload').onclick = open;
  result.addEventListener('click', async e => {
    const btn = e.target.closest('article button');
    if (!btn || btn.disabled) return;
    const row = rows.find(r => r.key === btn.closest('article').dataset.stock);
    if (!row || result.inert) return;
    if (!row) return;
    btn.disabled = true;
    try {
      if (btn.hasAttribute('data-share')) {
        await api('/api/stock/share','POST',{key:row.key,dir:row.dir,signature:row.signature,confirmed:!row.confirmed},true);
        await open();
      } else if (btn.dataset.jobId) {
        const id = Number(btn.dataset.jobId);
        await loadPost(true);
        if (tab !== 'stock') return;
        if (!PO?.jobs.some(j => j.id === id)) return flash('Bài vừa thay đổi. Em làm mới kho nhé.');
        poEdit(id);
      } else if (row.key.startsWith('i:trade:')) {
        saleRecord.open(row.key.slice(2), { trigger:btn, saved:open });
      } else if (row.kind==='kg' && !row.job) show('post','kg');
      else window.pwOpenMatch(row.kind==='kg'?'kg:'+row.job:row.key.slice(2));
    } catch (error) { flash(error.message); }
    finally { btn.disabled=false; }
  });
  function showOlder() {
    search.value = '';
    group.value = 'own';
    filter.value = 'older';
    page = 0;
    show('stock');
  }
  return {open,showOlder};
})();
