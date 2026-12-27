'use strict';
/* Khách hỏi dưới bài của em: nhận ra câu hỏi, chừa lượt trả lời, và nói rõ vì sao chưa trả lời. */
const C = require('./core');
const { notBuyer } = require('./not-buyer');

const SURE = 1, MAYBE = 2;   // giá trị cột pcmt.buyer. Báo cáo và Bán hàng chỉ tính SURE.
const HOUR = 3600e3, DAY = 24 * HOUR;

/* Các mẫu dưới đây so trên câu đã qua fold(): bỏ dấu, bỏ ký hiệu, viết thường. Chữ nào bỏ dấu sẽ lẫn nghĩa thì đổi trước:
   bạn/bán, dạ/đã, ảnh/anh, nhận/nhắn, hóng/hông, hơn/hôn, nhiều/nhiêu, quá/qua, mày/mấy, đắt/đặt, nhà/nha, giải/giá. */
const APART = { 'bạn': 'b', 'dạ': 'vang', 'ảnh': 'hinh', 'nhận': 'nhann', 'hóng': 'hongg', 'mày': 'mayy', 'đắt': 'mac', 'nhà': 'nhaf', 'giải': 'giair', 'vâng': 'vang', 'hơn': 'honn', 'nhiều': 'nhieuf', 'quá': 'wa' };
const ENDS = new Set(['oi', 'ơi', 'nhe', 'nhé', 'nha', 'a', 'ạ', undefined]), SOLD = new Set(['da', 'chua', 'duoc', 'dang', 'can', 'muon']);
const words = text => String(text || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
/* Gõ không dấu "ban" thì nhìn vị trí: cuối câu hoặc trước "oi", "nhe" là "bạn". */
const fold = text => { const list = words(text); return list.map((x, i) => x === 'ban' && ENDS.has(list[i + 1]) && !SOLD.has(list[i - 1]) ? 'b' : APART[x] || C.strip(x)).join(' ').replace(/[^a-z0-9]+/g, ' ').trim(); };
const NO = '(?:khong|kh|ko|k|hong|hog|hok|hk|hem|hon|ham|chua)';
const TAIL = '(?: (?:a|ah|ak|ha|nha|nhe|nhi|vay|v|the|z|day|b|shop|sop|ad|ae|bac|oi|e|em|m|mk|minh|anh|chi|c|voi|di|dc|duoc|do|nay|toi|t|luon|cho|xin|giup|trai|gai))*';
const I = '(?:minh|em|e|m|mk|anh|a|t|toi)';
const WHO = `(?:(?:cho )?${I} )?`;
const NUM = '(?:(?:ma|so|cay|con|mau|mon|ngon|chuoi|anh|hinh|m) ?(?:so |ma |thu )?)?\\d{1,2}';
const NOW = '(?:gio|(?<!(?:gia|cay|con|em|shop) )nay)';
const THING = `(?:${NUM}|(?:cay|em|con|ma|mon|mau|ngon|chuoi|bo)(?: nay| do| kia| dau tien| dau| cuoi)?|ca bo|ca hai|combo)`;
const MUCH = '(?:sao|nhieu|nhiu|bn|bnh|bnhiu|bao nhieu|bao nhiu|bao tien|may tien|nhieu tien|nhiu tien|the nao|ntn)';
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
  new RegExp(`(?:^| )(?:ship|cod|fix|bot|tra gop)(?: [a-z]+){0,4} ${NO}${TAIL}$`), new RegExp(`^(?:gia )?re honn?(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  // khách lớn tuổi gọi người bán bằng em: "em bán cho anh nha", "em bán cây này không"
  full(`(?:ban(?: lai)? cho|nhuong(?: lai)?(?: cho)?) ${I}(?: ${THING})?`), new RegExp(`(?:^| )ship(?: [a-z]+){0,4} ${MUCH}${TAIL}$`),
  full(`(?:em|shop|ban) (?:ban|de)(?: lai)? cho ${I}(?: ${THING})?`), full(`(?:${I}|shop|ban) ban(?: ${THING})? (?:${NO}|${MUCH})`),
  new RegExp(`^(?:co )?(?:ship|cod|fix|bot|giam|gop|tra gop|doi|giao luu|gl|trade)(?: [a-z]+){0,5} ${NO}${TAIL}$`),
  new RegExp(`^(?:shop (?:minh |em |b )?|ben (?:minh |shop |em )?|cay nay |em nay |ma \\d+ )?co(?! ai )(?: [a-z]+){1,5} ${NO}${TAIL}$`),
  new RegExp(`^(?:shop )?con(?: (?:hang|cay|mau|mon|ngon|chuoi|em|con))? (?:nao|gi|khac)(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  new RegExp(`(?:^| )(?:qua|ghe|den)(?: (?:nhaf?|shop|cho)(?: ${I})?)? (?:xem|coi|lay|thu)(?: [a-z]+){0,3} ${NO}${TAIL}$`),
  new RegExp(`(?:^| )(?:ck|chuyen khoan|coc)(?: [a-z]+){0,5} (?:${NO}|sao)${TAIL}$`),
  full(`(?:(?:cho|gui|xin) )*${WHO}(?:xin )?(?:dia chi|sdt|so dt|so dien thoai|zalo|so zalo|stk|so tk|so tai khoan)(?: coc)?(?: ${I} (?:ck|coc|chuyen khoan))?`),
  new RegExp(`(?:^| )(?:gui|cho|xin)(?: (?:xin|${I}|xem|vai|it)){0,3} (?:them (?:anh|hinh)|hinh|clip|video)(?: that)?(?: ${I})?(?: xem| coi)?${TAIL}$`),
  // "bộ này bán đứt bao nhiêu", "giá cả bộ sao shop"
  new RegExp(`(?:^| )(?:gia|ban|coc|bo|cay|con|combo|ngon|chuoi)(?: [a-z0-9]+){0,4} (?:nhieu|nhiu|bn|bnh|bnhiu|bao nhieu|bao nhiu|bao tien|may tien)${TAIL}$`), full(`gia(?: [a-z]+){0,4} ${MUCH}`),
  // "bữa trước em coi rồi nay em lấy", "ok mình qua lấy"
  new RegExp(`(?:^| )(?:${I}|${NOW}) (?:(?:mai|toi|chieu|qua|ghe|xin|muon|dat) )*(?:lay|mua|chot|coc)(?: (?:them|luon))?(?: ${THING})?(?: luon)?${TAIL}$`),
  full(`(?:(?:cay|con|em) nay )?de (?:cho )?${I}`), new RegExp(`(?:^| )thi (?:de|chot|giu)(?: cho)? ${I}${TAIL}$`), full(`${MUCH}(?: tien)?(?: 1)? (?:cay|con|ngon|bo)(?: nay)?`), full(`cho ${I} (?:\\d{1,2} )?(?:cay|con|ngon|bo)(?: nay)?`), full(`(?:${I} (?:tra|ra) )?${COST}(?: ${I})?(?: (?:lay|mua|chot))?`),
  full(`(?:ship|gui)(?: (?:nhanh|le|gap|qua))?(?: cho)? ${I}(?: ${THING})?(?: (?:ve|qua|toi|ra|vao)(?: [a-z0-9]+){1,4})?`), new RegExp(`^tu van (?:(?:giup|cho) )?${I}(?: |$)`),
  new RegExp(`^(?:cho )?(?:${I} )?xin (?:thong tin|info|link)(?: |$)`), full('(?:alo )?shop(?: oi| alo)?'), full(`goi (?:cho )?${I}`),
  full(`(?:shop )?(?:rep|check|tra loi)(?: (?:tin nhan|tin|ib|inbox|mess))?(?: (?:giup|cho))? ${I}`),
  full('(?:cho hoi )?(?:shop|cua hang|(?:qua )?(?:xem|coi|lay)(?: hang| cay)?(?: truc tiep)?) o (?:dau|cho nao|khu nao|quan may)')
];
const INBOX = new RegExp(`^(?:(?:${I}|shop) )?(?:(?:check|cham|rep|xin|cho|co|da|vua|moi) )?(?:ib+|ip+|in?bx?|inbo?x|ibox|pm|mess|nt|nhan|nhan tin)(?: (?:gia|cho|giup|voi|b|bac|shop|nha|nhe|a|ah|di|do|oi|nao|lien|thu|roi|check|rep|${I}))*$`);
const ZALO = new RegExp(`^(?:zl|zalo) ${I} (?:voi|giup|nha|nhe|di)$`);
/* Báo đã nhắn mà không gọi shop: khách hay người khác đều nói được. */
const SENT = new RegExp(`^(?:shop )?(?:${I} )?(?:(?:da|vua) )?(?:ib|inb|inbox|nhan|nhan tin)(?: (?:shop|cho|${I}))?(?: roi)?(?: (?:a|nha|nhe|do|b|day))*$`);
/* Hỏi rõ, hoặc nói rõ là muốn mua. Thiếu cả hai mà chỉ có "ib em" thì có thể là người khác chào hàng. */
const WANT = new RegExp(`(?:^| )(?:${I} (?:lay|mua|chot|muon|can|quan tam|xin|tim)|quan tam|cho (?:${I}|xin|hoi|xem)|xin|gui|giu|de lai (?:cho )?${I}|(?:ib|inb|inbox) (?:bao )?gia|con (?:hang |cay |nguyen )?thi|(?:lay|chot) (?:cay|ma|con|em|ngon|chuoi|luon)|(?:mua|dang can) cay nay|bot|fix|giam|gdtt|gia ${MUCH})(?: |$)|^${COST} (?:(?:${I}|shop) )?(?:lay|chot|duoc|nhe|nha|ok|ship|luon|di)(?: |$)`);
const IB_ONLY = /(?:^| )(?:ib|inb|inbox|ibox|pm)(?: |$)/;
/* Còn đang tính, hẹn qua: để em xem, đừng tự đáp. */
const LATER = new RegExp(`^(?:de|cho) ${I} (?:tinh|nghi|suy nghi|can nhac|xem lai)(?: |$)`);
/* "ib em báo giá", "giá tốt ib em": khách nhờ, hoặc người bán mời. Không rõ nên để em xem. */
const VAGUE_IB = [new RegExp(`^(?:quan tam )?(?:ib|inb|inbox|ibox) ${I} (?:de )?(?:bao|gui|xem|gia (?:mem|tot|re))(?: |$)(?!.*(?:voi|giup|shop)$)`), /^gia (?:tot|re|mem|si)(?: [a-z]+){0,3} (?:ib|inb|inbox)(?: |$)/];
/* Dấu hiệu muốn mua. Có một trong mấy ý này thì không bao giờ bỏ hẳn câu. */
const WISH = [
  new RegExp(`(?:^| )(?:${I}|${NOW}) (?:(?:xin|muon|can|dinh|qua|ghe|dat|nhan) )*(?:lay|mua|chot|coc)(?: |$)`), new RegExp(`(?:^| )(?:chot|giu|de|ship|gui)(?: nhanh| le)?(?: cho)? ${I}(?: |$)`),
  new RegExp(`(?:^| )cho ${I} (?:xin(?! (?:follow|fl|via|slot|phep))|hoi|xem|coi|dat|coc|\\d|cay|con)(?: |$)`), new RegExp(`(?:^| )de lai (?:cho )?${I}(?: |$)`), /(?:^| )(?:xin|cho) (?:gia|hinh|thong tin|info|dia chi|sdt|zalo|stk)(?: |$)/, /^(?:(?:xin phep|xin loi|xin|shop|em|minh|cho|muon) )*hoi (?:gia|mua)(?! thi)(?: |$)/, new RegExp(`(?:^| )bao gia (?:(?:cho|giup) )?${I}(?: |$)`), /^hongg gia(?: |$)/,
  new RegExp(`(?:^| )(?:fix|bot|giam) (?:xiu|ti|chut|di|them|nhe|${I})(?: |$)`), new RegExp(`(?:^| )(?:wa|qua|the) ${COST} (?:nhe|nha|shop|${I})(?: |$)`), /(?:^| )mua (?:cay|con) nay (?:nhe|nha|luon)(?: |$)/, /(?<!(?:ai|nao|ae|mn) )(?:can|muon) (?:lay|mua) \d/,
  new RegExp(`(?:^| )con (?:[a-z0-9]+ ){0,3}${NO}(?: |$)`), new RegExp(`(?:^| )(?:gia|cay|ngon|chuoi|bo|ship|coc)(?: [a-z0-9]+){0,3} ${MUCH}(?: |$)`), /(?:^| )con (?:hang|cay nay)(?: thi)? ib(?: |$)/,
  /(?:^| )(?:doi|len|sang)(?: lay)? (?:cay|con) (?:nay|do)(?: |$)/, /(?:^| )(?:lay|chot) (?:them|cay nay|ma \d+|cay (?:so )?\d+)(?: |$)/, /(?:^| )xin phep (?:shop )?(?:ib|inb|inbox)(?: |$)/
];
const NOT_BUY = new RegExp(`(?:^| )(?:khong|ko|dung|khoi|thoi)(?: (?!${I} )[a-z]+){0,2} (?:mua|lay)(?: |$)`);
/* Đã mua rồi, mua cây khác, hoặc nói không mua: không còn là khách của bài này. */
const BOUGHT = [new RegExp(`(?:^| )(?:${I} (?:da |moi |vua )?|da )(?:lay|mua|chot)(?: [a-z0-9]+){0,5} (?:roi|hom qua|hom truoc|(?:thang|nam|bua|dot) (?:truoc|ngoai|roi)|hoi [a-z]+|\\d+ nam)(?: |$)(?!.*(?:gio|nay|them|check) )`),
  new RegExp(`(?:^| )${I} mua(?: [a-z]+){0,4} \\d+(?:tr|m|cu)\\d*(?: |$)`), new RegExp(`^(?:hom qua|(?:hom|bua|thang|nam) (?:truoc|ngoai)) ${I} (?:lay|mua|chot)(?: |$)`), NOT_BUY, /^moi (?:lay|mua|chot|nhann)(?: |$)/];
const DONE = /(?:^| )(?:khac roi|danh|thich|phe|ngon|ung|dung|qua ok|rat ok|ok lam|yen tam|xong|uy tin)(?: |$)/;
/* "5tr mua được cây khác rồi", "3tr là đẹp": bàn giá, không phải trả giá. */
const TALK = new RegExp(`^${COST} (?:thi|la|mua duoc|cung|ma|moi dung)(?: |$)`);
const IGNORED = new RegExp(`^lai suat(?: |$)|(?:^| )${NO} (?:thay )?(?:rep|tra loi)(?: |$)`);
const HINT = new RegExp(`(?: ${NO}|nhi|vay|duoc chu|khi nao|the nao|ra sao)${TAIL}$|(?:^| )(?:gi|nao|dau|may|bao lau)(?: |$)|(?:^| )(?:moc|go|cung|moi|zin|that|carbon|radial|uniloc) hay [a-z]+`);
/* Câu cụt hoặc lửng: chưa đủ để tự trả lời. */
const LOOSE = [/^(?:cod|cb|ck|fix|bot|\d{1,2}|doi (?:cay|con|ngon|mon) (?:khac|nay))$/, new RegExp(`(?:^| )gia${TAIL}$`), /(?:^| )(?:cho|doi) (?:tin|rep)(?: |$)/, /(?:^| )(?:suy nghi|can nhac)(?: |$)/,
  /^shop o /, /(?:^| )(?:da|vua) (?:ck|coc|chuyen khoan|chot cay)(?: |$)/, /(?:^| )ship(?: qua| ve)? (?:nhe|nha)(?: |$)/, new RegExp(`^${I} (?:thich|ket|ung) (?:cay|con|em) nay`), new RegExp(`^tuan (?:sau|toi) ${I} (?:qua|ghe)`),
  new RegExp(`^(?:(?:mai|mot|chieu|toi|sang|cuoi tuan)(?: nay| mai)? ${I}|${I} (?:mai|mot|chieu|toi|sang)(?: nay| mai)?) (?:qua|ghe)(?: |$)`)];
const REALLY = /(?:^| )(?:hả|hở)(?: (?:shop|sop|ad|bạn|b|em|e|anh|a|bác))?$|(?:^| )(?:bán|hết|còn|chốt) .*(?:^| )à(?: \p{L}+)?$/u;
const ASKING = new RegExp(`(?: ${NO}|(?:^| )${MUCH}(?: (?:oz|li|ly|lang|gram|g|kg|cm|mm))?|(?:^| )(?:nao|gi|dau))${TAIL}$`);

/* Chữ đưa đẩy, lời khen chê đầu câu và "ib em" cuối câu không đổi ý phần giữa. */
const LEAD = /^(?:(?:ok|oke|vang|alo|hongg|long cue|(?:em )?(?:xin loi|xin phep|cam on)(?: (?:shop|b|em))?|(?:shop|em|b|bac) oi|(?:b|shop)(?= (?:ib|inb|inbox|nhan|de|giu|lay|cho) )) )+(?=\S)(?!shop$)/;
const MOOD = new RegExp(`^(?:(?:cay|hang|gia|mau|nhin|ngon|con|nay) )*(?:dep|ung|ngon|re|mac|cao|chat|ok|oke|tot|mem|thich|ket)(?: (?:wa|qua|the|lam|ghe|vay|that|vai|shop|troi|roi|(?:honn? )?(?:chut|ti)|(?:cay|con) nay))* (?=(?:ib|inb|inbox|gia|${I}|chot|de|giu|cho|ship|bot|fix|con|nhieu|bao|\\d+(?:tr|m|cu)))`);
const TAIL_IB = new RegExp(` (?:ib|inb|inbox|nhan)(?: ${I})?${TAIL}$`);
const some = (list, w) => list.some(r => r.test(w));

/* { buyer: SURE | MAYBE | 0, kind, still }. still = chỉ hỏi còn hàng không, không nêu số món. */
function readComment(text) {
  const kind = C.classifyComment(text, { postIntent: 'BAN' }).kind, w = fold(text), asks = /\?/.test(String(text)), short = w.length <= 60;
  const say = (buyer, still = false) => ({ buyer, kind: buyer === SURE ? 'MUA' : kind, still });
  if (short && !/[a-z]/.test(w) && asks) return say(w ? MAYBE : SURE);
  const body = w.replace(LEAD, ''), question = asks || ASKING.test(w), not = notBuyer(w, question) || notBuyer(body, question);
  const past = !question && some(BOUGHT, w), wish = !past && some(WISH, w);
  if (not === 'friend') return say(question && wish ? MAYBE : 0);
  if (not === 'sale') return say(wish ? MAYBE : 0);
  if (past) return say(DONE.test(w) || NOT_BUY.test(w) ? 0 : MAYBE);
  if (not && !wish && !IB_ONLY.test(w) || TALK.test(w) && !wish) return say(0);
  if (LATER.test(w) || some(VAGUE_IB, w) || IGNORED.test(w) || SENT.test(w) && / roi| da |^da |^vua /.test(w)) return say(MAYBE);
  const forms = [w, body, body.replace(MOOD, '')].flatMap(x => [x, x.replace(TAIL_IB, '')]);
  if (short) {
    const still = forms.find(x => some(STILL, x));
    if (still) return say(SURE, !/\d/.test(still));
    if (forms.some(x => some(ASKS, x) || INBOX.test(x) || ZALO.test(x))) return say(SURE);
  }
  if (kind === 'MUA') return say(!not && (question || HINT.test(w) || WANT.test(w)) ? SURE : MAYBE);
  if (wish || short && !/^[+.]/.test(String(text).trim()) && (some(LOOSE, w) || some(LOOSE, body) || REALLY.test(words(text).join(' ')))) return say(MAYBE);
  return say(kind === 'KHAC' && w.length <= 120 && (question || HINT.test(w)) ? MAYBE : 0);
}

/* Một phần năm hạn mức bình luận trong ngày để dành cho khách, trừ số câu đã trả lời. Không tăng tổng. */
const reserve = (dayLimit, repliedToday) => Math.max(0, Math.max(1, Math.round(dayLimit * 0.2)) - repliedToday);

/* Chọn bài mở đọc bình luận trong một vòng. Số bài mở giữ nguyên, chỉ đổi thứ tự. Bốn hàng, trên trước:
   0 bài có khách đang chờ · 1 bài chưa đọc lần nào, đăng từ 1 đến 24 giờ, mới trước · 2 bài dưới 24 giờ tới hạn đọc lại · 3 bài cũ hơn.
   Xếp thẳng theo hàng thì hàng trên đông (câu "có thể là khách" không ai đáp, hàng trăm bài mới chưa đọc) sẽ chiếm hết lượt mãi.
   Nên mỗi hàng được một bài trước, còn dư lượt mới lấy tiếp theo thứ tự hàng. Trong một hàng, bài quá hạn lâu nhất trước. */
const CHECK_SQL = `SELECT * FROM (
  SELECT q.*, ROW_NUMBER() OVER (PARTITION BY q.tier ORDER BY CASE WHEN q.tier = 1 THEN -q.postedAt ELSE q.nextCheckAt END, q.id) turn FROM (
    SELECT p.*, CASE
      WHEN EXISTS (SELECT 1 FROM pcmt c WHERE c.postId = p.id AND c.buyer > 0 AND c.replied = 0 AND c.dismissedAt = 0 AND c.closedAt = 0) THEN 0
      WHEN p.postedAt <= ? THEN 3
      WHEN p.lastCheckAt = 0 AND p.postedAt <= ? THEN 1
      ELSE 2 END tier
    FROM ppost p JOIN pjob j ON j.id = p.jobId
    WHERE p.acc = ? AND p.link != '' AND p.status = 'ok' AND p.nextCheckAt <= ? AND p.postedAt > ?) q)
  ORDER BY turn > 1, tier, turn LIMIT ?`;
const dueChecks = (x, acc, now, limit) => x.prepare(CHECK_SQL).all(now - DAY, now - HOUR, acc, now, now - 4 * DAY, limit);

/* Món một cây còn trong kho thì đáp thẳng "còn". Bài tổng không biết khách hỏi mã nào nên chỉ mời ib. */
const STILL_TEXTS = ['còn nha, ib {em|e} {nha|nhé}', 'còn ạ, ib em {nha|nhé}', 'dạ còn, ib em {coi thêm|gửi thêm ảnh} nha', 'vẫn còn nha, {ib|inbox} em'];

/* Câu hiện dưới mỗi khách chưa được trả lời. */
function waitReason(c, { now, on, replyOn, inWindow, pausedUntil, budget, issue }) {
  if (c.replied || c.dismissedAt || c.closedAt) return '';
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
module.exports = { SURE, MAYBE, readComment, reserve, dueChecks, STILL_TEXTS, waitReason, relabel };
