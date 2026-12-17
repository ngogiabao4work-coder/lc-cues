'use strict';
/* v5.7 – XOÁ MÓN KÝ GỬI (thư mục SGC/<loại>/<món>)
   Ngừng đăng (cất bài, giữ lịch sử ppost/plog) · xoá ảnh tạm data/media/<jobId> · xoá thư mục trên ổ Drive for desktop (Drive đưa vào Thùng rác, khôi phục 30 ngày).
   Chỉ xoá bên trong <gốc>/SGC. Thư mục loại có ảnh nằm thẳng bên trong ("loose", SGC/<loại>) chỉ xoá các file ảnh, không đụng thư mục con của món khác.
   Mỗi bước báo riêng ✓ / ✗; bấm lại sẽ chạy lại phần còn thiếu. */
const fs = require('node:fs');
const path = require('node:path');
const CONSIGN = 'SGC';
const PHOTO = /\.(jpe?g|png|webp|hei[cf]|gif)$/i;
const safeError = error => String(error.message || error).slice(0, 240);

function consignPath(root, dir) {
  if (!root) throw new Error('Chưa đặt thư mục ảnh gậy');
  const parts = String(dir || '').split('/');
  if (![2, 3].includes(parts.length) || parts[0] !== CONSIGN || parts.some(p => !p || p === '.' || p === '..' || /[\\:]/.test(p))) throw new Error('Đường dẫn ký gửi không hợp lệ');
  const base = path.resolve(root, CONSIGN), abs = path.resolve(root, ...parts);
  if (!abs.startsWith(base + path.sep)) throw new Error('Đường dẫn ký gửi nằm ngoài thư mục SGC');
  return { abs, parts, loose: parts.length === 2 };
}

class ConsignRemover {
  constructor({ db, poster, drive, mediaDir, inventory }) { Object.assign(this, { db, poster, drive, mediaDir, inventory }); this.busy = new Set(); }
  jobsOf(dir) { return this.poster.store.jobs().filter(j => j.kind === 'kygui' && j.srcDir === dir); }
  preview(dir) {
    const { abs, loose } = consignPath(this.drive.root(), dir);
    const jobs = this.jobsOf(dir);
    let photos = 0, exists = false;
    try { exists = fs.statSync(abs).isDirectory(); photos = fs.readdirSync(abs, { withFileTypes: true }).filter(f => f.isFile() && PHOTO.test(f.name)).length; } catch { }
    const posts = jobs.length ? this.db.db.prepare(`SELECT COUNT(*) n FROM ppost WHERE jobId IN (${jobs.map(() => '?').join(',')})`).get(...jobs.map(j => j.id)).n : 0;
    return { dir, name: jobs[0]?.title || path.basename(abs), exists, loose, photos, jobs: jobs.map(j => ({ id: j.id, title: j.title, active: !!j.active })), posts };
  }
  remove(b) {
    if (!b || b.confirm !== true) throw Object.assign(new Error('Cần xác nhận trước khi xoá'), { http: 400 });
    const dir = String(b.dir || '');
    const { abs, loose } = consignPath(this.drive.root(), dir);
    if (this.busy.has(dir)) throw Object.assign(new Error('Đang xoá món này'), { http: 409 });
    this.busy.add(dir);
    try {
      const jobs = this.jobsOf(dir), steps = [];
      const step = (key, label, fn) => { try { steps.push({ key, label, ok: true, msg: fn() }); } catch (error) { steps.push({ key, label, ok: false, msg: safeError(error) }); } };
      step('post', 'Ngừng đăng', () => {
        if (!jobs.length) return 'Món này chưa có bài – bỏ qua';
        for (const j of jobs) this.poster.store.delJob(j.id);
        return `Đã cất ${jobs.length} bài (lịch sử đăng giữ nguyên)`;
      });
      step('media', 'Xoá ảnh tạm của bài', () => {
        let n = 0;
        for (const j of jobs) {
          const d = path.resolve(this.mediaDir, String(j.id));
          if (!d.startsWith(path.resolve(this.mediaDir) + path.sep)) continue;
          if (fs.existsSync(d)) { fs.rmSync(d, { recursive: true, force: true }); n++; }
        }
        return n ? `Đã xoá ảnh tạm của ${n} bài` : 'Không có ảnh tạm';
      });
      step('drive', 'Drive: xoá thư mục ký gửi', () => {
        if (!fs.existsSync(abs)) return 'Thư mục đã không còn trên máy';
        if (loose) {
          let n = 0;
          for (const f of fs.readdirSync(abs, { withFileTypes: true })) if (f.isFile() && PHOTO.test(f.name)) { fs.rmSync(path.join(abs, f.name)); n++; }
          return `Đã xoá ${n} ảnh nằm thẳng trong thư mục loại (thư mục con giữ nguyên)`;
        }
        fs.rmSync(abs, { recursive: true });
        return 'Đã xoá trên máy: ' + dir + ' · Drive đưa vào Thùng rác sau khi đồng bộ';
      });
      const ok = steps.every(s => s.ok);
      this.db.log(ok ? 'info' : 'warn', `Xoá ký gửi "${jobs[0]?.title || path.basename(abs)}": ` + steps.map(s => `${s.label} ${s.ok ? '✓' : '✗ ' + s.msg}`).join(' · '));
      try { this.inventory?.refreshDrive(false); } catch { }
      return { ok, steps };
    } finally { this.busy.delete(dir); }
  }
}
module.exports = { ConsignRemover, consignPath };
