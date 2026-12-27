'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

async function fixture(t) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME });
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await context.addInitScript({ path: path.join(__dirname, '../public/story-library.js') });
  const page = await context.newPage();
  await page.goto('http://localhost/');
  return page;
}

test('Story · nháp giữ tệp gốc, thứ tự và thay đổi của đúng cửa sổ', async t => {
  const page = await fixture(t);
  assert.deepEqual(await page.evaluate(() => StoryLibrary.open()), { version: 0, tracks: [], activeId: null });
  const version = await page.evaluate(async () => {
    const clip = { id: 'a', file: new File(['ABC'], 'phim.mp4'), start: 1, end: 7, muted: true };
    const photo = { id: 'b', file: new File(['XYZ'], 'ảnh.png'), doc: { name: 'Ngọn' } };
    const saving = StoryLibrary.save({ version: 0, tracks: [clip, photo], activeId: 'b' });
    photo.doc.name = 'Đã sửa tiếp';
    return saving;
  });
  assert.equal(version, 1);
  await page.reload();
  const result = await page.evaluate(async () => {
    const state = await StoryLibrary.open();
    const [clip, photo] = state.tracks;
    const initialName = photo.doc.name;
    photo.doc.name = 'Chuôi';
    const operations = [];
    for (const method of ['put', 'add', 'delete']) {
      const original = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (...args) {
        if (this.name === 'media') operations.push(method);
        return original.apply(this, args);
      };
    }
    await StoryLibrary.save({ ...state, tracks: [photo, clip] });
    const after = await StoryLibrary.open();
    const writes = operations.length;
    await StoryLibrary.save({ ...after, tracks: [photo] });
    return {
      initialName, active: after.activeId, clip: [clip.start, clip.end, clip.muted, await clip.file.text()],
      order: after.tracks.map(track => track.file.name), writes, operations,
    };
  });
  assert.deepEqual(result, {
    initialName: 'Ngọn', active: 'b', clip: [1, 7, true, 'ABC'], order: ['ảnh.png', 'phim.mp4'],
    writes: 0, operations: ['delete'],
  });
  const other = await page.context().newPage();
  await other.goto(page.url());
  const attempts = await Promise.all([page, other].map(tab => tab.evaluate(async () => {
    try {
      return await StoryLibrary.save({ version: 3, tracks: [], activeId: null });
    } catch (error) {
      return error.http;
    }
  })));
  assert.deepEqual(attempts.sort(), [4, 409]);
  assert.deepEqual(await page.evaluate(() => StoryLibrary.open()), { version: 4, tracks: [], activeId: null });
});

test('Story · mở được ảnh và khung video dọc, giải phóng URL tệp hỏng', async t => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 90;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const image = await StoryLibrary.decode(new File([blob], 'ảnh.png', { type: 'image/png' }));
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const recorded = new Promise((resolve, reject) => {
      recorder.ondataavailable = event => resolve(event.data);
      recorder.onerror = reject;
    });
    recorder.start();
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(i, i, 2, 2);
      stream.getVideoTracks()[0].requestFrame();
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    recorder.stop();
    const file = new File([await recorded], 'đoạn.webm', { type: 'video/webm' });
    stream.getTracks().forEach(track => track.stop());
    const video = await StoryLibrary.decode(file);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(video, 0, 0);
    const red = ctx.getImageData(40, 80, 1, 1).data[0];
    const info = [image.naturalWidth, video.videoHeight, video.paused, video.playsInline, red > 240];
    URL.revokeObjectURL(image.src);
    URL.revokeObjectURL(video.src);
    const revoke = URL.revokeObjectURL;
    let cleaned = 0;
    URL.revokeObjectURL = url => { cleaned++; revoke(url); };
    const errors = [];
    for (const name of ['lỗi.jpg', 'lỗi.mp4']) {
      try { await StoryLibrary.decode(new File(['hỏng'], name)); }
      catch (error) { errors.push(error.message); }
    }
    return { info, cleaned, errors };
  });
  assert.deepEqual(result.info, [90, 160, true, true, true]);
  assert.equal(result.cleaned, 2);
  assert.match(result.errors[0], /ảnh/);
  assert.match(result.errors[1], /video/);
});
