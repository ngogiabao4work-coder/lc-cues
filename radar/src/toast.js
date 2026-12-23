'use strict';
/* Thông báo trên máy (Windows). Chữ đi qua biến môi trường, không ghép vào lệnh.
   Chỉ server.js của app thật gọi enable(). Bộ test cũng tạo cảnh báo giả "thử" cho acc mẫu trùng tên acc thật,
   nên mặc định tắt để chạy test trên máy Long không hiện như Facebook cảnh báo. */
const { execFile } = require('child_process');
let on = false;
function enable(platform = process.platform, env = process.env) { on = platform === 'win32' && !env.LCR_TEST; return on; }
function toast(title, body, run = execFile) {
  if (!on) return false;
  const ps = `$ErrorActionPreference='SilentlyContinue';[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;
$t=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);
$x=$t.GetElementsByTagName('text');$x.Item(0).AppendChild($t.CreateTextNode($env:LCR_T)) > $null;$x.Item(1).AppendChild($t.CreateTextNode($env:LCR_B)) > $null;
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($t))`;
  try { run('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { env: { ...process.env, LCR_T: String(title).slice(0, 120), LCR_B: String(body).slice(0, 240) }, windowsHide: true }, () => { }); } catch { }
  return true;
}
module.exports = { toast, enable };
