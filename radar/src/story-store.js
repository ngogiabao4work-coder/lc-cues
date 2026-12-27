'use strict';

const { validate } = require('../public/story-model');
const products = require('../public/story-products');
const error = (message, http = 400) => Object.assign(new Error(message), { http });

function ensureTable(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS story_editor (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    version INTEGER NOT NULL,
    content TEXT NOT NULL
  ) STRICT`);
}

function read(sql) {
  ensureTable(sql);
  const row = sql.prepare('SELECT version, content FROM story_editor WHERE id = 1').get();
  if (!row) return { version: 0, draft: null, templates: [] };
  return { version: row.version, ...JSON.parse(row.content) };
}

function save(sql, body) {
  const { version, draft, templates } = body || {};
  if (!Number.isSafeInteger(version) || version < 0) throw error('Phiên bản Story không hợp lệ.');
  if (draft !== null) {
    const product = products.find(item => item.id === draft?.productId);
    if (!product || !validate(draft.doc) || draft.doc.photos.some(photo => photo.index >= product.photos.length)) {
      throw error('Bản nháp Story không hợp lệ.');
    }
  }
  if (!Array.isArray(templates) || templates.length > 24) throw error('Chỉ lưu được tối đa 24 mẫu Story.');
  const content = JSON.stringify({
    draft: draft && { productId: draft.productId, doc: draft.doc },
    templates: templates.map(template => {
      if (typeof template?.name !== 'string' || !template.name.trim() || !validate(template.doc) || template.doc.custom.text) {
        throw error('Kiểm tra tên và bố cục mẫu Story.');
      }
      return { name: template.name.trim(), doc: template.doc };
    }),
  });
  if (Buffer.byteLength(content) > 128 * 1024) throw error('Dữ liệu soạn Story vượt quá 128 KB.', 413);

  ensureTable(sql);
  // So phiên bản ngay khi ghi để hai cửa sổ không thể ghi đè nhau, kể cả lần lưu đầu.
  const result = version === 0
    ? sql.prepare('INSERT INTO story_editor VALUES (1, 1, ?) ON CONFLICT(id) DO NOTHING').run(content)
    : sql.prepare('UPDATE story_editor SET version = version + 1, content = ? WHERE id = 1 AND version = ?').run(content, version);
  if (!result.changes) throw error('Story đã thay đổi ở cửa sổ khác. Hãy tải lại trước khi lưu.', 409);
  return { version: version + 1 };
}

module.exports = { read, save };
