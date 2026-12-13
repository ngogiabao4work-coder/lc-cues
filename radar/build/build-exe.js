'use strict';
/* Tạo LC-Radar.exe + icon ngoài Desktop (v1.8). Chạy bằng: Tao-LC-Radar-exe.bat
   Cách làm (Node Single Executable Application):
   1. Đóng gói build/launcher.js thành 1 "blob".
   2. Chép chính node.exe đang dùng thành LC-Radar.exe, gắn icon LC.
   3. Bơm blob vào LC-Radar.exe (postject) → exe chạy launcher.js.
   4. Đổi exe sang kiểu "ứng dụng cửa sổ" → bấm vào không hiện cửa sổ đen.
   5. Tạo shortcut "LC Radar" ngoài Desktop.
   Nếu bước nào lỗi (thiếu mạng để tải công cụ, Windows Defender chặn…), script tạo bản dự phòng LC-Radar.vbs
   (chạy ẩn, không cần exe) và cho shortcut trỏ vào đó – em vẫn có icon bấm là chạy. */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const B = __dirname;
const EXE = path.join(ROOT, 'LC-Radar.exe');
const ICO = path.join(B, 'lc.ico');
const say = s => console.log('  ' + s);
// node.exe: chạy thẳng · npm/npx (file .cmd trên Windows): qua cmd, mọi đường dẫn có dấu cách được bọc ngoặc kép ("T O O L S")
const q = a => /[\s"&()]/.test(a) ? '"' + String(a).replace(/"/g, '') + '"' : a;
const run = (cmd, args) => cmd === process.execPath ? cp.execFileSync(cmd, args, { stdio: 'inherit', cwd: B })
  : cp.execSync([cmd, ...args].map(q).join(' '), { stdio: 'inherit', cwd: B });

function patchGuiSubsystem(file) { // PE header: Subsystem = 2 (Windows GUI) → không mở cửa sổ đen
  const fd = fs.openSync(file, 'r+');
  const buf = Buffer.alloc(4); fs.readSync(fd, buf, 0, 4, 0x3c);
  const pe = buf.readUInt32LE(0);
  const sig = Buffer.alloc(4); fs.readSync(fd, sig, 0, 4, pe);
  if (sig.toString('latin1') !== 'PE\0\0') { fs.closeSync(fd); throw new Error('Không phải file PE'); }
  const sub = Buffer.from([2, 0]); fs.writeSync(fd, sub, 0, 2, pe + 24 + 68);
  fs.closeSync(fd);
}
function makeVbs() {
  const vbs = path.join(ROOT, 'LC-Radar.vbs');
  const node = process.execPath.replace(/"/g, '');
  fs.writeFileSync(vbs, [
    "' LC Radar – chạy ẩn (bản dự phòng khi chưa tạo được exe)",
    'Set sh = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)',
    `sh.Run """${node}"" server.js", 0, False`,
    'WScript.Sleep 2500',
    'sh.Run "http://localhost:5177"'
  ].join('\r\n'), 'latin1');
  return vbs;
}
function shortcut(target, icon) {
  if (process.platform !== 'win32') return say('(bỏ qua tạo shortcut – không phải Windows)');
  const ps = `$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'LC Radar.lnk'));` +
    `$s.TargetPath='${target}'; $s.WorkingDirectory='${ROOT}'; $s.IconLocation='${icon},0'; $s.Description='LC Radar – săn mua bán gậy bi-a'; $s.Save()`;
  cp.execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'inherit' });
  say('✓ Đã tạo icon "LC Radar" ngoài Desktop');
}

(async () => {
  console.log('\n== Tạo LC-Radar.exe ==  (Node ' + process.version + ')\n');
  const major = Number(process.versions.node.split('.')[0]);
  try {
    if (major < 20) throw new Error('Cần Node 20 trở lên');
    fs.writeFileSync(path.join(B, 'sea-config.json'), JSON.stringify({ main: 'launcher.js', output: 'sea-prep.blob', disableExperimentalSEAWarning: true, useCodeCache: false }));
    say('1/5 Đóng gói launcher.js…');
    run(process.execPath, ['--experimental-sea-config', 'sea-config.json']);
    say('2/5 Chép node thành LC-Radar.exe…');
    try { fs.rmSync(EXE, { force: true }); } catch { throw new Error('LC-Radar.exe đang mở – tắt app (nút ⏻ Tắt app) rồi chạy lại'); }
    fs.copyFileSync(process.execPath, EXE);
    if (process.platform === 'win32') {
      say('3/5 Gắn icon LC (tải công cụ rcedit lần đầu)…');
      try {
        run('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', path.join(B, 'tools'), 'rcedit@4']);
        const m = require(path.join(B, 'tools', 'node_modules', 'rcedit'));
        const rcedit = typeof m === 'function' ? m : (m.rcedit || m.default);
        await rcedit(EXE, { icon: ICO, 'version-string': { ProductName: 'LC Radar', FileDescription: 'LC Radar', CompanyName: 'LC Cues' } });
      } catch (e) { say('  (không gắn được icon cho file exe – shortcut vẫn có icon) ' + e.message); }
    }
    say('4/5 Bơm launcher vào exe (tải công cụ postject lần đầu)…');
    run('npx', ['--yes', 'postject@1.0.0-alpha.6', EXE, 'NODE_SEA_BLOB', 'sea-prep.blob', '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite']);
    if (process.platform === 'win32') patchGuiSubsystem(EXE);
    say('5/5 Tạo icon ngoài Desktop…');
    shortcut(EXE, EXE);
    console.log('\n  XONG ✓  Bấm icon "LC Radar" ngoài Desktop (hoặc LC-Radar.exe trong thư mục này) là chạy.\n  Không còn cửa sổ đen. Tắt app: nút "⏻ Tắt app" trong giao diện.\n  Nếu Windows Defender / SmartScreen hỏi: chọn "More info" → "Run anyway" (file tự tạo nên chưa có chữ ký).\n');
  } catch (e) {
    console.log('\n  ✗ Chưa tạo được exe: ' + (e && e.message || e));
    try { const vbs = makeVbs();
      if (process.platform === 'win32') {
        const ps = `$d=[Environment]::GetFolderPath('Desktop'); $s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $d 'LC Radar.lnk')); $s.TargetPath='wscript.exe'; $s.Arguments='"${vbs}"'; $s.WorkingDirectory='${ROOT}'; $s.IconLocation='${ICO},0'; $s.Save()`;
        cp.execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { stdio: 'inherit' });
      }
      console.log('  → Đã tạo bản dự phòng: icon "LC Radar" ngoài Desktop chạy LC-Radar.vbs (cũng không có cửa sổ đen).\n  Gửi chị dòng lỗi ở trên để chị sửa bản exe.\n');
    } catch (e2) { console.log('  ✗ Bản dự phòng cũng lỗi: ' + e2.message); }
    process.exitCode = 1;
  }
})();
