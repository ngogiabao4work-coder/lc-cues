'use strict';
/* Tìm câu cảnh báo do chính Facebook hiện ra. Bài viết, bình luận, tin nhắn và ô đang soạn là chữ của người dùng nên bỏ qua. */
// Câu chỉ Facebook mới nói: thấy trên trang là tính.
const STRONG = ['tạm thời bị chặn', 'bạn tạm thời không', 'bạn tạm thời bị', 'chúng tôi giới hạn tần suất', 'chúng tôi giới hạn số lần', 'xác nhận danh tính của bạn', 'xác minh danh tính của bạn', 'tài khoản của bạn đã bị hạn chế', 'có vẻ như bạn đã lạm dụng',
  "you're temporarily blocked", 'we limit how often', 'your account has been restricted', 'confirm your identity', 'misusing this feature', '1390008'];
// Cụm mà nội quy hay phần giới thiệu nhóm cũng hay viết: chỉ tính khi nằm trong khung báo, hoặc vừa hiện ra sau khi app bấm gửi.
const WEAK = ['bạn tạm thời', 'giới hạn số lần', 'xác nhận danh tính', 'xác minh danh tính', 'đi ngược lại tiêu chuẩn cộng đồng', 'account restricted', 'goes against our community standards'];

function inPage() {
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
  // Khung chat bật lên cũng là hộp thoại, nhưng chữ trong đó là của khách.
  const chats = [...document.querySelectorAll('[role="dialog"]')].filter(d => /messenger|đoạn chat|\bchats?\b/i.test(d.getAttribute('aria-label') || '') ||
    (d.querySelector('a[href*="/messages/"]') && d.querySelector('[role="textbox"]')));
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; page.all.length < 200000 && (node = walk.nextNode());) {
    const el = node.parentElement;
    if (!node.data || el.closest('script,style,noscript,template,' + DRAFT) || getComputedStyle(el).visibility !== 'visible') continue;
    range.selectNodeContents(node);
    if (!range.getClientRects().length) { for (const k in page) page[k] += ' '; continue; }
    page.all += node.data;
    const near = el.closest(USER + ',' + NOTICE), box = !!near?.matches(NOTICE);
    if (chats.some(d => d.contains(el)) || (near ? !box : inPost(el))) continue;
    page.notice += node.data;
    if (box) page.box += node.data;
  }
  return page;
}

const clean = text => text.normalize('NFC').replace(/\s+/g, ' '), lower = text => text.toLowerCase().replace(/’/g, "'");
const read = async page => { const {notice = '', box = '', all = ''} = await page.evaluate(inPage).catch(() => null) || {}; return {notice: clean(notice), box: clean(box), all: clean(all)}; };
const pageText = async page => (await read(page)).all;
const around = (text, at, word) => text.slice(Math.max(0, at - 80), at + word.length + 160).trim();

/* Trả về {word, around} hoặc null. before = pageText() ngay trước khi app bấm gửi: cụm cảnh báo mới hiện thêm sau đó
   thì tính là cảnh báo dù nằm trong bài hay dưới bình luận. mine = chữ app vừa gửi, không tính. */
async function findWarning(page, {before = null, mine = ''} = {}) {
  const {notice, box, all} = await read(page);
  for (const [text, words] of [[notice, STRONG], [box, WEAK]]) {
    const low = lower(text), word = words.find(w => low.includes(w));
    if (word) return {word, around: around(text, low.indexOf(word), word)};
  }
  if (before === null) return null;
  const now = lower(all), old = lower(before), own = lower(clean(mine)), count = (text, w) => text.split(w).length - 1;
  const fresh = [...STRONG, ...WEAK].find(w => !own.includes(w) && count(now, w) > count(old, w));
  return fresh ? {word: fresh, around: around(all, now.lastIndexOf(fresh), fresh)} : null;
}
module.exports = { findWarning, pageText };
