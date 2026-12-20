'use strict';
const sharp = require('sharp');

const kinds = ['hunt', 'trade', 'consign', 'visit', 'hold', 'alert', 'inquiry'];
const transitions = {
  new: ['reviewing', 'confirmed', 'completed', 'cancelled'],
  reviewing: ['confirmed', 'completed', 'cancelled'],
  confirmed: ['shipping', 'completed', 'cancelled'],
  shipping: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  expired: []
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function field(value, maxLength, label, minLength = 0) {
  if (value == null) value = '';
  if (typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) {
    throw new HttpError(400, label + ' không hợp lệ.');
  }
  const text = value.trim().normalize('NFC');
  if (text.length < minLength || text.length > maxLength) {
    throw new HttpError(400, 'Kiểm tra lại ' + label.toLowerCase() + ' (tối đa ' + maxLength + ' ký tự).');
  }
  return text;
}

function money(value) {
  if (value == null || value === '') return null;
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000_000) {
    throw new HttpError(400, 'Hãy nhập số tiền bằng đồng Việt Nam.');
  }
  return value || null;
}

function alertTargets(input) {
  const invalid = new HttpError(400, 'Kiểm tra lại danh sách cây cần theo dõi.');
  if (!Array.isArray(input) || !input.length || input.length > 500) throw invalid;
  const seen = new Set();
  return input.map(item => {
    const {code, unitKey, displayPrice} = item || {};
    if (typeof code !== 'string' || !/^K?\d{1,9}$/.test(code) || seen.has(code)) throw invalid;
    if (unitKey !== null && (typeof unitKey !== 'string' || !/^[a-f0-9]{32}$/.test(unitKey))) throw invalid;
    if (displayPrice !== null && (!Number.isSafeInteger(displayPrice) || displayPrice <= 0)) throw invalid;
    seen.add(code);
    return {code, unitKey, displayPrice:money(displayPrice)};
  });
}

function appointmentTime(value) {
  const invalid = new HttpError(400, 'Hãy chọn ngày và giờ hẹn hợp lệ.');
  if (typeof value !== 'string') throw invalid;
  const parts = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.exec(value);
  if (!parts) throw invalid;
  const date = new Date(parts[1]);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== parts[1]) throw invalid;
  const when = new Date(parts[2] ? value : value + '+07:00');
  if (!Number.isFinite(+when)) throw invalid;
  return when.toISOString();
}

function requestFields(body) {
  if (body.consent !== true) throw new HttpError(400, 'Hãy đồng ý cho LC Cues liên hệ về yêu cầu này.');
  if (!kinds.includes(body.kind)) throw new HttpError(400, 'Loại yêu cầu không hợp lệ.');
  if (typeof body.requestId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(body.requestId)) {
    throw new HttpError(400, 'Mã gửi không hợp lệ. Hãy tải lại trang.');
  }
  const code = field(body.code, 10, 'Mã sản phẩm').toUpperCase();
  if ((code || body.kind === 'hold') && !/^K?\d{1,9}$/.test(code)) {
    throw new HttpError(400, 'Kiểm tra lại mã sản phẩm.');
  }
  const photos = body.photos ?? [];
  if (!Array.isArray(photos) || photos.length > 4) {
    throw new HttpError(400, 'Chọn tối đa 4 ảnh.');
  }
  const appointment = body.appointment || body.kind === 'visit' ? appointmentTime(body.appointment) : '';
  const expected = {};
  if (body.kind === 'alert' && body.expectedTargets !== undefined) {
    expected.expectedTargets = alertTargets(body.expectedTargets);
  }
  if (body.kind === 'hold') {
    if (body.expectedUnit !== undefined) {
      if (typeof body.expectedUnit !== 'string' || !/^[a-f0-9]{32}$/.test(body.expectedUnit)) {
        throw new HttpError(400, 'Mã nhận diện cây không hợp lệ.');
      }
      expected.expectedUnit = body.expectedUnit;
    }
    if (body.expectedPrice !== undefined) {
      if (body.expectedPrice !== null && !Number.isSafeInteger(body.expectedPrice)) {
        throw new HttpError(400, 'Giá đang xem không hợp lệ.');
      }
      expected.expectedPrice = money(body.expectedPrice);
    }
  }
  return {
    kind: body.kind,
    code,
    name: field(body.name, 100, 'Tên'),
    contact: field(body.contact, 150, 'Thông tin liên hệ', 3),
    message: field(body.message, 2000, 'Nội dung'),
    budget: money(body.budget),
    asking: money(body.asking),
    appointment,
    photoCount: photos.length,
    ...expected
  };
}

// Chỉ đưa JPEG đã giải mã, xoay đúng chiều và bỏ EXIF vào kho riêng.
async function preparePhotos(photos) {
  const result = [];
  const prefix = 'data:image/jpeg;base64,';
  const invalid = new HttpError(400, 'Chọn ảnh JPEG hợp lệ, tối đa 1 MB và 16 megapixel mỗi ảnh.');
  for (const photo of photos) {
    if (typeof photo !== 'string' || !photo.startsWith(prefix)) throw invalid;
    const encoded = photo.slice(prefix.length);
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > 1024 * 1024 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
        bytes[2] !== 0xff || bytes.toString('base64') !== encoded) throw invalid;
    try {
      const jpeg = await sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'warning' })
        .rotate().resize(1440, 1440, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 }).toBuffer();
      result.push(jpeg);
    } catch {
      throw invalid;
    }
  }
  return result;
}

function changes(body) {
  if (!Object.hasOwn(body, 'reply') && !Object.hasOwn(body, 'status')) {
    throw new HttpError(400, 'Chọn trạng thái hoặc điền phản hồi.');
  }
  if (body.status !== undefined && (typeof body.status !== 'string' || !Object.hasOwn(transitions, body.status))) {
    throw new HttpError(400, 'Trạng thái không hợp lệ.');
  }
  if (body.updatedAt !== undefined && !Number.isSafeInteger(body.updatedAt)) {
    throw new HttpError(400, 'Mốc cập nhật không hợp lệ.');
  }
  const reply = body.reply === undefined ? undefined : field(body.reply, 1000, 'Phản hồi');
  return { status: body.status, reply, updatedAt: body.updatedAt };
}

function filters(params) {
  const kind = params.get('kind');
  const status = params.get('status');
  const code = field(params.get('code'), 10, 'Mã sản phẩm').toUpperCase();
  const query = field(params.get('q'), 150, 'Từ khóa');
  const limit = Number(params.get('limit') || 30);
  const offset = Number(params.get('offset') || 0);
  if ((kind && !kinds.includes(kind)) ||
      (status && status !== 'active' && !Object.hasOwn(transitions, status)) ||
      (code && !/^K?\d{1,9}$/.test(code)) ||
      !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !Number.isSafeInteger(offset) || offset < 0) {
    throw new HttpError(400, 'Kiểm tra lại bộ lọc và số lượng yêu cầu.');
  }
  return { kind, status, code, query, limit, offset };
}

module.exports = { HttpError, requestFields, preparePhotos, changes, filters, transitions };
