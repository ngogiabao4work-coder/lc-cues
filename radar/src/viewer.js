'use strict';
/* v1.8.3 – "Cửa sổ xem bài": 1 cửa sổ Chrome riêng (profile riêng, đăng nhập Facebook 1 lần) để em đặt ở nửa màn hình còn lại.
   Bấm T trong Radar → app ra lệnh cho cửa sổ này tải bài; nó KHÔNG giành focus nên em vẫn thao tác tiếp ở Radar. */
const path = require('path');
const { DATA_DIR } = require('./db');

class Viewer {
  constructor(db) { this.db = db || null; this.ctx = null; this.page = null; this.busy = null; this.seq = 0; }
  get isOpen() { return !!this.ctx; }
  async ensure() {
    if (this.ctx) return;
    if (this.busy) return this.busy;
    this.busy = (async () => {
      const { chromium } = require('playwright-core');
      // v2.4.1: không để Chrome hạ ưu tiên cửa sổ khi em đang thao tác ở cửa sổ khác; bỏ thanh "đang bị điều khiển"
      const opts = { headless: !!process.env.LCR_HEADLESS, viewport: null, ignoreDefaultArgs: ['--enable-automation'],
        args: ['--window-size=960,1000', '--window-position=960,0', '--lang=vi-VN', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'] };
      const channels = process.env.LCR_TEST ? [undefined] : ['chrome', 'msedge'];
      const dir = process.env.LCR_PROFILE ? process.env.LCR_PROFILE + '-view' : path.join(DATA_DIR, 'profile-view');
      let last;
      for (const ch of channels) {
        try { this.ctx = await chromium.launchPersistentContext(dir, { ...opts, channel: ch }); break; } catch (e) { last = e; }
      }
      if (!this.ctx) throw new Error('Không mở được Chrome/Edge cho cửa sổ xem bài: ' + (last && last.message || last));
      this.ctx.on('close', () => { this.ctx = null; this.page = null; });
      this.page = this.ctx.pages()[0] || await this.ctx.newPage();
    })().finally(() => { this.busy = null; });
    return this.busy;
  }
  async open(url, postId = '') {
    const ok = /^https:\/\/([a-z0-9-]+\.)*(facebook\.com|fb\.com)\//i.test(url) || (process.env.LCR_TEST && /^http:\/\/127\.0\.0\.1[:/]/.test(url));
    if (!ok) throw new Error('Chỉ mở link Facebook');
    await this.ensure();
    if (!this.page || this.page.isClosed()) this.page = await this.ctx.newPage();
    const my = ++this.seq, page = this.page;
    page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => { })   // không bringToFront → không đổi focus
      .then(async () => {            // v1.9: đọc luôn bình luận của bài em đang xem (không đổi gì trên màn hình)
        if (!postId || !this.db || my !== this.seq) return;
        // v2.4.1: chỉ ĐỌC bình luận đang hiện, KHÔNG bấm "xem thêm" nữa – trước đây app bấm 2 lần ngay lúc em đang nhắn/đọc làm trang giật, chậm
        await page.waitForTimeout(4000);
        if (my !== this.seq || page.isClosed()) return;
        const list = await require('./comments').readComments(page, { expand: 0, wait: 3000 });
        if (my === this.seq && list.length) this.db.saveComments(postId, list);
      }).catch(() => { });
    return { ok: true };
  }
  async prepare() { await this.ensure(); if (this.page && this.page.url() === 'about:blank') this.page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded' }).catch(() => { }); return { ok: true }; }
  async close() { try { if (this.ctx) await this.ctx.close(); } catch { } this.ctx = null; this.page = null; }
}
module.exports = { Viewer };
