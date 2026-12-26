'use strict';
/* Tìm câu cảnh báo do chính Facebook hiện ra. Bài viết, bình luận, tin nhắn và ô đang soạn là chữ của người dùng nên bỏ qua. */
// Câu chỉ Facebook mới nói: thấy trên trang là tính.
const STRONG = ['tạm thời bị chặn', 'bạn tạm thời không', 'bạn tạm thời bị', 'chúng tôi giới hạn tần suất', 'chúng tôi giới hạn số lần', 'xác nhận danh tính của bạn', 'xác minh danh tính của bạn', 'tài khoản của bạn đã bị hạn chế', 'tài khoản của bạn bị hạn chế', 'bài viết của bạn đi ngược lại', 'có vẻ như bạn đã lạm dụng',
  "you're temporarily blocked", "you've been temporarily blocked", 'we limit how often', 'your account has been restricted', 'your account is restricted', 'account restricted', 'your post goes against', 'confirm your identity', 'misusing this feature', '1390008'];
// Cụm mà nội quy hay phần giới thiệu nhóm cũng hay viết: chỉ tính khi nằm trong khung báo, hoặc vừa hiện ra sau khi app bấm gửi.
const WEAK = ['bạn tạm thời', 'giới hạn số lần', 'xác nhận danh tính', 'xác minh danh tính', 'đi ngược lại tiêu chuẩn cộng đồng', 'không thể sử dụng tính năng này', 'không thể dùng tính năng này', 'đã hạn chế tài khoản', "can't use this feature", 'restricted your account', 'goes against our community standards'];

// Khung chat bật lên cũng là hộp thoại, nhưng chữ trong đó là của khách. Truyền vào hàm chạy trong trang.
const CHAT = { label: 'messenger|đoạn chat|\\bchats?\\b', body: ':has(a[href*="/messages/"]):has([role="textbox"]):not(:has([role="article"]))' };

function inPage(chat) {
  const POST = '[role="article"],div[aria-posinset],[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"]';
  const DRAFT = '[role="textbox"]', USER = POST + ',' + DRAFT + ',[role="log"],[role="grid"]';
  // Khung báo của Facebook nằm trong một bài vẫn được đọc: tính theo khung gần chữ nhất.
  const NOTICE = '[role="dialog"],[role="alertdialog"],[role="alert"],[role="status"],[aria-live]:not([aria-live="off"])';
  const page = {notice: '', box: '', all: ''}, range = document.createRange(), posts = new Map();
  if (!document.body) return page;
  // Ô trong bảng tin có bài viết thì cả ô là chữ của người dùng, không có thì là thẻ của Facebook.
  const inPost = el => {
    const item = el.closest('[role="feed"] > *');
    if (item && !posts.has(item)) posts.set(item, item.matches(POST) || !!item.querySelector(POST));
    return !!item && posts.get(item);
  };
  const chats = [...document.querySelectorAll('[role="dialog"]')].filter(d => new RegExp(chat.label, 'i').test(d.getAttribute('aria-label') || '') || d.matches(chat.body));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; page.all.length < 200000 && (node = walk.nextNode());) {
    const el = node.parentElement;
    if (!node.data || el.closest('script,style,noscript,template,' + DRAFT) || getComputedStyle(el).visibility !== 'visible') continue;
    range.selectNodeContents(node);
    if (!range.getClientRects().length) { for (const k in page) page[k] += ' '; continue; }
    page.all += node.data;
    const near = el.closest(USER + ',' + NOTICE), box = !!near?.matches(NOTICE);
    if ((chats.some(d => d.contains(el)) && !near?.matches('[role="alert"],[role="alertdialog"]')) || (near ? !box : inPost(el))) continue;
    page.notice += node.data;
    if (box) page.box += node.data;
  }
  return page;
}

const clean = text => text.normalize('NFC').replace(/\s+/g, ' '),
  // Giữ nguyên độ dài. "Các bạn tạm thời…" là lời admin, còn mã lỗi 1390008 không được khớp giữa số điện thoại.
  lower = text => text.toLowerCase().replace(/’/g, "'").replace(/các bạn/g, 'các b_n').replace(/\d{8,}/g, d => '_'.repeat(d.length));
const read = async page => { const {notice = '', box = '', all = ''} = await page.evaluate(inPage, CHAT).catch(() => null) || {}; return {notice: clean(notice), box: clean(box), all: clean(all)}; };
const around = (text, at, word) => text.slice(Math.max(0, at - 80), at + word.length + 160).trim();

/* Trả về {word, around} hoặc null. before = pageText() ngay trước khi app bấm gửi: câu của Facebook mới hiện thêm sau đó
   thì tính là cảnh báo dù nằm trong bài hay dưới bình luận. mine = chữ app vừa gửi, không tính. */
async function findWarning(page, {before = null, mine = ''} = {}) {
  const {notice, box, all} = await read(page);
  for (const [text, words] of [[notice, STRONG], [box, WEAK]]) {
    const low = lower(text), word = words.find(w => low.includes(w));
    if (word) return {word, around: around(text, low.indexOf(word), word)};
  }
  if (before === null) return null;
  const own = lower(clean(mine)), count = (text, w) => text.split(w).length - 1;
  for (const [text, old, words] of [[all, before.all, STRONG], [notice, before.notice, WEAK]]) {
    const now = lower(text), word = words.find(w => !own.includes(w) && count(now, w) > count(lower(old), w));
    if (word) return {word, around: around(text, now.lastIndexOf(word), word)};
  }
  return null;
}
module.exports = { findWarning, pageText: read, CHAT };
