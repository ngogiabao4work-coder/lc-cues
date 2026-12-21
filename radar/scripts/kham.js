'use strict';
// npm run kham – khám tổng quát LC Radar đang chạy: lỗi, mâu thuẫn, điểm nghẽn. In ra màn hình và lưu data/kham-<ngày giờ>.txt
const fs = require('node:fs'), path = require('node:path');
const { formatReport } = require('../src/doctor');
const PORT = Number(process.env.PORT || 5177);
(async () => {
  let r;
  try {
    const res = await fetch('http://127.0.0.1:' + PORT + '/api/app/kham', { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    r = await res.json();
  } catch (e) {
    console.error('Không gọi được LC Radar (' + e.message + '). Mở Radar rồi chạy lại: npm run kham');
    process.exitCode = 1; return;
  }
  const text = formatReport(r);
  console.log(text);
  const dir = path.resolve(process.env.LCR_DATA_DIR || path.join(__dirname, '..', 'data'));
  try {
    const f = path.join(dir, 'kham-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt');
    fs.writeFileSync(f, text + '\n'); console.log('\nĐã lưu ' + f);
  } catch { }
})();
