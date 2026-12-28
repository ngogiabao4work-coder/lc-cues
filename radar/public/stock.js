'use strict';

window.stockPanel = (() => {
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
        const local = row.local ? '\nLần bán này không còn tính vào doanh thu. Kiểm tra hoàn tiền trước khi duyệt.' : '';
        if (!confirm(`Trả ${itemLabel(item)} về Còn hàng trên Notion và cập nhật Web theo lịch?\n\nGiá bán, ngày bán và khách của lần bán này sẽ được gỡ khỏi Notion để lần bán sau không mang số cũ. Radar giữ bản ghi trên máy.${local}`)) return;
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
          ${review ? '<button type="button" class="btn pri" data-action="approve" disabled>Ghi trạng thái Đã bán</button>' : ''}
          ${row.kind === 'error' ? '<button type="button" class="btn pri" data-action="retry">Thử lại</button>' : ''}
        </div>
      </article>`;
    }

    list.onchange = event => {
      const article = event.target.closest('article');
      const count = article.querySelectorAll('input:checked').length;
      const button = article.querySelector('[data-action=approve]');
      button.disabled = count === 0;
      button.textContent = count ? `Ghi trạng thái Đã bán (${count})` : 'Ghi trạng thái Đã bán';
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

  const visible = () => tab === 'warehouse' && !$('#wh_folders').hidden;
  function mountDriveImport() {
    $('#driveControls').insertAdjacentHTML('beforeend', `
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
      window.dispatchEvent(new CustomEvent('foldersread',{detail:data}));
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
        if (data.busy && !panel.hidden) {
          timer = setTimeout(() => {
            if (!document.hidden && visible()) void load();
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
        if (!panel.hidden && visible()) focusAfter?.focus();
      }
    }

    function toggle(open) {
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      if (open) void load();
      else clearTimeout(timer);
    }
    trigger.onclick = () => toggle(panel.hidden);
    refresh.onclick = () => load({action:'refresh'});
    auto.onchange = () => {
      const enabled = auto.checked;
      auto.checked = !enabled;
      if (enabled && !confirm('Tự tạo món mới từ các thư mục Kho có ảnh trên Drive? Radar để trống giá và chờ em duyệt nếu nghi trùng. Món có thể lên lccues.com theo cài đặt Web.')) return;
      void load({action:'toggle',enabled});
    };
    return {refreshImport:() => load(), open:() => toggle(true)};
  }
  const {refreshImport,open} = mountDriveImport();

  let lastSaleRevision;
  function saleStatus(summary) {
    if (!summary || summary.revision === lastSaleRevision) return;
    const badge = $('#stockSoldCount');
    badge.hidden = !summary.attention;
    badge.textContent = String(summary.attention);
    const changed = lastSaleRevision !== undefined;
    lastSaleRevision = summary.revision;
    if (changed && visible() && !document.hidden) void refreshImport();
  }
  return {open,saleStatus};
})();
