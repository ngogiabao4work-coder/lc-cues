import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {refreshCatalog} from '../scripts/catalog.js';

const host = 'https://lccues.com';
const thumb = '/img/' + 'a'.repeat(64) + '-600.webp';
const photo = '/images/' + 'a'.repeat(24) + '.webp';
const item = {
  code: '064', name: 'Mẫu A', status: 'ban', displayPrice: 5800000,
  photos: [{thumb}], condition: 90, cost: 2500000, notes: 'riêng'
};
const sample = await sharp({create: {width: 4, height: 6, channels: 3, background: 'blue'}}).webp().toBuffer();

async function sandbox(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'lc-catalog-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const state = {products: [item], image: sample, calls: []};
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    state.calls.push(url);
    assert.equal(options.redirect, 'error');
    if (url === host + '/catalog.json') return Response.json({products: state.products, sold: [item]});
    assert.match(url, /^https:\/\/lccues\.com\/img\/[a-f0-9]{64}-600\.webp$/);
    if (state.image instanceof Error) throw state.image;
    return new Response(state.image);
  });
  return {
    state, dir,
    file: name => path.join(dir, name),
    catalog: async () => JSON.parse(await readFile(path.join(dir, 'catalog.json'), 'utf8')),
    refresh: () => refreshCatalog(dir)
  };
}

test('Tạo mới kho và thư mục nguồn, chỉ giữ trường công khai và dùng chung ảnh', async t => {
  const {state, refresh, catalog, file} = await sandbox(t);
  state.products.push({...item, code: 'K17', displayPrice: null}, {status: 'sold'});
  assert.deepEqual(await refresh(), {products: 2, images: 1});
  assert.deepEqual(state.calls, [host + '/catalog.json', host + thumb]);
  const {products} = await catalog();
  assert.deepEqual(products[0], {
    code: '064', name: 'Mẫu A', status: 'ban', displayPrice: 5800000, condition: '90',
    brand: '', type: '', joint: '', tipMm: '', material: '', photos: [photo], photo
  });
  assert.equal(products[1].displayPrice, null);
  assert.deepEqual(JSON.parse(await readFile(file('review/catalog-origins.json'), 'utf8')), [{file: photo, url: host + thumb}]);
});

test('Giữ kho cũ khi có mã trùng, sai giá, thiếu ảnh hoặc đường dẫn ngoài LC Cues', async t => {
  const {state, refresh, catalog} = await sandbox(t);
  await refresh();
  const original = await catalog();
  for (const invalid of [
    [item, item], [], [item, null], [{...item, code: 64}], [{...item, name: ''}],
    [{...item, displayPrice: -200}], [{...item, photos: []}], [{...item, photos: [{thumb: 'https://outside.test/a.webp'}]}]
  ]) {
    state.products = invalid;
    await assert.rejects(refresh());
    assert.deepEqual(await catalog(), original);
  }
  assert.equal(state.calls.filter(url => !url.endsWith('.json')).length, 1);
});

test('Dùng lại ảnh đã kiểm tra, tải lại ảnh lỗi và giữ ảnh cũ cho phiếu đã tạo', async t => {
  const {state, refresh, catalog, file} = await sandbox(t);
  const original = file('public' + photo);
  await refresh();
  await refresh();
  assert.equal(state.calls.length, 3);
  await writeFile(original, sample.subarray(0, 10));
  await refresh();
  assert.deepEqual(await readFile(original), sample);
  state.products = [{...item, code: '007', photos: [{thumb: thumb.replaceAll('a', 'b')}]}];
  await refresh();
  assert.equal((await catalog()).products[0].code, '007');
  assert.deepEqual(await readFile(original), sample);
});

test('Mất mạng hoặc WebP hỏng, vượt giới hạn đều không thay danh mục', async t => {
  const {state, refresh, catalog, file} = await sandbox(t);
  await refresh();
  const original = await catalog();
  state.products = [{...item, photos: [{thumb: thumb.replaceAll('a', 'b')}]}];
  for (const invalid of [new TypeError('offline'), Buffer.alloc(2_500_001), sample.subarray(0, sample.length - 12)]) {
    state.image = invalid;
    await assert.rejects(refresh());
    assert.deepEqual(await catalog(), original);
    assert.deepEqual(await readdir(file('public/images')), [path.basename(photo)]);
  }
  state.image = sample;
  await refresh();
  assert.notEqual((await catalog()).products[0].photo, photo);
});
