// Pocket reads the showroom records in place. The UUID and updatedAt belong to
// the showroom, so concurrent edits through Radar use the same revision check.
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const kinds = ['inquiry','hunt','trade','consign','visit','hold','alert'];
const statuses = ['new','reviewing','confirmed','shipping','completed','cancelled','expired'];
const problem = (status, message) => Object.assign(new Error(message), {status});
const invalid = () => problem(502, 'Phản hồi showroom không hợp lệ. Tải lại hộp thư.');
const messages = {
  400:'Kiểm tra bộ lọc hoặc nội dung gửi đến showroom.',
  401:'Kiểm tra khóa kết nối showroom trên máy.',
  403:'Chưa được phép sử dụng hộp thư showroom.',
  404:'Chưa tìm thấy phiếu, ảnh hoặc dịch vụ showroom.',
  409:'Phiếu hoặc kho đã thay đổi. Tải lại trước khi xử lý tiếp.',
  413:'Ảnh quá lớn. Chọn tối đa bốn ảnh JPEG, mỗi ảnh tối đa 1 MB.',
  429:'Showroom đang nhận nhiều yêu cầu. Thử lại sau.',
  503:'Showroom đang cập nhật. Hãy thử lại sau.'
};

function pathFor(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw problem(400, 'Mã phiếu không hợp lệ.');
  return 'admin/requests/' + id;
}

function fields(value, keys, status = 502) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw problem(status, 'Kiểm tra lại dữ liệu showroom.');
  const result = {};
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) continue;
    const field = value[key];
    if (field != null && typeof field !== 'string' && !Number.isSafeInteger(field)) {
      throw problem(status, 'Kiểm tra lại trường dữ liệu showroom.');
    }
    result[key] = field;
  }
  return result;
}

const receiptFields = ['id','kind','code','status','reply','createdAt','updatedAt','expiresAt'];
const ownerFields = [...receiptFields,'name','contact','message','budget','asking','appointment','photoCount'];

function cleanRow(value, id, receipt = false) {
  const row = fields(value, receipt ? receiptFields : ownerFields);
  if (!uuid.test(row.id) || (id && row.id !== id) || !kinds.includes(row.kind) ||
      !statuses.includes(row.status) || !Number.isSafeInteger(row.updatedAt)) throw invalid();
  if (receipt) return row;
  if (value.hold) row.hold = fields(value.hold, ['state','name','price','currentPrice']);
  if (value.matches) {
    if (!Array.isArray(value.matches)) throw invalid();
    row.matches = value.matches.map(item => fields(item, ['code','unitKey','reason']));
  }
  return row;
}

function submission(body) {
  const input = fields(body, ['requestId','kind','code','name','contact','message','budget','asking','appointment'], 400);
  if (body.consent !== true || !uuid.test(input.requestId) || !kinds.includes(input.kind)) {
    throw problem(400, 'Cần xác nhận liên hệ, loại yêu cầu và mã gửi ban đầu.');
  }
  input.consent = true;
  if (body.photos != null) {
    if (!Array.isArray(body.photos) || body.photos.length > 4 ||
        body.photos.some(p => typeof p !== 'string' || !p.startsWith('data:image/jpeg;base64,'))) {
      throw problem(400, 'Chọn tối đa bốn ảnh JPEG.');
    }
    input.photos = body.photos;
  }
  if (input.kind === 'hold') {
    if (!Object.hasOwn(body,'expectedPrice') || body.expectedPrice === undefined) {
      throw problem(400, 'Kiểm tra giá lúc giữ cây.');
    }
    Object.assign(input, fields(body, ['expectedUnit','expectedPrice'], 400));
  } else if (input.kind === 'alert') {
    if (!Array.isArray(body.expectedTargets) || !body.expectedTargets.length || body.expectedTargets.length > 500) {
      throw problem(400, 'Kiểm tra danh sách cây theo dõi.');
    }
    input.expectedTargets = body.expectedTargets.map(item => fields(item, ['code','unitKey','displayPrice'], 400));
  }
  return input;
}

async function readBounded(response) {
  const limit = 6 * 1024 * 1024;
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) throw invalid();
    parts.push(part);
  }
  return Buffer.concat(parts, size);
}

