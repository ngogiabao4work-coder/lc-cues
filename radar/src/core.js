'use strict';
/* LC Radar – lõi xử lý chữ (không phụ thuộc trình duyệt, test được bằng Node).
   - Phân loại ý định: MUA / BAN / HOI_DAP / KHAC / SKIP (shop thu mua → bỏ qua)
   - Bóc tên sản phẩm, giá
   - So độ giống để gộp trùng
   - Đổi "2 giờ", "Hôm qua"… ra thời điểm gần đúng */

// ---------- Chuẩn hoá ----------
function lower(s) {
  return String(s || '').normalize('NFKC').normalize('NFC').toLowerCase() // NFKC: đổi chữ kiểu 𝐁𝐎𝐋𝐃 / 𝙞𝙩𝙖𝙡𝙞𝙘 về chữ thường
    .replace(/[​-‏﻿]/g, '').replace(/[ \t ]+/g, ' ').trim();
}
function strip(s) { // bỏ dấu tiếng Việt
  return lower(s).replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}
function accentRatio(s) {
  const letters = (String(s).match(/\p{L}/gu) || []).length || 1;
  const acc = (lower(s).normalize('NFD').match(/[̀-ͯ]/g) || []).length + (String(s).match(/[đĐ]/g) || []).length;
  return acc / letters;
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function phraseRe(p) { // khớp nguyên cụm, không dính chữ khác
  const re = new RegExp('(?<![\\p{L}\\p{N}])' + esc(p).replace(/ /g, '\\s+') + '(?![\\p{L}\\p{N}])', 'giu');
  re.key = String(p).toLowerCase().trim().split(/\s+/)[0] || '';   // v1.9.1: lọc nhanh – chữ đầu không có trong bài thì khỏi chạy regex
  return re;
}

// ---------- Luật phân loại (v3 – chấm điểm, 05/11 chiều) ----------
// Mỗi cụm có NHÃN + TRỌNG SỐ. Cụm dài khớp trước rồi che lại (vd "ae nào tìm" → BÁN, không bị đếm thành "tìm" → MUA).
// Nhãn đặc biệt:  OFF = không liên quan (giải đấu, bàn, phụ kiện, cơ CLB, spam…) → ẩn, không đếm
//                 SKIP = shop đi thu mua số lượng → ẩn, không đếm
const R = (label, w, list, off) => list.map(p => ({ label, w, p, off }));
const RULE_DEFS = [
  // ===== OFF: giải đấu (tác giả sẽ vào black list) =====
  ...R('OFF', 9, ['giải đấu', 'giải 9 bi', 'giải 9bi', 'giải 9 ball', 'giải 8 bi', 'giải 10 bi', 'giải open', 'giải pool', 'giải carom',
    'giải libre', 'giải đơn', 'giải đôi', 'giải bida', 'giải bi-a', 'giải billiards', 'đăng kí giải', 'đăng ký giải', 'cơ cấu giải thưởng',
    'cơ cấu giải', 'lệ phí', 'rank i-k', 'rank i', 'i-k', 'giải i', 'giải 9 bị', 'vđv', 'chưa có thành tích', 'tiếp nhận đki', 'tiếp nhận đăng ký', 'free slot', 'còn slot', 'slot cuối', 'sl cuối', 'chốt danh sách', 'chia bảng', 'rank h', 'hạng hi',
    'hạng h', 'h-i-k', 'h-i', 'hik', 'xếp cao', 'bù 1 triệu', 'giải đấu sắp tới'], 'giai'),
  // từ hay đi kèm giải đấu nhưng cũng gặp trong bài bán ("dành cho cơ thủ") → nhẹ, phải có thêm từ khác mới thành OFF
  ...R('OFF', 3, ['cơ thủ', 'giải thưởng', 'vô địch'], 'giai'),
  // ===== OFF: bàn, phòng, khoá học, thảm =====
  ...R('OFF', 9, ['bàn bida', 'bàn bi-a', 'bàn billiards', 'bàn billiard', 'bàn pool', 'bàn lỗ', 'bàn carom', 'bàn aplus', 'bàn tonado',
    'bàn dimon', 'mẫu bàn', 'góc bàn', 'thay nỉ', 'nỉ', 'thảm', 'cho thuê', 'khoá học', 'khóa học', 'học phí', 'lớp học', 'đèn bàn',
    'đèn số', 'bảng tỉ số', 'bảng tỷ số', 'giá để cơ', 'nắn cơ', 'bộ nắn', 'máy đánh bi', 'lót máy'], 'ban'),
  // ===== OFF: cơ / ngọn giá rẻ cho câu lạc bộ =====
  ...R('OFF', 9, ['cho clb', 'cơ clb', 'thay cơ cho clb', 'câu lạc bộ', 'chủ clb', 'ae clb', 'các clb', 'phục vụ khách', 'sỉ lẻ', 'giá sỉ',
    'ngọc mỹ', 'diamond', 'diamon', 'adam ii', 'ngọn adam', 'cơ lết', 'đầu lết'], 'clb'),
  // ===== OFF: phụ kiện lẻ (chỉ tính OFF khi không nhắc tới gậy/ngọn/chuôi – xử lý ở dưới) =====
  ...R('OFF', 7, ['rọ', 'lơ', 'bóng', 'bi số', 'găng', 'găng tay', 'găng lơ', 'đệm', 'bịt ren', 'con lăn', 'kẹp lơ', 'hộp lơ', 'hộp tẩy',
    'tẩy f1', 'đầu tẩy', 'tẩy kamui', 'phíp', 'nối', 'chân bao'], 'phukien'),
  ...R('OFF', 9, ['tìm bàn', 'cần bàn', 'mua bàn', '1 bàn', 'một bàn', 'bàn pass', 'bàn lướt', 'bàn hãng', 'bàn tập', 'bàn để tập',
    'bao lắp đặt', 'lắp đặt', 'mở clb', 'mở quán', 'kiếm bàn', 'tìm mua bàn', 'sang clb', 'sang quán', 'sang nhượng', 'giá thuê', 'mặt bằng',
    'thuê mb', 'máy lạnh', 'clb bida', 'clb bi-a', 'quán bida', 'quán bi-a'], 'ban'),
  // ===== OFF: dịch vụ (đổi ren, thay tay da, spa…) =====
  ...R('OFF', 9, ['đổi ren', 'thay ren', 'chuyển ren', 'thay tay da', 'quấn tay', 'quấn lại tay', 'tìm chỗ', 'kiếm chỗ',
    'spa chuôi', 'nhận spa', 'dịch vụ', 'sửa gậy', 'sửa cơ', 'nắn ngọn', 'sơn lại', 'thay tẩy', 'thay phíp', 'máy sửa cơ', 'sửa chữa gậy'], 'dichvu'),
  // ===== OFF: đồ câu cá, đồ không liên quan =====
  ...R('OFF', 9, ['cần câu', 'đồ câu', 'cần spin', 'máy câu', 'câu cá', 'cước câu'], 'khac'),
  // ===== OFF: spam / lạc đề =====
  ...R('OFF', 9, ['hoa hồng', 'làm nhiệm vụ', 'chào mừng các thành viên', 'chào mừng thành viên', 'cafe sáng', 'cà phê sáng',
    'cho thuê phòng', 'kiếm tiền', 'việc làm', 'tuyển dụng', 'đối tác', 'b2b', 'hợp tác kinh doanh', 'tuyển nhân viên', 'tuyển ctv'], 'spam'),
  // ===== SKIP: shop đi thu mua số lượng =====
  ...R('SKIP', 9, ['chuyên thu mua', 'nhận thu mua', 'thu mua gậy', 'thu mua cơ', 'thu cũ đổi mới', 'cần thu mua', 'cần thu thêm',
    'cần gom thêm', 'gom thêm', 'thu gậy', 'thu số lượng', 'số lượng vô hạn', 'thu mua bán', 'bên em cần thu', 'em cần thu', 'e cần thu',
    'cần thu gậy', 'qua tận nơi thu', 'thu giá hợp lí', 'thu giá hợp lý', 'nguồn sỉ', 'tìm nguồn', 'lấy sỉ', 'nhập sỉ', 'số lượng lớn', 'sll',
    'đơn vị nào có', 'nhập hết']),
  // ===== Che lại (không tính) =====
  ...R('NEU', 0, ['mua bán', 'mua - bán', 'mua · bán', 'mua/bán', 'mua & bán', 'mua và bán', 'các bạn', 'bạn nào', 'tầm giá', 'tầm trung',
    'bao check', 'bao test', 'bao zin', 'bao real', 'bao ship', 'bao đổi trả', 'thanks ad', 'cảm ơn ad', 'xin phép admin', 'xin phép ad',
    'mong ad duyệt', 'ad duyệt', 'vô địch tầm giá', 'mua về', 'mua về chỉ việc', 'giá mua', 'mới mua', 'ae mua', 'anh em mua',
    'tự mua', 'mua sắm', 'người mua', 'khách mua',
    // tả tình trạng gậy, không phải đi tìm dịch vụ
    'đã thay tẩy', 'vừa thay tẩy', 'mới thay tẩy', 'đã thay ren', 'vừa thay ren', 'mới thay ren', 'đã thay phíp', 'vừa thay phíp', 'mới thay phíp',
    'đã thay tay da', 'mới thay tay da', 'đã đổi ren', 'đã chuyển ren', 'đã lên tẩy', 'mới lên tẩy', 'vừa lên tẩy']),
  // ===== NGƯỜI BÁN gọi khách (phải dài hơn các cụm MUA bên dưới) =====
  ...R('BAN', 6, ['ae nào tìm', 'anh em nào tìm', 'bác nào tìm', 'ai đang tìm', 'ae nào đang tìm', 'anh em nào đang tìm', 'ae đang tìm',
    'anh em đang tìm', 'ae nào cần', 'anh em nào cần', 'bác nào cần', 'ai cần', 'ae cần', 'anh em cần', 'cho ae nào cần', 'ae có nhu cầu',
    'ai có nhu cầu', 'có nhu cầu', 'ae nào có nhu cầu', 'tìm em nha', 'tìm em', 'cần tìm chủ', 'tìm chủ', 'cần ngọn nào', 'cần mã nào',
    'ưng mã nào', 'ưng em nào', 'ưng bộ nào', 'ae ưng', 'anh em ưng', 'hứng thú', 'nhã hứng', 'kết nối đi', 'ae kết nối',
    'ae nào còn tìm', 'anh em nào còn tìm', 'còn tìm', 'thì đây ae', 'thì đây anh em', 'đây ae', 'đây anh em', 'tìm một người', 'tìm người',
    'em cần ra', 'e cần ra', 'em cần bay', 'e cần bay', 'em cần bán', 'e cần bán', 'em cần pass', 'em cần thanh lí', 'em cần thanh lý',
    'em cần xả', 'mình cần bán', 'mình cần pass', 'mình cần bay', 'mình cần ra', 'cần nhượng', 'em cần nhượng', 'em cần sang',
    'tìm chủ mới', 'lên đường tìm chủ', 'lên đường', 'trả giá là mua', 'giá ib', 'giá inbox', 'giá liên hệ', 'giá niêm yết', 'có lẻ',
    'ai trả', 'thiện chí', 'tình trạng khoảng', 'cho ae tập', 'cho anh em tập']),
  // ===== MUA =====
  ...R('MUA', 6, ['cần tìm', 'cần mua', 'tìm mua', 'muốn mua', 'đang tìm mua', 'ai có', 'ai còn', 'ai pass', 'ai bán', 'ai để lại',
    'ai nhượng', 'có ai bán', 'có ai pass', 'ae nào có', 'anh em nào có', 'bác nào có', 'ae nào pass', 'anh em nào pass', 'quay đầu tìm',
    'cần kiếm', 'đang tìm', 'tìm kiếm chuôi', 'tìm kiếm ngọn', 'cần 1 cây', 'cần 1 ngọn', 'cần 1 chuôi', 'cần một', 'cần 1 em',
    'cần ôm', 'ôm thêm', 'ae có hàng', 'ai có hàng', 'bác nào có hàng', 'anh em có hàng', 'cmt hình', 'cmt giá',
    'báo giá e', 'báo giá em', 'quăng ảnh', 'gửi ảnh cmt', 'em tìm', 'e tìm', 'mình tìm', 'mk tìm']),
  ...R('MUA', 3, ['tìm', 'kiếm', 'săn', 'hốt']),
  ...R('MUA', 2, ['em cần', 'e cần', 'mình cần', 'mk cần']),
  // ===== BÁN =====
  ...R('BAN', 6, ['cần pass', 'cần bán', 'bán', 'pass', 'thanh lý', 'thanh lí', 'ra đi', 'cần ra đi', 'cần bay', 'bay', 'xả', 'xả hàng',
    'xả nốt', 'nhượng lại', 'nhượng', 'để lại', 'dư', 'có dư', 'sẵn', 'sẵn hàng', 'lên hàng', 'lên ít hàng', 'lên tạm', 'về hàng', 'hàng về',
    'mới về', 'về được', 'về đc', 'sale', 'fix', 'lẻ chuôi', 'lẻ ngọn', 'sang tên', 'cần ra', 'vỡ mâm', 'bán bớt', 'đẩy', 'hi sinh',
    'chan', 'múc', 'nhặt', 'ae nhặt', 'mời ae', 'mời anh em', 'còn sót', 'xót', 'còn vài', 'còn ít', 'tồn kho', 'cần tiền', 'gả']),
  ...R('BAN', 3, ['qtam', 'quan tâm', 'tham khảo', 'cho ae', 'cho anh em', 'liên hệ em', 'lh em', 'nhắn em', 'ib em', 'inbox em', 'ib e',
    'ib mình', 'giá tốt', 'giá đẹp', 'giá yêu thương', 'tặng kèm', 'free ship', 'ship cod', 'bảo hành']),
  // ===== HỎI ĐÁP =====
  ...R('HOI_DAP', 6, ['nên mua', 'nên chọn', 'nên lấy', 'nên dùng', 'có nên', 'so sánh', 'hay hơn', 'xin ý kiến', 'cho em hỏi',
    'cho mình hỏi', 'cho hỏi', 'phân biệt', 'thật hay giả', 'real hay fake', 'check giúp', 'check hộ', 'định giá giúp', 'đi được giá',
    'đi đc giá', 'được bao nhiêu', 'đc bao nhiêu', 'thu được bao nhiêu', 'thu được bnh', 'có shop nào', 'shop nào', 'địa chỉ', 'cái nào',
    'oke hơn', 'ok hơn', 'ở đâu', 'mua ở đâu', 'giá bao nhiêu', 'bnh', 'chơi gì', 'ngọn gì', 'gì ok', 'tư vấn giúp', 'giúp em với', 'có được']),
  // ===== TRAO ĐỔI → KHÁC =====
  ...R('KHAC', 5, ['trade', 'giao lưu sang', 'giao lưu qua', 'gl bù trừ', 'gl qua', 'đổi bù', 'nhận đổi', 'cần đổi', 'muốn đổi', 'đổi sang'])
];
const SAFE_SINGLE_NOACCENT = new Set(['pass', 'sale', 'fix', 'trade', 'qtam', 'review', 'tim', 'kiem']);
function buildRules(noAccent) {
  const list = [];
  for (const d of RULE_DEFS) {
    const q = noAccent ? strip(d.p) : d.p;
    if (noAccent && !q.includes(' ') && !SAFE_SINGLE_NOACCENT.has(q)) continue;
    if (noAccent && /bàn|lẻ/.test(d.p)) continue; // "bàn" ≠ "bán", "lẻ" ≠ "lẽ" – bài không dấu thì không phân biệt được
    list.push({ ...d, q, re: phraseRe(q), key: String(q).toLowerCase().split(/\s+/)[0] }); // key: lọc nhanh – chữ đầu không có trong bài thì khỏi chạy regex (v1.8.1, nhanh ~5 lần)
  }
  return list.sort((a, b) => b.q.length - a.q.length); // cụm dài trước
}
const RULES_ACC = buildRules(false);
const RULES_NOACC = buildRules(true);
const RAW_RULES = RULE_DEFS; // giữ tên cũ cho chỗ khác dùng

// ngân sách của người MUA: phải có SỐ đi kèm ("tầm 2tr", "4m đổ lại", "tc 1m2", "4,5 củ tìm")
const BUDGET_RE = /((tầm|khoảng|dưới|tc|tài chính|tchinh|ngân sách|budget|tam|khoang|duoi|ngan sach)\s*\d)|(\d\s*(tr|m|k|củ|cu|triệu|trieu)?\d*\s*(đổ lại|trở xuống|đổ xuống|quay đầu|do lai|tro xuong|quay dau))|(\d[\d,.]*\s*(củ|cu)\b)/i;
const PRICE_LABEL_RE = /(giá|💰|price|gia ban|gia:|\bgia\b)/i;
const SPEC_LINE_RE = /^\s*[•➤\-+*✅🔹▪️◾●>]*\s*(hãng|hang|size|ren|phíp|phip|tẩy|tay|tip|ferrule|đầu|khớp|joint|tình trạng|tinh trang|tt\s*:|độ mới|cân nặng|trọng lượng|nặng|đường kính|chiều dài|taper|ngọn|chuôi|giá)\b/gim;
const SOLD_RE = /(đã bán|đã pass|đã ra đi|đã chốt|sold|đã có chủ|da ban|da pass)/i;
const CUE_WORD_RE = /(ngọn|chuôi|gậy|phá|nhảy|(?<![\p{L}])cơ(?![\p{L}])|cây|combo|full bộ|(?<![\p{L}])ngon(?![\p{L}])|chuoi|(?<![\p{L}])gay(?![\p{L}]))/iu; // v1.5: sửa lỗi chữ "cơ" không bao giờ khớp
const SELL_SIGNALS = [
  /(^|\n)\s*[•➤\-+*]*\s*(tình trạng|tinh trang|tt)\s*:/i,
  /(^|\n)\s*[•➤\-+*💰]*\s*giá\s*[:：]/i,
  /\d\s*(m|tr|đ)\s*x+\b|\b\d+\s*trx\b|\bmx\b|\d\s*đ\s*\d/i,
  /\b(gdtt|giao dịch trực tiếp|ship cod|cod|ship toàn quốc|ship tq|shipcode)\b/i,
  /\b(lướt|siêu lướt|99%|98%|95%|keng|like new|likenew|như mới|new)\b/i,
  /(\b0\d{2,3}[.\s]?\d{3}[.\s]?\d{3,4}\b|\blh\b|\bzalo\b|\bzl\b|hotline)/i,
  /\b(check real|bao check|bao test|full ppf|còn sổ|full box|fullbox|full hộp)\b/i,
  /(tình trạng|tinh trang|tt)\s*(khoảng|tầm|khoang|tam)?\s*:?\s*\d{2}\s*%/i,
  /gi[aá]\s*[:：]?\s*(ib+|inbox|ibox|liên hệ|lh)\b/i
];
const PRICE_TAG_RE = /gi[aá]\s*[:：]?\s*\d[\d.,]*\s*(củ|cu|tr|m|k|triệu|trieu)?\s*\d*/gi; // "giá: 7củ5" là giá BÁN, không phải ngân sách
const BULK_RE = /\b\d{2,3}\s*-\s*\d{2,3}\s*(cái|set|cây|bộ|cay|bo|cai)\b/i;  // "lấy 50-100 cái" → shop gom số lượng

function classify(message, images = 0, prod = null) {
  const text = lower(message);
  const noAcc = accentRatio(message) < 0.03;
  const src = noAcc ? strip(message) : text;
  const head = src.slice(0, 260);
  const rules = noAcc ? RULES_NOACC : RULES_ACC;
  const score = { MUA: 0, BAN: 0, HOI_DAP: 0, KHAC: 0, OFF: 0, SKIP: 0 };
  const offWhy = {};
  const evidence = [];
  const taken = [];
  const zOff = src.slice(0, 600).toLowerCase(), zHead = head.toLowerCase();
  for (const r of rules) {
    if (r.key && !(r.label === 'OFF' ? zOff : zHead).includes(r.key)) continue;
    r.re.lastIndex = 0;
    let m;
    const zone = r.label === 'OFF' ? src.slice(0, 600) : head; // giải đấu, bàn… xét rộng hơn
    while ((m = r.re.exec(zone))) {
      const s = m.index, e = s + m[0].length;
      if (taken.some(([a, b]) => s < b && e > a)) continue;
      taken.push([s, e]);
      if (r.label === 'NEU') continue;
      const w = r.w * (s <= 40 ? 1.5 : s <= 120 ? 1 : 0.6); // nằm càng đầu bài càng nặng
      if (r.off === 'dichvu' && s > 120) continue; // bài bán hay ghi thêm "nhận spa, thay tẩy" ở cuối → không tính
      score[r.label] += w;
      if (r.off) offWhy[r.off] = (offWhy[r.off] || 0) + w;
      if (evidence.length < 8) evidence.push(m[0]);
    }
  }
  const price = extractPrice(message);
  const hasPrice = price.value !== null || !!price.raw;
  const budget = BUDGET_RE.test(src.replace(PRICE_TAG_RE, ' '));
  const specLines = (String(message).match(SPEC_LINE_RE) || []).length;
  const endsQ = /\?\s*$/.test(String(message).trim()) || (String(message).length < 160 && /\?/.test(message));
  const sold = SOLD_RE.test(src);
  const sellSig = SELL_SIGNALS.reduce((n, re) => n + (re.test(message) ? 1 : 0), 0);
  const hasCue = CUE_WORD_RE.test(src) || !!(prod && ((prod.brand && !prod.accBrand && prod.type !== 'Phụ kiện') || (prod.type && prod.type !== 'Phụ kiện')));

  // tín hiệu phụ
  score.BAN += sellSig * 1.2 + (images >= 3 ? 1.5 : images >= 1 ? 0.5 : 0) + (specLines >= 2 ? 2 : 0) + (hasPrice && !budget ? 1.5 : 0);
  if (budget) score.MUA += 5;
  if (images === 0) score.MUA += 1;
  if (endsQ) score.HOI_DAP += 2;
  if (hasCue && prod && prod.brand && hasPrice && !budget) score.BAN += 2;
  // phụ kiện chỉ là OFF khi bài không nói tới gậy/ngọn/chuôi
  if (offWhy.phukien && hasCue) { score.OFF -= offWhy.phukien; delete offWhy.phukien; }

  // bài mở đầu bằng "tìm / cần tìm / mua / kiếm / săn" → người mua
  const bareBuy = /^\s*(cần tìm|tìm|kiếm|săn|e cần tìm|em cần tìm|can tim|tim|kiem)\b/i.test(src) || /^\s*mua\s+(?!sắm|sách|sam|sach)/i.test(src);
  // v2.3: "mình kiếm…", "em đang tìm…" cũng là mở đầu của người mua
  const meBuy = !bareBuy && hasCue && /^\s*(mình|minh|em|e|tôi|toi|t|anh|a|ae|tui)\s+(đang\s+|dang\s+|cần\s+|can\s+|muốn\s+|muon\s+)?(tìm|kiếm|săn|tim|kiem|san)\b/i.test(src);
  if (bareBuy || meBuy) score.MUA += 4;
  // mở đầu kiểu người mua mà không có chữ bán nào → "giá tốt / giá đẹp / sẵn" là mong muốn của người mua, không phải bài bán
  if ((meBuy || /^\s*(cần tìm|tìm|kiếm|săn|e cần tìm|em cần tìm|can tim|tim|kiem)\b/i.test(src)) && hasCue && !/(?<![\p{L}])(chủ nhân|chu nhan|giá \d|gia \d)/iu.test(src.slice(0, 200)) && !/(?<![\p{L}])(pass|bán|ban|thanh lý|thanh lí|thanh ly|cần ra|can ra|ra đi|bay|nhượng|để lại|de lai|sang lại)(?![\p{L}])/iu.test(src.slice(0, 200))) score.MUA += 8;
  if (hasCue && /(?<![\p{L}])có\s+(?:[^.?!\n]{1,40}?)\s+nào\s+(k|ko|không|hok|hông)(?![\p{L}])/iu.test(src.slice(0, 160)) && !/(?<![\p{L}])(pass|bán|thanh lý|thanh lí|đổi|doi|trade|giao lưu|gl)(?![\p{L}])/iu.test(src.slice(0, 160))) score.MUA += 4;
  // quyết định
  if (BULK_RE.test(src)) score.SKIP += 9;
  if (!noAcc && /(?<![\p{L}\p{N}])\d{1,3}\s*bàn(?![\p{L}\p{N}])/u.test(src.slice(0, 200))) { score.OFF += 9; offWhy.ban = (offWhy.ban || 0) + 9; } // "15 bàn", "6 bàn" 
  if (score.SKIP >= 9) return { intent: 'SKIP', confidence: 0.9, evidence, sold, off: '' };
  const strongOff = ['giai', 'spam', 'ban', 'clb', 'khac'].some(k => (offWhy[k] || 0) >= 9);
  if (offWhy.giai && offWhy.giai < 9) { score.OFF -= offWhy.giai; delete offWhy.giai; } // chỉ 1 từ nhẹ ("cơ thủ") → không phải bài giải
  if (score.OFF >= 6 && (strongOff || score.OFF >= Math.max(score.MUA, score.BAN))) {
    const why = Object.entries(offWhy).sort((a, b) => b[1] - a[1])[0];
    return { intent: 'OFF', confidence: 0.85, evidence, sold, off: why ? why[0] : 'khac' };
  }
  const order = ['MUA', 'BAN', 'HOI_DAP', 'KHAC'].map(k => [k, score[k]]).sort((a, b) => b[1] - a[1]);
  let [intent, best] = order[0];
  const second = order[1][1];
  if (best < 3) {
    if (score.OFF >= 3 && !hasCue) return { intent: 'OFF', confidence: 0.6, evidence, sold, off: Object.keys(offWhy)[0] || 'khac' };
    // không có chữ mua/bán nhưng nói tới gậy / hãng kèm ảnh hoặc giá → gần như chắc là bài bán
    if ((hasCue || (prod && prod.brand)) && (images >= 1 || hasPrice || sellSig >= 1)) return { intent: 'BAN', confidence: 0.55, evidence, sold, off: '' };
    return { intent: 'KHAC', confidence: 0.4, evidence, sold, off: '' };
  }
  const conf = 0.5 + 0.49 * Math.min(1, (best - second) / 8);
  return { intent, confidence: Math.round(conf * 100) / 100, evidence, sold, off: '' };
}

// ---------- Giá ----------
function extractPrice(raw) {
  const t = strip(raw);
  let m = t.match(/(?<![\d.])(\d{1,3})\s*(?:tr|m|trieu|cu)\s*x+(?![a-z])/); // 4mx, 3trx → "4 triệu mấy", lấy giữa khoảng
  if (m) return { value: Math.round((+m[1] + 0.5) * 1e6), raw: m[0], approx: true };
  m = t.match(/(?<![\d.])(\d{1,3})\s*(?:tr|m|trieu|cu)\s*(\d)(?!\d)/); // 2tr5, 2m5
  if (m) return { value: Math.round((+m[1] + +m[2] / 10) * 1e6), raw: m[0] };
  m = t.match(/(?<![\d.])(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:trieu|tr|cu|m)(?![a-z])/);
  if (m) {
    const tail = t.slice(m.index + m[0].length, m.index + m[0].length + 8);
    if (/^\s*(x|hon|trung|xx)/.test(tail)) return { value: null, raw: (m[0] + tail.split(/\s/)[0]).trim() };
    return { value: Math.round(parseFloat(m[1].replace(',', '.')) * 1e6), raw: m[0] };
  }
  m = t.match(/(?<![\d.])(\d{1,3}(?:[.,]\d{3}){1,3})\s*(?:d|vnd|dong)?(?![\d])/);
  if (m) {
    const v = +m[1].replace(/[.,]/g, '');
    if (v >= 50000) return { value: v, raw: m[0] };
  }
  m = t.match(/(?<![\d.])(\d{2,4})\s*k(?![a-z])/);
  if (m) return { value: +m[1] * 1000, raw: m[0] };
  return { value: null, raw: '' };
}

// ---------- Chốt chặn sau AI (v1.5) ----------
/* AI miễn phí hay sai vài kiểu cố định (đo trên dữ liệu thật 05–09/11: ~28% bài AI xếp MUA bị sai).
   Sau khi AI trả lời, kiểm lại bằng luật đơn giản; trả về nhãn cuối + lý do nếu đã sửa. */
const G_TRADE = /(trade|trande|sang ngang|gl qua|giao lưu qua|kèo đổi|kèo trade|đổi chéo|bù trừ|cần đổi|muốn đổi|đổi sang|đổi qua|đổi gấp|đổi bù|tìm kèo)/iu;
const G_SELLW = /(pass|(?<![\p{L}])bán|(?<![\p{L}])bay(?![\p{L}])|thanh lý|(?<![\p{L}])tly(?![\p{L}])|(?<![\p{L}])xả|sale|giá\s*[:：]|(?<![\p{L}])zá(?![\p{L}])|ra đi|nhượng)/iu;
const G_BUYW = /(cần mua|tìm mua|cần tìm(?! kèo)|(?<![\p{L}])tìm (?!kèo|chủ)|(?<![\p{L}])(kiếm|kím) (?!kèo)|(?<![\p{L}])mua(?![\p{L}])|ai có|ai pass|ai để lại|có bác nào|có ai|để lại cho (e|em|mình|m|tôi)(?![\p{L}]))/iu;
const G_PRICE = /(\d+([.,]\d+)?\s*(m|tr|triệu|củ|đ|₫|k|mx|trx|đòn)(?![\p{L}])|\d+m\d|\d+x+\s*(m|tr|củ|đ)?(?![\p{L}])|hơn \d|giá|(?<![\p{L}])zá)/iu;
const G_SHOP = /(mình thu|em thu |bên mình thu|thu mua|thu hết|thu gom|vỡ mâm|né thợ)/iu;
const G_SERVICE = /((ai|chỗ nào|bên nào|ở đâu|có ai|thợ nào|nơi nào|địa chỉ).{0,30}(?<!đã |mới |vừa )(làm ren|thay ren|đổi ren|thay tẩy|lên tẩy|nắn|sửa|spa|quấn tay|thay da))|((làm ren|thay ren|đổi ren|thay tẩy|nắn ngọn|sửa gậy|quấn tay).{0,25}(ở đâu|chỗ nào|bên nào|không|ko|k)\s*(ạ|nhỉ|mn|ae)?\s*\??\s*$)/iu;
const G_ASK_PRICE = /(giá giờ sao|giá sao|bán (được|đc) (bao nhiêu|bnh|bn)|pass( lướt lại)? (được|đc) (bao nhiêu|bnh|bn)|định giá|(đc|được) bao nhiêu|giá bao nhiêu hợp lý|check (fake|real)|fake hay real|real hay fake)/iu;
const G_ACC = /(tam giác|vòng cao su|(?<![\p{L}])bóng(?![\p{L}])|(?<![\p{L}])lơ(?![\p{L}])|găng|(?<![\p{L}])nỉ(?![\p{L}])|(?<![\p{L}])rọ(?![\p{L}])|giá để cơ|kẹp lơ|hộp lơ|bịt ren|đầu tẩy|tẩy hộp|bộ bi|(?<![\p{L}])cúp(?![\p{L}])|máy lau|đế cơ|đầu cơ|da kỳ đà|da kì đà|ống đựng|(?<![\p{L}])bàn(?![\p{L}]))/iu;
const G_CUE = /(bida|bi-a|bi a|billiard|biliard|pool|carom|3 băng|ba băng|carbon|cacbon|(?<![\p{L}])cb(?![\p{L}])|mộc|(?<![\p{L}])gỗ(?![\p{L}])|(?<![\p{L}])ren(?![\p{L}])|radial|uniloc|lướt|tẩy|phíp|cues?(?![\p{L}])|jump|break)/iu;
/* v1.7.1: bài lấy từ TRANG CÁ NHÂN có đủ thứ (GPU, xe, phòng trọ, giày…) → chỉ giữ bài có dấu hiệu gậy bi-a */
const HOME_CUE_RE = /(ngọn|chuôi|(?<!chống )gậy(?!\s?(tự sướng|selfie|chống|golf|bóng chày|baseball|leo núi|trekking|ba toong|như ý|massage|chụp|điện|ông))|bida|bi-a|(?<![\p{L}])bi a(?![\p{L}])|billiard|biliard|(?<![\p{L}])cues?(?![\p{L}])|carom|3 băng|ba băng|phá nhảy|cây phá|cây nhảy|nhảy way|(?<![\p{L}])tẩy(?![\p{L}])|radial|uniloc|phíp|ren vặn|bocote|chuii|9 bi|(?<![\p{L}])(cb|zan|pool)(?![\p{L}])|da k[ìỳ] đà|da hươu|da cá mập|cuelees|zanetti|tulip|jflowers|predator|cuetec|mezz|kamui|taom|(?<![\p{L}])(cp|pte?|jf|vk)\s?-?\d{1,3}(?![\p{L}\p{N}])|(?<![\p{L}])(?<!(động|nguy|tăng|âu|phó|phím|đồng hồ|máy|thời|hữu|vô|sinh|tâm|công|nông|thủ|bộ|khóa|khoá|phi|cơ hội|xe) )cơ(?!\s?(hội|bản|thể|sở|quan|chế|cấu|khí|bắp|động|năng|nghiệp|duyên|ngơi|địa|mật|cực|hữu|man|đốc|sự|may|cấp|mà|ngực|điều|học|giới|trưởng))(?![\p{L}]))/iu;
/* v1.9: chấm điểm "bài này có nói về gậy bi-a không" cho bài lấy từ TRANG CÁ NHÂN (thay cách cũ: cứ đoán được "loại sản phẩm" là giữ → "Bao" trúng chữ "bao gồm", "Phá" trúng chữ "bứt phá"…)
   S = số dấu hiệu mạnh (ngọn, chuôi, gậy, bida, hãng gậy, model…) · J = số dấu hiệu rác (linh kiện máy tính, xe, nhà đất, truyện, game, đồ ăn…) · A/B/C = chữ phụ chung chung (phá/nhảy…, pass/tìm…, kích cỡ/giá)
   Giữ khi: S ≥ 2 · hoặc S = 1 và không có dấu hiệu rác · hoặc (không S, không rác) mà có đủ A+B+C (vd "Tìm phá + bao 2x4 dưới 3m") */
const S_PARTS = /(ngọn|chuôi|(?<!chống )gậy(?!\s?(tự sướng|selfie|chống|golf|bóng chày|baseball|leo núi|trekking|ba toong|như ý|massage|chụp|điện|ông))|bida|bi-a|(?<![\p{L}])bi a(?![\p{L}])|billiard|biliard|(?<![\p{L}])cues?(?![\p{L}])|carom|3 băng|ba băng|(?<![\p{L}])tẩy(?![\p{L}])|radial|uniloc|phíp|ren vặn|bocote|chuii|(?<![\p{L}\p{N}])(8|9|10|15)\s?bi(?![\p{L}])|giải đấu|(?<![\p{L}\p{N}])(zan|cb|pool)(?![\p{L}\p{N}])|da k[ìỳ] đà|cuelees|zanetti|tulip|jflowers|predator|cuetec|mezz|kamui|taom|rhino|(?<![\p{L}])peri(?![\p{L}])|(?<![\p{L}])revo(?![\p{L}])|cynergy|(?<![\p{L}])cyn(?![\p{L}])|dvlm|propel|(?<![\p{L}])(cp|pte?|jf|vk|cw)-?\d{1,2}(?![\p{L}\p{N}])|(?<![\p{L}])cơ (cus|cb|phá|nhảy|carbon|cacbon|mộc|lướt|bida|bi-a|\d)|(cây|bộ) cơ(?![\p{L}])|cây (cabon|carbon|cacbon)|bao (cơ|evo|jf|jflowers|peri|hornet|honet|mezz|cuetec|3x5)(?![\p{L}])|raptory|tarik|yfen|nối (dài|cơ|peri|pre|cuetec))/giu;
const J_RE = /(?<![\p{L}])(gopro|go pro|telesin|insta360|osmo|action \d|main|ram|cpu|vga|rtx|gtx|ssd|iphone|ipad|macbook|laptop|samsung|xiaomi|camera|lumix|mirrorless|xe máy|wave|ô tô|ôtô|căn hộ|nhà cấp|sổ hồng|đất nền|phòng ngủ|2pn2wc|bcons|ielts|tuyển|assessment|ngữ pháp|grammar|techcombank|chatgpt|bệ hạ|hoàng hậu|bạch nguyệt|ngôn tình|leagueoflegends|liên quân|fc online|ovr|aram|miến|phở|sữa chua|rau má|trà sữa|cua biển|cháo lòng|in logo|prewedding|mẫu ảnh|piano|loafer|odo|biển số|phân khối|đập thùng|cá hồi|sashimi|keycap|dongle|bàn phím|tư vấn nhanh|chia sẻ về|thông báo tuyển|vinwonders|lưu trú|đã full|\[full\]|full \|\||ly hôn|tân hôn|ký ức|chương \d+|tổng tài|thái tử|pháo tàu|ghẹ|bánh|lẩu|cơm|dimsum)(?![\p{L}])/iu;
const BR_OK = new Set(['predator', 'cuetec', 'mezz', 'kamui', 'taom', 'jflowers', 'rhino', 'peri', 'dvlm', 'fury', 'lucasi', 'pechauer', 'viking', 'josey', 'cynergy', 'exceed', 'meucci', 'tarik', 'yfen', 'raptory', 'adam', 'way']);
const A_RE = /(?<![\p{L}])(phá|nhảy|nối|cus|custom|mộc|carbon|cacbon)(?![\p{L}])/iu;
const B_RE = /(?<![\p{L}])(pass|bay|tìm|cần|lướt|gdtt|fix|kv|kvuc|ib|ibox|thanh lý)(?![\p{L}])/iu;
const C_RE = /(bao\s?\d\s?x\s?\d|\d\s?mx|(?<![\d.])\d{1,2}m\d?(?![\p{L}\d])|\d{1,3}\s?(tr|k)\d?(?![\p{L}]))/iu;
function cueScore(text, prod) {
  const t = lower(text || '');
  const hits = new Set(); for (const m of t.matchAll(S_PARTS)) hits.add(m[0].trim());
  let S = hits.size;
  const J = J_RE.test(t) ? 1 : 0;
  if (prod && prod.model && prod.brand && !J) S += 1;
  else if (prod && prod.brand && BR_OK.has(lower(prod.brand)) && !hits.size && !J && /(?<![\p{L}])(pass|bay|tìm|cần|lướt|bán|gdtt|ib)(?![\p{L}])/.test(t)) S += 1;
  const abc = A_RE.test(t) && B_RE.test(t) && C_RE.test(t);
  const ok = S >= 2 || (S === 1 && !J) || (S === 0 && !J && abc && t.length <= 400);
  return { S, J, abc, ok };
}
function cueRelevant(text, prod) { return cueScore(text, prod).ok; }
// ---------- v1.9.1: PHÂN LOẠI BÌNH LUẬN (theo bài gốc) ----------
// MUA = khách muốn mua (khách tiềm năng) · NGUON = người có hàng muốn bán ("ib e có", "ké cần bay…") → nguồn hàng cho em
// THO = thợ / dealer chào dịch vụ (nhận làm tẩy, số điện thoại, người trong danh sách Dealer) · UP = đẩy bài, "theo dõi", khen · KHAC = còn lại
// Cùng chữ "ib": dưới bài BÁN là khách hỏi mua; dưới bài MUA là người có hàng trả lời.
const CM_UP = /^[\s.+\-\d*!?,]*(up|bump|đẩy|đẩy bài|up bài|\+1|tt|ok|oke|đã bán|sold|hết|hót|hot|đỉnh|đẹp|đẹp quá|quá đẹp|xinh|ngon|ủng hộ|theo dõi|follow|hóng|chấm|đã chốt|nét|keng|xịn)?[\s.!+\-]*$/iu;
const CM_THO = /(bên (em|mình|anh|chị|shop|xưởng)|shop (em|mình|bên)|(em|mình|anh) chuyên|nhận (làm|đóng|sửa|thay|độ|custom|ghép|thu mua|ký gửi|gia công|spa)|làm (tẩy|đầu|ngọn|chuôi|phíp)|thay (tẩy|phíp)|ký gửi|thu mua|chuyên (cơ|gậy|bida|bi-a|phụ kiện)|uy tín|xưởng|ủng hộ (shop|em|mình))/iu;
const CM_PHONE = /(liên hệ (em|mình|zalo|sđt|hotline)|zalo|(?<![\p{L}])zl(?![\p{L}])|sđt|hotline|(?<!\d)0\d{9}(?!\d)|(?<!\d)0\d{2,3}[.\s]\d{3}[.\s]\d{3,4}(?!\d))/iu;
const CM_HAVE = /(?<![\p{L}])(e|em|m|mình|mk|t|tôi|a|anh|bên e|bên m)\s+(có|còn|sẵn|đang có|cũng có|có sẵn|dư)(?![\p{L}])(?!\s*(nhu cầu|cần|muốn|quan tâm|hỏi|ý|thể|được không|đc không))(?!\s*(không|ko|k|kh|hông|hok|chưa)(?![\p{L}])|\s*\?)|(?<![\p{L}])(có|còn) (nè|nhé|nha|ạ|đây)(?![\p{L}])|nhận trade|^\s*(cần|e cần|em cần|mình cần)?\s*(bay|pass|bán|thanh lý|ra đi|để lại)(?![\p{L}])|(?<![\p{L}])(pass|bay|để lại|nhượng) (lại )?(cho )?(bạn|b|ae|a|anh|em)(?![\p{L}])/iu;
const CM_BUY = /(còn (không|ko|k|kh|hok|hông|hong|chưa)\b|còn (hàng|cây|ko|k)\b|con ko\b|còn nha\?|(giá|gía|zá) (sao|bao nhiêu|bn|bnh|thế nào|nhiêu|cuối|ntn)|bao nhiêu|(?<![\p{L}])(bn|bnh)(?![\p{L}])|nhiêu (vậy|v|ạ)|(?<![\p{L}])(ib|inb|ibox|inbox|pm|check ib)(?![\p{L}])|(?<![\p{L}])(em|mình|anh|tôi|e|m) (lấy|mua|chốt|xin|muốn|quan tâm)|(lấy|chốt|giữ) (giúp|hộ|cho)|để (lại )?(em|mình|cho)|xin (giá|ảnh|thêm|clip|video|hình|in4|info|zalo|zl|sđt|sdt|số|địa chỉ)|(gửi|cho xin|send) (ảnh|hình|clip|video|thêm)|có ship|ship (về|ra|tới|vào|cod)|ở đâu|khu vực nào|kv nào|bớt (không|ko|chút|tí)|fix (không|ko|chút|nhiều|bao nhiêu)|giảm (chút|thêm|giá)|trade (không|ko)|đổi (không|ko|được không)|(?<![\p{L}])cho (em|mình) (xin|hỏi|mượn)|xem (trực tiếp|hàng)|gdtt (được|đc|không|ko)|(?<![\p{L}])tìm|cần mua|đang tìm|cũng đang tìm)/iu;
const CM_IB_ONLY = /^(ib|inb|inbox|ibox|pm|check ib|check inbox|chấm ib)\s*(e|em|m|mình|mk|mih|mìh|a|anh|t|tôi|nha|nhé|ạ|ah|bạn|b|thử)?\s*(nha|nhé|ạ|ah|bạn|b|thử|ơi)?\s*[.!]*$/iu;
const CM_PRICE = /^\s*\d+[\d.,]*\s*(tr|triệu|đ|m|k|củ|cu)\s*\d*/iu;
const CM_PRAISE = /(đẹp|xinh|ngon|đỉnh|chất|keng|xịn|tuyệt|wow|bá|nét|sang|mê)/iu;
const CM_OFFER_START = /^\s*(e |em |m |mình |t |tôi |a |anh )?(sẵn|sẳn|dư|có|đang có)(?![\p{L}])(?!\s*(ai|không|ko|k|kh|nhu cầu|cần|muốn)(?![\p{L}]))/iu;
// v1.9.2: phân loại theo NỘI DUNG trước; người trong danh sách Dealer chỉ được gắn nhãn (họ hỏi giá thì vẫn là người mua),
// chỉ thành "Thợ" khi nội dung không rõ là mua hay có hàng.
// v3.x: "ib e tư vấn", "ib mình sẵnn", "hn ib em bao crical", "ib e có svb" → người bán rủ ib để chào hàng, KHÔNG phải khách
const CM_SELLER_IB = /(?<![\p{L}])(ib|inb|inbox|ibox|pm)\s+(e|em|m|mình|mk|t|tôi|a|anh)(?![\p{L}]).{0,25}?(tư vấn|sẵn+|sẳn+|có(?!\s*(không|ko|k|kh|hông|hok|chưa)(?![\p{L}]))|bao(?!\s*(nhiêu|nhiu|nhieu|nh|n)(?![\p{L}]))|đủ|nhiều|mẫu|ngọn|chuôi)(?![\p{L}])/iu;
// v3.x: "em cần", "anh cần", "Precio por favor", "kèm bao luôn được không" → khách
const CM_BUY2 = /(?<![\p{L}])(em|e|mình|mk|anh|a|tôi|t|m)\s+cần(?![\p{L}])|^cần(?![\p{L}])|(?<![\p{L}])(precio|price|how much|cuánto|cuanto)(?![\p{L}])|(?<![\p{L}])kèm(?![\p{L}]).{0,30}(luôn|được|đc|không|ko)(?![\p{L}])/iu;
function classifyComment(text, { tho = false, postIntent = 'BAN' } = {}) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const onMua = postIntent === 'MUA';
  if (!t) return { kind: 'UP', why: 'trống' };
  if (t.length <= 16 && CM_UP.test(t) && !/^(còn|chốt)$/i.test(t) && !CM_BUY2.test(t)) return { kind: 'UP', why: 'đẩy bài / theo dõi / khen' };
  if (/^@/.test(t) && /^@?\S+(\s@?\S+){0,2}$/.test(t)) return { kind: 'KHAC', why: 'gắn thẻ bạn' };
  if (CM_THO.test(t) && !/^(còn|giá|bao nhiêu)/i.test(t)) return { kind: 'THO', why: 'chào dịch vụ / nhận làm' };
  // Lời chào có giá dễ lẫn với câu trả giá, nhất là khi có cả "mua ib".
  const priced=/(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:triệu|tr|m|k|củ|nghìn|ngàn|đ|vnd)[\dx]*(?![\p{L}])/iu.test(t)
    || /(?<!\d)(?:\d{1,3}(?:[., ]\d{3}){1,2}|\d{5,9})(?!\d)/u.test(t);
  if (priced && /(?<!\p{L})(?:có|sẵn|new|lướt|ship|ké)(?!\p{L})/iu.test(t)) {
    const ask=/(?:\?|(?<!\p{L})(?:giá (?:sao|bao nhiêu|nhiêu|bn)|(?:còn|có|ship|được)(?: [^ ]+){0,4} (?:không|ko|k|kh)|xin giá|lấy|tìm|cần mua|kiếm)(?!\p{L}))/iu.test(t);
    if (!ask) return {kind:'NGUON',why:'chào hàng có giá'};
    if (!onMua) return {kind:'MUA',why:'hỏi mua kèm giá'};
  }
  if (/^k[ée](?![\p{L}])/iu.test(t)) return /(?<![\p{L}])(tìm|cần mua|mua|kiếm|săn)(?![\p{L}])/iu.test(t) ? { kind: 'MUA', why: 'ké: cũng đang tìm mua' } : { kind: 'NGUON', why: 'ké: đăng bán chung' };
  if (CM_SELLER_IB.test(t)) return { kind: 'NGUON', why: 'rủ ib để chào hàng (người bán)' };
  const buy = CM_BUY.test(t) || CM_BUY2.test(t) || /(?<![\p{L}])(nhiu|bnhiu|bao nhiu|góp|trả góp)(?![\p{L}])|(?<![\p{L}])lẻ (bao|k|ko|không|được|đc)(?![\p{L}])/iu.test(t);
  if (CM_HAVE.test(t) || CM_OFFER_START.test(t) || /(?<![\p{L}])(sẵn+|sẳn+)(?![\p{L}])(?!\s*(không|ko|k|kh)(?![\p{L}]))/iu.test(t)) return { kind: 'NGUON', why: 'người có hàng' };
  // bình luận dài liệt kê hàng + giá, không hỏi → người đăng bán chen vào (nguồn hàng)
  if (t.length >= 30 && !/\?/.test(t) && !buy && cueScore(t, null).S > 0 && C_RE.test(t)) return { kind: 'NGUON', why: 'liệt kê hàng + giá' };
  if (CM_PHONE.test(t) && !buy) return { kind: 'THO', why: 'để lại số điện thoại / zalo' };
  if (onMua) {
    // dưới bài tìm mua: "ib", trả giá, hoặc nhắc tên hàng / giá → người có hàng trả lời
    if (CM_IB_ONLY.test(t) || CM_PRICE.test(t) || (t.length <= 30 && /^(check |chấm )?(ib|inb|inbox|ibox|pm)(?![\p{L}])/iu.test(t))) return { kind: 'NGUON', why: 'trả lời người tìm mua (có hàng)' };
    if (!/(?<![\p{L}])(tìm|cần mua|kiếm|săn)(?![\p{L}])/iu.test(t) && (cueScore(t, null).S > 0 || C_RE.test(t))) return { kind: 'NGUON', why: 'trả lời người tìm mua: nêu hàng / giá' };
  }
  if (buy || (!onMua && CM_PRICE.test(t))) return { kind: onMua ? 'KHAC' : 'MUA', why: onMua ? 'hỏi dưới bài tìm mua' : 'hỏi mua / trả giá' };
  if (t.length <= 50 && CM_PRAISE.test(t) && !/\?/.test(t)) return { kind: 'UP', why: 'khen' };
  if (tho) return { kind: 'THO', why: 'người trong danh sách Dealer / thợ' };
  return { kind: 'KHAC', why: '' };
}
function aiGuard(text, ai, prod, images = 0) {
  const t = lower(text);
  if (ai.intent !== 'MUA' && ai.intent !== 'BAN') return { intent: ai.intent, why: '' };
  const hasCue = CUE_WORD_RE.test(t) || G_CUE.test(t) || !!(prod && ((prod.brand && !prod.accBrand) || (prod.type && prod.type !== 'Phụ kiện')));
  const sell = G_SELLW.test(t), buy = G_BUYW.test(t);
  const cueBrand = !!(prod && prod.brand && !prod.accBrand);
  if (G_SHOP.test(t) && ai.intent === 'MUA') return { intent: 'SKIP', why: 'shop đi thu mua' };
  if (ai.intent === 'MUA' && sell && !buy) return { intent: 'BAN', why: 'chữ bán, không có chữ tìm/mua' };
  if (G_TRADE.test(t) && !(ai.intent === 'BAN' ? (sell || G_PRICE.test(t)) : buy)) return { intent: 'KHAC', why: 'chỉ muốn đổi chéo (trade)' };
  if (G_SERVICE.test(t)) return { intent: 'OFF', off: 'dichvu', why: 'tìm dịch vụ' };
  if (G_ASK_PRICE.test(t) && !/(giá\s*[:：]|\bzá\b)/iu.test(t)) return { intent: 'HOI_DAP', why: 'hỏi giá / check thật giả' };
  if (G_ACC.test(t) && !cueBrand && !(prod && (prod.model || (prod.type && prod.type !== 'Phụ kiện'))) && !/(ngọn|chuôi|gậy|phá|nhảy|combo)/iu.test(t)) return { intent: 'OFF', off: 'phukien', why: 'phụ kiện / bàn' };
  if (!hasCue && !/\d/.test(t) && !(ai.intent === 'BAN' && images > 0)) return { intent: 'KHAC', why: 'không nhắc gì tới gậy, không có giá' };
  return { intent: ai.intent, why: '' };
}

