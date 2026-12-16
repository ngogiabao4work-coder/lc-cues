'use strict';
if (!require('./has-browser')()) return;

const assert = require('node:assert/strict');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { DB } = require('../src/db');
const { PostStore } = require('../src/poster');
const { readGroupStatuses } = require('../src/publication-review');

const gid = 'mock-review', origin = 'https://www.facebook.com';
const body = content => '<meta charset="utf-8"><h1>Nội dung của bạn</h1>' + content;
const empty = '<p>Không có bài viết nào để hiển thị</p>';
let browser;
test.before(async () => { browser = await chromium.launch({ headless: true, executablePath:process.env.LCR_CHROME }); });
test.after(() => browser?.close());

async function fixture(t, cards) {
  const page = await browser.newPage();
  const db = new DB(':memory:'), store = new PostStore(db), x = db.db;
  t.after(async () => { await page.close(); x.close(); });
  await page.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin !== origin || !url.pathname.startsWith('/groups/' + gid + '/my_')) return r.abort();
    return r.fulfill({ contentType: 'text/html; charset=utf-8', body: body(url.pathname.includes('my_posted_content') ? cards : empty) });
  });
  const id = Number(x.prepare("INSERT INTO ppost (acc,gid,text,status,postedAt) VALUES ('ba',?,?,'khong_ro',?)")
    .run(gid, 'Pass ngọn Peri đẹp có giá rõ ràng', Date.now()-4*86400e3).lastInsertRowid);
  const read = () => x.prepare('SELECT * FROM ppost WHERE id=?').get(id);
  const post = read();
  const result = await readGroupStatuses(page, gid, [post], new Set(), async () => {});
  store.recordPublicationReview(post, result.results.get(id));
  return { complete: result.complete, outcome: result.results.get(id), row: read() };
}

test('năm thẻ không trích được mã: giữ lượt đang đối soát, không cộng lần thiếu', async t => {
  const cards = Array.from({ length: 5 }, (_, i) => '<div role="article"><div data-ad-preview="message">Thẻ ' + i + '</div></div>').join('');
  const { complete, row, outcome } = await fixture(t, cards);
  assert.equal(complete, false);
  assert.equal(outcome.notFound, false);
  assert.equal(row.reviewTries, 0);
  assert.equal(row.status, 'khong_ro');
  assert.match(row.reviewNote, /Đọc được 5 thẻ nhưng không lấy được mã bài/);
});

test('cả bốn mục Facebook báo rỗng thì tính kết quả chưa thấy', async t => {
  const { complete, row, outcome } = await fixture(t, empty);
  assert.equal(complete, true);
  assert.equal(outcome.notFound, true);
  assert.equal(row.reviewTries, 1);
  assert.equal(row.status, 'khong_thay');
});

test('có mã nhưng nút tải thêm bị kẹt: giữ lượt chưa rõ', async t => {
  const cards = '<div role="article"><div data-ad-preview="message">Bài khác</div><a href="/groups/mock-review/posts/707">1 phút</a></div><button>Xem thêm bài viết</button>';
  const { complete, row } = await fixture(t, cards);
  assert.equal(complete, false);
  assert.equal(row.reviewTries, 0);
  assert.equal(row.status, 'khong_ro');
});
