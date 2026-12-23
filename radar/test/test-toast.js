'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toast, enable } = require('../src/toast');

test('Chỉ app thật trên Windows mới hiện thông báo, chạy test thì không', () => {
  const calls = [], run = (file, args, opts) => calls.push(opts.env);
  assert.equal(toast('LC Radar – acc bị Facebook cảnh báo', 'Acc mẫu: "thử".', run), false, 'chưa bật thì im lặng, kể cả khi không có LCR_TEST');
  assert.equal(enable('win32', { LCR_TEST: '1' }), false);
  assert.equal(enable('linux', {}), false);
  assert.equal(toast('a', 'b', run), false);
  assert.equal(calls.length, 0);
  assert.equal(enable('win32', {}), true);
  assert.equal(toast('Tiêu đề', 'Nội dung', run), true);
  assert.deepEqual([calls[0].LCR_T, calls[0].LCR_B], ['Tiêu đề', 'Nội dung']);
  enable('linux', {});
});
