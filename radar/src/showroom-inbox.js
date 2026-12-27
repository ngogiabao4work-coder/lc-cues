'use strict';

const { changes, filters } = require('./showroom/validation');

function error(http, message) {
  return Object.assign(Error(message), { http });
}

function adminOrigin(env) {
  let url;
  try { url = new URL(env.LC_SHOWROOM_URL); }
  catch { return null; }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
  return url.origin + '/api/showroom/admin/';
}

function requestPath(id) {
  if (typeof id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)) {
    throw error(400, 'Mã yêu cầu không hợp lệ.');
  }
  return 'requests/' + id;
}

// Khóa chỉ tồn tại trong tiến trình Radar. Không nhận URL, phương thức hay header từ trình duyệt.
function createInbox(env = process.env, publicDir) {
  const base = adminOrigin(env);
  const token = env.LC_SHOWROOM_ADMIN_TOKEN;
  const ready = base && typeof token === 'string' && /^[\x21-\x7e]{32,256}$/.test(token);
  async function call(path, patch, photo = false) {
    if (!ready) throw error(503, 'Chưa kết nối hộp thư. Kiểm tra LC_SHOWROOM_URL và LC_SHOWROOM_ADMIN_TOKEN trước khi mở Radar.');
    const headers = { Authorization: 'Bearer ' + token };
    if (patch) headers['Content-Type'] = 'application/json';
    try {
      const response = await fetch(base + path, {
        redirect:'error', signal:AbortSignal.timeout(10000), headers,
        method:patch ? 'PATCH' : 'GET', body:patch ? JSON.stringify(patch) : undefined
      });
      if (!response.ok) {
        await response.body?.cancel();
        const messages = {
          400:'Kiểm tra bộ lọc, trạng thái và nội dung phản hồi.',
          401:'Khóa quản trị hộp thư chưa đúng.',
          404:'Không tìm thấy yêu cầu hoặc ảnh. Hãy làm mới danh sách.',
          409:'Trạng thái hoặc kho vừa thay đổi. Tải lại yêu cầu trước khi lưu.',
          429:'Đang có nhiều lượt truy cập. Thử lại sau ít phút.',
          503:'Máy chủ đang cập nhật kho. Thử lại sau.'
        };
        throw error(response.status, messages[response.status] || 'Máy chủ chưa xử lý được yêu cầu.');
      }
      const mime = response.headers.get('content-type')?.split(';')[0];
      if (mime !== (photo ? 'image/jpeg' : 'application/json')) {
        await response.body?.cancel();
        throw error(502, 'Kiểm tra địa chỉ dịch vụ nhận yêu cầu của website.');
      }
      if (photo) return Buffer.from(await response.arrayBuffer());
      const data = await response.text();
      if (data.includes(token)) throw error(502, 'Phản hồi từ máy chủ không hợp lệ.');
      return JSON.parse(data);
    } catch (e) {
      if (e.http) throw e;
      throw error(502, 'Chưa kết nối được máy chủ showroom. Kiểm tra mạng và thử lại.');
    }
  }

  // So sánh theo yêu cầu. Chỉ đọc bản dựng công khai, tránh truy vấn Drive
  // hoặc Notion trong lúc nhân viên đang trả lời khách.
  async function compareCatalog() {
    const remote = await call('catalog');
    const local = publicDir && require('./showroom/public').catalogReader(publicDir)()?.available;
    if (!local) throw error(503, 'Hãy tạo bản xem thử trên máy trước khi đối chiếu.');
    if (!Array.isArray(remote?.products)) throw error(502, 'Chưa đọc được kho máy chủ.');
    const online = new Map();
    for (const item of remote.products) {
      if (!/^K?\d{1,9}$/.test(item?.code) || online.has(item.code) || typeof item.name !== 'string' ||
          (item.displayPrice !== null && !Number.isSafeInteger(item.displayPrice))) {
        throw error(502, 'Kho máy chủ chưa hợp lệ. Hãy thử lại.');
      }
      online.set(item.code,item);
    }
    const rows = [];
    for (const code of new Set([...local.keys(), ...online.keys()])) {
      const here = local.get(code);
      const there = online.get(code);
      const reasons = [];
      if (!there) reasons.push('Chỉ có trên máy');
      else if (!here) reasons.push('Chỉ có trên máy chủ');
      else {
        if (!here.unitKey || !there.unitKey) reasons.push('Thiếu khóa đối chiếu');
        else if (here.unitKey !== there.unitKey) reasons.push('Khác cây');
        if (here.displayPrice !== there.displayPrice) reasons.push('Khác giá');
        if (here.name !== there.name) reasons.push('Khác tên');
      }
      const info = item => item ? {name:item.name,price:item.displayPrice} : null;
      if (reasons.length) rows.push({code,reasons,local:info(here),remote:info(there)});
    }
    rows.sort((a,b) => a.code.localeCompare(b.code,'vi',{numeric:true}));
    return {local:local.size, remote:online.size, rows};
  }

  async function handle(input) {
    if (input?.action === 'compare') return compareCatalog();
    if (input?.action === 'stats') return call('stats');
    if (input?.action === 'detail') return call(requestPath(input.id));
    try {
      if (input?.action === 'list') {
        const params = new URLSearchParams();
        for (const key of ['kind','status','q','code','limit','offset']) {
          if (input[key] != null) params.set(key, input[key]);
        }
        filters(params);
        return call('requests?' + params);
      }
      if (input?.action === 'update') {
        const patch = changes(input);
        if (patch.updatedAt === undefined) throw error(400, 'Tải lại yêu cầu trước khi lưu.');
        return call(requestPath(input.id),patch);
      }
    } catch (e) {
      if (e.status === 400) throw error(400,e.message);
      throw e;
    }
    throw error(400, 'Thao tác hộp thư chưa hợp lệ.');
  }
  function photo(params) {
    const index = params.get('index');
    if (!/^[0-3]$/.test(index)) throw error(400, 'Vị trí ảnh không hợp lệ.');
    return call(requestPath(params.get('id')) + '/photos/' + index, undefined, true);
  }
  return { handle, photo, waiting: waitingCount(handle) };
}

