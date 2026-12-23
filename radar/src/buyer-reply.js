'use strict';
/* Khách hỏi dưới bài của em: nhận ra câu hỏi, chừa lượt trả lời, và nói rõ vì sao chưa trả lời. */
const C = require('./core');

const SURE = 1, MAYBE = 2;   // giá trị cột pcmt.buyer. Báo cáo và Bán hàng chỉ tính SURE.
const HOUR = 3600e3, DAY = 24 * HOUR;

/* Các mẫu dưới đây so trên câu đã bỏ dấu, bỏ ký hiệu, viết thường. */
const NO = '(?:khong|kh|ko|k|hong|hog|hok|hk|hem|hon|chua)';
const TAIL = '(?: (?:a|ah|ak|ha|nha|nhe|nhi|vay|v|the|z|b|ban|shop|sop|ad|ae|bac|oi|e|em|m|mk|minh|anh|chi|c|voi|di|dc|duoc|do|day|nay|toi|t|luon|cho|xin))*';
const WHO = '(?:(?:cho )?(?:minh|em|e|m|mk|anh|a|t|toi) )?';
const NUM = '(?:(?:ma|so|cay|con|mau|mon|ngon|chuoi) ?(?:so |ma )?)?\\d{1,2}';
const THING = `(?:${NUM}|(?:cay|em|con|ma|mon|mau|ngon|chuoi)(?: nay| do| kia| dau)?)`;
const MUCH = '(?:sao|nhieu|nhiu|bn|bnh|bnhiu|bao nhieu|bao nhiu|the nao|ntn)';
const full = s => new RegExp(`^${s}${TAIL}$`);
const STILL = [full('con(?: chu)?'), new RegExp(`(?:^| )con(?: (?:hang|nguyen|du|cay|em|con|ma|mon|mau|ngon|chuoi|nay|do|no|so|ban|\\d{1,2})){0,4} ${NO}${TAIL}$`)];
const ASKS = [
  full(`(?:bao |xin |hoi |check )?${WHO}(?:xin |hoi )?gia(?: ${THING})?(?: ${MUCH})?`), full(`${THING} gia(?: ${MUCH})?`), full(`${THING} ${MUCH}`), full(MUCH),
  full('(?:ma|so|cay|mau|mon) ?(?:so |ma )?\\d{1,2}(?: (?:va |voi )?\\d{1,2})*(?: gia)?'), full(`de lai ${MUCH}`), full('(?:cay nay |em nay )?(?:da )?(?:ban|chot|bay|di) (?:chua|chu)'),
  full(`${WHO}(?:lay|chot|giu|de|mua)(?: (?:giup|ho))?(?: (?:cho )?(?:minh|em|e|m))?(?: 1)?(?: ${THING})?`),
  full(`${WHO}(?:quan tam|qt)(?: ${THING})?`),
  new RegExp(`^(?:co )?(?:ship|cod|fix|bot|giam|gop|tra gop|doi|giao luu|gl|trade)(?: [a-z]+){0,5} ${NO}${TAIL}$`),
  new RegExp(`^(?:shop |ben minh |cay nay |em nay |ma \\d+ )?co(?: [a-z]+){1,5} ${NO}${TAIL}$`),
  full(`${WHO}(?:xin )?(?:dia chi|sdt|so dt|so dien thoai|zalo|so zalo)`)
];
/* Có dấu mới phân biệt được "nhắn mình" với "nhận mình". */
const INBOX = /^(?:(?:check|chấm|cham|rep|xin|cho|có|co|đã|vừa) )?(?:ib+|ịb|ip+|in?bx?|inb|inbo?x|ibox|pm|nt|nhắn|nhan|nhắn tin|nhan tin)(?: (?:giá|gia|cho|giúp|với|voi|mình|minh|em|e|m|mk|anh|a|tôi|t|bạn|ban|b|bác|shop|nha|nhé|nhe|ạ|ah|đi|di|ơi|oi|nào|liền|thử|rồi))*$/u;
/* Khen, chọc, khách cũ kể chuyện: dễ dính chữ "mua", "ship", "chốt". */
const CHAT = /^(?:mua (?:roi|cua)|da (?:mua|nhan|chot)|ship (?:nhanh|le)|chot don|con (?:tre|nhieu|du)|gia (?:tot|re|dep|ngon|cao|hop ly|ok|on|mem|chat)|\d+ diem)(?: |$)/;
const HINT = new RegExp(`(?: ${NO}|nhi|vay|khi nao|the nao|ra sao)${TAIL}$|(?:^| )(?:gi|nao|dau|may|bao lau)(?: |$)`);

