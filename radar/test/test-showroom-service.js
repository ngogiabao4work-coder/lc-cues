'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { randomUUID, randomBytes } = require('node:crypto');
const sharp = require('sharp');
const { createShowroom } = require('../src/showroom/server');
const { build } = require('../src/web/build');

const prefix = '/api/showroom';
const minute = 60_000;
const day = 1440 * minute;
const token = () => randomBytes(32).toString('base64url');
const sample = (fields = {}) => ({
  kind: 'hunt', code: '001', name: 'Khách thử', contact: 'Demo@example.test',
  message: 'Tìm chuôi PS-05', consent: true, requestId: randomUUID(), ...fields
});
const image = () => sharp({ create: { width: 80, height: 120, channels: 3, background: '#ba9012' } })
  .withMetadata({ orientation: 6 }).jpeg().toBuffer();

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lc-showroom-'));
  const dataDir = path.join(root, 'private');
  const publicDir = path.join(root, 'web-dist');
  const photoRoot = path.join(root, 'images');
  const adminToken = token();
  let time = Date.parse('2026-10-10T04:00:00Z');
  const servers = [];
  t.after(async () => {
    for (const service of servers) await service.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  async function stock(products = ['001', 'K03']) {
    await fs.mkdir(publicDir, { recursive: true });
    const catalog = { products: products.map(code => ({ code, status: 'ban' })), sold: [{ code: '003' }] };
    await fs.writeFile(path.join(publicDir, 'catalog.json'), JSON.stringify(catalog));
  }
  async function start(override = {}) {
    const service = createShowroom({ dataDir, publicDir, adminToken, now: () => time, ...override });
    servers.push(service);
    service.server.listen(0, '127.0.0.1');
    await once(service.server, 'listening');
    const origin = 'http://127.0.0.1:' + service.server.address().port;
    async function api(route, { body, method = body ? 'POST' : 'GET', auth, status = 200, headers = {} } = {}) {
      const res = await fetch(origin + prefix + route, {
        method,
        body: body && JSON.stringify(body),
        headers: {
          ...auth && { authorization: 'Bearer ' + auth },
          ...body && { 'content-type': 'application/json' },
          ...headers
        }
      });
      const result = await res.json();
      assert.ok([status].flat().includes(res.status), route + ' ' + res.status + ' ' + (result.error || ''));
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      if (res.status >= 400) assert.deepEqual(Object.keys(result), ['error']);
      return result;
    }
    const submit = (body, status = 201) => api('/requests', { body, status });
    const admin = (route, options) => api('/admin' + route, { auth: adminToken, ...options });
    const update = (id, body, status) => admin('/requests/' + id, { method: 'PATCH', body, status });
    return { origin, api, submit, admin, update, close: service.close };
  }

  await stock();
  return { dataDir, publicDir, photoRoot, root, adminToken, stock, start,
    advance: ms => { time += ms; }, now: () => time, ...await start() };
}

test('Máy chủ riêng đọc bản dựng LC thật, xem trang cũ, cache và tua video', async t => {
  const { origin, api, photoRoot, root, publicDir, submit } = await fixture(t);
  await fs.mkdir(photoRoot);
  await fs.writeFile(path.join(photoRoot, 'demo.jpg'), await image());
  const compare = 'a'.repeat(32);
  await build({
    dataDir: root, config: { driveRoot: photoRoot },
    rows: ['007', '008', '009', 'K09'].map(code => ({
      id: 'id-' + code, code, name: 'Cây mẫu', specs: { type: 'Chuôi' },
      sold: code === '009', prefs: { hidden: code === 'K09', excluded: [] },
      dir: '.', photos: ['demo.jpg'], price: 4_000_000
    })),
    comparisons: [{ token: compare, items: ['007', '008'].map(code => ({ id: 'id-' + code, code })) }]
  });
  await fs.mkdir(path.join(publicDir, 'v'), { recursive: true });
  await fs.writeFile(path.join(publicDir, 'v/demo.mp4'), 'abcdef');
  for (const route of ['/', '/p/007', '/p/009/', '/assets/fonts/archivo.css', '/assets/og/007.jpg', '/sitemap.xml']) {
    const res = await fetch(origin + route);
    assert.equal(res.status, 200, route);
    assert.ok((await res.arrayBuffer()).byteLength > 0);
  }
  const response = await fetch(origin + '/catalog.json');
  const catalog = await response.json();
  assert.deepEqual(catalog.products.map(p => p.code), ['007', '008']);
  assert.deepEqual(catalog.products[0].photos, catalog.products[1].photos);
  for (const match of (await (await fetch(origin + '/')).text()).matchAll(/<script[^>]* src="(assets\/[^"]+\.js)"/g)) {
    const js = await fetch(origin + '/' + match[1]);
    assert.equal(js.status, 200, match[1]);
    assert.match(js.headers.get('content-type'), /javascript/);
  }
  assert.equal((await fetch(origin + '/catalog.json', { headers: { 'If-None-Match': response.headers.get('etag') } })).status, 304);
  const link = await fetch(origin + '/so-sanh/' + compare + '/');
  assert.equal(link.headers.get('cache-control'), 'private, no-store');
  assert.match(await link.text(), /007/);
  const video = origin + '/v/demo.mp4';
  assert.equal((await fetch(video, { method: 'HEAD' })).headers.get('content-length'), '6');
  const range = await fetch(video, { headers: { range: 'bytes=2-4' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 2-4/6');
  assert.equal(await range.text(), 'cde');
  assert.equal(await (await fetch(video, { headers: { range: 'bytes=-2' } })).text(), 'ef');
  assert.equal((await fetch(video, { headers: { range: 'bytes=10-' } })).status, 416);
  for (const code of ['009', 'K09', '001']) await submit(sample({ kind: 'hold', code }), 409);
  await submit(sample({ kind: 'hold', code: '007' }));
  assert.deepEqual(await api('/status'), { ok: true, held: ['007'] });
  await submit(sample({ kind: 'hold', code: '008' }));
  assert.deepEqual(await api('/status'), { ok: true, held: ['007', '008'] });
});

test('Chỉ lộ trạng thái công khai, gửi lại sau mất mạng và khởi động lại giữ đúng mã', async t => {
  const { api, submit, admin, close, start } = await fixture(t);
  const input = sample({ status: 'completed', internal: 'không lưu' });
  const created = await submit(input);
  assert.equal(created.status, 'new');
  assert.deepEqual(await submit(input, 200), created);
  await submit({ ...input, contact: 'Đổi liên hệ' }, 409);
  const { token: tracking, ...publicRow } = created;
  assert.deepEqual(Object.keys(publicRow).sort(), ['code', 'createdAt', 'expiresAt', 'id', 'kind', 'reply', 'status', 'updatedAt']);
  assert.deepEqual(await api('/track', { auth: tracking }), publicRow);
  await api('/track?token=' + tracking, { status: 401 });
  await api('/track', { auth: token(), status: 404 });
  await api('/admin/requests', { auth: tracking, status: 401 });
  await api('/admin/requests', { status: 401 });
  await api('/admin/stats', { auth: token(), status: 401 });
  const list = await admin('/requests');
  assert.equal(list.total, 1);
  assert.equal(list.items[0].contact, input.contact);
  for (const key of ['token', 'requestId', 'fingerprint', 'internal', 'tokenHash', 'search']) {
    assert.equal(key in list.items[0], false);
  }
  await close();
  const another = await start({ adminToken: token() });
  assert.deepEqual(await another.submit(input, 200), created);
  assert.equal((await another.api('/cancel', { method: 'POST', auth: tracking })).status, 'cancelled');
  assert.equal((await another.api('/cancel', { method: 'POST', auth: tracking })).status, 'cancelled');
  assert.equal((await another.api('/track', { auth: tracking })).status, 'cancelled');
});

test('Hai máy chủ nhận giữ cùng lúc, chờ 30 phút, ẩn và hủy hàng', async t => {
  const { api, submit, start, now, advance, stock, publicDir } = await fixture(t);
  const other = await start();
  const results = await Promise.all([submit, other.submit].map(send =>
    send(sample({ kind: 'hold' }), [201, 409])));
  // Máy chủ có thể xử lý kết nối thứ hai trước, chỉ một lượt được giữ.
  const current = await api('/status');
  assert.deepEqual(current.held, ['001']);
  assert.equal(results.filter(row => row.error).length, 1);
  assert.match(results.find(row => row.error).error, /đã có người giữ/);
  assert.equal(results.find(row => row.id).expiresAt, now() + 30 * minute);
  advance(30 * minute - 1);
  await submit(sample({ kind: 'hold' }), 409);
  advance(1);
  const next = await submit(sample({ kind: 'hold' }));
  assert.equal(next.expiresAt, now() + 30 * minute);
  await fs.writeFile(path.join(publicDir, 'catalog.json'), '{');
  await api('/status', { status: 503 });
  await submit(sample({ kind: 'hold', code: 'K03' }), 503);
  assert.equal((await api('/track', { auth: next.token })).status, 'new');
  await stock(['K03']);
  assert.equal((await api('/track', { auth: next.token })).status, 'expired');
  const active = await submit(sample({ kind: 'hold', code: 'K03' }));
  await api('/cancel', { method: 'POST', auth: active.token });
  assert.deepEqual((await api('/status')).held, []);
  await other.submit(sample({ kind: 'hold', code: 'K03' }));
});

test('Catalog lỗi tạm thời không xóa lượt giữ khi tải lại hoặc gửi lại cùng yêu cầu', async t => {
  const { api, submit, publicDir, stock, start, admin } = await fixture(t);
  const other = await start();
  const request = sample({ kind: 'hold' });
  const [a, b] = await Promise.all([submit(request, [200,201]), other.submit(request, [200,201])]);
  assert.deepEqual(a, b);
  assert.equal((await admin('/requests')).total, 1);
  const pathCatalog = path.join(publicDir, 'catalog.json');
  for (const bad of [
    { products: [{code: '001'}] },
    { products: [{code: '001', status: 'ban'}], sold: [{}] },
    { products: [{code: '001', status: 'ban'}, {code: '001', status: 'ban'}] }
  ]) {
    await fs.writeFile(pathCatalog, JSON.stringify(bad));
    await api('/status', { status: 503 });
    assert.deepEqual(await other.submit(request, 200), a);
  }
  await stock();
  assert.deepEqual(await api('/status'), { ok: true, held: ['001'] });
});

test('Thử lại khi đã gửi xong nhưng mất phản hồi không kéo dài lượt giữ', async t => {
  const { origin, api, admin, submit, advance, now } = await fixture(t);
  const original = sample({ kind: 'hold' });
  const submittedAt = now();
  const response = await fetch(origin + prefix + '/requests', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(original)
  });
  assert.equal(response.status, 201);
  await response.body.cancel();
  advance(25 * minute);
  const retried = await submit(original, 200);
  assert.equal(retried.expiresAt, submittedAt + 30 * minute);
  assert.equal((await api('/track', { auth: retried.token })).id, retried.id);
  advance(5 * minute);
  assert.equal((await submit(original, 200)).status, 'expired');
  assert.equal((await admin('/requests')).total, 1);
  assert.deepEqual((await api('/status')).held, []);
});

test('Xác nhận giữ chỗ, đối chiếu thay đổi đồng thời và chặn trùng khi Kho chưa cập nhật', async t => {
  const { api, admin, submit, update, advance, now, stock } = await fixture(t);
  const input = sample({ kind: 'hold' });
  const { id, token: auth, updatedAt } = await submit(input);
  const reviewing = await update(id, { status: 'reviewing', updatedAt, reply: 'Đang kiểm tra' });
  await update(id, { status: 'confirmed', updatedAt }, 409);
  await update(id, { status: 'shipping' }, 409);
  const confirmed = await update(id, { status: 'confirmed', updatedAt: reviewing.updatedAt });
  assert.equal(confirmed.expiresAt, now() + day);
  await api('/cancel', { method: 'POST', auth, status: 409 });
  advance(40 * minute);
  assert.equal((await update(id, { reply: 'Đã xác nhận' })).expiresAt, confirmed.expiresAt);
  assert.equal((await api('/track', { auth })).reply, 'Đã xác nhận');
  await update(id, { status: 'shipping' });
  advance(2 * day);
  assert.equal((await api('/track', { auth })).status, 'shipping');
  await submit(sample({ kind: 'hold' }), 409);
  await update(id, { status: 'completed' });
  assert.equal((await admin('/requests/' + id)).status, 'completed');
  await submit(sample({ kind: 'hold' }), 409);
  assert.deepEqual((await api('/status')).held, ['001']);
  await stock(['K03']);
  assert.deepEqual((await api('/status')).held, []);
  await stock();
  await submit(sample({ kind: 'hold' }));
});

test('Ảnh ký gửi chỉ có ở API nội bộ, không còn EXIF và được xóa cùng hồ sơ', async t => {
  const { api, origin, adminToken, publicDir, submit, admin, update } = await fixture(t);
  const photo = 'data:image/jpeg;base64,' + (await image()).toString('base64');
  const input = sample({ kind: 'consign', asking: 4_500_000, code: '', photos: [photo] });
  const created = await submit(input);
  const pathApi = '/requests/' + created.id;
  assert.equal((await admin(pathApi)).photoCount, 1);
  await api('/admin' + pathApi + '/photos/0', { auth: created.token, status: 401 });
  const readPhoto = await fetch(origin + prefix + '/admin' + pathApi + '/photos/0',
    { headers: { authorization: 'Bearer ' + adminToken } });
  assert.equal(readPhoto.headers.get('content-type'), 'image/jpeg');
  assert.equal(readPhoto.headers.get('cache-control'), 'private, no-store');
  const img = await sharp(Buffer.from(await readPhoto.arrayBuffer())).metadata();
  assert.equal(img.width, 120);
  assert.equal(img.height, 80);
  assert.equal(img.exif, undefined);
  assert.deepEqual(await fs.readdir(publicDir), ['catalog.json']);
  await admin(pathApi + '/photos/1', { status: 404 });
  await admin(pathApi, { method: 'DELETE', status: 409 });
  await update(created.id, { status: 'cancelled' });
  await admin(pathApi, { method: 'DELETE' });
  await admin(pathApi + '/photos/0', { status: 404 });
  await api('/track', { auth: created.token, status: 404 });
  assert.equal((await admin('/requests')).total, 0);
});

test('Lịch hẹn Việt Nam, bộ lọc tiếng Việt, thống kê nhu cầu và ngừng nhận tin', async t => {
  const { submit, admin, api, update, advance } = await fixture(t);
  const input = sample({ kind: 'visit', appointment: '2026-10-10T12:30' });
  const visit = await submit(input);
  assert.equal((await admin('/requests/' + visit.id)).appointment, '2026-10-10T05:30:00.000Z');
  advance(120 * minute);
  assert.deepEqual(await submit(input, 200), visit);
  await submit({ ...input, requestId: randomUUID() }, 400);
  await submit(sample({ kind: 'visit', appointment: '2026-11-31T12:30' }), 400);
  const tracked = await submit(sample({ kind: 'alert', budget: 4_500_000 }));
  await submit(sample({ kind: 'hunt', budget: 5_000_000, contact: 'demo@example.test' }));
  await submit(sample({ kind: 'hunt', budget: 6_000_000, contact: 'B@example.test' }));
  const trade = await submit(sample({ kind: 'trade', code: 'K03', message: 'Lên đời' }));
  await submit(sample({ kind: 'inquiry', code: 'K03' }));
  const summary = await admin('/stats');
  assert.deepEqual(summary.demand, [{ code: '001', count: 2, minBudget: 4_500_000, maxBudget: 6_000_000 }]);
  assert.equal(summary.active, 6);
  assert.equal(summary.byKind.hunt, 2);
  assert.equal(summary.byStatus.new, 6);
  const page = await admin('/requests?kind=hunt&status=active&code=001&q=chuoi&limit=1&offset=1');
  assert.equal(page.total, 2);
  assert.equal(page.items.length, 1);
  assert.equal((await admin('/requests?q=len%20doi')).items[0].id, trade.id);
  assert.equal((await admin('/requests?q=%25')).total, 0);
  await admin('/requests?limit=101', { status: 400 });
  await admin('/requests?status=notknown', { status: 400 });
  await admin('/requests?offset=-2', { status: 400 });
  await update(tracked.id, { status: 'confirmed' });
  await api('/cancel', { auth: tracked.token, method: 'POST' });
  assert.equal((await admin('/requests?status=cancelled')).total, 1);
  assert.equal((await admin('/stats')).demand[0].minBudget, 5_000_000);
});

test('Từ chối yêu cầu và ảnh không hợp lệ trước khi ghi', async t => {
  const { api, submit, admin, origin } = await fixture(t);
  const invalid = [
    { consent: false }, { consent: 1 }, { requestId: 'invalid' }, { kind: 'payment' },
    { kind: 'hold', code: '' }, { code: '../' }, { contact: '' }, { message: 'a'.repeat(2001) },
    { budget: -1 }, { asking: '100' }, { photos: ['data:image/jpeg;base64,/9j/AAAA'] },
    { photos: ['data:image/svg+xml;base64,AA=='] }, { photos: Array(5).fill('x') }
  ];
  for (const fields of invalid) await submit(sample(fields), 400);
  await api('/requests', { status: 403, headers: { origin: 'https://example.test' }, body: sample() });
  await api('/requests', { status: 415, headers: { 'content-type': 'text/plain' }, body: sample() });
  const broken = await fetch(origin + prefix + '/requests', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
  });
  assert.equal(broken.status, 400);
  const tooLarge = await fetch(origin + prefix + '/requests', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(6 * 1024 * 1024 + 1)
  });
  assert.equal(tooLarge.status, 413);
  assert.match((await tooLarge.json()).error, /quá lớn/);
  assert.equal((await admin('/stats')).total, 0);
});

