'use strict';
// v4.3.4: Facebook thật (đã đăng nhập) mở bài thành hộp thoại "Bài viết của <tên>" – khung bài không có link mang mã bài,
// ô gõ có nhãn "Bình luận dưới tên …", link bình luận có thể ghi nhóm bằng tên riêng.
const assert = require('node:assert');
const { chromium } = require('playwright-core');
const { inPageComments } = require('../src/comments');
const URL_ = 'https://www.facebook.com/groups/1414674975562626/posts/3118573695172737';
const MSG = `<div role="dialog" aria-label="Đoạn chat"><a href="/messages/t/9574825852646406/">Khách</a><div role="textbox" contenteditable="true" aria-label="Aa" style="min-height:20px;width:200px"></div></div>`;
const html = (extra = '', photo = '') => `<!doctype html><meta charset="utf-8">${MSG}<div role="main"><div role="feed"><div role="article"><a href="/groups/1414674975562626/user/1/">Người khác</a> bài khác <a href="/photo/?fbid=1&set=pcb.999">ảnh</a></div></div></div>
<div role="dialog"><h2>Bài viết của Gia Bảo</h2><div><h3><a href="/groups/1414674975562626/">Thanh Lý Gậy</a></h3><strong><a href="/groups/1414674975562626/user/555/">Gia Bảo</a></strong> · 2 giờ
<div dir="auto">Em có cây nhảy Peri PBH</div><a href="/photo/?fbid=7${photo}">ảnh</a></div>${extra}
<div role="textbox" contenteditable="true" aria-label="Bình luận dưới tên Bảo" style="min-height:20px;width:300px"></div></div>`;
(async () => {
  const exe = process.env.LCR_CHROME || undefined;
  const b = await chromium.launch(exe ? { executablePath: exe } : {}); const page = await b.newPage(); let body = html(); let n = 0;
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body }));
  await page.goto(URL_);
  let r = await page.evaluate(inPageComments, URL_);
  assert.ok(r.confirmed, 'hộp thoại bài được nhận là khung bài'); n++;
  assert.strictEqual(await page.locator('[data-lcr-comment-box]').count(), 1, 'ô "Bình luận dưới tên …" được đánh dấu để gõ'); n++;
  body = html(`<div role="article" aria-label="Bình luận dưới tên Gia Bảo vào 1 phút trước"><a href="/groups/1414674975562626/user/555/">Gia Bảo</a><span lang="vi">Giá 2m có fix</span><a href="/groups/vanity.name/posts/3118573695172737/?comment_id=42">1 phút</a></div>
   <div role="article" aria-label="Bình luận dưới tên Khách vào 2 phút trước"><a href="/groups/1414674975562626/user/777/">Khách</a><span lang="vi">Em cần</span><a href="/groups/vanity.name/posts/3118573695172737/?comment_id=43">2 phút</a></div>`);
  await page.goto(URL_);
  r = await page.evaluate(inPageComments, URL_);
  assert.deepStrictEqual(r.ownComments.map(c => c.id), ['42'], 'bình luận của mình (link nhóm tên riêng) đọc lại được mã'); n++;
  assert.deepStrictEqual(r.comments.map(c => c.author + ':' + c.id), ['Khách:43'], 'bình luận khách đúng bài'); n++;
  assert.ok(!(await page.locator('[role="dialog"][aria-label="Đoạn chat"] [data-lcr-comment-box]').count()), 'không bao giờ đánh dấu ô chat Messenger'); n++;
  body = html('', '&set=pcb.3118573695172737');
  await page.goto(URL_);
  r = await page.evaluate(inPageComments, URL_);
  assert.ok(r.confirmed && await page.locator('[role="dialog"]:not([aria-label]) [data-lcr-comment-box]').count() === 1, 'hộp thoại có ảnh mang mã bài → nhận đúng hộp thoại bài, bỏ Messenger'); n++;
  body = html('', '&set=pcb.999');
  await page.goto(URL_);
  r = await page.evaluate(inPageComments, URL_);
  assert.ok(!r.confirmed, 'hộp thoại chứa mã bài khác → không nhận'); n++;
  // v4.3.9: FB thật lồng 2 hộp thoại "Bài viết của …" (ngoài 1208×816 chứa trong 700×752), cả hai đều có mã bài + ô bình luận
  body = html('', '&set=pcb.3118573695172737').replace(/<div role="dialog"><h2>/, '<div role="dialog" id="outer"><h2>Bài viết của Gia Bảo</h2><div role="dialog" id="inner"><h2>').replace(/<\/div>$/, '</div></div>');
  await page.goto(URL_);
  r = await page.evaluate(inPageComments, URL_);
  assert.ok(r.confirmed && await page.locator('#inner [data-lcr-comment-box]').count() === 1, 'hai hộp thoại bài lồng nhau → nhận hộp thoại trong'); n++;
  await page.goto('https://www.facebook.com/groups/1414674975562626/posts/1111');
  r = await page.evaluate(inPageComments, URL_);
  assert.ok(!r.confirmed, 'trang của bài khác → không nhận'); n++;
  await b.close();
  console.log(`v4.3.4 hộp thoại bài: ${n}/${n} OK`);
})().catch(e => { console.error('✗', e.message); process.exit(1); });