// ---------- Cây sản phẩm (v1.3): Hãng → Loại → Model ----------
// Loại lá: Nguyên cây · Ngọn mộc · Ngọn carbon · Ngọn (chưa rõ chất liệu) · Chuôi · Phá · Nhảy · Phá nhảy · Bao · Phụ kiện
const CATS = ['Nguyên cây', 'Ngọn mộc', 'Ngọn carbon', 'Ngọn', 'Chuôi', 'Phá', 'Nhảy', 'Phá nhảy', 'Bao', 'Phụ kiện'];
const catGroup = t => (String(t || '').startsWith('Ngọn') ? 'Ngọn' : t || '');
// alias model quá chung chung → không tự suy ra hãng khi bài không ghi tên hãng
const NOT_SOLO = new Set(['sport', 'air', 'sky', 'united', 'ghost', 'pilot', 'ultimate', 'walnut', 'lux', 'venom', 'david', 'shane', 'bravo',
  'prestige', 'chroma', 'crack', 'tiger', 'a2', 'p2', 'p3', 'v10', 'v30', 'm6', 'ak', 'tw', 'la', 'zr', 'bk', 'go', 'pro3', 'pro 3', 'ca1', 'exa', 'gd', 'crb', 'cls', 'plus']);

function compileTaxonomy(tx) {
  const types = (tx.types || []).map(t => {
    const ws = t.words.map(w => lower(w));
    return { name: t.name, words: ws.map(w => ({ w, acc: phraseRe(w), noacc: phraseRe(strip(w)),
      plainDup: strip(w) === w && ws.some(o => o !== w && strip(o) === w) })) }; // "ngon" (= ngon miệng) chỉ dùng khi cả bài viết không dấu
  });
  const materials = Object.entries(tx.materials || {}).map(([name, ws]) => ({ name, res: ws.map(w => phraseRe(strip(w))) }));
  const owners = {};
  const brands = (tx.brands || []).map(b => {
    const B = { name: b.name, defaultType: b.defaultType || '', aliases: (b.aliases || []).map(a => ({ k: strip(a), re: phraseRe(strip(a)) })).filter(a => a.k), models: [] };
    for (const m of b.models || []) {
      for (const k of [...new Set([m.name, ...(m.aliases || [])].map(strip).filter(Boolean))]) {
        B.models.push({ name: m.name, type: m.type || '', k, re: phraseRe(k) });
        (owners[k] = owners[k] || new Set()).add(b.name);
      }
    }
    B.models.sort((x, y) => y.k.length - x.k.length);
    return B;
  });
  const solo = [];
  for (const B of brands) for (const m of B.models)
    if (owners[m.k].size === 1 && !NOT_SOLO.has(m.k) && ((/[a-z]/.test(m.k) && (m.k.length >= 3 || /\d/.test(m.k))) || /^\d{3}[-\/ ^³]?\d$/.test(m.k))) solo.push({ ...m, brand: B.name, B });
  solo.sort((x, y) => y.k.length - x.k.length);
  return { types, materials, brands, solo, known: new Set(Object.keys(owners).concat(brands.flatMap(b => b.aliases.map(a => a.k)))) };
}
const compileDict = compileTaxonomy; // tên cũ

