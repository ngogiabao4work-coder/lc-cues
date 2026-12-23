'use strict';

const buyerInbox = (() => {
  const card = $('#po_custCard'), list = $('#po_cust'), clear = $('#po_custClear'), all = $('#po_custAll');
  const FIRST = 5;   // số câu hiện sẵn trên Trang chủ
  let rows = [], shown = [], expanded = false, selected = 0, opened = 0, editing = 0, activityRequest = 0;
  const drafts = new Map();
  const node = id => list.querySelector(`[data-buyer="${id}"]`);
  const icon = name => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  function linkTo(link, commentId) {
    if (!/^https:\/\/(?:(?:www|web|m)\.)?facebook\.com\/groups\/[\w.-]+\/(?:posts|permalink)\/\d+\/?(?:[?#].*)?$/i.test(link || '')) return '';
    const url = new URL(link);
    if (/^\d+$/.test(commentId)) {
      url.search = '';
      url.hash = '';
      url.searchParams.set('comment_id', commentId);
    }
    return url.href;
  }

  /* Facebook chỉ cho biết "4 ngày", nên giờ khách hỏi là ước lượng. Câu app thấy gần như ngay thì ghi một giờ. */
  function whenText(c) {
    if (!c.seenAt) return '';
    if (!c.askedAt || c.seenAt - c.askedAt < 2 * 3600e3) return hm(c.seenAt);
    const day = c.seenAt - c.askedAt >= 86400e3;
    return 'Khách hỏi khoảng ' + (day ? new Date(c.askedAt).toLocaleDateString('vi-VN', {day:'2-digit', month:'2-digit'}) : hm(c.askedAt)) + ' · App thấy ' + hm(c.seenAt);
  }

  function markup(c) {
    const link = linkTo(c.link, c.facebookId);
    const answered = c.replied === 1;
    const uncertain = c.replied === -1;
    const maybe = c.buyer === 2;
    const mark = answered || !c.verified ? '' : uncertain ? 'Chưa xác nhận gửi' : maybe ? 'Có thể là khách' : '';
    const customer = c.verified && !maybe
      ? `<button type="button" class="buyer-name" data-customer="publication" data-source-id="${c.id}" aria-haspopup="dialog" title="Mở hồ sơ">${esc(c.author || 'Khách')}</button>`
      : `<b>${esc(c.author || 'Khách')}</b>`;
    const label = [c.title, c.groupName, c.acc && accName(c.acc), whenText(c)].filter(Boolean).join(' · ');
    const actions = c.verified && !answered
      ? `<button type="button" class="btn btn-sm" data-reply title="Trả lời trên Facebook và dừng lịch trả lời tự động của câu này">${uncertain ? 'Kiểm tra' : 'Trả lời'}</button>
        <button type="button" class="btn btn-sm" data-replied title="Em đã trả lời trên Facebook. Chỉ đánh dấu trong app, không gửi gì cho khách">Đã trả lời rồi</button>` : '';
    return `<div class="buyer-line" role="listitem" data-buyer="${c.id}">
      <div class="buyer-copy">
        <div>${customer} <span class="buyer-text">${esc(c.text)}</span></div>
        ${answered && c.replyText ? `<div class="buyer-sent">${icon('message-circle')} ${esc(c.replyText)}</div>` : ''}
        <small>${esc(label)}</small>
        ${mark || c.wait ? `<small class="buyer-wait">${mark ? `<i class="${uncertain ? 'uncertain' : ''}">${mark}</i> ` : ''}${esc(c.wait || '')}</small>` : ''}
      </div>
      <div class="buyer-actions">
        ${actions}
        ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="Mở bình luận trên Facebook" aria-label="Mở bình luận trên Facebook">${icon('external-link')}</a>` : ''}
        <button type="button" class="buyer-remove" data-drop data-task="poCustDismiss:${c.id}" aria-label="Xóa câu hỏi của ${esc(c.author)}" title="Xóa khỏi Radar">${icon('trash-2')}</button>
      </div>
    </div>`;
  }

  function select(id, reveal = false) {
    const current = node(id);
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    selected = current ? id : 0;
    opened = 0;
    $('#po_custKeys').hidden = !selected;
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    if (reveal && tab === 'home') current.scrollIntoView({block:'nearest'});
  }

  const sync = (container, data) => syncRows(container, data, c => c.id,
    c => c.id === editing ? 'editing' : JSON.stringify([c, accName(c.acc)]), markup, 'buyer');

  /* 5 câu mới nhất. Câu đang chọn hoặc đang soạn vẫn giữ chỗ khi có khách mới hỏi thêm. */
  function draw() {
    shown = rows.filter((c, i) => expanded || i < FIRST || c.id === editing || c.id === selected);
    sync(list, shown);
    all.hidden = rows.length <= FIRST;
    all.textContent = expanded ? 'Thu gọn' : `Xem hết ${rows.length} câu`;
    all.setAttribute('aria-expanded', String(expanded));
  }

  function render() {
    const before = shown.findIndex(c => c.id === selected), old = PO.unverifiedCustomers || [];
    const done = (PO.customers || []).filter(c => c.replied === 1);
    rows = (PO.customers || []).filter(c => c.replied !== 1);
    if (editing) {
      const current = rows.find(c => c.id === editing);
      if (!current || current.replied === -1 && node(editing)?.querySelector('textarea')) closeEditor();
    }
    draw();
    sync($('#po_doneRows'), done);
    sync($('#po_oldRows'), old);
    if (poCustMutating) card.querySelectorAll('[data-drop]').forEach(ButtonUI.sync);
    const count = $('#po_custN');
    count.hidden = !PO.newBuyers;
    count.textContent = PO.newBuyers || '';
    count.title = PO.newBuyers + ' câu chưa trả lời';
    const empty = $('#po_custEmpty');
    empty.hidden = !!rows.length;
    empty.innerHTML = icon('circle-check') + ' Đã trả lời hết khách.';
    $('#po_doneCustomers').hidden = !done.length;
    $('#po_doneSummary').textContent = `Đã trả lời gần đây (${done.length})`;
    $('#po_oldCustomers').hidden = !old.length;
    $('#po_oldSummary').textContent = `Câu hỏi cũ chưa xác minh (${old.length}${old.length === 60 ? '+' : ''})`;
    clear.hidden = !rows.length && !done.length && !old.length;
    if (!selected) return;
    if (node(selected)) node(selected).setAttribute('aria-current', 'true');
    else select(shown[Math.max(0, Math.min(before, shown.length - 1))]?.id);
  }

  async function mutate(action, data) {
    if (poCustMutating) return;
    poCustMutating = true;
    try {
      const result = await api('/api/post/cmt/' + action, 'POST', data);
      await loadPost();
      return result;
    } finally { poCustMutating = false; }
  }

  async function remove(data) {
    const result = await mutate('dismiss', data);
    if (!result?.removed) return;
    undoOffer(`Đã xóa ${result.removed} câu hỏi khỏi Radar`, [], async () => {
      await mutate('restore', {token:result.undo});
    });
    node(selected)?.scrollIntoView({block:'nearest'});
  }

  function closeEditor() {
    list.querySelector('.buyer-edit')?.remove();
    node(editing)?.querySelector('[data-reply]')?.focus({preventScroll:true});
    if (node(editing)) node(editing).renderStamp = '';   // vẽ lại dòng này ở lần cập nhật tới
    editing = 0;
  }

  async function openComment(id) {
    const link = node(id)?.querySelector('a[href]');
    if (!link) return flash('Chưa có đường dẫn bình luận.');
    opened = id;
    try { await api('/api/open','POST',{url:link.href},true); }
    catch { link.click(); }
  }

  async function edit(id) {
    if (editing === id) return closeEditor();
    let item = rows.find(c => c.id === id);
    if (!item || item.replied === 1 || poCustMutating) return;
    closeEditor();
    select(id);
    if (item.replied === 0) {
      if (!await mutate('manual', {id,confirm:false})) return;
      item = rows.find(c => c.id === id);
      if (!item || item.replied === 1 || tab !== 'home') return;
    }
    editing = id;
    node(id).renderStamp = 'editing';
    select(id);
    const panel = document.createElement('div');
    panel.className = 'buyer-edit';
    const uncertain = item.replied === -1;
    panel.innerHTML = uncertain
      ? `<p>Radar đã thử gửi. Kiểm tra trên Facebook trước khi xác nhận.</p>
         <button type="button" class="btn" data-open>Kiểm tra trên Facebook</button>`
      : `<textarea rows="2" maxlength="1500" placeholder="Soạn câu trả lời để dán trên Facebook…" aria-label="Soạn câu trả lời cho ${esc(item.author)}"></textarea>
         <button type="button" class="btn hm-primary" data-copy>Sao chép và mở Facebook</button>`;
    panel.insertAdjacentHTML('beforeend', `<button type="button" class="btn" data-replied>Đã gửi trên Facebook</button>
      <button type="button" class="btn" data-close>Đóng</button>`);
    node(id).append(panel);
    const input = panel.querySelector('textarea');
    if (input) {
      input.value = drafts.get(id) || '';
      const sync = () => {
        panel.querySelector('[data-copy]').disabled = !input.value.trim();
        if (input.value) drafts.set(id, input.value); else drafts.delete(id);
      };
      input.addEventListener('input', sync);
      sync();
      input.focus();
    } else panel.querySelector('[data-open]').focus();
  }

  async function act(button, id) {
    if (button.hasAttribute('data-drop')) return remove({id});
    if (button.hasAttribute('data-reply')) return edit(id);
    if (button.hasAttribute('data-close')) return closeEditor();
    if (button.hasAttribute('data-open')) return openComment(id);
    if (button.hasAttribute('data-copy')) {
      const input = node(id).querySelector('textarea');
      try { await navigator.clipboard.writeText(input.value.trim()); }
      catch { input.select(); return flash('Nhấn Ctrl+C để sao chép, rồi mở bình luận.', 3500); }
      flash('Đã sao chép. Dán và gửi trên Facebook.', 3500);
      return openComment(id);
    }
    if (button.hasAttribute('data-replied')) {
      const item = rows.find(c => c.id === id), draft = drafts.get(id);
      if (!await mutate('manual', {id,confirm:true})) return;
      drafts.delete(id);
      if (item?.replied === 0) undoOffer('Đã đánh dấu trả lời ' + (item.author || 'khách'), [], async () => {
        await mutate('manual', {id,undo:true});
        if (draft) drafts.set(id, draft);
      });
    }
  }

  all.onclick = () => {
    expanded = !expanded;
    if (!expanded && !editing) select(0);
    draw();
  };
  // Phím tắt chỉ dùng khi đang chọn một câu, để ↑ ↓ vẫn cuộn Trang chủ như thường.
  document.addEventListener('click', e => {
    if (selected && !editing && e.target.isConnected && !card.contains(e.target) && !e.target.closest('#undoBar, dialog')) select(0);
  });
  card.addEventListener('click', e => {
    const row = e.target.closest('[data-buyer]');
    if (!row) return;
    const id = Number(row.dataset.buyer);
    if (list.contains(row) && selected !== id) {
      closeEditor();
      select(id);
    }
    if (e.target.closest('a')) opened = id;
    const button = e.target.closest('button:not([data-customer])');
    if (button) ButtonUI.run(button, () => act(button, id)).catch(() => {});
  });

  clear.onclick = ButtonUI.action(() => {
    const through = Math.max(...[...PO.customers,...(PO.unverifiedCustomers || [])].map(c => c.id));
    if (through > 0) return remove({through}).catch(() => {});
  });

  document.addEventListener('keydown', event => {
    if (tab !== 'home' || !selected || !PO || event.defaultPrevented ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.repeat ||
        event.isComposing || document.querySelector('dialog[open], [popover]:popover-open')) return;
    if (editing && event.key === 'Escape') { event.preventDefault(); closeEditor(); return; }
    if (event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (!['arrowup','arrowdown','t','e','r'].includes(key)) return;
    event.preventDefault();
    if (poCustMutating) return;
    const index = shown.findIndex(c => c.id === selected);
    if (key === 'e') return node(selected)?.querySelector('[data-reply]')?.click();
    if (key === 'r') return node(selected)?.querySelector('[data-drop]')?.click();
    if (key !== 't' || opened === selected) {
      const next = shown[index + (key === 'arrowup' ? -1 : 1)];
      if (!next) return;
      closeEditor();
      select(next.id, true);
    }
    if (key === 't') openComment(selected);
  });

  async function activity() {
    const request = ++activityRequest, container = $('#po_my');
    const labels = {first:'Bình luận đầu', up:'Up bài', reply:'Trả lời'};
    try {
      const result = await api('/api/post/mycomments?days=7');
      if (request !== activityRequest) return;
      container.innerHTML = result.rows.map(c => {
        const link = linkTo(c.link, c.facebookCommentId);
        return `<div class="buyer-log">
          <small>${esc(hm(c.t))} · ${esc(labels[c.kind])}</small>
          <span>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(c.text)}</a>` : esc(c.text)}
            <small>${esc(c.title || c.groupName || '')}</small></span>
          <small>${c.facebookCommentId ? 'Đã gửi' : 'Chưa xác nhận'}</small>
        </div>`;
      }).join('') || '<p class="mut">Chưa có bình luận trong 7 ngày qua.</p>';
    } catch (e) { if (request === activityRequest) container.textContent = e.message; }
  }

  return {render,activity};
})();

function poMy() { return buyerInbox.activity(); }
function poCust() { buyerInbox.render(); }
