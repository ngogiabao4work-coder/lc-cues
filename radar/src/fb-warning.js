'use strict';
/* Tìm câu cảnh báo do chính Facebook hiện ra. Bài viết, bình luận, tin nhắn và ô đang soạn là chữ của người dùng nên bỏ qua. */
const WORDS = ['tạm thời bị chặn', 'bạn tạm thời', 'chúng tôi giới hạn tần suất', 'giới hạn số lần', 'xác nhận danh tính', 'xác minh danh tính', 'tài khoản của bạn đã bị hạn chế', 'đi ngược lại tiêu chuẩn cộng đồng', 'có vẻ như bạn đã lạm dụng',
  "you're temporarily blocked", 'we limit how often', 'your account has been restricted', 'account restricted', 'confirm your identity', 'goes against our community standards', 'misusing this feature', '1390008'];

function inPage() {
  const USER = '[role="article"],[role="feed"],div[aria-posinset],[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"],[role="textbox"],[role="log"],[role="grid"]';
  // Khung báo của Facebook nằm trong một bài vẫn được đọc: tính theo khung gần chữ nhất.
  const NOTICE = '[role="dialog"],[role="alertdialog"],[role="alert"],[role="status"]';
  let text = '';
  if (!document.body) return text;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; text.length < 60000 && (node = walk.nextNode());) {
    const el = node.parentElement, near = el.closest(USER + ',' + NOTICE);
    if (el.closest('script,style,noscript,template') || (near && !near.matches(NOTICE)) || !el.getClientRects().length) continue;
    text += node.data;
  }
  return text;
}

/* Trả về {word, around} hoặc null. */
async function findWarning(page) {
  const text = (await page.evaluate(inPage).catch(() => '')).normalize('NFC').replace(/\s+/g, ' '), low = text.toLowerCase().replace(/’/g, "'");
  const word = WORDS.find(w => low.includes(w)), at = word ? low.indexOf(word) : 0;
  return word ? { word, around: text.slice(Math.max(0, at - 80), at + word.length + 160).trim() } : null;
}
module.exports = { findWarning };
