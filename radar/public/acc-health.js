'use strict';

/* Kênh Facebook → Tài khoản: mỗi acc một khung, gồm máy đang làm gì, bài có lên thật không, vì sao app dừng,
   và chỗ ghi ngày Facebook hạn chế. */
window.accHealth = (() => {
  const cards = $('#po_accs'), root = $('#ah_root'), panel = $('#po_controlsDetails');
  const LEVEL = { stop: ['octagon-x', 'Nên dừng'], watch: ['triangle-alert', 'Cần để ý'], ok: ['circle-check', 'Ổn'], few: ['clock', 'Chưa đủ số'], rest: ['ban', 'Đang nghỉ'] };
  const KIND = { facebook: 'Facebook hiện cảnh báo', login: 'Facebook đòi đăng nhập hoặc xác minh', low: 'App tự dừng', refused: 'App tự dừng', manual: 'Em ghi hạn chế', up: 'Nghỉ up', probe: 'Đăng dò' };
  const PROBE = { '': 'đang chờ kết quả', len: 'đã lên', chua: 'chưa lên', nhom: 'nhóm đó không nhận, mai thử nhóm khác', khong_ro: 'chưa rõ kết quả', khong_gui: 'chưa gửi được' };
  let data = null, failed = false, editing = '', readId = 0;
  const day = t => { const d = new Date(t); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
  const restUntil = a => a.pausedUntil > Date.now() ? a.pausedUntil : 0;

  function head(a, h) {
    const rest = restUntil(a), level = rest ? 'rest' : h?.level;
    const [sym, label] = LEVEL[level] || [];
    return `<b>${esc(a.name)}</b>${label ? `<span class="ah-level" data-level="${esc(level)}">${svgIco(sym)}${label}${rest ? ' tới ' + hm(rest) : ''}</span>` : ''}`;
  }
  function run(a) {
    const up = PO.upInfo?.today?.[a.id];
    const skipped = up && [up.full && `${up.full} lượt up bỏ vì hết lượt`, up.hot && `${up.hot} lượt up bỏ vì bài tự nổi`].filter(Boolean).join(' · ');
    const upRest = a.upPausedUntil > Date.now() && `<span class="down">Up nghỉ tới ${hm(a.upPausedUntil)}</span>`;
    const now = restUntil(a) ? 'Món tự chuyển sang acc khác.'
      : (a.busy ? '<i class="dot on"></i>' : '') + postPhase(a) + (a.busy && a.cur ? ` (${a.cur.i}/${a.cur.n})` : '');
    const ease = a.ease && (restUntil(a) ? `Hết nghỉ sẽ chạy nhẹ ${a.ease.days} ngày đầu, tối đa ${a.ease.limit} nhóm ngày đầu.` : `Đang chạy nhẹ lại, ngày ${a.ease.day}/${a.ease.days}: tối đa ${a.ease.limit} nhóm, chưa up và chưa bình luận đầu.`);
    return `<p class="mut" title="Số nhóm tối đa hôm nay tự tăng mỗi tuần không bị cảnh báo, nền ${a.capBase}">${a.today}/${a.cap} nhóm · ${a.ups} lượt thử up · ${a.replies} lượt thử trả lời</p>
      <p>${now}${a.queue ? ` <span class="mut">· ${a.queue} lượt đang chờ</span>` : ''}</p>
      ${ease ? `<p>${ease}</p>` : ''}
      ${skipped || upRest ? `<p class="mut">${[skipped, upRest].filter(Boolean).join(' · ')}</p>` : ''}`;
  }
  const form = a => `<form class="ah-form" data-acc="${esc(a.id)}"><label>Hạn chế đến hết ngày
      <input type="date" name="until" required min="${day(Date.now())}" value="${day(restUntil(a) || Date.now() + 7 * 86400e3)}"></label>
    <button class="btn pri">Lưu</button><button type="button" class="btn" data-ah="cancel">Huỷ</button>
    <small class="mut">Xem ngày này trong Trạng thái tài khoản trên Facebook. Tới lúc đó app không đăng, up hay trả lời bằng acc này.</small></form>`;
  function probe(h) {
    if (!h.probe) return '';
    const { last, next } = h.probe, parts = [];
    if (last) parts.push(`Đăng dò ${hm(last.at)} ở nhóm ${esc(last.group)}: ${PROBE[last.result]}.`);
    if (next) parts.push(next <= Date.now() ? 'Sắp đăng dò một bài, khi có bài tới hạn.' : `Lượt dò kế tiếp khoảng ${hm(next)}.`);
    return parts.length ? `<p class="mut">${parts.join(' ')}</p>` : '';
  }
  function health(a, h) {
    if (!h) return restUntil(a) && a.pauseWhy ? `<p>${esc(a.pauseWhy)}</p>` : '';
    return `${h.sent ? `<p class="mut">Lên ${h.live}/${h.sent} bài đã biết kết quả</p>` : ''}
      <p>${esc(restUntil(a) && h.pauseText ? h.pauseText : h.text)}</p>${probe(h)}
      ${editing === a.id ? form(a) : ''}
      ${h.events.length ? `<details><summary>Các lần cảnh báo</summary><ul>${h.events.map(e => `<li><span class="mut">${hm(e.t)}</span> <b>${KIND[e.kind] || ''}</b> ${esc(e.text)}</li>`).join('')}</ul></details>` : ''}`;
  }
  function buttons(a, h) {
    const task = (what, label, more = '') => `<button type="button" class="btn" data-ah="${what}" data-task="poAcc:${what},${esc(a.id)}" ${more}>${label}</button>`;
    return (a.browser ? task(a.shown ? 'hide' : 'show', a.shown ? 'Ẩn cửa sổ' : 'Xem cửa sổ') + task('close', 'Đóng Chrome', a.busy ? 'disabled' : '') : task('login', 'Mở Chrome / đăng nhập')) +
      (a.busy || a.queue ? task('stop', 'Dừng', 'data-confirm="Dừng đăng bài trên tài khoản này?"') : '') +
      (restUntil(a) ? task('unpause', 'Bỏ tạm nghỉ', 'data-confirm="Bỏ tạm nghỉ? Facebook còn đang giới hạn mà đăng lại thì thường bị chặn tiếp và phải nghỉ lâu hơn. Chỉ bỏ khi em đã vào Facebook, tự đăng thử được một bài."') : '') +
      (h && editing !== a.id ? `<button type="button" class="btn" data-ah="edit">${restUntil(a) ? 'Sửa ngày hết hạn chế' : 'Báo bị hạn chế'}</button>` : '');
  }

  // Chỉ thay phần vừa đổi, để nút đang chọn và ngày đang nhập không mất theo nhịp cập nhật.
  function put(box, html) {
    if (box.drawn === html) return;
    box.innerHTML = box.drawn = html;
  }
  function draw() {
    if (!PO) return;
    for (const a of PO.accs) {
      let card = [...cards.children].find(c => c.dataset.acc === a.id);
      if (!card) {
        card = document.createElement('section');
        card.className = 'stat ah-card';
        card.dataset.acc = a.id;
        card.innerHTML = '<div class="ah-top"></div><div class="ah-run"></div><div class="ah-health"></div><div class="row ah-do"></div>';
        cards.append(card);
      }
      const h = data?.accounts.find(r => r.acc === a.id);
      const [top, now, state, act] = card.children;
      put(top, head(a, h));
      put(now, run(a));
      if (!state.querySelector('form') || editing !== a.id) put(state, health(a, h));   // đang chọn ngày thì đừng vẽ lại
      put(act, buttons(a, h));
    }
    for (const card of [...cards.children]) if (!PO.accs.some(a => a.id === card.dataset.acc)) card.remove();
    put(root, (data ? `<label class="ah-probe"><input type="checkbox" data-ah-probe ${data.probeOn ? 'checked' : ''}><span>Đăng dò khi bị hạn chế
        <small class="mut">Mỗi ngày acc đang bị hạn chế gửi đúng một bài. Bài lên thì acc tự chạy lại, chưa lên thì nghỉ tiếp và mai thử lại.</small></span></label>` : '') +
      (failed ? '<p class="ah-fail" role="alert">Chưa đọc được sức khoẻ tài khoản. <button type="button" class="btn btn-sm" data-ah="retry">Thử lại</button></p>' : ''));
  }
  async function load() {
    const id = ++readId;
    let next = null;
    try { next = await api('/api/post/health', 'GET', null, true); } catch { }
    if (id !== readId) return;
    failed = !next;
    if (next) data = next;
    draw();
  }
  const find = acc => [...cards.children].find(c => c.dataset.acc === acc);
  const focus = acc => find(acc)?.querySelector('[data-ah=edit]')?.focus({ preventScroll: true });

  const DONE = { login: 'Đã mở Chrome. Em đăng nhập Facebook cho acc này', stop: 'Đã dừng', close: 'Đã đóng', unpause: 'Đã bỏ tạm nghỉ', show: 'Đã đưa cửa sổ Chrome ra', hide: 'Đã cất cửa sổ Chrome' };
  async function act(what, acc) {
    const win = what === 'show' || what === 'hide';
    try {
      await api('/api/post/' + (win ? 'window' : what), 'POST', win ? { acc, show: what === 'show' } : { acc }, true);
      flash(DONE[what]);
    } catch (e) { flash('Chưa làm được: ' + e.message, 6000, true); }
    await Promise.all([loadPost(), what === 'unpause' && load()]);
  }
  panel.addEventListener('click', e => {
    const button = e.target.closest('[data-ah]');
    if (!button) return;
    const what = button.dataset.ah, acc = button.closest('.ah-card')?.dataset.acc;
    if (what === 'retry') return ButtonUI.run(button, load);
    if (what in DONE) return ButtonUI.run(button, () => act(what, acc));
    const was = editing;
    editing = what === 'edit' ? acc : '';
    draw();
    if (editing) find(acc).querySelector('.ah-form input').focus(); else focus(was);
  });
  panel.addEventListener('change', async e => {
    if (!('ahProbe' in e.target.dataset)) return;
    const box = e.target, on = box.checked;
    box.disabled = true;
    try { await api('/api/post/settings', 'POST', { postProbe: on }, true); }
    catch (err) { box.checked = !on; box.disabled = false; return flash('Chưa lưu được: ' + err.message, 6000, true); }
    box.disabled = false;
    await load();
    root.querySelector('[data-ah-probe]')?.focus({ preventScroll: true });
    flash(on ? 'Đã bật đăng dò' : 'Đã tắt đăng dò. Acc nghỉ hết hạn rồi tự chạy lại.');
  });
  panel.addEventListener('submit', async e => {
    if (!e.target.matches('.ah-form')) return;
    e.preventDefault();
    const acc = e.target.dataset.acc, until = e.target.elements.until.value;
    try { await ButtonUI.run(e.submitter || e.target.querySelector('.pri'), () => api('/api/post/restrict', 'POST', { acc, until }, true)); }
    catch (err) { return flash('Chưa lưu được: ' + err.message, 6000, true); }
    editing = '';
    await Promise.all([load(), loadPost()]);
    focus(acc);
    flash('Đã ghi. App không dùng acc này tới hết ngày đó.');
  });
  panel.addEventListener('toggle', () => { if (panel.open) load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && tab === 'post' && panel.open) load(); });
  return { load, draw };
})();