// "bao" trong "bao check / bao zin / bao test…" nghĩa là BẢO ĐẢM, không phải cái bao → che đi trước khi tìm loại hàng
const BAO_GUARANTEE = /\bbao\s+(check|test|zin|real|ship|đổi|doi|dùng|dung|xài|xai|sài|sai|đẹp|dep|kiểm|kiem|chất|chat|uy tín|uy tin|giá|gia|thợ|tho|hết|het|bể|be|nứt|nut|cong|thẳng|thang|ngon|chuẩn|chuan|ae|anh em|lắp đặt|lap dat|vận chuyển|van chuyen|giờ|gio|lâu|lau|nhiêu|nhieu|nhiều|tuổi|xa)(?![\p{L}\p{N}])/giu;
function firstHit(re, text) { if (re.key && !text.includes(re.key)) return -1; re.lastIndex = 0; const m = re.exec(text); return m ? m.index : -1; }
const ACC_BEFORE = /(?<![\p{L}])(tay|tip|da|ren|dau)\s*$/u; // chữ đã bỏ dấu: tẩy, tip, da, ren, đầu (bao / nối hãng X vẫn là đồ của hãng X)
function mainHit(re, text) { if (re.key && !text.includes(re.key)) return -1; re.lastIndex = 0; let m; while ((m = re.exec(text))) { if (!ACC_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) return m.index; if (m[0] === '') re.lastIndex++; } return -1; }

