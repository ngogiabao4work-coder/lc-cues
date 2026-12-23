'use strict';
/* 14/12 (Mít): video cho lccues.com, không cần dán link.
   Long bỏ video (mp4/mov/m4v/webm) vào thư mục của cây trên Drive → lần dựng web kế tiếp Radar nén thành mp4 720p
   (H.264 + AAC, tối đa 45 giây, +faststart để mở là chạy) kèm 1 ảnh bìa, rồi đăng cùng web. Cây bán rồi thì không đưa video lên.
   Cần ffmpeg trên máy (Cai-ffmpeg.bat cài hoặc tự cài). Không có ffmpeg thì web vẫn dựng bình thường, chỉ không có video. */
const fs = require('node:fs/promises');
const fss = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash, randomUUID } = require('node:crypto');
const execute = promisify(execFile);

const MAX_SECONDS = 45;
const MAX_SOURCE = 1.5 * 1024 ** 3;   // bỏ qua file gốc > 1,5 GB (thường là quay nhầm)
const VIDEO = /\.(mp4|mov|m4v|webm)$/i;

let found, foundAt = 0;   // đường dẫn ffmpeg đã dò được ('' = chưa có, 10 phút dò lại để cài xong khỏi phải mở lại app)
async function ffmpegPath(configured) {
  if (configured && fss.existsSync(configured)) return configured;
  if (found !== undefined && (found || Date.now() - foundAt < 10 * 60e3)) return found;
  const tries = ['ffmpeg'];
  const local = process.env.LOCALAPPDATA;
  if (local) tries.push(path.join(local, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
  tries.push('C:\\ffmpeg\\bin\\ffmpeg.exe', path.join(__dirname, '..', '..', 'tools', 'ffmpeg.exe'));
  for (const bin of tries) {
    try { await execute(bin, ['-hide_banner', '-version'], { windowsHide: true, timeout: 15000 }); found = bin; return bin; } catch { }
  }
  found = ''; foundAt = Date.now();
  return '';
}

async function cached(file) {
  try { return (await fs.stat(file)).size > 0; } catch { return false; }
}

/* source: đường dẫn video gốc trong Drive. Trả { video, poster } (tên file trong cacheDir) hoặc null nếu không làm được. */
async function prepareVideo(source, cacheDir, driveRoot, { ffmpeg = '', run = execute, find = ffmpegPath } = {}) {
  if (!VIDEO.test(source)) return null;
  let file, st;
  try {
    file = await fs.realpath(source);
    if (driveRoot) {
      const rel = path.relative(await fs.realpath(driveRoot), file);
      if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
    }
    st = await fs.stat(file);
  } catch { return null; }
  if (!st.isFile() || !st.size || st.size > MAX_SOURCE) return null;
  // Không băm cả file video (nặng): khoá theo tên + dung lượng + giờ sửa. Đổi video là đổi khoá.
  const key = createHash('sha256').update([file, st.size, st.mtimeMs].join('|')).digest('hex').slice(0, 32);
  const names = { video: key + '-720.mp4', poster: key + '-720.jpg' };
  await fs.mkdir(cacheDir, { recursive: true });
  const out = path.join(cacheDir, names.video), cover = path.join(cacheDir, names.poster);
  if (await cached(out) && await cached(cover)) return names;
  const bin = await find(ffmpeg);
  if (!bin) return null;
  const tmp = out + '.' + randomUUID() + '.tmp.mp4';
  try {
    await run(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-t', String(MAX_SECONDS),
      '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
      '-vf', "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)',fps=30",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
      '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-movflags', '+faststart', '-threads', '2', tmp],
      { windowsHide: true, timeout: 10 * 60e3, maxBuffer: 1024 * 1024 });
    await run(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '1', '-i', tmp, '-frames:v', '1', '-q:v', '4', cover],
      { windowsHide: true, timeout: 60e3 }).catch(() => run(bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', tmp, '-frames:v', '1', '-q:v', '4', cover],
      { windowsHide: true, timeout: 60e3 }));
    if (!await cached(cover)) {
      await run(bin, ['-hide_banner','-loglevel','error','-y','-i',tmp,'-frames:v','1','-q:v','4',cover],
        {windowsHide:true,timeout:60000});
    }
    await fs.rename(tmp, out);
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => {});
    return null;
  }
  return (await cached(out)) && (await cached(cover)) ? names : null;
}

module.exports = { prepareVideo, ffmpegPath, VIDEO, MAX_SECONDS };
