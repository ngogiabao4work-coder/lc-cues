/* Đọc danh sách chat đang hiện trên trang Messenger. Chỉ đọc: không bấm, không cuộn, không gửi, không tải thêm gì.
   Chrome chạy tệp này trong trang mỗi lượt và lấy giá trị cuối cùng làm kết quả. */
(() => {
  const CLOCK = /^(?:·\s*)?(?:(vừa xong|now|just now)|(\d+)\s*(phút|giờ|ngày|tuần|tháng|năm|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|m|h|d|w|y))(?:\s+(?:trước|ago))?$/i;
  const UNIT = [[/^(?:phút|m|mins?|minutes?)$/i, 60e3], [/^(?:giờ|h|hrs?|hours?)$/i, 3600e3], [/^(?:ngày|d|days?)$/i, 864e5],
    [/^(?:tuần|w|wks?|weeks?)$/i, 7 * 864e5], [/^(?:tháng|months?)$/i, 30 * 864e5], [/^(?:năm|y|yrs?|years?)$/i, 365 * 864e5]];
  const NOISE = /^(?:·|đang hoạt động|active now|online|đã xem|seen|đã tắt thông báo|muted)$/i;
  const UNREAD = /chưa đọc|đánh dấu là đã đọc|unread|mark as read/i;
  const PREFIX = /^(?:tin nhắn chưa đọc|unread message)\s*:?\s*/i;
  const TYPING = /^(?:.{0,60}\s)?(?:đang nhập|đang soạn tin|is typing)\b|^typing/i;
  const DRAFT = /^(?:bản nháp|draft)\s*:/i;
  const MINE = /^(?:bạn|you)(?:\s*:|\s+(?:đã|sent|replied|reacted|called|missed)\b)/i;
  const REQUESTS = /^(?:tin nhắn đang chờ|tin nhắn chờ|message requests|requests)$/i;

  const path = location.pathname;
  const headings = [...document.querySelectorAll('h1, h2, [role=heading]')].map(h => h.textContent.trim());
  const view = /\/requests(?:\/|$)/.test(path) || headings.some(h => REQUESTS.test(h)) ? 'cho' : 'chat';

  /* Chữ trong một dòng, gom theo khối dir=auto của Facebook; emoji nằm ở alt của ảnh nhỏ. */
  function lines(row) {
    const out = [], walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let home = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const emoji = n.nodeType === 1 && n.tagName === 'IMG' && n.alt && !/[\p{L}\d]/u.test(n.alt);
      const text = n.nodeType === 3 ? n.data : emoji ? n.alt : '';
      if (!text) continue;
      const block = n.parentElement.closest('[dir=auto], [role=row], a') || row;
      const top = block.parentElement?.closest('[dir=auto]') || block;
      if (top === home) out[out.length - 1].text += text;
      else { out.push({ text, el: n.parentElement }); home = top; }
    }
    return out.map(l => ({ el: l.el, text: l.text.replace(/\s+/g, ' ').trim() })).filter(l => l.text);
  }

  const rows = [], seen = new Set();
  for (const a of document.querySelectorAll('a[href*="/t/"]')) {
    const url = new URL(a.href, location.href);
    const id = /\/t\/(\d{5,30})\/?$/.exec(url.pathname)?.[1];
    // Nút mục lục bên trái cũng trỏ tới một cuộc chat, nên chỉ nhận link nằm trong danh sách.
    const row = a.closest('[role=row], [role=listitem], [data-testid="mwthreadlist-item"]');
    if (!id || !row || seen.has(id)) continue;
    const all = lines(row).filter(l => !NOISE.test(l.text));
    const clock = all.map(l => CLOCK.exec(l.text)).find(Boolean);
    const words = all.filter(l => !CLOCK.test(l.text) && !/^(?:chưa đọc|unread)$/i.test(l.text));
    if (words.length < 2) continue;
    seen.add(id);
    const body = words.slice(1).map(l => l.text.replace(PREFIX, '')).filter(Boolean).join(' ').replace(/\s*·\s*$/, '');
    if (!body || TYPING.test(body) || DRAFT.test(body)) continue;
    const labels = [row, ...row.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label') || '');
    const unread = labels.some(l => UNREAD.test(l)) || all.some(l => PREFIX.test(l.text) || UNREAD.test(l.text) && l.text.length < 25) ||
      Number(getComputedStyle(words[1].el).fontWeight) >= 600;
    rows.push({ id, name: words[0].text.slice(0, 160), text: body.slice(0, 2000), unread, mine: MINE.test(body), link: url.origin + url.pathname,
      ago: !clock ? null : clock[1] ? 0 : Number(clock[2]) * UNIT.find(([re]) => re.test(clock[3]))[1] });
    if (rows.length === 60) break;
  }
  const list = document.querySelector('[role=grid], [role=list]');
  return { view, state: rows.length ? 'ok' : list || view === 'cho' ? 'trong' : 'khongthay', rows };
})();
