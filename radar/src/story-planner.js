'use strict';

const day = require('./story-day');
const catalog = require('./story-catalog');
const samples = require('../public/story-products');

// Các mã minh họa dùng lại ảnh mẫu, có giá độc lập để thử đổi giá một món.
function demo(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS story_demo_prices (id TEXT PRIMARY KEY, price INTEGER NOT NULL) STRICT');
  const prices = new Map(sql.prepare('SELECT * FROM story_demo_prices').all().map(row => [row.id, row.price]));
  const products = Array.from({ length: 16 }, (_, i) => {
    const item = samples[(i + Math.floor(i / 2)) % 2];
    const code = 'M' + String(i + 1).padStart(2, '0');
    const photos = item.photos.slice();
    const shift = Math.floor(i / 2) % photos.length;
    photos.push(...photos.splice(0, shift));
    const id = 'demo-' + code;
    return { ...item, id, code, photos, price: prices.get(id) ?? item.price + Math.floor(i / 2) * 200000 };
  });
  return {products, issues:[]};
}

function planner(db, inventory, dataDir) {
  const stock = () => catalog.read(db, inventory.status(), dataDir);
  async function schedule(url, body) {
    const source = url.searchParams.get('source');
    if (!['demo', 'stock'].includes(source) || (body?.priceChange && source !== 'demo')) {
      throw Object.assign(new Error('Nguồn Story không hợp lệ.'), {http:400});
    }
    const sql = db.db;
    const { products, issues } = source === 'stock'
      ? await stock() : demo(sql);
    let state;
    if (body?.priceChange) {
      const { id, price } = body.priceChange;
      const item = products.find(p => p.id === id);
      if (!item || !Number.isSafeInteger(price) || price < 1 || price > 9999999999) {
        throw Object.assign(new Error('Kiểm tra lại giá mẫu.'), {http:400});
      }
      const current = day.read(sql, source, products);
      if (['day','version','revision'].some(key => current[key] !== body[key])) {
        throw Object.assign(new Error('Lịch đã đổi. Tải lại trước khi sửa giá mẫu.'), {http:409});
      }
      sql.prepare('INSERT OR REPLACE INTO story_demo_prices VALUES (?, ?)').run(id, price);
      item.price = price;
      state = day.read(sql, source, products);
    } else {
      state = body === undefined ? day.read(sql, source, products) : day.save(sql, source, products, body);
    }
    return { ...state, products, issues };
  }

  return {
    schedule,
    routes: {
      'GET /api/post/story/catalog': stock,
      'GET /api/post/story/trends': () => require('./story-trends').read(),
      'GET /api/post/story/day': (_, url) => schedule(url),
      'POST /api/post/story/day': (body, url) => schedule(url, body),
    },
    photo: params => catalog.photo(db, params, inventory.status(), dataDir),
  };
}
module.exports = planner;
