'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { read, save } = require('../src/story-store');
const { create } = require('../public/story-model');

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const draft = { productId: 'ebony', doc: create('price', 4) };
  const template = { name: 'Ảnh ghép', doc: create('collage', 4) };
  return { sql, draft, template };
}

test('Story lưu nháp và mẫu, chỉ giữ trường phục vụ soạn ảnh', t => {
  const { sql, draft, template } = fixture(t);
  assert.deepEqual(read(sql), { version: 0, draft: null, templates: [] });
  draft.doc.custom.text = 'Xem chi tiết';
  const first = save(sql, {
    version: 0,
    draft: { ...draft, price: 1000000, photos: ['/demo.webp'] },
    templates: [{ ...template, productId: 'ebony' }],
  });
  assert.deepEqual(first, { version: 1 });
  assert.deepEqual(read(sql), { version: 1, draft, templates: [template] });
  save(sql, { version: 1, draft: null, templates: [template] });
  assert.deepEqual(read(sql), { version: 2, draft: null, templates: [template] });
});

test('Hai cửa sổ Story lưu lần đầu hoặc sửa cùng bản, chỉ cửa sổ đầu ghi thành công', t => {
  const { sql, draft } = fixture(t);
  const other = { draft: null, templates: [] };
  assert.throws(() => save(sql, { version: 1, ...other }), { http: 409 });
  for (const version of [0, 1]) {
    save(sql, { version, draft, templates: [] });
    assert.throws(() => save(sql, { version, ...other }), { http: 409 });
    assert.deepEqual(read(sql), { version: version + 1, draft, templates: [] });
  }
});

test('Story từ chối dữ liệu hỏng, chữ riêng của tin trong mẫu và giới hạn theo byte UTF-8', t => {
  const { sql, draft, template } = fixture(t);
  const saved = { version: 1, draft, templates: Array(24).fill(template) };
  save(sql, { ...saved, version: 0 });
  const annotated = structuredClone(template);
  annotated.doc.custom.text = 'Chi tiết của riêng món này';
  const duplicate = structuredClone(template);
  duplicate.doc.photos[1].index = duplicate.doc.photos[0].index;
  for (const invalid of [
    { version: '1' }, { version: -1 }, { draft: { ...draft, productId: 'other' } },
    { draft: { productId: 'maple', doc: create('collage', 4) } },
    { draft: { ...draft, doc: {} } }, { templates: [null] }, { templates: [annotated] }, { templates: [duplicate] },
    { templates: [{ ...template, name: '  ' }] }, { templates: Array(25).fill(template) },
  ]) {
    assert.throws(() => save(sql, { ...saved, ...invalid }), { http: 400 });
  }
  const large = { ...template, name: 'ộ'.repeat(45000) };
  assert.throws(() => save(sql, { ...saved, templates: [large] }), { http: 413 });
  assert.deepEqual(read(sql), saved);
});