function extractProduct(message, cx) {
  const blank = s => s.replace(BAO_GUARANTEE, m => ' '.repeat(m.length));
  const head = String(message || '').slice(0, 400);
  const noAcc = accentRatio(head) < 0.03;
  const acc = blank(lower(head)), t = blank(strip(head));
  // hãng: tên hãng xuất hiện sớm nhất
  // v1.7.2: bỏ qua tên hãng đứng ngay sau "tẩy / tip / da / ren / đầu" ("ngọn jf24 TẨY HOW" là ngọn Jflowers, không phải hãng How)
  let B = null, bPos = 1e9;
  for (const b of cx.brands) for (const a of b.aliases) { const p = mainHit(a.re, t); if (p >= 0 && p < bPos) { bPos = p; B = b; } }
  // chỉ có tên hãng đứng sau "tẩy/da…" → chỉ nhận nếu bài nói về chính món đó (bài bán tẩy, bán bao), còn không thì để trống hãng
  if (!B) for (const b of cx.brands) if (b.defaultType === 'Phụ kiện' || b.defaultType === 'Bao') for (const a of b.aliases) { const p = firstHit(a.re, t); if (p >= 0 && p < bPos) { bPos = p; B = b; } }
  // model: trong hãng đó; không có hãng thì dùng model đặc trưng (cyn, svb, revo…) để suy ra hãng
  let M = null, mPos = 1e9;
  const scan = list => { for (const mo of list) { const p = firstHit(mo.re, t); if (p >= 0 && (p < mPos || (p === mPos && mo.k.length > M.k.length))) { mPos = p; M = mo; } } };
  if (B) scan(B.models);
  if (!M && (!B || !B.models.length || bPos > 60)) { scan(cx.solo); if (M && (!B || mPos < bPos)) B = M.B; else if (M && B && M.B !== B) M = null; }
  // loại hàng ghi trong bài
  let type = '', tPos = 1e9;
  for (const ty of cx.types) for (const w of ty.words) {
    if (!noAcc && w.plainDup) continue;
    if (ty.name === 'Phụ kiện' && M && M.type !== 'Phụ kiện') continue; // "ngọn jf24 kèm nối" vẫn là ngọn, không phải phụ kiện
    const p = noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc);
    if (p >= 0 && p < tPos) { tPos = p; type = ty.name; }
  }
  // phụ kiện chỉ khi bài không nói tới loại gậy nào khác
  if (type === 'Phụ kiện') { const other = cx.types.filter(x => x.name !== 'Phụ kiện').some(x => x.words.some(w => !(!noAcc && w.plainDup) && (noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc)) >= 0)); if (other) { type = ''; tPos = 1e9; for (const ty of cx.types) if (ty.name !== 'Phụ kiện') for (const w of ty.words) { if (!noAcc && w.plainDup) continue; const p = noAcc ? firstHit(w.noacc, t) : firstHit(w.acc, acc); if (p >= 0 && p < tPos) { tPos = p; type = ty.name; } } } }
  // "Mit … kèm nối", "Cuetec … tẩy zan": chữ phụ kiện đứng SAU tên hãng gậy → vẫn là gậy, không phải phụ kiện
  if (type === 'Phụ kiện' && B && B.defaultType !== 'Phụ kiện' && tPos > bPos) { type = ''; tPos = 1e9; }
  // chữ loại hàng nằm SAU model khá xa ("svb tình trạng ngọn xấu", "mezz axi … kèm ngọn cyn") → tin loại mặc định của model
  if (type && M && M.type && tPos > mPos + M.k.length + 6) type = '';
  let typeSrc = type ? 'bai' : '';
  if (type === 'Ngọn') { // ngọn mộc / ngọn carbon: chữ ngay sau "ngọn", không có thì theo model
    const win = t.slice(tPos, tPos + 32);
    const mat = cx.materials.find(m => m.res.some(re => firstHit(re, win) > 0));
    if (mat) type = mat.name; else if (M && M.type.startsWith('Ngọn')) type = M.type;
  }
  if (!type && M && M.type) { type = M.type; typeSrc = 'model'; }
  if (!type && B && B.defaultType) { type = B.defaultType; typeSrc = 'hang'; }
  const brand = B ? B.name : '', model = M ? M.name : '';
  return { type, brand, model, name: [type, brand, model].filter(Boolean).join(' '), typeSrc, accBrand: !!(B && B.defaultType === 'Phụ kiện') };
}