const plain = text => C.strip(String(text || '').toLowerCase()).replace(/[^a-z0-9?]+/g, ' ').trim();
const accented = text => String(text || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/* { buyer: SURE | MAYBE | 0, kind, still }. still = chỉ hỏi còn hàng không, không nêu số món. */
function readComment(text) {
  const kind = C.classifyComment(text, { postIntent: 'BAN' }).kind;
  const t = plain(text), w = t.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim(), asks = t.includes('?');
  if (w.length <= 60 && !/[a-z]/.test(w) && asks) return { buyer: w ? MAYBE : SURE, kind, still: false };
  const still = w.length <= 60 && STILL.some(r => r.test(w));
  if (still || w.length <= 60 && (ASKS.some(r => r.test(w)) || INBOX.test(accented(text)))) return { buyer: SURE, kind: 'MUA', still: still && !/\d/.test(w) };
  if (kind === 'MUA') return { buyer: CHAT.test(w) && !asks ? 0 : SURE, kind, still: false };
  if (CHAT.test(w) && !asks) return { buyer: 0, kind, still: false };
  return { buyer: kind === 'KHAC' && w.length <= 120 && (asks || HINT.test(w)) ? MAYBE : 0, kind, still: false };
}

/* Một phần năm hạn mức bình luận trong ngày để dành cho khách, trừ số câu đã trả lời. Không tăng tổng. */
const reserve = (dayLimit, repliedToday) => Math.max(0, Math.max(1, Math.round(dayLimit * 0.2)) - repliedToday);

/* Bài mới đáng ngó hơn: đa số khách hỏi trong ngày đầu. Số bài mở mỗi vòng giữ nguyên. */
const CHECK_ORDER = `(? - p.nextCheckAt + 600000) * CASE WHEN p.postedAt > ? THEN 6 WHEN p.postedAt > ? THEN 3 ELSE 1 END DESC`;
const checkOrderArgs = now => [now, now - 6 * HOUR, now - DAY];

/* Món một cây còn trong kho thì đáp thẳng "còn". Bài tổng không biết khách hỏi mã nào nên chỉ mời ib. */
const STILL_TEXTS = ['còn nha, ib {em|e} {nha|nhé}', 'còn ạ, ib em {nha|nhé}', 'dạ còn, ib em {coi thêm|gửi thêm ảnh} nha', 'vẫn còn nha, {ib|inbox} em'];

/* Câu hiện dưới mỗi khách chưa được trả lời. */
function waitReason(c, { now, on, replyOn, inWindow, pausedUntil, budget, issue }) {
  if (c.replied || c.dismissedAt) return '';
  if (c.buyer === MAYBE) return 'Chưa chắc là khách nên app không tự trả lời';
  if (c.handled) return 'Em đã nhận trả lời câu này';
  if (!replyOn) return 'Đang tắt tự trả lời';
  if (issue) return 'App không tự trả lời: ' + issue;
  if (now - c.postedAt > 4 * DAY) return 'Bài quá 4 ngày, app không tự trả lời nữa';
  if (!c.replyAt) return c.replyNote || 'Không có lịch tự trả lời câu này';
  if (!on) return 'Chờ: tự chạy đang tắt';
  if (pausedUntil > now) return 'Chờ: acc đang nghỉ';
  if (budget <= 0) return 'Chờ: hết lượt bình luận hôm nay';
  if (!inWindow) return 'Chờ tới khung giờ đăng';
  if (c.replyNote) return 'Sẽ thử lại: ' + c.replyNote;
  return c.replyAt > now ? 'App sắp trả lời' : 'Chờ acc rảnh để trả lời';
}

/* Câu đọc sót ở bản cũ: đưa vào danh sách cho em xem, không hẹn trả lời để khỏi gửi dồn. */
function relabel(x, since) {
  const set = x.prepare("UPDATE pcmt SET buyer = ?, kind = ?, replyAt = 0, replyNote = 'Bản cũ đọc sót câu này, em trả lời giúp' WHERE id = ?");
  const posts = new Set();
  for (const c of x.prepare(`SELECT id, postId, text FROM pcmt WHERE buyer = 0 AND seenAt > ? AND verified = 1 AND dismissedAt = 0 AND handled = 0 AND replied = 0`).all(since)) {
    const r = readComment(c.text);
    if (!r.buyer) continue;
    set.run(r.buyer, r.kind, c.id);
    posts.add(c.postId);
  }
  return posts;
}
module.exports = { SURE, MAYBE, readComment, reserve, CHECK_ORDER, checkOrderArgs, STILL_TEXTS, waitReason, relabel };
