'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const sharp = require('sharp');
const { ffmpegPath } = require('../src/web/video');
const { editorFixture } = require('./story-fixture');

async function studio(t) {
  const { context, base, errors } = await editorFixture(t);
  const page = await context.newPage();
  await page.goto(base + '/story.html');
  await page.waitForSelector('main:not([inert])');
  async function add(file) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#import')]);
    await chooser.setFiles(file);
    await page.waitForSelector('[data-track][aria-pressed=true]', { state:'attached' });
  }
  async function download() {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout:30000 }), page.click('#export')]);
    return file;
  }
  const saved = () => page.locator('#status').filter({hasText:'Đã lưu trên máy'}).waitFor({state:'attached'});
  const sample = async () => (await context.request.get(base + '/api/post/story')).json();
  return { page, add, download, sample, saved, errors };
}

test('Nhạc · tua rồi phát tiếp đúng vòng nhạc và dừng khi hoàn tác', async t => {
  const ffmpeg = await ffmpegPath();
  if (!ffmpeg) return t.skip('Cần FFmpeg để tạo tệp thử.');
  const {page, add, errors} = await studio(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lcr-studio-mix-'));
  t.after(() => fs.rmSync(dir,{recursive:true, force:true, maxRetries:3}));
  const clip = path.join(dir,'clip.mp4');
  execFileSync(ffmpeg, [
    '-v','error','-f','lavfi','-i','testsrc2=size=180x320:rate=25:duration=6',
    '-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',clip,
  ], {windowsHide:true,timeout:20000});
  const buffer = execFileSync(ffmpeg, ['-v','error','-f','lavfi','-i','sine=frequency=440:duration=2',
    '-f','wav','pipe:1'], {windowsHide:true});
  await add(clip);
  await page.waitForSelector('#clip:visible');
  await page.fill('#inPoint', '1');
  await page.fill('#outPoint', '5');
  await page.press('#outPoint','Tab');
  await page.click('#sound');
  await page.setInputFiles('#musicFile',{name:'Âm thử.wav',mimeType:'audio/wav',buffer});
  await page.waitForSelector('#audition:enabled');
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(when, offset, length) {
      window.lastMix = {offset, length};
      return start.call(this,when,offset,length);
    };
    for (const [id,value] of [['offset',.5], ['seek',3.25]]) {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    }
  });
  const playing = () => page.locator('#audition').filter({hasText:'Dừng nghe'}).waitFor();
  await page.click('#playClip');
  await playing();
  const mix = await page.evaluate(() => window.lastMix);
  // 2,25 giây sau đầu tin, đã lặp một vòng 1,5 giây kể từ mốc nhạc 0,5.
  assert.ok(Math.abs(mix.offset - 1.25) < .15);
  assert.ok(Math.abs(mix.length - 1.75) < .15);
  await page.click('#playClip');
  await page.locator('#audition').filter({hasText:'Nghe thử'}).waitFor();
  const paused = +await page.inputValue('#seek');
  assert.ok(paused >= 3.25);
  await page.click('#playClip');
  await playing();
  assert.ok(+await page.inputValue('#seek') >= paused);
  await page.click('#undo');
  await page.locator('#audition').filter({hasText:'Nghe thử'}).waitFor();
  assert.equal(await page.inputValue('#offset'),'0');
  await page.click('#audition');
  await playing();
  assert.ok(await page.evaluate(() => window.lastMix.offset < .15));
  await page.click('#removeMusic');
  await page.waitForSelector('#mix',{state:'hidden'});
  assert.deepEqual(errors,[]);
});

test('Nhạc · giữ lớp chữ trên ảnh, mở lại nháp MP4 rồi gỡ nhạc và xuất JPEG', async t => {
  const {page, saved, errors} = await studio(t);
  const ffmpeg = await ffmpegPath();
  if (!ffmpeg) return t.skip('Cần FFmpeg để tạo tín hiệu kiểm thử');
  const buffer = execFileSync(ffmpeg, ['-v','error','-f','lavfi','-i','sine=frequency=440:duration=2',
    '-f','wav','pipe:1'], {windowsHide:true});
  await page.click('#sound');
  await page.setInputFiles('#musicFile',{name:'Âm thử.wav',mimeType:'audio/wav',buffer});
  await page.waitForSelector('#audition:enabled');
  await page.locator('#still').press('Home');
  await saved();
  await page.reload();
  await page.waitForSelector('main:not([inert])');
  await page.click('[data-layer=price]');
  assert.equal(await page.inputValue('#bound'),'6800000');
  await page.press('#bound','Tab');
  assert.equal(await page.inputValue('#bound'),'6.800.000 đ');
  await page.click('#sound');
  await page.waitForSelector('#audition:enabled');
  assert.equal(await page.inputValue('#still'),'3');
  await page.click('#preview');
  await page.waitForSelector('#viewer[open] video:visible',{timeout:20000});
  assert.match(await page.getAttribute('#download','download'),/\.mp4$/);
  await page.click('#viewer [data-close]');
  await page.click('#removeMusic');
  await saved();
  await page.reload();
  await page.waitForSelector('main:not([inert])');
  assert.equal(await page.innerText('#export'),'Tải ảnh');
  await page.click('#sound');
  assert.equal(await page.isVisible('#mix'),false);
  assert.deepEqual(errors,[]);
});

