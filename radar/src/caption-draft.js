'use strict';

const { readCaptionNote } = require('./caption-note');
const { labels: conditionLabels } = require('../public/caption-condition');

const DRAFT_ACCOUNTS = ['ba', 'gb', 'er'];
const USE_DRIVE_NOTES = false;
/* v4.3.21: câu mô tả ngoại hình kiểu AI (màu, logo, vân, chỗ chụp…) – caption bán gậy không cần */
const FLUFF = /(dưới thân|logo|thân gỗ|gỗ (màu )?sáng|phíp (màu )?trắng|vân (dệt|trên)|vòng trắng|màu vàng|nhìn gần|em chụp|có cả ảnh|tông (xám|tối)|phối đen|xám đậm|đen vàng|viền vàng|nét chữ|dấu 30|số 30|con báo|chữ V sát|xanh sẫm|tông \p{L}+|khoang màu|màu sáng|ngọn gỗ|cả phần|sát phần)/iu;

function choices(...options) {
  return `{${options.join('|')}}`;
}

/* v4.3.18: giá ẩn số lẻ kiểu chợ gậy (lấy từ bài thật Radar đọc được: "1mx tiểu học", "5mx bé xíu", "2mx bé tí có x là bay"…).
   Số lẻ x < 5 → nói khéo cho người đọc thấy rẻ; x ≥ 5 → để "mx"/".x triệu"; tròn triệu → ghi thẳng. Trả về 1 nhóm spintax. */
function priceSpin(price) {
  if (!(price > 0)) return '';
  if (price >= 1e6) {
    const m = Math.floor(price / 1e6), x = Math.floor((price % 1e6) / 1e5);
    if (x === 0) return choices(`${m}m`, `${m} triệu`, `${m}m chẵn`);
    if (x < 5) return choices(`${m}mx nhỏ`, `${m}mx bé`, `${m}mx bé xíu`, `${m}mx bé tí`, `${m}mx tiểu học`, `${m}mx (x mầm non)`, `${m}.x triệu (x bé tí ti)`, `${m}mx nhỏ xíu`, `${m}xtr x bé`);
    if (x < 7) return choices(`${m}mx`, `${m}.x triệu`, `${m}mx trung`, `${m},x triệu`);
    return choices(`${m}mx`, `${m}.x triệu`, `${m},x triệu`);
  }
  if (price >= 1e5) {
    const h = Math.floor(price / 1e5), t = Math.floor((price % 1e5) / 1e4);
    return t < 5 ? choices(`${h}xxk`, `${h}xxk nhỏ`, `${h} trăm xx nhỏ`, `${h}xx nghìn`) : choices(`${h}xxk`, `${h}xx nghìn`);
  }
  return price >= 1e4 ? choices('xxk', 'xx nghìn') : '';
}

