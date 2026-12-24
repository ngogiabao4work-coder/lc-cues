'use strict';

// Đăng bài → Tài khoản: bài của từng acc có lên thật không, vì sao app dừng, và chỗ ghi ngày Facebook hạn chế.
window.accHealth = (() => {
  const root = $('#ah_root'), panel = $('#po_controlsDetails');
  const LEVEL = { stop: ['octagon-x', 'Nên dừng'], watch: ['triangle-alert', 'Cần để ý'], ok: ['circle-check', 'Ổn'], few: ['clock', 'Chưa đủ số'], rest: ['ban', 'Đang nghỉ'] };
  const KIND = { facebook: 'Facebook hiện cảnh báo', login: 'Facebook đòi đăng nhập hoặc xác minh', low: 'App tự dừng', refused: 'App tự dừng', manual: 'Em ghi hạn chế', up: 'Nghỉ up', probe: 'Đăng dò' };
  const PROBE = { '': 'đang chờ kết quả', len: 'đã lên', chua: 'chưa lên', nhom: 'nhóm đó không nhận, mai thử nhóm khác', khong_ro: 'chưa rõ kết quả', khong_gui: 'chưa gửi được' };
  const icon = svgIco;
  let data = null, failed = false, editing = '', readId = 0;
  const day = t => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

  const form = a => `<form class="ah-form" data-acc="${esc(a.acc)}"><label>Hạn chế đến hết ngày
      <input type="date" name="until" required min="${day(Date.now())}" value="${day(a.pausedUntil || Date.now() + 7 * 86400e3)}"></label>
    <button class="btn pri">Lưu</button><button type="button" class="btn" data-ah="cancel">Huỷ</button>
    <small class="mut">Xem ngày này trong Trạng thái tài khoản trên Facebook. Tới lúc đó app không đăng, up hay trả lời bằng acc này.</small></form>`;
  function probe(a) {
    if (!a.probe) return '';
    const { last, next } = a.probe, parts = [];
    if (last) parts.push(`Đăng dò ${hm(last.at)} ở nhóm ${esc(last.group)}: ${PROBE[last.result]}.`);
    if (next) parts.push(next <= Date.now() ? 'Sắp đăng dò một bài, khi có bài tới hạn.' : `Lượt dò kế tiếp khoảng ${hm(next)}.`);
    return parts.length ? `<p class="mut">${parts.join(' ')}</p>` : '';
  }
  function row(a) {
    const [sym, label] = LEVEL[a.pausedUntil ? 'rest' : a.level] || LEVEL.few;
    return `<li data-acc="${esc(a.acc)}"><div class="ah-top"><b>${esc(a.name)}</b>
        <span class="ah-level" data-level="${a.pausedUntil ? 'rest' : esc(a.level)}">${icon(sym)}${label}${a.pausedUntil ? ' tới ' + hm(a.pausedUntil) : ''}</span>
        ${a.sent ? `<span class="mut">Lên ${a.live}/${a.sent} bài đã biết kết quả</span>` : ''}
        ${editing === a.acc ? '' : `<button type="button" class="btn btn-sm" data-ah="edit" data-acc="${esc(a.acc)}">${a.pausedUntil ? 'Sửa ngày hết hạn chế' : 'Báo bị hạn chế'}</button>`}</div>
      <p>${esc(a.pausedUntil && a.pauseText ? a.pauseText : a.text)}</p>
      ${probe(a)}${editing === a.acc ? form(a) : ''}
      ${a.events.length ? `<details><summary>Các lần cảnh báo</summary><ul>${a.events.map(e => `<li><span class="mut">${hm(e.t)}</span> <b>${KIND[e.kind] || ''}</b> ${esc(e.text)}</li>`).join('')}</ul></details>` : ''}</li>`;
  }
  function draw() {
    root.innerHTML = `<h3>Sức khoẻ tài khoản</h3>` + (data ? `<label class="ah-probe"><input type="checkbox" data-ah-probe ${data.probeOn ? 'checked' : ''}><span>Đăng dò khi bị hạn chế
        <small class="mut">Mỗi ngày acc đang bị hạn chế gửi đúng một bài. Bài lên thì acc tự chạy lại, chưa lên thì nghỉ tiếp và mai thử lại.</small></span></label>` : '') + (failed ? `<p class="ah-fail" role="alert">Chưa đọc được sức khoẻ tài khoản. <button type="button" class="btn btn-sm" data-ah="retry">Thử lại</button></p>` : '') +
      (data ? `<ul class="ah-list">${data.accounts.map(row).join('')}</ul>` : failed ? '' : '<p class="mut">Đang tải…</p>');
  }
  async function load() {
    const id = ++readId;
    let next = null;
    try { next = await api('/api/post/health', 'GET', null, true); } catch { }
    if (id !== readId) return;
    failed = !next;
    if (next) data = next;
    if (!editing) draw();   // đang chọn ngày thì đừng vẽ lại
  }
  const focus = acc => [...root.querySelectorAll('[data-ah=edit]')].find(b => b.dataset.acc === acc)?.focus({ preventScroll: true });
  root.addEventListener('click', e => {
    const button = e.target.closest('[data-ah]');
    if (!button) return;
    const act = button.dataset.ah;
    if (act === 'retry') return ButtonUI.run(button, load);
    const was = editing;
    editing = act === 'edit' ? button.dataset.acc : '';
    draw();
    if (editing) root.querySelector('.ah-form input').focus(); else focus(was);
  });
  root.addEventListener('change', async e => {
    if (!('ahProbe' in e.target.dataset)) return;
    const box = e.target, on = box.checked;
    box.disabled = true;
    try { await api('/api/post/settings', 'POST', { postProbe: on }, true); }
    catch (err) { box.checked = !on; box.disabled = false; return flash('Chưa lưu được: ' + err.message, 6000, true); }
    await load();
    root.querySelector('[data-ah-probe]')?.focus({ preventScroll: true });
    flash(on ? 'Đã bật đăng dò' : 'Đã tắt đăng dò. Acc nghỉ hết hạn rồi tự chạy lại.');
  });
  root.addEventListener('submit', async e => {
    e.preventDefault();
    const acc = e.target.dataset.acc, until = e.target.elements.until.value;
    try { await ButtonUI.run(e.submitter || e.target.querySelector('.pri'), () => api('/api/post/restrict', 'POST', { acc, until }, true)); }
    catch (err) { return flash('Chưa lưu được: ' + err.message, 6000, true); }
    editing = '';
    await load();
    focus(acc);
    flash('Đã ghi. App không dùng acc này tới hết ngày đó.');
    loadPost();
  });
  panel.addEventListener('toggle', () => { if (panel.open) load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'post' && panel.open) load(); });
  return { load };
})();
