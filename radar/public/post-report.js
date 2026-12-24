'use strict';

(() => {
  const el = id => document.getElementById(id);
  const review = el('po_review'), filter = el('po_repStatus'), output = el('po_rep');
  const reportData = el('po_reportData'), reportNotice = el('po_reportNotice');
  let period = 'today', offset = 0, reportSeq = 0, reviewSeq = 0, reviewId = 0;
  let refreshAt = 0, reportKey = '', reviewKey = '', displayedPeriod = '';

  const number = new Intl.NumberFormat('vi-VN');
  const clock = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' });
  const stamp = t => clock.format(t);
  const displayPost = row => row.status === 'ok' && !row.link ? 'khong_ro' : row.status;
  const reason = s => String(s || '').replace(/\s*· ảnh: \S+/g, '');
  const openLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const groupLink = gid => `https://www.facebook.com/groups/${encodeURIComponent(gid)}/`;

  function renderReport(r) {
    const firstDay = r.dayKeys[0].split('-').reverse().join('/');
    const lastDay = r.dayKeys.at(-1).split('-').reverse().join('/');
    el('po_reportPeriod').textContent = firstDay === lastDay ? firstDay : firstDay + ' – ' + lastDay;
    el('po_reportMatching').textContent = number.format(r.matched) + ' lượt' +
      (r.filter ? ' · ' + filter.selectedOptions[0].textContent.trim() : '');
    const attempts = r.attempts.map(row => {
      const status = displayPost(row);
      const source = { facebook: 'mã Facebook', radar: 'Radar', manual: 'dán tay' }[row.confirmationSource];
      const detail = row.reason || (status === 'cho_duyet' ? 'Lượt gửi đã được ghi nhận là chờ duyệt.' : '');
      return `<tr role="row" data-attempt-id="${row.id}"><td role="cell">${stamp(row.postedAt)}<div class="po-report-meta">${esc(row.accName)}</div></td>
        <td role="cell"><b>${esc(row.title || 'Bài đăng')}</b><div class="po-report-meta">${esc(row.groupName || row.gid || 'Chưa rõ nhóm')}</div></td>
        <td role="cell">${poTag(...(POST_ST[status] || POST_ST.khong_ro))}
          ${row.publishedAt ? `<div class="po-report-meta">Giờ lên${row.confirmationSource === 'radar' ? ' (ước lượng)' : ''} ${stamp(row.publishedAt)}</div>` : ''}
          ${row.confirmedAt ? `<div class="po-report-meta">App xác nhận ${stamp(row.confirmedAt)}${source ? ' · ' + source : ''}</div>` : ''}</td>
        <td role="cell">${detail ? esc(reason(detail)) : ''}
          ${row.reviewNote ? `<div class="po-report-meta">${esc(row.reviewNote)}</div>` : ''}
          ${row.reviewedAt && !row.confirmedAt ? `<div class="po-report-meta">Kiểm tra ${stamp(row.reviewedAt)}</div>` : ''}
          ${row.fixText ? `<button class="btn" type="button" data-copy-text="${esc(row.fixText)}" style="margin:var(--s1) 0">Chép caption gốc</button>` : ''}
          ${row.link ? `<div>${openLink(row.link, 'Mở bài Facebook')}</div>` :
            ['cho_duyet', 'khong_ro'].includes(status) ? `<button class="btn" type="button" data-open-review="${row.id}" style="margin-top:var(--s1)">Đối soát</button>` : ''}</td></tr>`;
    }).join('');
    output.innerHTML = attempts ? `<div class="po-report-table"><table role="table" aria-labelledby="po_reportListTitle"><thead role="rowgroup"><tr role="row"><th scope="col">Giờ gửi</th><th scope="col">Món và nhóm</th>
      <th scope="col">Kết quả</th><th scope="col">Chi tiết và link bài</th></tr></thead><tbody role="rowgroup">${attempts}</tbody></table></div>` :
      `<p class="mut">${r.filter === 'review' ? 'Kỳ này không có lượt cần đối soát.' : 'Kỳ này chưa có lượt gửi thuộc trạng thái đã chọn.'}</p>`;
    if (r.more || r.offset) output.insertAdjacentHTML('beforeend', `<div class="row po-report-actions"><button type="button" class="btn" data-offset="${Math.max(0,r.offset - r.limit)}" ${r.offset ? '' : 'disabled'}>Trang trước</button>
      <span class="mut">${r.offset + 1}–${r.offset + r.attempts.length} / ${number.format(r.matched)}</span><button type="button" class="btn" data-offset="${r.offset + r.limit}" ${r.more ? '' : 'disabled'}>Trang sau</button></div>`);
    const whyRows = (r.uncertainWhy || []).map(w => `<li>${esc(w.accName)}: ${esc(reason(w.why))} · <b>${w.n}</b></li>`).join('');
    const stopped = (r.beforeSend || []).map(row => `<li>${esc(reason(row.msg))} · <b>${row.n}</b></li>`).join('');
    el('po_reportWhy').innerHTML = (whyRows ? `<details class="po-report-section"><summary>Vì sao có lượt chưa rõ</summary><ul>${whyRows}</ul></details>` : '') +
      (stopped ? `<details class="po-report-section"><summary>Lượt dừng trước khi gửi</summary><ul>${stopped}</ul></details>` : '');
  }

  function showReportNotice(text) {
    reportNotice.textContent = text;
    reportNotice.hidden = !text;
  }

  function loadReportList() {
    reportKey = '';
    el('po_reportMatching').textContent = 'Đang tải lượt gửi…';
    output.replaceChildren();
    poReport();
  }

  async function poReport(nextPeriod) {
    if (nextPeriod !== undefined) {
      period = String(nextPeriod);
      offset = 0;
    }
    const request = ++reportSeq;
    for (const b of el('po_rdays').querySelectorAll('button')) {
      const selected = b.dataset.d === period;
      b.classList.toggle('on', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    if (period !== displayedPeriod) {
      reportData.hidden = true;
      el('po_reportPeriod').textContent = '';
      showReportNotice('Đang tải lịch sử gửi…');
    }
    try {
      const query = new URLSearchParams({ compact: 1, days: period, offset, status: filter.value });
      const data = await api('/api/post/report?' + query, 'GET', null, true);
      if (request !== reportSeq) return;
      if (!data || !Array.isArray(data.attempts) || data.period !== period) {
        showReportNotice('Mở lại LC Radar để nạp lịch sử gửi.');
        return;
      }
      offset = data.offset;
      const { since, until, ...content } = data;
      const key = JSON.stringify(content);
      if (reportKey !== key) { renderReport(content); reportKey = key; }
      displayedPeriod = period;
      reportData.hidden = false;
      showReportNotice('');
    } catch {
      if (request !== reportSeq) return;
      reportData.hidden = true;
      displayedPeriod = reportKey = '';
      showReportNotice('Chưa tải được lịch sử gửi. Chọn lại khoảng ngày để thử lại.');
    }
  }

  function revealReportTarget(target, focus = target) {
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
    focus.focus({ preventScroll: true });
  }

  let opened = Promise.resolve(), goSeq = 0;
  function poReportOpen() { opened = Promise.all([poReport(), poReview()]); }
  // Đợi cả hai bảng vẽ xong mới cuộn, vì bảng Lịch sử gửi ở trên dài ra sẽ đẩy chỗ cần xem đi.
  async function poGoReview(id = 0) {
    const mine = ++goSeq, wanted = reviewId = Number(id) || 0;
    poSubGo('rep');
    await opened;
    if (mine !== goSeq || tab !== 'post' || poSub !== 'rep') return;
    const node = wanted && el('po-review-' + wanted);
    if (node) {
      node.open = true;
      return revealReportTarget(node, node.querySelector('summary'));
    }
    revealReportTarget(el('po_reviewPanel'), el('po_reviewTitle'));
    if (wanted) flash('Lượt gửi này đã rời danh sách đối soát.');
  }

  /* Trang chủ mở thẳng danh sách theo kỳ và trạng thái đang xem */
  function poGoHistory(nextPeriod, status = '') {
    period = String(nextPeriod);
    offset = 0;
    filter.value = status;
    show('post', 'rep');
    revealReportTarget(el('po_reportListTitle'));
  }

  async function poReview() {
    const request = ++reviewSeq;
    if (!review.textContent.trim()) review.textContent = 'Đang tải lượt gửi…';
    try {
      const query = reviewId ? '?' + new URLSearchParams({ focus: reviewId }) : '';
      const data = await api('/api/post/review' + query, 'GET', null, true);
      if (request !== reviewSeq) return;
      renderBulk(data.bulk, data.total);
      el('po_reviewAuto').textContent = data.auto ? 'Tự đối soát: ' + data.auto : '';
      if (document.activeElement?.closest('.po-review-row form')) return;
      const key = JSON.stringify([data.total, data.rows]);
      if (key !== reviewKey) {
        const open = new Map([...review.querySelectorAll('details[open]')].map(d => [d.id, d.querySelector('input')?.value || '']));
        review.innerHTML = data.rows.map(row => {
          const [label, color] = POST_ST[row.status === 'cho_duyet' ? 'cho_duyet' : 'khong_ro'];
          return `<details class="po-review-row" id="po-review-${row.id}"><summary><b>${esc(row.title || 'Bài đăng')}</b> · ${esc(row.groupName || row.gid || 'Chưa rõ nhóm')}
              · ${esc(row.accName)} · ${stamp(row.postedAt)} ${poTag(label,color)}</summary>
            <p class="po-review-caption">${esc(row.text)}</p>
            ${row.reason || row.reviewNote ? `<p class="po-report-meta">${esc(row.reviewNote || row.reason)}${row.reviewedAt ? ' · ' + stamp(row.reviewedAt) : ''}</p>` : ''}
            <div class="row po-report-actions">
              <button type="button" class="btn" data-check="${row.id}" ${row.checking ? 'disabled aria-busy="true"' : ''}>${row.checking ? 'Đang kiểm tra…' : 'Kiểm tra Facebook'}</button>
              ${openLink(groupLink(row.gid), 'Mở nhóm Facebook')}
            </div>
            <form data-review-id="${row.id}">
              <label for="po-link-${row.id}">Link bài đã lên</label>
              <input type="url" name="link" id="po-link-${row.id}" placeholder="https://www.facebook.com/groups/…" required>
              <div class="row po-report-actions"><button class="btn pri" name="status" value="ok">Xác nhận đã lên</button>
                <button class="btn danger" name="status" value="khong_len" formnovalidate>Xác nhận bài không lên</button></div>
              <span class="po-report-meta" role="status"></span>
            </form></details>`;
        }).join('') || '<p class="mut">Tất cả lượt gửi đã được đối soát.</p>';
        if (data.total > data.rows.length) review.insertAdjacentHTML('afterbegin', `<p class="mut">Đang hiện ${data.rows.length} / ${data.total} lượt chờ xử lý.</p>`);
        for (const [id, text] of open) {
          const details = el(id);
          if (details) { details.open = true; details.querySelector('input').value = text; }
        }
        reviewKey = key;
      }
      if (reviewId && !el('po-review-' + reviewId)) reviewId = 0;
    } catch {
      if (request === reviewSeq) { review.textContent = 'Chưa tải được lượt gửi. Bấm Làm mới để thử lại.'; reviewKey = ''; }
    }
  }

  let bulkRunning = false;
  function renderBulk(b, total) {
    const box = el('po_reviewBulk'), all = el('po_reviewAll'), skip = el('po_reviewSkip');
    bulkRunning = !!b?.running;
    all.disabled = bulkRunning || !total; skip.disabled = bulkRunning || !total;
    ButtonUI.busy(all, bulkRunning);
    all.textContent = bulkRunning ? 'Đang đối soát…' : `Đối soát hết ngay${total ? ' (' + total + ')' : ''}`;
    if (!b) { box.textContent = ''; return; }
    const done = Math.min(b.done, b.total);
    const percent = b.total ? Math.floor(100 * done / b.total) : 0;
    const label = bulkRunning ? 'Đang đối soát' : 'Đã đối soát' + (b.endedAt ? ' lúc ' + stamp(b.endedAt) : '');
    const notes = [
      b.viaRadar && 'Radar xác nhận ' + b.viaRadar + ' lượt',
      b.total && 'Tìm thấy ' + b.found + ' lượt',
      b.total && 'Chưa thấy ' + b.missing,
      b.skipped && 'Bỏ qua ' + b.skipped + ' nhóm do tài khoản tạm nghỉ hoặc đã gỡ',
      bulkRunning && b.current?.join(' · ')
    ].filter(Boolean);
    box.innerHTML = (b.total ? `<div class="review-count"><b>${esc(label)}</b><span>${done}/${b.total} nhóm · ${percent}%</span></div>
      <progress aria-label="Tiến độ đối soát" value="${done}" max="${b.total}"></progress>` : '') +
      esc(notes.join(' · ') || 'Không có nhóm nào cần đối soát.');
  }
  el('po_reviewAll').addEventListener('click', ButtonUI.action(async () => {
    try {
      const r = await api('/api/post/review/all', 'POST', {}, true);
      renderBulk(r.bulk, r.bulk?.posts);
      flash((r.bulk?.viaRadar ? `Radar xác nhận ${r.bulk.viaRadar} lượt. ` : '') + (r.bulk?.total ? `Đã xếp đối soát ${r.bulk.total} nhóm (${r.bulk.posts} lượt)` : 'Không còn nhóm nào cần mở Facebook đối soát'));
      refreshAt = 0; await poReview();
    } catch (err) { flash(err.message); }
  }));
  el('po_reviewSkip').addEventListener('click', ButtonUI.action(async () => {
    if (!confirm('Chuyển MỌI lượt đang chờ đối soát thành "Không tìm thấy"?\nNhóm sẽ được mở khoá để gửi lại. Các lượt này vẫn xem được trong Lịch sử gửi.')) return;
    try {
      const r = await api('/api/post/review/skip', 'POST', { confirm: true }, true);
      flash(`Đã bỏ qua ${r.n} lượt`);
      await Promise.all([poReview(), poReport(), loadPost()]);
    } catch (err) { flash(err.message); }
  }));
  output.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.copyText) return navigator.clipboard.writeText(button.dataset.copyText).then(() => flash('Đã chép caption gốc'), () => flash('Trình duyệt không cho chép. Mở lại app rồi thử lần nữa.'));
    if (button.dataset.openReview) return poGoReview(button.dataset.openReview);
    if (button.hasAttribute('data-offset')) {
      offset = Number(button.dataset.offset);
      loadReportList();
      revealReportTarget(el('po_reportListTitle'));
    }
  });
  filter.addEventListener('change', () => {
    offset = 0;
    loadReportList();
  });
  review.addEventListener('click', async e => {
    const button = e.target.closest('button[data-check]');
    if (!button) return;
    button.disabled = true; ButtonUI.busy(button, true);
    try {
      await api('/api/post/review/check', 'POST', { id: Number(button.dataset.check) }, true);
      button.textContent = 'Đang kiểm tra…';
      flash('Đã xếp lượt kiểm tra Facebook');
      await poReview();
    } catch (err) { button.disabled = false; ButtonUI.busy(button, false); flash(err.message); }
  });
  review.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, status = e.submitter?.value;
    if (status !== 'ok' && status !== 'khong_len') return;
    if (status === 'khong_len' && !confirm('Em đã kiểm tra và xác nhận lượt này không lên bài?')) return;
    const buttons = [...form.querySelectorAll('button')], message = form.querySelector('[role=status]');
    for (const b of buttons) b.disabled = true;
    ButtonUI.busy(e.submitter, true);
    message.textContent = 'Đang lưu…';
    try {
      await api('/api/post/review', 'POST', { id: Number(form.dataset.reviewId), status, link: form.elements.link.value.trim() }, true);
      flash('Đã lưu kết quả đối soát');
      await Promise.all([poReview(), poReport(), loadPost()]);
    } catch (err) {
      message.textContent = err.message;
      for (const b of buttons) b.disabled = false;
    } finally { ButtonUI.busy(e.submitter, false); }
  });
  setInterval(() => {
    if (tab !== 'post' || poSub !== 'rep') return;
    if (Date.now() < refreshAt) return;
    refreshAt = Date.now() + (bulkRunning ? 4000 : 15000);
    poReview();
    poReport();
  }, 5000);
  Object.assign(window, { poReport, poReportOpen, poReview, poGoReview, poGoHistory });
})();
