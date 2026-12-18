'use strict';
/* v3.8: sao lưu DB hằng ngày bằng VACUUM INTO (an toàn khi app đang chạy, WAL) – giữ 7 bản gần nhất trong data/backup */
const fs = require('fs'), path = require('path');
const { DATA_DIR } = require('./db');
const DIR = path.join(DATA_DIR, 'backup');
const list = () => { try { return fs.readdirSync(DIR).filter(n => /^radar-.*\.db$/.test(n)).sort(); } catch { return []; } };
function backup(db, keep = 7) {
  fs.mkdirSync(DIR, { recursive: true });
  const f = path.join(DIR, 'radar-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.db');
  db.db.prepare('VACUUM INTO ?').run(f);
  const files = list();
  for (const n of files.slice(0, Math.max(0, files.length - keep))) { try { fs.unlinkSync(path.join(DIR, n)); } catch { } }
  return { ok: true, file: path.basename(f), size: fs.statSync(f).size, kept: Math.min(files.length, keep) };
}
function lastBackup() { const n = list().pop(); if (!n) return null; try { return { file: n, at: fs.statSync(path.join(DIR, n)).mtimeMs }; } catch { return null; } }
// Luôn kiểm tra lại tuổi bản sao, kể cả khi người dùng vừa sao lưu tay trong lúc chờ.
function scheduleBackup({ latest = lastBackup, busy, run, now = Date.now, later = setTimeout }) {
  const hour = 3600e3, minAge = 20 * hour;
  const wait = (delay, since) => later(() => check(since), delay).unref?.();
  function check(since) {
    const at = now(), previous = latest();
    if (previous && at - previous.at < minAge) {
      return wait(Math.min(24 * hour, previous.at + 24 * hour - at));
    }
    since ??= at;
    if (busy() && at - since < 30 * 60e3) return wait(60e3, since);
    run();
    wait(24 * hour);
  }
  wait(60e3);
}
module.exports = { backup, lastBackup, scheduleBackup, BACKUP_DIR: DIR };
