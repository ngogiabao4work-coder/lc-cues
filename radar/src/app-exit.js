'use strict';

const { randomUUID } = require('node:crypto');
const handoff = require('./update-resume');
const PREFIX = '[Vòng đời app] ';
const pageNames = {
  radar: 'Radar', post: 'Kênh Facebook', ctl: 'Điều khiển', web: 'Quản trị web',
  cmt: 'Bình luận', set: 'Cài đặt', tools: 'Công cụ',
  tn: 'Kho tiềm năng', reg: 'Khu vực', mkt: 'Thị trường', grp: 'Chấm điểm nhóm', who: 'Dealer', raw: 'Kho gốc'
};

// Không lưu payload, URL tự do, IP, cookie, tên tài khoản hay user-agent nguyên văn.
// Origin và thông tin tự khai giúp phân loại yêu cầu, không chứng minh danh tính.
function sourceOf(route, headers = {}, body = {}) {
  const ua = String(headers['user-agent'] || '');
  const client = /Edg\//i.test(ua) ? 'Edge' : /Chrome\//i.test(ua) ? 'Chrome/Chromium'
    : /Firefox\//i.test(ua) ? 'Firefox' : /Safari\//i.test(ua) ? 'Safari'
    : /powershell/i.test(ua) ? 'PowerShell' : /curl\//i.test(ua) ? 'curl'
    : /node|undici/i.test(ua) ? 'Node' : 'chưa rõ ứng dụng';
  const same = headers.origin && headers['sec-fetch-site'] === 'same-origin';
  const local = headers.origin ? 'có Origin nội bộ' : 'không có Origin';
  const ui = same && body?.control === 'qQuit' && ['/api/app/exit', '/api/app/cancel-exit'].includes(route);
  const page = typeof body?.page === 'string' && Object.hasOwn(pageNames, body.page) ? pageNames[body.page] : 'trang khác';
  const handle = typeof body?.view === 'string' && /^[a-f0-9]{8}$/.test(body.view) ? ' · cửa sổ ' + body.view : '';
  const action = body?.input === 'key' ? 'bàn phím' : body?.input === 'pointer' ? 'chuột/chạm' : 'chưa rõ thao tác';
  return [ui ? 'Giao diện · ' + page + handle + ' · ' + action : 'Yêu cầu cục bộ · ' + local,
    client, 'POST ' + route].join(' · ');
}

function recentExits(db) {
  const rows = db.db.prepare(`SELECT t,msg FROM logs
    WHERE t >= ? AND (msg GLOB '[[]Vòng đời app] *' OR msg = 'Mở app' OR msg LIKE 'Tắt app (%')
    ORDER BY t DESC, rowid DESC LIMIT 60`).all(Date.now() - 7 * 86400e3);
  return rows.map(({t,msg}) => ({t, msg:msg.startsWith(PREFIX) ? msg.slice(PREFIX.length)
    : msg === 'Mở app' ? 'Mở app · bản cũ' : 'Tắt app · bản cũ không xác minh nguồn gửi'}));
}

