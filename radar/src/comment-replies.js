'use strict';
/* Nhận ra câu em đã tự trả lời khách trên Facebook, kể cả khi phản hồi đang bị thu gọn. */
const {cardTime} = require('./publication-review'), {strip} = require('./core');
const label = text => strip(String(text || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/* Mở phản hồi thu gọn ngay dưới các bình luận đã chọn, trên trang đang mở. Trả về số nút đã bấm. */
async function openReplies(page, targets) {
  let clicked = 0;
  for (const target of targets) {
    if (clicked >= 3) break;
    const found = await page.evaluate(slot => {
      document.querySelectorAll('[data-lcr-replies]').forEach(e => e.removeAttribute('data-lcr-replies'));
      const article = document.querySelector(`[data-lcr-comment="${slot}"]`);
      if (!article) return false;
      const root = article.closest('[data-lcr-post]') || article.closest('[role="dialog"],[role="main"],main');
      if (!root) return false;
      const isTop = a => /^(bình luận|comment)/i.test((a.getAttribute('aria-label') || '').trim());
      const button = /^(xem (tất cả )?(\d+ )?(phản hồi|câu trả lời)|.{1,80} đã (trả lời|phản hồi)\b|view (all )?(\d+ )?repl(y|ies)|.{1,80} replied\b)/i;
      // Đi lên tới khung chỉ chứa đúng bình luận này, để không bấm nhầm phản hồi của người khác.
      for (let box = article; box && box !== root && box !== document.body; box = box.parentElement) {
        if ([...box.querySelectorAll('[role="article"]')].some(a => a !== article && isTop(a))) return false;
        const hit = [...box.querySelectorAll('[role="button"]')].find(b => !b.closest('a[href]') && b.getClientRects().length &&
          button.test((b.innerText || '').normalize('NFC').replace(/\s+/g, ' ').trim()));
        if (hit) { hit.setAttribute('data-lcr-replies', ''); return true; }
      }
      return false;
    }, target).catch(() => false);
    if (!found) continue;
    if (!await page.locator('[data-lcr-replies]').first().click({timeout:2000}).then(() => true, () => false)) continue;
    clicked++;
    await page.waitForTimeout(900 + Math.floor(Math.random() * 700));
  }
  return clicked;
}

/* Câu của em trả lời đúng người này, và nằm sau câu họ hỏi. Facebook ghi tên người được trả lời ở đầu câu;
   không có tên thì tính cho người viết ngay phía trên trong cùng nhánh. */
function answerTo(comment, own, comments) {
  const parent = comment.reply ? comment.parentId : comment.id;
  if (!parent) return null;
  const others = comments.filter(c => (c.id === parent || c.parentId === parent) && !own.includes(c));
  return own.find(answer => {
    if (answer.parentId !== parent || (comment.reply && answer.order < comment.order)) return false;
    const text = label(answer.text) + ' ', named = others.map(c => label(c.author)).filter(n => n && text.startsWith(n + ' '));
    const to = named.sort((a, b) => b.length - a.length)[0] ||
      label(others.filter(c => c.order < answer.order).sort((a, b) => b.order - a.order)[0]?.author);
    return to === label(comment.author);
  }) || null;
}

/* Chủ bài, hoặc bình luận mang đúng tên một tài khoản của em. Trong hộp thoại Facebook có lúc không đọc được chủ bài. */
function ownReplies({comments = [], ownComments = []}, settings) {
  const names = new Set([...(settings.accs || []).map(a => a.name), ...(settings.ownAuthors || [])].map(label).filter(Boolean));
  return [...ownComments, ...comments.filter(c => names.has(label(c.author)))].filter(c => c.reply && c.parentId);
}

function markAnswered(x, postId, result, settings) {
  const own = ownReplies(result, settings), update = x.prepare(`UPDATE pcmt SET replied = 1, handled = 1, replyAt = 0, buyer = 1,
    replyText = CASE WHEN replyText = '' THEN ? ELSE replyText END
    WHERE postId = ? AND facebookId = ? AND buyer > 0 AND verified = 1 AND replied != 1 AND dismissedAt = 0`);
  let changed = 0;
  for (const comment of own.length ? result.comments : []) {
    const answer = comment.id && !own.includes(comment) && answerTo(comment, own, result.comments);
    if (!answer) continue;
    const text = answer.text.startsWith(comment.author + ' ') ? answer.text.slice(comment.author.length + 1) : answer.text;
    changed += Number(update.run(text, postId, comment.id).changes);
  }
  return changed;
}

/* Facebook chỉ ghi "4 ngày", nên đây là giờ ước lượng. Không đọc được thì trả 0. */
const askedAt = (time, now) => cardTime('', time, now)?.until || 0;
/* Một lượt đọc có thể gặp nhiều khách mới. Báo đủ số người và tên, mỗi người một dòng với câu mới nhất của họ. */
function newBuyersText(list, item, group) {
  const people = new Map();
  for (const c of list) { const key = c.authorId || c.author || c.id; people.delete(key); people.set(key, c); }
  const all = [...people.values()];
  if (!all.length) return null;
  const name = c => c.author || 'Khách ẩn danh', say = (c, n) => `${name(c)}: ${String(c.text || '').replace(/\s+/g, ' ').slice(0, n)}`, what = item || 'bài của em';
  return { title: all.length === 1 ? `💬 Khách hỏi: ${what}` : `💬 ${all.length} khách hỏi: ${what}`,
    body: all.length === 1 ? `${say(all[0], 100)} · ${group || ''}` : all.slice(0, 4).map(c => say(c, 40)).join('\n') + (all.length > 4 ? `\nvà ${all.length - 4} khách nữa` : ''),
    log: `💬 ${all.length > 1 ? all.length + ' khách' : 'Khách'} hỏi dưới bài "${item || ''}" (${group || ''}): ${all.map(c => say(c, 60)).join(' · ')}` };
}
module.exports = { newBuyersText,openReplies, answerTo, ownReplies, markAnswered, askedAt};
