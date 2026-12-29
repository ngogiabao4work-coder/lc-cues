'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '../src/web/template');
const read = file => fs.readFileSync(path.join(dir, file), 'utf8');

test('Nhận diện A, B, D đổi lúc 0 giờ Việt Nam, xoay đều qua tháng và năm nhuận', () => {
  const root = {dataset:{}};
  const listeners = {};
  const listen = (name, callback) => { listeners[name] = callback; };
  let now = Date.parse('2026-12-29T23:59:59.999+07:00');
  let wake, delay;
  require('node:vm').runInNewContext(read('assets/identity.js'), {
    Date:{UTC:Date.UTC, now:() => now}, location:{pathname:'/'},
    document:{documentElement:root, addEventListener:listen}, window:{addEventListener:listen},
    setTimeout(callback, ms) { wake = callback; delay = ms; }, clearTimeout() {}
  });
  assert.equal(root.dataset.identity, 'a');
  assert.equal(delay, 1);
  now++;
  wake();
  assert.equal(root.dataset.identity, 'b');
  assert.equal(delay, 86400000);
  now = Date.parse('2027-01-01T00:00:00+07:00');
  listeners.visibilitychange();
  assert.equal(root.dataset.identity, 'a');
  const counts = {};
  for (let i = 0; i < 365 + 366; i++) {
    const month = new Date(now + 7 * 3600000).toISOString().slice(0,7);
    const id = root.dataset.identity;
    assert.equal(id, 'abd'[i % 3]);
    counts[month] ??= {a:0,b:0,d:0};
    counts[month][id]++;
    now += delay;
    wake();
  }
  assert.equal(Object.keys(counts).length,24);
  for (const month of Object.values(counts)) {
    const totals = Object.values(month);
    assert.ok(Math.min(...totals) >= 9 && Math.max(...totals) <= 11);
    assert.ok(Math.max(...totals) - Math.min(...totals) <= 1);
  }
});

test('Web chỉ kèm khung, đọc hai JSON cùng thư mục và đủ bộ phông ngoại tuyến', () => {
  assert.deepEqual(fs.readdirSync(dir).sort(), ['404.html','assets','favicon.ico','index.html','lc-showroom.php','site.json']);
  const html = read('index.html');
  for (const file of ['site.json','catalog.json']) assert.ok(html.includes("fetch('" + file + "'"));
  const defaultFont = JSON.parse(read('site.json')).font;
  assert.equal(defaultFont, 'be-vietnam-pro');
  assert.ok(html.includes('href="assets/fonts/' + defaultFont + '.css"'));
  for (const font of ['archivo','barlow','be-vietnam-pro','montserrat','plus-jakarta-sans']) {
    const css = read('assets/fonts/' + font + '.css');
    const sources = [...css.matchAll(/url\(([^)]+)\)/g)];
    assert.equal(sources.length, 6);
    for (const [, file] of sources) assert.ok(fs.statSync(path.join(dir, 'assets/fonts', file)).size);
  }
  assert.ok(fs.statSync(path.join(dir, 'assets/img/logo-41-dark.png')).size);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('node:vm').Script)(script);
});

test('Radar và trang chủ có đủ tệp phông biến thiên, kể cả bộ dấu tiếng Việt', () => {
  const radar = path.join(__dirname, '../public');
  const bundles = [
    [fs.readFileSync(path.join(radar, 'index.html'), 'utf8'), radar, '/fonts/inter-', 'normal'],
    [read('assets/showroom.css'), path.join(dir, 'assets'), 'fonts/playfair-display/playfair-display-', 'italic'],
  ];
  for (const [css, root, prefix, style] of bundles) {
    for (const subset of ['latin', 'latin-ext', 'vietnamese']) {
      const file = prefix + subset + '-wght-' + style + '.woff2';
      assert.ok(css.includes('url(' + file + ')'), file);
      const bytes = fs.readFileSync(path.join(root, file));
      assert.equal(bytes.toString('ascii', 0, 4), 'wOF2', file);
      assert.equal(bytes.readUInt32BE(8), bytes.length, file);
    }
  }
});
