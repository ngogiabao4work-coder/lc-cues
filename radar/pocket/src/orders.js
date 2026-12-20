import {receipt} from './record.js';

function reject(message, status = 409) {
  throw Object.assign(new Error(message), {status});
}

const positive = n => Number.isSafeInteger(n) && n > 0;
const nonNegative = n => Number.isSafeInteger(n) && n >= 0;
const identifier = value => typeof value === 'string' && value.length <= 180 &&
  value.length > 0 && value === value.trim() && !/\p{Cc}/u.test(value);
const name = value => typeof value === 'string' ? value.normalize('NFC').trim() : '';

function validateTotals(order) {
  const {id, itemId, itemName, day, revision, amount, deposit, shipping, paid, due} = order;
  if (!positive(id) || !identifier(itemId) || !name(itemName) || !positive(revision)) {
    reject('Đơn thiếu mã, thông tin cây hoặc phiên bản thanh toán.');
  }
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000') ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) {
    reject('Ngày bán trên Radar không hợp lệ.');
  }
  if (!positive(amount) || ![deposit, shipping, paid, due].every(nonNegative) ||
      !Number.isSafeInteger(amount + shipping) || deposit > amount ||
      amount + shipping - deposit - paid !== due) {
    reject('Tiền cọc, phí giao, tiền đã thu và số còn lại chưa khớp đơn Radar.');
  }
}

export function normalizeOrder(raw, id) {
  if (raw?.id !== id || raw.unified !== true || raw.cancelledAt !== 0) {
    reject('Đơn Radar đã hủy hoặc chưa xác nhận được giao dịch.');
  }
  // Radar keeps a resale of a previously traded-in cue entirely local.
  const localResale = raw.notionState === 'none' && raw.itemId?.startsWith?.('trade:');
  if ((!localResale && raw.notionState !== 'sent') ||
      (raw.notionWriteUncertain !== undefined && raw.notionWriteUncertain !== 0)) {
    reject('Chờ Radar xác nhận trạng thái đơn trước khi lập hồ sơ.');
  }
  const payment = raw.payment;
  if (payment?.ref !== 'o:' + id || !['new', 'shipping', 'delivered'].includes(payment.delivery)) {
    reject('Chưa xác nhận được khoản thanh toán và tình trạng giao hàng.');
  }
  if (payment.trade != null) reject('Đơn có cây đổi bù cần xử lý trong Radar.');
  if (!['cod', 'ck', 'tm', 'unknown'].includes(payment.method) || !nonNegative(payment.receivedAt) ||
      !nonNegative(payment.received) || !nonNegative(raw.deposit)) {
    reject('Thông tin thanh toán trên Radar không hợp lệ.');
  }
  if (payment.receivedAt === 0 && (payment.method !== 'cod' || payment.received !== raw.deposit || !payment.left)) {
    reject('Xác nhận tiền đã thu hoặc khoản COD trong Radar trước khi lập hồ sơ.');
  }
  if (payment.receivedAt > 0 && payment.left !== 0) reject('Radar đã thu đủ nhưng đơn vẫn còn dư nợ.');

  // Radar includes the deposit in received. Pocket subtracts it separately.
  const order = {
    id, itemId:raw.itemId, itemName:name(raw.itemName), amount:raw.amount, deposit:raw.deposit,
    day:raw.date, shipping:payment.ship, paid:payment.received - raw.deposit,
    due:payment.left, revision:payment.revision
  };
  validateTotals(order);
  return order;
}

export async function readOrder(url, id) {
  if (typeof id === 'string' && /^[1-9]\d*$/.test(id)) id = Number(id);
  if (!positive(id)) reject('Kiểm tra lại mã đơn Radar.', 400);
  // Pin localhost to IPv4: the real Radar listener binds to 127.0.0.1 only.
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})\/?$/.exec(String(url));
  if (!match || Number(match[1]) > 65535) reject('Chỉ kết nối với Radar trên máy này.', 400);
  const endpoint = 'http://127.0.0.1:' + match[1] + '/api/sales/order-sync?id=' + id;
  let response;
  try {
    response = await fetch(endpoint, {redirect:'error', signal:AbortSignal.timeout(5000), cache:'no-store'});
  } catch {
    reject('Không đọc được Radar trên máy này.', 503);
  }
  if (response.status === 404) {
    await response.body?.cancel();
    reject('Không tìm thấy đơn Radar.', 404);
  }
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel();
    reject('Radar chưa trả về thông tin đơn hợp lệ.', 502);
  }
  let data;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 65536) throw Error();
      chunks.push(chunk);
    }
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    reject('Không đọc được dữ liệu đơn Radar.', 502);
  }
  return normalizeOrder(data, id);
}

// itemId must come from the trusted local product binding, never from the order itself.
export function verifyOrder(order, product, itemId) {
  if (!identifier(itemId) || order?.itemId !== itemId || !product ||
      [product.itemId, product.id].some(key => key != null && key !== itemId) ||
      name(product.name) !== name(order.itemName)) {
    reject('Cần đối chiếu lại liên kết cây và tên sản phẩm với Radar.');
  }
  validateTotals(order);
  const input = {
    reference:'RADAR-' + order.id, code:product.code, day:order.day, price:order.amount,
    deposit:order.deposit, shipping:order.shipping, paid:order.paid
  };
  receipt(input, [product]);
  return input;
}
