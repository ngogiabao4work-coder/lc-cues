'use strict';

// Dùng lại nhịp kiểm tra phiên bản của Radar. Nhật ký chỉ tải khi mở.
(() => {
  const quit = $('#qQuit'), history = $('#exitHistory'), log = $('#exitLog');
  const view = crypto.randomUUID().slice(0, 8);
  const notice = document.createElement('div'), info = document.createElement('span');
  const action = document.createElement('button');
  notice.className = 'app-update';
  notice.setAttribute('role', 'status');
  action.type = 'button';
  action.id = 'exitAction';
  action.className = 'btn';
  notice.append(info, action);
  notice.hidden = true;
  document.body.appendChild(notice);
  let boot = 0, pending = null, checking = false, writing = false, revision = 0, historyVersion = 0;
  const oldServer = 'Bản đang chạy chưa hỗ trợ chờ tắt. Hãy chờ hết phiên và hàng đợi rồi chọn “Khởi động lại để cập nhật” ở đầu trang.';
  const source = e => ({control:'qQuit', page:tab, view,
    input:e.isTrusted ? (e.detail ? 'pointer' : 'key') : ''});

  function show(text, label, fn) {
    notice.hidden = !text;
    if (info.textContent !== text) info.textContent = text;
    action.hidden = !label;
    if (action.textContent !== (label || '')) action.textContent = label || '';
    action.onclick = fn ? ButtonUI.action(fn) : null;
  }
  async function loadHistory() {
    if (!history.open) return;
    const seq = ++historyVersion;
    try {
      const data = await api('/api/app/exit-log', 'GET', null, true);
      if (seq !== historyVersion) return;
      log.replaceChildren(...data.rows.map(row => {
        const line = document.createElement('div');
        line.textContent = new Date(row.t).toLocaleString('vi-VN') + ' · ' + row.msg;
        return line;
      }));
      if (!data.rows.length) log.textContent = 'Chưa có sự kiện.';
    } catch (error) {
      if (seq === historyVersion) log.textContent = error.message.includes('404') ? oldServer : 'Chưa tải được nhật ký. Hãy thử lại.';
    }
  }
  history.addEventListener('toggle', loadHistory);
  $('#exitRefresh').onclick = ButtonUI.action(loadHistory);

  function render(state) {
    const before = pending?.id;
    pending = state.pending;
    quit.disabled = !!pending;
    if (before !== pending?.id) loadHistory();
    if (!pending) return show('');
    const verb = pending.action === 'restart' ? 'khởi động lại' : pending.action === 'save' ? 'lưu phiên và tắt Radar' : 'tắt Radar';
    if (pending.closing || !state.busy) return show('Đang ' + verb + '…');
    const id = pending.id;
    if (pending.action === 'restart' && state.parked != null) {
      return show('Cập nhật Radar · Đã tạm dừng ' + state.parked + '/' + state.active +
        ' việc, giữ ' + state.queued + ' việc chờ. Radar tự chạy tiếp sau khi mở lại.',
        'Huỷ cập nhật', e => send('/api/app/cancel-exit', {...source(e), id}));
    }
    show('Chờ ' + state.active + ' việc đang chạy và ' + state.queued + ' việc trong hàng đợi trước khi ' + verb + '.',
      'Huỷ yêu cầu', e => send('/api/app/cancel-exit', {...source(e), id}));
  }
  async function send(path, data) {
    if (writing) return;
    writing = true;
    revision++;
    try {
      const state = await api(path, 'POST', data, true);
      render(state);
      if (!state.ok) flash('Yêu cầu đã thay đổi, không thể huỷ.', 5000, true);
      else if (data.id) flash('Đã huỷ yêu cầu. Radar tiếp tục nhận việc.');
    } catch {
      flash('Chưa xác nhận được lệnh. Hãy kiểm tra trạng thái Radar.', 6000, true);
    } finally { writing = false; }
  }
  quit.onclick = ButtonUI.action(async e => {
    let v;
    try { v = await api('/api/app/version', 'GET', null, true); }
    catch { return flash('Không kết nối được với Radar.', 5000, true); }
    // Trang mới có thể được tải trong khi tiến trình cũ vẫn phục vụ. Không gửi lệnh thoát kiểu cũ.
    if (!v.exit) return alert(oldServer);
    if (v.exit.pending) return render(v.exit);
    const detail = v.exit.busy ? 'Có ' + v.exit.active + ' việc đang chạy và ' + v.exit.queued + ' việc đang chờ. ' : '';
    if (confirm('Tắt Radar ngay?\n\n' + detail + 'Radar dừng mọi việc ngay lập tức (kể cả bài đang đăng dở), đóng trình duyệt Facebook rồi thoát. Lượt đang gửi dở sẽ chuyển sang cần đối soát.')) {
      await send('/api/app/exit', source(e));
    }
  });

  // Bản 5.6.0 trên máy có thể chạy ẩn. Chỉ cho người dùng chủ động cập nhật khi đã rảnh.
  const upgrade = $('#exitUpgrade');
  async function legacyIdle() {
    const data = await api('/api/post/state', 'GET', null, true);
    return Array.isArray(data.accs) && data.accs.every(a => a.busy === false && !a.cur && a.queue === 0)
      && Array.isArray(data.runs) && !data.runs.some(r => r.status === 'dang' || r.status === 'cho');
  }
  upgrade.onclick = ButtonUI.action(async () => {
    const busy = 'Radar còn việc đang chạy hoặc đang chờ. Chưa gửi lệnh khởi động lại.';
    try {
      if (!await legacyIdle()) return alert(busy);
      if (!confirm('Khởi động lại để dùng bản ' + UI_VERSION + '? Hãy lưu nội dung đang sửa và chờ lượt quét xong trước khi xác nhận.')) return;
      const v = await api('/api/app/version', 'GET', null, true);
      if (v.boot !== boot || v.version === UI_VERSION || v.restarting) return check();
      if (!await legacyIdle()) return alert(busy);
      await api('/api/app/restart', 'POST', {}, true);
      upgrade.hidden = true;
      show('Đã gửi yêu cầu cập nhật. Trang sẽ tự kết nối lại.');
    } catch { flash('Chưa xác nhận được trạng thái cập nhật. Hãy kiểm tra lại Radar.', 6000, true); }
  });

  async function check() {
    if (document.hidden || checking || writing) return;
    const seq = revision;
    const recoveryRevision = window.postRecovery?.revision;
    checking = true;
    try {
      const res = await fetch('/api/app/version', { cache:'no-store', signal:AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error();
      const v = await res.json();
      if (seq !== revision) return;
      if (boot && v.boot !== boot) {
        const typing = document.activeElement?.matches('input,textarea,select,[contenteditable]');
        if (typing || poEd || poCfgTouched) return show('Đã mở Radar ' + v.version + '.', 'Tải lại trang', () => location.reload());
        location.reload();
        return;
      }
      boot = v.boot;
      window.postRecovery?.render(v.recovery || [], recoveryRevision);
      upgrade.hidden = !['5.6.0','5.6.1'].includes(v.version) || !!v.restarting;
      if (v.exit) render(v.exit);
      else show(v.restarting ? 'Radar đang chờ cập nhật…' : '');
    } catch {
      if (boot && seq === revision) show(pending?.action !== 'restart' ?
        'Đã mất kết nối sau lệnh tắt. Mở lại Radar để tiếp tục.' : 'Chưa kết nối được với Radar. Trang sẽ tự kết nối lại.');
    } finally { checking = false; }
  }
  setInterval(check, 4000);
  document.addEventListener('visibilitychange', check);
  check();
})();
