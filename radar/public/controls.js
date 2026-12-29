'use strict';

// Một cách nói trạng thái quét cho mọi chỗ. Nhận một acc hoặc cả danh sách scanner.accounts.
const SCAN_HALTED = 'Đã dừng vì cảnh báo', SCAN_STOPPING = 'Đang dừng…';
function scanLabel(accs) {
  const list = [].concat(accs), on = list.filter(a => a.running && !a.alert);
  // Bấm "Đã xem" chỉ xoá lời cảnh báo, acc vẫn đang dừng cho tới khi quét lại hoặc tắt acc.
  if (!on.length) return list.some(a => a.alert || a.enabled && a.phase === SCAN_HALTED) ? SCAN_HALTED : 'Đang nghỉ';
  if (on.every(a => a.stopping)) return SCAN_STOPPING;
  if (on.every(a => a.waiting)) return 'Đang chờ quét';
  if (on.every(a => a.nextRoundAt > Date.now())) return 'Chờ vòng sau';
  return 'Đang quét';
}
const scanHalted = accs => accs.filter(a => scanLabel(a) === SCAN_HALTED).length;

function setupScanControls() {
  const SPD = {1:'rất chậm',2:'chậm (khuyên)',3:'vừa',4:'nhanh',5:'rất nhanh'};
  const CTL = ['mode','speed','maxPostsPerSource','maxMinutesPerSource','groupsPerRound','restMinMinutes','restMaxMinutes','repeatEveryMinutes','daysBack','homeMinutes'];
  const modeCls = () => { document.body.classList.toggle('mode-home', $('#c_mode').value === 'home'); document.body.classList.toggle('mode-feed', $('#c_mode').value === 'feed'); };
  $('#c_mode').addEventListener('change', modeCls);
  let ctlLoaded = false;
  const controlEdits = new Map();
  function editControl(input, key, id) {
    const previous = controlEdits.get(input)?.saving;
    const value = input.type === 'checkbox' ? input.checked : input.value;
    const edit = { key, id, value };
    controlEdits.set(input, edit);
    edit.saving = saveControl(input, edit, previous);
  }
  async function saveControl(input, edit, previous) {
    await previous;
    if (controlEdits.get(input) !== edit) return;
    try {
      const { key, id, value } = edit;
      if (id) {
        await api('/api/accounts', 'POST', { id, key, value });
      } else {
        const setting = key === 'mode' ? value : Number(value);
        if (key !== 'mode' && (!value.trim() || !Number.isFinite(setting) || setting < Number(input.min || 0))) {
          throw Error('Kiểm tra lại giá trị ở ô ' + input.closest('label').firstChild.textContent.trim() + '.');
        }
        await api('/api/settings', 'POST', { [key]:setting });
      }
      if (controlEdits.get(input) === edit) controlEdits.delete(input);
    } catch (error) {
      if (controlEdits.get(input) === edit) {
        edit.saving = null;
        flash(error.message || 'Chưa lưu được cài đặt quét.', 5000, true);
      }
    }
  }
  async function saveControls() {
    for (const [input, edit] of controlEdits) {
      edit.saving ??= saveControl(input, edit);
    }
    await Promise.all([...controlEdits.values()].map(edit => edit.saving));
    return controlEdits.size === 0;
  }
  CTL.forEach(key => $('#c_' + key).addEventListener('change', e => editControl(e.target, key)));
  $('#c_speed').addEventListener('input', () => $('#spdTxt').textContent = SPD[$('#c_speed').value]);
  $('#qStart').onclick = ButtonUI.action(async () => {
    if (!await saveControls()) return;
    await api('/api/scan/start', 'POST', {});
    await tick();
  });
  // ===== v1.8: chấm điểm tài khoản =====
  const MODE_S = { feed: 'Bảng tin nhóm', groups: 'Từng nhóm', home: 'Trang cá nhân' };
  let scT = 0;
  async function loadScores(force) {
    if (!force && Date.now() - scT < 30000) return; scT = Date.now();
    const d = await api('/api/accscores?days=' + $('#sc_days').value);
    const pct = v => v === null || v === undefined ? '–' : v + '%';
    $('#scBody').innerHTML = d.rows.map(x => `<tr><td><b>${esc(x.name)}</b>${x.enabled ? '' : ' <span class="mut">(tắt)</span>'}</td><td class="mut">${MODE_S[x.mode] || 'Theo chung'}</td>
      <td class="num">${x.hours}</td><td class="num">${x.read}</td><td class="num">${x.new}</td><td class="num">${x.mua}</td><td class="num">${pct(x.newPct)}</td><td class="num">${pct(x.junkPct)}</td>
      <td class="num">${x.perHour ?? '–'}</td><td>${x.score === null ? '<span class="mut">–</span>' : `<span class="score ${x.score >= 7 ? 'g' : x.score >= 4 ? 'y' : 'r'}">${x.score}</span>`}</td><td class="mut">${esc(x.note)}</td></tr>`).join('');
    const c = await api('/api/clean');
    $('#cleanInfo').innerHTML = c.cleanDays ? `· <b>Dọn kho:</b> tự xoá bài trùng / bài ẩn cũ hơn ${c.cleanDays} ngày (giữ bài MUA/BÁN, Dealer, thùng rác). Đã xoá ${c.deleted} bài${c.pending ? `, sắp xoá ${c.pending}` : ''}.` : '· Dọn kho đang tắt.';
  }
  $('#sc_days').onchange = () => loadScores(true);
  $('#ctl_scores').ontoggle = e => { if (e.target.open) loadScores(); };
  // ===== v1.7: tài khoản quét =====
  const MODE_L = { '': 'Theo cài đặt chung', feed: 'Bảng tin nhóm', groups: 'Từng nhóm trong danh sách', home: 'Trang cá nhân' };
  let accDrawn = false;
  function drawAccRows(accs) {
    $('#accBody').innerHTML = accs.map(a => `<div class="ctl-account" data-id="${a.id}">
      <details>
        <summary><b data-keep-text>${esc(a.name)}</b><span class="mut" id="as_${a.id}">…</span></summary>
        <div class="ctl-edit">
          <label><input type="checkbox" class="a_en" ${a.enabled ? 'checked' : ''}> Bật khi quét chung</label>
          <label class="f">Tên tài khoản<input type="text" class="a_name" maxlength="30" value="${esc(a.name)}"></label>
          <label class="f">Nguồn quét<select class="a_mode">${Object.entries(MODE_L).map(([k, v]) => `<option value="${k}"${a.mode === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="f">Tốc độ<select class="a_speed"><option value="">Chung</option>${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${String(a.speed) === String(n) ? ' selected' : ''}>${n} – ${SPD[n]}</option>`).join('')}</select></label>
          <div class="row"><button class="btn" data-a="open">Đăng nhập</button><button class="btn" data-a="close">Đóng</button></div>
        </div>
        <p class="mut">Mỗi tài khoản dùng một cửa sổ Chrome riêng. Đăng nhập Facebook trước khi bật. Nguồn và tốc độ riêng áp dụng ở chế độ Tuỳ chỉnh.</p>
      </details>
      <button class="btn" data-a="start" disabled>Quét</button>
      <button class="btn stop" data-a="stop" data-confirm="Dừng quét tài khoản này?" hidden>Dừng</button>
    </div>`).join('');
    $$('#accBody .ctl-account').forEach(row => {
      const id = row.dataset.id;
      for (const [selector, key] of [['.a_en','enabled'],['.a_name','name'],['.a_mode','mode'],['.a_speed','speed']]) {
        row.querySelector(selector).addEventListener('change', e => editControl(e.target, key, id));
      }
      row.querySelectorAll('button').forEach(b => b.onclick = ButtonUI.action(async () => {
        const act = { open: '/api/browser/open', close: '/api/browser/close', start: '/api/scan/start', stop: '/api/scan/stop' }[b.dataset.a];
        if (b.dataset.a === 'start' && !await saveControls()) return;
        await api(act, 'POST', { acc:id });
        await tick();
      }));
    });
    accDrawn = true;
  }
  function drawAccStatus(list) {
    for (const a of list || []) {
      const el = $('#as_' + a.id);
      if (!el) continue;
      const row = el.closest('.ctl-account');
      const name = row.querySelector('summary b');
      if (name.textContent !== a.name) name.textContent = a.name;
      const label = scanLabel(a), found = (a.session?.new || 0) + ' bài mới';
      const detail = label === SCAN_HALTED ? [a.alert || a.browserOpen && 'trình duyệt còn mở']
        : label === 'Đang quét' ? [/^Nghỉ |mở lại/.test(a.phase) ? a.phase : a.source, a.sourcesTotal ? a.sourceIdx + '/' + a.sourcesTotal : '', found, a.blind]
        : label === 'Chờ vòng sau' ? [ctlDateTime.format(a.nextRoundAt), found, a.blind]
        : [!a.running && a.browserOpen && a.phase];
      const status = [label === 'Đang nghỉ' && !a.enabled ? 'Tắt quét chung' : label, ...detail].filter(Boolean).join(' · ');
      if (el.textContent !== status) el.textContent = status;
      el.classList.toggle('down', !!a.alert || !!a.blind);
      el.classList.toggle('up', !a.alert && !a.blind && a.running);
      row.querySelector('[data-a=open]').disabled = a.running || a.browserOpen;
      row.querySelector('[data-a=close]').disabled = a.running || !a.browserOpen;
      const start = row.querySelector('[data-a=start]'), stop = row.querySelector('[data-a=stop]');
      const focused = document.activeElement === start || document.activeElement === stop;
      start.disabled = start.hidden = !!a.running;
      stop.hidden = !a.running;
      stop.disabled = !a.running || a.stopping;
      start.setAttribute('aria-label', 'Quét ' + a.name);
      stop.setAttribute('aria-label', 'Dừng quét ' + a.name);
      if (focused) (a.running ? stop : start).focus({preventScroll:true});
    }
  }
  const custom = $('#ctl_custom');
  let preset, revision = 0, savingPreset = false;
  function selectPreset(value, expand = false) {
    preset = value;
    for (const el of $$('#sp_box input')) el.checked = el.value === value;
    custom.hidden = value !== '';
    if (custom.hidden || expand) custom.open = !custom.hidden;
  }
  async function spLoad() {
    if (savingPreset) return;
    const request = ++revision;
    try {
      const r = await api('/api/scan/preset', 'GET', null, true);
      if (revision !== request) return;
      selectPreset(r.preset);
      const y = r.yield, g = r.groups || {};
      $('#sp_stat').textContent = `Hôm nay: đọc ${y.read.toLocaleString('vi-VN')} lượt, ${y.new.toLocaleString('vi-VN')} bài mới → tỉ lệ hữu ích ${y.pct ?? '–'}%`
        + (y.accs.length ? ' (' + y.accs.map(a => `${a.acc}: ${a.pct ?? '–'}%`).join(' · ') + ')' : '') + ` · đang quét ${g.on_ || 0}/${g.n || 0} nhóm`;
    } catch {
      if (revision === request) $('#sp_stat').textContent = 'Chưa tải được thông tin chế độ quét.';
    }
  }
  $('#sp_box').addEventListener('change', async e => {
    if (e.target.name !== 'sp') return;
    const value = e.target.value;
    revision++;
    savingPreset = true;
    for (const el of $$('#sp_box input')) el.disabled = true;
    try {
      await api('/api/scan/preset', 'POST', { preset: value });
      selectPreset(value, true);
      flash('Đã đổi chế độ quét, áp dụng từ vòng quét sau');
    } catch (err) {
      selectPreset(preset);
      flash(err.message, 2500, true);
    } finally {
      savingPreset = false;
      for (const el of $$('#sp_box input')) el.disabled = false;
      if (document.activeElement === document.body) e.target.focus({preventScroll:true});
      spLoad();
    }
  });
  spLoad(); setInterval(() => { if (tab === 'ctl') spLoad(); }, 60000);
  $('#qStop').onclick = ButtonUI.action(() => api('/api/scan/stop', 'POST').then(tick));
  $('#bSnap').onclick = ButtonUI.action(async () => { const r = await api('/api/debug/snapshot', 'POST'); alert('Đã lưu: ' + r.file + '\n' + JSON.stringify(r.counts) + '\n\nGửi file này cho chị để chị sửa bộ đọc.'); });
  function render(settings, scanner) {
    if (!accDrawn && settings.accounts) drawAccRows(settings.accounts);
    if (!ctlLoaded) {
      for (const key of CTL) $('#c_' + key).value = settings[key];
      $('#spdTxt').textContent = SPD[settings.speed];
      $('#m_min').value = settings.mktMinBan;
      modeCls();
      ctlLoaded = true;
    }
    if (preset === undefined && !savingPreset) selectPreset(settings.scanPreset || '');
    if (tab === 'ctl') {
      if ($('#ctl_scores').open) loadScores();
      drawAccStatus(scanner.accounts);
    }
    const label = scanLabel(scanner.accounts), on = scanner.accounts.filter(a => a.running), halted = scanHalted(scanner.accounts);
    const place = label !== 'Đang quét' ? '' : on.length > 1 ? on.length + ' tài khoản'
      : on[0].sourcesTotal ? on[0].sourceIdx + '/' + on[0].sourcesTotal : on[0].sourceIdx ? 'lượt ' + on[0].sourceIdx : '';
    $('#pill').textContent = [label, place].join(' ').trim() + (halted && label !== SCAN_HALTED ? ' · ' + halted + ' acc bị dừng' : '');
    $('#pill').classList.toggle('run', on.length > 0);
    $('#pill').classList.toggle('halt', halted > 0);
    $('#qStart').disabled = scanner.accounts.every(a => a.running || !a.enabled);
    $('#qStop').disabled = !scanner.running || label === SCAN_STOPPING;
  }
  return {render};
}
