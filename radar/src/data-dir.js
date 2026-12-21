'use strict';
/* v5.36.0: thư mục dữ liệu của Radar.
   Thứ tự: biến môi trường LCR_DATA_DIR (test, công cụ) → dòng đầu của radar/data-dir.txt (chuyển data sang ổ khác) → radar/data.
   Không đặt LCR_DATA_DIR cho app thật: biến này còn báo "đang chạy thử" cho vài phần (vd hộp thư showroom). */
const fs = require('node:fs');
const path = require('node:path');

const RADAR = path.resolve(__dirname, '..');
const CONFIG = path.join(RADAR, 'data-dir.txt');

function configuredDir(file = CONFIG) {
  try {
    const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim().replace(/^"|"$/g, '')).find(l => l && !l.startsWith('#'));
    return line && path.isAbsolute(line) ? path.resolve(line) : '';
  } catch { return ''; }
}
function resolveDataDir(env = process.env, file = CONFIG) {
  if (env.LCR_DATA_DIR) return path.resolve(env.LCR_DATA_DIR);
  return configuredDir(file) || path.join(RADAR, 'data');
}
module.exports = { resolveDataDir, configuredDir, CONFIG, RADAR };
