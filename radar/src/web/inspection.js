'use strict';

const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { drivePhotoFile } = require('../drive');

const measures = {
  weightG: ['Khối lượng', 5000],
  buttG: ['Chuôi', 1500],
  shaftG: ['Ngọn', 500],
  balanceCm: ['Điểm cân bằng', 200]
};
const fields = [...Object.keys(measures), 'checkedAt', 'straightness', 'method', 'accessories', 'repairs'];

// Chỉ xét từng ô văn bản, tránh ghép các số đo hoặc toạ độ thành số điện thoại.
function hasContactNumber(profile, descriptions = []) {
  const texts = [...descriptions, profile?.accessories, profile?.repairs];
  for (const mark of profile?.marks || []) texts.push(mark.label);
  return texts.some(value => {
    if (typeof value !== 'string') return false;
    const text = value.normalize('NFKC').replace(/[\s.,()·/–—\u200b-\u200d-]+/gu, ' ');
    return /(?:^|\D)(?:0|(?:\+|00)?84) *(?:[35789](?: *\d){8}|2(?: *\d){9})(?!\d)/.test(text);
  });
}

function caption(value, limit) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit) throw Error('Kiểm tra độ dài mô tả trong hồ sơ.');
  if (/[\\<>@]|\w+:\/\/|\.(?:png|jpe?g|webp)\b|(?:\d[\s.,-]*){8}|ntn_|secret_|notionToken|giá (?:vốn|thu)|trả chủ|ghi chú nội bộ|tên khách/iu.test(text)) {
    throw Error('Hồ sơ hiển thị công khai. Bỏ tên tệp, đường dẫn và thông tin riêng trước khi lưu.');
  }
  return text;
}

function photoName(file) {
  if (typeof file !== 'string' || file.length > 255 || !/^[^/\\:\0]+\.(?:png|jpe?g|webp)$/i.test(file)) {
    throw Error('Ảnh hồ sơ không hợp lệ.');
  }
  return file;
}

function coordinate(value) {
  if (!Number.isFinite(value) || value < 0 || value > 100) throw Error('Dấu nằm ngoài ảnh.');
  return Math.round(value * 100) / 100;
}

function referencedFiles(profile) {
  return new Set([...(profile.spin || []), ...(profile.marks || []).map(mark => mark.file)]);
}

// Chỉ giữ những trường Radar cho phép nhập, kể cả khi đọc lại bản lưu cũ.
function inspectionProfile(input) {
  if (input == null) return;
  if (typeof input !== 'object' || Array.isArray(input)) throw Error('Hồ sơ không hợp lệ.');
  const profile = {};
  for (const [key, [label, max]] of Object.entries(measures)) {
    const n = input[key];
    if (n == null || n === '') continue;
    if (!Number.isFinite(n) || n <= 0 || n > max || !Number.isInteger(n * 10)) {
      throw Error(label + ' cần lớn hơn 0 và tối đa ' + max + ', lấy đến một chữ số thập phân.');
    }
    profile[key] = n;
  }
  if (input.checkedAt) {
    const date = input.checkedAt;
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date || date < '1900-01-01' ||
        date > new Date().toLocaleDateString('sv-SE', { timeZone:'Asia/Ho_Chi_Minh' })) {
      throw Error('Chọn ngày kiểm tra hợp lệ, đến hôm nay.');
    }
    profile.checkedAt = date;
  }
  if (input.straightness) {
    if (!['straight', 'slight', 'bent'].includes(input.straightness)) throw Error('Kiểm tra lại độ thẳng.');
    profile.straightness = input.straightness;
    if (input.method) {
      if (!['roll', 'sight', 'gauge'].includes(input.method)) throw Error('Kiểm tra lại cách đo độ thẳng.');
      profile.method = input.method;
    }
  }
  for (const key of ['accessories', 'repairs']) {
    if (input[key]) profile[key] = caption(input[key], 300);
  }
  if (input.marks != null) {
    if (!Array.isArray(input.marks) || input.marks.length > 20) throw Error('Đánh dấu tối đa 20 vị trí trên ảnh.');
    if (input.marks.length) profile.marks = input.marks.map(mark => ({
      file:photoName(mark?.file), label:caption(mark.label, 160),
      x:coordinate(mark.x), y:coordinate(mark.y)
    }));
  }
  if (input.spin != null) {
    const list = input.spin;
    if (!Array.isArray(list) || list.length > 72 || (list.length && list.length < 4) ||
        new Set(list).size !== list.length) throw Error('Chọn từ 4 đến 72 ảnh khác nhau cho bộ xoay 360°.');
    if (list.length) profile.spin = list.map(photoName);
  }
  const hashes = {};
  for (const file of referencedFiles(profile)) {
    const hash = input.hashes?.[file];
    if (typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) hashes[file] = hash;
  }
  if (Object.keys(hashes).length) profile.hashes = hashes;
  if (Object.keys(profile).length) return profile;
}

// Dùng cùng mã nội dung với prepareImage. Chỉ đọc ảnh mới được chọn hoặc
// khi người bán đã xem lại ảnh thay thế, không đọc Drive lúc mở từng hàng.
async function bindInspection(profile, row, root, renew) {
  if (!profile) return;
  // Vẫn cho đọc hồ sơ cũ trong Radar để sửa thông tin trước khi xuất lại.
  if (hasContactNumber(profile)) throw Error('Bỏ số liên hệ trong hồ sơ công khai trước khi lưu.');
  const hashes = {};
  for (const file of referencedFiles(profile)) {
    const saved = row.prefs.profile?.hashes?.[file];
    if (saved && !renew) {
      hashes[file] = saved;
      continue;
    }
    const source = row.names.includes(file) && await drivePhotoFile(root, row.dir, file);
    if (!source) throw Error('Ảnh hồ sơ không còn trong thư mục. Quét lại ảnh trước khi lưu.');
    const hash = createHash('sha256');
    try {
      for await (const chunk of createReadStream(source)) hash.update(chunk);
    } catch {
      throw Error('Chưa đọc được ảnh hồ sơ. Kiểm tra Drive rồi thử lại.');
    }
    hashes[file] = hash.digest('hex');
  }
  if (profile.spin && new Set(profile.spin.map(file => hashes[file])).size !== profile.spin.length) {
    throw Error('Bộ ảnh xoay có tệp trùng nội dung. Chọn mỗi góc chụp một lần.');
  }
  delete profile.hashes;
  if (Object.keys(hashes).length) profile.hashes = hashes;
}

// Khách chỉ nhận chỉ số ảnh sau khi lọc và sắp xếp. Ảnh bị thay nội dung,
// bị ẩn hay lỗi nén sẽ không mang dấu cũ và không tạo bộ xoay thiếu góc.
function publicInspection(profile, published) {
  if (!profile) return;
  const result = {};
  for (const key of fields) {
    if (profile[key] != null) result[key] = profile[key];
  }
  const indexFor = file => {
    const photo = published.get(file);
    return photo && photo.hash === profile.hashes?.[file] ? photo.index : -1;
  };
  const marks = [];
  for (const { file, label, x, y } of profile.marks || []) {
    const index = indexFor(file);
    if (index !== -1) marks.push({ index, label, x, y });
  }
  if (marks.length) result.marks = marks;
  if (profile.spin) {
    const frames = profile.spin.map(indexFor);
    if (!frames.includes(-1)) result.spin = frames;
  }
  if (Object.keys(result).length) return result;
}

module.exports = { inspectionProfile, bindInspection, publicInspection, hasContactNumber };
