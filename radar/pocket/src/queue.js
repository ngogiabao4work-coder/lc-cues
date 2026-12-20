const TRADE_INTENTS = ['buyout', 'consign', 'swap', 'unsure'];
const CUE_CONDITIONS = ['unknown', 'changed', 'clean'];
const PHOTO_ANGLES = ['full', 'joint', 'logo', 'flaw'];
const MAX_MONEY = 10_000_000_000;
const MAX_CODES = 6;

function readText(value, label, maxLength, multiline = false) {
  if (value === undefined || value === null) return '';

  if (typeof value !== 'string') {
    throw new Error(`${label} phải là văn bản.`);
  }
  if (value.length > maxLength) {
    throw new Error(`${label} chỉ được dài tối đa ${maxLength} ký tự.`);
  }

  const content = multiline ? value.replace(/[\r\n\t]/gu, '') : value;
  if (
    !value.isWellFormed() ||
    /[\p{Cc}\p{Bidi_Control}\u200B\uFEFF]/u.test(content) ||
    (!multiline && /[\u2028\u2029]/u.test(value))
  ) {
    throw new Error(`${label} chứa ký tự không hợp lệ. Vui lòng nhập lại.`);
  }

  return value.trim();
}

function readContact(value) {
  const contact = readText(value, 'Thông tin liên hệ', 120);
  if (!contact) {
    throw new Error('Vui lòng nhập số điện thoại, Zalo hoặc tên Messenger.');
  }

  const visible = contact.replace(/[\s\p{Cf}]/gu, '');
  if (Array.from(visible).length < 3) {
    throw new Error('Thông tin liên hệ quá ngắn. Vui lòng nhập ít nhất 3 ký tự.');
  }
  if (
    !/[\p{L}\p{N}]/u.test(visible) ||
    /[<>]/u.test(contact) ||
    /^(?:javascript|vbscript|data):/iu.test(visible)
  ) {
    throw new Error('Vui lòng kiểm tra lại số điện thoại, Zalo hoặc tên Messenger.');
  }

  return contact;
}

function readMoney(value, label) {
  if (value === undefined || value === null) return null;

  const message = `${label} phải là số nguyên từ 0 đến 10.000.000.000 đồng.`;
  let amount = value;

  if (typeof value === 'string') {
    if (value.length > 32) throw new Error(message);
    const digits = value.trim();
    if (digits === '') return null;
    if (!/^[0-9]+$/u.test(digits)) throw new Error(message);
    amount = Number(digits);
  }

  if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_MONEY) {
    throw new Error(message);
  }

  return amount === 0 ? null : amount;
}

function readChoice(value, choices, message) {
  if (!choices.includes(value)) throw new Error(message);
  return value;
}

function readAngles(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > PHOTO_ANGLES.length) {
    throw new Error('Vui lòng chọn tối đa 4 góc chụp gậy.');
  }

  const angles = new Set();
  for (const angle of value) {
    if (!PHOTO_ANGLES.includes(angle)) {
      throw new Error('Góc chụp gậy không hợp lệ. Vui lòng chọn lại.');
    }
    angles.add(angle);
  }
  return [...angles];
}

function readCodes(value, products) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CODES) {
    throw new Error('Vui lòng chọn tối đa 6 mã gậy.');
  }

  const codes = new Set();
  for (const item of value) {
    const code = readText(item, 'Mã gậy', 64);
    if (!code) throw new Error('Mã gậy không hợp lệ. Vui lòng chọn lại.');
    if (codes.has(code)) continue;

    const available = Array.isArray(products) && products.some(
      product => product?.code === code && product.status === 'ban',
    );
    if (!available) {
      throw new Error('Có gậy bạn chọn đã bán hoặc không còn trong danh sách. Vui lòng chọn lại.');
    }
    codes.add(code);
  }
  return [...codes];
}

export function normalizeLead(b, products) {
  if (b === null || typeof b !== 'object' || Array.isArray(b)) {
    throw new Error('Thông tin gửi lên không hợp lệ. Vui lòng nhập lại.');
  }

  const kind = readChoice(
    b.kind,
    ['trade', 'find'],
    'Vui lòng chọn gửi gậy cho cửa hàng xem hoặc tìm gậy để mua.',
  );

  const lead = {
    kind,
    contact: readContact(b.contact),
    model: '',
    intent: '',
    condition: '',
    changes: '',
    wish: null,
    target: '',
    angles: [],
    codes: [],
    budget: null,
    need: '',
    notes: readText(b.notes, 'Ghi chú', 2000, true),
    source: 'web',
  };

  if (kind === 'trade') {
    lead.intent = readChoice(
      b.intent,
      TRADE_INTENTS,
      'Vui lòng chọn bán đứt, ký gửi, đổi gậy hoặc chưa quyết định.',
    );
    lead.condition = readChoice(
      b.condition,
      CUE_CONDITIONS,
      'Vui lòng chọn tình trạng gậy, kể cả khi bạn chưa rõ.',
    );
    lead.model = readText(b.model, 'Tên gậy', 160);
    lead.changes = readText(b.changes, 'Thông tin sửa đổi gậy', 1000, true);
    lead.wish = readMoney(b.wish, 'Giá mong muốn');
    lead.target = readText(b.target, 'Gậy muốn đổi lấy', 500, true);
    lead.angles = readAngles(b.angles);
  } else {
    lead.codes = readCodes(b.codes, products);
    lead.budget = readMoney(b.budget, 'Ngân sách');
    lead.need = readText(b.need, 'Nhu cầu tìm gậy', 1000, true);
    if (lead.codes.length === 0 && !lead.need) {
      throw new Error('Vui lòng chọn ít nhất một gậy hoặc mô tả gậy bạn muốn tìm.');
    }
  }

  return lead;
}
