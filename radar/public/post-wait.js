/* Chờ lên bài – món chưa bật đăng, theo trạng thái từ server. Món đã bật nằm ở Bài đăng.
   Mỗi món nối với 1 thư mục ảnh trong Google Drive (Kho / Đã Bán). Lệch với Notion thì tin thư mục. */
(function () {
  let PW = null, pwFilter = 'can', pwBusy = false, pwPick = null, lastPayload = '', pwVersion;
  const PAGE = 12;   // vẽ trước ngần này thẻ, còn lại bấm Xem thêm. Ô tìm vẫn tìm trên mọi món.
  let pwAll = false, openSales = false;
  let CHECK = { items:[], folders:[], reopened:[], count:0 }, checkBusy = false, checkStatus = '';
  let reloadRequested = false;
  const dm = t => t ? new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) : '';
  const { formatPrice } = saleInput;
  const photo = (dir, f) => `/drive-thumb?w=320&dir=${encodeURIComponent(dir)}&f=${encodeURIComponent(f)}`;
  const ago = t => { if (!t) return 'chưa quét'; const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'vừa quét' : m < 60 ? `quét ${m} phút trước` : `quét lúc ${new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`; };

  async function pwLoad(quiet = false) {
    if (pwBusy) {
      if (!quiet) reloadRequested = true;
      return;
    }
    pwBusy = true;
    try {
      const [result] = await Promise.all([api(versionedPath('/api/post/waiting', pwVersion), 'GET', null, quiet), pwCheckLoad(quiet)]);
      if (result.same) return;
      const { v, ...next } = result;
      pwVersion = v;
      if (!next.filters) throw new Error('Mở lại LC Radar để nạp danh sách mới');
      const payload = JSON.stringify(next);
      if (lastPayload !== payload) { PW = next; lastPayload = payload; pwDraw(); }
    } catch (e) { if (!quiet) flash('Lỗi: ' + e.message); }
    finally {
      pwBusy = false;
      window.pwRevealMatch(false);
      if (reloadRequested) { reloadRequested = false; pwLoad(); }
    }
  }
  window.pwLoad = pwLoad;
  let target = '';
  window.pwOpenMatch = id => {
    target = id;
    show('post','wait',id.startsWith('kg:') ? 'kg' : 'mine');
  };
  window.pwRevealMatch = (kg, revealConsign) => {
    if (!target || target.startsWith('kg:')!==kg) return;
    const id=target;
    target='';
    if (tab!=='post' || poSub!=='wait') return;
    if (!kg && PW) {
      if (PW.filters.posted.includes(id)) return postJobs.reveal(id);   // đã bật đăng thì nằm ở Bài đăng
      const filter=['can','later'].find(k=>PW.filters[k].includes(id));
      $('#pw_find').value = '';
      if (filter) { pwFilter=filter; pwAll=true; pwDraw(); }
    }
    if (kg) revealConsign?.(id);
    const card=$$('[data-match-stock]').find(el=>el.dataset.matchStock===id);
    if (!card) return flash('Món này không còn trong danh sách chờ lên bài.');
    card.tabIndex=-1;
    card.focus({preventScroll:true});
    card.scrollIntoView({block:'center'});
  };
  setInterval(() => { if (!document.hidden && tab === 'post' && poSub === 'wait') window.pwLoad(true); }, 45000);

  function pwBadge(count) {
    const badge = $('#po_saleCnt');
    const alert = $('#ctl_saleWarn');
    if (alert) {
      alert.hidden = !count;
      alert.querySelector('span').textContent = count + ' món đã bán thiếu thông tin';
    }
    navBadge(badge, count, 'món đã bán thiếu thông tin');
    for (const button of $$('#po_saleBtn, #pc_saleTask')) {
      button.hidden = !count;
      button.textContent = 'Thiếu thông tin bán · ' + count;
    }
  }

  async function pwCheckLoad(quiet = false) {
    if (checkBusy) return;
    checkBusy = true;
    try {
      const next = await api('/api/sales/check', 'GET', null, quiet);
      const changed = JSON.stringify(next) !== JSON.stringify(CHECK);
      CHECK = next;
      if (openSales && next.count) pwFilter = 'sales';
      openSales = false;
      pwBadge(next.count);
      const err = $('#pw_saleWarn'), button = $('#pw_saleScan');
      err.textContent = next.warn || '';
      err.hidden = !next.warn;
      button.hidden = !next.count && !next.warn && !next.checking;
      button.disabled = !!next.checking; ButtonUI.busy(button, !!next.checking);
      button.textContent = next.checking ? 'Đang kiểm…' : 'Kiểm lại';
      if (changed && PW) pwDraw();
    } catch (e) { if (!quiet) flash('Lỗi: ' + e.message); }
    finally { checkBusy = false; }
  }

  window.pwSaleStatus = state => {
    const key = [state.saleCheckCount, state.saleCheckRunning, state.saleCheckWarn].join('|');
    pwBadge(state.saleCheckCount || 0);
    if (checkStatus !== key) {
      checkStatus = key;
      if (tab === 'post' && poSub === 'wait') pwCheckLoad(true);
    }
  };

  window.pwSaleOpen = async () => {
    openSales = true;
    show('post', 'wait', 'mine');
    await pwCheckLoad();
    if (CHECK.count) {
      pwFilter = 'sales';
      if (PW) pwDraw();
      $('#pw_chips button[data-k=sales]')?.focus();
    }
  };

  function pwNotionHref(row) {
    try {
      const url = new URL(row.url);
      if (url.protocol === 'https:' && /(^|\.)notion\.(so|site)$/i.test(url.hostname)) return url.href;
    } catch { }
    return /^[\da-f]{32}$/i.test(row.itemId) ? 'https://www.notion.so/' + row.itemId : '';
  }

  function pwReopenedCard(r) {
    const day = r.date.split('-').reverse().join('/');
    return `<article class="pw-card pw-sale-card" data-reopened="${esc(r.itemId)}"><div class="pw-bd">
      <div class="pw-h"><b>${esc(r.name)}</b></div>
      <p>Radar đã ghi bán ${esc(day)} giá ${formatPrice(r.price)}${r.buyer ? ' cho ' + esc(r.buyer) : ''}, nhưng Kho Notion lại ghi Còn hàng. Khách trả hay nhập thêm?</p>
      <div class="row pw-act"><button class="btn" data-answer="return">Khách trả</button>
        <button class="btn" data-answer="restock">Nhập thêm cây khác</button></div></div></article>`;
  }
  async function pwReopened(b) {
    const itemId = b.closest('[data-reopened]').dataset.reopened, back = b.dataset.answer === 'return';
    if (!confirm(back ? 'Khách trả hàng: bỏ lần bán này khỏi doanh thu, trả ảnh về Kho và bán lại. Kiểm tra hoàn tiền trước khi duyệt.'
      : 'Nhập thêm: giữ nguyên lần bán cũ. Dòng này thành cây mới, bài cũ để tắt cho tới khi thêm ảnh cây mới.')) return;
    await api('/api/sales/reopened', 'POST', { itemId, action:b.dataset.answer, confirm:true });
    flash(back ? 'Đang hoàn lần bán' : 'Đã giữ lần bán cũ và mở lại món');
    await pwLoad();
  }
  function pwSaleCard(row, folder = false) {
    const href = !folder && pwNotionHref(row);
    const date = row.date ? row.date.split('-').reverse().join('/') : '';
    const missing = folder ? ['Thư mục đã bán chưa nối món Notion'] : row.missing;
    return `<article class="pw-card pw-sale-card">
      <div class="pw-bd">
        <div class="pw-sale-head">
          ${row.photo ? `<img class="pw-sale-photo" src="${photo(row.dir, row.photo)}" alt="" loading="lazy">` : ''}
          <div class="pw-h"><b>${esc(row.name)}</b>${date ? `<time class="mut" datetime="${esc(row.date)}">${esc(date)}</time>` : ''}</div>
        </div>
        <ul class="pw-sale-missing">${missing.map(text=>`<li>${esc(text)}</li>`).join('')}</ul>
        <div class="row pw-act">
          ${folder ? `<button class="btn" data-sale-link="${esc(row.dir)}">Nối món</button>` : `
            <button class="btn" data-remove="${esc(row.itemId)}" data-complete="1">Bổ sung</button>
            ${href ? `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">Mở Notion</a>` : ''}
            <button class="btn danger" data-sale-skip>Bỏ qua</button>`}
        </div>
        ${folder ? '' : `<form class="pw-skip" data-item="${esc(row.itemId)}" hidden>
          <label>Lý do bỏ qua <input name="note" maxlength="200" required placeholder="Ví dụ hàng trả chủ"></label>
          <div class="row pw-act"><button class="btn danger" type="submit">Xác nhận bỏ qua</button><button class="btn pw-gh" type="button">Huỷ</button></div>
        </form>`}
      </div>
    </article>`;
  }

  function pwBindSale() {
    $$('#pw_list [data-sale-skip]').forEach(button => button.onclick = () => {
      const form = button.closest('.pw-sale-card').querySelector('.pw-skip');
      form.hidden = false;
      form.elements.note.focus();
    });
    $$('#pw_list .pw-skip').forEach(form => {
      form.querySelector('button[type=button]').onclick = () => {
        form.hidden = true;
        form.closest('.pw-sale-card').querySelector('[data-sale-skip]').focus();
      };
      form.onsubmit = async ev => {
        ev.preventDefault();
        const button = ev.submitter || form.querySelector('[type=submit]');
        if (button.disabled) return;
        button.disabled = true; ButtonUI.busy(button, true);
        try {
          await api('/api/sales/check/skip', 'POST', { itemId:form.dataset.item, confirm:true, note:form.elements.note.value });
          form.hidden = true;
          await pwCheckLoad();
        } catch (e) { flash('Lỗi: ' + e.message); }
        finally { button.disabled = false; ButtonUI.busy(button, false); }
      };
    });
    $$('#pw_list [data-sale-link]').forEach(button => button.onclick = ButtonUI.action(() => pwLinkSoldFolder(button)));
  }

  async function pwLinkSoldFolder(trigger) {
    const dir = trigger.dataset.saleLink;
    try {
      const { choices } = await api('/api/sales/check?connect=1');
      pwPick = { trigger };
      $('#pw_dlg').hidden = false;
      $('#pw_dBody').innerHTML = `<h3 id="pw_dT">Nối thư mục với món</h3>
        <p class="mut pw-link-path">${esc(dir)}</p>
        <input id="pw_q" placeholder="Tìm tên món…" aria-label="Tìm tên món">
        <div class="pw-dirs" id="pw_linkChoices"></div>
        <div class="row pw-rm-actions"><button class="btn" type="button" data-x="close">Huỷ</button></div>`;
      const input = $('#pw_q'), list = $('#pw_linkChoices');
      const draw = () => {
        const q = input.value.trim().toLocaleLowerCase('vi');
        list.innerHTML = choices.filter(m => m.name.toLocaleLowerCase('vi').includes(q))
          .map(m => `<button class="pw-link-item" type="button" data-item="${esc(m.id)}">${esc(m.name)}</button>`).join('') ||
          '<p class="mut">Không có món khớp.</p>';
        list.querySelectorAll('button').forEach(button => button.onclick = ButtonUI.action(() => pwSet(button.dataset.item, dir)));
      };
      input.oninput = draw;
      $('#pw_dBody [data-x=close]').onclick = pwClose;
      draw(); input.focus();
    } catch (e) { flash('Lỗi: ' + e.message); }
  }

  window.pwCompose = async id => {
    const [data] = await Promise.all([api('/api/post/waiting'),loadPost(true)]);
    if (tab !== 'warehouse') return;
    const item = data.rows.find(row => row.id === id && !row.sold);
    if (!item) return flash('Món này không còn trong Kho.');
    if (item.jobs.length > 1) return window.pwOpenMatch(id);
    return pwEdit(item,item.jobs[0]?.id);
  };

  async function pwEdit(item, jobId = 0) {
    if (!PO || (jobId && !PO.jobs.some(j => j.id === jobId))) await loadPost();
    if (!PO || (jobId && !PO.jobs.some(j => j.id === jobId))) return flash('Bài này vừa thay đổi. Mở lại mục Chờ lên bài để tải trạng thái mới.');
    poEdit(jobId, { itemId: item.id, title: item.name, active: false, item, draft: item.draft });
  }

  // Sau khi đóng hộp Bổ sung, dữ liệu kho có thể về ngay lúc đang gõ lý do Bỏ qua.
  // Giữ nguyên form (cả trạng thái đang lưu) chỉ khi cùng mã món vẫn xuất hiện.
  function pwRenderList(html) {
    const list = $('#pw_list');
    const forms = new Map();
    const focus = document.activeElement;
    if (pwFilter === 'sales') {
      for (const form of list.querySelectorAll('.pw-skip:not([hidden])')) forms.set(form.dataset.item, form);
    }
    list.innerHTML = html;
    if (!forms.size) return;
    for (const fresh of list.querySelectorAll('.pw-skip')) {
      const old = forms.get(fresh.dataset.item);
      if (!old) continue;
      fresh.replaceWith(old);
      if (old.contains(focus)) focus.focus({ preventScroll: true });
    }
  }

  function pwDraw() {
    const rows = PW.rows, counts = PW.filters;
    const can = counts.can.length;
    const unlinked = PW.unlinked || [];
    const chips = [['can','Chưa đăng'], ['later','Để sau']];
    if (unlinked.length) chips.push(['drive','Ảnh chưa nối kho']);
    if (CHECK.count) chips.push(['sales','Thiếu thông tin bán']);
    if (!chips.some(c => c[0] === pwFilter)) pwFilter = 'can';
    navBadge($('#po_subWait'), can, 'món chờ lên bài');
    $('#pw_chips').innerHTML = chips.map(([key, title]) => `<button type="button" class="${pwFilter === key ? 'on' : ''}" data-k="${key}" aria-pressed="${pwFilter === key}">${title} <span class="n">${key === 'sales' ? CHECK.count : key === 'drive' ? unlinked.length : counts[key].length}</span></button>`).join('');
    $$('#pw_chips button').forEach(b => b.onclick = () => {
      pwFilter = b.dataset.k;
      pwAll = false;
      pwDraw();
      $('#pw_chips .on')?.focus({preventScroll:true});
    });
    $('#pw_meta').innerHTML = PW.err
      ? `<span class="pw-missing">${svgIco('triangle-alert')} ${esc(PW.err)}</span> · ${esc([ago(PW.scannedAt), PW.root].filter(Boolean).join(' · '))}`
      : '';
    // lệch thư mục ↔ Notion
    const W = PW.warns.filter(w => w.kind !== 'orphan'), imp = W.filter(w => ['notion', 'move', 'nodir', 'lost', 'sharedlive'].includes(w.kind)), np = W.filter(w => w.kind === 'nophoto');
    const icon = { notion: '<i class="dot" style="background:var(--ban)"></i>', move: '<i class="dot paused"></i>', nodir: '<svg class="ico" aria-hidden="true"><use href="#i-folder"/></svg>', lost: '<svg class="ico" aria-hidden="true"><use href="#i-folder"/></svg>', orphan: '<svg class="ico" aria-hidden="true"><use href="#i-plus"/></svg>', nophoto: '<svg class="ico" aria-hidden="true"><use href="#i-image"/></svg>', sharedlive: '<svg class="ico" aria-hidden="true"><use href="#i-image"/></svg>' };   // v4.3.28: chấm màu + icon thay emoji
    const wl = list => list.map(w => `<li>${icon[w.kind] || '•'} ${esc(w.text)}${w.suggest ? ` <button class="btn pw-sm" data-use="${esc(w.itemId)}" data-dir="${esc(w.suggest)}">Nối thư mục này</button>` : ''}${w.itemId && ['nodir', 'lost', 'nophoto'].includes(w.kind) ? ` <button class="btn pw-sm" data-pick="${esc(w.itemId)}">Chọn thư mục</button>` : ''}${w.itemId && w.kind === 'nodir' ? ` <button class="btn pw-sm" data-mkdir="${esc(w.itemId)}">📁 Tạo thư mục</button>` : ''}</li>`).join('');
    $('#pw_warn').innerHTML = !W.length ? '' : `<details class="pw-warn" ${imp.some(w => ['notion', 'move', 'sharedlive'].includes(w.kind)) ? 'open' : ''}><summary>${imp.length ? `<b>Thư mục ${svgIco('arrow-left-right')} Notion: ${imp.length} chỗ lệch</b>` : ''}${np.length ? `${imp.length ? ' · ' : ''}${np.length} món chưa có ảnh` : ''}</summary>
      ${imp.length ? `<ul>${wl(imp)}</ul>` : ''}${np.length ? `<details><summary>Món có thư mục nhưng chưa có ảnh JPG (${np.length})</summary><ul>${wl(np)}</ul></details>` : ''}
      <p class="mut" style="margin:var(--s-6px) 0 0">Thư mục nằm trong <b>Đã Bán</b> thì app ngừng đăng món đó ngay, kể cả khi Notion chưa sửa.</p></details>`;
    $('#pw_warn').hidden = pwFilter === 'sales';
    pwBindPick('#pw_warn');
    $$('#pw_warn [data-use]').forEach(b => b.onclick = ButtonUI.action(async () => {
      await api('/api/drive/link', 'POST', { itemId: b.dataset.use, dir: b.dataset.dir });
      flash('Đã nối thư mục');
      await pwLoad();
    }));
    $$('#pw_warn [data-mkdir]').forEach(b => b.onclick = ButtonUI.action(() => pwMkdir(b.dataset.mkdir, b)));
    pwDrawList();
  }
  const pwBindPick = root => $$(root + ' [data-pick]').forEach(b => b.onclick = ButtonUI.action(() => pwOpenPick(b.dataset.pick, {trigger:pwTrigger(b)})));

  // Lọc trên dữ liệu rồi mới vẽ, nên món nằm sau nút Xem thêm vẫn tìm ra.
  function pwDrawList() {
    if (!PW) return;
    const match = itemMatch($('#pw_find').value), selected = new Set(PW.filters[pwFilter] || []);
    const all = pwFilter === 'sales' ? [...(CHECK.reopened || []).map(r => [r, pwReopenedCard]), ...CHECK.items.map(r => [r, () => pwSaleCard(r)]), ...CHECK.folders.map(r => [r, () => pwSaleCard(r, true)])]
      : pwFilter === 'drive' ? PW.unlinked.map(r => [r, pwDriveCard]) : PW.rows.filter(r => selected.has(r.id)).map(r => [r, pwCard]);
    const found = all.filter(([r]) => match({ code: r.stt ? String(r.stt).padStart(3, '0') : '', name: r.name }));
    const show = pwAll ? found : found.slice(0, PAGE), rest = found.length - show.length;
    $('#pw_list').classList.toggle('pw-review-grid', pwFilter === 'sales');
    pwRenderList(all.length ? show.map(([r, card], index) => card(r, index)).join('')
      : `<p class="mut" style="padding:var(--s-18px) var(--s1)">${pwFilter === 'can' ? 'Không có món cần lên bài.' : 'Không có món nào trong mục này.'}</p>`);
    $('#pw_empty').hidden = !all.length || found.length > 0;
    $('#pw_rest').hidden = !rest;
    $('#pw_rest').textContent = `Xem thêm ${rest} món`;
    if (pwFilter === 'sales') pwBindSale();
    pwBindPick('#pw_list');
    $$('#pw_list [data-later]').forEach(b => b.onclick = ButtonUI.action(() => pwLater(b.dataset.later, b.dataset.back === '1')));
    $$('#pw_list [data-answer]').forEach(b => b.onclick = ButtonUI.action(() => pwReopened(b)));
    $$('#pw_list [data-remove]').forEach(b => b.onclick = () => pwOpenRemove(b));
    $$('#pw_list [data-record-sale]').forEach(b => b.onclick = () => saleRecord.open(b.dataset.recordSale, { trigger: pwTrigger(b), saved: () => pwLoad() }));
    $$('#pw_list [data-new]').forEach(b => b.onclick = ButtonUI.action(() => pwEdit(PW.rows.find(r => r.id === b.dataset.new))));
    $$('#pw_list [data-job]').forEach(b => b.onclick = ButtonUI.action(() => pwEdit(PW.rows.find(r => r.id === b.dataset.item), Number(b.dataset.job))));
  }

  $('#pw_find').addEventListener('input', () => { pwAll = false; pwDrawList(); });
  $('#pw_rest').onclick = () => {
    pwAll = true;
    pwDrawList();
    $('#pw_list').children[PAGE]?.querySelector('.pw-act .btn')?.focus({ preventScroll: true });
  };

  function pwPhotos(r, savedCover = '') {
    const ph = r.photos.slice(0, 4);
    if (ph.length) return ph.map(f => `<img loading="lazy" src="${photo(r.dir, f)}" alt="">`).join('') + (r.nPhotos > 4 ? `<span class="more">+${r.nPhotos - 4}</span>` : '');
    if (savedCover) return `<img loading="lazy" src="${esc(savedCover)}" alt="">`;
    const empty = r.heic ? `${r.heic} ảnh HEIC cần đổi sang JPG` : r.dir ? 'Thư mục chưa có ảnh' : 'Chưa nối thư mục ảnh';
    return `<div class="noph">${empty}</div>`;
  }

  function pwDriveCard(r) {
    return `<article class="pw-card"><div class="pw-ph">${pwPhotos(r)}</div><div class="pw-bd">
      <div class="pw-h"><b>${esc(r.name)}</b></div>
      <div class="pw-why">${poTag('Ảnh chưa nối kho', 'hoi')} <span class="mut">${r.nPhotos} ảnh · Chưa có giá từ Notion</span></div>
      <p class="mut pw-note">Thêm hoặc nối món trong Notion để Radar điền giá vào bản nháp.</p>
      ${r.captions.length ? `<details class="pw-drive-drafts"><summary>Xem caption nháp</summary>${r.captions.map(c => `<div><b>${esc(c.name)}</b><p>${esc(c.plain)}</p><details><summary>Syntax</summary><p>${esc(c.syntax)}</p></details></div>`).join('')}</details>` : ''}
      </div></article>`;
  }

  function pwTrigger(button) {
    return button.closest('.po-menu')?.previousElementSibling || button;
  }

  function pwComposeButton(item, job, primary) {
    const target = job ? `data-job="${job.id}" data-item="${esc(item.id)}"` : `data-new="${esc(item.id)}"`;
    let action = job ? 'Sửa bài' : 'Soạn bài';
    if (job && job.caps < PW.captionTarget) action = 'Bổ sung caption';
    else if (job && !job.active && item.hasActive) action = 'Sửa bài (đang tắt)';
    if (item.jobs.length > 1) action += primary ? ` #${job.id}` : ` #${job.id} · ${job.title || item.name}`;
    return `<button class="btn${primary ? ' pw-primary' : ''}" type="button" ${target}>${esc(action)}</button>`;
  }

  function pwCard(r, index) {
    const main = r.jobs.find(j => j.active) || r.jobs[0];
    const cover = r.jobs.find(j => j.active && j.cover)?.cover || r.jobs.find(j => j.cover)?.cover;
    const noPhotos = r.jobs.filter(j => !j.imgs).length;
    const needs = [];
    if (noPhotos && (r.nPhotos || cover)) needs.push(r.jobs.length === 1 ? 'Chưa gắn ảnh vào bài' : `${noPhotos} bài chưa gắn ảnh`);
    const state = r.hasActive ? poTag(r.inBundle ? 'Có trong bài tổng' : 'Đang bật', 'mua')
      : r.jobs.length || r.later ? poTag(r.why, 'ban') : '';
    const pick = !r.dir && !cover && !r.photos.length && !r.heic;
    const menuId = 'pw_more_' + index;
    return `<article data-match-stock="${esc(r.id)}" class="pw-card pw-item-card${r.later ? ' hid' : ''}">
      <div class="pw-ph">${pick
        ? `<button class="noph pw-pick" type="button" data-pick="${esc(r.id)}" title="Chưa nối thư mục ảnh">${svgIco('folder')} Chọn thư mục ảnh</button>`
        : pwPhotos(r, cover)}</div>
      <div class="pw-bd">
        <div class="pw-h"><b>${esc(r.name)}</b>${r.price > 0 ? `<span class="pw-pr">${formatPrice(r.price)}</span>` : `<button type="button" class="pw-pr pw-missing" data-price-id="${esc(r.id)}">Thiếu giá</button>`}</div>
        <div class="pw-why">${state}${r.later ? ` <span class="mut">Để sau từ ${esc(dm(r.later.at))}</span>` : ''}${!r.hasActive && r.posted ? ` <span class="mut">đã đăng ${r.posted} lượt, bài cuối ${esc(dm(r.lastAt))}</span>` : ''}${r.lastAt && r.hasActive ? ` <span class="mut">${r.groups} nhóm · ${r.buyers} khách</span>` : ''}${r.shared && r.nPhotos ? ' <span class="mut">Ảnh Drive dùng chung</span>' : ''}</div>
        ${needs.length ? `<ul class="pw-needs" aria-label="Việc còn thiếu">${needs.map(need => `<li>${esc(need)}</li>`).join('')}</ul>` : ''}
        <div class="row pw-act">
          ${pwComposeButton(r, main, true)}
          <button class="btn pw-more" type="button" popovertarget="${menuId}" aria-label="Thêm thao tác cho ${esc(r.name)}">Thêm ${svgIco('chevron-down')}</button>
          <div popover class="po-menu" role="group" id="${menuId}" aria-label="Thao tác khác">
            <button class="btn" type="button" data-record-sale="${esc(r.id)}">Ghi bán</button>
            ${r.price > 0 ? `<button class="btn" type="button" data-price-id="${esc(r.id)}">Sửa giá</button>` : ''}
            ${r.jobs.filter(j => j !== main).map(j => pwComposeButton(r, j, false)).join('')}
            ${r.dir || pick ? '' : `<button class="btn" type="button" data-pick="${esc(r.id)}">Chọn thư mục</button>`}
            <button class="btn" type="button" data-later="${esc(r.id)}" data-back="${r.later ? '1' : '0'}"
              title="${r.later ? 'Đưa lại vào Chưa đăng' : 'Cất khỏi Chưa đăng, giữ lịch đăng'}">${r.later ? 'Hiện lại' : 'Để sau'}</button>
            <button class="btn danger" type="button" data-remove="${esc(r.id)}" title="Trả chủ, nhập nhầm hoặc lý do khác">Xoá</button>
          </div>
        </div>
      </div></article>`;
  }

  async function pwLater(id, back) {
    try {
      await api('/api/post/waiting/later', 'POST', { itemId: id, back });
      await pwLoad();
      flash(back ? 'Đã hiện lại món' : 'Đã chuyển sang Để sau');
    } catch (e) { flash('Lỗi: ' + e.message); }
  }

  async function pwOpenRemove(trigger) {
    const itemId = trigger.dataset.remove, complete = trigger.dataset.complete === '1';
    const pick = { trigger: pwTrigger(trigger), busy: false, refresh: false };
    pwPick = pick;
    trigger.disabled = true; ButtonUI.busy(trigger, true);
    let pv;
    try { pv = await api('/api/post/waiting/remove?itemId=' + encodeURIComponent(itemId) + (complete ? '&complete=1' : ''), 'GET'); }
    catch (e) { if (pwPick === pick) { pwPick = null; flash('Lỗi: ' + e.message); } return; }
    finally { trigger.disabled = false; ButtonUI.busy(trigger, false); }
    if (pwPick !== pick) return;
    if (pv.recordOrderId) {
      pwPick = null;
      saleRecord.view(pv.recordOrderId, pick.trigger);
      return;
    }

    const fold = pv.folder;
    const lot = pv.qty > 1, recordKey = crypto.randomUUID();
    const values = { count: '', price: lot ? '' : pv.price || '', date: pv.today, facebookLink: pv.facebookLink || '', buyer: pv.buyer || '', note: '', customerId: '' };
    let last;
    const remember = form => {
      for (const name of Object.keys(values)) {
        if (form.elements[name]) values[name] = form.elements[name].value;
      }
    };

    const draw = (reason = complete ? 'ban' : 'nham', result = null) => {
      const sold = reason === 'ban';
      const stepRows = result ? `<ul class="pw-steps">${result.steps.map(x => `<li class="${x.ok ? 'y' : 'n'}">${x.ok ? '✓' : '✗'} <b>${esc(x.label)}</b> – ${esc(x.msg)}</li>`).join('')}</ul>` : '';
      const one = values.count === 'one';
      const count = lot ? `<fieldset class="pw-reason pw-count"><legend>Dòng này có ${pv.qty} cây. Lần này bán mấy cây?</legend>
        <label><input type="radio" name="count" value="one" ${one ? 'checked' : ''} ${pv.oneIssue ? 'disabled' : ''}> 1 cây, còn ${pv.qty - 1} cây bán tiếp</label>
        <label><input type="radio" name="count" value="all" ${values.count === 'all' ? 'checked' : ''}> Cả ${pv.qty} cây</label>
        ${pv.oneIssue ? `<p class="pw-field-help">${esc(pv.oneIssue)}</p>` : ''}</fieldset>` : '';
      const saleFields = `${count}<div class="pw-sold">
        <div class="pw-sale-field"><label for="pw_price">${lot && !one ? `Tổng tiền ${pv.qty} cây` : 'Giá bán'} <span>(bắt buộc)</span></label>
          <input id="pw_price" name="price" type="text" value="${esc(values.price)}" placeholder="Ví dụ 1m8" required maxlength="18" autocomplete="off" aria-describedby="pw_price_help">
          <p id="pw_price_help" class="pw-field-help" aria-live="polite"></p></div>
        <div class="pw-sale-field"><label for="pw_date">Ngày bán</label>
          <input id="pw_date" name="date" type="date" value="${esc(values.date)}"></div>
        <div class="pw-sale-field pw-sale-wide"><label for="pw_facebook">Link Facebook khách <span>(bắt buộc)</span></label>
          <input id="pw_facebook" name="facebookLink" type="text" inputmode="url" value="${esc(values.facebookLink)}" placeholder="facebook.com/ten.khach" required maxlength="2048" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="pw_facebook_help">
          <p id="pw_facebook_help" class="pw-field-help" aria-live="polite"></p></div>
        <div class="pw-sale-field"><label for="pw_buyer">Tên khách <span>(tùy chọn)</span></label>
          <input id="pw_buyer" name="buyer" maxlength="80" value="${esc(values.buyer)}" placeholder="Dùng tên từ link nếu để trống"></div>
        <div class="pw-sale-field"><label for="pw_note">Ghi chú</label>
          <input id="pw_note" name="note" maxlength="200" value="${esc(values.note)}"></div>
        ${complete && pv.customers.length ? `<div class="pw-sale-field pw-sale-wide"><label for="pw_customer">Khách đang nối trong CSKH</label>
          <select id="pw_customer" name="customerId"><option value="">Tìm hoặc tạo khách theo link</option>
          ${pv.customers.map(c => `<option value="${esc(c.id)}" ${values.customerId===c.id?'selected':''}>${esc(c.name || 'Khách chưa có tên')} · ${c.facebook ? 'đã có Facebook' : 'thiếu Facebook'}</option>`).join('')}</select></div>` : ''}
      </div>`;
      const notion = result ? last.notion : complete || pv.notion;
      const canDrive = !!fold && (complete ? fold.where === 'kho' : (sold || !fold.shared));
      const drive = result ? last.drive : canDrive;
      const driveLabel = !fold ? 'Drive: món chưa có thư mục ảnh'
        : sold && fold.where === 'ban' ? 'Drive: thư mục đã ở Đã Bán'
        : sold ? `Drive: chuyển ${fold.dir} → Đã Bán`
        : fold.shared ? 'Drive: thư mục dùng chung với món khác – không xoá'
        : `Drive: xoá thư mục ${fold.dir} (vào Thùng rác Drive 30 ngày)`;
      $('#pw_dBody').innerHTML = `<h3 id="pw_dT" tabindex="-1">${complete ? `Bổ sung thông tin bán · ${esc(pv.name)}` : `Xoá “${esc(pv.name)}” khỏi Chờ lên bài`}</h3>
        <form id="pw_rm">
          ${complete ? '' : `<fieldset class="pw-reason"><legend>Lý do</legend>
            ${[['tra', 'Trả lại chủ'], ['nham', 'Nhập nhầm / trùng'], ['khac', 'Khác']].map(([k, t]) => `<label><input type="radio" name="reason" value="${k}" ${k === reason ? 'checked' : ''}> ${t}</label>`).join(' ')}
          </fieldset>`}
          ${sold ? saleFields : `<label>Ghi chú <input name="note" maxlength="200" value="${esc(values.note)}"></label>`}
          ${one ? `<p class="pw-field-help">Radar trả thư mục ảnh về Kho, bật lại bài, tách 1 cây ra dòng riêng trên Notion rồi ghi bán cây đó.</p>` : ''}
          <fieldset class="pw-choices" ${one ? 'hidden' : ''}><legend>Làm gì</legend>
            <label><input type="checkbox" checked disabled> <span>Ngừng đăng món (${pv.jobs.length ? pv.jobs.length + ' bài' : 'chưa có bài'})</span></label>
            <label><input type="checkbox" name="notion" ${notion ? 'checked' : ''} ${pv.notion && !complete ? '' : 'disabled'}> <span>${sold ? 'Notion: ghi giá, ngày bán và nối khách trong CSKH' : 'Notion: xoá món (vào Thùng rác Notion, khôi phục được 30 ngày)'}${pv.notion ? '' : ' – Notion chưa kết nối'}</span></label>
            ${sold && !result && pv.notionIssue ? `<p id="pw_notion_issue" class="pw-field-help is-error" role="status">${esc(pv.notionIssue)}</p>` : ''}
            <label><input type="checkbox" name="drive" ${drive ? 'checked' : ''} ${canDrive ? '' : 'disabled'}> <span>${esc(driveLabel)}</span></label>
          </fieldset>
          ${stepRows}
          <div class="row pw-rm-actions">
            ${result && !result.ok ? '<button class="btn pri" type="submit" name="retry" value="1">Thử lại bước lỗi</button>' : ''}
            ${result ? '' : `<button class="btn ${complete || sold ? 'pri' : 'danger'}" type="submit">${complete ? 'Lưu bổ sung' : sold ? 'Ghi đã bán' : 'Xoá món'}</button>`}
            <button class="btn" type="button" data-x="close">${result ? 'Xong' : 'Huỷ'}</button></div>
        </form>`;

      const form = $('#pw_rm'), fields = form.elements, submit = form.querySelector('[type=submit]');
      const amount = () => saleInput.priceVnd(fields.price.value);
      const customer = () => saleInput.facebookProfile(fields.facebookLink.value);
      const saleDate = () => fields.date.value || pv.today;
      const fieldHelp = (input, selector, invalid, text) => {
        input.setAttribute('aria-invalid', String(invalid));
        const help = form.querySelector(selector);
        help.classList.toggle('is-error', invalid);
        if (help.textContent !== text) help.textContent = text;
      };
      const updateSale = () => {
        const price = amount(), fb = customer();
        const priceError = !!fields.price.value.trim() && price === null;
        const fbError = !!fields.facebookLink.value.trim() && !fb;
        fieldHelp(fields.price, '#pw_price_help', priceError, priceError ? 'Nhập giá lớn hơn 0 và tối đa 1 tỷ.' :
          price ? '= ' + formatPrice(price) : 'Ví dụ 1m8 hoặc 950k');
        fieldHelp(fields.facebookLink, '#pw_facebook_help', fbError, fbError ? 'Không phải link Facebook' :
          fb ? fb.url : 'Dán link trang cá nhân hoặc link Messenger có mã số.');
        if (!result) submit.disabled = pick.busy || (lot && !fields.count.value) || !price || !fb || !saleInput.validSaleDate(saleDate());
      };

      for (const radio of form.querySelectorAll('input[name=reason]')) radio.onchange = () => {
        if (result || pick.busy) return;
        remember(form);
        draw(radio.value);
        $('#pw_rm input[name=reason]:checked').focus();
      };
      if (lot && sold && !result) for (const radio of fields.count) radio.onchange = () => {
        if (pick.busy) return;
        remember(form);
        draw(reason);
        $('#pw_rm input[name=count]:checked').focus();
      };
      if (sold) {
        updateSale();
        if (!result) form.addEventListener('input', updateSale);
      }
      const notionIssue = $('#pw_notion_issue');
      if (notionIssue) fields.notion.onchange = () => { notionIssue.hidden = !fields.notion.checked; };
      if (fields.customerId && !result) fields.customerId.onchange = () => {
        const chosen = pv.customers.find(c => c.id === fields.customerId.value);
        if (chosen?.facebook) fields.facebookLink.value = chosen.facebook;
        if (chosen?.name) fields.buyer.value = chosen.name;
        updateSale();
      };
      if (result) form.querySelectorAll('input,select').forEach(i => { i.disabled = true; });
      form.querySelector('[data-x=close]').onclick = pwClose;

      form.onsubmit = async ev => {
        ev.preventDefault();
        if (pick.busy || (result && result.ok)) return;
        const retry = !!result;
        let body;
        if (retry) {
          body = { ...last, only: result.steps.filter(x => !x.ok).map(x => x.key) };
        } else {
          remember(form);
          if (sold && (!amount() || !customer() || !saleInput.validSaleDate(saleDate()))) { updateSale(); return; }
          body = {
            itemId, reason, complete, confirm: true, ...(lot && { count: values.count, recordKey }), notion: fields.notion.checked, drive: fields.drive.checked, customerId: values.customerId,
            price: sold ? amount() : 0, date: sold ? saleDate() : '',
            facebookLink: sold ? customer().url : '', buyer: sold ? values.buyer.trim() : '', note: values.note
          };
          const what = [body.notion && (sold ? 'ghi giao dịch và nối khách trên Notion' : 'XOÁ món trên Notion'),
            body.drive && (sold ? 'chuyển thư mục sang Đã Bán' : 'XOÁ thư mục ảnh trên Drive')].filter(Boolean);
          if (!confirm(one ? `Ghi bán 1 cây “${pv.name}”? ${pv.qty - 1} cây còn lại bán tiếp.` : `${complete ? 'Lưu bổ sung cho' : sold ? 'Ghi đã bán' : 'Xoá'} “${pv.name}”?${complete ? '' : '\n– Ngừng đăng món'}${what.map(w => '\n– ' + w).join('')}${sold ? '' : '\n(Notion và Drive giữ trong Thùng rác 30 ngày)'}`)) return;
          if (sold) values.date = body.date;
          last = body;
        }

        pick.busy = true;
        const enabled = [...form.querySelectorAll('button, input, select')].filter(el => !el.disabled);
        const label = submit.textContent;
        for (const el of enabled) el.disabled = true;
          ButtonUI.busy(submit, true);
        submit.textContent = sold ? 'Đang ghi…' : 'Đang xoá…';
        try {
          const r = await api('/api/post/waiting/remove', 'POST', body);
          if (r.recordOrderId) {
            pick.busy = false;
            pick.refresh = true;
            pwClose();
            saleRecord.view(r.recordOrderId, pick.trigger);
            return;
          }
          const steps = retry ? result.steps.map(x => r.steps.find(y => y.key === x.key) || x) : r.steps;
          const ok = steps.every(x => x.ok);
          pick.busy = false;
          pick.refresh = true;
          draw(reason, { ok, steps });
          ($('#pw_rm button[type=submit]') || $('#pw_rm [data-x=close]')).focus();
          flash(ok ? (complete ? 'Đã lưu bổ sung' : sold ? 'Đã ghi đã bán' : 'Đã xoá món') : 'Có bước chưa xong – xem chi tiết');
        } catch (e) {
          pick.busy = false;
          submit.textContent = label;
          for (const el of enabled) el.disabled = false;
          if (sold) updateSale();
          submit.focus();
          flash('Lỗi: ' + e.message);
        } finally { ButtonUI.busy(submit, false); }
      };
    };

    draw();
    $('#pw_dlg').hidden = false;
    $('#pw_dT').focus();
  }

  /* chọn thư mục cho 1 món */
  function pwOpenPick(itemId, { row, dirs = PW?.dirs, orderId = 0, onClose, trigger } = {}) {
    const r = row || PW.rows.find(x => x.id === itemId) || { id: itemId, name: (PW.warns.find(w => w.itemId === itemId) || {}).text || itemId, dir: '' };
    pwPick = { itemId, q: '', onClose, trigger }; const dlg = $('#pw_dlg'); dlg.hidden = false;
    const draw = () => {
      const q = pwPick.q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
      const key = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
      const ds = dirs.filter(d => !q || key(d.dir).includes(q)).sort((a, b) => (a.where === b.where ? 0 : a.where === 'kho' ? -1 : 1) || a.dir.localeCompare(b.dir));
      $('#pw_dBody').innerHTML = `<h3 id="pw_dT">${svgIco('folder')} Thư mục ảnh cho “${esc(r.name)}”</h3>
        <input id="pw_q" placeholder="Gõ để lọc tên thư mục…" value="${esc(pwPick.q)}" autocomplete="off">
        <div class="pw-dirs">${ds.map(d => `<button class="pw-dir${d.dir === r.dir ? ' on' : ''}" data-d="${esc(d.dir)}"><span>${d.where === 'ban' ? '<i class="dot" style="background:var(--ban)"></i>Đã Bán' : '<i class="dot ok"></i>Kho'} · ${esc(d.catName)}</span><b>${esc(d.name)}</b><span class="mut">${d.n} ảnh</span></button>`).join('') || '<p class="mut">Không có thư mục khớp.</p>'}</div>
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2)">
          <div class="row"><button class="btn" data-x="none" title="Món này không cần ảnh / không đăng ảnh">Món này không có thư mục</button>${orderId ? '' : '<button class="btn danger" data-confirm="Bỏ thư mục đã chọn để app tự dò theo tên món?" data-x="auto" title="Bỏ lựa chọn tay, để app tự dò theo tên">Để app tự dò</button>'}</div>
          <button class="btn" data-x="close">Đóng</button></div>`;
      const qi = $('#pw_q'); qi.oninput = () => { pwPick.q = qi.value; draw(); const n = $('#pw_q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
      $$('#pw_dBody .pw-dir').forEach(b => b.onclick = ButtonUI.action(() => pwSet(itemId, b.dataset.d, orderId)));
      $('#pw_dBody [data-x="none"]').onclick = ButtonUI.action(() => pwSet(itemId, '', orderId));
      const auto = $('#pw_dBody [data-x="auto"]');
      if (auto) auto.onclick = ButtonUI.action(() => pwSet(itemId, null));
      $('#pw_dBody [data-x="close"]').onclick = pwClose;
    };
    draw(); setTimeout(() => $('#pw_q') && $('#pw_q').focus(), 30);
  }
  window.pwOpenPick = pwOpenPick;
  window.pwSalePhotos = (order, data, onClose) => {
    const otherDirs = new Set(data.rows.filter(r => r.id !== order.itemId && r.dir).map(r => r.dir.toLowerCase()));
    pwOpenPick(order.itemId, {
      row: data.rows.find(r => r.id === order.itemId) || { name:order.itemName, dir:'' },
      dirs: data.dirs.filter(d => d.where === 'kho' && !otherDirs.has(d.dir.toLowerCase())),
      orderId: order.id, onClose
    });
  };
  /* v4.3.14: tạo thư mục Kho/<loại>/<tên món> trên Drive cho món chưa có thư mục */
  async function pwMkdir(itemId, btn, cat = '') {
    if (btn) btn.disabled = true;
    try {
      const r = await api('/api/drive/create', 'POST', { itemId, cat });
      if (r.needCat) {
        $('#pw_dlg').hidden = false;
        $('#pw_dBody').innerHTML = `<h3 id="pw_dT">${svgIco('folder')} “${esc(r.name)}” thuộc loại nào?</h3><p class="mut">App không đoán được loại từ chữ đầu tên. Chọn thư mục loại trong Kho:</p>
          <div class="pw-dirs">${r.cats.map(c => `<button class="pw-dir" data-cat="${esc(c)}"><b>${esc(c)}</b></button>`).join('') || '<p class="mut">Kho chưa có thư mục loại nào.</p>'}</div>
          <div class="row" style="justify-content:flex-end"><button class="btn" data-x="close">Đóng</button></div>`;
        $$('#pw_dBody [data-cat]').forEach(b => b.onclick = () => { pwClose(); pwMkdir(itemId, null, b.dataset.cat); });
        $('#pw_dBody [data-x="close"]').onclick = pwClose;
        return;
      }
      flash(r.created ? 'Đã tạo thư mục ' + r.dir + ' – bỏ ảnh vào là xong' : 'Thư mục đã có sẵn, đã nối: ' + r.dir);
      await pwLoad();
    } catch (e) { flash('Lỗi: ' + e.message); }
    finally { if (btn) btn.disabled = false; }
  }
  async function pwSet(itemId, dir, orderId) {
    const pick = pwPick;
    if (!pick || pick.busy) return;
    pick.busy = true;
    try {
      await api('/api/drive/link', 'POST', { itemId, dir, orderId });
      pick.busy = false;
      pwClose();
      flash(dir === null ? 'Đã để app tự dò thư mục' : dir ? 'Đã nối thư mục' : 'Đã ghi: món không có thư mục');
      if (!orderId) await pwLoad();
    } catch (e) { flash('Lỗi: ' + e.message); }
    finally { pick.busy = false; }
  }
  function pwClose() {
    const pick = pwPick;
    if (pick?.busy) return;
    pwPick = null;
    $('#pw_dlg').hidden = true;
    if (pick?.trigger?.isConnected) pick.trigger.focus();
    else if ($('#pw_dBody .pw-reorg')) $('#pw_reorg').focus();
    if (pick?.refresh) {
      $('#pw_chips .on')?.focus();
      pwLoad();
    }
    pick?.onClose?.();
  }
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#pw_dlg').hidden) { ev.stopPropagation(); pwClose(); } }, true);
  $('#pw_dlg').addEventListener('click', ev => { if (ev.target.id === 'pw_dlg') pwClose(); });
  $('#pw_saleScan').onclick = async () => {
    const button = $('#pw_saleScan');
    button.disabled = true; ButtonUI.busy(button, true);
    try {
      await api('/api/sales/check/refresh', 'POST', {});
      await pwCheckLoad();
    } catch (e) { flash('Lỗi: ' + e.message); }
    finally { button.disabled = !!CHECK.checking; ButtonUI.busy(button, !!CHECK.checking); }
  };
  for (const button of $$('#po_saleBtn, #pc_saleTask')) button.addEventListener('click', window.pwSaleOpen);
})();
