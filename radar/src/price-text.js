'use strict';
/* ĐỌC TIỀN TRONG BÀI, dùng chung cho Radar, Khách hỏi, Thị trường và Săn hàng.
   Một bài hay có nhiều con số: giá bán, tiền cọc, phí ship, giá mua mới, giá món tặng kèm, số điện thoại, đường kính.
   amounts() tìm mọi số tiền và ghi vai của từng số. salePrice(), budget() chỉ việc chọn đúng vai. */

// Mọi phép tìm chạy trên cùng một chuỗi: chữ thường, còn dấu, độ dài giữ nguyên để so vị trí.
const lower = s => String(s || '').normalize('NFKC').normalize('NFC').toLowerCase().replace(/[\u200b-\u200f\ufeff]/g, '');
const plain = s => s.replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const hasAccent = s => /[\u0300-\u036f]/.test(s.normalize('NFD')) || s.includes('đ');

const PHONE = /(?<![\d.,])(?:\+?84|0)(?:[ .-]?\d){8,10}(?!\d)/g;
// "củ" là triệu, "cũ" là đồ cũ. Bài gõ không dấu thì "cu" chỉ là triệu khi đứng sau chữ nói về tiền.
const MILLION = '(?:triệu|trieu|tr|củ|cu|m)', THOUSAND = '(?:nghìn|nghin|ngàn|ngan|ka|k)', DONG = '(?:đồng|dong|vnđ|vnd|đ|d|₫)', END = '(?![\\p{L}\\d])';
const _ = '[ \\t]*';   // không nối số qua dòng khác: "6tr" rồi xuống dòng "2. Chuôi"
const TOKEN = new RegExp('(?<![\\p{L}\\d.,])(?:' + [
  `(?<full>\\d{1,3}(?:[.,]\\d{3}){1,3})(?:${_}(?<fullK>${THOUSAND})${END}|${_}${DONG}${END}|(?![\\d\\p{L}]|[.,]\\d))`,          // 3.500.000đ, 3.500k
  `(?<few>\\d{1,3})${_}${MILLION}${_}x+(?![\\p{L}])`,                                                                          // 4mx
  `(?<head>\\d{1,3})${_}(?<unit>${MILLION})(?<tail>(?:${_}(?!\\d+[ \\t]*(?:cây|ngọn|chuôi|em|con|cái|bộ|bao|năm|tháng|ngày|tuần|giờ|mặt|x|%|cay|ngon|chuoi|bo|thang|ngay)))?\\d{1,3})(?![\\d\\p{L}]|[.,]\\d)`,                                      // 3tr5, 3tr500
  `(?<dhead>\\d{1,2})đ(?<dtail>\\d)(?![\\d\\p{L}])`,                                                                          // 7đ5
  `(?<num>\\d{1,3}(?:[.,]\\d{1,2})?)${_}(?<unit2>${MILLION})(?<half>${_}(?:rưỡi|ruoi))?${END}`,                               // 3,5tr, 3 củ rưỡi
  `(?<thou>\\d{2,5})${_}${THOUSAND}${END}`,                                                                                   // 850k
  `(?<raw>[1-9]\\d{5,8})(?:${_}${DONG})?${END}`                                                                               // 3500000
].join('|') + ')', 'gu');
const MONEY_WORD = /(?:gia|tam|khoang|duoi|tren|tu|tai chinh|tc|ngan sach|con|ban|pass|bay|tien|coc|budget)\s*(?:ban|chi|con|la|tam|nhe|:)*\s*$/;
// Đường kính ngọn: "12.4 m" là mm gõ thiếu, "1m47" là chiều dài cơ.
const isSize = (g, before) => g.num && g.unit2 === 'm' && /^1[0-4][.,]\d{1,2}$/.test(g.num) && !MONEY_WORD.test(before);
const isLength = (g, before) => g.unit === 'm' && g.head === '1' && (g.tail.trim().length === 2 || /\b(?:dai|cao|chieu dai)\s*:?\s*$/.test(before));

