import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { recommend } from '../src/fit.js';
import { createPocket } from '../src/http.js';
import { today } from '../src/store.js';

const products = Array.from({ length: 200 }, (_, index) => {
  const code = String(index + 1).padStart(3, '0');
  const type = ['Chuôi', 'Ngọn', 'Nguyên bộ', 'Bao', 'Ngọn'][index % 5];
  return {
    code, type, name: type + ' mẫu ' + code, status: 'ban',
    joint: ['Radial', 'Uni-Loc', 'Radial', ''][index % 4],
    material: index % 3 ? 'Gỗ' : 'Carbon',
    condition: (90 + index % 10) + '%',
    displayPrice: (type === 'Nguyên bộ' ? 4_500_000 : 1_500_000) + (index % 15) * 175_000,
  };
});

const stats = [];
async function measure(label, count, operation) {
  const samples = [];
  for (let i = 0; i < count + 10; i++) {
    const start = performance.now();
    await operation(i);
    if (i >= 10) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const ms = percentile => samples[Math.ceil(count * percentile) - 1].toFixed(2);
  stats.push({ 'Tác vụ': label, 'Lượt': count, 'p50 (ms)': ms(0.50), 'p95 (ms)': ms(0.95) });
}

for (const size of [20, 200]) {
  const stock = products.slice(0, size);
  const criteria = { type: 'set', combine: true, budget: 6_000_000 };
  await measure('Gợi ý ghép cơ, ' + size + ' món', 100, () => {
    const { results } = recommend(stock, criteria);
    assert.ok(results.some(item => item.codes.length === 2));
  });
}

const catalog = { asOf: Date.now(), products: products.slice(0, 20) };
const app = createPocket({ file: ':memory:', catalog, demo: true });
try {
  const { base, entry } = await app.listen();
  const login = await fetch(base + '/api/login', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: entry.split('/').at(-1) }),
    redirect: 'error',
  });
  assert.equal(login.status, 200);
  await login.json();
  const cookie = login.headers.get('set-cookie').split(';')[0];
  async function request(path, data) {
    const response = await fetch(base + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      redirect: 'error',
    });
    assert.equal(response.status, 200);
    return response.json();
  }

  // Include the ten write warmups in the final population of 500 leads.
  const day = today();
  await measure('Ghi nhanh qua HTTP', 490, async i => {
    const row = await request('quick', {
      key: 'bench_pocket_note_' + i, name: 'Khách mẫu ' + i,
      model: catalog.products[i % 20].name, note: 'Cần ảnh cận cảnh ren trước khi quyết định.',
      region: 'Bình Thạnh', max: 6_000_000, remind: i % 3 ? '' : day,
    });
    assert.equal(row.id, i + 1);
  });

  const seen = new Set();
  for (let offset = 0; offset < 500; offset += 50) {
    const page = await request('inbox?offset=' + offset);
    assert.equal(page.rows.length, 50);
    assert.equal(page.more, offset < 450);
    for (const row of page.rows) seen.add(row.id);
  }
  assert.equal(seen.size, 500);
  await measure('Đọc 50 phiếu đầu', 100, () => request('inbox'));
  await measure('Đọc 50 phiếu cuối', 100, () => request('inbox?offset=450'));
  await measure('Mở chi tiết một phiếu', 100, i => request('lead/' + (1 + i * 3)));
} finally {
  await app.close();
}

console.log('Node ' + process.version + ' · SQLite trong bộ nhớ · HTTP nội bộ tuần tự · 500 phiếu mẫu, 10 trang');
console.log('Bỏ 10 lượt đầu mỗi tác vụ. Đo đến khi đọc xong JSON, chưa bao gồm ảnh và hiển thị.');
console.table(stats);
