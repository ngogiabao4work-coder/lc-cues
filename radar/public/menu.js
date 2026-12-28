'use strict';
/* Menu nhỏ mở cạnh một nút. Gần đáy màn thì lật lên, mũi tên để chọn, Esc đóng và trả focus về nút.
   Bấm lại đúng nút đó thì đóng. pick(nút vừa chọn) chạy sau khi menu đã đóng. */
window.popMenu = (anchor, html, pick) => {
  const old = $('.menu');
  old?.remove();
  if (old?.anchor === anchor) return;
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.anchor = anchor;
  menu.tabIndex = -1;
  menu.setAttribute('role', 'menu');
  menu.innerHTML = html;
  document.body.append(menu);
  const items = [...menu.querySelectorAll('button')], at = anchor.getBoundingClientRect();
  const below = innerHeight - at.bottom - 12, above = at.top - 12, up = menu.offsetHeight > below && above > below;
  menu.style.maxHeight = (up ? above : below) + 'px';
  menu.style.top = scrollY + (up ? at.top - menu.offsetHeight - 4 : at.bottom + 4) + 'px';
  menu.style.left = scrollX + Math.max(8, at.left + menu.offsetWidth + 8 > document.documentElement.clientWidth ? at.right - menu.offsetWidth : at.left) + 'px';
  const close = () => { menu.remove(); anchor.focus({ preventScroll: true }); };
  for (const item of items) item.setAttribute('role', 'menuitem');
  menu.onclick = e => {
    const item = e.target.closest('button');
    if (item) { close(); pick(item); }
  };
  menu.onkeydown = e => {
    const i = items.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[e.key];
    if (to === undefined && !['Escape', 'Tab'].includes(e.key)) return;   // phím khác vẫn là phím tắt của màn
    e.stopPropagation();
    if (e.key !== 'Tab') e.preventDefault();
    if (to === undefined) close();
    else items.at(to % items.length).focus();
  };
  items[0].focus({ preventScroll: true });
};