// ---------- Khu vực: HCM (gồm Bình Dương cũ) / KHAC / '' (bài không ghi) ----------
const HCM_W = ['hcm', 'tphcm', 'tp hcm', 'tp.hcm', 'hồ chí minh', 'sài gòn', 'saigon', 'sg', 'sgn', 'thủ đức', 'gò vấp', 'bình thạnh', 'tân bình',
  'tân phú', 'phú nhuận', 'bình tân', 'củ chi', 'hóc môn', 'nhà bè', 'bình chánh', 'cần giờ', 'bình dương', 'dĩ an', 'thuận an', 'thủ dầu một', 'tdm',
  'bến cát', 'tân uyên', 'biên hòa', 'biên hoà', 'long thành', 'nhơn trạch', 'hcmc', 'tp.thủ đức', 'tân sơn nhất', 'phú mỹ hưng', 'thủ thiêm', 'làng đại học', 'kv hcm', 'kvhcm', 'kv sg', 'quanh hcm', 'trong nam'];
const KHAC_W = ['hà nội', 'hn', 'hnoi', 'ha noi', 'thủ đô', 'cầu giấy', 'đống đa', 'hà đông', 'long biên', 'thanh xuân', 'hoàng mai', 'gia lâm', 'tây mỗ',
  'từ liêm', 'mỹ đình', 'hai bà trưng', 'ba đình', 'hoàn kiếm', 'tây hồ', 'đông anh', 'sóc sơn', 'đà nẵng', 'dnang', 'đnẵng', 'hải phòng', 'cần thơ', 'đồng nai', 'vũng tàu', 'bà rịa', 'brvt', 'nha trang', 'khánh hòa', 'huế', 'vinh', 'nghệ an', 'thanh hóa', 'thanh hoá', 'quảng ninh', 'hạ long',
  'bắc ninh', 'bắc giang', 'hải dương', 'hưng yên', 'nam định', 'thái bình', 'ninh bình', 'vĩnh phúc', 'phú thọ', 'thái nguyên', 'lâm đồng', 'đà lạt', 'bảo lộc',
  'buôn ma thuột', 'bmt', 'đắk lắk', 'gia lai', 'pleiku', 'kon tum', 'quy nhơn', 'bình định', 'quảng ngãi', 'quảng nam', 'hội an', 'tam kỳ', 'phan thiết',
  'bình thuận', 'ninh thuận', 'phan rang', 'long an', 'tiền giang', 'mỹ tho', 'bến tre', 'vĩnh long', 'trà vinh', 'sóc trăng', 'an giang', 'long xuyên',
  'châu đốc', 'kiên giang', 'rạch giá', 'phú quốc', 'cà mau', 'bạc liêu', 'tây ninh', 'bình phước', 'đồng xoài', 'đồng tháp', 'cao lãnh', 'hậu giang',
  'quảng bình', 'quảng trị', 'hà tĩnh', 'lào cai', 'yên bái', 'sơn la', 'điện biên', 'lạng sơn', 'cao bằng', 'hà giang', 'tuyên quang', 'hòa bình', 'hà nam',
  'ngoài bắc', 'miền bắc', 'miền trung', 'miền tây', 'kv hn', 'kvhn'];
