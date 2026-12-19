'use strict';

window.stockPanel = (() => {
  const search = $('#stockFind'), group = $('#stockGroup'), filter = $('#stockFilter');
  const result = $('#stockRows'), status = $('#stockStatus');
  const states = {available:'Còn hàng', sold:'Đã bán', held:'Giữ cọc', returned:'Đã trả chủ', other:'Tạm dừng'};
  const pageSize = 24;
  let page = 0, request = 0, rows = [];

  function mountDriveImport() {
    $('#stockReload').insertAdjacentHTML('afterend', `
      <button type="button" class="btn" id="stockImportBtn" aria-expanded="false" aria-controls="stockImport">Drive → Notion</button>`);
    search.closest('.stockToolbar').insertAdjacentHTML('afterend', `
      <div id="stockImport" role="region" aria-label="Nhập hàng từ Drive" hidden>
        <div class="row">
          <label><input type="checkbox" id="stockImportAuto" disabled> Tự tạo món từ ảnh Drive</label>
          <button type="button" class="btn" id="stockImportRefresh">Đối chiếu lại</button>
        </div>
        <p class="mut">Chỉ áp dụng cho hàng nhà trong Kho. Món nghi trùng chờ em duyệt. Món mới có thể lên lccues.com theo cài đặt Web.</p>
        <div id="stockImportNotice" role="status"></div>
        <div id="stockImportList"></div>
      </div>`);
    const panel = $('#stockImport'), trigger = $('#stockImportBtn'), auto = $('#stockImportAuto');
    const refresh = $('#stockImportRefresh'), notice = $('#stockImportNotice'), list = $('#stockImportList');
    const states = {
      new:'Món mới', review:'Cần duyệt', blocked:'Chưa thể tạo', waiting:'Đang chờ',
      ignored:'Đã bỏ qua', uncertain:'Cần kiểm tra Notion', pending:'Đang đồng bộ', error:'Lỗi đồng bộ'
    };
    let loading = false, timer;

    function renderRow(row, index) {
      const matches = (row.matches || []).map(m => {
        const code = m.stt ? '#' + String(m.stt).padStart(3,'0') + ' · ' : '';
        return `<li>${esc(code + m.name)} · ${esc(m.status)}</li>`;
      });
      const reason = row.kind === 'uncertain'
        ? 'Chưa rõ Notion đã tạo món chưa. Kiểm tra Kho Notion rồi bấm Đối chiếu lại.'
        : row.reason;
      return `<article data-index="${index}">
        <div class="stockMain">
          <strong>${esc(row.title || row.name)}</strong>
          <small>${esc(row.dir)} · ${esc(row.photos)} ảnh</small>
          <div class="stockImportWhy"><b>${esc(states[row.kind])}</b>${reason ? ' · ' + esc(reason) : ''}</div>
          ${matches.length ? '<ul aria-label="Món có thể trùng">' + matches.join('') + '</ul>' : ''}
        </div>
        <div class="stockActions">
          ${row.kind === 'ignored' ? '<button type="button" class="btn" data-action="restore">Xem xét lại</button>' : ''}
          ${row.canIgnore ? '<button type="button" class="btn" data-action="ignore">Bỏ qua</button>' : ''}
          ${row.canCreate ? '<button type="button" class="btn pri" data-action="create">Tạo trên Notion</button>' : ''}
        </div>
      </article>`;
    }

    function drawImport(data) {
      const active = [], ignored = [];
      data.rows.forEach((row, index) => {
        const group = row.kind === 'ignored' ? ignored : active;
        group.push(renderRow(row,index));
      });
      const recent = (data.recent || []).map(item => {
        const code = item.stt ? '#' + String(item.stt).padStart(3,'0') + ' · ' : '';
        return `<li>${esc(code + item.title)} · ${esc(ago(item.at))}</li>`;
      });
      const expanded = list.querySelector('details[data-ignored]')?.open;
      list.innerHTML = active.join('') +
        (ignored.length ? `<details data-ignored ${expanded ? 'open' : ''}><summary>Đã bỏ qua (${ignored.length})</summary>${ignored.join('')}</details>` : '') +
        (recent.length ? `<details><summary>Đã tạo gần đây (${recent.length})</summary><ul>${recent.join('')}</ul></details>` : '');
      auto.checked = data.enabled;
      auto.disabled = false;
      notice.classList.toggle('stockWarn', !!data.error);
      notice.textContent = data.error || (data.busy ? 'Đang đồng bộ với Notion…'
        : active.length ? active.length + ' thư mục chưa nối' : 'Không còn thư mục cần xử lý.');
      list.inert = data.busy;
      list.onclick = e => {
        const button = e.target.closest('button[data-action]');
        if (!button || loading || data.busy) return;
        const row = data.rows[button.closest('article').dataset.index];
        const action = button.dataset.action;
        if (action === 'create') {
          const warning = row.matches?.length ? 'Đã có món tương tự. Chỉ tạo khi đây là món khác.\n\n' : '';
          if (!confirm(warning + 'Tạo “' + row.title + '” trong Kho Notion với trạng thái Còn hàng và để trống giá? Món có thể lên lccues.com theo cài đặt Web.')) return;
        }
        void load({action,dir:row.dir,revision:row.revision});
      };
    }

    async function load(body) {
      if (loading || (panel.hidden && !body)) return;
      clearTimeout(timer);
      loading = true;
      auto.disabled = refresh.disabled = list.inert = true;
      notice.classList.remove('stockWarn');
      notice.textContent = body?.action === 'create' ? 'Đang tạo trên Notion…' : 'Đang đối chiếu…';
      try {
        const data = await api('/api/stock/import',body ? 'POST' : 'GET',body,true);
        drawImport(data);
        if (body?.action === 'create' || body?.action === 'refresh') void open();
        if (data.busy && !panel.hidden) {
          timer = setTimeout(() => {
            if (!document.hidden && $('#stock').classList.contains('on')) void load();
          }, 4000);
        }
      } catch (error) {
        notice.classList.add('stockWarn');
        notice.textContent = body?.action === 'create'
          ? 'Chưa xác nhận tạo món. Đối chiếu lại trước khi thử tiếp. ' + error.message
          : 'Chưa cập nhật được. ' + error.message;
      } finally {
        loading = refresh.disabled = false;
      }
    }

    trigger.onclick = () => {
      panel.hidden = !panel.hidden;
      trigger.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) void load();
      else clearTimeout(timer);
    };
    refresh.onclick = () => load({action:'refresh'});
    auto.onchange = () => {
      const enabled = auto.checked;
      auto.checked = !enabled;
      if (enabled && !confirm('Tự tạo món mới từ các thư mục Kho có ảnh trên Drive? Radar để trống giá và chờ em duyệt nếu nghi trùng. Món có thể lên lccues.com theo cài đặt Web.')) return;
      void load({action:'toggle',enabled});
    };
    return () => load();
  }
  const refreshImport = mountDriveImport();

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
    void refreshImport();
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
