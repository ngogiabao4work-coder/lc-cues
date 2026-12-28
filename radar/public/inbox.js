'use strict';

// Tab Khách: gom khách của các acc theo người, ai chờ lâu lên trước, làm tới lúc ghi bán.
window.inboxPanel = (() => {
  const root = $('#inbox'), home = $('#ib_home');
  const TABS = {can:'Cần đáp', ib:'Đã mời ib', hen:'Hẹn', xong:'Xong'};
  const SOURCE = {comment:'Bình luận', chat:'Chat', cho:'Tin chờ', zalo:'Zalo'};
  const BOXES = ['chat','cho','zalo'].map(id => ({id, name:SOURCE[id]}));
  const EMPTY = {
    can:'Không còn ai chờ đáp.', ib:'Không có ai đang chờ nhắn riêng.',
    hen:'Chưa hẹn ai.', xong:'Chưa có ai xong trong 7 ngày qua.'
  };
  const read = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch {} };

  root.innerHTML = `
    <div class="ib-accs" id="ib_accs" hidden></div>
    <div class="ib-notes">
      <p class="ib-hint" id="ib_hint" hidden><span id="ib_hintText"></span> <button type="button" class="btn btn-sm" id="ib_link">Nối Messenger</button></p>
      <p class="ib-web" id="ib_web" hidden></p>
    </div>
    <form class="ib-add" id="ib_add" autocomplete="off">
      <textarea id="ib_raw" rows="1" maxlength="4000" aria-label="Tin khách nhắn"
        placeholder="Khách nhắn riêng? Dán cả khối chữ vào đây (Ctrl+V) rồi Enter"></textarea>
      <div class="ib-add-opts">
        <input id="ib_name" maxlength="160" placeholder="Tên (không bắt buộc)" aria-label="Tên khách (không bắt buộc)">
        <div class="chips" id="ib_addAcc" role="group" aria-label="Acc nhận tin" data-keep-text></div>
        <div class="chips" id="ib_addBox" role="group" aria-label="Loại tin" data-keep-text></div>
        <button type="submit" class="btn pri" id="ib_addSave">Thêm khách nhắn</button>
      </div>
    </form>
    <div class="ib-bar">
      <div class="chips" id="ib_tabs" role="group" aria-label="Nhóm khách">${Object.entries(TABS).map(([id,name]) =>
        `<button type="button" data-view="${id}" aria-pressed="false">${name} <span class="n"></span></button>`).join('')}</div>
      <input type="search" id="ib_q" placeholder="Tìm khách ở mọi mục" title="Tìm theo tên, câu hỏi hoặc món" aria-label="Tìm khách ở mọi mục" maxlength="100">
      <select id="ib_acc" aria-label="Lọc theo acc"><option value="">Tất cả acc</option></select>
    </div>
    <div class="ib-error" id="ib_error" role="alert" hidden><span></span><button type="button" class="btn btn-sm" id="ib_retry">Thử lại</button></div>
    <div class="ib-list" id="ib_list" role="list"></div>
    <div class="ib-empty" id="ib_empty">Đang tải khách…</div>
    <div class="ib-foot">
      <small id="ib_more" hidden>Chỉ hiện 100 người đầu. Tìm tên để thấy người khác.</small>
      <button type="button" class="btn btn-sm" id="ib_skipped" hidden>Người đã bỏ qua</button>
      <button type="button" class="btn btn-sm" id="ib_clear" hidden>Cất hết</button>
    </div>
    <div popover id="ib_pop" class="ib-pop" role="dialog" aria-label="Thao tác với khách"></div>`;

  const at = id => document.getElementById('ib_' + id);
  const list = at('list'), pop = at('pop'), raw = at('raw');
  const narrow = matchMedia('(max-width: 800px)');
  const node = key => [...list.children].find(el => el.dataset.key === key);
  const person = key => data?.rows.find(p => p.key === key);
  const accName = id => data?.accs.find(a => a.id === id)?.name || id || '';

  let view = 'can', data = null, shownView = '', selected = '', request = 0, loading = false, summary = null, summaryError = '';
  let addAcc = read('lcr_inbox_acc'), addBox = read('lcr_inbox_box') || 'chat';
  const expanded = new Set(), drafts = new Map(), claimed = new Set();
  /* Câu đang soạn chỉ dùng cho đúng câu hỏi lúc soạn. Câu hỏi đó đã đáp rồi thì trở về câu gợi ý, hoàn tác thì có lại. */
  const draftKeys = p => [p.key, ...p.merged];
  function draftOf(p) {
    const d = draftKeys(p).map(k => drafts.get(k)).find(Boolean);
    return d && (!d.refs.length || waiting(p).some(e => d.refs.includes(e.ref))) ? d.text : p.draft || '';
  }
  function keepDraft(p, text) {
    const refs = new Set([...(drafts.get(p.key)?.refs || []), ...waiting(p).map(e => e.ref)]);
    drafts.set(p.key, {text, refs:[...refs]});
  }

  function when(t) {
    const d = new Date(t), now = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const gap = Math.round((day(d) - day(now)) / 864e5);
    const clock = d.toLocaleTimeString('vi-VN', {hour:'2-digit', minute:'2-digit'});
    const date = gap === 0 ? 'hôm nay' : gap === 1 ? 'mai' : gap === -1 ? 'hôm qua'
      : d.toLocaleDateString('vi-VN', {day:'2-digit', month:'2-digit'});
    return clock + ' ' + date;
  }
  // "5 giờ trước", tự đếm tiếp nhờ agoTick của app.
  const since = (t, pre = '', post = '') => Date.now() - t < 60e3 ? pre + 'vừa xong'
    : `<span data-ago="${+t}" data-pre="${pre}" data-post="${post}">${pre}${ago(t)}${post}</span>`;

  function fbLink(link) {
    return /^https:\/\/(?:(?:www|web|m)\.)?facebook\.com\//i.test(link || '') && !/facebook\.com\/messages\//i.test(link) ? link : '';
  }
  const waiting = p => p.events.filter(e => e.state === 'open' || e.state === 'unsure');
  const lead = p => waiting(p)[0] || p.events[0];
  // Câu mới nhất cần đáp đến từ Messenger thì mở thẳng cuộc chat đó.
  const chatOf = p => p.chat && lead(p)?.source !== 'comment' ? p.chat : '';
  // Người lạ nhắn, chưa biết hỏi món nào: nút Bỏ qua ra ngoài, Ghi bán nằm trong Thêm.
  const skippable = p => p.status === 'can' && !!p.chat && !p.item && !commentOf(p);
  const READING = {ok:'đang đọc', trong:'đang đọc, chưa có tin', khongthay:'chưa thấy danh sách', ngu:'tab đang ngủ', chuamo:'chưa mở tab', mat:'mất kết nối'};
  const reading = m => !!m && [m.chat, m.cho].every(s => s === 'ok' || s === 'trong');
  const commentOf = p => [...waiting(p), ...p.events].find(e => e.source === 'comment' && fbLink(e.link));

  function nameMarkup(p) {
    const e = !p.maybe && p.events.find(x => x.source === 'comment' && x.state !== 'unsure' && /^pcmt:\d+$/.test(x.ref));
    return e
      ? `<button type="button" class="ib-name" data-customer="publication" data-source-id="${esc(e.ref.slice(5))}" aria-haspopup="dialog" title="Mở hồ sơ khách">${esc(p.name)}</button>`
      : `<b class="ib-name">${esc(p.name)}</b>`;
  }
  function itemMarkup(item) {
    if (!item) return '';
    const stock = item.stock === 'con' ? '<span class="ib-con">Còn</span>' : item.stock === 'het' ? '<span class="ib-het">Hết</span>' : '';
    return `<span class="ib-item"><button type="button" class="ib-itemName" data-act="open" title="Mở hồ sơ món">${esc(item.name)}</button> ${stock}${item.price ? ' <b>' + esc(saleInput.formatPrice(item.price)) + '</b>' : ''}</span>`;
  }
  function timeMarkup(p) {
    if (p.status === 'can') return p.due ? '<span class="ib-due">Đến giờ hẹn</span>'
      : p.waitSince ? `<span class="ib-wait">${Date.now() - p.waitSince < 60e3 ? 'mới hỏi' : since(p.waitSince, 'chờ ')}</span>` : '';
    if (p.status === 'hen') return `<span class="ib-wait">Hẹn ${esc(when(p.nextAt))}</span>`;
    const e = lead(p);
    return e ? `<span class="ib-ago">${since(e.at, 'hỏi ', ' trước')}</span>` : '';
  }
  function copyLabel(p) {
    if (chatOf(p)) return draftOf(p) ? 'Chép câu & mở chat' : 'Mở chat';
    const comment = commentOf(p);
    if (comment?.state === 'unsure') return 'Kiểm tra trên Facebook';
    const text = draftOf(p);
    if (comment) return text ? 'Chép câu & mở' : 'Mở bình luận';
    return text ? 'Chép câu' : '';
  }
  function actions(p) {
    // data-task giữ trạng thái đang chạy khi dòng được vẽ lại, không bấm lặp được.
    const button = (act, label, extra = '', cls = '') => `<button type="button" class="btn btn-sm${cls}" data-act="${act}" data-task="ib:${act}:${esc(p.key)}" ${extra}>${label}</button>`;
    const copy = p.status === 'xong' ? '' : copyLabel(p);
    // ib-more: chỉ hiện ở khách đang chọn, đang rê chuột; trên điện thoại là khi mở dòng.
    return (p.status === 'xong' ? '' : button('snooze', svgIco('clock') + 'Hẹn', 'aria-haspopup="dialog"', ' ib-more')) +
      (skippable(p) ? '' : button('sell', svgIco('tag') + 'Ghi bán', '', ' ib-more')) +
      (copy ? button('copy', svgIco(chatOf(p) || commentOf(p) ? 'external-link' : 'copy') + copy, 'data-copy-btn') : '') +
      (waiting(p).length || p.due ? button('answered', svgIco('check') + 'Đã đáp', 'title="Em đã trả lời khách. Chỉ đánh dấu trong app (phím D)"') : '') +
      (skippable(p) ? button('skip', svgIco('ban') + 'Bỏ qua', 'title="Không phải khách. Tin sau của người này cũng không hiện"') : '') +
      button('menu', 'Thêm ' + svgIco('chevron-down'), 'aria-haspopup="dialog"');
  }
  function eventMarkup(e) {
    const link = fbLink(e.link);
    const state = e.state === 'unsure' ? 'Chưa xác nhận gửi' : e.state === 'answered' ? 'Đã đáp' : e.state === 'closed' ? 'Đã cất' : '';
    return `<li>
      <span class="ib-event-text">${esc(e.text)}</span>
      <small>${esc([SOURCE[e.source], accName(e.acc), e.group, (e.approx ? 'khoảng ' : '') + when(e.at), state].filter(Boolean).join(' · '))}${link
        ? ` · <a href="${esc(link)}" target="_blank" rel="noopener noreferrer" data-event-link>Mở bình luận ${svgIco('external-link')}</a>` : ''}</small>
      ${e.reply ? `<span class="ib-reply">${svgIco('message-circle')} ${esc(e.reply)}</span>` : ''}
    </li>`;
  }
  function detail(p) {
    const why = waiting(p).find(e => e.wait)?.wait;
    const answerable = p.status !== 'xong' && commentOf(p)?.state !== 'unsure';
    return `<div class="ib-detail">
      ${answerable ? `<label>Câu trả lời để chép<textarea rows="2" maxlength="1500" data-draft placeholder="Soạn câu trả lời…">${esc(draftOf(p))}</textarea></label>` : ''}
      ${why ? `<p>${esc(why)}</p>` : ''}
      ${p.note ? `<p class="ib-note">Ghi chú: ${esc(p.note)}</p>` : ''}
      <ul>${p.events.map(eventMarkup).join('')}</ul>
    </div>`;
  }
  function markup(p) {
    const e = lead(p), open = expanded.has(p.key);
    const meta = [p.accs.map(accName).join(', '), p.channels.map(c => SOURCE[c]).join(', ')].filter(Boolean).join(' · ');
    const marks = (data.q ? `<i class="ib-mark">${TABS[p.status]}</i>` : '') + (p.maybe ? '<i class="ib-mark">Có thể là khách</i>' : '') +
      (waiting(p).some(x => x.state === 'unsure') ? '<i class="ib-mark ib-unsure">Chưa xác nhận gửi</i>' : '');
    const info = itemMarkup(p.item) +
      (p.status !== 'hen' && p.nextAt > Date.now() ? `<span>Hẹn ${esc(when(p.nextAt))}</span>` : '') +
      ((p.status === 'hen' || p.due) && p.note ? `<span>${esc(p.note)}</span>` : '') +
      p.suggest.map(s => `<span class="ib-suggest" data-other="${esc(s.key)}" title="${esc(s.why || '')}"><span>Có thể là <b>${esc(s.name)}</b>${open && s.why ? ' · ' + esc(s.why) : ''}</span>
        <button type="button" class="btn btn-sm ib-more" data-act="merge" data-task="ib:merge:${esc(p.key)}">Gộp</button>
        <button type="button" class="btn btn-sm ib-more" data-act="different" data-task="ib:merge:${esc(p.key)}">Không phải</button></span>`).join('');
    return `<div class="ib-row" role="listitem" data-key="${esc(p.key)}">
      <div class="ib-main">
        <div class="ib-who">${nameMarkup(p)} ${timeMarkup(p)}<span class="ib-meta">${esc(meta)}</span>${marks}</div>
        <button type="button" class="ib-text" data-act="toggle" aria-expanded="${open}" title="${open ? 'Thu gọn' : 'Xem thêm (Enter)'}">
          <span>${esc(e?.text || '')}</span>${p.events.length > 1 ? `<small>+${p.events.length - 1} câu</small>` : ''}${svgIco('chevron-down')}</button>
        ${info ? `<div class="ib-info">${info}</div>` : ''}
      </div>
      <div class="ib-actions">${actions(p)}</div>
      ${open ? detail(p) : ''}
    </div>`;
  }

  function select(key, reveal = false) {
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const el = node(key);
    selected = el ? key : '';
    if (!el) return;
    el.setAttribute('aria-current', 'true');
    if (reveal) el.scrollIntoView({block:'nearest'});
  }

  /* Khách đang được soạn câu trả lời mà rời mục (đã đáp chỗ khác, có tin mới) thì giữ nguyên dòng tới khi gõ xong,
     không thì chữ gõ tiếp rơi ra ngoài và thành phím tắt trên khách khác. */
  let drawn = [], away = '';
  function holdTyping(rows, switched) {
    const box = !switched && document.activeElement?.matches('#ib_list [data-draft]') && document.activeElement;
    const key = box && box.closest('[data-key]').dataset.key, before = key && drawn.find(p => p.key === key), now = key && rows.find(p => p.key === key);
    if (before && !now) {
      rows.splice([...list.children].findIndex(el => el.dataset.key === key), 0, before);
      if (away !== key) flash(`${before.name} vừa rời mục này. Chữ em đang gõ vẫn còn.`, 5000);
      away = key;
    } else {
      if (key !== away || now) away = '';
      const news = now && waiting(now)[0];
      if (before && news && !before.events.some(e => e.ref === news.ref)) flash(`${now.name} vừa nhắn thêm: ${news.text.slice(0, 120)}`, 6000);
    }
    drawn = rows;
  }

  /* Vẽ lại mà không đụng ô đang gõ, chỗ con trỏ và vị trí cuộn. */
  function drawRows() {
    const rows = data.rows, shown = data.q ? 'tim' : view, switched = shownView !== shown;
    holdTyping(rows, switched);
    const focus = list.contains(document.activeElement) ? document.activeElement : null;
    const focusRow = focus?.closest('[data-key]');
    const mark = focus && {key:focusRow.dataset.key, act:focus.dataset.act, draft:focus.hasAttribute('data-draft'),
      start:focus.selectionStart, end:focus.selectionEnd};
    // Giữ yên dòng đang gõ; không gõ thì giữ dòng đầu tiên còn nhìn thấy.
    const anchor = !switched && (focusRow || window.scrollY > 0 && [...list.children].find(el => el.getBoundingClientRect().bottom > 80));
    const anchorTop = anchor && anchor.getBoundingClientRect().top;
    const before = switched ? 0 : [...list.children].findIndex(el => el.dataset.key === selected);
    if (switched) list.replaceChildren();
    shownView = shown;
    syncRows(list, rows, p => p.key, p => mark?.draft && mark.key === p.key ? focusRow.renderStamp
      : JSON.stringify([!!data.q, p, expanded.has(p.key), p.accs.map(accName), Math.floor(Date.now() / 864e5)]), markup, 'key');
    if (focus && document.activeElement !== focus) {
      const row = node(mark.key);
      const target = focus.isConnected ? focus : row?.querySelector(mark.draft ? '[data-draft]' : `[data-act="${mark.act}"]`);
      target?.focus({preventScroll:true});
      if (mark.draft && target) target.setSelectionRange(mark.start, mark.end);
    }
    list.querySelectorAll('[data-task]').forEach(ButtonUI.sync);
    if (anchor?.isConnected) window.scrollBy({top:anchor.getBoundingClientRect().top - anchorTop, behavior:'instant'});
    select(node(selected) ? selected : rows[Math.max(0, Math.min(before, rows.length - 1))]?.key);
  }

  function drawAccs() {
    const accs = data.accs;
    at('accs').hidden = at('hint').hidden = !accs.length;
    const unread = accs.filter(a => !reading(a.mess));
    at('hintText').textContent = !unread.length ? 'Tin mới của cả các acc tự vào danh sách. Radar chỉ thấy câu cuối của mỗi cuộc chat.'
      : 'Acc nào Radar chưa tự đọc thì xem cả Tin nhắn chờ rồi bấm Đã xem tin.';
    setH('#ib_accs', accs.map(a => {
      const m = a.mess, on = reading(m);
      return `<div class="ib-account${!on && (a.ib || m) || m?.twice || m?.old ? ' need' : ''}" data-acc-id="${esc(a.id)}">
      <div><b>${esc(a.name)}</b> <span>${a.ib ? a.ib + ' đã mời ib' : ''}</span>
        ${m ? `<small>Tin nhắn: ${READING[m.chat]}</small><small>Tin chờ: ${READING[m.cho]}</small>${m.twice ? '<small>Hai trình duyệt cùng chọn nick này, chọn lại trong tiện ích</small>' : ''}${m.old ? '<small>Tiện ích bản cũ, vào chrome://extensions bấm nút tải lại ở LC Radar</small>' : ''}`
          : `<small>${a.checkedAt ? since(a.checkedAt, 'xem tin lần cuối ', ' trước') : 'chưa bấm xem tin lần nào'}</small>`}</div>
      ${on ? '' : `<button type="button" class="btn btn-sm" data-check="${esc(a.id)}" title="Bấm sau khi đã xem tin nhắn và tin nhắn chờ của ${esc(a.name)}">Đã xem tin</button>`}
    </div>`;
    }).join(''));
    at('skipped').hidden = !data.skipped;
    const filter = at('acc'), value = filter.value;
    setH('#ib_acc', '<option value="">Tất cả acc</option>' + accs.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join(''));
    filter.value = value;
    if (!accs.some(a => a.id === addAcc)) addAcc = accs[0]?.id || '';
    drawAddChips();
  }
  function drawAddChips() {
    accChips('#ib_addAcc', data?.accs || [], addAcc, id => { addAcc = id; save('lcr_inbox_acc', id); raw.focus(); });
    accChips('#ib_addBox', BOXES, addBox, id => { addBox = id; save('lcr_inbox_box', id); raw.focus(); });
  }

  function drawTabs() {
    const searching = !!at('q').value.trim();
    for (const b of at('tabs').children) {
      const on = !searching && b.dataset.view === view, count = data ? String(data.tabs[b.dataset.view]) : '';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      const n = b.querySelector('.n');
      if (n.textContent !== count) n.textContent = count;
    }
  }

  function render(error = '') {
    drawTabs();
    at('error').hidden = !error;
    at('error').firstElementChild.textContent = error ? 'Chưa tải được danh sách khách. ' + error : '';
    if (!data) { at('empty').hidden = !!error; return; }
    drawAccs();
    const web = at('web');
    web.hidden = !data.web;
    setH('#ib_web', data.web ? `<span>${data.web} yêu cầu từ website đang chờ.</span> <button type="button" class="btn btn-sm" data-web-inbox>Mở hộp thư web</button>` : '');
    list.hidden = data.view !== view;
    if (list.hidden) { at('empty').hidden = !!error; return; }
    drawRows();
    const filtered = data.q || data.acc, empty = at('empty');
    empty.hidden = !!data.rows.length;
    const ib = data.tabs.ib;
    setH('#ib_empty', filtered ? '<p>Không thấy khách nào khớp.</p><button type="button" class="btn btn-sm" data-reset>Bỏ lọc</button>'
      : `<p>${svgIco('circle-check')} ${EMPTY[view]}</p>` + (view === 'can'
        ? `<p>${ib ? ib + ' người đã mời ib, mở Messenger xem cả tin chờ. ' : ''}Khách nhắn riêng thì dán vào ô phía trên.</p>` : ''));
    at('more').hidden = !data.more;
    const clear = at('clear');
    clear.hidden = !(view === 'ib' || view === 'xong') || !data.rows.length || !!filtered;
  }

  function paintSummary() {
    const can = summary?.can || 0;
    navBadge($('#poCnt'), can, 'khách cần đáp');
    home.hidden = false;
    const oldest = summary?.oldest;
    setH('#ib_home', !summary ? (summaryError ? '<span>Chưa đọc được danh sách khách.</span><button type="button" data-ib-go>Mở tab Khách</button>' : '')
      : `<b>${can ? can + ' khách cần đáp' : 'Không ai chờ đáp'}</b><span>${oldest
          ? `Chờ lâu nhất: ${esc(oldest.name)}${oldest.waitSince ? ' · ' + since(oldest.waitSince) : ''}`
          : summary.ib ? summary.ib + ' người đã mời ib' : ''}</span>
        <button type="button" class="${can ? 'hm-primary' : ''}" data-ib-go>Mở tab Khách</button>`);
    home.hidden = !summary && !summaryError;
  }
  function summarize(result) {
    summary = result.summary;
    summaryError = '';
    paintSummary();
  }
  async function badge() {
    try { summarize(await api('/api/inbox?tab=can&q=&acc=', 'GET', null, true)); }
    catch (e) { summaryError = e.message; paintSummary(); }
  }

  async function load() {
    const id = ++request, asked = view, q = at('q').value.trim(), acc = at('acc').value;
    loading = true;
    try {
      const result = await api(`/api/inbox?tab=${asked}&q=${encodeURIComponent(q)}&acc=${encodeURIComponent(acc)}`, 'GET', null, true);
      if (id !== request) return;
      data = {...result, view:asked, q, acc};
      render();
      summarize(result);
    } catch (e) { if (id === request) render(e.message); }
    finally { if (id === request) loading = false; }
  }

  async function change(body, message) {
    let result;
    // Kèm lúc danh sách này được tải, để câu tới sau (chưa kịp hiện) không bị đánh dấu theo.
    const send = ['answered','close','snooze'].includes(body.action) && data ? {...body, seen:data.now} : body;
    try { result = await api('/api/inbox', 'POST', send); }
    catch (e) { await load(); throw e; }
    await load();
    if (result.undo && message) undoOffer(message, [], async () => {
      await api('/api/inbox', 'POST', {action:'undo', token:result.undo}, true);
      await load();
    });
    return result;
  }

  /* Em tự trả lời thì app không được trả lời thêm lần nữa: nhận câu đó trước khi chép hay soạn. */
  async function claim(p) {
    for (const e of p.events) {
      if (e.source !== 'comment' || e.state !== 'open' || !/^pcmt:\d+$/.test(e.ref) || claimed.has(e.ref)) continue;
      try { await api('/api/post/cmt/manual', 'POST', {id:Number(e.ref.slice(5)), confirm:false}, true); }
      catch {
        flash('Câu này vừa thay đổi. Kiểm tra trên Facebook trước khi trả lời.', 5000, true);
        await load();
        return false;
      }
      claimed.add(e.ref);
    }
    return true;
  }

  async function openLink(link) {
    try { await api('/api/open', 'POST', {url:link}, true); }
    catch { window.open(link, '_blank', 'noopener'); }
  }
  // Phím T: bình luận mở ở cửa sổ xem bài, khách nhắn riêng thì mở trang cá nhân.
  async function openFacebook(p) {
    if (chatOf(p)) return openChat(p).catch(() => {});   // api() đã báo lỗi
    const comment = commentOf(p);
    if (comment) return openLink(fbLink(comment.link));
    if (/^https:\/\//i.test(p.url || '') && !/\/messages\//i.test(p.url)) return void window.open(p.url, '_blank', 'noopener,noreferrer');
    flash('Khách này chưa có đường dẫn Facebook.', 2500);
  }

  const openChat = p => api('/api/mess/open', 'POST', {key:chatOf(p)});

  function expand(key, open = !expanded.has(key)) {
    if (open) expanded.add(key); else expanded.delete(key);
    drawRows();
  }
  function editDraft(key) {
    select(key);
    expand(key, true);
    const input = node(key)?.querySelector('[data-draft]');
    if (!input) return;
    input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollIntoView({block:'nearest'});
  }

  async function copy(p) {
    const chat = chatOf(p), comment = !chat && commentOf(p);
    if (comment?.state === 'unsure') return openLink(fbLink(comment.link));
    if (!await claim(p)) return;
    const text = draftOf(p).trim();
    if (text) {
      try { await navigator.clipboard.writeText(text); }
      catch {
        editDraft(p.key);
        node(p.key)?.querySelector('[data-draft]')?.select();
        return flash('Nhấn Ctrl+C để chép, rồi mở bình luận.', 3500);
      }
    }
    if (chat) {
      await openChat(p);
      return flash((text ? 'Đã chép câu. Dán vào khung chat vừa mở' : 'Đang mở khung chat') + (waiting(p).some(e => e.source === 'comment')
        ? '. Câu hỏi dưới bài vẫn chờ, trả lời xong thì bấm Đã đáp.' : text ? ', gửi xong Radar tự ghi Đã đáp.' : '.'), 4500);
    }
    if (comment) await openLink(fbLink(comment.link));
    flash(text ? 'Đã chép câu. Gửi xong thì bấm Đã đáp.' : 'Gửi xong thì bấm Đã đáp.', 3500);
  }

  /* Một ô nổi dùng chung, nằm ngoài danh sách nên tự làm mới không đóng mất. */
  function place(anchor) {
    if (!anchor.isConnected && pop.style.top) return;
    // Phím H trên màn hẹp: nút Hẹn đang ẩn thì đặt ô theo dòng khách.
    const r = (anchor.getClientRects().length ? anchor : anchor.closest('.ib-row') || anchor).getBoundingClientRect(), width = pop.offsetWidth, height = pop.offsetHeight;
    const left = r.right - width < root.getBoundingClientRect().left ? r.left : r.right - width;   // không đè lên menu bên trái
    pop.style.left = Math.max(8, Math.min(innerWidth - width - 8, left)) + 'px';
    pop.style.top = Math.max(8, r.bottom + height + 8 > innerHeight ? Math.min(r.top - height - 4, innerHeight - height - 8) : r.bottom + 4) + 'px';
  }
  function popup(anchor, html) {
    if (pop.matches(':popover-open')) pop.hidePopover();
    pop.innerHTML = html;
    pop.onclick = pop.onkeydown = pop.oninput = null;
    pop.showPopover();
    place(anchor);
  }
  const closePop = () => { if (pop.matches(':popover-open')) pop.hidePopover(); };
  const run = (button, task) => ButtonUI.run(button, task).catch(() => {});

  function menu(p, anchor) {
    const item = (act, icon, label) => `<button type="button" class="btn btn-sm" data-do="${act}">${svgIco(icon)}${label}</button>`;
    popup(anchor, `<div class="ib-menu">${skippable(p) ? item('sell', 'tag', 'Ghi bán') : ''}${item('close', 'package', 'Cất')}${skippable(p) ? '' : item('notbuyer', 'ban', 'Bỏ qua, không phải khách')}${item('item', 'arrow-left-right', 'Đổi món')}${
      p.nextAt ? item('unsnooze', 'x', 'Bỏ hẹn') : ''}${p.merged.length ? item('split', 'list-tree', 'Tách ra') : ''}</div>`);
    pop.querySelector('button').focus();
    pop.onclick = e => {
      let b = e.target.closest('[data-do]');
      if (!b) return;
      const act = b.dataset.do;
      const fresh = node(p.key)?.querySelector('[data-act="menu"]') || anchor;   // danh sách có thể vừa vẽ lại
      if (act === 'item' || act === 'sell') return void picker(p, fresh, act);
      closePop();
      b = fresh;
      if (act === 'close') run(b, () => change({action:'close', key:p.key}, 'Đã cất ' + p.name));
      if (act === 'notbuyer') run(b, () => change({action:'notbuyer', key:p.key}, 'Đã bỏ qua ' + p.name));
      if (act === 'unsnooze') run(b, () => change({action:'snooze', key:p.key, at:0, note:p.note || ''}, 'Đã bỏ hẹn ' + p.name));
      if (act === 'split') run(b, () => change({action:'split', key:p.key}, 'Đã tách ' + p.name));
    };
  }

  function quickTimes() {
    const now = new Date(), day = (add, hour) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + add, hour).getTime();
    const later = now.getHours() < 20 ? ['Tối nay 20:00', day(0, 20)] : ['Tối mai 20:00', day(1, 20)];
    // Thức khuya quá nửa đêm thì "sáng mai" là sáng sắp tới.
    const morning = now.getHours() < 5 ? ['Sáng nay 9:00', day(0, 9)] : ['Sáng mai 9:00', day(1, 9)];
    const h = now.getHours(), two = h >= 8 && h < 23 ? now.getTime() + 2 * 864e5 : day(2, 9);
    return [later, morning, ['2 ngày nữa', two]];
  }
  function snooze(p, anchor) {
    // Lưu riêng ghi chú phải gửi lại giờ hẹn. Khách đã nhắn tiếp hoặc đã đến giờ thì gửi lại sẽ làm đổi mục, nên không cho.
    const keep = p.status === 'hen' ? p.nextAt : p.nextAt ? null : 0;
    popup(anchor, `<form class="ib-snooze">
      <b>Hẹn ${esc(p.name)}</b>
      <input name="note" maxlength="300" placeholder="Ghi chú (không bắt buộc)" aria-label="Ghi chú hẹn" value="${esc(p.note || '')}">
      <div class="ib-quick">${quickTimes().map(([label, t]) => `<button type="button" class="btn btn-sm" data-at="${t}">${label}</button>`).join('')}</div>
      <div class="ib-custom"><input type="datetime-local" name="at" aria-label="Giờ khác"><button type="submit" class="btn btn-sm">Đặt giờ này</button></div>
      ${keep === null ? '' : '<button type="button" class="btn btn-sm" data-note>Chỉ lưu ghi chú</button>'}
    </form>`);
    const form = pop.querySelector('form');
    const put = time => {
      const note = form.note.value.trim();
      closePop();
      run(node(p.key)?.querySelector('[data-act="snooze"]') || anchor, () => change({action:'snooze', key:p.key, at:time, note}, `Đã hẹn ${p.name} · ${when(time)}`));
    };
    pop.onclick = e => {
      const b = e.target.closest('[data-at]');
      if (b) return put(Number(b.dataset.at));
      if (!e.target.closest('[data-note]')) return;
      const note = form.note.value.trim();
      closePop();
      run(node(p.key)?.querySelector('[data-act="snooze"]') || anchor, () => change({action:'snooze', key:p.key, at:keep, note}, 'Đã lưu ghi chú của ' + p.name));
    };
    form.onsubmit = e => {
      e.preventDefault();
      const time = new Date(form.at.value).getTime();
      if (!(time > Date.now())) { flash('Chọn giờ sau lúc này.', 3000, true); return form.at.focus(); }
      put(time);
    };
    pop.querySelector('[data-at]').focus();
  }

  async function sell(p, itemId, button) {
    const result = await change({action:'sell', key:p.key, itemId}, '');
    undoDrop();   // ghi bán không hoàn tác được, đừng để thanh của thao tác trước
    await saleRecord.open(result.itemId, {leadId:result.leadId, trigger:button, contact:p.url, saved:() => load()});
  }
  async function picker(p, anchor, mode) {
    popup(anchor, `<div class="ib-picker"><b>${mode === 'sell' ? 'Ghi bán món nào?' : 'Đổi món khách hỏi'}</b>
      <input type="search" placeholder="Tìm mã hoặc tên" aria-label="Tìm món trong kho">
      <div class="ib-items" role="group" aria-label="Món trong kho"><small>Đang đọc kho…</small></div></div>`);
    const input = pop.querySelector('input'), box = pop.querySelector('.ib-items');
    input.focus();
    let items;
    try { items = (await api('/api/post/state', 'GET', null, true)).items || []; }
    catch { if (box.isConnected) box.innerHTML = '<small>Chưa đọc được kho. Đóng rồi thử lại.</small>'; return; }
    if (!box.isConnected) return;
    for (const i of items) i.code = i.stt ? String(i.stt).padStart(3, '0') : '';
    const draw = () => {
      const found = items.filter(itemMatch(input.value));
      box.innerHTML = found.slice(0, 30).map(i => `<button type="button" data-item="${esc(i.id)}"><span>${i.code ? `<b>#${esc(i.code)}</b> ` : ''}${esc(i.name)}</span><small>${esc([i.status, i.price ? saleInput.formatPrice(i.price) : ''].filter(Boolean).join(' · '))}</small></button>`).join('')
        || '<small>Không thấy món nào.</small>';
    };
    draw();
    place(anchor);
    const choose = button => {
      const itemId = button.dataset.item;
      closePop();
      const trigger = node(p.key)?.querySelector('[data-act="sell"]') || anchor;
      run(trigger, () => mode === 'sell' ? sell(p, itemId, trigger)
        : change({action:'item', key:p.key, itemId}, 'Đã đổi món của ' + p.name));
    };
    pop.oninput = draw;
    pop.onclick = e => { const b = e.target.closest('[data-item]'); if (b) choose(b); };
    pop.onkeydown = e => {
      if (e.key !== 'Enter' || e.isComposing || e.target !== input) return;
      e.preventDefault();
      const first = box.querySelector('[data-item]');
      if (first) choose(first);
    };
  }

  async function connect(anchor) {
    const {dir} = await api('/api/mess/folder');
    popup(anchor, `<div class="ib-connect"><b>Nối Messenger vào Radar</b>
      <p>Làm một lần cho mỗi nick.</p>
      <ol><li>Mở Chrome đang đăng nhập nick đó. Mỗi nick một hồ sơ Chrome riêng, thêm hồ sơ ở ảnh tròn góc trên bên phải. Không dùng cửa sổ Radar đang đăng bài.</li>
        <li>Gõ <code>chrome://extensions</code> vào thanh địa chỉ (Edge: <code>edge://extensions</code>), bật <b>Chế độ dành cho nhà phát triển</b>.</li>
        <li>Bấm <b>Tải tiện ích đã giải nén</b>, dán đường dẫn này rồi chọn thư mục:<br><code>${esc(dir)}</code> <button type="button" class="btn btn-sm" data-copy-dir>Chép đường dẫn</button></li>
        <li>Bấm hình mảnh ghép cạnh thanh địa chỉ, chọn <b>LC Radar – Tin nhắn</b>, chọn nick, bấm <b>Mở Tin nhắn và Tin chờ</b>.</li></ol>
      <p>Để yên hai tab đó. Mỗi lần bật máy, mở lại Chrome của từng nick với hai tab đó. Nick nào chưa mở thì Radar tô vàng.</p>
      <p>Tiện ích chỉ đọc danh sách chat đang hiện, không bấm và không gửi gì trên Facebook.</p></div>`);
    pop.onclick = e => {
      const b = e.target.closest('[data-copy-dir]');
      if (b) run(b, async () => { await navigator.clipboard.writeText(dir); flash('Đã chép đường dẫn.', 2500); });
    };
  }
  async function skipped(anchor) {
    const {rows} = await api('/api/mess/skip');
    popup(anchor, `<div class="ib-picker"><b>Người đã bỏ qua</b><div class="ib-items">${rows.map(r =>
      `<button type="button" data-unskip="${esc(r.key)}"><span>${esc(r.name)}</span><small>${esc(r.acc)} · Hiện lại</small></button>`).join('') || '<small>Chưa bỏ qua ai.</small>'}</div></div>`);
    pop.onclick = e => {
      const b = e.target.closest('[data-unskip]');
      if (b) run(b, async () => { closePop(); await change({action:'unskip', key:b.dataset.unskip}, ''); flash('Đã cho hiện lại. Tin chưa đáp sẽ vào danh sách trong ít giây.', 3500); });
    };
  }

  function act(button, p) {
    const what = button.dataset.act;
    if (what === 'toggle') return expand(p.key);
    if (what === 'open') return itemPanel.open(p.item.id);
    if (what === 'copy') return run(button, () => copy(p));
    if (what === 'answered') return run(button, async () => {
      await change({action:'answered', key:p.key}, 'Đã đáp ' + p.name);
    });
    if (what === 'skip') return run(button, () => change({action:'notbuyer', key:p.key}, 'Đã bỏ qua ' + p.name));
    if (what === 'snooze') return snooze(p, button);
    if (what === 'menu') return menu(p, button);
    if (what === 'sell') return p.item ? run(button, () => sell(p, p.item.id, button)) : void picker(p, button, 'sell');
    const other = button.closest('[data-other]')?.dataset.other;
    if (what === 'merge') return run(button, () => change({action:'merge', a:p.key, b:other}, 'Đã gộp ' + p.name));
    if (what === 'different') return run(button, () => change({action:'different', a:p.key, b:other}, 'Đã ghi là hai người khác nhau'));
  }

  list.addEventListener('click', e => {
    const row = e.target.closest('[data-key]');
    if (!row) return;
    if (row.dataset.key !== selected) select(row.dataset.key);
    const button = e.target.closest('[data-act]');
    const p = person(row.dataset.key);
    if (button && p) act(button, p);
    else if (p && narrow.matches && e.target.closest('.ib-main') && !e.target.closest('button')) expand(p.key);
  });
  list.addEventListener('focusin', e => {
    if (!e.target.matches('[data-draft]')) return;
    const key = e.target.closest('[data-key]').dataset.key, p = person(key);
    select(key);
    if (p) void claim(p);
  });
  list.addEventListener('input', e => {
    if (!e.target.matches('[data-draft]')) return;
    const p = person(e.target.closest('[data-key]').dataset.key);
    if (p) keepDraft(p, e.target.value);
  });
  list.addEventListener('keydown', e => {
    if (!e.target.matches('[data-draft]') || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.target.blur(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      node(e.target.closest('[data-key]').dataset.key)?.querySelector('[data-act="copy"]')?.click();
    }
  });

  at('accs').onclick = e => {
    const b = e.target.closest('[data-check]');
    if (b) run(b, () => change({action:'checked', acc:b.dataset.check}, 'Đã ghi: xem tin của ' + accName(b.dataset.check)));
  };
  at('web').onclick = e => { if (e.target.closest('[data-web-inbox]')) window.webPanel.inbox(); };
  home.onclick = e => { if (e.target.closest('[data-ib-go]')) show('inbox'); };

  function setView(next) {
    view = next;
    selected = '';
    closePop();
    drawTabs();
    if (data?.view !== view) {
      list.hidden = true;
      at('empty').hidden = false;
      at('empty')._h = at('empty').textContent = 'Đang tải khách…';
      at('clear').hidden = at('more').hidden = true;
    }
    return load();
  }
  at('tabs').onclick = e => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    at('q').value = '';   // chọn mục là thôi tìm
    void setView(b.dataset.view);
  };
  let typing;
  at('q').oninput = () => { clearTimeout(typing); typing = setTimeout(load, 200); };
  at('acc').onchange = () => void load();
  at('link').onclick = ButtonUI.action(() => connect(at('link')));
  at('skipped').onclick = ButtonUI.action(e => skipped(e.currentTarget || at('skipped')));
  at('retry').onclick = ButtonUI.action(load);
  at('empty').onclick = e => {
    if (!e.target.closest('[data-reset]')) return;
    at('q').value = at('acc').value = '';
    void load();
  };
  at('clear').onclick = ButtonUI.action(() =>
    change({action:'clear', tab:view}, `Đã cất hết mục ${TABS[view]}`).catch(() => {}));

  function grow() {
    at('add').classList.toggle('filled', !!raw.value);
    raw.style.height = 'auto';
    if (raw.value) raw.style.height = Math.min(raw.scrollHeight + 2, 180) + 'px';
  }
  raw.addEventListener('input', grow);
  // Ô chọn acc thu lại sau khi bấm chỗ khác, không theo blur: thu lúc nhấn chuột thì danh sách nhảy lên và cú bấm bị trượt.
  const fold = () => at('add').classList.remove('open');
  at('add').addEventListener('focusin', () => at('add').classList.add('open'));
  // Bắt ở pha capture: chip được vẽ lại ngay khi bấm nên tới pha bubble nó không còn nằm trong form.
  document.addEventListener('click', e => { if (!at('add').contains(e.target)) fold(); }, true);
  raw.addEventListener('keydown', e => {
    if (e.key === 'Escape') raw.blur();
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    at('add').requestSubmit(at('addSave'));
  });
  at('add').onsubmit = e => {
    e.preventDefault();
    const text = raw.value.trim(), name = at('name').value.trim();
    if (!text) return raw.focus();
    run(at('addSave'), async () => {
      const result = await api('/api/inbox', 'POST', {action:'add', acc:addAcc, box:addBox, raw:text, ...(name && {name})});
      raw.value = at('name').value = '';
      grow();
      document.activeElement?.blur();
      fold();
      at('q').value = at('acc').value = '';
      await setView('can');
      select(result.key, true);
      if (!result.undo) flash('Đã thêm khách', 2000);
      else undoOffer('Đã thêm khách nhắn', [], async () => {
        await api('/api/inbox', 'POST', {action:'undo', token:result.undo}, true);
        await load();
      });
    });
  };
  // Đang ở tab này mà dán khi không đứng trong ô nào: chữ vào thẳng ô Thêm khách.
  document.addEventListener('paste', e => {
    if (tab !== 'inbox' || e.target.closest?.('input, textarea, select, [contenteditable]') ||
        document.querySelector('dialog[open], [popover]:popover-open')) return;
    const text = e.clipboardData?.getData('text/plain');
    if (!text?.trim()) return;
    e.preventDefault();
    raw.value = text;
    grow();
    raw.focus();
  });

  document.addEventListener('keydown', e => {
    if (tab !== 'inbox' || !data || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;
    if (document.querySelector('dialog[open], [popover]:popover-open') || e.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (!['arrowup','arrowdown','enter','t','e','d','h'].includes(key)) return;
    if (key === 'enter' && e.target.closest('button, a, summary')) return;
    const rows = [...list.children], index = rows.findIndex(el => el.dataset.key === selected);
    if (!rows.length) return;
    e.preventDefault();
    if (key === 'arrowup' || key === 'arrowdown') {
      const next = rows[Math.max(0, Math.min(rows.length - 1, index + (key === 'arrowup' ? -1 : 1)))];
      document.activeElement?.blur();
      return select(next.dataset.key, true);
    }
    const p = person(selected);
    if (e.repeat || !p) return;
    if (key === 'enter') return expand(p.key);
    if (key === 'e') return editDraft(p.key);
    if (key === 't') return void openFacebook(p);
    node(selected).querySelector(`[data-act="${key === 'd' ? 'answered' : 'snooze'}"]`)?.click();
  });

  const help = document.createElement('div');
  help.className = 'hs';
  help.innerHTML = `<p>Ai chờ lâu nhất nằm trên cùng. Trả lời xong bấm Đã đáp. Nick đã nối Messenger thì tin tự vào, gửi xong trong Messenger là tự xong. Nick chưa nối thì dán tin vào ô Thêm khách.</p>
    <div class="keys"><span><kbd>↑</kbd><kbd>↓</kbd> chọn khách</span><span><kbd>Enter</kbd> xem thêm</span><span><kbd>T</kbd> mở Facebook</span><span><kbd>E</kbd> sửa câu</span><span><kbd>Ctrl</kbd><kbd>Enter</kbd> chép câu đang sửa</span><span><kbd>D</kbd> đã đáp</span><span><kbd>H</kbd> hẹn</span><span><kbd>Z</kbd> hoàn tác</span></div>`;
  HELP.inbox = [help];

  function open() {
    drawTabs();
    if (!data) drawAddChips();
    return load();
  }
  setInterval(() => { if (!document.hidden && tab === 'inbox' && !loading) void load(); }, 15000);
  setInterval(() => { if (!document.hidden && tab !== 'inbox') void badge(); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void (tab === 'inbox' ? load() : badge());
  });
  void badge();
  return {open, badge};
})();