function createAppExit({poster, db, shutdown, version, now = Date.now, markQuit = () => {}}) {
  let pending = null;
  const who = 'Radar ' + version + ' · PID ' + process.pid;
  function record(message) {
    try { db.log('info', PREFIX + message + ' · ' + who); }
    catch { console.warn('Không ghi được nhật ký vòng đời app.'); }
  }
  function counts() {
    let active = 0, queued = 0;
    for (const runner of Object.values(poster.runners)) {
      if (runner.busy || runner.work || runner.cur) active++;
      queued += runner.queue?.length || 0;
    }
    return {active, queued, parked:Object.values(poster.runners).filter(r => r.updatePoint).length};
  }
  function state() {
    const {active,queued,parked} = counts();
    const busy = active + queued > 0;
    return {active, queued, busy, ...(poster.updating ? { parked } : {}), pending: pending && {
      id: pending.id, action:pending.action, requestedAt:pending.at, closing:pending.closing
    }};
  }
  const label = action => action === 'restart' ? 'khởi động lại' : action === 'save' ? 'lưu phiên và tắt app' : 'tắt app';
  function request(action, source) {
    // v5.32.3: Tắt app = tắt ngay, không ngoại lệ. Dừng mọi máy đăng, bỏ hàng đợi, đóng Chrome và thoát.
    // Khởi động lại để cập nhật và Lưu phiên rồi đóng vẫn chờ điểm dừng an toàn như cũ.
    if (action === 'quit') return quitNow(source);
    if (pending) {
      record('Giữ yêu cầu ' + pending.id + ', bỏ yêu cầu trùng ' + label(action) + ' · ' + source);
      return {ok:true, duplicate:true, ...state()};
    }
    const id = randomUUID().slice(0, 8);
    pending = {id, action, source, at:now(), closing:false};
    poster.draining = true;
    // 'save' (Lưu phiên và đóng Radar) chờ các phiên đã tạm dừng nằm trên đĩa như cũ; 'restart' bàn giao hàng đợi.
    poster.updating = action === 'restart' && !!poster.store;
    const view = state();
    record('Yêu cầu ' + label(action) + ' #' + id + ' · ' + source + ' · ' +
      view.active + ' đang chạy, ' + view.queued + ' đang chờ' +
      (poster.updating ? ' · chờ điểm dừng an toàn' : view.busy ? ' · chờ hoàn tất' : ''));
    return {ok:true, ...view};
  }
  function quitNow(source) {
    if (pending?.closing) return {ok:true, duplicate:true, ...state()};
    const view = state();
    const id = pending?.id || randomUUID().slice(0, 8);
    pending = {id, action:'quit', source, at:now(), closing:true};
    poster.draining = true;
    poster.updating = false;
    for (const runner of Object.values(poster.runners || {})) {
      runner.stopFlag = true;
      if (Array.isArray(runner.queue)) runner.queue.length = 0;
    }
    record('Tắt app ngay #' + id + ' · ' + source + ' · dừng ' + view.active + ' việc đang chạy, bỏ ' + view.queued + ' việc đang chờ');
    try { markQuit(now()); } catch { }
    shutdown(0);
    return {ok:true, ...state()};
  }
  function cancel(id, source) {
    if (!pending || pending.closing || id !== pending.id) {
      return {ok:false, ...state()};
    }
    record('Đã huỷ yêu cầu ' + label(pending.action) + ' #' + pending.id + ' · ' + source);
    pending = null;
    poster.draining = false;
    if (poster.updating) handoff.cancel(poster);
    return {ok:true, ...state()};
  }
  function poll() {
    if (!pending || pending.closing || now() - pending.at < 350) return;
    let detail = 'đã hết việc đăng';
    if (poster.updating) {
      if (!handoff.ready(poster)) return;
      try {
        detail = 'đã lưu ' + handoff.save(poster) + ' việc để tiếp tục';
      } catch {
        record('Không lưu được điểm tiếp tục, giữ Radar đang chạy');
        cancel(pending.id, 'Lỗi ghi dữ liệu cập nhật');
        return;
      }
    } else if (state().busy) {
      // Các phiên do người dùng tạm dừng đã nằm trên đĩa. Không đánh thức
      // chúng để thoát, chỉ chờ những việc đang chạy thật sự.
      if (Object.values(poster.runners).some(r=>r.busy || r.work || r.cur || (!r.hold && r.queue?.length))) return;
      detail='giữ các phiên đã tạm dừng';
    }
    // Không có await giữa lần kiểm tra cuối và khoá thoát. Không giới hạn thời gian chờ.
    pending.closing = true;
    record('Bắt đầu ' + label(pending.action) + ' #' + pending.id + ' · ' + pending.source + ' · ' + detail);
    shutdown(pending.action === 'restart' ? 75 : 0);
  }
  return {request, cancel, state, poll, record};
}

module.exports = {createAppExit, sourceOf, recentExits};
