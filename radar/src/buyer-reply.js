'use strict';
/* Khách hỏi dưới bài của em: nhận ra câu hỏi, chừa lượt trả lời, và nói rõ vì sao chưa trả lời. */
const C = require('./core');
const { notBuyer } = require('./not-buyer');

const SURE = 1, MAYBE = 2;   // giá trị cột pcmt.buyer. Báo cáo và Bán hàng chỉ tính SURE.
const HOUR = 3600e3, DAY = 24 * HOUR;

/* Các mẫu dưới đây so trên câu đã bỏ dấu, bỏ ký hiệu, viết thường. */
const NO = '(?:khong|kh|ko|k|hong|hog|hok|hk|hem|hon|ham|chua)';
const TAIL = '(?: (?:a|ah|ak|ha|nha|nhe|nhi|vay|v|the|z|day|b|ban|shop|sop|ad|ae|bac|oi|e|em|m|mk|minh|anh|chi|c|voi|di|dc|duoc|do|nay|toi|t|luon|cho|xin|giup))*';
const I = '(?:minh|em|e|m|mk|anh|a|t|toi)';
const WHO = `(?:(?:cho )?${I} )?`;
const NUM = '(?:(?:ma|so|cay|con|mau|mon|ngon|chuoi|anh|hinh|m) ?(?:so |ma |thu )?)?\\d{1,2}';
const THING = `(?:${NUM}|(?:cay|em|con|ma|mon|mau|ngon|chuoi|bo)(?: nay| do| kia| dau tien| dau| cuoi)?|ca bo|ca hai|combo)`;
const MUCH = '(?:sao|nhieu|nhiu|bn|bnh|bnhiu|bao nhieu|bao nhiu|bao tien|may tien|the nao|ntn)';
const COST = '\\d+ ?(?:tr|trieu|m|cu|k)\\d*';
const full = s => new RegExp(`^${s}${TAIL}$`);
/* Hỏi còn hàng: "còn không", "hết chưa", "bán chưa", "ai lấy chưa". */
const STILL = [full('(?:van )?con(?: chu)?'), new RegExp(`(?:^| )con(?: (?:hang|nguyen|du|cay|em|con|ma|mon|mau|ngon|chuoi|nay|do|no|so|ban|\\d{1,2})){0,4} ${NO}${TAIL}$`),
  full('chua (?:ban|ai lay) (?:chu|ha)'), full('(?:(?:cay|em|con|ngon) nay )?(?:da )?(?:ban|chot|bay|het)(?: hang| roi)? chua'), full('(?:co )?ai (?:lay|mua|chot|coc)(?: cay nay| roi)? chua')];