const regionRes = ws => ws.map(w => phraseRe(strip(w)));
const HCM_RE = regionRes(HCM_W), KHAC_RE = regionRes(KHAC_W);
const QUAN_RE = /(?<![\p{L}\p{N}])(q|quận|quan)\s?\.?\s?(1[0-2]|[1-9])(?![\p{L}\p{N}])/iu; // quận số chỉ có ở HCM
function regionOf(text) {
  const t = strip(String(text || '').slice(0, 1500));
  let best = 1e9, reg = '';
  for (const re of HCM_RE) { const p = firstHit(re, t); if (p >= 0 && p < best) { best = p; reg = 'HCM'; } }
  const q = t.match(QUAN_RE); if (q && q.index < best) { best = q.index; reg = 'HCM'; }
  for (const re of KHAC_RE) { const p = firstHit(re, t); if (p >= 0 && p < best) { best = p; reg = 'KHAC'; } }
  return reg;
}
// ===== v2.5: TOOLS – đọc kỹ "Nội dung" bài cần mua =====
// Ngân sách người mua: bắt cả tiếng lóng hay gặp trong data 30 ngày: 1đ5 / 2đ (triệu), 1 củ rưỡi, 7 xị · 4 lít (×100k), 800k,
// "tài chính 4" (số trơn sau tài chính/tc/tầm/dưới = triệu), khoảng "1tr5-2tr" → lấy số LỚN (trần ngân sách), "vài trăm" ≈ 500k.
const BUD_CTX = /(?<![\p{L}])(tài chính|tai chinh|tchinh|tc|ngân sách|ngan sach|budget|tầm|tam|khoảng|khoang|dưới|duoi|đổ lại|do lai|đổ xuống|do xuong|quay đầu|quay dau|có|co|tầm giá)(?![\p{L}])/iu;
function budgetOf(text) {
  const t = lower(String(text || '').slice(0, 400)).replace(/(\d)[.,](\d{3})(?!\d)/g, '$1$2');
  if (/(?<![\p{L}])vài trăm|vai tram(?![\p{L}])/iu.test(t)) return 500000;
  const vals = [];
  const re = /(?<![\p{L}\d])(\d{1,3}(?:[.,]\d)?)\s*(triệu|trieu|tr|củ|cu|mx|m|đ|d|xị|xi|lít|lit|l|k|ka|nghìn|nghin|ngàn|ngan)(\d)?(\s*(rưỡi|ruoi))?(?![\p{L}])/giu;
  let m; while ((m = re.exec(t))) {
    const n = parseFloat(m[1].replace(',', '.')), u = m[2], tail = m[3] ? Number(m[3]) : 0, half = m[5] ? 0.5 : 0;
    let v = 0;
    if (u === 'mx') { if (n > 100) continue; v = (n + 0.5) * 1e6; }
    else if (/^(triệu|trieu|tr|củ|cu|m|đ|d)$/.test(u)) { if (n > 100) continue; v = (n + (tail ? tail / 10 : 0) + half) * 1e6; }
    else if (/^(xị|xi|lít|lit|l)$/.test(u)) { if (n > 50) continue; v = (n + (tail ? tail / 10 : 0)) * 1e5; }
    else { if (n < 50) continue; v = n * 1e3; }
    if (u === 'd' || u === 'đ' || u === 'l') { const before = t.slice(Math.max(0, m.index - 20), m.index); const after = t.slice(m.index + m[0].length, m.index + m[0].length + 25);
      if (!BUD_CTX.test(before) && !/(tìm|tim|kiếm|kiem|cần|can|mua|có|co)/.test(after) && m.index > 3) continue; }   // "2d" "3l" lẻ loi không chắc là tiền
    if (v >= 1e5 && v <= 2e8) vals.push(v);
  }
  // "tài chính 4", "tc 2.5", "tầm 3" → triệu
  const bare = /(?<![\p{L}])(tài chính|tai chinh|tchinh|tc|ngân sách|ngan sach|budget)\s*(dưới|duoi|tầm|tam|khoảng|khoang|<)?\s*(\d{1,2}(?:[.,]\d)?)(?![\d\p{L}])/iu.exec(t);
  if (bare) { const v = parseFloat(bare[3].replace(',', '.')) * 1e6; if (v >= 3e5) vals.push(v); }
  return vals.length ? Math.max(...vals) : null;
}
// mọi hãng được nhắc trong bài (để "chỉ bỏ khi bài nói TOÀN hàng không bán")
function brandsIn(text, cx) {
  const t = strip(String(text || '').slice(0, 500)), out = new Set();
  for (const b of cx.brands) if (b.defaultType !== 'Phụ kiện' && b.defaultType !== 'Bao') for (const a of b.aliases) if (mainHit(a.re, t) >= 0) { out.add(b.name); break; }
  for (const mo of cx.solo) if (!out.has(mo.brand) && mainHit(mo.re, t) >= 0) out.add(mo.brand);   // "thay tẩy BK2" không phải hàng Predator
  return [...out];
}
// nhóm nhu cầu đọc từ nội dung (phần lớn bài cần mua KHÔNG ghi hãng: "tìm gậy carbon dưới 1đ5", "cơ líp", "chuôi custom", "bao 2x3", "tìm đối bnvv"…)
const SKIP_CATS = [
  { id: 'doi', label: 'Tìm đối / kèo / người chơi (không phải mua gậy)', re: /(?<![\p{L}])((tim|kiem|can tim|can|tuyen) (doi|keo|ban choi|nguoi choi|ae choi|doi thu)|bnvv|ban den|den diem|hang [a-k] (non|tim|kiem|can)|tim doi)(?![\p{L}])/u },
  { id: 'lip', label: 'Cơ líp / cơ 3 băng, carom (bida không lỗ)', re: /(?<![\p{L}])(co lip|gay lip|lip|3 bang|ba bang|3c|carom|libre|phang)(?![\p{L}])/u },
  { id: 'phukien', label: 'Phụ kiện lẻ (tẩy, găng, lơ, nối cần, đầu cơ)', acc: /(?<![\p{L}])(tẩy|găng|lơ|nối cần|nối dài|đầu cơ|gọt đầu|ruốc|khăn)(?![\p{L}])/u, re: /(?<![\p{L}])(gang tay|noi can|noi dai|dau co|got dau)(?![\p{L}])/u, ptype: 'Phụ kiện' },
  { id: 'bao', label: 'Bao / túi đựng cơ', ptype: 'Bao' },
  { id: 'carbon', label: 'Gậy / ngọn carbon không ghi hãng', re: /(?<![\p{L}])(carbon|cacbon|capbon|cabon|cb)(?![\p{L}])/u, nobrand: true },
  { id: 'moc', label: 'Gậy / ngọn mộc không ghi hãng', re: /(?<![\p{L}])(moc|go moc|ngon go)(?![\p{L}])/u, nobrand: true },
  { id: 'custom', label: 'Chuôi / ngọn custom (hàng trôi nổi, không hãng)', re: /(?<![\p{L}])(custom|cus|chuoi cus|ngon cus)(?![\p{L}])/u, nobrand: true },
  { id: 'combo', label: 'Combo cả bộ giá rẻ (cơ + bao + găng…)', re: /(?<![\p{L}])(combo|tron bo|ca bo|full bo)(?![\p{L}])/u, nobrand: true },
  { id: 'khac', label: 'Không phải gậy (bàn, phòng bida, đếm điểm, quần áo)', re: /(?<![\p{L}])(ban bida|ban bi a|ban lo|mat ban|ni ban|dem diem|phong bida|quan bida|ao quan|quan ao)(?![\p{L}])/u }
];
function skipCatsOf(text, ptype = '', brands = []) {
  const t = strip(String(text || '').slice(0, 500)), a = lower(String(text || '').slice(0, 500)), out = [];
  for (const c of SKIP_CATS) {
    if (c.nobrand && brands.length) continue;
    if (c.id === 'phukien' && ptype !== 'Phụ kiện' && /(?<![\p{L}])(ngọn|chuôi|gậy|cơ|phá|nhảy|ngon|chuoi|gay|pha|nhay)(?![\p{L}])/u.test(a)) continue;   // "ngọn Kai (tẩy zin)" là ngọn
    if (c.id === 'bao' && ptype !== 'Bao') continue;
    if ((c.ptype && ptype === c.ptype) || (c.re && c.re.test(t)) || (c.acc && c.acc.test(a))) out.push(c.id);
  }
  return out;
}
// v2.6: một hãng nhiều cách viết. Tick bỏ 1 tên trong nhóm = bỏ cả nhóm; tìm thêm các cách viết tắt hay gặp trong bài.
const BRAND_GROUPS = [['David Loman', 'DVLM']];
const BRAND_SPELL = { 'David Loman': ['david', 'david loman', 'davidloman', 'dvlm', 'dvl', 'dvid', 'dvlom', 'đvlm', 'loman'], DVLM: ['david', 'david loman', 'dvlm', 'dvl', 'dvid', 'dvlom', 'loman'] };
const groupOf = b => BRAND_GROUPS.find(g => g.includes(b)) || [b];
// "aramid" → khớp "Aramid", "ARAMID", "arâmid"… theo từ, không dấu
const _kwRe = new Map();
function kwRe(kw) { const k = strip(kw).replace(/\s+/g, ' ').trim(); if (!k) return null; if (_kwRe.has(k)) return _kwRe.get(k);
  const re = new RegExp('(?<![a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s._-]*') + '(?![a-z0-9])', 'i'); _kwRe.set(k, re); return re; }
