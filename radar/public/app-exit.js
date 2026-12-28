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
  let boot = 0, pending = null, leaving = false, checking = false, writing = false, revision = 0, historyVersion = 0;
  const oldServer = 'Bản Radar đang chạy đã cũ, chưa hỗ trợ nút này. Hãy tắt hẳn Radar rồi mở lại để dùng bản mới.';
  const source = e => ({control:'qQuit', page:tab, view,
    input:e.isTrusted ? (e.detail ? 'pointer' : 'key') : ''});

  // Hỏi trước khi mất phần đang sửa. Đang tắt app hoặc đã bấm Tải lại trang thì không hỏi thêm.
  const unsaved = () => window.pricePanel?.unsaved() ? 'giá' : window.itemPanel?.unsaved() ? 'thay đổi'
    : poEd && poEd.savedState !== poDraftState() ? 'bài đang soạn' : window.ptUnsaved?.() ? 'bài tổng đang soạn'
    : poCfgTouched || settingEdits.size ? 'cài đặt' : '';
  // Chữ em đã gõ mà còn nằm trong ô đang hiện, như đơn bán hay hồ sơ khách. Có thì không tự tải lại trang.
  const typed = new Map();
  document.addEventListener('input', e => { if (e.isTrusted && e.target.matches('input,textarea')) typed.set(e.target, e.target.value); }, true);
  const typing = () => document.activeElement?.matches('input,textarea,select,[contenteditable]') || !!document.querySelector('dialog[open]')
    || [...typed].some(([el, value]) => value && el.isConnected && el.value === value && el.getClientRects().length);
  window.addEventListener('beforeunload', e => {
    if (!leaving && (!pending || pending.action === 'restart') && unsaved()) e.preventDefault();
  });
  function reload() {
    leaving = true;
    location.reload();
  }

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
      leaving = true;
      await send('/api/app/exit', source(e));
    }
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
        const left = unsaved();
        if (left || poEd || typing()) return show('Đã mở Radar ' + v.version + '.' +
          (left ? ' Còn '+left+' chưa lưu, tải lại sẽ mất.' : ''), 'Tải lại trang', reload);
        return reload();
      }
      boot = v.boot;
      leaving = false;
      // Máy chủ cũ hơn trang thì mở lại app, trang cũ hơn máy chủ thì chỉ cần tải lại trang.
      const gap = v.version.localeCompare(UI_VERSION, 'en', { numeric:true });
      $('#verAlert').classList.toggle('on', gap < 0);
      const ver = document.getElementById('appVer');
      if (ver) {
        const text = !gap ? 'Bản ' + v.version : 'Máy chủ ' + v.version + ' · giao diện ' + UI_VERSION + (gap < 0 ? ' (mở lại app)' : ' (tải lại trang)');
        if (ver.textContent !== text) ver.textContent = text;
        ver.classList.toggle('old', !!gap);
      }
      window.postRecovery?.render(v.recovery || [], recoveryRevision);
      if (v.exit) render(v.exit);
      else show(v.restarting ? 'Radar đang chờ cập nhật…' : '');
    } catch {
      if (boot && seq === revision) show(pending?.action !== 'restart' ?
        'Đã mất kết nối sau lệnh tắt. Mở lại Radar để tiếp tục.' : 'Chưa kết nối được với Radar. Trang sẽ tự kết nối lại.');
    } finally { checking = false; }
  }
  // v5.34.0: nút Cập nhật – hỏi máy chủ có bản mới trên GitHub không (máy chủ tự nhớ 15 phút)
  const upd = document.getElementById('appUpdate');
  let updInfo = null;
  async function checkUpdate(force = false) {
    if (!upd || document.hidden) return;
    try {
      const r = await fetch('/api/app/update' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!r.ok) return;
      updInfo = await r.json();
    } catch { return; }
    const i = updInfo, why = blocked(i);
    upd.disabled = !!i.running;
    upd.classList.toggle('why', !!why);
    if (i.running) { upd.hidden = false; upd.textContent = 'Đang tải bản mới…'; return; }
    if (i.lastError) { upd.hidden = false; upd.textContent = 'Cập nhật lỗi · thử lại'; upd.title = i.lastError; return; }
    upd.hidden = !why && !(i.behind > 0);
    upd.textContent = !why ? 'Cập nhật lên ' + i.latest : (i.error ? 'Chưa kiểm tra được bản mới' : 'Chưa lên được bản ' + i.latest) + ' · xem lý do';
    upd.title = why ? '' : i.behind + ' thay đổi mới trên GitHub';
  }
  // Có lý do thì nút chỉ để xem, không cập nhật.
  const blocked = i => i.running || i.lastError ? '' : i.error || (i.behind > 0 && i.dirty ? 'Tệp của app trên máy đã bị sửa, Radar không ghi đè.' : '');
  if (upd) upd.onclick = ButtonUI.action(async () => {
    if (!updInfo || updInfo.running) return;
    if (blocked(updInfo)) {
      await checkUpdate(true);   // hỏi lại ngay, lỡ mạng vừa có lại
      const why = blocked(updInfo);
      if (why) alert(why + '\n\nRadar đang chạy bản ' + updInfo.current + '.');
      return;
    }
    if (!confirm('Cập nhật LC Radar lên ' + updInfo.latest + '?\n\nRadar tải bản mới rồi tự khởi động lại khi rảnh. Các phiên đăng được giữ và chạy tiếp.')) return;
    try {
      const r = await api('/api/app/update', 'POST', { control: 'appUpdate' }, true);
      if (r.running) { upd.textContent = 'Đang tải bản mới…'; upd.disabled = true; flash('Đang tải bản mới. Radar sẽ tự khởi động lại, trang tự tải lại.', 8000); }
    } catch (e) { flash('Chưa cập nhật được: ' + e.message, 7000, true); }
    setTimeout(() => checkUpdate(), 5000);
  });
  checkUpdate();
  setInterval(() => checkUpdate(), 60e3);
  setInterval(check, 4000);
  document.addEventListener('visibilitychange', check);
  check();
})();
