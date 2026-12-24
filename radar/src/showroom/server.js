'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { isIP } = require('node:net');
const { timingSafeEqual } = require('node:crypto');
const { HttpError, requestFields, preparePhotos, changes, filters } = require('./validation');
const { RequestStore } = require('./store');
const { catalogReader, servePublic, within } = require('./public');
const { liveCatalog } = require('./live-catalog');

const prefix = '/api/showroom';
const unauthenticated = () => new HttpError(401, 'Mã truy cập không hợp lệ.');
const notFound = () => new HttpError(404, 'Không tìm thấy chức năng này.');
const busy = () => new HttpError(429, 'Đang có nhiều yêu cầu. Hãy thử lại sau ít phút.');

function json(res, data, status = 200) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

async function readJson(req, maxBytes) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '') || req.headers['content-encoding']) {
    throw new HttpError(415, 'Cần gửi dữ liệu dạng JSON.');
  }
  const oversized = new HttpError(413, 'Nội dung quá lớn. Hãy chọn ít ảnh hơn.');
  // Đọc bỏ phần vượt nhẹ trước khi trả 413. Đóng socket ngay khi trình duyệt
  // còn tải ảnh lên có thể làm mất phản hồi và hiện lỗi mạng trên Windows.
  const length = Number(req.headers['content-length'] || 0);
  const drainLimit = maxBytes + 1024 * 1024;
  if (length > drainLimit) throw oversized;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > drainLimit) throw oversized;
    if (length <= maxBytes && size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw oversized;
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Báo cùng một lỗi cho nội dung và bảng mã không hợp lệ. */ }
  throw new HttpError(400, 'Không đọc được nội dung gửi đến.');
}

function requestIp(req, trustProxy) {
  const peer = req.socket.remoteAddress;
  if (trustProxy && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)) {
    const client = req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    if (isIP(client)) return client;
  }
  return peer;
}

function rateLimit(now) {
  const windows = new Map();
  return (key, limit, duration = 60_000) => {
    const at = now();
    let current = windows.get(key);
    if (!current || current.until <= at) {
      if (windows.size >= 4096) {
        for (const [id, value] of windows) if (value.until <= at) windows.delete(id);
        if (windows.size >= 4096) throw busy();
      }
      current = { count: 0, until: at + duration };
      windows.set(key, current);
    }
    if (++current.count > limit) throw busy();
  };
}

async function admin(req, res, route, query, store) {
  if (route === '/admin/requests' && req.method === 'GET') {
    const input = filters(query);
    return json(res, store.transaction(() => store.list(input)));
  }
  if (route === '/admin/catalog' && req.method === 'GET') {
    const available = store.catalog()?.available;
    if (!available) throw new HttpError(503, 'Kho đang cập nhật. Thử lại sau ít phút.');
    return json(res, {
      products: Array.from(available.values(), ({code,name,unitKey,displayPrice}) =>
        ({code,name,unitKey,displayPrice}))
    });
  }
  if (route === '/admin/stats' && req.method === 'GET') {
    return json(res, store.transaction((at, available) => store.stats(available)));
  }
  const match = /^\/admin\/requests\/([a-f0-9-]{36})(?:\/photos\/([0-3]))?$/.exec(route);
  if (!match) throw notFound();
  const [, id, index] = match;
  if (index !== undefined) {
    if (req.method !== 'GET') throw notFound();
    const bytes = store.photo(id, Number(index));
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length });
    return res.end(bytes);
  }
  if (req.method === 'GET') return json(res, store.detail(id));
  if (req.method === 'DELETE') return json(res, store.remove(id));
  if (req.method === 'PATCH') {
    const input = changes(await readJson(req, 16 * 1024));
    return json(res, store.update(id, input));
  }
  throw notFound();
}

