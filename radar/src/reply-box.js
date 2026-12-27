'use strict';
/* Nhận ra ô trả lời vừa mở khi Facebook đặt nó ngoài khung bình luận của khách, không có aria-controls.
   Phải ra đúng một ô, không chắc thì không gõ: gõ nhầm là đăng nhầm bình luận hoặc nhắn nhầm người. */
const { CHAT } = require('./fb-warning');

const EDIT = 'div[role="textbox"][contenteditable="true"]';
const OLD = 'data-lcr-old-box', FOUND = 'data-lcr-reply-box';
const WAIT = 300, TRIES = 10;   // dò lại tối đa khoảng 3 giây

/* Gọi ngay trước khi bấm Phản hồi: ô nào đang hiện lúc này là ô cũ. */
const markBoxes = page => page.evaluate(({ edit, old, found }) => {
  for (const el of document.querySelectorAll(`[${old}],[${found}]`)) { el.removeAttribute(old); el.removeAttribute(found); }
  for (const el of document.querySelectorAll(edit)) if (el.getClientRects().length) el.setAttribute(old, '');
}, { edit: EDIT, old: OLD, found: FOUND });

/* Chạy trong trang. Tả cấu trúc từng ô đang thấy so với bình luận của khách (không lấy chữ trong ô).
   pick = 'fresh' | 'open' thì đánh dấu ô duy nhất đạt yêu cầu và trả về số ô đạt. */
function inPage(article, { edit, old, found, chat, name, pick }) {
  const scopeOf = el => el.closest('[role="dialog"],[role="main"],main');
  const isTop = a => /^(bình luận|comment)/i.test((a.getAttribute('aria-label') || '').trim());
  const norm = s => String(s || '').normalize('NFC').toLowerCase().replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const inChat = el => {
    const d = el.closest('[role="dialog"]');
    return !!d && (new RegExp(chat.label, 'i').test(d.getAttribute('aria-label') || '') || d.matches(chat.body));
  };
  const scope = scopeOf(article);
  const boxes = [...document.querySelectorAll(edit)].filter(el => el.getClientRects().length).map(el => {
    let common = article;
    while (common && !common.contains(el)) common = common.parentElement;
    const tops = common ? [common, ...common.querySelectorAll('[role="article"]')].filter(a => a.matches('[role="article"]') && a !== article && isTop(a)).length : -1;
    const label = (el.getAttribute('aria-label') || '').trim(), text = norm(el.innerText);
    const info = { label, inArticle: !!el.closest('[role="article"]'), inDialog: !!el.closest('[role="dialog"]'), fresh: !el.hasAttribute(old),
      sameScope: !!scope && scopeOf(el) === scope, chat: inChat(el),
      main: el.hasAttribute('data-lcr-comment-box') || /^(viết bình luận|bình luận|write a (public )?comment|comment\b)/i.test(label.normalize('NFC')),
      below: !!(article.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING),
      topComments: tops < 0 ? -1 : tops + 1, content: !text ? 'trống' : text === norm(name) ? 'đúng tên khách' : 'chữ khác' };
    return { el, info, ok: info.sameScope && !info.chat && !info.main && info.below && tops === 0 };
  });
  if (!pick) return boxes.map(b => b.info);
  const hits = boxes.filter(b => b.ok && (pick === 'fresh' ? b.info.fresh : b.info.content !== 'chữ khác'));
  if (hits.length === 1) hits[0].el.setAttribute(found, '');
  return hits.length;
}
const args = (name, pick) => ({ edit: EDIT, old: OLD, found: FOUND, chat: CHAT, name, pick });

/* article: locator của đúng bình luận khách. Trả locator ô trả lời, hoặc null. */
async function findReplyBox(page, article, name) {
  let hits = 0;
  for (let i = 0; i < TRIES && !hits; i++) {
    if (i) await page.waitForTimeout(WAIT);
    hits = await article.evaluate(inPage, args(name, 'fresh'), { timeout: 1500 });
  }
  // Ô đã mở sẵn từ lượt trước: chỉ nhận khi trống hoặc mới có tên khách.
  if (!hits) hits = await article.evaluate(inPage, args(name, 'open'), { timeout: 1500 });
  return hits === 1 ? page.locator(`${EDIT}[${FOUND}]`).filter({ visible: true }) : null;
}

/* Ô này có phải vừa hiện ra sau lần bấm Phản hồi không. */
const isFresh = box => box.evaluate((el, old) => !el.hasAttribute(old), OLD);

/* Cho file chẩn đoán khi không gửi được. */
const describeBoxes = (page, slot, name) => page.locator(`[role="article"][data-lcr-comment="${Number(slot)}"]`).evaluate(inPage, args(name, ''), { timeout: 1500 });

module.exports = { markBoxes, findReplyBox, isFresh, describeBoxes };
