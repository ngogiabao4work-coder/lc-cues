'use strict';

// Chọn tài khoản bằng nút tên, bấm một lần là xong, không phải mở ô xổ xuống.
function accChips(sel, options, value, pick) {
  const box = $(sel), focused = box.contains(document.activeElement) ? document.activeElement.dataset.acc : null;
  setH(sel, options.map(o => `<button type="button" data-acc="${esc(o.id)}" class="${o.id === value ? 'on' : ''}" aria-pressed="${o.id === value}">${esc(o.name)}${o.note ? ` <small>${esc(o.note)}</small>` : ''}</button>`).join(''));
  if (focused != null) [...box.children].find(b => b.dataset.acc === focused)?.focus({ preventScroll: true });
  box.onclick = e => {
    const id = e.target.closest('[data-acc]')?.dataset.acc;
    if (id == null || id === value) return;
    accChips(sel, options, id, pick);
    pick(id);
  };
}
