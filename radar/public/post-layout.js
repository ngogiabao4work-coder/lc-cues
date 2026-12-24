'use strict';

// Giao diện Đăng bài. Dùng dữ liệu đã đọc, không tạo lịch hay gửi yêu cầu đăng.
const postLayout = (() => {
  const normalize = value => String(value || '').normalize('NFD')
    .replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
  const codeOf = dir => String(dir || '').split(/[\\/]/).pop().match(/^\s*(K?\d{1,4})\s+(?=\S)/i)?.[1].toLowerCase() || '';
  // Chỉ giữ mã thư mục. Không đọc Drive khi mở màn hình hoặc gõ tìm tên.
  let codes = new Map(), codesAt = 0, readingCodes = false;
  function rememberCodes(rows) {
    codes = new Map(rows.map(row => [row.id,codeOf(row.dir)]));
    codesAt = Date.now();
  }
  async function loadCodes() {
    if (readingCodes || Date.now() - codesAt < 30000) return;
    readingCodes = true;
    try {
      const data = await api('/api/drive','GET',null,true);
      rememberCodes(data.rows);
      filterJobs();
    } catch {
      flash('Chưa đọc được mã kho. Em vẫn có thể tìm theo tên.');
    } finally { readingCodes = false; }
  }
  const controls = $('#po_controlsDetails');
  const post = $('#post');
  const create = $('#po_quickCreate');
  create.addEventListener('click', () => {
    if (poEd) {
      poSubGo('jobs');
      $('#po_edT').focus({preventScroll:true});
    } else poEdit();
  });
  $('#po_drafts').onclick = ButtonUI.action(async () => {
    try { await loadPost(true); }
    catch (e) { return flash(e.message,5000,true); }
    if (tab !== 'post' || !PO) return;
    const jobs = PO.jobs.filter(j=>!j.active && !j.saleOrderId && j.status!=='daban');
    const dialog = document.createElement('dialog');
    dialog.className = 'wh-dialog';
    dialog.setAttribute('aria-label','Bản nháp và bài đang tắt');
    dialog.innerHTML = `<div class="wh-tools"><h2>Bản nháp và bài đang tắt</h2><button class="btn" aria-label="Đóng">${svgIco('x')}</button></div>
      ${jobs.map(j=>`<button class="po-resume" data-id="${j.id}"><b>${esc(j.title || 'Chưa đặt tên')}</b>
        <small>${j.kind==='tong'?'Bài tổng':j.kind==='kygui'?'Ký gửi':'Bài đơn'} · ${esc(accName(j.acc))}</small></button>`).join('') || '<p>Chưa có bài nào được lưu ở trạng thái tắt.</p>'}`;
    dialog.onclose = () => dialog.remove();
    dialog.onclick = e=>{
      const button = e.target.closest('button');
      if (!button) return;
      dialog.close();
      if (button.dataset.id && PO.jobs.some(j=>j.id===Number(button.dataset.id))) poEdit(Number(button.dataset.id));
    };
    document.body.append(dialog);
    dialog.showModal();
  });
  let backTo = null;
  let jobIndex = new Map(), groupIndex = new Map();
  function status(data) {
    create.disabled = false;
    const running = data.accs.filter(a => a.busy).length;
    const paused = data.accs.filter(a => a.pausedUntil > Date.now()).length;
    const on = data.settings.on;
    const el = $('#po_status');
    el.dataset.state = paused ? 'paused' : running || on ? 'on' : 'off';
    const parts = [on ? 'Tự chạy bật' : 'Tự chạy tắt'];
    if (running) parts.push(running + ' đang chạy');
    if (paused) parts.push(paused + ' tạm nghỉ');
    el.textContent = parts.join(' · ');
    if (controls.open) poAccs();
  }
  // Chỉ dựng phần đang xem. Giữ tìm kiếm và bộ lọc khi dữ liệu nền thay đổi.
  function show(pane) {
    if (!PO) return;
    create.hidden = pane === 'tong' && !poEd;
    if (pane === 'jobs' && !poEd) {
      jobIndex = new Map(PO.jobs.map(j => [String(j.id), {item:j.itemId, text:normalize([j.title, j.item?.name, codeOf(j.srcDir)].join(' '))}]));
      postJobs.draw();
    }
    if (pane === 'lists') {
      groupIndex = new Map(PO.lists.map(l => [String(l.id),
        normalize([l.name, ...(l.groups || []).map(g => g.name || g.gid)].join(' '))]));
      poLists();
    }
    if (pane === 'rep' && $('#po_history').open) poRuns();
  }
  function edit(open) {
    const library = $('#po_library');
    create.querySelector('span').textContent = open ? 'Soạn tiếp' : 'Tạo bài';
    if (open) {
      postJobs.editorStats(poEd);
      if (library.contains(document.activeElement)) {
        backTo = document.activeElement.closest('[data-job-row]')?.dataset.jobRow || 'new';
      } else backTo = null;
      library.hidden = true;
      $('#po_edT').focus({preventScroll:true});
      window.scrollTo({top:0, behavior:'instant'});
    } else {
      library.hidden = false;
      show('jobs');
      const target = backTo && backTo !== 'new' && $$('#po_jobs tr[data-job-row]').find(
        row => !row.hidden && row.dataset.jobRow === backTo
      )?.querySelector('[title="Sửa"]');
      (target || $('#po_new')).focus({preventScroll:true});
      (target || $('#po_library')).scrollIntoView({block:'nearest', behavior:'instant'});
      backTo = null;
    }
  }
  function filter(rows, match, empty) {
    let count = 0;
    for (const row of rows) {
      row.hidden = !match(row);
      if (!row.hidden) count++;
    }
    $(empty).hidden = !rows.length || count > 0;
  }
  function filterJobs() {
    const query = normalize($('#po_find').value), state = $('#po_filter').value, source = $('#po_source').value;
    const account = $('#po_account').value;
    const filters = Number(!!account) + Number(!!source);
    $('#po_jobMore').textContent = filters ? 'Thêm · ' + filters : 'Thêm';
    const numeric = /^k?\d{1,4}$/.test(query);
    if (numeric) loadCodes();
    filter($$('#po_jobs [data-job-row]'), row => {
      const job = jobIndex.get(row.dataset.jobRow);
      if (state && state !== row.dataset.state) return false;
      if (account && account !== row.dataset.account) return false;
      if (source && source !== row.dataset.source) return false;
      return !query || job?.text.includes(query) || (numeric && codes.get(job?.item)?.includes(query));
    }, '#po_empty');
  }
  function filterLists() {
    const query = normalize($('#po_groupFind').value);
    filter($$('#po_lists [data-list-row]'), row =>
      !query || groupIndex.get(row.dataset.listRow)?.includes(query), '#po_groupEmpty');
  }
  function filterWaiting(rows) {
    if (Array.isArray(rows)) rememberCodes(rows);
    const query = normalize($('#pw_find').value);
    filter($$('#pw_list .pw-card'), row => !query ||
      normalize(row.querySelector('.pw-h b')?.textContent || row.textContent).includes(query) ||
      codes.get(row.querySelector('[data-record-sale]')?.dataset.recordSale)?.includes(query), '#pw_empty');
  }
  function toggleList(id) {
    poOpenList = poOpenList === id ? null : id;
    poLists();
    $('#po_lists [data-list-row="' + id + '"] .po-list-toggle')?.focus({preventScroll:true});
  }
  $('#po_find').addEventListener('input', filterJobs);
  $('#po_filter').addEventListener('change', filterJobs);
  $('#po_source').addEventListener('change', filterJobs);
  $('#po_groupFind').addEventListener('input', filterLists);
  $('#pw_find').addEventListener('input', filterWaiting);
  controls.addEventListener('toggle', () => { if (PO && controls.open) poAccs(); });
  $('#po_activity').addEventListener('toggle', e => { if (e.target.open) poMy(); });
  $('#po_history').addEventListener('toggle', e => { if (e.target.open && PO) poRuns(); });
  // Popover gốc hỗ trợ Escape, bấm ngoài để đóng và không bị bảng cắt.
  let activeMenu;
  function positionMenu() {
    const menu = activeMenu;
    if (!menu?.isConnected) return;
    const anchor = menu.previousElementSibling;
    const r = anchor.getBoundingClientRect();
    if ((r.top >= innerHeight || r.bottom <= 0) && menu.matches(':popover-open')) return menu.hidePopover();
    menu.style.right = Math.max(8, Math.min(document.documentElement.clientWidth - 208, document.documentElement.clientWidth - r.right)) + 'px';
    const above = r.bottom + 200 > innerHeight && r.top > innerHeight - r.bottom;
    menu.style.top = above ? 'auto' : (r.bottom + 4) + 'px';
    menu.style.bottom = above ? (innerHeight - r.top + 4) + 'px' : 'auto';
    menu.style.maxHeight = Math.max(80, (above ? r.top : innerHeight - r.bottom) - 12) + 'px';
  }
  post.addEventListener('beforetoggle', e => {
    if (!e.target.matches('.po-menu')) return;
    activeMenu = e.newState === 'open' ? e.target : null;
    if (activeMenu) positionMenu();
  }, true);
  function closeMenu() { if (activeMenu?.matches(':popover-open')) activeMenu.hidePopover(); }
  post.addEventListener('click', e => { if (e.target.closest('.po-menu button')) closeMenu(); });
  window.addEventListener('scroll', positionMenu, {passive:true});
  window.addEventListener('resize', positionMenu);
  return {show, edit, status, filterJobs, filterWaiting, filterLists, toggleList};
})();
