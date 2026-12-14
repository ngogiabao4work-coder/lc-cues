'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { CAPTION_DIR, readCaptionNote } = require('../src/caption-note');
const { draftForWaitingItem, makeCaptionDraft } = require('../src/caption-draft');
const { fillPrice } = require('../src/price-sync');
const { spin, spinCount, capIssues } = require('../src/poster');
const { withSlot, forPost } = require('../public/caption-condition');

const item = { id: 'revo-fixture', status: 'Còn hàng', price: 10500000 };
const captions = {
  ba: 'Cần pass một ngọn Revo 12.4 ren Radial.\n10m5 anh em nha.',
  gb: 'Anh nào đang kiếm ngọn cho chuôi Radial, bên em có Revo 12.4 nè.',
  er: 'Revo 12.4 · Radial\n10m5',
};
const note = `# Ngọn Revo 12.4\nMã món: ${item.id}\nGiá khi soạn (VND): ${item.price}\n\n` +
  `## Gia Bảo (gb)\n${captions.gb}\n\n## Eric Ngô (er)\n${captions.er}\n\n## Bá Long (ba)\n${captions.ba}`;

async function makeDrive(t, body) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lcr-caption-'));
  const dir = path.join(root, CAPTION_DIR);
  await fs.mkdir(dir);
  const file = path.join(dir, item.id + '.md');
  if (body !== undefined) await fs.writeFile(file, body, 'utf8');
  t.after(async () => {
    if (body !== undefined) await fs.unlink(file);
    await fs.rmdir(dir);
    await fs.rmdir(root);
  });
  return root;
}

test('đọc BOM và CRLF, ghép caption theo mã acc thay vì theo thứ tự', async t => {
  const root = await makeDrive(t, '\uFEFF' + note.replaceAll('\n', '\r\n'));
  assert.deepEqual(await readCaptionNote(root, item), { captions, warnings: [] });
});

test('báo giá và tồn kho đã đổi, giữ nội dung cho em xem trước', async t => {
  const root = await makeDrive(t, note);
  const result = await readCaptionNote(root, { ...item, status: 'Đã bán', price: 11000000 });
  assert.deepEqual(result.captions, captions);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[1], /khác giá khi soạn/);
});

test('báo khi thiếu note trên Drive', async t => {
  const root = await makeDrive(t);
  await assert.rejects(readCaptionNote(root, item), { http: 404 });
});

test('v4.3.20: bỏ note caption cũ trên Drive – bản nháp luôn soạn gọn theo kho', async t => {
  const root = await makeDrive(t, note);
  const r = await draftForWaitingItem(root, item);
  assert.equal(r.source, 'inventory');
  assert.doesNotMatch(Object.values(r.captions).join('\n'), /dưới thân|logo/);
});

test('note để trống hoặc ghi 0 ở dòng giá vẫn được báo lỗi', async t => {
  for (const value of ['', '0']) {
    const root = await makeDrive(t, note.replace('Giá khi soạn (VND): 10500000', 'Giá khi soạn (VND): ' + value));
    await assert.rejects(readCaptionNote(root, { ...item, price: null }), /thiếu giá khi soạn/);
  }
});

test('từ chối note có mã món khác', async t => {
  const root = await makeDrive(t, note.replace(item.id, 'mon-khac'));
  await assert.rejects(readCaptionNote(root, item), /Mã món trong file caption khác/);
});

test('từ chối note có hai mục cùng acc', async t => {
  const root = await makeDrive(t, note.replace('(gb)', '(ba)'));
  await assert.rejects(readCaptionNote(root, item), /hai mục cho acc ba/);
});

test('từ chối note thiếu nội dung của một acc', async t => {
  const root = await makeDrive(t, note.replace(captions.er, ''));
  await assert.rejects(readCaptionNote(root, item), /thiếu nội dung cho acc er/);
});

