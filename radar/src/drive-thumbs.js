'use strict';
// Bản thu nhỏ của ảnh Drive và ảnh bài đăng. Đọc ảnh gốc một lần, lần sau lấy từ đĩa hoặc bộ nhớ đệm trình duyệt.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const sharp = require('sharp');
const { drivePhotoFile } = require('./drive');
const { validName } = require('./watermark');
const WIDTHS = [160, 320, 640, 1280], DAY = 864e5;
const version = stat => Math.round(stat.mtimeMs);

function createThumbs({ dataDir, mediaDir = '', limit = 3 }) {
  const dir = path.join(dataDir, 'thumbs'), pending = new Map(), queue = [];
  let busy = 0;
  // Ảnh điện thoại 12 MP rất nặng khi giải mã. Chỉ làm vài ảnh cùng lúc để các việc khác vẫn chạy.
  async function slot(work) {
    if (busy >= limit) await new Promise(resolve => queue.push(resolve));
    else busy++;
    try { return await work(); }
    finally { if (queue.length) queue.shift()(); else busy--; }
  }
  async function build(src, width, out) {
    // Đọc vào bộ nhớ trước: sharp giữ tệp mở sẽ làm Windows không cho đổi tên hoặc chuyển thư mục món.
    const body = await slot(async () => sharp(await fs.promises.readFile(src), { limitInputPixels: 64000000 }).rotate()
      .resize(width, width, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' })
      .toColourspace('srgb').jpeg({ quality: 82 }).toBuffer())
      .catch(() => { throw Object.assign(Error('Ảnh không đọc được: ' + path.basename(src)), { http: 422 }); });
    // Ổ đầy hoặc không ghi được thì vẫn trả ảnh, chỉ là lần sau phải làm lại.
    const tmp = out + '.' + crypto.randomUUID() + '.tmp';
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(tmp, body);
      await fs.promises.rename(tmp, out);
    } catch { await fs.promises.rm(tmp, { force: true }).catch(() => {}); }
    return body;
  }
  async function read(src, width) {
    const stat = await fs.promises.stat(src);
    const key = crypto.createHash('sha1').update([src, stat.size, stat.mtimeMs, width].join('|')).digest('hex');
    const out = path.join(dir, key + '.jpg');
    let body = await fs.promises.readFile(out).catch(() => null);
    if (body) {
      const used = await fs.promises.stat(out).catch(() => null);
      if (used && Date.now() - used.mtimeMs > DAY) await fs.promises.utimes(out, new Date(), new Date()).catch(() => {});
    } else {
      if (!pending.has(key)) pending.set(key, build(src, width, out).finally(() => pending.delete(key)));
      body = await pending.get(key);
    }
    return { key, body, v: version(stat) };
  }
  async function source(root, q) {
    const name = q.get('f') || '', job = q.get('job');
    if (job === null) return drivePhotoFile(root, q.get('dir') || '', name);
    if (!mediaDir || !/^[1-9]\d*$/.test(job) || !validName(name)) return null;
    const file = path.join(mediaDir, job, name);
    return (await fs.promises.stat(file).catch(() => null))?.isFile() ? file : null;
  }
  async function handle(req, res, u, root) {
    const text = (code, message) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(message); };
    const q = u.searchParams, width = Number(q.get('w') || 320);
    if (!WIDTHS.includes(width)) return text(400, 'Cỡ ảnh không hợp lệ');
    const src = await source(root, q);
    if (!src) return text(404, 'Không có');
    let thumb;
    try { thumb = await read(src, width); }
    catch (error) { return text(error.http || 404, error.http ? error.message : 'Không có'); }
    // Đường dẫn ghi đúng mốc sửa của tệp thì không cần hỏi lại. Còn lại hỏi bằng ETag, ảnh đổi là thấy ngay.
    const headers = { ETag: '"' + thumb.key + '"',
      'Cache-Control': q.get('v') === String(thumb.v) ? 'private, max-age=31536000, immutable' : 'private, no-cache' };
    if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, 'Content-Type': 'image/jpeg', 'Content-Length': thumb.body.length });
    res.end(thumb.body);
  }
  /* mốc sửa của từng ảnh, cùng thứ tự với folder.photos */
  async function versions(root, folder) {
    const v = await Promise.all(folder.photos.map(name =>
      fs.promises.stat(path.join(root, ...folder.dir.split('/'), name)).then(version, () => 0)));
    return { ...folder, v };
  }
  async function sweep(days = 30, now = Date.now()) {
    let n = 0;
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      const file = path.join(dir, name), stat = await fs.promises.stat(file).catch(() => null);
      if (!stat || now - stat.mtimeMs < (name.endsWith('.tmp') ? 1 : days) * DAY) continue;
      await fs.promises.unlink(file).then(() => n++, () => {});
    }
    return n;
  }
  return { read, handle, versions, sweep };
}
module.exports = { createThumbs, WIDTHS };
