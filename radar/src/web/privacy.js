'use strict';
/* CHẶN THÔNG TIN RIÊNG LÊN WEB. Trả về lý do cụ thể: ô nào, chữ hay số nào.
   Cây bị vướng thì chỉ cây đó ở lại, các cây khác vẫn lên web. Phần cài đặt chung vướng thì dừng cả lần đăng. */
const { amounts } = require('../price-text');

const WORDS = /ntn_|secret_|notionToken|giá thu|giá vốn|trả chủ|nợ chủ|ghi chú nội bộ|tên khách|customerName|ownerPayment|saleNote|\bcost\b/i;
// "thu 4tr5", "nhập vào: 4.500.000", "vốn 4tr5". Chữ phải đứng sát số tiền.
const COST_WORD = /(?:^|[^\p{L}])(?:thu|nhập|vốn|hoàn về)(?:\s+(?:về|vào|lại|là|có|giá|khoảng|tầm))*\s*[:=~-]*\s*$/iu;
const FIELDS = { name:'Tên', type:'Loại', brand:'Thương hiệu', joint:'Loại ren', conditionNote:'Mô tả tình trạng', tip:'Đầu tẩy', size:'Kích cỡ bao',
  material:'Chất liệu', spa:'Spa', profile:'Hồ sơ kiểm tra', videos:'Video' };
const digits = value => JSON.stringify(value).replace(/(\d)[ .,  -](?=\d{3}(?:\D|$))/g,'$1');

// privateNumbers: mọi giá nội bộ, so khi viết đủ số. costs: giá thu của riêng cây đang xét, so cả khi viết tắt.
function privacy(privateNumbers = []) {
  const numbers = [...new Set(privateNumbers.filter(n => n >= 10000).map(String))];
  function why(value, costs = []) {
    if (value == null || value === '') return '';
    const flat = digits(value), word = WORDS.exec(JSON.stringify(value).normalize('NFC'));
    if (word) return `có chữ "${word[0]}"`;
    const number = numbers.find(n => flat.includes(n));
    if (number) return `có số ${Number(number).toLocaleString('vi-VN')} trùng một giá nội bộ`;
    const text = (typeof value === 'string' ? value : JSON.stringify(value)).normalize('NFKC').normalize('NFC');
    for (const money of amounts(text)) {
      if (COST_WORD.test(text.slice(0,money.at))) return `ghi giá nhập "${money.raw.trim()}"`;
      if (money.value && costs.includes(money.value)) return `có số tiền "${money.raw.trim()}" trùng giá thu của cây này`;
    }
    return '';
  }
  function item(product, costs) {
    for (const [key,label] of Object.entries(FIELDS)) {
      const found = why(product[key],costs);
      if (found) return `ô ${label} ${found}`;
    }
    // Ô mới thêm sau này mà chưa có tên ở trên vẫn được kiểm tra.
    const rest = Object.fromEntries(Object.entries(product).filter(([key]) => !FIELDS[key]));
    const found = why(rest,costs);
    return found && 'thông tin cây '+found;
  }
  function site(config) {
    const parts = { hero:'Lời chào', buy:'Thu mua', contact:'Liên hệ', policy:'Chính sách', seo:'Tiêu đề tìm kiếm', backgrounds:'Ảnh nền' };
    for (const [key,label] of Object.entries(parts)) {
      const found = why(config[key]);
      if (found) return `phần ${label} ${found}`;
    }
    const found = why(config);
    return found && 'cài đặt web '+found;
  }
  return { why, item, site };
}
module.exports = { privacy };