const ROLES = [
  ['coc', /\b(?:coc|dat coc|giu cay|giu cho)(?:\s+(?:truoc|giu|nhe|tam|khoang|cay))*\s*:?\s*$/],
  ['ship', /\b(?:ship|phi ship|cuoc|van chuyen|xang xe|xang)(?:\s+(?:cod|tq|hang|toan quoc))*\s*:?\s*$/],
  ['bu', /\bbu(?:\s+(?:them|tru|tien|lai))*\s*:?\s*$/],
  ['gop', /\b(?:tra gop|gop)(?:\s+(?:moi thang|thang|tu|chi))*\s*:?\s*$/],
  ['bot', /\b(?:fix|bot|giam|bot loc)(?:\s+(?:nhe|them|cho|luon|ngay|xang xe|xang))*\s*:?\s*$/],
  ['goc', /\b(?:gia (?:goc|cu|niem yet|hang|moi|shop|thi truong)|niem yet|mua (?:moi|luc|gia|vao|ve|hang|hom)|luc mua|hang moi|moi la|ngoai shop|shop (?:ban|de)|nguyen gia|bill)(?:\s+(?:moi|la|tam|gia|het|hon|khoang|hang))*\s*:?\s*$/],
  ['kem', /\b(?:tang|kem|tri gia|gia tri|qua)\b[^\d\n,.;]*(?:\d+x\d+[^\d\n,.;]*)?$/]
];
const LABEL = /\b(?:gia|gia ban|ban|pass|con|bay|ra di|de lai|de|chot|len|thanh ly)(?:\s+(?:ban|pass|chi|con|la|em|no|lai|nhanh|re|luon|nha|nhe|yeu thuong|tot|dep))*\s*[:~=-]?\s*$/;
const MASKED = /^\s*(?:x+|hon|trung|may|le|nho|lon)(?![a-z])(?!\s*(?:ngon|chuoi|cay|bao))/;
const APPROX = /\b(?:tam|khoang|hon|duoi|tren|tu)\s*[:~]?\s*$/;

function read(text) {
  const source = lower(text), accent = hasAccent(source);
  const phoneless = source.replace(PHONE, m => ' '.repeat(m.length));
  // Bỏ dấu từng ký tự để vị trí không lệch.
  const flat = Array.from(phoneless, c => { const p = plain(c); return p.length === c.length ? p : c; }).join('');
  return { accent, text: phoneless, flat };
}
function amounts(text) {
  const { accent, text: t, flat } = read(text), out = [];
  for (const m of t.matchAll(TOKEN)) {
    const g = m.groups, end = m.index + m[0].length;
    const clause = flat.slice(Math.max(0, m.index - 60), m.index).split(/[\n;]|[.,!?](?=\s)/).at(-1), after = flat.slice(end, end + 24);
    const bareCu = /(?<=\d\s*)cu(?=\d|\s|$)/.test(m[0]);
    if (bareCu && (accent || !(MONEY_WORD.test(clause) || g.tail || g.half))) continue;
    if (isSize(g, clause) || (g.head && isLength(g, clause))) continue;
    let value = null, approx = false, masked = '';
    if (g.full) {
      value = Number(g.full.replace(/[.,]/g, '')) * (g.fullK ? 1000 : 1);
      if (!g.fullK && value < 50000) { if (/\bgia(?:\s+(?:ban|chi|con|la))*\s*:?\s*$/.test(clause) && value >= 1000) value *= 1000; else continue; }
    } else if (g.few) { value = (Number(g.few) + 0.5) * 1e6; approx = true; }
    else if (g.head) { const tail = g.tail.trim(); value = Number(g.head) * 1e6 + Number(tail) * 10 ** (6 - tail.length); }
    else if (g.dhead) value = (Number(g.dhead) + Number(g.dtail) / 10) * 1e6;
    else if (g.num) {
      value = (parseFloat(g.num.replace(',', '.')) + (g.half ? 0.5 : 0)) * 1e6;
      masked = MASKED.exec(after)?.[0] || '';
      if (masked) value = null;
    } else if (g.thou) value = Number(g.thou) * 1000;
    else { value = Number(g.raw); if (value % 1000) continue; }
    if (value !== null) value = Math.round(value);
    if (value > 1e9) continue;
    let role = ROLES.find(([, re]) => re.test(clause))?.[0] || 'sale';
    if (role === 'ship' && value > 500000) role = 'sale';                     // "bao ship 5tr" vẫn là giá bán
    if (role === 'bot' && value > 2e6) role = 'sale';                         // "fix 5tr" là giá cuối, "fix 200k" là bớt
    if (role === 'sale' && value !== null && value <= 500000 && /^\s*(?:tien |phi )?(?:ship|xang)\b/.test(after)) role = 'ship';
    if (/^\s*(?:\/|mot|moi|1)?\s*thang\b/.test(after)) role = 'gop';
    out.push({ value, raw: flat.slice(m.index, end) + masked, at: m.index, end, approx, role,
      label: role === 'sale' && LABEL.test(clause), about: APPROX.test(clause) });
  }
  // "giá 3500" không có đơn vị: tính nghìn.
  if (!out.some(a => a.role === 'sale')) {
    const m = /(?<=\bgia(?:\s+(?:ban|chi|con|la))*\s*:?\s*)([1-9]\d{2,4})(?![\d.,]*[\d%])(?!\s*(?:x|(?:mm|cm|g|gr|oz|m|k|tr)\b))/.exec(flat);
    if (m) out.push({ value: Number(m[1]) * 1000, raw: m[1], at: m.index, end: m.index + m[1].length, approx: false, role: 'sale', label: true, about: false });
  }
  return out.sort((a, b) => a.at - b.at);
}
/* Giá bán của bài. Số có chữ "giá, pass, còn" đứng trước được ưu tiên, rồi tới số đầu tiên. */
function salePrice(text) {
  const all = amounts(text), sale = all.filter(a => a.role === 'sale');
  const pick = sale.find(a => a.label) || sale[0] || all.find(a => a.role === 'kem');
  return pick ? { value: pick.value, raw: pick.raw.trim(), ...(pick.approx && { approx: true }) } : { value: null, raw: '' };
}

