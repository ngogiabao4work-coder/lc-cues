'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { editorFixture } = require('./story-fixture');

async function studio(t) {
  const {context,base,errors} = await editorFixture(t);
  const page = await context.newPage();
  await page.route('**/api/post/story/trends', route => route.fulfill({json:{
    date:'2026-12-28', songs:[
      {rank:1,title:'Bàn xanh',artist:'Studio LC'},
      {rank:2,title:'Bàn xanh',artist:'Khác'},
      {rank:3,title:'xanh',artist:'Studio LC Bàn'},
    ],
  }}));
  await page.goto(base + '/story.html');
  await page.waitForSelector('main:not([inert])');
  await page.click('#sound');
  await page.waitForSelector('#trends li');
  return {page,errors};
}

function track(name, file) {
  const buffer = fs.readFileSync(path.join(__dirname,'../public/story-audio',file + '.mp3'));
  return {name,mimeType:'audio/mpeg',buffer};
}

test('Nhạc có sẵn · nghe riêng, đổi bài, giữ âm lượng và dừng khi chuyển công cụ', async t => {
  const {page,errors} = await studio(t);
  const first = page.locator('#songList .songRow').first();
  const second = page.locator('#songList .songRow').nth(1);
  await first.locator('.songPlay').click();
  await page.waitForFunction(() => document.querySelector('#songPreview').currentTime > .05);
  assert.equal(await page.isVisible('#mix'),false);
  assert.equal(await page.innerText('#export'),'Tải ảnh');
  await second.locator('.songPlay').click();
  assert.equal(await first.locator('.songPlay').getAttribute('aria-pressed'),'false');
  await second.locator('.useSong').click();
  await page.waitForSelector('#audition:enabled');
  assert.equal(await page.locator('#songPreview').evaluate(player => player.paused), true);
  assert.equal(await page.innerText('#song'),'Nhung xanh.mp3');
  await page.press('#still','Home');
  await page.press('#volume','ArrowLeft');
  await page.click('#audition');
  await page.locator('#audition').filter({hasText:'Dừng nghe'}).waitFor();
  await first.locator('.songPlay').click();
  assert.equal(await page.innerText('#audition'),'Nghe thử');
  assert.equal(await page.innerText('#song'),'Nhung xanh.mp3');
  await first.locator('.useSong').click();
  await page.locator('#song').filter({hasText:'Phá băng'}).waitFor();
  assert.equal(await page.inputValue('#still'),'3');
  assert.equal(await page.inputValue('#volume'),'74');
  await second.locator('.songPlay').click();
  await page.click('[data-tool=text]');
  assert.equal(await page.locator('.songPlay[aria-pressed=true]').count(),0);
  assert.deepEqual(errors,[]);
});

test('Thư viện · nhận nhiều tệp, khớp đúng tên và nghệ sĩ, gỡ khỏi thư viện vẫn giữ nháp', async t => {
  const {page,errors} = await studio(t);
  const song = track('Studio LC - Bàn xanh.mp3','pha-bang');
  const other = track('Một bài khác.mp3','nhung-xanh');
  const invalid = {name:'lỗi.mp3',mimeType:'audio/mpeg',buffer:Buffer.from('lỗi')};
  await page.setInputFiles('#musicFile',[song,other,song,invalid]);
  await page.waitForSelector('#trends .useSong');
  assert.equal(await page.locator('.forgetSong').count(),2);
  assert.equal(await page.locator('#trends .useSong').count(),1);
  assert.equal(await page.isVisible('#mix'),false);
  assert.match(await page.innerText('#toast'),/1 tệp/);
  await page.reload();
  await page.waitForSelector('main:not([inert])');
  await page.click('#sound');
  await page.click('#trends .songPlay');
  await page.waitForFunction(() => document.querySelector('#songPreview').currentTime > .05);
  assert.equal(await page.isVisible('#mix'),false);
  await page.click('#trends .useSong');
  await page.waitForSelector('#audition:enabled');
  assert.equal(await page.innerText('#song'),song.name);
  await page.setInputFiles('#musicFile',invalid);
  await page.waitForSelector('#pickMusic:enabled');
  assert.equal(await page.innerText('#song'),song.name);
  page.once('dialog',dialog => dialog.accept());
  await page.locator('#songList .songRow').filter({hasText:'Bàn xanh'}).locator('.forgetSong').click();
  await page.locator('#trends .useSong').waitFor({state:'detached'});
  assert.equal(await page.innerText('#song'),song.name);
  await page.locator('#status').filter({hasText:'Đã lưu trên máy'}).waitFor({state:'attached'});
  await page.reload();
  await page.waitForSelector('main:not([inert])');
  await page.click('#sound');
  await page.waitForSelector('#audition:enabled');
  assert.equal(await page.innerText('#song'),song.name);
  await page.click('#keepSong');
  await page.waitForSelector('#trends .useSong:disabled');
  assert.deepEqual(errors,[]);
});

test('Bảng TikTok · tránh tự chọn giữa hai tệp trùng tên và nghệ sĩ', async t => {
  const {page,errors} = await studio(t);
  await page.setViewportSize({width:390,height:844});
  await page.setInputFiles('#musicFile',[
    track('Bàn xanh - Studio LC.mp3','pha-bang'),
    track('Studio LC – Bàn xanh.mp3','nhung-xanh'),
  ]);
  await page.waitForSelector('#songList .forgetSong');
  assert.equal(await page.locator('#trends .useSong').count(),0);
  assert.equal(await page.locator('#trends li').count(),3);
  assert.equal(await page.locator('.controls').evaluate(el => el.scrollWidth <= el.clientWidth),true);
  assert.deepEqual(errors,[]);
});
