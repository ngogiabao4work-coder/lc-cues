'use strict';

// Kênh Facebook → Đối soát: lượt gửi chưa rõ kết quả và bài cần sửa chữ.
(() => {
  const el = id => document.getElementById(id);
  const review = el('po_review'), fixes = el('po_fixList');
  let fixSeq = 0, reviewSeq = 0, reviewId = 0, fixError = false;
  let refreshAt = 0, reviewKey = '', fixKey = '';

  const clock = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' });
  const stamp = t => clock.format(t);
  const reason = s => String(s || '').replace(/\s*· ảnh: \S+/g, '');
  const openLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const groupLink = gid => `https://www.facebook.com/groups/${encodeURIComponent(gid)}/`;

  // Radar tự thấy bài đã lên nhưng sai chữ. Em sửa trên Facebook, Radar chỉ đưa sẵn caption gốc và link.
  async function poFix() {
    const request = ++fixSeq;
    try {
      const data = await api('/api/post/report?compact=1&days=30&status=fix', 'GET', null, true);
      if (request !== fixSeq) return;
      fixError = false;
      const key = JSON.stringify([data.matched, data.attempts]);
      if (key === fixKey) return;
      fixKey = key;
      el('po_fix').hidden = !data.matched;
      el('po_fixTitle').textContent = `Bài cần sửa chữ (${data.matched})`;
      fixes.innerHTML = data.attempts.map(row => `<div class="po-review-row" data-fix="${row.id}"><b>${esc(row.title || 'Bài đăng')}</b> · ${esc(row.groupName || row.gid || 'Chưa rõ nhóm')} · ${esc(row.accName)} · ${stamp(row.postedAt)}
          <p class="po-report-meta">${esc(reason(row.reviewNote))}</p>
          <div class="row po-report-actions">${row.fixText ? `<button class="btn" type="button" data-copy-text="${esc(row.fixText)}">Chép caption gốc</button>` : ''}${row.link ? openLink(row.link, 'Mở bài Facebook') : ''}</div></div>`).join('') +
        (data.more ? `<p class="mut">Đang hiện ${data.attempts.length} bài mới nhất.</p>` : '');
    } catch { if (request === fixSeq) { fixKey = ''; fixError = true; } }   // lần tự đọc sau thử lại
  }

  function reveal(target, focus = target) {
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
    focus.focus({ preventScroll: true });
  }

  let opened = Promise.resolve(), goSeq = 0;
  function poReviewOpen() { opened = Promise.all([poReview(), poFix()]); }
  // Đợi vẽ xong mới cuộn tới đúng chỗ.
  async function poGoReview(id = 0) {
    const mine = ++goSeq, wanted = reviewId = Number(id) || 0;
    poSubGo('rep');
    await opened;
    if (mine !== goSeq || tab !== 'post' || poSub !== 'rep') return;
    const node = wanted && el('po-review-' + wanted);
    if (node) {
      node.open = true;
      return reveal(node, node.querySelector('summary'));
    }
    reveal(el('po_reviewPanel'), el('po_reviewTitle'));
    if (wanted) flash('Lượt gửi này đã rời danh sách đối soát.');
  }

  async function poGoFix() {
    const mine = ++goSeq;
    poSubGo('rep');
    await opened;
    if (mine !== goSeq || tab !== 'post' || poSub !== 'rep') return;
    if (el('po_fix').hidden) return flash(fixError ? 'Chưa tải được danh sách bài cần sửa. Thử lại sau ít giây.' : 'Không còn bài nào cần sửa chữ.');
    reveal(el('po_fix'), el('po_fixTitle'));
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
    if (!confirm('Chuyển MỌI lượt đang chờ đối soát thành "Không tìm thấy"?\nNhóm sẽ được mở khoá để gửi lại. Bài đã lên trên Facebook thì vẫn còn đó.')) return;
    try {
      const r = await api('/api/post/review/skip', 'POST', { confirm: true }, true);
      flash(`Đã bỏ qua ${r.n} lượt`);
      await Promise.all([poReview(), loadPost()]);
    } catch (err) { flash(err.message); }
  }));
  fixes.addEventListener('click', e => {
    const button = e.target.closest('[data-copy-text]');
    if (button) navigator.clipboard.writeText(button.dataset.copyText).then(() => flash('Đã chép caption gốc'), () => flash('Trình duyệt không cho chép. Mở lại app rồi thử lần nữa.'));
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
      await Promise.all([poReview(), loadPost()]);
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
    poFix();
  }, 5000);
  Object.assign(window, { poReview, poReviewOpen, poGoReview, poGoFix });
})();
