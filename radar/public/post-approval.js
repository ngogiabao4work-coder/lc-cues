'use strict';

// Kênh Facebook → Nhóm đăng bài: nhóm nào duyệt lâu, theo từng tài khoản, và chỗ đang ngưng up.
window.postApproval = (() => {
  const root = $('#pa_root');
  const LIMIT = 8;
  let days = 30, data = null, blocks = [], failed = '', pending = 0, readId = 0, resumed = 0, painted = '';
  const expanded = { groups: false, blocks: false };

  // Mới chờ vài giờ thì chưa cần để ý, từ 1 ngày mới hiện.
  const needsCare = g => ['never', 'one', 'all'].includes(g.advice) || (g.advice === 'few' && g.oldestHours >= 24);
  const about = h => h < 36 ? `khoảng ${Math.max(1, Math.round(h))} giờ` : `khoảng ${Math.round(h / 24)} ngày`;
  const dayMonth = t => { const d = new Date(t); return d.getDate() + '/' + (d.getMonth() + 1); };
  const groupName = g => {
    const name = esc(g.name || g.gid);
    return /^https:\/\//.test(g.url || '') ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${name}</a>` : name;
  };

  // Máy chủ chỉ tính giờ chờ tới lần cuối còn thấy bài chờ, nên bài chưa kiểm lại thì chưa có số giờ.
  function waitText(a) {
    if (a.typicalHours != null) return 'Thường chờ ' + about(a.typicalHours);
    if (!a.waiting) return '';
    return a.oldestHours != null ? 'Đã chờ ' + about(a.oldestHours) : 'Chưa kiểm lại';
  }
  function accRow(a) {
    const count = (label, n) => `<span>${label} <b>${+n || 0}</b></span>`, wait = waitText(a);
    const other = a.notLive ? count('Không lên', a.notLive) : !a.live && !a.waiting && a.unknown ? count('Chưa rõ', a.unknown) : '';
    return `<li><b class="pa-acc">${esc(a.name || a.acc)}</b>${count('Đã lên', a.live)}
      <span class="${a.waiting ? 'pa-on' : ''}">Đang chờ <b>${+a.waiting || 0}</b></span>
      <span class="pa-time">${wait ? `<span>${wait}</span>` : ''}${other}</span></li>`;
  }
  const groupBlock = g => `<li class="pa-group" data-gid="${esc(g.gid)}">
    <div class="pa-top"><h3 data-keep-text>${groupName(g)}</h3><p>${esc(g.text)}</p>
      ${g.advice === 'one' ? `<button type="button" class="btn btn-sm" data-pa="move" data-key="move:${esc(g.gid)}" aria-haspopup="dialog">Chuyển tài khoản</button>` : ''}</div>
    <ul class="pa-accs" role="list">${(g.accs || []).map(accRow).join('')}</ul></li>`;
  const blockRow = b => `<li><div><b>${groupName(b)}</b><span class="mut">${esc(b.accName || b.acc)} · đến ${dayMonth(b.until)}</span></div>
    <button type="button" class="btn btn-sm" data-pa="resume" data-acc="${esc(b.acc)}" data-gid="${esc(b.gid)}" data-key="resume:${esc(b.acc)}:${esc(b.gid)}"
      data-task="upResume:${esc(b.acc)},${esc(b.gid)}" aria-label="Up lại ở ${esc(b.name || b.gid)} bằng ${esc(b.accName || b.acc)}">Up lại</button></li>`;

  // Danh sách dài chỉ hiện phần đầu. Trạng thái mở giữ nguyên khi số liệu được đọc lại.
  function limited(rows, kind, cls, draw) {
    const rest = rows.length - LIMIT, open = expanded[kind];
    return `<ul class="${cls}" id="pa_${kind}" role="list">${(open ? rows : rows.slice(0, LIMIT)).map(draw).join('')}</ul>` +
      (rest > 0 ? `<button type="button" class="btn pa-more" data-pa="more" data-kind="${kind}" data-key="more:${kind}" aria-expanded="${open}" aria-controls="pa_${kind}">${open ? 'Thu gọn' : `Xem thêm ${rest} nhóm`}</button>` : '');
  }
  const FAIL = {
    first: 'Chưa tải được số liệu duyệt bài.',
    report: 'Chưa cập nhật được, đang hiện số liệu lần trước.',
    blocks: 'Chưa tải được danh sách đang ngưng up.'
  };
  function sayText(care) {
    if (pending && data?.days !== days) return 'Đang tải…';
    if (!data) return '';
    if (!data.groups.length) return `Chưa có bài nào gửi vào nhóm trong ${days} ngày qua.`;
    if (!care.length) return 'Không có nhóm nào cần để ý.';
    const waiting = care.reduce((n, g) => n + (+g.waiting || 0), 0);
    return `${care.length} nhóm cần để ý` + (waiting ? ` · ${waiting} bài đang chờ duyệt` : '');
  }
  function html(care) {
    const all = data?.groups || [], ok = all.filter(g => g.advice === 'ok').length, few = all.length - care.length - ok;
    const rest = [ok && `${ok} nhóm lên bài bình thường`, few && `${few} nhóm còn ít bài, chưa đủ để kết luận`].filter(Boolean).join(' · ');
    return (failed ? `<div class="pa-fail" role="alert"><span>${FAIL[failed]}</span>
        <button type="button" class="btn btn-sm" data-pa="retry" data-key="retry">Thử lại</button></div>` : '') +
      (care.length ? limited(care, 'groups', 'pa-groups', groupBlock) : '') + (rest ? `<p class="mut pa-rest">${rest}.</p>` : '') +
      (blocks.length ? `<div class="pa-paused"><h3>Đang ngưng up</h3>
        <p class="mut">Không có ô bình luận nên app tạm ngưng up.</p>${limited(blocks, 'blocks', 'pa-blocks', blockRow)}</div>` : '');
  }
  // Chỉ vẽ khi nội dung đổi, trả lại đúng nút đang chọn để không nhảy trang.
  function draw() {
    for (const b of root.querySelectorAll('[data-days]')) {
      const on = +b.dataset.days === days;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const body = $('#pa_body'), care = (data?.groups || []).filter(needsCare), next = html(care), say = sayText(care);
    if ($('#pa_say').textContent !== say) $('#pa_say').textContent = say;
    body.setAttribute('aria-busy', String(pending > 0 && data?.days !== days));
    if (next === painted) return;
    const key = body.contains(document.activeElement) && document.activeElement.dataset.key;
    body.innerHTML = painted = next;
    if (key) [...body.querySelectorAll('[data-key]')].find(b => b.dataset.key === key)?.focus({ preventScroll: true });
  }

  async function load() {
    const id = ++readId, before = resumed;
    pending++;
    draw();
    const [report, paused] = await Promise.allSettled([
      api('/api/post/group-approval?days=' + days, 'GET', null, true),
      api('/api/post/up-blocks', 'GET', null, true)
    ]);
    pending--;
    if (id !== readId) return draw();
    if (report.status === 'fulfilled') data = report.value;
    else if (data?.days !== days) data = null;
    // Vừa bấm Up lại trong lúc đang đọc thì bỏ danh sách cũ, tránh hiện lại dòng đã gỡ.
    if (paused.status === 'fulfilled' && before === resumed) blocks = paused.value.blocks;
    failed = report.status === 'rejected' ? (data ? 'report' : 'first') : paused.status === 'rejected' ? 'blocks' : '';
    draw();
  }
  async function resume(button) {
    const { acc, gid } = button.dataset, same = b => String(b.acc) === acc && String(b.gid) === gid;
    const row = blocks.find(same);
    try {
      await ButtonUI.run(button, () => api('/api/post/up-blocks/resume', 'POST', { acc, gid }, true));
    } catch (e) { return flash('Chưa cho up lại được: ' + e.message, 6000, true); }
    const focused = document.activeElement === button || document.activeElement === document.body;
    blocks = blocks.filter(b => !same(b));
    resumed++;
    draw();
    if (focused) (root.querySelector('[data-pa=resume]') || $('#pa_title')).focus({ preventScroll: true });
    flash(`Đã cho up lại ở ${row.name || row.gid}`, 3000);
  }
  async function move() {
    if (!PO) await loadPost(true);
    postMove.open();
  }
  root.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.days) {
      if (+button.dataset.days === days) return;
      days = +button.dataset.days;
      expanded.groups = false;
      load();
    } else if (button.dataset.pa === 'more') {
      const kind = button.dataset.kind;
      expanded[kind] = !expanded[kind];
      draw();
      // Mở ra thì đi tiếp từ nhóm mới hiện, thu lại thì nút vẫn trong tầm mắt.
      if (expanded[kind]) $('#pa_' + kind).children[LIMIT]?.querySelector('a, button')?.focus({ preventScroll: true });
      else root.querySelector(`[data-key="more:${kind}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (button.dataset.pa === 'retry') ButtonUI.run(button, load);
    else if (button.dataset.pa === 'resume') resume(button);
    else if (button.dataset.pa === 'move') move().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'post' && poSub === 'lists') load(); });
  return { open: load };
})();
