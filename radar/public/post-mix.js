'use strict';

// Thanh trên đầu Kênh Facebook: bật tắt bình luận đầu và up, số lần up, tỷ lệ giữa hai bên. Chỉnh là lưu ngay.
const postMix = (() => {
  const box = $('#po_mix');
  let drawn = '', saving = false;
  const sum = key => PO.accs.reduce((n, a) => n + a[key], 0);

  function draw() {
    if (!PO || saving || box.matches(':focus-within') && box.querySelector('input[type=range]:active')) return;
    const s = PO.settings, up = s.upOn && s.upPerDay > 0, both = up && s.firstOn, share = Math.round(s.upShare * 100);
    const light = PO.accs.filter(a => a.ease && !(a.pausedUntil > Date.now())).map(a => a.name);
    const html = `<label class="mx-on"><span class="pb-sw"><input type="checkbox" data-mix="first" ${s.firstOn ? 'checked' : ''}><i></i></span>Bình luận đầu</label>
      <div class="mx-on"><label><span class="pb-sw"><input type="checkbox" data-mix="up" ${up ? 'checked' : ''}><i></i></span>Up bài</label>
        <select data-mix="perDay" aria-label="Số lần up mỗi bài một ngày" ${up ? '' : 'disabled'}>${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === (s.upPerDay || 1) ? 'selected' : ''}>${n} lần mỗi ngày</option>`).join('')}</select></div>
      <label class="mx-share" ${both ? '' : 'data-off'}><span>Up <b data-up>${both ? share : up ? 100 : 0}%</b></span>
        <input type="range" data-mix="share" min="10" max="90" step="5" value="${Math.max(10, Math.min(90, share))}" aria-label="Phần lượt bình luận dành cho up" ${both ? '' : 'disabled'}>
        <span>Bình luận đầu <b data-first>${both ? 100 - share : s.firstOn ? 100 : 0}%</b></span></label>
      <span class="mx-today">Hôm nay ${sum('ups')} up, ${sum('firsts')} bình luận đầu, ${sum('replies')} trả lời khách${light.length ? `. ${esc(light.join(', '))} đang chạy nhẹ nên chưa up` : ''}</span>`;
    if (html === drawn) return;
    const focused = document.activeElement?.closest('#po_mix') && document.activeElement.dataset.mix;
    box.innerHTML = drawn = html;
    box.hidden = false;
    if (focused) box.querySelector(`[data-mix="${focused}"]`)?.focus({ preventScroll: true });
  }
  // Kéo tới đâu số chạy tới đó, thả tay mới lưu.
  box.addEventListener('input', e => {
    if (e.target.dataset.mix !== 'share') return;
    box.querySelector('[data-up]').textContent = e.target.value + '%';
    box.querySelector('[data-first]').textContent = 100 - e.target.value + '%';
  });
  box.addEventListener('change', async e => {
    const el = e.target, kind = el.dataset.mix;
    const change = {
      first: () => [{ postFirstOn: el.checked }, el.checked ? 'Đã bật bình luận đầu' : 'Đã tắt bình luận đầu'],
      up: () => [{ postUpOn: el.checked, ...(el.checked && !PO.settings.upPerDay ? { postUpPerDay: 1 } : {}) }, el.checked ? 'Đã bật up bài' : 'Đã tắt up bài'],
      perDay: () => [{ postUpPerDay: Number(el.value) }, `Đã đổi: mỗi bài up ${el.value} lần một ngày`],
      share: () => [{ postUpShare: el.value / 100 }, `Đã chia: up ${el.value}%, bình luận đầu ${100 - el.value}%`]
    }[kind]?.();
    if (!change) return;
    saving = true;
    try { await api('/api/post/settings', 'POST', change[0], true); flash(change[1]); }
    catch (err) { flash('Chưa lưu được: ' + err.message, 6000, true); }
    saving = false;
    drawn = '';
    await loadPost();
  });
  return { draw };
})();
