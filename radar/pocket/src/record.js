// src/record.js

const referencePattern = /^[A-Za-z0-9._\/-]{1,36}$/;
const photoPattern = /^\/images\/[A-Za-z0-9_-]+\.webp$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const unsafeTextPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|<[a-z!/?]/i;

const serviceKinds = new Set([
  'Kiểm tra',
  'Thay đầu tẩy',
  'Vệ sinh',
  'Bảo dưỡng',
  'Đổi ngọn',
]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function plainText(value, label, required = false) {
  if (value == null && !required) return '';

  if (typeof value !== 'string' || unsafeTextPattern.test(value)) {
    throw new Error(`${label} chỉ được chứa văn bản thông thường.`);
  }
  if (required && value.trim() === '') {
    throw new Error(`${label} không được để trống.`);
  }
  return value;
}

function validDate(value, label) {
  if (typeof value !== 'string' || !datePattern.test(value)) {
    throw new Error(`${label} phải có dạng năm-tháng-ngày, ví dụ 2026-12-20.`);
  }

  const date = new Date(`${value}T00:00:00Z`);
  if (
    value.startsWith('0000-') ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`${label} không phải là ngày có thật.`);
  }
  return value;
}

function careDetails(source) {
  const day = validDate(source.day, 'Ngày bán');
  const rawUntil = source.careUntil;
  const careUntil = rawUntil == null || rawUntil === ''
    ? ''
    : validDate(rawUntil, 'Ngày hết hạn hỗ trợ');

  if (careUntil && careUntil < day) {
    throw new Error('Ngày hết hạn hỗ trợ không được trước ngày bán.');
  }

  const careText = plainText(source.careText, 'Điều kiện hỗ trợ').trim();
  return { day, careUntil, careText };
}

function amount(value, label, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${label} phải là số nguyên từ ${minimum} đồng trở lên và trong giới hạn cho phép.`);
  }
  return value === 0 ? 0 : value;
}

function productSnapshot(product) {
  if (!isRecord(product)) {
    throw new Error('Thông tin gậy không hợp lệ.');
  }

  const { code, name, brand, type, material, tipMm, joint, condition, photo } = product;

  if (typeof photo !== 'string' || !photoPattern.test(photo)) {
    throw new Error('Ảnh gậy phải là tệp .webp hợp lệ trong thư mục /images/.');
  }

  let tipSize;
  if (typeof tipMm === 'number') {
    if (!Number.isFinite(tipMm) || tipMm <= 0) {
      throw new Error('Đường kính đầu tẩy phải lớn hơn 0.');
    }
    tipSize = tipMm;
  } else {
    tipSize = plainText(tipMm, 'Đường kính đầu tẩy');
  }

  return {
    code: plainText(code, 'Mã gậy', true),
    name: plainText(name, 'Tên gậy', true),
    brand: plainText(brand, 'Thương hiệu'),
    type: plainText(type, 'Loại gậy'),
    material: plainText(material, 'Chất liệu'),
    tipMm: tipSize,
    joint: plainText(joint, 'Khớp nối'),
    condition: plainText(condition, 'Tình trạng gậy'),
    photo,
  };
}

export function receipt(input, products) {
  if (!isRecord(input)) {
    throw new Error('Thông tin phiếu bán hàng không hợp lệ.');
  }

  const { reference, code } = input;
  if (typeof reference !== 'string' || !referencePattern.test(reference)) {
    throw new Error('Mã phiếu phải có từ 1 đến 36 ký tự, chỉ gồm chữ cái A–Z, a–z, chữ số và các dấu . _ / -.');
  }

  plainText(code, 'Mã gậy', true);
  if (!Array.isArray(products)) {
    throw new Error('Danh sách gậy không hợp lệ.');
  }

  const match = products.find(product => isRecord(product) && product.code === code);
  if (!match) {
    throw new Error('Không tìm thấy gậy có mã đã nhập.');
  }

  const product = productSnapshot(match);
  const { day, careUntil, careText } = careDetails(input);
  const price = amount(input.price, 'Giá bán', 1);
  const deposit = amount(input.deposit, 'Tiền cọc');
  const shipping = amount(input.shipping, 'Phí vận chuyển');
  const paid = amount(input.paid === undefined ? 0 : input.paid, 'Tiền đã nhận thêm');

  const total = price + shipping;
  if (!Number.isSafeInteger(total)) {
    throw new Error('Tổng tiền vượt quá giới hạn cho phép.');
  }
  if (deposit > total || paid > total - deposit) {
    throw new Error('Tiền cọc và tiền đã nhận thêm vượt quá tổng tiền phải trả.');
  }

  const due = total - deposit - paid;
  return {
    reference,
    code,
    day,
    price,
    deposit,
    shipping,
    paid,
    total,
    due,
    careUntil,
    careText,
    product,
  };
}

function publicService(service) {
  if (!isRecord(service)) {
    throw new Error('Thông tin lần chăm sóc gậy không hợp lệ.');
  }

  const { day, kind } = service;
  if (!serviceKinds.has(kind)) {
    throw new Error('Loại dịch vụ chăm sóc gậy không hợp lệ.');
  }
  return { day: validDate(day, 'Ngày chăm sóc gậy'), kind };
}

export function publicProfile(row) {
  if (!isRecord(row) || !isRecord(row.receipt)) {
    throw new Error('Thông tin phiếu bán hàng không hợp lệ.');
  }
  if (!Array.isArray(row.services)) {
    throw new Error('Lịch sử chăm sóc gậy không hợp lệ.');
  }

  const { day, careUntil, careText } = careDetails(row.receipt);
  return {
    product: productSnapshot(row.receipt.product),
    day,
    careUntil,
    careText,
    services: Array.from(row.services, publicService),
  };
}
