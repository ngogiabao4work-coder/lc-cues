'use strict';
const fs = require('node:fs/promises');

const LIMIT = 3; // Node chỉ có 4 luồng đọc tệp, chừa một luồng cho phần còn lại của app.
const FRESH = 2 * 60 * 1000;

// Cỡ và giờ sửa của ảnh, video. Qua ổ Google Drive mỗi lần hỏi có thể mất vài ms,
// nên màn Kho dùng kết quả đã nhớ và để việc đọc lại chạy nền.
function fileMarks() {
  const known = new Map();
  let sweep = null, checkedAt = 0, turn = 0;
  // Luôn hỏi ổ đĩa. Tệp chưa đọc được có dấu null.
  async function read(files) {
    const found = new Map(), queue = [...new Set(files)].values();
    async function worker() {
      for (const file of queue) {
        const at = ++turn;
        let mark = null;
        try { const {size,mtimeMs} = await fs.stat(file); mark = size+':'+Math.round(mtimeMs); } catch { /* Để null. */ }
        found.set(file,mark);
        // Lượt nền bắt đầu trước không được đè kết quả mới hơn của lúc đăng.
        if ((known.get(file)?.at || 0) < at) known.set(file,{at,mark});
      }
    }
    await Promise.all(Array.from({length:LIMIT},worker));
    return found;
  }
  // Không chờ. Trả true khi còn đang đọc nền, lần gọi sau sẽ có kết quả mới.
  function check(files) {
    if (sweep) return true;
    const all = Date.now() - checkedAt >= FRESH;
    const wanted = all ? files : files.filter(file => !known.has(file));
    if (!wanted.length) return false;
    sweep = read(wanted).then(() => {
      if (!all) return;
      checkedAt = Date.now();
      const keep = new Set(files);
      for (const file of known.keys()) if (!keep.has(file)) known.delete(file);
    }).finally(() => { sweep = null; });
    return true;
  }
  return {read, check, get:file => known.get(file)?.mark, expire:() => { checkedAt = 0; }};
}
module.exports = { fileMarks };
