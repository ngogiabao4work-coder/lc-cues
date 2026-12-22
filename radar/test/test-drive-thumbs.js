'use strict';
// Ảnh thu nhỏ Drive: nhỏ hơn ảnh gốc, có bộ nhớ đệm, đổi ảnh là đổi theo, không đọc ra ngoài thư mục gốc.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const { once } = require('node:events');
const sharp = require('sharp');
const tmp = fs.realpathSync(os.tmpdir()), data = fs.mkdtempSync(path.join(tmp, 'lc-thumbs-'));
process.env.LCR_DATA_DIR = path.join(data, 'data');
const { createThumbs } = require('../src/drive-thumbs');
const root = path.join(data, 'drive'), folder = path.join(root, 'Kho', '001 Món & #thử'), media = path.join(data, 'media');
const cache = path.join(process.env.LCR_DATA_DIR, 'thumbs');
const thumbs = createThumbs({ dataDir: process.env.LCR_DATA_DIR, mediaDir: media });
const paint = (file, color, width = 3000, height = 2000) => sharp({ create: { width, height, channels: 3, background: color } })
  .jpeg().withMetadata({ orientation: 6 }).toFile(file);
let server, base;

test.before(async () => {
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(media, '7'), { recursive: true });
  await paint(path.join(folder, 'IMG 1.JPG'), '#b02020');
  fs.writeFileSync(path.join(folder, 'hong.jpg'), 'không phải ảnh');
  fs.writeFileSync(path.join(data, 'ngoai.jpg'), fs.readFileSync(path.join(folder, 'IMG 1.JPG')));
  fs.copyFileSync(path.join(folder, 'IMG 1.JPG'), path.join(media, '7', 'tong-a-1.jpg'));
  server = http.createServer((req, res) => thumbs.handle(req, res, new URL(req.url, 'http://x'), root)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/drive-thumb?';
});
test.after(() => {
  server.close();
  if (path.dirname(data) === tmp) fs.rmSync(data, { recursive: true, force: true });
});
const dir = 'Kho/001 Món & #thử';
const get = (q, headers) => fetch(base + new URLSearchParams(q), { headers });

test('thu nhỏ đúng cỡ, xoay theo máy ảnh, lần sau không làm lại', async () => {
  const before = (await fs.promises.readdir(cache).catch(() => [])).length;
  const all = await Promise.all(Array.from({ length: 6 }, () => get({ w: 320, dir, f: 'IMG 1.JPG' })));
  const body = Buffer.from(await all[0].arrayBuffer()), size = await sharp(body).metadata();
  assert.deepEqual([size.format, size.width, size.height], ['jpeg', 213, 320]);
  assert.equal(all[0].headers.get('cache-control'), 'private, no-cache');
  assert.equal(fs.readdirSync(cache).length, before + 1, 'sáu lượt cùng lúc chỉ ghi một tệp');
  const etag = all[0].headers.get('etag');
  assert.equal((await get({ w: 320, dir, f: 'IMG 1.JPG' }, { 'If-None-Match': etag })).status, 304);
});

test('đường dẫn ghi đúng mốc sửa thì trình duyệt giữ luôn, ảnh đổi thì mốc và ảnh đổi theo', async () => {
  const list = () => thumbs.versions(root, { dir, photos: ['IMG 1.JPG'], heic: 0, state: 'ready' });
  const [v] = (await list()).v;
  const first = await get({ w: 160, dir, f: 'IMG 1.JPG', v });
  assert.match(first.headers.get('cache-control'), /immutable/);
  const file = path.join(folder, 'IMG 1.JPG');
  await paint(file, '#2020b0');
  fs.utimesSync(file, new Date(v + 5000), new Date(v + 5000));
  const next = await get({ w: 160, dir, f: 'IMG 1.JPG', v });
  assert.equal(next.headers.get('cache-control'), 'private, no-cache', 'mốc cũ không được giữ lâu');
  assert.notEqual(next.headers.get('etag'), first.headers.get('etag'));
  const { dominant } = await sharp(Buffer.from(await next.arrayBuffer())).stats();
  assert.ok(dominant.b > dominant.r);
  assert.equal((await list()).v[0], v + 5000);
});

test('không đọc ra ngoài thư mục Drive hoặc thư mục bài, báo rõ ảnh hỏng', async () => {
  for (const q of [{ dir: '..', f: 'ngoai.jpg' }, { dir: 'Kho/../..', f: 'ngoai.jpg' }, { dir, f: '../../../ngoai.jpg' }, { dir, f: 'khong-co.jpg' },
    { dir: '', f: '' }, { job: '../7', f: 'tong-a-1.jpg' }, { job: '7', f: '../../ngoai.jpg' }, { job: '0', f: 'tong-a-1.jpg' }, { job: '', f: 'tong-a-1.jpg' }]) {
    assert.equal((await get(q)).status, 404, JSON.stringify(q));
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync(path.join(data, 'ngoai.jpg'), path.join(folder, 'lien-ket.jpg'));
    assert.equal((await get({ dir, f: 'lien-ket.jpg' })).status, 404);
  }
  assert.equal((await get({ dir, f: 'IMG 1.JPG', w: 5000 })).status, 400);
  const broken = await get({ dir, f: 'hong.jpg' });
  assert.equal(broken.status, 422);
  assert.match(await broken.text(), /hong\.jpg/);
  assert.equal((await get({ job: '7', f: 'tong-a-1.jpg', w: 160 })).status, 200);
});

test('dọn bản thu nhỏ lâu không dùng, giữ bản mới', async () => {
  const names = fs.readdirSync(cache), old = path.join(cache, names[0]), ago = new Date(Date.now() - 31 * 864e5);
  fs.utimesSync(old, ago, ago);
  assert.equal(await thumbs.sweep(), 1);
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.readdirSync(cache).length, names.length - 1);
});
