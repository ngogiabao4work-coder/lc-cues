'use strict';

window.stockPanel = (() => {
  const search = $('#stockFind'), group = $('#stockGroup'), filter = $('#stockFilter');
  const result = $('#stockRows'), status = $('#stockStatus');
  const states = {available:'Còn hàng', sold:'Đã bán', held:'Giữ cọc', returned:'Đã trả chủ', other:'Tạm dừng'};
  const pageSize = 24;
  let page = 0, request = 0, rows = [];

  function mountDriveSold(submit) {
    const panel = $('#stockSold'), auto = $('#stockSoldAuto'), list = $('#stockSoldList');
    const restore = $('#stockReturnAuto');
    const labels = {review:'Chờ duyệt', waiting:'Đang chờ', error:'Cần xử lý'};
    const saleDate = row => row.date.split('-').reverse().join('/');
    const itemLabel = item => [item.code && '#' + item.code, item.name].filter(Boolean).join(' · ');
    const send = body => submit(body, '/api/stock/sold');
    $('#stockSoldMissing').onclick = () => window.pwSaleOpen();
    auto.onchange = () => {
      const enabled = auto.checked;
      auto.checked = !enabled;
      if (enabled && !confirm('Bật tự ghi bán từ Drive? Radar sẽ ghi trạng thái và ngày bán trên Notion cho các lần chuyển mới từ Kho sang Đã Bán. Với thư mục dùng chung, em chọn mã trước khi ghi.')) return;
      if (!enabled && (restore.checked || list.childElementCount) && !confirm('Tắt cả ghi bán và trả kho, bỏ qua các lần chuyển đang chờ? Khi bật lại, Radar sẽ theo dõi các lần chuyển mới.')) return;
      void send({action:'enable', enabled});
    };
    restore.onchange = () => {
      const enabled = restore.checked;
      restore.checked = !enabled;
      const question = enabled
        ? 'Tự trả về Còn hàng khi chuyển từ Đã Bán về Kho? Web sẽ cập nhật theo lịch. Mã có giá chốt, khách, đơn hoặc dùng chung ảnh sẽ chờ em duyệt.'
        : 'Tắt tự trả kho và bỏ qua các yêu cầu trả kho đang chờ?';
      if (confirm(question)) void send({action:'enableReturn', enabled});
    };

    function renderReturn(row) {
      const review = row.kind === 'review';
      return `<article data-revision="${esc(row.revision)}">
        <div class="stockMain">
          <strong>Trả kho · ${esc(itemLabel(row.items[0]))}</strong>
          <small>${esc(row.dir)}</small>
          <div class="stockImportWhy"><b>${esc(labels[row.kind])}</b> · ${esc(row.reason)}</div>
        </div>
        <div class="stockActions">
          ${row.kind === 'waiting' ? '' : '<button type="button" class="btn" data-action="ignore">Giữ đã bán</button>'}
          ${row.orderId ? '<button type="button" class="btn pri" data-action="order">Xem đơn #' + esc(row.orderId) + '</button>' : ''}
          ${review && !row.blocked ? '<button type="button" class="btn pri" data-action="approve">Trả về Kho</button>' : ''}
          ${row.kind === 'error' ? '<button type="button" class="btn pri" data-action="retry">Thử lại</button>' : ''}
        </div>
      </article>`;
    }

    function decideReturn(row,action,button) {
      if (action === 'order') return window.saleRecord.view(row.orderId,button);
      const item = row.items[0];
      if (action === 'approve') {
        const date = row.clearDate ? 'Gỡ ngày bán Radar đã thêm nếu còn khớp.' : 'Giữ ngày bán đã nhập.';
        const local = row.local ? '\nLưu bản ghi bán cũ trên máy và loại lần bán này khỏi doanh thu hiện tại. Kiểm tra hoàn tiền trước khi duyệt.' : '';
        if (!confirm(`Trả ${itemLabel(item)} về Còn hàng trên Notion và cập nhật Web theo lịch?\n\n${date} Giữ giá chốt và liên kết khách trên Notion.${local}`)) return;
      }
      if (action === 'ignore' && !confirm(`Giữ trạng thái Đã bán cho ${itemLabel(item)} dù ảnh đã về Kho?`)) return;
      void send({action, direction:'return', dir:row.dir, revision:row.revision, itemId:item.id, confirm:action==='approve'});
    }

    function render(row) {
      if (row.direction === 'return') return renderReturn(row);
      const review = row.kind === 'review';
      const items = row.items.map((item, i) => {
        const name = esc(itemLabel(item));
        return review
          ? `<label><input type="checkbox" value="${i}"><span>${name}</span></label>`
          : `<div>${name}</div>`;
      }).join('');
      return `<article data-revision="${esc(row.revision)}">
        <div class="stockMain">
          <strong>${esc(row.dir)}</strong>
          <div class="stockImportWhy"><b>${esc(labels[row.kind])}</b> · Ngày bán ${esc(saleDate(row))}</div>
          <p class="mut">${esc(row.reason)}</p>
          ${review ? '<fieldset><legend>Chọn mã đã bán</legend>' + items + '</fieldset>' : items}
        </div>
        <div class="stockActions">
          ${row.kind === 'waiting' ? '' : '<button type="button" class="btn" data-action="ignore">Bỏ qua</button>'}
          ${review ? '<button type="button" class="btn pri" data-action="approve" disabled>Ghi đã bán</button>' : ''}
          ${row.kind === 'error' ? '<button type="button" class="btn pri" data-action="retry">Thử lại</button>' : ''}
        </div>
      </article>`;
    }

    list.onchange = event => {
      const article = event.target.closest('article');
      const count = article.querySelectorAll('input:checked').length;
      const button = article.querySelector('[data-action=approve]');
      button.disabled = count === 0;
      button.textContent = count ? `Ghi đã bán (${count})` : 'Ghi đã bán';
    };

    return sold => {
      panel.hidden = !sold;
      if (!sold) return 0;
      auto.checked = sold.enabled;
      restore.disabled = !sold.enabled;
      restore.checked = !!sold.returnEnabled;
      const count = sold.rows.filter(row => row.kind === 'review').length;
      $('#stockSoldNotice').textContent = sold.error || (count > 1 ? `${count} yêu cầu chờ duyệt` : '');
      $('#stockSoldNotice').classList.toggle('stockWarn', !!sold.error);
      // Chỉ giữ lựa chọn nếu lần chuyển và các mã vẫn khớp sau khi đối chiếu.
      syncRows(list, sold.rows, row => row.revision, row => JSON.stringify(row), render, 'revision');
      list.onclick = event => {
        const button = event.target.closest('button[data-action]');
        if (!button || button.disabled || panel.inert) return;
        const article = button.closest('article');
        const row = sold.rows.find(candidate => candidate.revision === article.dataset.revision);
        const action = button.dataset.action;
        if (row.direction === 'return') return decideReturn(row,action,button);
        const selected = Array.from(article.querySelectorAll('input:checked'), input => row.items[input.value]);
        if (action === 'approve') {
          const names = selected.map(itemLabel).join('\n');
          if (!selected.length || !confirm(`Ghi Đã bán trên Notion ngày ${saleDate(row)} cho ${selected.length} mã sau?\n\n${names}`)) return;
        }
        if (action === 'ignore' && !confirm(`Bỏ qua lần chuyển thư mục này?\n\n${row.dir}`)) return;
        const itemIds = action === 'approve' ? selected.map(item => item.id) : [];
        void send({action, dir:row.dir, revision:row.revision, itemIds});
      };
      return count;
    };
  }

  function mountDriveImport() {
    $('#stockReload').insertAdjacentHTML('afterend', `
      <button type="button" class="btn" id="stockImportBtn" aria-expanded="false" aria-controls="stockImport">Drive → Notion</button>`);
    search.closest('.stockToolbar').insertAdjacentHTML('afterend', `
      <div id="stockImport" role="region" aria-label="Đồng bộ Drive với Notion" hidden>
        <div class="row">
          <label><input type="checkbox" id="stockImportAuto" disabled> Tự tạo món từ ảnh Drive</label>
          <button type="button" class="btn" id="stockImportRefresh">Đối chiếu lại</button>
        </div>
        <p class="mut">Chỉ áp dụng cho hàng nhà trong Kho. Món nghi trùng chờ em duyệt. Món mới có thể lên lccues.com theo cài đặt Web.</p>
        <div id="stockSold" hidden>
          <div class="row">
            <label><input type="checkbox" id="stockSoldAuto"> Tự ghi trạng thái và ngày bán trên Notion</label>
            <button type="button" class="btn" id="stockSoldMissing">Bổ sung giá bán và thông tin khách</button>
          </div>
          <label><input type="checkbox" id="stockReturnAuto" disabled> Tự trả về Còn hàng khi chuyển từ Đã Bán về Kho</label>
          <p class="mut">Chuyển nguyên thư mục, giữ tên và loại. Mã dùng chung ảnh cần duyệt. Khi trả kho, Radar cũng hỏi trước nếu đã có giá chốt, khách hoặc đơn.</p>
          <div id="stockSoldNotice" role="status"></div>
          <div id="stockSoldList"></div>
        </div>
        <div id="stockImportNotice" role="status"></div>
        <div id="stockImportList"></div>
      </div>`);
    const panel = $('#stockImport'), trigger = $('#stockImportBtn'), auto = $('#stockImportAuto');
    const refresh = $('#stockImportRefresh'), notice = $('#stockImportNotice'), list = $('#stockImportList');
    const soldPanel = $('#stockSold'), drawSold = mountDriveSold(load);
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
      const reviews = drawSold(data.sold) + data.rows.filter(row => row.kind === 'review').length;
      trigger.textContent = 'Drive → Notion' + (reviews ? ` · ${reviews} cần duyệt` : '');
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
      const summary = data.sold?.rows.length ? '' : 'Đã đối chiếu xong các thư mục trong Kho.';
      notice.textContent = data.error || (data.busy ? 'Đang đồng bộ với Notion…'
        : active.length ? active.length + ' thư mục chưa nối' : summary);
      soldPanel.inert = false;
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

    async function load(body, endpoint = '/api/stock/import') {
      if (loading || (panel.hidden && !body)) return;
      clearTimeout(timer);
      loading = true;
      let focusAfter;
      auto.disabled = refresh.disabled = list.inert = soldPanel.inert = true;
      notice.classList.remove('stockWarn');
      notice.textContent = body?.action === 'create' ? 'Đang tạo trên Notion…' : 'Đang đối chiếu…';
      try {
        const data = await api(endpoint,body ? 'POST' : 'GET',body,true);
        drawImport(data);
        if (endpoint === '/api/stock/sold') {
          focusAfter = body.action === 'enable' ? $('#stockSoldAuto') : $('#stockSoldList input') || refresh;
          if (body.action === 'enableReturn') focusAfter = $('#stockReturnAuto');
        }
        if (['create','refresh','approve','retry'].includes(body?.action)) void open();
        if (data.busy && !panel.hidden) {
          timer = setTimeout(() => {
            if (!document.hidden && $('#stock').classList.contains('on')) void load();
          }, 4000);
        }
      } catch (error) {
        notice.classList.add('stockWarn');
        notice.textContent = body?.action === 'create'
          ? 'Chưa xác nhận tạo món. Đối chiếu lại trước khi thử tiếp. ' + error.message
          : 'Chưa xác nhận được kết quả. Bấm Đối chiếu lại trước khi thử tiếp. ' + error.message;
        focusAfter = refresh;
      } finally {
        loading = refresh.disabled = false;
        if (!panel.hidden && tab === 'stock') focusAfter?.focus();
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
  let lastSaleRevision;
  function saleStatus(summary) {
    if (!summary || summary.revision === lastSaleRevision) return;
    const badge = $('#stockSoldCount');
    badge.hidden = !summary.attention;
    badge.textContent = String(summary.attention);
    const changed = lastSaleRevision !== undefined;
    lastSaleRevision = summary.revision;
    if (changed && tab === 'stock' && !document.hidden) void open();
  }
  return {open,showOlder,saleStatus};
})();