function hasKw(text, kw) { const re = kwRe(kw); return !!re && re.test(strip(String(text || '').slice(0, 800))); }
// v2.5: bài ở HÀ NỘI (để Radar ẩn khi em tick "Ẩn bài HN"). Bài nhắc cả HCM thì không tính là HN.
const HN_W = ['hà nội', 'hn', 'hnoi', 'ha noi', 'hanoi', 'thủ đô', 'cầu giấy', 'đống đa', 'hà đông', 'long biên', 'thanh xuân', 'hoàng mai', 'gia lâm', 'tây mỗ',
  'từ liêm', 'mỹ đình', 'hai bà trưng', 'ba đình', 'hoàn kiếm', 'tây hồ', 'đông anh', 'sóc sơn', 'kv hn', 'kvhn', 'kvuc hn', 'khu vực hn', 'thạch thất', 'hoài đức', 'thanh trì', 'chương mỹ', 'sơn tây'];
const HN_RE = regionRes(HN_W);
function isHN(text, groupName = '') {
  const hit = t => HN_RE.some(re => firstHit(re, t) >= 0), hcm = t => HCM_RE.some(re => firstHit(re, t) >= 0) || QUAN_RE.test(t);
  const t = strip(String(text || '').slice(0, 1500));
  if (hit(t)) return !hcm(t);
  if (regionOf(text)) return false;          // bài ghi rõ tỉnh khác / HCM
  const g = strip(groupName || ''); return hit(g) && !hcm(g);   // bài không ghi nơi → theo tên nhóm ("Bida Hà Nội")
}
function extractRegion(text, groupName = '') {
  const r = regionOf(text);
  if (r) return r;
  // tên nhóm: chỉ dùng khi nhóm nói rõ MỘT khu vực ("Bida Đà Nẵng"), bỏ qua nhóm ghi nhiều nơi ("Vũng Tàu - Sài Gòn")
  const g = strip(groupName || '');
  const h = HCM_RE.some(re => firstHit(re, g) >= 0), k = KHAC_RE.some(re => firstHit(re, g) >= 0);
  return h && !k ? 'HCM' : k && !h ? 'KHAC' : '';
}