function api(store, adminToken, now, trustProxy) {
  const secret = Buffer.from(adminToken);
  const limit = rateLimit(now);
  let pending = 0;
  return async (req, res, url) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    if (origin && origin !== 'https://' + req.headers.host && origin !== 'http://' + req.headers.host) {
      throw new HttpError(403, 'Hãy gửi yêu cầu từ website LC Cues.');
    }
    const route = url.pathname.slice(prefix.length);
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1] || '';
    const ip = requestIp(req, trustProxy);
    // Web lccues.com chuyển hộ yêu cầu của khách và gửi kèm địa chỉ của họ. Ai cũng ghi được dòng này
    // nên vẫn giữ thêm một mức chung cho nơi chuyển.
    const visitor = req.headers['x-lc-visitor'], relayed = !!isIP(visitor), client = relayed ? ip + '>' + visitor : ip;
    if (route.startsWith('/admin/')) {
      const provided = Buffer.from(token);
      if (provided.length !== secret.length || !timingSafeEqual(secret, provided)) {
        limit('auth:' + ip, 30);
        throw unauthenticated();
      }
      return admin(req, res, route, url.searchParams, store);
    }
    if (relayed) limit('relay:' + ip, 1800);
    limit('public:' + client, 180);
    if (route === '/status' && req.method === 'GET') return json(res, store.status());
    if (route === '/requests' && req.method === 'POST') {
      if (relayed) limit('relay-send:' + ip, 200, 600_000);
      limit('send:' + client, 20, 600_000);
      if (pending >= 8) throw busy();
      pending++;
      try {
        const body = await readJson(req, 6 * 1024 * 1024);
        if (body.kind === 'visit' || body.kind === 'hold' || body.appointment) {
          throw new HttpError(410, 'LC Cues đã ngừng nhận lịch hẹn và giữ cây trên web. Bạn có thể nhắn Long trực tiếp.');
        }
        const fields = requestFields(body);
        const photos = await preparePhotos(body.photos ?? []);
        const result = store.create(body.requestId.toLowerCase(), fields, photos, body.photos ?? []);
        return json(res, result.body, result.created ? 201 : 200);
      } finally {
        pending--;
      }
    }
    if ((route === '/track' && req.method === 'GET') || (route === '/cancel' && req.method === 'POST')) {
      if (!/^[\w-]{43}$/.test(token)) throw unauthenticated();
      return json(res, store.track(token, route === '/cancel'));
    }
    throw notFound();
  };
}

function createShowroom({ dataDir, publicDir, adminToken, now = Date.now, trustProxy = false, catalogUrl = '', get }) {
  if (typeof adminToken !== 'string' || !/^[\x21-\x7e]{32,256}$/.test(adminToken)) {
    throw new Error('Cần khóa quản trị ngẫu nhiên từ 32 đến 256 ký tự.');
  }
  // Dùng cùng cách phân giải với fs.promises.realpath khi Windows trả tên ngắn 8.3.
  const root = fs.realpathSync.native(publicDir);
  if (!fs.statSync(root).isDirectory()) throw new Error('Đường dẫn web không hợp lệ.');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const privateDir = fs.realpathSync.native(dataDir);
  if (within(root, privateDir)) throw new Error('Hãy đặt dữ liệu khách bên ngoài thư mục web.');
  const live = catalogUrl ? liveCatalog({ url: catalogUrl, dir: path.join(privateDir, 'live-catalog'), get }) : null;
  const local = catalogReader(root);
  const store = new RequestStore(privateDir, live ? () => live.read() || local() : local, now);
  const handleApi = api(store, adminToken, now, trustProxy);
  const server = http.createServer({ requestTimeout: 45_000, headersTimeout: 15_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) throw notFound();
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith(prefix + '/')) await handleApi(req, res, url);
      else await servePublic(root, url.pathname, req, res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (!req.complete) {
        res.setHeader('Connection', 'close');
        req.resume();
      }
      const known = error instanceof HttpError;
      if (error.status === 429) res.setHeader('Retry-After', '600');
      json(res, { error: known ? error.message : 'Chưa xử lý được. Hãy thử lại sau.' }, known ? error.status : 500);
    }
  });
  // Ghi nhận giá cả khi không có khách đang xem trang.
  const observe = setInterval(() => {
    try { store.observeCatalog(); } catch { console.error('Chưa đọc được giá công khai của showroom.'); }
  }, 60_000);
  observe.unref();
  const cleanup = setInterval(() => {
    try { store.cleanup(); } catch { console.error('Chưa dọn được yêu cầu cũ của showroom.'); }
  }, 3_600_000);
  cleanup.unref();
  server.once('close', () => {
    live?.stop();
    clearInterval(cleanup);
    clearInterval(observe);
    store.close();
  });
  let closing;
  function close() {
    if (!closing) closing = new Promise(resolve => server.close(() => resolve()));
    return closing;
  }
  return { server, close, live };
}

if (require.main === module) {
  const env = process.env;
  const port = Number(env.LC_SHOWROOM_PORT || env.PORT || 8787);
  const data = path.join(__dirname, '../../data');
  const { server, close } = createShowroom({
    dataDir: env.LC_SHOWROOM_DATA_DIR || path.join(data, 'showroom'),
    publicDir: env.LC_SHOWROOM_PUBLIC_DIR || path.join(data, 'web-dist'),
    adminToken: env.LC_SHOWROOM_ADMIN_TOKEN,
    trustProxy: env.LC_SHOWROOM_TRUST_PROXY === '1',
    // Đọc kho từ chính web đang chạy, không dùng bản sao cũ trên máy chủ. Đặt rỗng để tắt.
    catalogUrl: env.LC_SHOWROOM_CATALOG_URL ?? 'https://lccues.com/catalog.json'
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('LC Cues đang chạy tại http://127.0.0.1:' + server.address().port + '/');
  });
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

module.exports = { createShowroom };
