'use strict';
/* Vài câu quyết định hẳn ý của bài mà đếm từ khoá hay đọc sai:
   người mua hỏi "ai cần bán…", người nói "đã mua được rồi", bài "đã bán", và chữ giải đấu nằm trong bài mua bán. */
const N = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])';
const re = (s, f = 'iu') => new RegExp(s.replaceAll('<', N).replaceAll('>', E), f);
// Mỗi câu viết hai kiểu: có dấu và không dấu. Bài không dấu được core.js bỏ dấu trước khi đưa vào.
const both = (accented, bare) => [re(accented), re(bare)];
const test = (pair, text, bare) => pair[bare ? 1 : 0].test(text);

const WHO = both('<(?:ai|(?:ae|a e|anh em|bác|bạn|anh|chị|bro|mọi người|mn)\\s+nào|có\\s+(?:ai|bác|bạn|ae|anh em))\\s+(?:đang\\s+|có\\s+)?(?:nhu cầu\\s+|cần\\s+|muốn\\s+)?(?:bán|pass|nhượng|thanh lý|thanh lí|để lại)>(?!\\s+(?:chạy|hàng|được|đc|giúp|hộ))',
  '<(?:ai|(?:ae|a e|anh em|bac|ban|anh|chi|bro|moi nguoi|mn)\\s+nao|co\\s+(?:ai|bac|ban|ae|anh em))\\s+(?:dang\\s+|co\\s+)?(?:nhu cau\\s+|can\\s+|muon\\s+)?(?:ban|pass|nhuong|thanh ly|de lai)>(?!\\s+(?:chay|hang|duoc|dc|giup|ho))');
// "ae bán lại em cây phá": em là người nói. "pass lại em Revo": em là cây cơ, phải có người được gọi đứng trước.
const TO_ME = both('<(?:ae|a e|anh em|bác|bạn|mọi người|mn)\\s+(?:nào\\s+)?(?:có\\s+)?(?:bán|pass|nhượng|để)\\s+(?:lại\\s+)?(?:cho\\s+)?(?:em|e|mình|mk|tui|tôi)>(?!\\s+(?:nó|này|nay))',
  '<(?:ae|a e|anh em|bac|moi nguoi|mn)\\s+(?:nao\\s+)?(?:co\\s+)?(?:ban|pass|nhuong|de)\\s+(?:lai\\s+)?(?:cho\\s+)?(?:em|e|minh|mk|tui|toi)>(?!\\s+(?:no|nay))');
const NEED = both('^[^\\p{L}\\p{N}]*(?:(?:em|e|mình|mk|tôi|tui|t)\\s+)?(?:đang\\s+)?cần\\s+(?:gấp\\s+)?(?:\\d+\\s+|một\\s+|con\\s+|em\\s+)?(?:ngọn|chuôi|cây|gậy|cơ|bộ|shaft|butt)>',
  '^[^\\p{L}\\p{N}]*(?:(?:em|e|minh|mk|toi|tui|t)\\s+)?(?:dang\\s+)?can\\s+(?:gap\\s+)?(?:\\d+\\s+|mot\\s+|con\\s+)?(?:ngon|chuoi|cay|gay|co|bo|shaft|butt)>');
const asksToBuy = (text, bare) => { const head = text.slice(0, 220); return test(WHO, head, bare) || test(TO_ME, head, bare) || test(NEED, head, bare); };

const FOUND = both('<(?:(?:đã|mới|vừa)\\s+(?:tìm|mua|kiếm|chốt)\\s+(?:được|đc|dc|xong)|(?:tìm|mua|kiếm)\\s+(?:được|đc|dc)\\s+(?:cây\\s+|hàng\\s+|ngọn\\s+|chuôi\\s+)?(?:rồi|r)|đã\\s+(?:có hàng|đủ hàng|tìm thấy))>',
  '<(?:(?:da|moi|vua)\\s+(?:tim|mua|kiem|chot)\\s+(?:duoc|dc|xong)|(?:tim|mua|kiem)\\s+(?:duoc|dc)\\s+(?:cay\\s+|hang\\s+|ngon\\s+|chuoi\\s+)?(?:roi|r)|da\\s+(?:co hang|du hang|tim thay))>');