// Số yêu cầu mới cho Trang chủ. Trả ngay số đã biết và hỏi lại máy chủ ở nền, Trang chủ không phải chờ mạng.
const FRESH = 5 * 60_000, RETRY = 60 * 60_000;
function waitingCount(handle, now = Date.now) {
  let count = 0, next = 0, connected = false;
  const read = () => {
    if (now() >= next) {
      next = now() + FRESH;
      Promise.resolve().then(() => handle({action:'stats'})).then(
        report => { count = Number(report?.byStatus?.new) || 0; connected = true; },
        // Chưa cấu hình showroom hoặc mất mạng thì không báo gì ở Trang chủ, lâu lâu mới thử lại.
        () => { count = 0; connected = false; next = now() + RETRY; });
    }
    return count;
  };
  // Đã hỏi được máy chủ lần gần nhất: phân biệt "không có yêu cầu" với "chưa kết nối".
  read.connected = () => connected;
  return read;
}

// Lần khởi động lại từ file BAT có thể thiếu môi trường của shortcut Windows.
// Chỉ đọc khóa đã bảo vệ của tài khoản hiện tại khi mở Hộp thư.
async function readWindowsKey() {
  const path = require('node:path');
  const { execFile } = require('node:child_process');
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$env:PSModulePath = Join-Path $PSHOME 'Modules'",
    "$keyPath = Join-Path $env:LOCALAPPDATA 'LC-Radar\\showroom.dpapi'",
    '$secure = Get-Content -LiteralPath $keyPath -Raw | ConvertTo-SecureString',
    "[System.Net.NetworkCredential]::new('', $secure).Password"
  ].join('\n');
  return new Promise(resolve => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide:true, timeout:6000, maxBuffer:4096 }, (err, output) => resolve(err ? '' : output.trim()));
  });
}

function createDesktopInbox(env, publicDir, platform = process.platform, readKey = readWindowsKey) {
  if (platform !== 'win32' || env.LCR_TEST || env.NODE_TEST_CONTEXT || env.LCR_DATA_DIR ||
      Number(env.PORT || 5177) !== 5177 || env.LC_SHOWROOM_URL || env.LC_SHOWROOM_ADMIN_TOKEN) {
    return createInbox(env, publicDir);
  }
  let loading;
  async function openInbox() {
    const key = await readKey();
    if (!/^[a-f0-9]{64}$/i.test(key)) {
      loading = undefined;
      throw error(503, 'Chưa kết nối hộp thư. Kiểm tra cấu hình showroom của tài khoản Windows.');
    }
    return createInbox({LC_SHOWROOM_URL:'https://showroom.lccues.com', LC_SHOWROOM_ADMIN_TOKEN:key}, publicDir);
  }
  function connect() {
    if (!loading) loading = openInbox();
    return loading;
  }
  const handle = async input => (await connect()).handle(input);
  return {
    handle, waiting: waitingCount(handle),
    async photo(params) { return (await connect()).photo(params); }
  };
}

module.exports = { createInbox, createDesktopInbox, waitingCount };
