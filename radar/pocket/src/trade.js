// src/trade.js

const MAX_AMOUNT = 10_000_000_000;

const shotNames = new Map([
  ['full', 'toàn cây gậy'],
  ['joint', 'cận cảnh khớp nối'],
  ['logo', 'cận cảnh logo'],
  ['flaw', 'chỗ trầy xước hoặc hư hỏng (nếu có)'],
]);

const numberFormat = new Intl.NumberFormat('vi-VN');
const listFormat = new Intl.ListFormat('vi-VN', {
  style: 'long',
  type: 'conjunction',
});

function money(value) {
  return `${numberFormat.format(value)} đ`;
}

function readAmount(value, label, allowZero = false) {
  if (value === undefined || value === null || value === '') {
    throw new Error(`Vui lòng nhập ${label}.`);
  }

  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT) {
    throw new Error(
      `Vui lòng nhập ${label} bằng số nguyên từ 0 đến ${money(MAX_AMOUNT)}.`,
    );
  }

  if (!allowZero && value === 0) {
    throw new Error(`Vui lòng nhập ${label} lớn hơn 0 đ.`);
  }

  return value;
}

function readName(value, fallback) {
  if (value === undefined || value === null) return fallback;

  if (typeof value !== 'string') {
    throw new Error('Vui lòng kiểm tra lại tên gậy.');
  }

  return value.trim().replace(/\s+/gu, ' ') || fallback;
}

function readShots(values) {
  if (!Array.isArray(values)) {
    throw new Error('Vui lòng kiểm tra lại danh sách ảnh gậy.');
  }

  const shots = new Set(values);
  for (const shot of shots) {
    if (!shotNames.has(shot)) {
      throw new Error('Vui lòng chọn đúng góc chụp gậy.');
    }
  }

  return shots;
}

function photoDraft(request, checks) {
  const received = readShots(request.angles ?? []);
  const selected = checks === undefined ? null : readShots(checks);
  const condition = request.condition ?? 'unknown';

  if (!['unknown', 'changed', 'clean'].includes(condition)) {
    throw new Error('Vui lòng kiểm tra lại tình trạng gậy.');
  }

  const ask = [];
  for (const [angle, name] of shotNames) {
    if (!received.has(angle) && (selected === null || selected.has(angle))) {
      ask.push(name);
    }
  }

  const lines = [];

  if (ask.length > 0) {
    const extra = received.size > 0 ? 'thêm ' : '';
    lines.push(`Bác gửi giúp em ${extra}ảnh ${listFormat.format(ask)} nhé.`);
  }

  if (condition === 'unknown') {
    lines.push('Bác cho em hỏi cây gậy đã sửa chữa hoặc thay bộ phận nào chưa ạ?');
  }

  if (lines.length === 0) {
    lines.push('Em cảm ơn bác đã gửi thông tin. Em xem kỹ rồi báo lại bác nhé.');
  }

  return { message: lines.join('\n'), net: null, difference: null, ask };
}

function buyoutDraft(cue, inputs) {
  const low = readAmount(inputs.low, 'giá thu thấp nhất');
  const high = inputs.high == null
    ? low
    : readAmount(inputs.high, 'giá thu cao nhất');

  if (high < low) {
    throw new Error('Giá thu cao nhất phải bằng hoặc lớn hơn giá thu thấp nhất.');
  }

  const estimate = low === high
    ? money(low)
    : `từ ${money(low)} đến ${money(high)}`;

  const message = [
    `Bác ơi, em dự kiến thu lại ${cue} với giá ${estimate}.`,
    'Em cần kiểm tra gậy trực tiếp rồi mới chốt giá với bác được ạ.',
  ].join('\n');

  return { message, net: null, difference: null, ask: [] };
}

function consignDraft(cue, inputs) {
  const listPrice = readAmount(inputs.listPrice, 'giá đăng bán');
  const fee = readAmount(inputs.fee, 'phí ký gửi', true);

  if (fee > listPrice) {
    throw new Error('Phí ký gửi không được cao hơn giá đăng bán.');
  }

  const net = listPrice - fee;
  const feeText = fee === 0
    ? 'Em không thu phí ký gửi.'
    : `Phí ký gửi là ${money(fee)}.`;

  const message = [
    `Bác ơi, em dự kiến đăng bán ${cue} với giá ${money(listPrice)}.`,
    feeText,
    `Nếu bán được đúng giá này, bác thực nhận ${money(net)}.`,
    'Em kiểm tra gậy trực tiếp rồi mình chốt lại giá và phí nhé bác.',
  ].join('\n');

  return { message, net, difference: null, ask: [] };
}

function swapDraft(cue, inputs) {
  const targetPrice = readAmount(inputs.targetPrice, 'giá cây gậy bác muốn đổi lấy');
  const allowance = readAmount(inputs.allowance, 'giá thu lại gậy của bác');
  const target = readName(inputs.targetName, 'cây gậy bác muốn đổi lấy');
  const difference = targetPrice - allowance;

  let adjustment;
  if (difference > 0) {
    adjustment = `Chênh lệch +${money(difference)}, bác bù thêm cho em khoản này nhé.`;
  } else if (difference < 0) {
    adjustment = `Chênh lệch -${money(Math.abs(difference))}, em hoàn lại cho bác khoản này ạ.`;
  } else {
    adjustment = 'Hai cây bằng giá, mình đổi ngang và không bên nào phải bù thêm ạ.';
  }

  const message = [
    `Bác ơi, em tạm tính giá ${target} là ${money(targetPrice)}.`,
    `Em dự kiến thu lại ${cue} với giá ${money(allowance)}.`,
    adjustment,
    'Em kiểm tra gậy trực tiếp rồi mình chốt lại giá đổi nhé bác.',
  ].join('\n');

  return { message, net: null, difference, ask: [] };
}

export function quote(request, inputs) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw new Error('Vui lòng cung cấp thông tin gậy của khách.');
  }

  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
    throw new Error('Vui lòng chọn cách phản hồi khách.');
  }

  if (inputs.mode === 'photos') {
    return photoDraft(request, inputs.checks);
  }

  const cue = readName(request.model, 'cây gậy của bác');

  switch (inputs.mode) {
    case 'buyout':
      return buyoutDraft(cue, inputs);
    case 'consign':
      return consignDraft(cue, inputs);
    case 'swap':
      return swapDraft(cue, inputs);
    default:
      throw new Error('Vui lòng chọn hỏi thêm ảnh, thu mua, ký gửi hoặc đổi gậy.');
  }
}