const ASKS = [
  full(`(?:(?:cho|bao|xin|hoi|check|gui) )*${WHO}(?:(?:xin|hoi|biet) )*(?:gia|za)(?: ${THING})?(?: ${MUCH})?`), full(`${THING} gia(?: ${MUCH})?`), full(`${THING} ${MUCH}`), full(MUCH),
  full(`(?:gia )?(?:cuoi|net|chot|fix)(?: nhat| cung)? ${MUCH}`), full('gia (?:cuoi|net|s)'),
  full('(?:ma|so|cay|mau|mon) ?(?:so |ma |thu )?\\d{1,2}(?: (?:va |voi )?\\d{1,2})*(?: gia)?'), full(`de lai ${MUCH}`), full('(?:cay nay |em nay )?ban chu'),
  full(`${WHO}(?:lay|chot|giu|de|mua|dat|coc|dat coc)(?: lai)?(?: (?:giup|ho))?(?: (?:cho )?${I})?(?: 1)?(?: ${THING})?(?: (?:toi|den) (?:mai|chieu|cuoi tuan))?`),
  full(`(?:cho|ban cho) ${I} (?:${NUM}|(?:cay|em|con|mon|ngon|bo) (?:nay|do|kia))`), full(`gia (?:ib|inb|inbox)(?: ${I})?`), full(`(?:ib|inb|inbox) (?:${I} )?(?:gia )?(?:${NUM}|(?:cay|em|con|mon|ngon|bo) nay)`),
  full(`${WHO}(?:quan tam|qt)(?: ${THING})?`), full(`(?:fix|bot|giam)(?: (?:cho|con|xuong|them|${I}))* ${COST}`),
  new RegExp(`(?:^| )(?:fix|bot|giam)(?: (?:xiu|ti|chut|nhe|it|them|nua|cho|di|shop|nha|${I})){1,6}(?: (?:lay|mua|chot))?${TAIL}$`),
  new RegExp(`(?:^| )(?:ship|cod|fix|bot)(?: [a-z]+){0,4} ${NO}${TAIL}$`), new RegExp(`^re hon(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  // khách lớn tuổi gọi người bán bằng em: "em bán cho anh nha", "em bán cây này không"
  full(`(?:ban(?: lai)? cho|nhuong(?: lai)?(?: cho)?) ${I}(?: ${THING})?`), new RegExp(`(?:^| )ship(?: [a-z]+){0,4} ${MUCH}${TAIL}$`),
  full(`(?:em|shop|ban) (?:ban|de)(?: lai)? cho ${I}(?: ${THING})?`), full(`(?:${I}|shop|ban) ban(?: ${THING})? (?:${NO}|${MUCH})`),
  new RegExp(`^(?:co )?(?:ship|cod|fix|bot|giam|gop|tra gop|doi|giao luu|gl|trade)(?: [a-z]+){0,5} ${NO}${TAIL}$`),
  new RegExp(`^(?:shop |ben minh |cay nay |em nay |ma \\d+ )?co(?! ai )(?: [a-z]+){1,5} ${NO}${TAIL}$`),
  new RegExp(`^(?:shop )?con(?: (?:hang|cay|mau|mon|ngon|chuoi|em|con))? (?:nao|gi|khac)(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  new RegExp(`(?:^| )(?:qua|ghe|den)(?: (?:nha|shop|cho)(?: ${I})?)? (?:xem|coi|lay|thu)(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  new RegExp(`(?:^| )(?:ck|chuyen khoan|coc)(?: [a-z]+){0,5} (?:${NO}|sao)${TAIL}$`),
  full(`(?:(?:cho|gui|xin) )*${WHO}(?:xin )?(?:dia chi|sdt|so dt|so dien thoai|zalo|so zalo|stk|so tk|so tai khoan)(?: coc)?`),
  new RegExp(`(?:^| )(?:gui|cho|xin)(?: (?:xin|${I}|xem|vai|it)){0,3} (?:them (?:anh|hinh)|hinh|clip|video)(?: ${I})?(?: xem| coi)?${TAIL}$`),
  full('(?:cho hoi )?(?:shop|cua hang|(?:qua )?(?:xem|coi|lay)(?: hang| cay)?(?: truc tiep)?) o (?:dau|cho nao|khu nao|quan may)')
];
/* Có dấu mới phân biệt được "nhắn mình" với "nhận mình". */
const INBOX = /^(?:(?:em|e|mình|minh|m|mk|anh|a|tôi|t|shop) )?(?:(?:check|chấm|cham|rep|xin|cho|có|co|đã|da|vừa|mới) )?(?:ib+|ịb|ip+|in?bx?|inb|inbo?x|ibox|pm|nt|nhắn|nhan|nhắn tin|nhan tin)(?: (?:giá|gia|cho|giúp|giup|với|voi|mình|minh|em|e|m|mk|anh|a|tôi|t|bạn|ban|b|bác|shop|nha|nhé|nhe|ạ|ah|đi|di|đó|ơi|oi|nào|liền|thử|rồi|roi|check|rep))*$/u;
const ZALO = /^(?:zl|zalo) (?:mình|minh|em|e|m|mk|anh) (?:với|voi|giúp|giup|nha|nhé|nhe|đi)$/u;
/* Hỏi rõ, hoặc nói rõ là muốn mua. Thiếu cả hai mà chỉ có "ib em" thì có thể là người khác chào hàng. */
const WANT = new RegExp(`(?:^| )(?:${I} (?:lay|mua|chot|muon|can|quan tam|xin|tim)|quan tam|cho (?:${I}|xin|hoi|xem)|xin|gui|giu|de lai (?:cho )?${I}|(?:ib|inb|inbox) (?:bao )?gia|con (?:hang |cay |nguyen )?thi|(?:lay|chot|mua) (?:cay|ma|con|em|ngon|chuoi|luon)|bot|fix|giam|gdtt|gia ${MUCH})(?: |$)|^${COST}`);
const IB_ONLY = /(?:^| )(?:ib|inb|inbox|ibox|pm)(?: |$)/;
/* Còn đang tính, hẹn qua: để em xem, đừng tự đáp. */
const LATER = new RegExp(`^(?:de|cho) ${I} (?:tinh|nghi|suy nghi|can nhac|xem lai)(?: |$)`);
/* "ib em báo giá": khách nhờ báo, hoặc người bán mời. Không rõ nên để em xem. */
const VAGUE_IB = new RegExp(`^(?:ib|inb|inbox|ibox) ${I} (?:de )?(?:bao|gui|xem)(?: |$)(?!.*(?:voi|giup|shop)$)`);
const IGNORED = new RegExp(`(?:^| )${NO} (?:thay )?(?:rep|tra loi)(?: |$)`);
const HINT = new RegExp(`(?: ${NO}|nhi|vay|khi nao|the nao|ra sao)${TAIL}$|(?:^| )(?:gi|nao|dau|may|bao lau)(?: |$)|(?:^| )(?:moc|go|cung|moi|zin|that|carbon|radial|uniloc) hay [a-z]+`);
/* Câu cụt hoặc lửng: chưa đủ để tự trả lời. */
const LOOSE = [/^(?:cod|cb|ck|fix|bot|\d{1,2}|doi (?:cay|con|ngon|mon) (?:khac|nay))$/, new RegExp(`(?:^| )gia${TAIL}$`), /(?:^| )(?:cho|doi) (?:tin|rep)(?: |$)/, /(?:^| )(?:suy nghi|can nhac)(?: |$)/,
  new RegExp(`^(?:(?:mai|mot|chieu|toi|sang|cuoi tuan)(?: nay| mai)? ${I}|${I} (?:mai|mot|chieu|toi|sang)(?: nay| mai)?) (?:qua|ghe)(?: |$)`)];
const REALLY = /(?:^| )(?:hả|hở)(?: (?:shop|sop|ad|bạn|b|em|e|anh|a|bác))?$|(?:^| )(?:bán|hết|còn|chốt) .*(?:^| )à(?: \p{L}+)?$/u;
const ASKING = new RegExp(`(?: ${NO}|(?:^| )${MUCH}|(?:^| )(?:nao|gi|dau))${TAIL}$`);

const plain = text => C.strip(String(text || '').toLowerCase()).replace(/[^a-z0-9?]+/g, ' ').trim();
const accented = text => String(text || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/* Chữ đưa đẩy đầu câu và "ib em" cuối câu không đổi ý phần giữa. */
const LEAD = /^(?:(?:ok|oke|da|dạ|vang|vâng|alo|(?:shop|em|b|ban|bạn|bac|bác) (?:oi|ơi)) )+(?=\S)/u;
const TAIL_IB = new RegExp(` (?:ib|inb|inbox|nhan)(?: ${I})?${TAIL}$`);

/* { buyer: SURE | MAYBE | 0, kind, still }. still = chỉ hỏi còn hàng không, không nêu số món. */
function readComment(text) {
  const kind = C.classifyComment(text, { postIntent: 'BAN' }).kind;
  const t = plain(text), asks = t.includes('?'), w = t.replace(/\?/g, ' ').replace(/\s+/g, ' ').trim().replace(LEAD, '');
  const said = accented(text).replace(LEAD, ''), core = w.replace(TAIL_IB, ''), short = w.length <= 60;
  if (short && !/[a-z]/.test(w) && asks) return { buyer: w ? MAYBE : SURE, kind, still: false };
  const question = asks || ASKING.test(w);
  if (notBuyer(w, said, question)) return { buyer: 0, kind, still: false };
  if (LATER.test(w) || VAGUE_IB.test(w) || IGNORED.test(w)) return { buyer: MAYBE, kind, still: false };
  const still = short && STILL.some(r => r.test(core));
  if (still || short && (ASKS.some(r => r.test(w) || r.test(core)) || INBOX.test(said) || ZALO.test(said))) return { buyer: SURE, kind: 'MUA', still: still && !/\d/.test(core) };
  if (kind === 'MUA') return { buyer: question || HINT.test(w) || WANT.test(w) || !IB_ONLY.test(w) ? SURE : MAYBE, kind, still: false };
  if (short && !/^[+.]/.test(String(text).trim()) && (LOOSE.some(r => r.test(w)) || REALLY.test(said))) return { buyer: MAYBE, kind, still: false };
  return { buyer: kind === 'KHAC' && w.length <= 120 && (question || HINT.test(w)) ? MAYBE : 0, kind, still: false };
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
  if (c.buyer === MAYBE) return 'App không tự trả lời';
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
