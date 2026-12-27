/* Đọc danh sách chat đang hiện trên trang Messenger. Chỉ đọc: không bấm, không cuộn, không gửi, không tải thêm gì.
   Chrome chạy tệp này trong trang mỗi lượt và lấy giá trị cuối cùng làm kết quả. */
(() => {
  const CLOCK = /^(?:·\s*)?(?:(vừa xong|bây giờ|vài giây|now|just now|\d+\s*(?:giây|s|secs?))|(\d+|an?)\s*(phút|giờ|ngày|tuần|tháng|năm|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|m|h|d|w|y)|(hôm qua|yesterday)|(?:thứ|th|t)\s?[2-7]|cn|chủ nhật|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|\d{1,2}\s(?:thg|tháng)\s\d{1,2}(?:,?\s\d{4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s\d{1,2}(?:,?\s\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{1,2}:\d{2}(?:\s?[ap]m)?)(?:\s+(?:trước|ago))?$/i;
  const UNIT = [[/^(?:phút|m|mins?|minutes?)$/i, 60e3], [/^(?:giờ|h|hrs?|hours?)$/i, 3600e3], [/^(?:ngày|d|days?)$/i, 864e5],
    [/^(?:tuần|w|wks?|weeks?)$/i, 7 * 864e5], [/^(?:tháng|months?)$/i, 30 * 864e5], [/^(?:năm|y|yrs?|years?)$/i, 365 * 864e5]];
  const NOISE = /^(?:·|đang hoạt động|active now|online|đã xem|seen|đã gửi|sent|đã tắt thông báo|muted|chưa đọc|unread)$/i;
  const UNREAD = /chưa đọc|đánh dấu là đã đọc|unread|mark as read/i, TOGGLE = /đánh dấu là chưa đọc|mark as unread/i;   // nút TOGGLE nằm ở dòng đã đọc
  const PREFIX = /^(?:tin nhắn chưa đọc|unread message)\s*:?\s*/i;
  // Phải là cả dòng: khách nhắn "shop đang nhập cây Peri về không" vẫn là tin thật.
  const TYPING = /^(?:(?:đang nhập|đang soạn tin|typing)\s*(?:…|\.{3})?|.{1,60}\s(?:đang nhập|đang soạn tin|is typing)\s*(?:…|\.{3}))$/i;
  const DRAFT = /^(?:bản nháp|draft)\s*:/i;
  // Câu Facebook tự viết khi chủ app gửi ảnh, thu hồi, gọi. "Bạn đã gửi hàng chưa" là khách hỏi, "You missed a call" là khách gọi.
  const MINE = /^(?:bạn|you)(?:\s*:|\s+(?:đã (?:gửi (?:một|\d+|ảnh|video|tệp|file|nhãn dán|tin nhắn thoại|vị trí|liên kết)|thu hồi|trả lời|phản hồi|bày tỏ|thả|gọi cho|chia sẻ|chuyển tiếp|đổi chủ đề|đặt biệt danh)|sent (?:an?|\d+)|unsent|replied to|reacted|called|forwarded|shared an?)(?!\p{L})(?!.*(?:chưa|không|hông|hong|ko|\?)[\s.!?]*$)(?!\s+me(?!\p{L})))/iu;
  const REQUESTS = /^(?:tin nhắn đang chờ|tin nhắn chờ|message requests|requests)(?:\s*\(\d+\))?$/i, INBOX = /^(?:đoạn chat|chats)(?:\s*\(\d+\))?$/i;
  const LIST = '[role=grid], [role=list]';

  const headings = [...document.querySelectorAll('h1, h2, [role=heading]')].map(h => h.textContent.trim());
  const waiting = headings.some(h => REQUESTS.test(h));
  const view = /\/requests(?:\/|$)/.test(location.pathname) || waiting && !headings.some(h => INBOX.test(h)) ? 'cho' : 'chat';

  /* Chữ trong một dòng, gom theo khối dir=auto của Facebook, giờ (abbr) luôn đứng riêng; emoji nằm ở alt của ảnh nhỏ. */
  function lines(row, each = false) {
    const out = [], walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let home = null;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const emoji = n.nodeType === 1 && n.tagName === 'IMG' && n.alt && !/[\p{L}\d]/u.test(n.alt);
      const text = n.nodeType === 3 ? n.data : emoji ? n.alt : '';
      if (!text || n.parentElement.closest('svg')) continue;
      const block = n.parentElement.closest('abbr, [dir=auto], [role=row], a') || row;
      const top = each ? n.parentElement : block.tagName === 'ABBR' ? block : block.parentElement?.closest('[dir=auto]') || block;
      if (top === home) out[out.length - 1].text += text;
      else { out.push({ text, el: n.parentElement }); home = top; }
    }
    return out.map(l => ({ el: l.el, text: l.text.replace(/\s+/g, ' ').trim().replace(/\s*·$/, '') })).filter(l => l.text && l.text !== '·');
  }
  const ago = c => !c ? null : c[1] ? 0 : c[4] ? 864e5 : c[2] ? (Number(c[2]) || 1) * UNIT.find(([re]) => re.test(c[3]))[1] : null;

  const rows = [], seen = new Set();
  let missed = 0;
  for (const a of document.querySelectorAll('a[href*="/t/"]')) {
    const url = new URL(a.href, location.href);
    // Nút mục lục bên trái cũng trỏ tới một cuộc chat, nên chỉ nhận link nằm trong danh sách.
    const row = a.closest('[role=row], [role=listitem], [data-testid="mwthreadlist-item"]') || a.closest(LIST) && a;
    if (!row) continue;
    const id = /\/t\/(\d{5,30})\/?$/.exec(url.pathname)?.[1];
    if (!id) { missed++; continue; }
    if (seen.has(id)) continue;
    let all = lines(row);
    if (all.filter(l => !CLOCK.test(l.text)).length < 2) all = lines(row, true);   // chữ không chia khối thì xét từng mẩu
    while (all.length > 2 && (NOISE.test(all[0].text) || CLOCK.test(all[0].text))) all.shift();   // chữ trên ảnh đại diện, đứng trước tên
    // Giờ là chữ cuối cùng giống giờ. Câu ngay sau tên thì giữ nguyên dù khách nhắn "2 ngày" hay "đã xem".
    let end = all.length, clock = null;
    for (let i = all.length - 1; i > 0 && !clock; i--) if (clock = CLOCK.exec(all[i].text)) end = i;
    const said = all.slice(1, end).filter((l, i) => !i || !NOISE.test(l.text));
    const labels = [row, ...row.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label') || '');
    const unread = labels.some(l => UNREAD.test(l) && !TOGGLE.test(l)) || all.slice(1).some(l => PREFIX.test(l.text) || /^(?:chưa đọc|unread)$/i.test(l.text) && l !== said[0]) ||
      Number(getComputedStyle((said[0] || all[0] || {el: row}).el).fontWeight) >= 600;
    let body = said.map(l => l.text.replace(PREFIX, '')).filter(Boolean).join(' ');
    const tail = !clock && /^(.*\S)\s*·\s*([^·]{1,20})$/.exec(body);   // giờ nằm chung khối với câu
    if (tail && CLOCK.test(tail[2])) { body = tail[1]; clock = CLOCK.exec(tail[2]); }
    // Nút like và vài nhãn dán không có chữ nào. Chưa đọc thì chắc chắn là của khách.
    if (!body && all.length && unread) body = '(Không có chữ, mở chat để xem)';
    if (!body) { missed++; continue; }
    seen.add(id);
    if (TYPING.test(body) || DRAFT.test(body)) continue;
    rows.push({ id, name: all[0].text.slice(0, 160), text: body.slice(0, 2000), unread, mine: MINE.test(body), link: url.origin + url.pathname, ago: ago(clock) });
    if (rows.length === 60) break;
  }
  // Trống thật thì phải thấy khung danh sách hoặc tiêu đề Tin nhắn đang chờ. Có dòng mà không đọc được thì báo không thấy, để chủ app biết mà xem tay.
  const empty = !missed && (seen.size || document.querySelector(LIST) && !document.querySelector(LIST).children.length || view === 'cho' && waiting);
  return { view, state: rows.length ? 'ok' : empty ? 'trong' : 'khongthay', rows };
})();
