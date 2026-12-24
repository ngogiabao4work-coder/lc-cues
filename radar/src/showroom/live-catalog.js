'use strict';
/* Kho của showroom lấy thẳng từ catalog.json đang chạy trên lccues.com, hỏi lại mỗi phút.
   Mất mạng thì giữ bản đọc được gần nhất. Chưa đọc được lần nào thì dùng bản đi kèm máy chủ. */
const fs = require('node:fs');
const path = require('node:path');
const { catalogReader } = require('./public');

const EVERY = 60_000, LIMIT = 16 * 1024 * 1024;

function liveCatalog({ url, dir, get = fetch }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, 'catalog.json'), read = catalogReader(dir);
  let etag = '', running = null, failed = false;
  async function pull() {
    try {
      const response = await get(url, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: etag ? { 'If-None-Match': etag } : {} });
      if (response.status === 304) { failed = false; return; }
      if (!response.ok) throw Error('HTTP ' + response.status);
      const body = Buffer.from(await response.arrayBuffer());
      const data = body.length <= LIMIT && JSON.parse(body.toString('utf8'));
      if (!Array.isArray(data?.products) || !Array.isArray(data.sold)) throw Error('sai định dạng');
      const same = fs.existsSync(file) && fs.readFileSync(file).equals(body);
      if (!same) {
        fs.writeFileSync(file + '.tmp', body, { mode: 0o600 });
        fs.renameSync(file + '.tmp', file);
      }
      etag = response.headers.get('etag') || '';
      failed = false;
    } catch (error) {
      if (!failed) console.error('Chưa đọc được kho trên web: ' + error.message);
      failed = true;
    }
  }
  const refresh = () => running ||= pull().finally(() => { running = null; });
  const timer = setInterval(refresh, EVERY);
  timer.unref();
  refresh();
  return { read, refresh, stop: () => clearInterval(timer) };
}

module.exports = { liveCatalog };