test('Không công khai thư mục riêng, chặn symlink, giới hạn gửi và thu hồi hồ sơ cũ', async t => {
  const { publicDir, adminToken, origin, dataDir, submit, admin, api, start, close, advance } = await fixture(t);
  assert.throws(() => createShowroom({ publicDir, adminToken, dataDir: publicDir }), /bên ngoài/);
  assert.throws(() => createShowroom({ publicDir, dataDir, adminToken: '' }), /khóa quản trị/);
  await fs.mkdir(path.join(publicDir, 'assets'));
  await fs.writeFile(path.join(dataDir, 'test.json'), 'private');
  await fs.symlink(dataDir, path.join(publicDir, 'assets', 'linked'), 'junction');
  for (const route of ['/.htaccess', '/showroom.sqlite', '/assets/linked/test.json',
    '/assets/%2e%2e%2fprivate/test.json', '/assets/demo.php', '/api/showroom/unknown']) {
    assert.equal((await fetch(origin + route)).status, 404);
  }
  const keep = await submit(sample());
  const cancel = await submit(sample());
  await api('/cancel', { auth: cancel.token, method: 'POST' });
  for (let i = 0; i < 6; i++) await submit(sample());
  await submit(sample(), 429);
  for (let i = 0; i < 11; i++) await submit(sample({ contact: 'Khách ' + i }));
  await submit(sample({ contact: 'Khách mới' }), 429);
  assert.equal((await admin('/stats')).total, 19);
  await close();
  advance(181 * day);
  const service = await start();
  await service.api('/track', { auth: cancel.token, status: 404 });
  assert.equal((await service.api('/track', { auth: keep.token })).status, 'expired');
  await service.close();
  advance(91 * day);
  const fresh = await start();
  assert.equal((await fresh.admin('/requests')).total, 0);
});
