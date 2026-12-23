'use strict';
/* Tìm câu cảnh báo do chính Facebook hiện ra. Bài viết, bình luận, tin nhắn và ô đang soạn là chữ của người dùng nên bỏ qua. */
const WORDS = ['tạm thời bị chặn', 'bạn tạm thời', 'chúng tôi giới hạn tần suất', 'giới hạn số lần', 'xác nhận danh tính', 'xác minh danh tính', 'tài khoản của bạn đã bị hạn chế', 'đi ngược lại tiêu chuẩn cộng đồng', 'có vẻ như bạn đã lạm dụng',
  "you're temporarily blocked", 'we limit how often', 'your account has been restricted', 'account restricted', 'confirm your identity', 'goes against our community standards', 'misusing this feature', '1390008'];

function inPage() {
  const POST = '[role="article"],div[aria-posinset],[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"]';
  const DRAFT = '[role="textbox"]', USER = POST + ',' + DRAFT + ',[role="log"],[role="grid"]';
  // Khung báo của Facebook nằm trong một bài vẫn được đọc: tính theo khung gần chữ nhất.
  const NOTICE = '[role="dialog"],[role="alertdialog"],[role="alert"],[role="status"],[aria-live]:not([aria-live="off"])';
  const page = {notice: '', all: ''}, range = document.createRange(), posts = new Map();
  if (!document.body) return page;
  // Ô trong bảng tin có bài viết thì cả ô là chữ của người dùng, không có thì là thẻ của Facebook.
  const inPost = el => {
    const item = el.closest('[role="feed"] > *');
    if (item && !posts.has(item)) posts.set(item, item.matches(POST) || !!item.querySelector(POST));
    return !!item && posts.get(item);
  };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; page.all.length < 200000 && (node = walk.nextNode());) {
    const el = node.parentElement;
    if (!node.data || el.closest('script,style,noscript,template,' + DRAFT) || getComputedStyle(el).visibility !== 'visible') continue;
    range.selectNodeContents(node);
    if (!range.getClientRects().length) { page.all += ' '; page.notice += ' '; continue; }
    page.all += node.data;
    const near = el.closest(USER + ',' + NOTICE);
    if (near ? near.matches(NOTICE) : !inPost(el)) page.notice += node.data;
  }
  return page;
}

const clean = text => text.normalize('NFC').replace(/\s+/g, ' '), lower = text => text.toLowerCase().replace(/’/g, "'");
const read = async page => { const {notice = '', all = ''} = await page.evaluate(inPage).catch(() => null) || {}; return {notice: clean(notice), all: clean(all)}; };
const pageText = async page => (await read(page)).all;
const around = (text, at, word) => text.slice(Math.max(0, at - 80), at + word.length + 160).trim();

/* Trả về {word, around} hoặc null. before = pageText() ngay trước khi app bấm gửi: cụm cảnh báo mới hiện thêm sau đó
   thì tính là cảnh báo dù nằm trong bài hay dưới bình luận. mine = chữ app vừa gửi, không tính. */
async function findWarning(page, {before = null, mine = ''} = {}) {
  const {notice, all} = await read(page), low = lower(notice);
  const word = WORDS.find(w => low.includes(w));
  if (word) return {word, around: around(notice, low.indexOf(word), word)};
  if (before === null) return null;
  const now = lower(all), old = lower(before), own = lower(clean(mine)), count = (text, w) => text.split(w).length - 1;
  const fresh = WORDS.find(w => !own.includes(w) && count(now, w) > count(old, w));
  return fresh ? {word: fresh, around: around(all, now.lastIndexOf(fresh), fresh)} : null;
}
module.exports = { findWarning, pageText };
