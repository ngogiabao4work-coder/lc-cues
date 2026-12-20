'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const dir = path.join(__dirname, '../src/web/template');
const read = file => fs.readFileSync(path.join(dir, file), 'utf8');

test('Web chỉ kèm khung, đọc hai JSON cùng thư mục và đủ bộ phông ngoại tuyến', () => {
  assert.deepEqual(fs.readdirSync(dir).sort(), ['assets','favicon.ico','index.html','lc-showroom.php','site.json']);
  const html = read('index.html');
  for (const file of ['site.json','catalog.json']) assert.ok(html.includes("fetch('" + file + "'"));
  assert.equal(JSON.parse(read('site.json')).font, 'archivo');
  for (const font of ['archivo','barlow','be-vietnam-pro','montserrat','plus-jakarta-sans']) {
    const css = read('assets/fonts/' + font + '.css');
    const sources = [...css.matchAll(/url\(([^)]+)\)/g)];
    assert.equal(sources.length, 6);
    for (const [, file] of sources) assert.ok(fs.statSync(path.join(dir, 'assets/fonts', file)).size);
  }
  assert.ok(fs.statSync(path.join(dir, 'assets/img/logo-41-dark.png')).size);
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new (require('node:vm').Script)(script);
});
