'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createReader } = require('../src/story-trends');

function sample(date) {
  const rows = Array.from({length:11}, (_, i) => ({
    position:i + 1,
    item:{name:' Tên   ' + (i+1), byArtist:[{name:'A'}, {name:'B'}], extra:'bỏ qua'},
  })).reverse();
  const data = {'@type':'WebPage', dateModified:date, mainEntity:{itemListElement:rows}};
  return '<script type="application/ld+json">invalid</script>' +
    '<script type="application/ld+json">' + JSON.stringify(data) + '</script>';
}

const html = data => new Response(data, {headers:{'Content-Type':'text/html; charset=utf-8'}});

test('Story · lấy thứ hạng, tên, nghệ sĩ và ngày từ Tokchart, dùng chung một lần đọc trong 6 giờ', async () => {
  const calls = [];
  let clock = 0;
  const read = createReader({
    now:() => clock,
    get:async (url, options) => {
      calls.push({url, options});
      return html(sample('2026-01-20T18:30:00Z'));
    },
  });
  const [first, second] = await Promise.all([read(),read()]);
  assert.deepEqual(first, second);
  assert.equal(first.date, '2026-01-20');
  assert.equal(first.stale, false);
  assert.equal(first.songs.length, 10);
  assert.deepEqual(first.songs[0], {rank:1,title:'Tên 1',artist:'A, B'});
  assert.equal(first.songs.at(-1).rank,10);
  clock += 6 * 60 * 60 * 1000 - 1;
  await read();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url,'https://tokchart.com/tiktok-trending-songs');
  assert.equal(calls[0].options.redirect,'error');
  assert.deepEqual(Object.keys(calls[0].options.headers).sort(),['Accept','User-Agent']);
  clock++;
  await read();
  assert.equal(calls.length, 2);
});

test('Story · lỗi nguồn giữ đúng ngày và thứ hạng lần trước, thử lại được ngay', async () => {
  let clock = 0;
  let body = sample('2026-01-01');
  const read = createReader({now:() => clock, get:async () => html(body)});
  const good = await read();
  clock += 24 * 60 * 60 * 1000;
  for (body of ['<html/>', sample('2026-02-30'), sample(''), 'x'.repeat(1024*1024) + sample('2026-01-02')]) {
    assert.deepEqual(await read(), {...good, stale:true});
  }
  body = sample('2026-01-02');
  assert.deepEqual(await read(), {...good,date:'2026-01-02'});
});

test('Story · chưa có bản lưu thì báo trống khi nguồn từ chối, lỗi mạng hoặc sai kiểu', async () => {
  for (const get of [
    async () => new Response(null,{status:403}),
    async () => { throw new Error('offline'); },
    async () => new Response(sample('2026-01-02')),
  ]) {
    assert.deepEqual(await createReader({get})(), {date:null,songs:[],stale:true});
  }
});