export function createShowroom({url, token} = {}) {
  if (typeof url !== 'string' || !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}\/?$/.test(url) ||
      Number(url.match(/:(\d+)\/?$/)[1]) > 65535 ||
      typeof token !== 'string' || !/^[\x21-\x7e]{32,256}$/.test(token)) {
    throw problem(503, 'Cần địa chỉ showroom cục bộ và khóa thử hợp lệ.');
  }
  // Pin localhost before fetch to avoid sending owner's data to a DNS target.
  const base = new URL(url.replace('://localhost:', '://127.0.0.1:')).origin + '/api/showroom/';
  async function call(path, method = 'GET', data, photo = false) {
    const headers = {};
    if (path.startsWith('admin/')) headers.Authorization = 'Bearer ' + token;
    if (data) headers['Content-Type'] = 'application/json';
    const body = data ? JSON.stringify(data) : undefined;
    if (body && Buffer.byteLength(body) > 6 * 1024 * 1024) throw problem(413, messages[413]);
    try {
      const response = await fetch(base + path, {
        method, headers, body, redirect:'error', signal:AbortSignal.timeout(10000)
      });
      const mime = response.headers.get('content-type')?.split(';')[0];
      if (!response.ok || mime !== (photo ? 'image/jpeg' : 'application/json')) {
        await response.body?.cancel();
        if (messages[response.status]) throw problem(response.status, messages[response.status]);
        throw invalid();
      }
      const bytes = await readBounded(response);
      if (bytes.includes(token)) throw invalid();
      if (photo) {
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw invalid();
        return bytes;
      }
      return JSON.parse(bytes.toString('utf8'), (_, value) => {
        if (typeof value === 'string' && value.includes(token)) throw invalid();
        return value;
      });
    } catch (error) {
      if (error.status) throw error;
      throw problem(502, 'Chưa nhận được phản hồi từ showroom cục bộ.');
    }
  }

  async function list(input = {}) {
    const params = new URLSearchParams();
    for (const key of ['q','kind','status','code','limit','offset']) {
      if (input[key] != null) params.set(key, input[key]);
    }
    const {items,total,limit,offset} = await call('admin/requests?' + params);
    if (!Array.isArray(items) || items.length > 100 || ![total,limit,offset].every(Number.isSafeInteger)) throw invalid();
    return {items:items.map(row => cleanRow(row)), total, limit, offset};
  }

  async function detail(id) {
    return cleanRow(await call(pathFor(id)), id);
  }

  async function photo(id, index) {
    if (!/^[0-3]$/.test(index) || !['string','number'].includes(typeof index)) throw problem(400, 'Vị trí ảnh không hợp lệ.');
    return call(pathFor(id) + '/photos/' + index, 'GET', undefined, true);
  }

  async function update(id, patch) {
    const change = fields(patch, ['updatedAt','status','reply'], 400);
    if (!Number.isSafeInteger(change.updatedAt) || (change.status === undefined && change.reply === undefined) ||
        (change.status !== undefined && !statuses.includes(change.status)) ||
        (change.reply !== undefined && (typeof change.reply !== 'string' || change.reply.length > 1000))) {
      throw problem(400, 'Tải lại phiếu và kiểm tra phản hồi, tối đa 1.000 ký tự.');
    }
    if (change.reply !== undefined) change.reply = change.reply.trim().normalize('NFC');
    try {
      return cleanRow(await call(pathFor(id), 'PATCH', change), id);
    } catch (error) {
      if (error.status !== 502) throw error;
      // A response may have gone missing after a commit. Do not replay PATCH.
      const row = await detail(id);
      if (row.updatedAt > change.updatedAt && (change.status === undefined || row.status === change.status) &&
          (change.reply === undefined || row.reply === change.reply)) return row;
      throw error;
    }
  }

  async function submit(body) {
    // Caller keeps the same UUID and original JPEGs until acknowledged.
    // The showroom returns the existing receipt on replay, even after restart.
    return cleanRow(await call('requests', 'POST', submission(body)), undefined, true);
  }

  return {list,detail,photo,update,submit};
}