/* Tiền người mua có. Thêm tiếng lóng "7 xị", "4 lít", "2đ" và số trơn sau "tài chính". Có nhiều số thì lấy số lớn nhất làm trần. */
const SLANG = /(?<![\p{L}\d.,])(\d{1,2}(?:[.,]\d)?)\s*(xị|xi|lít|lit|l|đ|d)(\d)?(?![\p{L}\d])/gu;
const BUYING = /(?:tai chinh|tchinh|tc|ngan sach|budget|tam|khoang|duoi|co|tam gia)\s*$/;
const BARE = /(?<![a-z])(?:tai chinh|tchinh|tc|ngan sach|budget)\s*(?:duoi|tam|khoang|<)?\s*:?\s*(\d{1,2}(?:[.,]\d)?)(?![\d.,]*[\da-z])/;
function budget(text) {
  const short = String(text || '').slice(0, 400), { text: t, flat } = read(short);
  if (/\bvai tram\b/.test(flat)) return 500000;
  const values = amounts(short).filter(a => ['sale', 'kem', 'bot'].includes(a.role) && a.value && !/\b(?:co ban|ban lai|pass lai|can pass|can ban)\b[^\n,.;]*$/.test(flat.slice(Math.max(0, a.at - 40), a.at))).map(a => a.value);
  for (const m of t.matchAll(SLANG)) {
    const n = parseFloat(m[1].replace(',', '.')) + (m[3] ? Number(m[3]) / 10 : 0), hundred = /^[xl]/.test(m[2]);
    const before = flat.slice(Math.max(0, m.index - 20), m.index), after = flat.slice(m.index + m[0].length, m.index + m[0].length + 25);
    if (/^(?:l|đ|d)$/.test(m[2]) && m.index > 3 && !BUYING.test(before) && !/do lai|do xuong|quay dau|\b(?:tim|kiem|can|mua|co)\b/.test(after)) continue;   // "2d", "3l" lẻ loi không chắc là tiền
    values.push(n * (hundred ? 1e5 : 1e6));
  }
  const bare = BARE.exec(flat);
  if (bare) { const v = parseFloat(bare[1].replace(',', '.')) * 1e6; if (v >= 3e5) values.push(v); }
  const fit = values.map(Math.round).filter(v => v >= 1e5 && v <= 2e8);
  return fit.length ? Math.max(...fit) : null;
}
module.exports = { amounts, salePrice, budget };
