const kinds = new Map([
  ['nguyen bo', { id: 'set', label: 'Nguyên bộ' }],
  ['nguyen cay', { id: 'set', label: 'Nguyên cây' }],
  ['ngon', { id: 'shaft', label: 'Ngọn' }],
  ['chuoi', { id: 'butt', label: 'Chuôi' }],
  ['pha', { id: 'break', label: 'Phá' }],
  ['nhay', { id: 'jump', label: 'Nhảy' }],
  ['bao', { id: 'case', label: 'Bao' }],
]);

const money = new Intl.NumberFormat('vi-VN');
const limit = 4;
const conditionNotes = ['lăn tăn', 'vết', 'thay phíp'].map(label => ({
  label,
  pattern: new RegExp(`\\b${normalize(label)}\\b`),
}));

function normalize(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function readKind(value) {
  const words = normalize(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/^(?:co|gay) /, '');

  for (const [prefix, kind] of kinds) {
    if (words === prefix || words.startsWith(`${prefix} `)) return kind;
  }
  return null;
}

function jointKey(value) {
  const key = value
    .replace(/\b(?:ren|pin|joint)\b/g, '')
    .replace(/[\s_.:()\-]+/g, '')
    .replace(/⁄/g, '/');

  if (!/[a-z0-9]/.test(key)) return '';
  if (/^(?:0|na|null|none|unknown|khac|khong|khongro|khongco|khongcothongtin|khongxacdinh|chuaro|chuaco|chuabiet|chuaxacdinh|chuacapnhat|dangcapnhat|lienhe|tuychon)$/.test(key)) {
    return '';
  }
  if (/^unilock?(?:qr|quickrelease)?$/.test(key)) return 'Uni-Loc';
  if (/^(?:unilock?)?radial$/.test(key)) return 'Radial';
  return key;
}

function readJoints(value) {
  const text = normalize(value)
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\bn\s*\/\s*a\b/g, 'na')
    .replace(/(\d+)\s*[/⁄]\s*(\d+)\s*(?:[x×*\-]|\s)\s*(\d+)/g, '$1⁄$2x$3');

  if (!text || text.includes('?')) return [];

  const keys = text.split(/[,;|/+&]|\bhoac\b/).map(jointKey);
  if (keys.some(key => !key)) return [];
  return [...new Set(keys)];
}

// Chỉ xác nhận khi mỗi bên ghi rõ một loại ren duy nhất.
function checkJoints(parts, requested) {
  const groups = parts.map(part => part.joints);
  if (requested.length) groups.push(requested);
  if (groups.length === 1) return 'match';

  const known = groups.filter(group => group.length > 0);
  if (known.length) {
    const common = known[0].some(key => known.every(group => group.includes(key)));
    if (!common) return 'different';
  }
  return groups.every(group => group.length === 1) && parts.every(p=>p.verified!==false) ? 'match' : 'unknown';
}

function readCondition(value) {
  const text = normalize(value).replace(/(\d),(\d)/g, '$1.$2');
  const percent = text.match(/(?:^|\s)(\d{1,3}(?:\.\d+)?)(?:\s*[-–]\s*(\d{1,3}(?:\.\d+)?))?\s*%/);
  const numeric = text.match(/^(\d{1,3}(?:\.\d+)?)(?:\s*\/\s*100)?$/);

  if (percent || numeric) {
    const first = Number((percent ?? numeric)[1]);
    const second = Number(percent?.[2] ?? first);
    if (first <= 100 && second <= 100) {
      const low = Math.min(first, second);
      const high = Math.max(first, second);
      const label = low === high ? `${low}%` : `${low}–${high}%`;
      return { score: low, label: label.replaceAll('.', ',') };
    }
  }

  if (/^(?:moi|moi tinh|moi nguyen|new|brand new|chua qua su dung|chua su dung)$/.test(text)) {
    return { score: 100, label: 'mới' };
  }
  if (/^(?:nhu moi|like new|luot|it su dung)$/.test(text)) {
    return { score: -1, label: text === 'luot' || text === 'it su dung' ? 'ít sử dụng' : 'như mới' };
  }
  if (/^(?:cu|used|da su dung|da qua su dung)$/.test(text)) {
    return { score: -2, label: 'đã qua sử dụng' };
  }
  return { score: -3, label: '' };
}

