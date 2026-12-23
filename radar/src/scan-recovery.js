'use strict';
/* Luật xử lý khi Chrome của máy quét gặp sự cố giữa vòng.
   scanner.lost: 'treo' = trang không trả lời · 'sap' = Chrome hoặc tab tự chết · 'dong' = Long tự đóng cửa sổ · 'ngo' = không chắc sập hay đóng tay.
   'dong' và 'ngo' thì dừng và báo, không mở lại. */
const MAX_REOPEN = 3, WINDOW_MS = 3600e3;
const REST_SEC = [60, 180, 300];   // nghỉ trước lần mở lại thứ 1, 2, 3 trong 1 giờ
const TICK = 100;

/* times = các lần đã mở lại. Hết lượt trong 1 giờ thì ok = false */
function nextReopen(times, now) {
  const recent = times.filter(t => now - t < WINDOW_MS);
  return { ok: recent.length < MAX_REOPEN, recent, restSec: REST_SEC[recent.length] || 0 };
}

/* Chạy work() tối đa ms; stopped() đúng thì thôi chờ ngay. Đếm nhịp thay vì xem đồng hồ để máy ngủ dậy không bị tính là treo.
   work xong trễ hoặc lỗi trễ đều được bỏ qua, không sinh unhandledRejection. */
function limit(work, ms, stopped = () => false) {
  return new Promise((ok, bad) => {
    let left = Math.ceil(ms / TICK);
    const timer = setInterval(() => {
      if (stopped()) end(bad, Object.assign(Error('Đã dừng'), { stopped: true }));
      else if (--left <= 0) end(bad, Object.assign(Error(`Chrome không trả lời sau ${Math.round(ms / 1000)} giây`), { hang: true }));
    }, TICK);
    const end = (done, value) => { clearInterval(timer); done(value); };
    Promise.resolve().then(work).then(v => end(ok, v), e => end(bad, e));
  });
}

/* App vừa bận hay không (truy vấn SQLite…). Đóng tay cách nhau chỉ khoảng 10-15 ms, app bận lâu hơn là hai tin tới cùng nhịp.
   Lấy mẫu mỗi 20 ms, xem 3 mẫu gần nhất: bận quá 10 ms, hoặc cả tiến trình bị máy bắt chờ. */
const BEAT = 20, BUSY_MS = 10, STALL_MS = 150;
const usage = () => ({ at: performance.now(), active: performance.eventLoopUtilization().active });
function loopWatch() {
  const samples = [usage()];
  const timer = setInterval(() => { samples.push(usage()); if (samples.length > 3) samples.shift(); }, BEAT);
  timer.unref();
  return {
    stop: () => clearInterval(timer),
    busy: () => { const now = usage(), old = samples[0]; return now.active - old.active > BUSY_MS || now.at - old.at > STALL_MS; }
  };
}

/* Theo dõi tab đang quét. Chrome bị sập thì tab và cửa sổ mất cùng một nhịp;
   đóng bằng tay thì tab báo đóng trước khi Chrome tắt (hoặc Chrome vẫn còn mở).
   Cùng nhịp mà app vừa bận thì không phân biệt được. */
function watchPage(sc, page) {
  page.on('response', r => sc.onResponse(r));
  page.on('crash', () => { if (sc.page === page) sc.lost ||= 'sap'; });
  page.on('close', () => {
    if (sc.page !== page || sc.lost) return;
    sc.lost = 'dong'; sc.sameBeat = true;
    let n = 5;
    const next = () => { if (--n) setImmediate(next); else sc.sameBeat = false; };
    setImmediate(next);
  });
}
function watchContext(sc, ctx) {
  const loop = sc.loop = loopWatch();   // chỉ đo khi đang mở Chrome
  ctx.on('close', () => {
    loop.stop();
    if (sc.ctx !== ctx) return;   // app tự đóng, hoặc cửa sổ cũ
    if (sc.lost !== 'dong') sc.lost = 'sap';
    else if (sc.sameBeat) sc.lost = loop.busy() ? 'ngo' : 'sap';
    sc.ctx = null; sc.page = null; sc.status.browserOpen = false;
  });
}

const WHY = { treo: 'Trang Facebook bị treo', sap: 'Chrome bị sập' };
const CLOSED = 'Cửa sổ Chrome đã bị đóng nên app dừng quét. Em bấm Bắt đầu quét khi muốn chạy tiếp';
const UNSURE = 'Chrome đã bị đóng hoặc bị sập nên app dừng quét. Em bấm Bắt đầu quét khi muốn chạy tiếp';
const STOP = { dong: CLOSED, ngo: UNSURE };
const GAVE_UP = `Chrome bị sập hoặc treo quá ${MAX_REOPEN} lần trong 1 giờ nên app dừng quét. Em đóng bớt chương trình hoặc khởi động lại máy, rồi bấm Bắt đầu quét`;

module.exports = { MAX_REOPEN, WINDOW_MS, REST_SEC, nextReopen, limit, watchPage, watchContext, loopWatch, WHY, STOP, CLOSED, UNSURE, GAVE_UP };