// ---------- Người đăng ----------
// tên ẩn danh Facebook tự đặt: "DynamicLion1827", "Anh_trai_say_bye8156"
const ANON_RE = /^(?:[A-Z][a-z]+){2,4}\d{2,5}$|^[\p{L}_]+_\p{L}+\d{3,5}$|^(thành viên ẩn danh|người tham gia ẩn danh|anonymous member|anonymous participant)/iu;
function isAnonName(name) { return ANON_RE.test(String(name || '').trim()); }
/* Sửa tên người đăng bị lấy sai: dòng đầu của bài, hoặc tên nhóm */
function cleanAuthor(author, text, groupNames = []) {
  const a = String(author || '').replace(/\s+/g, ' ').trim();
  if (!a) return '';
  const ka = strip(a).replace(/[^a-z0-9]+/g, ''), kt = strip(text).replace(/[^a-z0-9]+/g, '');
  if (ka.length >= 10 && kt.startsWith(ka.slice(0, Math.min(ka.length, 40)))) return '';    // tên = câu đầu bài
  if (a.split(' ').length > 7) return '';                                                    // tên người không dài vậy
  if (groupNames.some(g => g && strip(g) === strip(a))) return '';                           // tên nhóm
  if (/^(mua bán|chợ|hội|cộng đồng|group|nhóm)\b/i.test(strip(a)) || /\b(cues? fans?|viet ?nam|vietnam|toàn quốc|toan quoc)\b/i.test(strip(a))) return '';
  return a.slice(0, 80);
}

// ---------- Đọc dữ liệu Facebook tự tải về (GraphQL / JSON trong trang) ----------
/* Facebook gửi cho trình duyệt các gói JSON chứa bài viết: post_id, link, nội dung, người đăng, giờ đăng.
   Bộ quét chỉ ĐỌC lại những gói trình duyệt đã nhận (không gửi thêm yêu cầu nào). */
function textKey(s) { return strip(s).replace(/[^a-z0-9]+/g, '').slice(0, 60); }
function findKey(root, key, maxDepth, pred) {
  const q = [[root, 0]]; let n = 0;
  while (q.length && n++ < 4000) {
    const [o, d] = q.shift();
    if (!o || typeof o !== 'object') continue;
    if (!Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, key) && (!pred || pred(o[key]))) return o[key];
    if (d >= maxDepth) continue;
    for (const k in o) { const v = o[k]; if (v && typeof v === 'object') q.push([v, d + 1]); }
  }
  return undefined;
}
function storyInfo(o) {
  const url = [o.url, o.permalink_url, o.wwwURL].find(u => typeof u === 'string' && /facebook\.com\//.test(u)) || '';
  const r = url ? postIdFromHref(url) : null;
  let groupId = (r && r.groupId) || ((url.match(/\/groups\/([^/?#]+)/) || [])[1]) || '';
  if (!groupId) { const g = findKey(o, 'to', 4, v => v && v.__typename === 'Group' && v.id) || findKey(o, 'target_group', 4, v => v && v.id); if (g) groupId = String(g.id); }
  const msg = findKey(o, 'message', 7, v => v && typeof v === 'object' && typeof v.text === 'string');
  const actors = findKey(o, 'actors', 7, v => Array.isArray(v) && v[0] && typeof v[0].name === 'string');
  const a = actors ? actors[0] : null;
  const ct = findKey(o, 'creation_time', 9, v => typeof v === 'number' && v > 1.4e9);
  const ad = !!findKey(o, 'sponsored_data', 5, v => v && typeof v === 'object');
  if (!msg && !url) return null;
  const text = msg ? msg.text : '';
  return {
    postId: String(o.post_id), groupId, url: (r && r.how === 'link') ? (r.url || url) : '', text, ad,
    author: a ? a.name : '', authorId: a && /^\d{5,}$/.test(String(a.id || '')) ? String(a.id) : '',
    anon: !!(a && (/anonym/i.test(a.__typename || '') || isAnonName(a.name))), createdAt: ct ? ct * 1000 : null, key: textKey(text)
  };
}
function parseFbPayload(raw) {
  const s = String(raw || '').replace(/^\s*for\s*\(;;\);/, '');
  const objs = [];
  for (const line of s.split(/\r?\n/)) { const l = line.trim(); if (l[0] === '{' || l[0] === '[') { try { objs.push(JSON.parse(l)); } catch { } } }
  if (!objs.length && s.trim()[0] === '{') { try { objs.push(JSON.parse(s)); } catch { } }
  if (/<script/i.test(s)) { // trang HTML: dữ liệu nằm trong <script type="application/json">
    const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi; let m;
    while ((m = re.exec(s))) { if (m[1].includes('post_id')) { try { objs.push(JSON.parse(m[1])); } catch { } } }
  }
  const out = [], seen = new Set();
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 120) return;
    if (Array.isArray(o)) { for (const x of o) walk(x, d + 1); return; }
    if ((typeof o.post_id === 'string' || typeof o.post_id === 'number') && /^\d{6,}$/.test(String(o.post_id)) && !seen.has(String(o.post_id))) {
      const st = storyInfo(o); if (st) { seen.add(st.postId); out.push(st); }
    }
    for (const k in o) { const v = o[k]; if (v && typeof v === 'object') walk(v, d + 1); }
  };
  for (const o of objs) walk(o, 0);
  return out;
}
/* Kho tạm các bài đọc được từ gói dữ liệu, để ghép với bài đang hiện trên màn hình theo nội dung */
class StoryIndex {
  constructor(max = 3000) { this.max = max; this.byKey = new Map(); this.list = []; }
  add(stories) {
    for (const s of stories) {
      if (!s.text || s.key.length < 8) continue;
      const k = s.key.slice(0, 40);
      const old = this.byKey.get(k);
      if (old && (old.url || !s.url) && old.groupId) continue;
      this.byKey.set(k, s); this.list.push(s);
      if (this.list.length > this.max) { const x = this.list.shift(); if (this.byKey.get(x.key.slice(0, 40)) === x) this.byKey.delete(x.key.slice(0, 40)); }
    }
  }
  match(text) {
    const k = textKey(text);
    if (k.length < 8) return null;
    const hit = this.byKey.get(k.slice(0, 40)) || (k.length < 40 ? [...this.byKey.values()].find(s => s.key === k) : null);
    if (hit) return hit;
    // dự phòng: so độ giống phần đầu bài (Facebook đôi khi hiện khác chữ: emoji, xuống dòng)
    const A = shingles(String(text).slice(0, 200));
    let best = null, bs = 0;
    for (let i = this.list.length - 1; i >= 0 && i > this.list.length - 600; i--) {
      const sc = similarity(A, shingles(this.list[i].text.slice(0, 200)));
      if (sc > bs) { bs = sc; best = this.list[i]; }
    }
    return bs >= 0.6 ? best : null;
  }
  get size() { return this.byKey.size; }
}
function searchLink(groupId, text) {
  const q = String(text || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 7).join(' ');
  return groupId && q ? `https://www.facebook.com/groups/${groupId}/search/?q=${encodeURIComponent(q)}` : '';
}

// ---------- Gộp trùng ----------
function shingles(s, n = 3) {
  const w = strip(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const out = new Set();
  if (w.length < n) { if (w.length) out.add(w.join(' ')); return out; }
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}
function similarity(a, b) {
  const A = a instanceof Set ? a : shingles(a), B = b instanceof Set ? b : shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}
function hash(s) {
  let h1 = 0x811c9dc5, h2 = 0x1b873593; const str = String(s);
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519) ^ (h2 >>> 13); }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

// ---------- Thời gian ----------
function parseRelTime(s, now = Date.now()) {
  const t = strip(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const min = 60e3, hr = 3600e3, day = 86400e3;
  let m;
  if (/(vua xong|just now|bay gio)/.test(t)) return now;
  if ((m = t.match(/(\d+)\s*(phut|p\b|min|m\b)/))) return now - m[1] * min;
  if ((m = t.match(/(\d+)\s*(gio|h\b|hr|hour)/))) return now - m[1] * hr;
  if (/hom qua|yesterday/.test(t)) return now - day;
  if ((m = t.match(/(\d+)\s*(ngay|d\b|day)/))) return now - m[1] * day;
  if ((m = t.match(/(\d+)\s*(tuan|w\b|week)/))) return now - m[1] * 7 * day;
  if ((m = t.match(/(\d{1,2})\s*thang\s*(\d{1,2})(?:,?\s*(\d{4}))?/)) || (m = t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/))) {
    const y = m[3] ? +m[3] : new Date(now).getFullYear();
    const d = new Date(y, +m[2] - 1, +m[1], 12).getTime();
    return d > now + day ? new Date(y - 1, +m[2] - 1, +m[1], 12).getTime() : d;
  }
  return null;
}

// ---------- Link ----------
function postIdFromHref(href) {
  if (!href) return null;
  let m;
  if ((m = href.match(/[?&]set=(?:gm|pcb)\.(\d{6,})/))) return { postId: m[1], how: 'anh' };
  if ((m = href.match(/\/groups\/([^/?#]+)\/(?:posts|permalink)\/(\d{6,})/))) return { postId: m[2], groupId: m[1], how: 'link' };
  if ((m = href.match(/[?&]multi_permalinks=(\d{6,})/))) return { postId: m[1], how: 'link' };
  if ((m = href.match(/[?&]story_fbid=((?:pfbid)?\w{6,})/))) return { postId: m[1], how: 'link', url: href };
  // bài trên trang cá nhân / fanpage: facebook.com/<tên>/posts/<mã>
  if ((m = href.match(/facebook\.com\/(?!groups\/)([\w.\-]+)\/posts\/((?:pfbid)?\w{6,})/))) return { postId: m[2], how: 'link', profile: m[1], url: `https://www.facebook.com/${m[1]}/posts/${m[2]}/` };
  return null;
}
function groupIdFromHref(href) {
  const m = String(href || '').match(/facebook\.com\/groups\/([^/?#]+)\/?(?:[?#]|$)/) || String(href || '').match(/^\/groups\/([^/?#]+)\/?(?:[?#]|$)/);
  return m && !['feed', 'discover', 'joins', 'create'].includes(m[1]) ? m[1] : null;
}
function buildLink(groupId, postId) {
  return groupId && postId ? `https://www.facebook.com/groups/${groupId}/posts/${postId}/` : '';
}

module.exports = { cueRelevant, cueScore, classifyComment,
  lower, strip, accentRatio, classify, extractPrice, compileDict, compileTaxonomy, extractProduct, CATS, catGroup,
  extractRegion, regionOf, isHN, budgetOf, BRAND_GROUPS, BRAND_SPELL, groupOf, kwRe, hasKw, brandsIn, SKIP_CATS, skipCatsOf, isAnonName, aiGuard, cleanAuthor, textKey, parseFbPayload, StoryIndex, searchLink,
  shingles, similarity, hash, parseRelTime, postIdFromHref, groupIdFromHref, buildLink, RAW_RULES
};