function makeCaptionDraft(item) {
  const name = String(item.name || '').replace(/[\r\n\t]+/g, ' ').replace(/[{}]/g, '').replace(/\|/g, '·').trim();
  const price = Number.isSafeInteger(item.price) && item.price > 0 ? item.price : 0;
  // v5.1.0: để ô {giá mx} thay vì gõ cứng giá – lúc đăng app điền giá Kho Notion mới nhất kiểu 1mx / 2mx trung / 9xxk
  const P = price > 0 ? '{giá mx}' : '';
  const listedPrice = P, casualPrice = P, commaPrice = P;
  const askPrice = price > 0 && !P;

  // Dùng thông số đã ghi trong tên kho. Tách ren cuối tên để Bá Long có một dòng riêng như mẫu Nguyên Lý.
  const pin = name.match(/\s+(?:ren\s+)?(radial|uni[ -]?loc|wavy)\s*$/i);
  const briefName = pin ? name.slice(0, pin.index) : name;
  const warnings = [];
  if (!item.id) warnings.push('Thư mục ảnh chưa nối món trong Notion.');
  else if (item.status !== 'Còn hàng') warnings.push('Kiểm tra lại tình trạng còn hàng.');
  if (!price) warnings.push('Thiếu giá bán trong kho. Bản nháp đang để trống giá.');

  const captions = {
    ba: [
      choices(`${briefName} ⚜️`, `Pass ${briefName} 🌾`, `${briefName} ✨`, `🎱 ${briefName}`, `📌 ${briefName}`),
      pin && `${pin[1].toUpperCase()} PIN`,
      conditionLabels.ba,
      listedPrice && choices(`Giá : ${listedPrice} 🌾`, `🏷️ ${casualPrice}`, `Giá ${commaPrice}`, `💰 ${listedPrice}`, `${casualPrice} · nhắn em hỏi giá`),
      askPrice && choices('🏷️ Giá ib', 'Giá nhắn em.'),
    ],
    gb: [
      choices(`🎱 Em có ${name} muốn pass.`, `Anh em đang kiếm ${name} thì coi món này nha.`, `Để lại ${name} cho anh em nào cần 📌`, `Em lên ${name} nè anh em ✨`, `Ai đang tìm ${name} thì nhắn em nè.`),
      conditionLabels.gb,
      listedPrice && choices(`Em để ${casualPrice} nha.`, `Giá tầm ${listedPrice} anh em ơi.`, `🏷️ Tầm ${commaPrice}, nhắn em hỏi thêm nha.`, `Giá em để ${listedPrice} nè.`, `💰 ${casualPrice}, anh em quan tâm nhắn em.`),
      askPrice && choices('Anh em nhắn em hỏi giá nha.', 'Quan tâm thì em gửi giá qua tin nhắn nha.'),
      choices('GDTT HCM – Bình Dương, cọc COD toàn quốc.', 'Anh em ở HCM – Bình Dương hẹn coi trực tiếp, ở xa em nhận cọc COD.'),
      'LC Cues',
    ],
    er: [
      choices(`📌 ${name}`, `🎱 Đăng bán ${name}`, `${name} · Cần bán`, `🏷️ Thanh lý ${name}`, `🔎 Đang tìm ${name}?`),
      listedPrice && choices(`💰 Giá ${listedPrice}`, `🏷️ ${casualPrice}`, `Giá tham khảo ${commaPrice}`, `Mức giá ${listedPrice}`, `${casualPrice} · nhắn Eric để hỏi giá`),
      askPrice && choices('📩 Nhắn Eric để hỏi giá.', '🏷️ Giá qua tin nhắn.'),
      '📍 HCM – Bình Dương · Xem trực tiếp', 'Cọc COD toàn quốc.', 'Eric · LC Cues',
    ],
  };
  return { captions: Object.fromEntries(Object.entries(captions).map(([id, lines]) => [id, lines.filter(Boolean).join('\n')])), warnings, source: 'inventory' };
}

async function draftForWaitingItem(root, item) {
  const draft = makeCaptionDraft(item);
  // v4.3.21: bỏ note caption cũ trên Drive (do AI soạn theo ảnh: "dưới thân có số 30", "logo báo bạc"… – Long thấy thừa, nghe AI).
  // Bản nháp chỉ còn thông tin cần: tên, ren, tình trạng em điền, giá, chỗ xem / COD.
  if (!root || !item.id || !USE_DRIVE_NOTES) return draft;
  try {
    const note = await readCaptionNote(root, item);
    if (!note.warnings.length) return { ...note, source: 'drive' };
    return { ...draft, warnings: [...new Set([...draft.warnings, ...note.warnings])] };
  } catch (error) {
    if (error.http === 404) return draft;
    return { ...draft, warnings: [...draft.warnings, `Radar dùng bản nháp theo kho. ${error.message}`] };
  }
}

module.exports = { DRAFT_ACCOUNTS, makeCaptionDraft, draftForWaitingItem, priceSpin, FLUFF };
