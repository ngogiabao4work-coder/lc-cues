/* Khuôn của trang để sửa cách đọc khi Facebook đổi giao diện: mọi chữ thành x, mọi số thành 9, không có ảnh, không có link thật. */
(() => {
  const mask = s => String(s).replace(/\p{L}/gu, 'x').replace(/\d/g, '9').slice(0, 80);
  const known = /^(?:row|grid|gridcell|link|list|listitem|navigation|main|button|heading|img|presentation|none)$/;
  const label = s => /chưa đọc|đánh dấu là đã đọc|unread|mark as read/i.test(s) ? '[nhãn chưa đọc]' : mask(s);
  const out = [];
  const draw = (el, depth) => {
    if (out.length > 900 || depth > 40) return;
    const role = el.getAttribute('role'), aria = el.getAttribute('aria-label'), href = el.getAttribute('href');
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).filter(Boolean).join(' ');
    const notes = [known.test(role) && 'role=' + role, el.getAttribute('dir') === 'auto' && 'dir=auto', aria && 'nhãn=' + label(aria),
      href && 'href=' + new URL(href, location.href).pathname.replace(/\d/g, '9').replace(/[^/]{30,}/g, '…').slice(0, 80),
      own && `"${mask(own)}" đậm=${getComputedStyle(el).fontWeight}`].filter(Boolean);
    if (notes.length) out.push(' '.repeat(Math.min(depth, 30)) + el.tagName.toLowerCase() + ' ' + notes.join(' '));
    for (const c of el.children) draw(c, depth + 1);
  };
  const rows = [...new Set([...document.querySelectorAll('a[href*="/t/"]')].map(a => a.closest('[role=row], [role=listitem], [data-testid]') || a))];
  out.push('trang ' + location.host + location.pathname.replace(/\d/g, '9'), 'số dòng ' + rows.length);
  for (const r of rows.slice(0, 6)) { out.push('---'); draw(r, 0); }
  return out.join('\n').slice(0, 60000);
})();