function readMaterials(product) {
  const carbon = /\b(?:carbon|cac bon)\b/;
  const wood = /\b(?:go|wood|maple|ash|tan bi)\b/;
  const field = normalize(product.material);
  const description = normalize(`${product.type ?? ''} ${product.name ?? ''}`);
  const source = carbon.test(field) || wood.test(field) ? field : description;
  return { carbon: carbon.test(source), wood: wood.test(source) };
}

function readProduct(product) {
  if (!product || product.status !== 'ban') return null;
  if (typeof product.code !== 'string' && !Number.isFinite(product.code)) return null;

  const code = String(product.code).trim();
  const listed = readKind(product.type);
  const named = readKind(product.name);
  if (!code || (!listed && !named)) return null;

  let warning = '';
  if (!listed) {
    warning = `Cần xác nhận loại sản phẩm vì tên ghi ${named.label.toLowerCase()}.`;
  } else if (named && named.id !== listed.id) {
    warning = `Tên ghi ${named.label.toLowerCase()} nhưng phân loại ghi ${listed.label.toLowerCase()}. Cần xác nhận lại.`;
  }
  if (/\bdi kem\b/.test(normalize(product.name))) {
    warning = `${warning} Tên ghi “đi kèm”, cần hỏi Long có bán riêng không.`.trim();
  }

  const description = normalize(`${product.name ?? ''} ${product.condition ?? ''}`);
  const price = product.displayPrice;
  return {
    code,
    kind: listed ?? named,
    named,
    warning,
    price: Number.isFinite(price) && price > 0 ? price : null,
    joints: readJoints(product.joint),
    verified: product.jointVerified,
    materials: readMaterials(product),
    condition: readCondition(product.condition),
    notes: conditionNotes.filter(note => note.pattern.test(description)).map(note => note.label),
  };
}

function preferenceScore(parts, prefer) {
  if (prefer === 'condition') {
    return Math.min(...parts.map(part => part.condition.score));
  }
  if (prefer === 'carbon' || prefer === 'wood') {
    return Number(parts.some(part => part.materials[prefer]));
  }
  return 0;
}

function compareOptions(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  if (left.total === right.total) return 0;
  if (left.total === null) return 1;
  if (right.total === null) return -1;
  return left.total - right.total;
}

function keepBest(list, option) {
  list.push(option);
  list.sort(compareOptions);
  if (list.length > limit) list.pop();
}

function selectMatches(singles, pairs) {
  if (!pairs.length) return singles;
  pairs.sort(compareOptions);
  // Khi có cả hai nhóm, mỗi nhóm chừa ít nhất một vị trí cho nhóm kia.
  const groupLimit = singles.length ? limit - 1 : limit;
  const selected = [];
  const used = new Set();

  // Cùng mức ưu tiên thì chọn cặp có nhiều mã chưa xuất hiện nhất.
  while (pairs.length && selected.length < groupLimit) {
    let index = 0;
    let mostNew = 0;
    for (const [i, pair] of pairs.entries()) {
      if (pair.score !== pairs[0].score) break;
      const fresh = pair.parts.filter(part => !used.has(part.code)).length;
      if (fresh > mostNew) {
        index = i;
        mostNew = fresh;
      }
      if (fresh === 2) break;
    }
    const [next] = pairs.splice(index, 1);
    selected.push(next);
    for (const part of next.parts) used.add(part.code);
  }
  return [...singles.slice(0, groupLimit), ...selected].sort(compareOptions).slice(0, limit);
}

