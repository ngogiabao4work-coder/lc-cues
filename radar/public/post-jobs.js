// Bài đơn và ký gửi. Bài tổng có danh sách và bộ lọc riêng.
const postJobs = (() => {
  const list = $('#po_jobs');
  let selected = '';
  try { selected = localStorage.getItem('lcr_jobacc') || ''; } catch {}

  const closed = j => j.status === 'daban' || !!j.saleOrderId;
  const LACK_PHOTO = 'Chưa gắn ảnh vào bài';
  function accounts(jobs) {
    const accs = [{ id: '', name: 'Tất cả' }, ...PO.settings.accs];
    if (!accs.some(a => a.id === selected)) selected = '';
    accChips('#po_account', accs.map(a => {
      const rows = jobs.filter(j => !closed(j) && (!a.id || j.acc === a.id));
      return { id: a.id, name: a.name, note: rows.filter(j => j.active).length + '/' + rows.length };
    }), selected, id => {
      selected = id;
      try { localStorage.setItem('lcr_jobacc', selected); } catch {}
      postLayout.filterJobs();
    });
  }

  const NO_PHOTO = 'Bài chưa có ảnh, thư mục của món cũng chưa có ảnh nào';
  /* Thư mục ảnh của món có gì để gắn không. Chưa đọc được thì coi như trống, để còn hỏi. */
  async function folderEmpty({ id, kind, itemId }) {
    if (kind === 'kygui' ? !id : !itemId) return true;
    const query = new URLSearchParams(kind === 'kygui' ? { jobId: id } : { itemId });
    const folder = await api('/api/post/drive-photos?' + query, 'GET', null, true).catch(() => null);
    return !folder?.photos?.length;
  }
  async function active(id, on, box) {
    const j = PO.jobs.find(j => j.id === id), back = () => { if (box) box.checked = !on; };
    if (box) box.disabled = true;
    try {
      if (on && !j.images.length && await folderEmpty(j) && !confirm(NO_PHOTO + '. Vẫn bật đăng?')) return back();
      const { photosAdded } = await api('/api/post/job/active', 'POST', { id, on }, true);
      if (photosAdded) flash(`Đã gắn ${photosAdded} ảnh từ thư mục của món`);
    } catch (e) {
      back();
      flash('Chưa lưu được: ' + e.message, 6000, true);
    } finally { if (box) box.disabled = false; }
    await loadPost();
  }

  function issue(j) {
    if (j.refused && j.active) return j.refused;
    if (j.autoIssue && j.active && j.itemId) return j.autoIssue;
    if (j.priceMissing || (j.kind === 'kygui' && !j.price)) return 'Thiếu giá';
    if (j.active && !j.images.length) return LACK_PHOTO;
    if (!j.accNow) return 'Không tài khoản nào đăng được';
    if (j.groupMode !== 'auto' && !j.lists.length) return 'Chưa chọn nhóm';
    if (!j.nGroups) return 'Không có nhóm phù hợp';
    if (j.active && j.autoIssue) return j.autoIssue;
    if (j.timeMode === 'manual' && (!j.times.length || !j.days.length)) return 'Chưa chọn lịch đăng';
    if (j.note) return j.note;
    return j.priceWarnings?.length ? 'Kiểm tra giá trong caption' : '';
  }

  function results(j) {
    if (!j.posts) return '<span class="mut">Chưa có bài xác nhận</span>';
    let last = '';
    if (j.lastAt) {
      const date = new Date(j.lastAt).toDateString();
      const day = new Date();
      const today = day.toDateString();
      day.setDate(day.getDate() - 1);
      const when = date === today ? hhmm(j.lastAt) + ' hôm nay'
        : date === day.toDateString() ? hhmm(j.lastAt) + ' hôm qua' : hm(j.lastAt);
      last = `<small class="mut">Gần nhất ${when}</small>`;
    }
    return `${j.posts} bài lên · <span class="${j.buyers ? 'up' : ''}">${j.buyers} khách hỏi</span>${last}`;
  }

  function sale(j, sold, consign) {
    // Ký gửi có công nợ với chủ, luôn mở Chi tiết ký gửi.
    if (consign) return `<button class="btn" title="Bán, trả chủ hoặc sửa giá ký gửi" data-task="kgDetail:${j.id}" onclick="ButtonUI.run(this, () => kgDetail(${j.id}))">Bán / trả chủ</button>`;
    if (j.saleOrderId) return `<button class="btn" onclick="ButtonUI.run(this, () => saleRecord.view(${j.saleOrderId},this.parentElement.previousElementSibling))">Xem đơn bán</button>`;
    if (!sold && !j.itemId) return '';
    return `<button class="btn" data-task="poSold:${j.id},${!sold},this" onclick="ButtonUI.run(this, () => poSold(${j.id},${!sold},this.parentElement.previousElementSibling))">${sold ? 'Bán lại' : 'Ghi bán'}</button>`;
  }

  function menu(j, sold, consign) {
    return `<button type="button" class="btn po-job-more" popovertarget="po_more_${j.id}" title="Thêm thao tác cho ${esc(j.title)}">Thêm ${svgIco('chevron-down')}</button>
      <div popover id="po_more_${j.id}" class="po-menu" role="group" aria-label="Thao tác khác">
        ${sale(j, sold, consign)}
        ${sold ? '' : `<button class="btn" onclick="postMove.open(${j.id})">Chuyển tài khoản</button>`}
        ${j.priceWarnings?.length ? `<button class="btn" data-fix-price="${j.id}">Sửa caption</button>` : ''}
        ${consign ? '' : `<button class="btn" data-task="poCopy:${j.id}" onclick="ButtonUI.run(this, () => poCopy(${j.id}))">Sao chép</button>
        <button class="btn del" data-task="poDel:${j.id}" onclick="ButtonUI.run(this, () => poDel(${j.id}))">Xoá bài</button>`}
      </div>`;
  }

  function row(j) {
    const sold = closed(j);
    const kg = j.kind === 'kygui', consign = kg && !!j.srcDir;
    const locked = consign && sold;
    const noPrice = consign && !j.price && !j.active;
    const title = esc(j.title || j.item?.name || 'Chưa đặt tên');
    const price = kg ? j.price : j.item?.price;
    const accountName = j.accNow && j.accNow !== j.acc && !sold
      ? 'Đang dùng ' + esc(accName(j.accNow)) : esc(accName(j.acc));
    const warn = sold ? '' : issue(j);
    const missing = sold || !j.active ? [] : PO.settings.accs.filter(a => !String(j.captions[a.id] || '').trim()).map(a => a.name);
    const photo = j.images?.[0]
      ? `<img src="/drive-thumb?${esc(new URLSearchParams({ w: 160, job: j.id, f: j.images[0] }))}" alt="" width="56" height="56" loading="lazy">`
      : '<span class="po-job-nopic">Chưa có ảnh</span>';
    return `<tr data-job-row="${j.id}" data-state="${sold ? 'sold' : j.active ? 'on' : 'off'}" data-source="${kg ? 'kg' : 'own'}" data-account="${esc(j.acc)}">
      <td><input type="checkbox" title="${noPrice ? 'Cần nhập giá bán trước' : 'Bật/tắt'}" aria-label="Bật đăng ${title}" ${j.active ? 'checked' : ''} ${sold || noPrice ? 'disabled' : ''} onchange="postJobs.active(${j.id},this.checked,this)"></td>
      <td><div class="po-job-item">${photo}<div>
        ${locked ? `<b>${title}</b>` : `<a href="#post/jobs/${j.id}" title="Sửa" class="po-job-name">${title}</a>`}
        ${kg ? poTag('Ký gửi', 'khac') : ''} ${sold ? poTag(locked ? 'Đã đóng' : 'Đã bán', 'mua') : ''}
        <small class="mut">${accountName}${price > 0 ? ' · ' + Number(price).toLocaleString('vi-VN') + ' ₫' : ''}${missing.length ? ' · Chưa có caption cho ' + esc(missing.join(', ')) : ''}</small>
        ${warn ? `<small class="down">${esc(warn)}${warn === j.refused ? ` <button type="button" class="btn btn-sm" data-refused="${j.id}">Xem chỗ cần sửa</button>` : warn === LACK_PHOTO ? ` <button type="button" class="btn btn-sm" onclick="ButtonUI.run(this, () => postJobs.active(${j.id},true))">Gắn ảnh từ thư mục</button>` : ''}</small>` : ''}
      </div></div></td>
      <td>${results(j)}</td>
      <td>${locked ? '' : `<div class="po-job-do"><button type="button" class="btn" aria-label="Sửa bài ${title}" onclick="poEdit(${j.id})">Sửa</button>${menu(j, sold, consign)}</div>`}</td>
    </tr>`;
  }

  function draw() {
    const jobs = PO.jobs.filter(j => j.kind !== 'tong');
    accounts(jobs);
    if (!jobs.length) {
      list.innerHTML = '<p class="mut">Chưa có bài đăng. Chọn Tạo bài để bắt đầu.</p>';
    } else {
      if (!list.querySelector('tbody')) list.innerHTML = `<table aria-label="Bài đăng">
        <thead><tr><th>Bật</th><th>Món</th><th>Hiệu quả</th><th>Thao tác</th></tr></thead><tbody></tbody></table>`;
      syncRows(list.querySelector('tbody'), jobs, j => j.id, row, (_, html) => html, 'jobRow');
    }
    postLayout.filterJobs();
  }

  list.addEventListener('click', e => {
    const refused = e.target.closest('[data-refused]');
    if (refused) return postRefused.open(Number(refused.dataset.refused));
    const link = e.target.closest('.po-job-name');
    if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    poEdit(Number(link.closest('tr').dataset.jobRow));
  });

  // Mở liên kết tên món ở tab mới sau khi dữ liệu bài đăng đã về.
  async function open(id) {
    await loadPost(true);
    if (tab !== 'post' || poSub !== 'jobs' || poEd) return;
    if (!list.querySelector(`[data-job-row="${id}"] .po-job-name`)) {
      return flash('Bài không còn trong danh sách chỉnh sửa.', 5000, true);
    }
    poEdit(id);
  }

  // Từ Khách hỏi, Trang chủ: món đã bật đăng thì tới thẳng dòng của bài.
  async function reveal(itemId) {
    show('post', 'jobs');
    if (poEd) return;
    await loadPost(true);
    const job = PO.jobs.find(j => j.kind !== 'tong' && j.itemId === itemId && j.active);
    if (!job) return flash('Món này đang nằm trong bài tổng.');
    for (const id of ['po_find', 'po_filter', 'po_source']) $('#' + id).value = '';
    selected = '';
    draw();
    const row = list.querySelector(`[data-job-row="${job.id}"]`);
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  function nextTime(j) {
    if (j.timeMode !== 'manual' || !j.active || !j.times.length || !j.days.length) return null;
    const now = new Date();
    const times = [...j.times].sort();
    for (let offset = 0; offset < 8; offset++) {
      const date = new Date(now);
      date.setDate(date.getDate() + offset);
      if (!j.days.includes(date.getDay())) continue;
      for (const time of times) {
        const [h, m] = time.split(':').map(Number);
        date.setHours(h, m, 0, 0);
        if (date > now) return date;
      }
    }
  }

  function editorStats(j) {
    const next = nextTime(j);
    $('#pe_next').textContent = next ? '· Tới ' + hm(next) : '';
    $('#pe_due').textContent = j.id ? `· ${j.due} nhóm tới hạn` : '';
  }
  return { draw, open, reveal, active, folderEmpty, NO_PHOTO, editorStats, account: () => selected };
})();