test('bản soạn sẵn dùng giọng ngắn theo mẫu Nguyên Lý cho Bá Long và giọng trò chuyện cho Gia Bảo', () => {
  const draft = makeCaptionDraft({ ...item, name: 'Ngọn Revo 12.4 Radial', price: 10550000, cost: 4000000 });
  assert.deepEqual(Object.keys(draft.captions), ['ba', 'gb', 'er']);
  const posted = acc => spin(fillPrice(draft.captions[acc], 10550000).text, () => 0);
  assert.match(posted('ba'), /^Ngọn Revo 12\.4 ⚜️\nRADIAL PIN\nCond:\nGiá : 10mx/);
  assert.match(posted('gb'), /^🎱 Em có Ngọn Revo 12\.4 Radial muốn pass\.\nTình trạng:\nEm để 10mx nha\./);
  assert.match(posted('er'), /^📌 Ngọn Revo 12\.4 Radial\n💰 Giá 10mx/);
  for (const syntax of Object.values(draft.captions)) {
    assert.deepEqual(capIssues(syntax), []);
    assert.equal(new Set(Array.from(syntax.matchAll(/\{([^{}]+)\}/g))[0][1].split('|')).size, 5);
    assert.ok(spinCount(fillPrice(syntax, 10550000).text) >= 25);
    assert.match(syntax, /\{giá mx\}/);
    assert.doesNotMatch(syntax, /10\.550\.000|10550000|10m55|10[.,]55 triệu|4\.000\.000/);
  }
});

test('ô tình trạng nằm trước giá, điền được bằng spintax và để trống khi lưu', () => {
  const original = 'Ngọn Revo\r\n{Ren Radial|Ren\r\nRadial}\r\n{10mX|10.x triệu}\r\nLC Cues';
  for (const [acc, label] of [['ba', 'Cond:'], ['gb', 'Tình trạng:']]) {
    const draft = withSlot(acc, original);
    assert.ok(draft.includes('Radial}\r\n' + label + '\r\n{10mX'));
    assert.equal(withSlot(acc, draft), draft);
    assert.equal(forPost(acc, draft), original);
    const filled = draft.replace(label, label + ' {đã thay phíp|phíp đã thay}');
    assert.equal(withSlot(acc, filled), filled);
    assert.equal(forPost(acc, filled), filled);
    assert.equal(withSlot(acc, ''), '');
  }
  assert.equal(withSlot('er', original), original);
  assert.equal(forPost('er', 'Tình trạng:\n' + original), 'Tình trạng:\n' + original);
  assert.equal(withSlot('ba', 'Chuôi\n📍 GDTT HCM'), 'Chuôi\nCond:\n📍 GDTT HCM');
});

test('giá dưới một triệu dùng giá ẩn theo nghìn', () => {
  const draft = makeCaptionDraft({ ...item, name: 'Bao cơ 1x2', price: 950000 });
  for (const syntax of Object.values(draft.captions)) {
    const filled = fillPrice(syntax, 950000).text;
    assert.match(filled, /9xxk/);
    assert.match(filled, /chưa tới 1m/);
    assert.doesNotMatch(filled, /950/);
  }
});

test('v4.3.18: số lẻ x < 5 nói khéo cho thấy rẻ, tròn triệu ghi thẳng, không lộ giá thật', () => {
  const { priceSpin } = require('../src/caption-draft');
  const small = priceSpin(1300000);
  for (const w of ['1mx nhỏ', '1mx bé', '1mx bé xíu', '1mx tiểu học', '1mx bé tí']) assert.ok(small.includes(w), w);
  assert.doesNotMatch(small, /1m3|1\.3|300/);
  assert.match(priceSpin(2000000), /\{2m\|2 triệu\|2m chẵn\}/);
  assert.doesNotMatch(priceSpin(1800000), /bé|nhỏ|tiểu học/);
  assert.match(priceSpin(1500000), /1mx trung/);
  assert.match(priceSpin(430000), /4xxk nhỏ/);
  assert.equal(priceSpin(0), '');
});

test('món mới trong Drive nhận bản nháp theo tên và nhắc nối kho, bổ sung giá', () => {
  const draft = makeCaptionDraft({ name: 'Chuôi Peri {PS05|PS06}', cost: 2500000 });
  assert.deepEqual(draft.warnings, ['Thư mục ảnh chưa nối món trong Notion.', 'Thiếu giá bán trong kho. Bản nháp đang để trống giá.']);
  assert.ok(Object.values(draft.captions).every(c => c.includes('PS05·PS06') && !/giá|2mX|2\.500\.000/i.test(c)));
});

test('v4.3.20: soạn theo giá kho', async t => {
  const root = await makeDrive(t, note);
  const generated = await draftForWaitingItem(root, { ...item, name: 'Ngọn Revo 12.4', price: 11500000 });
  assert.equal(generated.source, 'inventory');
  assert.match(fillPrice(generated.captions.ba, 11500000).text, /11mx/);
});
