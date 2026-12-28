'use strict';

// Giao diện Kênh Facebook. Dùng dữ liệu đã đọc, không tạo lịch hay gửi yêu cầu đăng.
const postLayout = (() => {
  const controls = $('#po_controlsDetails');
  const post = $('#post');
  const create = $('#po_quickCreate');
  create.addEventListener('click', () => {
    if (poEd) {
      poSubGo('jobs');
      $('#po_edT').focus({preventScroll:true});
    } else poEdit();
  });
  let backTo = null;
  let jobIndex = new Map();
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
    navBadge($('#po_subWait'), data.waiting, 'món chờ lên bài');
    navBadge($('#po_subRep'), data.reviewCount, 'lượt gửi cần đối soát');
    if (controls.open) accHealth.draw();
    postMix.draw();
  }
  // Chỉ dựng phần đang xem. Giữ tìm kiếm và bộ lọc khi dữ liệu nền thay đổi.
  function show(pane) {
    if (!PO) return;
    create.hidden = pane === 'tong' && !poEd;
    if (pane === 'jobs' && !poEd) {
      jobIndex = new Map(PO.jobs.map(j => [String(j.id), {code:j.code, name:[j.title, j.item?.name].join(' ')}]));
      postJobs.draw();
    }
    if (pane === 'lists') window.postGroups?.draw();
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
  function filter(rows, match) {
    let count = 0;
    for (const row of rows) {
      row.hidden = !match(row);
      if (!row.hidden) count++;
    }
    $('#po_empty').hidden = !rows.length || count > 0;
  }
  function filterJobs() {
    const match = itemMatch($('#po_find').value), state = $('#po_filter').value, source = $('#po_source').value;
    const account = postJobs.account();
    $('#po_jobMore').textContent = source ? 'Thêm · 1' : 'Thêm';
    filter($$('#po_jobs [data-job-row]'), row => {
      if (state ? state !== row.dataset.state : row.dataset.state === 'sold') return false;
      if (account && account !== row.dataset.account) return false;
      if (source && source !== row.dataset.source) return false;
      return match(jobIndex.get(row.dataset.jobRow) || {});
    });
  }
  $('#po_find').addEventListener('input', filterJobs);
  $('#po_filter').addEventListener('change', filterJobs);
  $('#po_source').addEventListener('change', filterJobs);
  controls.addEventListener('toggle', () => { if (controls.open) accHealth.draw(); });
  $('#po_activity').addEventListener('toggle', e => { if (e.target.open) poMy(); });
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
  document.addEventListener('beforetoggle', e => {
    if (!e.target.matches('.po-menu')) return;
    activeMenu = e.newState === 'open' ? e.target : null;
    if (activeMenu) positionMenu();
  }, true);
  function closeMenu() { if (activeMenu?.matches(':popover-open')) activeMenu.hidePopover(); }
  document.addEventListener('click', e => { if (e.target.closest('.po-menu button')) closeMenu(); });
  window.addEventListener('scroll', positionMenu, {passive:true});
  window.addEventListener('resize', positionMenu);
  return {show, edit, status, filterJobs};
})();