test('Story · nhập ảnh riêng, sửa chữ và giá, mở lại và xuất JPEG trên màn hình nhỏ', async t => {
  const { page, add, download, sample, saved, errors } = await studio(t);
  await page.selectOption('#product', 'maple');
  await page.locator('#status').filter({hasText:'Đã lưu nháp'}).waitFor({state:'attached'});
  const before = await sample();
  const photo = await sharp({create:{width:640, height:360, channels:3, background:'#cf2828'}}).jpeg().toBuffer();
  await add({name:'Ảnh ngang.jpg', mimeType:'image/jpeg', buffer:photo});
  await page.click('[data-layer=custom]');
  await page.fill('textarea', 'Ảnh trên máy');
  await page.click('[data-layer=price]');
  await page.fill('#bound', '4500000');
  await page.press('#bound', 'Tab');
  await saved();
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await page.waitForSelector('main:not([inert])');
  assert.equal(await page.inputValue('#product'), 'local');
  await page.click('[data-tool=text]');
  await page.selectOption('#field', 'custom');
  assert.equal(await page.inputValue('textarea'), 'Ảnh trên máy');
  await page.selectOption('#field', 'price');
  assert.equal(await page.inputValue('#bound'), '4.500.000 đ');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  const file = await download();
  assert.match(file.suggestedFilename(), /\.jpg$/);
  const jpg = sharp(await file.path());
  const {width,height,format} = await jpg.metadata();
  assert.deepEqual([width,height,format], [1080,1920,'jpeg']);
  const [r,g,b] = await jpg.extract({left:530,top:950,width:1,height:1}).raw().toBuffer();
  assert.ok(r > 180 && g < 60 && b < 60, 'JPEG phải chứa ảnh vừa chọn.');
  assert.deepEqual(await sample(), before);
  assert.deepEqual(errors, []);
});

test('Story · nhập video trên điện thoại, phát, cắt, lưu lại và tải đúng đoạn MP4 dọc', async t => {
  const ffmpeg = await ffmpegPath();
  if (!ffmpeg) return t.skip('Cần FFmpeg để tạo tệp thử.');
  const {page, add, download, sample, saved, errors} = await studio(t);
  if (!await page.evaluate(() => window.MediaRecorder?.isTypeSupported('video/mp4;codecs=avc1.42E028'))) {
    return t.skip('Cần trình duyệt có bộ mã hóa H.264.');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lcr-studio-'));
  t.after(() => fs.rmSync(dir,{recursive:true, force:true, maxRetries:3}));
  const clip = path.join(dir,'Dọc.mp4');
  execFileSync(ffmpeg, [
    '-v','error','-f','lavfi','-i','testsrc2=size=180x320:rate=25:duration=4',
    '-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',clip,
  ], {windowsHide:true,timeout:20000});
  const before = await sample();
  await page.setViewportSize({width:390,height:844});
  await page.click('#files');
  await add(clip);
  await page.waitForSelector('#clip:visible');
  await page.click('#playClip');
  await page.waitForFunction(() => +document.querySelector('#seek').value > .1);
  await page.click('#playClip');
  await page.fill('#inPoint', '1');
  await page.fill('#outPoint', '2.5');
  await page.press('#outPoint', 'Tab');
  await page.click('#audioClip');
  await saved();
  await page.reload();
  await page.waitForSelector('main:not([inert]) #clip:visible');
  assert.equal(await page.inputValue('#inPoint'), '1');
  assert.equal(await page.inputValue('#outPoint'), '2.5');
  assert.equal(await page.textContent('#audioClip'), 'Bật tiếng');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  const file = await download();
  assert.match(file.suggestedFilename(), /\.mp4$/);
  const player = await page.evaluateHandle(() => {
    const input = document.createElement('input');
    input.type = 'file';
    return input;
  });
  await player.setInputFiles(await file.path());
  const [width,height,duration] = await player.evaluate(async input => {
    const video = document.createElement('video');
    video.src = URL.createObjectURL(input.files[0]);
    await new Promise((resolve,reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(video.error.message));
    });
    URL.revokeObjectURL(video.src);
    return [video.videoWidth, video.videoHeight, video.duration];
  });
  assert.deepEqual([width,height],[1080,1920]);
  assert.ok(Math.abs(duration - 1.5) < .45, 'Số giây xuất được: ' + duration);
  assert.deepEqual(await sample(), before);
  assert.deepEqual(errors, []);
});
