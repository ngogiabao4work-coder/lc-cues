'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { listing } = require('./signals');
const { HttpError } = require('./validation');

const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4'
};
const page = /^\/(?:p\/K?\d{1,9}|so-sanh\/[a-f0-9]{32})$/;
const rootFile = /^\/(?:index\.html|favicon\.ico|catalog\.json|site\.json|robots\.txt|sitemap\.xml)$/;
const asset = /^\/(?:assets|img|v)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css|webp|png|jpe?g|mp4|woff2|ico|json)$/;
const absent = () => new HttpError(404, 'Không có trang này.');

function within(root, child) {
  const relative = path.relative(root, child);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Đọc lại khi Radar thay cả thư mục, kể cả khi số byte không đổi.
// Catalog thiếu hoặc hỏng khác với trường hợp bán hết hàng.
function catalogReader(directory) {
  let root, cache;
  return () => {
    try {
      // Thư mục có thể chỉ xuất hiện sau lần dựng web đầu tiên.
      root ||= fs.realpathSync.native(directory);
      const real = fs.realpathSync.native(path.join(root, 'catalog.json'));
      if (!within(root, real)) return null;
      const info = fs.statSync(real, { bigint: true });
      if (!info.isFile() || info.size > 16 * 1024 * 1024) return null;
      const version = [info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
      if (cache?.version === version) return cache;
      const { products, sold = [] } = JSON.parse(fs.readFileSync(real, 'utf8'));
      if (!Array.isArray(products) || !Array.isArray(sold)) return null;
      // Dữ liệu hỏng tạm thời phải chặn giữ mới, không được hiểu là hàng đã
      // bán rồi hủy các lượt giữ của khách khi máy chủ kiểm tra lại.
      const validCode = code => typeof code === 'string' && /^K?\d{1,9}$/.test(code);
      const seen = new Set();
      const available = new Map();
      const references = new Map();
      for (const p of sold) {
        if (!validCode(p?.code) || seen.has(p.code)) return null;
        seen.add(p.code);
        if (!p.hidden && !p.prefs?.hidden) references.set(p.code, { name:p.name, brand:p.brand, type:p.type });
      }
      for (const p of products) {
        if (!validCode(p?.code) || seen.has(p.code) || !['ban','daban'].includes(p.status)) return null;
        seen.add(p.code);
        if (p.status === 'ban' && !p.sold && !p.hidden && !p.prefs?.hidden) available.set(p.code, listing(p));
      }
      cache = { version, available, references };
      return cache;
    } catch {
      return null;
    }
  };
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

async function servePublic(root, pathname, req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Phương thức không hợp lệ.');
  if (page.test(pathname)) {
    res.writeHead(308, { Location: pathname + '/' });
    return res.end();
  }
  const route = pathname.endsWith('/') ? pathname + 'index.html' : pathname;
  if (!rootFile.test(route) && !asset.test(route) &&
      !(route.endsWith('/index.html') && page.test(route.slice(0, -'/index.html'.length)))) {
    throw absent();
  }
  const file = await fs.promises.realpath(path.join(root, route)).catch(() => '');
  if (!file || !within(root, file)) throw absent();
  const stream = await fs.promises.open(file, 'r').catch(() => null);
  if (!stream) throw absent();
  try {
    const stat = await stream.stat();
    if (!stat.isFile()) throw absent();
    const suffix = path.extname(route);
    const privatePage = route.startsWith('/so-sanh/');
    const immutable = /^\/(?:img|v)\/[a-f0-9]{32,64}-/.test(route);
    res.setHeader('Content-Type', contentTypes[suffix]);
    res.setHeader('Cache-Control', privatePage ? 'private, no-store' :
      immutable ? 'public, max-age=2592000, immutable' : 'no-cache');
    if (privatePage) res.setHeader('Referrer-Policy', 'no-referrer');
    if (!privatePage) {
      const etag = '"' + [stat.ino, stat.size, stat.mtimeMs].join('-') + '"';
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304);
        return res.end();
      }
    }

    let range;
    if (suffix === '.mp4') {
      res.setHeader('Accept-Ranges', 'bytes');
      if (req.headers.range) {
        range = byteRange(req.headers.range, stat.size);
        if (!range) {
          res.writeHead(416, { 'Content-Range': 'bytes */' + stat.size });
          return res.end();
        }
        res.setHeader('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + stat.size);
      }
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Length': range ? range.end - range.start + 1 : stat.size
    });
    if (req.method === 'HEAD') return res.end();
    await pipeline(stream.createReadStream(range), res);
  } finally {
    await stream.close();
  }
}

module.exports = { within, catalogReader, servePublic };