function describe(option, prefer, requested, budget) {
  const { parts, total, jointState } = option;
  const pair = parts.length === 2;
  const first = parts[0];
  const reasons = [];
  const warnings = parts.map(part => part.warning).filter(Boolean);

  if (pair) {
    reasons.push(jointState === 'match'
      ? `Chuôi và ngọn cùng ren ${first.joints[0]}.`
      : 'Gồm một chuôi và một ngọn.');
  } else if (first.warning) {
    reasons.push('Sản phẩm có thông tin liên quan đến loại bạn đang tìm.');
  } else if (requested.length && jointState === 'match') {
    reasons.push(`${first.kind.label} có ren ${first.joints[0]} đúng yêu cầu.`);
  } else {
    reasons.push(`${first.kind.label}.`);
  }

  if (jointState === 'unknown') {
    warnings.push(pair
      ? 'Cần kiểm tra ren của chuôi và ngọn trước khi ghép.'
      : 'Cần xác nhận loại ren theo yêu cầu.');
  }

  if (prefer === 'carbon' || prefer === 'wood') {
    const material = prefer === 'carbon' ? 'carbon' : 'gỗ';
    for (const part of parts) {
      const label = part.kind.label.toLowerCase();
      if (part.materials[prefer]) {
        reasons.push(`Thông tin ${label} có ghi ${material}.`);
      } else if (part.materials.carbon || part.materials.wood) {
        const other = part.materials.carbon ? 'carbon' : 'gỗ';
        warnings.push(`${part.kind.label} ghi ${other}, khác ưu tiên ${material}.`);
      } else {
        warnings.push(`Chưa rõ chất liệu ${label}, cần hỏi thêm về ${material}.`);
      }
    }
  }

  for (const part of parts) {
    if (part.notes.length) warnings.push(`${part.kind.label} có ghi “${part.notes.join('”, “')}”.`);
  }

  if (prefer === 'condition') {
    for (const part of parts) {
      const label = part.kind.label.toLowerCase();
      if (part.condition.label) {
        reasons.push(`Tình trạng ${label} được ghi là ${part.condition.label}.`);
      } else {
        warnings.push(`Cần xác nhận tình trạng ${label}.`);
      }
    }
  }

  if (total === null) {
    const missing = parts.filter(part => part.price === null);
    const labels = missing.map(part => part.kind.label.toLowerCase()).join(' và ');
    warnings.push(pair ? `Chưa có giá ${labels}.` : 'Chưa có giá bán.');
  } else {
    reasons.push(`${pair ? 'Tổng giá' : 'Giá'} ${money.format(total)} ₫.`);
    if (budget > 0 && total > budget) {
      warnings.push(`Vượt ngân sách ${money.format(total - budget)} ₫.`);
    }
  }

  return {
    codes: parts.map(part => part.code),
    total,
    reason: reasons.join(' '),
    caution: warnings.join(' '),
  };
}

export function recommend(products, criteria = {}) {
  const { type, prefer = 'value', combine = false } = criteria;
  const budget = Number.isFinite(criteria.budget) && criteria.budget > 0
    ? criteria.budget
    : 0;
  const requested = readJoints(criteria.joint);
  const singles = [];
  const pairs = [];
  const uncertain = [];
  const above = [];
  const butts = [];
  const shafts = [];

  function consider(parts) {
    const jointState = checkJoints(parts, requested);
    if (jointState === 'different') return;

    const missingPrice = parts.some(part => part.price === null);
    const subtotal = parts.reduce((sum, part) => sum + (part.price ?? 0), 0);
    const total = missingPrice ? null : subtotal;
    const needsCheck = missingPrice || jointState === 'unknown' || parts.some(part => part.warning);
    const option = { parts, total, jointState, score: 0 };

    // Mỗi món chưa có giá vẫn cần thêm một khoản tiền dương.
    if (budget && (subtotal > budget || (missingPrice && subtotal === budget))) {
      if (!needsCheck) keepBest(above, option);
      return;
    }

    option.score = preferenceScore(parts, prefer);
    if (needsCheck) keepBest(uncertain, option);
    else if (parts.length === 2) pairs.push(option);
    else keepBest(singles, option);
  }

  for (const product of products ?? []) {
    const item = readProduct(product);
    if (!item) continue;

    if (item.kind.id === type || item.named?.id === type) {
      consider([item]);
      continue;
    }

    if (type !== 'set' || !combine) continue;
    if (item.kind.id === 'butt') butts.push(item);
    if (item.kind.id === 'shaft') shafts.push(item);
  }

  for (const butt of butts) {
    for (const shaft of shafts) {
      if (butt.code !== shaft.code) consider([butt, shaft]);
    }
  }

  const results = selectMatches(singles, pairs);
  const format = option => describe(option, prefer, requested, budget);
  return {
    results: results.map(format),
    uncertain: uncertain.map(format),
    above: results.length ? [] : above.map(format),
  };
}
