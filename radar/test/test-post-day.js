'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const PostDay = require('../public/post-day');

const NOW = new Date(2026, 11, 22, 12, 0).getTime(), MIN = 60e3;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const state = e => ({ cls: { cho: '', dang: 'run', xong: 'done', bo: 'miss', lo: 'miss', dung: 'miss', loi: 'miss', chan: 'miss', xoa: 'gone' }[e.run?.status || e.status], txt: '' });
const ctx = over => ({
  now: NOW, day: '2026-12-22', today: true, on: true, paused: {}, open: new Set(), all: true, height: 22,
  accs: [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }], esc, ico: n => `[${n}]`,
  time: t => new Date(t).toTimeString().slice(0, 5), name: id => ({ ba: 'Bá Long', gb: 'Gia Bảo' }[id] || id),
  color: () => '', describe: e => e.key, state, live: () => null, ...over
});
let serial = 0;
const ev = (minute, status, over = {}) => ({ key: 'p' + ++serial, type: 'phien', acc: 'ba', status, start: NOW + minute * MIN, end: NOW + (minute + 30) * MIN,
  n: 5, done: status === 'xong' ? 5 : 0, titles: ['Ngọn Revo', 'Chuôi Peri', 'Bao Mezz'], itemCount: 3, postKinds: ['le'], run: null, ...over });
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('ngày: gộp phiên bị bỏ kèm lý do, đánh dấu phiên kế tiếp, có tên món và số nhóm', () => {
  const html = PostDay.html([
    ev(-300, 'bo', { msg: 'Quá giờ' }), ev(-240, 'bo', { msg: 'Quá giờ' }), ev(-120, 'xong'), ev(30, 'cho'), ev(90, 'cho')
  ], ctx());
  assert.match(text(html), /2 phiên bị bỏ Lỡ giờ/);
  assert.match(text(html), /Đã gửi 5\/25 nhóm/);
  assert.match(text(html), /Xong 5 nhóm/);
  assert.match(text(html), /Ngọn Revo, Chuôi Peri \+1 Kế tiếp, còn 30 phút/);
  assert.equal(html.match(/ next"/g).length, 1);
  assert.match(text(html), /Gia Bảo Chưa có phiên nào/);
  assert.doesNotMatch(html, /<details[^>]* open/);
});

test('ngày: phiên 0 nhóm không được ghi là kế tiếp, nói rõ chưa có nhóm', () => {
  const html = PostDay.html([ev(30, 'cho', { n: 0, titles: ['Bài thiếu nhóm'] }), ev(90, 'cho', { titles: ['Bài đủ nhóm'] })], ctx());
  assert.match(text(html), /Bài thiếu nhóm Chưa có nhóm để gửi/);
  assert.match(text(html), /Bài đủ nhóm Kế tiếp, còn 1 giờ 30 phút/);
  assert.doesNotMatch(PostDay.html([ev(30, 'cho', { n: 0 })], ctx()), /Kế tiếp| next"/);
});

test('ngày: đang đăng, Facebook cảnh báo, dừng giữa chừng và bài tổng đều nói rõ bằng chữ', () => {
  const run = { status: 'dang', total: 5, ok: 2, pending: 0, uncertain: 0, fail: 0 };
  const html = text(PostDay.html([
    ev(-200, 'xong', { run: { ...run, status: 'chan', fail: 1, msg: 'Nghỉ 24 giờ' } }), ev(-150, 'xong', { run: { ...run, status: 'dung', msg: 'Em đã dừng lượt' } }),
    ev(-10, 'dang', { run }), ev(60, 'cho', { titles: ['Tổng ngọn'], itemCount: 8, postKinds: ['tong'], locked: true }), ev(120, 'xoa')
  ], ctx({ live: e => e.status === 'dang' ? { cur: { i: 3, n: 5, group: 'Nhóm Hà Nội' } } : null })));
  assert.match(html, /Đang đăng, nhóm 3\/5 · Nhóm Hà Nội/);
  assert.match(html, /Facebook cảnh báo sau 2\/5 nhóm: Nghỉ 24 giờ/);
  assert.match(html, /1 phiên dừng giữa chừng/);
  assert.match(html, /Dừng giữa chừng sau 2\/5 nhóm/);
  assert.match(html, /Bài tổng 8 món/);
  assert.match(html, /1 phiên em đã bỏ/);
  assert.doesNotMatch(html, /Kế tiếp/, 'Đang đăng thì không nhấn thêm phiên kế tiếp');
});

test('ngày: tự chạy tắt thì không hẹn giờ, tên món được thoát ký tự, nhiều phiên xong thì gấp bớt', () => {
  const rows = [-300, -250, -200, -150, -100].map(m => ev(m, 'xong'));
  const html = PostDay.html([...rows, ev(20, 'cho', { titles: ['<img src=x>'] })], ctx({ on: false }));
  assert.match(text(html), /3 phiên xong trước đó 15 nhóm/);
  assert.match(text(html), /tự chạy đang tắt/);
  assert.doesNotMatch(html, /còn 20 phút|<img/);
  const past = PostDay.html(rows, ctx({ today: false, over: true }));
  assert.doesNotMatch(past, /<details|Bây giờ/);
  const merged = PostDay.html([ev(10, 'cho'), ev(20, 'cho', { acc: 'gb' })], ctx({ merge: true }));
  assert.equal(merged.match(/pd-col"/g).length, 1);
  assert.match(PostDay.html([], ctx()), /data-pd-add/);
});

test('tuần: khối không đè nhau, quá sát thì gom và giữ trạng thái cần chú ý nhất', () => {
  const y = m => m, item = (s, kind) => ({ ev: ev(s, 'cho'), s, kind });
  const near = PostDay.cells([item(0, 'wait'), item(10, 'wait')], { y, height: 22 });
  assert.deepEqual(near.map(c => c.top), [0, 24]);
  const crowd = PostDay.cells([0, 2, 4, 6].map((s, i) => item(s, i === 3 ? 'bad' : 'wait')), { y, height: 22 });
  assert.equal(crowd.reduce((n, c) => n + c.items.length, 0), 4);
  assert.ok(crowd.every((c, i) => !i || c.top >= crowd[i - 1].top + 22));
  assert.equal(crowd.at(-1).kind, 'bad');
  assert.match(text(PostDay.weekCell(crowd.at(-1), 1, ctx())), /3 phiên/);
  const missed = PostDay.cells([item(0, 'miss'), item(200, 'miss'), item(400, 'wait')], { y, height: 22 });
  assert.equal(missed.length, 2);
  assert.match(text(PostDay.weekCell(missed[0], 0, ctx())), /2 phiên bị bỏ/);
});
