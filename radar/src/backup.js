'use strict';
/* v3.8: sao lưu DB hằng ngày bằng VACUUM INTO (an toàn khi app đang chạy, WAL) – giữ 7 bản gần nhất trong data/backup */
const fs = require('fs'), path = require('path');
const { randomUUID } = require('node:crypto');
const { DATA_DIR } = require('./db');
const DIR = path.join(DATA_DIR, 'backup');
// Bản cũ chỉ có giờ UTC đến giây. Bản mới thêm mã riêng cho các lần bấm sát nhau.
const backupName = /^radar-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(?:_[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})?\.db$/;
function list() {
  const files = [];
  for (const file of fs.readdirSync(DIR)) {
    if (!backupName.test(file)) continue;
    const stat = fs.lstatSync(path.join(DIR, file), { throwIfNoEntry:false });
    if (stat?.isFile() && stat.size) files.push({ file, at:stat.mtimeMs });
  }
  return files.sort((a, b) => b.at - a.at || b.file.localeCompare(a.file));
}
function backup(db, keep = 7) {
  fs.mkdirSync(DIR, { recursive: true });
  const files = list();
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
  const file = 'radar-' + stamp + '_' + randomUUID() + '.db';
  const target = path.join(DIR, file), partial = target + '.partial';
  let size;
  try {
    db.db.prepare('VACUUM INTO ?').run(partial);
    size = fs.statSync(partial).size;
    if (!size) throw Error('Bản sao lưu trống');
    fs.renameSync(partial, target);
  } catch (error) {
    try { fs.unlinkSync(partial); } catch { }
    throw error;
  }
  let kept = files.length + 1;
  for (const old of files.slice(Math.max(0, keep - 1))) {
    try { fs.unlinkSync(path.join(DIR, old.file)); kept--; } catch { }
  }
  return { ok: true, file, size, kept };
}
function lastBackup() {
  try { return list()[0] || null; } catch { return null; }
}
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
