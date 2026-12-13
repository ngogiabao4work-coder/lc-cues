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

test('lọc lịch hẹn qua nhiều trang, bỏ hồ sơ đã đóng và phân nhóm theo giờ trên máy', async () => {
  const elements = new Map();
  const el = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const now = new Date(2026, 11, 14, 13).getTime();
  class Clock extends Date { static now() { return now; } }
  const before = now - 60 * 60e3, today = now + 60 * 60e3, tomorrow = now + 24 * 60 * 60e3;
  const row = (id, name, nextAt, stage = 'contacted') => ({ id, name, nextAt, stage });
  const past = Array.from({ length: 50 }, (_, i) => row(i + 1, 'Quá hẹn mẫu ' + i, before));
  const rest = [row(51, 'Khách hẹn chiều', today), row(52, 'Khách hẹn mai', tomorrow),
    row(53, 'Hồ sơ đã chốt', today, 'won'), row(54, 'Chưa đặt lịch', 0)];
  const requests = [];
  const api = async url => {
    if (url === '/api/inventory/sync') return { notion: {}, drive: {} };
    const parsed = new URL(url, 'http://localhost');
    assert.equal(parsed.pathname, '/api/sales/leads');
    const offset = Number(parsed.searchParams.get('offset'));
    requests.push(offset);
    return { rows: [...(offset ? rest : past)], more: !offset };
  };
  const window = {};
  vm.runInNewContext(source('sales.js'), {
    document: { getElementById: el, addEventListener() {} }, window, api, Date: Clock, URLSearchParams,
    clearTimeout() {}, setInterval() {}, svgIco: () => '', esc: String,
  });
  window.salesView.open('leads');
  await idle();
  assert.match(el('sl_filters').innerHTML, /Quá hẹn.*Còn hôm nay.*Từ mai/);
  assert.deepEqual(requests.splice(0), [0]);
  for (const [key, visible, excluded] of [
    ['today', 'Khách hẹn chiều', ['Khách hẹn mai', 'Hồ sơ đã chốt', 'Quá hẹn mẫu']],
    ['later', 'Khách hẹn mai', ['Khách hẹn chiều', 'Hồ sơ đã chốt']],
    ['late', 'Quá hẹn mẫu', ['Khách hẹn chiều', 'Chưa đặt lịch']],
  ]) {
    const button = new Element();
    button.dataset.agenda = key;
    await el('sales').emit('click', { target: { closest: () => button } });
    await idle();
    assert.deepEqual(requests.splice(0), [0, 50]);
    assert.ok(el('sl_list').innerHTML.includes(visible));
    for (const name of excluded) assert.ok(!el('sl_list').innerHTML.includes(name));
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

test('các ô Ghi bán trỏ tới thông báo lỗi cùng tên trong HTML', () => {
  const html = source('index.html').split('<dialog class="card pc-sheet" id="sale_record"')[1].split('</dialog>')[0];
  assert.match(html, /id="sr_form" hidden novalidate/);
  for (const key of ['buyer', 'price', 'date', 'facebookLink']) {
    assert.match(html, new RegExp('<input[^>]+name="' + key + '"[^>]+aria-describedby="[^"]*sr_' + key + '_error'));
    assert.match(html, new RegExp('id="sr_' + key + '_error" role="alert" hidden'));
  }
});
