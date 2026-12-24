'use strict';
if (!require('./has-browser')()) return;
/* Trang Facebook giả: chỉ bấm Xoá khi đúng link, đúng chữ, đúng menu của mình và đúng hộp hỏi. */
const assert = require('node:assert/strict');
const test = require('node:test');
const { chromium } = require('playwright-core');
const { fixture } = require('./recovery-fixture');
const expire = require('../src/post-expire');

const DAY = 86400e3, TEXT = 'Bán chuôi mẫu còn rất đẹp, giao toàn quốc';
const MINE = ['Ghim bài viết', 'Chỉnh sửa bài viết', 'Xóa bài viết'], OTHER = ['Lưu bài viết', 'Báo cáo bài viết', 'Gỡ bài viết', 'Xóa bài viết'];
const GONE = '<main><span>Bạn hiện không xem được nội dung này</span></main>';
function html(id, { text = TEXT, menu = MINE, ask = 'Xóa bài viết?', button = 'Hành động với bài viết này', dialog = false, warn = false, stay = false }) {
  const body = `<div role="article" style="min-height:80px"><h2><a href="/groups/g1/user/5/">Acc Một</a></h2><a href="/groups/g1/posts/${id}/">1 tháng</a>
    <div role="button" tabindex="0" aria-label="${button}" id="more">…</div><div data-ad-preview="message">${text}</div>
    <div role="article" aria-label="Bình luận dưới tên Khách vào 1 tuần trước"><div role="button" tabindex="0" aria-label="Xóa">Xóa</div></div></div>`;
  return `<!doctype html><html lang="vi"><body>${dialog ? `<div role="dialog" aria-label="Bài viết của Acc Một"><h2>Bài viết của Acc Một</h2>${body}</div>` : `<main>${body}</main>`}
  <script>const add = h => { const d = document.createElement('div'); d.innerHTML = h; document.body.append(d); return d; };
  document.getElementById('more').onclick = () => { const m = add('<div role="menu">' + ${JSON.stringify(menu)}.map(t => '<div role="menuitem" tabindex="0">' + t + '<small><br>ghi chú</small></div>').join('') + '</div>');
    m.onclick = e => { const it = e.target.closest('[role=menuitem]'); if (!it || !it.innerText.startsWith('Xóa bài viết')) return; m.remove();
      const d = add('<div role="dialog" aria-label="hỏi"><h2>${ask}</h2><p>Bạn có thể chỉnh sửa bài viết này.</p><div role="button" tabindex="0" aria-label="Hủy">Hủy</div><div role="button" tabindex="0" aria-label="Xóa">Xóa</div></div>');
      d.onclick = e => { if (e.target.getAttribute('aria-label') !== 'Xóa') return; d.remove();
        fetch('/xoa/${id}', { method: 'POST' }); ${warn ? "add('<div role=alert>Bạn tạm thời bị chặn</div>');" : ''} }; }; };</script></body></html>`;
}

test('xoá đúng bài của mình; sai chữ, sai menu, sai hộp hỏi, bị cảnh báo thì không bấm hoặc dừng', { timeout: 60000 }, async t => {
  const f = fixture(t); t.mock.timers.reset();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LCR_CHROME || undefined, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.waitForTimeout = () => new Promise(resolve => setTimeout(resolve, 60));
  const look = new Map(), deleted = [];
  await context.route('**/*', r => {
    const url = new URL(r.request().url()), id = Number(url.pathname.split('/').filter(Boolean).at(-1));
    if (url.pathname.startsWith('/xoa/')) { deleted.push(id); return r.fulfill({ body: '' }); }
    if (!r.request().isNavigationRequest()) return r.abort();
    const opts = look.get(id);
    return r.fulfill({ contentType: 'text/html; charset=utf-8', body: !opts || opts.gone || (deleted.includes(id) && !opts.stay) ? GONE : html(id, opts) });
  });
  f.db.saveSettings({ postAuto: true, postExpireOn: true, postWindow: ['00:00', '23:59'] });
  f.ba.launch = async () => {}; f.ba.page = page;
  const job = f.job();
  let id = 900;
  const go = async opts => {
    const mine = ++id;
    look.set(mine, opts);
    f.x.exec('DELETE FROM ppost; DELETE FROM pact; DELETE FROM post_expire');
    f.x.prepare("INSERT INTO ppost (id, jobId, acc, gid, groupName, link, itemId, text, postedAt, status) VALUES (?, ?, 'ba', 'g1', 'Nhóm thử', ?, 'stock', ?, ?, 'ok')")
      .run(mine, job.id, `https://www.facebook.com/groups/g1/posts/${mine}`, TEXT, Date.now() - 40 * DAY);
    let blocked = '';
    try { await expire.run(f.ba); } catch (e) { blocked = e.blocked ? 'chan' : e.message; }
    const row = f.x.prepare('SELECT state, tries, note FROM post_expire').get();
    return { clicked: deleted.includes(mine), state: row?.state, note: row?.note, blocked, counted: f.x.prepare("SELECT COUNT(*) n FROM pact WHERE kind = 'del'").get().n };
  };
  assert.deepEqual(await go({}), { clicked: true, state: 'xong', note: '', blocked: '', counted: 1 });
  assert.deepEqual(await go({ dialog: true }), { clicked: true, state: 'xong', note: '', blocked: '', counted: 1 });
  assert.equal((await go({ gone: true })).state, 'mat');

  for (const [opts, why] of [[{ text: 'Bài của người khác hoàn toàn' }, /khác chữ/], [{ menu: OTHER }, /không phải của bài mình/], [{ menu: ['Lưu bài viết'] }, /không có mục Xoá/],
    [{ ask: 'Rời khỏi nhóm?' }, /hộp hỏi/], [{ button: 'Tuỳ chọn khác' }, /ba chấm/]]) {
    const r = await go(opts);
    assert.deepEqual([r.clicked, r.state, r.counted], [false, '', 0], String(why));
    assert.match(r.note, why);
  }
  const still = await go({ stay: true });
  assert.deepEqual([still.clicked, still.state, still.counted], [true, '', 1]);
  assert.match(still.note, /bài còn hiện/);
  const warned = await go({ warn: true });
  assert.deepEqual([warned.blocked, warned.state, warned.counted], ['chan', '', 1]);
  assert.match(warned.note, /cảnh báo/);
  // Tắt giữa chừng thì không bấm nút cuối.
  f.db.saveSettings({ postExpireOn: false });
  assert.equal((await go({})).clicked, false);
});
