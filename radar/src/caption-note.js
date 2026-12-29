'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const CAPTION_DIR = 'LC Radar - Caption';
const ACCOUNT_IDS = ['ba', 'gb', 'er'];
const MAX_NOTE_BYTES = 32 * 1024;

function noteError(message, http = 422) {
  return Object.assign(new Error(message), { http });
}

function parseCaptionNote(text, itemId) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const firstSection = lines.findIndex(line => /^##\s/.test(line));
  if (firstSection < 0) throw noteError('File caption thiếu các mục theo acc.');

  const metadata = lines.slice(0, firstSection).join('\n');
  const id = metadata.match(/^Mã món:\s*(\S+)[ \t]*$/m)?.[1];
  if (id !== itemId) throw noteError('Mã món trong file caption khác món đang chọn.');
  const priceField = metadata.match(/^Giá khi soạn \(VND\):[ \t]*(\d+|chưa có)[ \t]*$/m)?.[1];
  const price = priceField === 'chưa có' ? null : Number(priceField);
  if (price !== null && (!Number.isSafeInteger(price) || price < 1)) throw noteError('File caption thiếu giá khi soạn (VND).');

  const sections = new Map();
  let current;
  for (const line of lines.slice(firstSection)) {
    if (/^##\s/.test(line)) {
      const account = line.match(/^##\s+.+\s+\((\w+)\)[ \t]*$/)?.[1];
      if (!ACCOUNT_IDS.includes(account)) throw noteError('Tiêu đề acc trong file phải có mã (ba), (gb) hoặc (er).');
      if (sections.has(account)) throw noteError(`File caption có hai mục cho acc ${account}.`);
      current = [];
      sections.set(account, current);
    } else {
      current.push(line);
    }
  }

  const captions = {};
  for (const account of ACCOUNT_IDS) {
    const caption = sections.get(account)?.join('\n').trim();
    if (!caption) throw noteError(`File caption thiếu nội dung cho acc ${account}.`);
    captions[account] = caption;
  }
  return { price, captions };
}

async function readCaptionNote(root, item) {
  if (!root) throw noteError('Chưa chọn thư mục ảnh Drive ở Cài đặt → Thư mục ảnh gậy.');
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(item.id)) throw noteError('Mã món không hợp lệ.', 400);
  const file = path.join(root, CAPTION_DIR, item.id + '.md');
  let contents;
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_NOTE_BYTES) throw noteError('File caption phải là tệp Markdown dưới 32 KB.');
    contents = await fs.readFile(file);
  } catch (error) {
    if (error.http) throw error;
    if (error.code === 'ENOENT') throw noteError('Chưa tìm thấy note cho món này trong thư mục LC Radar - Caption trên Drive.', 404);
    throw noteError('Không đọc được note. Kiểm tra Google Drive đang mở và file đã đồng bộ.', 503);
  }
  if (contents.length > MAX_NOTE_BYTES) throw noteError('File caption vượt quá 32 KB.');

  const note = parseCaptionNote(contents.toString('utf8'), item.id);
  const warnings = [];
  if (item.status !== 'Còn hàng') warnings.push('Kho chưa xác nhận món này còn hàng.');
  if (note.price === null && item.price) {
    warnings.push('Kho đã có giá bán từ sau khi soạn note hỏi giá. Kiểm tra lại phần giá.');
  } else if (!item.price && note.price !== null) {
    warnings.push('Món chưa có giá bán trong kho. Kiểm tra giá trước khi dùng caption.');
  } else if (item.price && item.price !== note.price) {
    const currency = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
    warnings.push(`Giá kho ${currency.format(item.price)} khác giá khi soạn ${currency.format(note.price)}. Kiểm tra giá trước khi dùng caption.`);
  }
  return { captions: note.captions, warnings };
}

module.exports = { readCaptionNote, CAPTION_DIR };
