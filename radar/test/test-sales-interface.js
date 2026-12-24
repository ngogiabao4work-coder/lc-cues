'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = file => readFileSync(require.resolve('../public/' + file), 'utf8');
const idle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor() {
    this.listeners = {};
    this.attrs = {};
    this.dataset = {};
    this.textContent = this.innerHTML = '';
    this.hidden = true;
    this.classList = { contains() { return true; } };
  }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  emit(type, event) { return this.listeners[type]?.(event); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  contains() { return false; }
  replaceChildren() { this.innerHTML = ''; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  hasAttribute(key) { return Object.hasOwn(this.attrs, key); }
  focus() { this.focused = true; }
  showModal() { this.open = true; }
}

test('bỏ các đường dẫn riêng của trang Khách hàng và giữ Ghi bán', () => {
  const html = source('index.html');
  assert.doesNotMatch(html,/data-t="sales"|id="sales"|data-sales-source|sales\.(css|js)|Theo dõi khách/);
  const server = readFileSync(require.resolve('../server.js'),'utf8');
  assert.doesNotMatch(server,/\/api\/sales\/(inbox|options|capture|leads?|close|cancel)'/);
  for (const path of ['record','record/retry','check','check/refresh','check/skip','order-sync','undo-notion','notion-retry']) {
    assert.ok(server.includes('/api/sales/' + path + "'"));
  }
});

test('Ghi bán báo lỗi theo từng ô và không gửi đơn sai', async () => {
  const form = new Element(), dialog = new Element(), elements = new Map([['sr_form', form], ['sale_record', dialog]]);
  const el = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const fields = Object.fromEntries(['buyer', 'price', 'date', 'facebookLink', 'note'].map(name =>
    [name, Object.assign(new Element(), { name, value: '' })]));
  form.elements = fields;
  form.reset = () => Object.values(fields).forEach(field => { field.value = ''; field.focused = false; });
  form.querySelector = () => new Element();
  const saleInput = require('../public/sale-input');
  const facebookLink = 'https://www.facebook.com/profile.php?id=123456789';
  const preview = { buyer: '', price: '950k', date: '', facebookLink, deposit: 1000000, leadId: 7, itemId: 'demo' };
  const posts = [];
  const window = {};
  vm.runInNewContext(source('sale-record.js'), {
    document: { getElementById: el }, window, saleInput, URLSearchParams, crypto: { randomUUID: () => 'fake' },
    ButtonUI: { busy() {} },
    FormData: function () { return Object.entries(fields).map(([name, field]) => [name, field.value]); },
    api: async (url, method, body) => {
      if (method === 'GET') return preview;
      assert.equal(url, '/api/sales/record');
      posts.push(body);
      throw new Error('Giá chốt không hợp lệ');
    }
  });
  await window.saleRecord.open('demo', { leadId: 7 });
  assert.equal(fields.buyer.focused, true);
  assert.equal(el('sr_price_error').hidden, false);
  assert.match(el('sr_price_error').textContent, /đã cọc/);
  fields.facebookLink.value = 'https://www.facebook.com/profile.php?id=987654321';
  form.emit('input', { target: fields.facebookLink });
  assert.match(el('sr_facebookLink_error').textContent, /khác tài khoản/);
  await form.emit('submit', { preventDefault() {} });
  assert.equal(posts.length, 0);
  for (const field of [fields.buyer, fields.price, fields.date, fields.facebookLink]) {
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    assert.equal(el('sr_' + field.name + '_error').hidden, false);
  }

  Object.assign(fields.buyer, { value: 'Khách mẫu' });
  Object.assign(fields.price, { value: '1m8' });
  Object.assign(fields.date, { value: '2026-12-10' });
  Object.assign(fields.facebookLink, { value: facebookLink });
  for (const field of Object.values(fields)) form.emit('change', { target: field });
  assert.equal(el('sr_price_error').hidden, true);
  assert.equal(el('sr_price_hint').textContent, '1m8');
  await form.emit('submit', { preventDefault() {} });
  assert.equal(posts.length, 1);
  assert.equal(el('sr_price_error').textContent, 'Giá chốt không hợp lệ');
  assert.equal(fields.price.focused, true);
  assert.equal(el('sr_save').disabled, false);
});

test('đơn của dòng nhiều cây báo số còn lại, đơn một cây báo ngừng đăng', () => {
  const texts = left => {
    const strong = [], rows = new Map(), window = {};
    const box = { firstElementChild:true, querySelector:key => {
      if (!rows.has(key)) {
        const parts = { strong:new Element(), small:new Element() };
        strong.push(parts);
        rows.set(key, Object.assign(new Element(), { querySelector:name => parts[name] }));
      }
      return rows.get(key);
    } };
    vm.runInNewContext(source('sale-record.js'), { document:{ getElementById:() => {
      const el = new Element();
      el.elements = {};
      return el;
    } }, window, saleInput:require('../public/sale-input') });
    window.saleRecord.paintSteps(box, { unified:true, notionState:'queued', driveState:'skipped', left });
    return strong.map(p => p.small.textContent);
  };
  const many = texts(2), last = texts(undefined);
  assert.match(many[0], /Còn 2 cây, bài vẫn đăng/);
  assert.match(many[2], /Ảnh giữ ở dòng gốc/);
  assert.match(last[0], /Đã ngừng đăng món/);
  assert.match(last[2], /không có thư mục ảnh/);
});

test('các ô Ghi bán trỏ tới thông báo lỗi cùng tên trong HTML', () => {
  const html = source('index.html').split('<dialog class="card pc-sheet" id="sale_record"')[1].split('</dialog>')[0];
  assert.match(html, /id="sr_form" hidden novalidate/);
  for (const key of ['buyer', 'price', 'date', 'facebookLink']) {
    assert.match(html, new RegExp('<input[^>]+name="' + key + '"[^>]+aria-describedby="[^"]*sr_' + key + '_error'));
    assert.match(html, new RegExp('id="sr_' + key + '_error" role="alert" hidden'));
  }
});