const SELLING = both('<(?:pass|bán|thanh lý|thanh lí|nhượng|bay|xả)>', '<(?:pass|can ban|thanh ly|nhuong|bay)>');
const found = (text, bare) => { const head = text.slice(0, 300); return test(FOUND, head, bare) && !test(SELLING, head, bare); };

/* Đã bán. Bỏ các câu có chữ đó mà hàng vẫn còn: "chưa bán", "đã bán 100 cây uy tín", "nhanh kẻo hết hàng", "đã bán chuôi, còn ngọn". */
const SOLD = both('<(?:đã\\s+(?:bán|pass|bay|ra đi|chốt|có chủ|về chủ|lên đường|xong)|sold(?:\\s*out)?|(?:bán|chốt|bay|pass|xong|đi)\\s+(?:rồi|r)|hết hàng|hết rồi|có chủ(?:\\s+mới)?\\s+rồi)>',
  '<(?:da\\s+(?:ban|pass|bay|ra di|chot|co chu|ve chu|len duong|xong)|sold(?:\\s*out)?|(?:ban|chot|bay|pass)\\s+roi|het hang|het roi|co chu(?:\\s+moi)?\\s+roi)>');
const NOT_YET = both('<(?:chưa|chưa ai|không|ko|kẻo|kẻo lại|tránh|sắp|sợ|là|trước khi|đến khi|tới khi|khi|nào|nếu|ai|từng|shop|bên em|bên mình|em|mình)\\s*$',
  '<(?:chua|chua ai|khong|ko|keo|tranh|sap|so|la|truoc khi|den khi|toi khi|khi|nao|neu|ai|tung|shop|ben em|ben minh|em|minh)\\s*$');
const MANY = both('^\\s*(?:hơn|trên|gần|được|đc|hàng|rất|khá)?\\s*(?:\\d{2,}|hàng trăm|hàng nghìn|trăm|nghìn|nhiều|vài|cho)>', '^\\s*(?:hon|tren|gan|duoc|dc|hang|rat|kha)?\\s*(?:\\d{2,}|hang tram|hang nghin|tram|nghin|nhieu|vai|cho)>');
const LEFT = both('<còn\\s+(?:lại\\s+)?(?:hàng|ngọn|chuôi|cây|em|con|bộ|mỗi|(?:\\d+|một|vài|mấy)\\s+(?:ngọn|chuôi|cây|em|con|bộ|món))>', '<con\\s+(?:lai\\s+)?(?:hang|ngon|chuoi|cay|em|bo|moi|(?:\\d+|mot|vai|may)\\s+(?:ngon|chuoi|cay|em|con|bo|mon))>');
function sold(text, bare) {
  const s = SOLD[bare ? 1 : 0], all = new RegExp(s.source, s.flags + 'g');
  for (const m of text.matchAll(all)) {
    const before = text.slice(Math.max(0, m.index - 24), m.index), after = text.slice(m.index + m[0].length);
    const self = /^(?:đã|da|sold)/i.test(m[0]);
    if (test(NOT_YET, before, bare) && !(self && /(?:^|[^\p{L}])(?:em|mình|shop|bên em|bên mình|minh|ben em|ben minh)\s*$/iu.test(before))) continue;
    if (test(MANY, after, bare) || test(LEFT, after, bare)) continue;
    return true;
  }
  return false;
}

/* Chữ của giải đấu. "Chắc" chỉ có trong bài tổ chức giải. "Nhẹ" người mua bán cũng dùng: "em đánh hạng H", "đánh 1 giải rồi". */
const EVENT_WORDS = new Set(['cơ cấu giải thưởng', 'cơ cấu giải', 'lệ phí', 'đăng kí giải', 'đăng ký giải', 'tiếp nhận đki', 'tiếp nhận đăng ký', 'free slot', 'còn slot',
  'slot cuối', 'sl cuối', 'chốt danh sách', 'chia bảng', 'vđv', 'chưa có thành tích', 'xếp cao', 'bù 1 triệu', 'bán kết', 'tứ kết'].flatMap(w => [w, w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')]));
const isEvent = words => words.some(w => EVENT_WORDS.has(w)) || new Set(words).size >= 3;

module.exports = { asksToBuy, found, sold, isEvent };
