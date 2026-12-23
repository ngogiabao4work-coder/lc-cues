'use strict';

const buyerInbox = (() => {
  const list = $('#po_cust'), oldList = $('#po_oldRows'), clear = $('#po_custClear');
  let rows = [], selected = 0, opened = 0, editing = 0, activityRequest = 0;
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
    const status = answered ? 'Đã trả lời' : maybe ? 'Có thể là khách' : uncertain ? 'Chưa xác nhận gửi' : 'Chưa trả lời';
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
        ${c.wait ? `<small class="buyer-wait">${esc(c.wait)}</small>` : ''}
      </div>
      ${c.verified ? `<span class="buyer-status ${answered ? 'answered' : uncertain ? 'uncertain' : ''}">${status}</span>` : ''}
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
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    if (reveal && tab === 'post' && poSub === 'cust') current.scrollIntoView({block:'nearest'});
  }

  function render() {
    const before = rows, old = PO.unverifiedCustomers || [];
    const previousIndex = before.findIndex(c => c.id === selected);
    rows = PO.customers || [];
    const editor = list.querySelector('.buyer-edit');
    const refreshRows = (container, data) => syncRows(container, data, c => c.id,
      c => JSON.stringify([c, accName(c.acc)]), markup, 'buyer');
    refreshRows(list, rows);
    refreshRows(oldList, old);
    if (poCustMutating) $('#po_custCard').querySelectorAll('[data-drop]').forEach(ButtonUI.sync);
    $('#po_custN').textContent = PO.newBuyers ? PO.newBuyers + ' chưa trả lời' : '';
    $('#po_custKeys').hidden = !rows.length;
    $('#po_custEmpty').hidden = !!rows.length;
    $('#po_custEmpty').textContent = 'Chưa có câu hỏi mới.';
    $('#po_oldCustomers').hidden = !old.length;
    $('#po_oldSummary').textContent = `Câu hỏi cũ chưa xác minh (${old.length}${old.length === 60 ? '+' : ''})`;
    clear.disabled = !rows.length && !old.length;
    const fresh = rows.length && !before.some(c => c.id === rows[0].id) && rows[0].id > (before[0]?.id || 0);
    if (editing) {
      const current = rows.find(c => c.id === editing);
      if (!current || current.replied === 1 || current.replied === -1 && editor?.querySelector('textarea')) {
        closeEditor();
      } else if (editor && !editor.isConnected) node(editing).append(editor);
    }
    if (fresh && !editing) select(rows[0].id, before.length > 0);
    else if (!node(selected)) select(rows[Math.max(0, Math.min(previousIndex, rows.length - 1))]?.id);
    else node(selected).setAttribute('aria-current', 'true');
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
      if (!item || item.replied === 1 || tab !== 'post' || poSub !== 'cust') return;
    }
    editing = id;
    select(id);
    const panel = document.createElement('div');
    panel.className = 'buyer-edit';
    const uncertain = item.replied === -1;
    panel.innerHTML = uncertain
      ? `<p>Radar đã thử gửi. Kiểm tra trên Facebook trước khi xác nhận.</p>
         <button type="button" class="btn" data-open>Kiểm tra trên Facebook</button>`
      : `<textarea rows="2" maxlength="1500" placeholder="Soạn câu trả lời để dán trên Facebook…" aria-label="Soạn câu trả lời cho ${esc(item.author)}"></textarea>
         <button type="button" class="btn pri" data-copy>Sao chép và mở Facebook</button>`;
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
      if (await mutate('manual', {id,confirm:true})) drafts.delete(id);
    }
  }

  $('#po_custCard').addEventListener('click', e => {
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
    const through = Math.max(...[...rows,...(PO.unverifiedCustomers || [])].map(c => c.id));
    if (through > 0) return remove({through}).catch(() => {});
  });

  document.addEventListener('keydown', event => {
    if (tab !== 'post' || poSub !== 'cust' || !rows.length || event.defaultPrevented ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.repeat ||
        event.isComposing || document.querySelector('dialog[open], [popover]:popover-open')) return;
    if (editing && event.key === 'Escape') { event.preventDefault(); closeEditor(); return; }
    if (event.target.closest('input, textarea, select, [contenteditable], #po_activity')) return;
    const key = event.key.toLowerCase();
    if (!['arrowup','arrowdown','t','e','r'].includes(key)) return;
    event.preventDefault();
    if (poCustMutating) return;
    const index = rows.findIndex(c => c.id === selected);
    if (key === 'e') return node(selected)?.querySelector('[data-reply]')?.click();
    if (key === 'r') return node(selected)?.querySelector('[data-drop]')?.click();
    if (key !== 't' || opened === selected) {
      const next = rows[index + (key === 'arrowup' ? -1 : 1)];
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
