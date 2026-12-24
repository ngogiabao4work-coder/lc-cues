'use strict';
if (!require('./has-browser')()) return;
/* Chữ "không xem được nội dung này" nằm trong một bài chia sẻ đã xoá không được tính là mất nhóm hay mất bài của mình. */
const assert = require('node:assert/strict');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { fixture } = require('./recovery-fixture');
const { postToGroup } = require('../src/poster');

const GONE = '<div><span>Bạn hiện không xem được nội dung này</span><span>Lỗi này thường do chủ sở hữu chỉ chia sẻ nội dung với một nhóm nhỏ hoặc đã xóa nội dung.</span></div>';
const group = ({ feed = '', main = '', composer = true }) => `<!doctype html><html lang="vi"><body><h1>Nhóm thử</h1>${main}
  ${composer ? '<div role="button" id="op" tabindex="0">Bạn viết gì đi...</div>' : ''}
  <div role="feed"><div role="article"><div data-ad-preview="message">Bài của người khác</div>${feed}</div></div>
  <script>document.getElementById('op')?.addEventListener('click', () => { const d = document.createElement('div'); d.setAttribute('role', 'dialog');
    d.innerHTML = '<div role="textbox" contenteditable="true" style="min-height:40px"></div><div role="button" aria-label="Đăng" tabindex="0">Đăng</div>'; document.body.appendChild(d); });</script></body></html>`;

test('bài chia sẻ đã xoá trong nhóm hoặc dưới bài của mình không làm mất nhóm, mất bài', { timeout: 60000 }, async t => {
  const f = fixture(t); t.mock.timers.reset();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  let html = '';
  await context.route('**/*', r => r.request().isNavigationRequest() ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : r.abort());
  const go = body => { html = body; return postToGroup(page, 'https://www.facebook.com/groups/test-a', 'Thử đăng bài', [], { dry: true, gid: 'test-a', presence: 0 }); };

  assert.equal((await go(group({ feed: GONE }))).status, 'thu');
  const lost = await go(group({ main: GONE, composer: false }));
  assert.deepEqual([lost.status, lost.group?.state], ['loi', 'unavailable']);
  const locked = await go(group({ feed: GONE, composer: false }));
  assert.equal(locked.group?.state === 'unavailable', false);

  const job = f.job();
  f.x.prepare("INSERT INTO ppost (jobId, acc, gid, link, itemId, postedAt, status) VALUES (?, 'ba', 'test-a', 'https://www.facebook.com/groups/test-a/posts/901/', 'stock', ?, 'ok')").run(job.id, Date.now());
  const row = () => f.x.prepare('SELECT id, gid, link, status, reason, jobId, acc FROM ppost').get();
  f.ba.launch = async () => {}; f.ba.page = page;
  html = `<!doctype html><body><div role="article"><div data-ad-preview="message">Bài của mình</div></div><div role="article">${GONE}</div></body>`;
  await f.ba.openPublication(row());
  assert.equal(row().status, 'ok');
  html = `<!doctype html><body><main>${GONE}</main></body>`;
  await f.ba.openPublication(row());
  assert.notEqual(row().status, 'ok');
});
