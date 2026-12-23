/* =====================================================================
   LC Radar v3.4 – 🗓 LỊCH ĐĂNG (tab con đầu tiên của Đăng bài)
   Hai chế độ: Ngày (danh sách từng tài khoản) và Tuần (lưới giờ, kéo để đổi giờ). Phần dựng hình ở post-day.js.
   nhưng nối thẳng với máy đăng: mỗi khối là 1 lượt THẬT – giờ em chọn, phiên máy tự xếp (đã chốt món → nhóm), đăng ngay / chạy thử –
   kèm tình trạng: đang chờ, đang đăng (nhóm mấy / tên nhóm), xong, lỡ giờ, lỗi.
   Dùng chung hàm của trang chính: $, $$, esc, api, flash, PO, loadPost, poEdit, poNow, poSubGo, POST_ST, poTag, tab, poSub.
   ===================================================================== */
(() => {
  const DAY = 86400e3, DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], DL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const KIND = { lich: 'Giờ em chọn', phien: 'Máy tự xếp', ngay: 'Đăng ngay', thu: 'Chạy thử' };
  const pad = n => String(n).padStart(2, '0');
  const fmt = m => { m = Math.round(m); return pad(Math.floor(((m % 1440) + 1440) % 1440 / 60)) + ':' + pad(((m % 60) + 60) % 60); };
  const minOf = t => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
  const dkey = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const accs = () => (PO && PO.settings && PO.settings.accs) || [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }, { id: 'er', name: 'Eric Ngô' }];
  const accIdx = id => Math.max(0, accs().findIndex(a => a.id === id));
  const accCol = id => ['var(--ball1)', 'var(--ball2)', 'var(--ball3)'][accIdx(id) % 3];
  const accChip = id => `--c:${accCol(id)};--i:${accIdx(id) % 3 ? 'var(--white)' : 'var(--badge-ink)'}`;
  const aName = id => (accs().find(a => a.id === id) || { name: id || '—' }).name;
  const dur = m => m >= 60 ? Math.floor(m / 60) + ' giờ' + (m % 60 ? ' ' + (m % 60) + ' phút' : '') : m + ' phút';

  let CAL = null, pcAcc = 'all', pcWk = 0, pcFull = false, pcDrag = null, pcJust = false, pcOpenKey = null, pcBusy = false, pcScrolled = false;
  // pcDow: ngày đang xem trong tuần (0 = Thứ 2). null là hôm nay, tự sang ngày mới lúc 0h.
  let pcView = 'day', pcDow = null;
  const pcOpened = new Set(), narrow = matchMedia('(max-width: 740px)');
  // Bản nháp ở ô mục tiêu chỉ thuộc tài khoản đang nhập, kể cả khi đổi tab trong lúc lưu.
  const targetDrafts = new Map();
  let targetSaving = false;
  try { pcAcc = localStorage.getItem('lcr_pcacc') || 'all'; pcFull = localStorage.getItem('lcr_pcfull') === '1'; pcView = localStorage.getItem('lcr_pcview') === 'week' ? 'week' : 'day'; } catch { }
  // v4.3.24: lịch hiện theo "ngày đăng" thật: từ 1 tiếng trước giờ bắt đầu được chạy tới phiên muộn nhất (phiên lố qua 0h vẫn nằm ở cột ngày hôm trước, không bị mất)
  const tmOf = t => { const [a, b] = String(t || '').split(':').map(Number); return a * 60 + (b || 0); };
  const cutM = () => pcFull || !CAL ? 0 : Math.max(0, Math.floor(tmOf((CAL.win || [])[0] || '06:00') / 60) * 60 - 60);
  const evPos = t => { const m = minOf(t), c = cutM(); return m < c ? { dk: dkey(t - DAY), m: m + 1440 } : { dk: dkey(t), m }; };
  const range = () => {
    if (pcFull || !CAL) return [0, 1440];
    const c = cutM(); let b = tmOf((CAL.win || [])[1] || '23:59');
    const d0 = dayStart(0).getTime(), d7 = d0 + 7 * DAY + c * 60e3;
    for (const e of CAL.events || []) { if (e.start < d0 || e.start >= d7) continue; const p = evPos(e.start); b = Math.max(b, p.m + Math.max(10, (e.end - e.start) / 60e3)); }
    return [c, Math.min(c + 1440, Math.ceil(b / 60) * 60 + 30)];
  };
  const HH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pc-hh')) || 50;
  const monday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + pcWk * 7); return d; };
  const dayStart = k => { const d = new Date(CAL.from); d.setDate(d.getDate() + k); return d; };
  const todayDow = () => (new Date().getDay() + 6) % 7;
  const selDow = () => pcDow ?? (pcWk ? 0 : todayDow());
  const selDay = () => { const d = monday(); d.setDate(d.getDate() + selDow()); return d; };
  // Lịch tải 8 ngày: đêm Chủ nhật có thể lố qua 0h Thứ 2 tuần sau. Lưới lấy tới hết ngày đăng Chủ nhật, còn đếm phiên và tìm giờ trống chỉ tính trong tuần.
  const weekEnd = () => dayStart(7).getTime();
  const inWeek = () => { const end = weekEnd(); return CAL.events.filter(e => (e.plannedAt || e.start) < end); };
  const mine = () => { if (!CAL) return []; const end = weekEnd() + cutM() * 60e3; return CAL.events.filter(e => e.start < end && (pcAcc === 'all' || e.acc === pcAcc)); };
  const live = e => { if (!CAL) return null; const L = CAL.live[e.acc]; if (!L || !L.busy || !L.cur) return null;
    if (e.run && L.cur.runId === e.run.id) return L; if (e.planId && L.cur.planId === e.planId) return L; return null; };
  /* tình trạng 1 khối → lớp CSS + chữ ngắn */
  function stateOf(e) {
    const L = live(e), r = e.run, now = Date.now();
    if (L) return { cls: 'run', txt: `ĐANG ĐĂNG ${L.cur.i}/${L.cur.n}`, c: 'var(--ball1)' };
    if (e.type === 'phien' && e.status === 'xoa') return { cls: 'gone', txt: 'EM ĐÃ BỎ', c: 'var(--mut)' };
    if (r) {
      if (r.status === 'xong') return { cls: 'done', txt: `XONG · ${r.ok} đã xác nhận${r.pending ? ' · ' + r.pending + ' chờ duyệt' : ''}${r.uncertain ? ' · ' + r.uncertain + ' cần đối soát' : ''}${r.fail ? ' · ' + r.fail + ' lỗi/bỏ qua' : ''}`, c: 'var(--mua)' };
      if (r.status === 'dang') return { cls: 'run', txt: `ĐANG ĐĂNG ${r.ok + r.pending + (r.uncertain || 0) + r.fail}/${r.total}`, c: 'var(--ball1)' };
      if (r.status === 'cho') return { cls: '', txt: 'ĐANG CHỜ MÁY', c: 'var(--hoi)' };
      const T = { lo: 'LỠ GIỜ', loi: 'LỖI', chan: 'FB CẢNH BÁO', dung: 'DỪNG GIỮA CHỪNG', bo: 'BỎ QUA' };
      return { cls: 'miss', txt: T[r.status] || r.status.toUpperCase(), c: 'var(--ban)' };
    }
    if (e.type === 'phien') { if (e.status === 'xong') return { cls: 'done', txt: `XONG · ${e.done} nhóm`, c: 'var(--mua)' };
      if (e.status === 'bo') return { cls: 'miss', txt: 'BỎ', c: 'var(--ban)' }; if (e.status === 'dang') return { cls: 'run', txt: 'ĐANG ĐĂNG', c: 'var(--ball1)' }; }
    if (e.end < now) return { cls: 'miss', txt: 'KHÔNG CHẠY', c: 'var(--ban)' };
    return { cls: '', txt: '', c: 'var(--mut)', wait: CAL.on ? 'Chưa tới giờ – tới giờ máy tự đăng (app phải đang mở)' : 'Chưa tới giờ · ô "Bật tự chạy" đang TẮT nên tới giờ máy sẽ KHÔNG đăng' };
  }
  const canDrag = e => e.start > Date.now() + 60e3 && ((e.type === 'lich' && !e.run && !e.old) || (e.type === 'phien' && e.status === 'cho' && !e.run));

  const rendered = new WeakMap();
  let quietRender = false, detailRequest = 0, returnFocus = null;
  function renderHTML(el, html) {
    if (rendered.get(el) === html || (quietRender && el.contains(document.activeElement))) return false;
    el.innerHTML = html;
    rendered.set(el, html);
    return true;
  }

  let pcReload = false;
  async function pcLoad(quiet) {
    if (pcBusy) { if (!quiet) pcReload = true; return; }
    pcBusy = true;
    try {
      if (!PO) await loadPost(true);
      const from = monday().getTime();
      const current = CAL?.from === from && (!CAL.daily?.refreshAt || CAL.daily.refreshAt > Date.now());
      const prior = current ? CAL : null;
      const keys = prior?.parts?.map(p => p.key).join(',') || '';
      const url = versionedPath('/api/post/calendar?from=' + from + '&days=8&parts=' + encodeURIComponent(keys), prior?.v);
      const next = await api(url, 'GET', null, quiet);
      if (from !== monday().getTime()) return;
      if (next.same) { renderStats(); renderDay(); renderItems(); return; }
      CAL = mergeCalendarDays(prior, next);
      pcRender(!!quiet);
      const dialog = $('#pc_dlg'), focused = document.activeElement;
      if (pcOpenKey && !dialog.hidden && !(dialog.contains(focused) && (quiet || focused.matches('input,textarea,select')))) {
        await pcOpen(pcOpenKey, true);
      }
      if (!pcScrolled) { pcScrolled = true; pcScrollTo(evPos(Date.now()).m - 90); }
    } catch (e) {
      if (!CAL) renderHTML($('#pc_stats'), '<p class="mut" role="status">Chưa tải được lịch. App sẽ thử lại.</p>');
      if (!quiet) console.warn(e);
    }
    finally {
      pcBusy = false;
      if (pcReload) { pcReload = false; queueMicrotask(() => pcLoad()); }
    }
  }
  function pcRender(quiet = false) {
    if (!CAL) return;
    quietRender = quiet;
    try { renderTabs(); renderStats(); renderTarget(CAL.daily); renderView(); renderItems(); navDot(); }
    finally { quietRender = false; }
  }

  /* v4.3.33: mục tiêu riêng từng acc – chỉ hiện khi đang xem 1 tài khoản */
  function renderTarget(daily) {
    const form = $('#pc_target');
    form.hidden = pcAcc === 'all';
    if (!daily || pcAcc === 'all') return;
    const row = (daily.byAcc || {})[pcAcc] || {};
    $('#pc_targetLbl').textContent = 'Mục tiêu gửi mỗi ngày · ' + aName(pcAcc);
    const input = $('#pc_targetValue');
    const value = targetDrafts.get(pcAcc) ?? String(row.target || 0);
    if (input.value !== value) input.value = value;
    $('#pc_targetSave').disabled = targetSaving;
    const total = (row.sent || 0) + (row.auto || 0) + (row.manual || 0);
    let note = '';
    if (row.target && row.limit < row.target) note = `Mức an toàn tuần này của ${aName(pcAcc)} là ${row.limit} nhóm/ngày, máy chỉ xếp tới ${row.limit}. Mức tự tăng 30% sau mỗi tuần không bị Facebook cảnh báo.`;
    else if (row.target && total < row.target) {
      const info = (daily.notes || {})[pcAcc] || {};
      const parts = [];
      if (info.missed) parts.push(`${info.missed} lượt bị bỏ vì quá giờ (app tắt, máy ngủ hoặc tạm dừng)`);
      if (info.why) parts.push(info.why);
      note = `Hôm nay xếp được ${total}/${row.target}, thiếu ${row.target - total}: ${parts.join('; ') || 'hết nhóm tới hạn hoặc hết khung giờ'}.`;
    }
    const line = $('#pc_targetPlan');
    if (line.textContent !== note) line.textContent = note;
  }

  $('#pc_targetValue').addEventListener('input', e => targetDrafts.set(pcAcc, e.target.value));
  $('#pc_target').addEventListener('submit', async e => {
    e.preventDefault();
    if (targetSaving || pcAcc === 'all' || !CAL?.daily) return;
    const account = pcAcc;
    targetSaving = true;
    const input = $('#pc_targetValue'), button = $('#pc_targetSave');
    input.disabled = true;
    button.disabled = true; ButtonUI.busy(button, true);
    try {
      const result = await api('/api/post/calendar/target', 'POST', { acc: account, target: input.valueAsNumber }, true);
      targetDrafts.delete(account);
      if (CAL) CAL.daily = result.daily;
      flash(typeof poPlanMsg === 'function' ? poPlanMsg(result.report) : 'Đã lưu mục tiêu và xếp lại lịch');
    } catch (err) { flash(err.message); }
    finally { targetSaving = false; input.disabled = false; ButtonUI.busy(button, false); button.disabled = false; }
    if (CAL) { renderTarget(CAL.daily); renderStats(); }
    await pcLoad();
  });

  function renderTabs() {
    const cnt = id => inWeek().filter(e => (id === 'all' || e.acc === id) && e.start >= Date.now() - 3600e3 && !['gone'].includes(stateOf(e).cls)).length;
    const html = [['all', 'Tất cả']].concat(accs().map(a => [a.id, a.name])).map(([id, n]) =>
      `<button role="tab" aria-selected="${pcAcc === id}" data-a="${esc(id)}">${id === 'all' ? '' : PostDay.who(id, viewCtx())}${esc(n)}<small>${cnt(id)}</small></button>`).join('');
    if (renderHTML($('#pc_tabs'), html)) $$('#pc_tabs button').forEach(b => b.onclick = () => { pcAcc = b.dataset.a; try { localStorage.setItem('lcr_pcacc', pcAcc); } catch { } pcRender(); });
    const day = pcView === 'day', d = selDay(), isToday = dkey(d) === dkey(Date.now()), md = t => t.getDate() + '/' + (t.getMonth() + 1);
    if (day) $('#pc_wk').textContent = (isToday ? 'Hôm nay, ' + DN[d.getDay()] : DL[d.getDay()] + ',') + ' ' + md(d);
    else {
      const m = new Date(CAL.from), s = new Date(CAL.from + 6 * DAY + 3 * 3600e3);
      $('#pc_wk').textContent = `${pcWk === 0 ? 'Tuần này' : pcWk === 1 ? 'Tuần sau' : pcWk === -1 ? 'Tuần trước' : 'Tuần'} ${md(m)} – ${md(s)}`;
    }
    for (const [id, name] of [['#pc_prev', 'trước'], ['#pc_next', 'sau']]) { const label = (day ? 'Ngày ' : 'Tuần ') + name; $(id).title = label; $(id).setAttribute('aria-label', label); }
    $$('#pc_view button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === pcView)));
    { const [r0, r1] = range(); $('#pc_range').textContent = pcFull ? 'Theo giờ đăng' : 'Cả ngày'; $('#pc_range').title = pcFull ? 'Hiện từ giờ bắt đầu chạy tới phiên muộn nhất' : 'Đang hiện ' + fmt(r0) + '–' + fmt(r1) + (r1 > 1440 ? ' hôm sau' : '') + ' theo giờ đăng · bấm để xem đủ 0h–24h'; }
  }
  function renderStats() {
    const daily = CAL.daily;
    if (!daily) return;
    const all = pcAcc === 'all', now = Date.now(), day = daily.day || dkey(now);
    const accountRows = Object.entries(daily.byAcc || {}).filter(([id]) => all || id === pcAcc);
    const counts = all ? daily : accountRows[0]?.[1];
    const next = accountRows.filter(([, row]) => row.nextAt > 0).sort((a, b) => a[1].nextAt - b[1].nextAt)[0];
    const at = next?.[1].nextAt || 0;
    const nextDate = at ? new Date(at) : null;
    const atLabel = at ? fmt(minOf(at)) + (dkey(at) === day ? '' : ` · ${nextDate.getDate()}/${nextDate.getMonth() + 1}`) : '—';
    let nextDetail = at ? aName(next[0]) + ' · ' + (at <= now ? 'Đã tới giờ' : 'Theo lịch') : 'Chưa có lượt kế tiếp';
    if (!daily.byAcc) nextDetail = 'Mở lại app để cập nhật giờ';
    else if (!CAL.on) nextDetail += ' · Tự chạy đang tắt';
    else if (next && CAL.paused[next[0]] > Math.max(at, now)) nextDetail += ' · Tài khoản tạm nghỉ';
    const scope = all ? 'Tất cả tài khoản' : aName(pcAcc);
    const [, month, date] = day.split('-').map(Number);
    $('#pc_summaryTitle').textContent = `Hôm nay · ${date}/${month}`;
    $('#pc_scope').textContent = scope;
    const number = v => v == null ? '—' : v.toLocaleString('vi-VN');
    const box = (label, value, detail) => `<div class="pc-stat"><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(detail)}</small></div>`;
    const sent = counts?.sent ?? CAL.done?.[pcAcc];
    const left = counts ? counts.auto + counts.manual : null;
    const leftDetail = counts?.manual ? `${number(counts.auto)} tự xếp · ${number(counts.manual)} theo giờ chọn` : 'Lượt gửi dự kiến';
    const goal = all ? 0 : counts?.target || 0;
    const html = box('Đã gửi', goal ? `${number(sent)}/${number(goal)}` : number(sent), goal ? 'Theo mục tiêu ngày' : 'Gồm lượt chờ duyệt')
      + box('Còn trong lịch', number(left), leftDetail)
      + box('Giờ chạy kế tiếp', atLabel, nextDetail);
    renderHTML($('#pc_stats'), html);
  }
  const describe = e => {
    const types = PostDay.types(e).map(t => t.label);
    if (!types.length || e.postKinds.includes('le')) types.unshift('Bài lẻ');
    return [
      fmt(minOf(e.start)) + '–' + fmt(minOf(e.end)), aName(e.acc), e.titles?.length ? e.titles.join(', ') : e.title,
      (e.itemCount ?? (e.titles?.length || 1)) + ' món', (e.n || 0) + ' nhóm', types.join(' + '), KIND[e.type] || e.type, stateOf(e).txt, e.locked ? 'Đã khoá' : ''
    ].filter(Boolean).join(' · ');
  };
  const viewCtx = () => {
    const list = accs(), known = new Set(list.map(a => a.id));
    // Phiên của tài khoản đã gỡ khỏi cài đặt vẫn phải thấy được.
    for (const e of mine()) if (!known.has(e.acc)) { known.add(e.acc); list.push({ id: e.acc, name: aName(e.acc) }); }
    return { now: Date.now(), esc, ico: svgIco, time: t => fmt(minOf(t)), name: aName, color: accChip, state: stateOf, live, describe,
      all: pcAcc === 'all', accs: list.filter(a => pcAcc === 'all' || a.id === pcAcc), on: CAL.on, paused: CAL.paused || {}, open: pcOpened };
  };
  function renderView() {
    const day = pcView === 'day';
    $('#pc_day').hidden = !day; $('#pc_scroller').hidden = $('#pc_range').hidden = $('#pc_dragHelp').hidden = $('#pc_legend').hidden = day;
    if (day) return renderDay();
    renderHTML($('#pc_legend'), PostDay.weekLegend(viewCtx()));
    renderGrid();
  }
  function renderDay() {
    if (pcView !== 'day' || !CAL) return;
    const box = $('#pc_day'), d = selDay(), key = dkey(d), now = Date.now();
    let html = '<p class="mut pd-empty" role="status">Đang tải lịch…</p>';
    if (CAL.from === monday().getTime()) {
      const first = dkey(CAL.from);
      // Phiên sau 0h thuộc ngày đăng hôm trước. Riêng hôm nay và Thứ 2 (đầu tuần, lưới tuần này không có cột cho phiên đó) vẫn hiện phiên từ 0h.
      const events = mine().filter(e => { const { dk } = evPos(e.start); return dk === key || ([first, dkey(now)].includes(key) && dkey(e.start) === key); });
      html = PostDay.html(events, { ...viewCtx(), day: key, today: key === dkey(now), over: d.getTime() + DAY <= now, future: d.getTime() > now, merge: narrow.matches && pcAcc === 'all' });
    }
    if (rendered.get(box) === html) return;
    // Tiến độ đổi liên tục nên luôn vẽ lại, rồi trả con trỏ bàn phím về đúng dòng.
    const at = box.contains(document.activeElement) ? document.activeElement.dataset.focus : '';
    box.innerHTML = html; rendered.set(box, html);
    if (at) box.querySelector(`[data-focus="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
  }
  function setView(view, dow = pcDow) {
    pcView = view; pcDow = dow;
    try { localStorage.setItem('lcr_pcview', view); } catch { }
    pcRender();
    if (view === 'week') pcScrollTo(evPos(Date.now()).m - 90);
  }
  const openDay = dow => { setView('day', pcWk === 0 && dow === todayDow() ? null : dow); $('#pc_root .pc-bar').scrollIntoView({ block: 'nearest' }); };
  function renderGrid() {
    const hh = HH(), [R0, R1] = range(), now = Date.now(), y = m => (m - R0) / 60 * hh, Hpx = (R1 - R0) / 60 * hh, ctx = { ...viewCtx(), height: 22 };
    const [w0, w1] = (CAL.win || ['07:00', '23:30']).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    const byDay = new Map();
    for (const ev of mine()) {
      const { dk, m } = evPos(ev.start);
      if (m + Math.max(0, (ev.end - ev.start) / 60e3) < R0 || m >= R1) continue;
      if (!byDay.has(dk)) byDay.set(dk, []);
      byDay.get(dk).push({ ev, s: m, kind: PostDay.kind(ev, stateOf(ev)) });
    }
    // Hôm nay rộng nhất, ngày trống co lại.
    const cols = Array.from({ length: 7 }, (_, k) => { const key = dkey(dayStart(k)); return key === dkey(now) ? 'minmax(0,1.5fr)' : byDay.has(key) || !byDay.size ? 'minmax(0,1fr)' : 'minmax(44px,.45fr)'; });
    $('#pc_grid').style.gridTemplateColumns = '48px ' + cols.join(' ');
    let h = '<div class="pc-hd"></div>';
    for (let k = 0; k < 7; k++) {
      const d = dayStart(k);
      const { sent, planned } = PostDay.totals((byDay.get(dkey(d)) || []).map(it => it.ev), ctx), started = d.getTime() <= now;
      const tip = `Mở ${DL[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}` + (planned ? started ? `, đã gửi ${sent} trên ${planned} nhóm` : `, ${planned} nhóm` : ', chưa có phiên');
      h += `<button type="button" class="pc-hd${dkey(d) === dkey(now) ? ' today' : ''}" data-day="${k}" title="${tip}" aria-label="${tip}"><span class="dn">${DN[d.getDay()]}</span><span class="dd">${d.getDate()}</span><span class="ds">${planned ? (started ? sent + '/' : '') + planned + ' nhóm' : ''}</span></button>`; }
    h += `<div class="pc-gut" style="height:${Hpx}px">`; for (let m = R0 + 60; m < R1; m += 60) h += `<span style="top:${y(m)}px">${fmt(m)}</span>`; h += '</div>';
    for (let k = 0; k < 7; k++) {
      const d = dayStart(k), dk = dkey(d), past = d.getTime() + DAY <= now, isT = dk === dkey(now);
      h += `<div class="pc-col${isT ? ' today' : ''}${past ? ' past' : ''}" data-k="${k}" style="height:${Hpx}px">`;
      if (w0 > R0) h += `<div class="pc-off" style="top:0;height:${y(w0)}px"></div>`; if (w1 < R1) h += `<div class="pc-off" style="top:${y(w1)}px;height:${Hpx - y(w1)}px"></div>`;
      h += PostDay.cells(byDay.get(dk) || [], { y: m => Math.max(0, y(m)), height: ctx.height }).map(cell => PostDay.weekCell(cell, k, ctx)).join('');
      { const np = evPos(now), nm = np.m; if (np.dk === dk && nm >= R0 && nm <= R1) h += `<div class="pc-now" style="top:${y(nm)}px"></div>`; }
      h += '</div>';
    }
    if (!renderHTML($('#pc_grid'), h)) return;
    $$('#pc_grid [data-day]').forEach(b => b.onclick = ev => { ev.stopPropagation(); openDay(+b.dataset.day); });
    $$('#pc_grid .pc-ev[data-key]').forEach(b => { b.onclick = ev => { ev.stopPropagation(); if (pcJust) return; pcOpen(b.dataset.key, false, b); }; b.onpointerdown = ev => dragStart(ev, b); });
    $$('#pc_grid .pc-col').forEach(c => c.onclick = ev => { if (ev.target !== c && !ev.target.classList.contains('pc-off')) return; const k = +c.dataset.k;
      if (dayStart(k).getTime() + DAY <= Date.now()) return flash('Ngày đã qua – bấm vào ngày hôm nay hoặc sau đó');
      const r = c.getBoundingClientRect(); let m = R0 + (ev.clientY - r.top) / hh * 60; m = Math.max(0, Math.min(R1 - 5, Math.round(m / 15) * 15)); let d = dayStart(k); if (m >= 1440) { m -= 1440; d = dayStart(k + 1); }
      if (!poEdit(0, { timeMode: 'manual', groupMode: 'list', times: [fmt(m)], days: [d.getDay()], acc: pcAcc !== 'all' ? pcAcc : accs()[0].id })) return;
      flash(`Món mới đăng lúc ${fmt(m)} ${DL[d.getDay()]} – điền caption, ảnh, list rồi Lưu`); });
  }
  function pcScrollTo(m) { const [R0] = range(); const box = $('#pc_scroller'); box.scrollTop = Math.max(0, (m - R0) / 60 * HH());
    const col = box.querySelector('.pc-col.today'); if (col) box.scrollLeft = Math.max(0, col.offsetLeft - 60); }

  /* ---------- kéo thả ---------- */
  function dragStart(ev, btn) {
    if (ev.button !== 0) return; const e = CAL.events.find(x => x.key === btn.dataset.key); if (!e || !canDrag(e)) return;
    const col = btn.parentElement, cols = $$('#pc_grid .pc-col');
    pcDrag = { e, btn, x0: ev.clientX, y0: ev.clientY, k0: +col.dataset.k, cols, moved: false, dm: 0, dk: 0 };
    btn.setPointerCapture(ev.pointerId); btn.onpointermove = dragMove; btn.onpointerup = dragEnd; btn.onpointercancel = () => { btn.classList.remove('dragging'); btn.style.transform = ''; pcDrag = null; $('#pc_tip').hidden = true; };
  }
  function dragMove(ev) {
    const g = pcDrag; if (!g) return; const dx = ev.clientX - g.x0, dy = ev.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) < 5) return; g.moved = true; g.btn.classList.add('dragging');
    g.dm = Math.round(dy / HH() * 60 / 5) * 5; 
    // Các cột rộng hẹp khác nhau nên tìm cột ngay dưới con trỏ.
    const rects = g.cols.map(c => c.getBoundingClientRect()), hit = rects.findIndex(r => ev.clientX < r.right), k1 = hit < 0 ? 6 : hit;
    g.dk = k1 - g.k0;
    g.btn.style.transform = `translate(${rects[k1].left - rects[g.k0].left}px, ${g.dm / 60 * HH()}px)`;
    let m = evPos(g.e.start).m + g.dm, d = dayStart(g.k0 + g.dk); if (m >= 1440) { m -= 1440; d = dayStart(g.k0 + g.dk + 1); }
    const tip = $('#pc_tip'); tip.hidden = false; tip.style.left = ev.clientX + 14 + 'px'; tip.style.top = ev.clientY + 12 + 'px';
    tip.textContent = `${DN[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1} · ${fmt(m)}${g.e.type === 'lich' ? ' (cả lịch lặp)' : ''}`;
  }
  async function dragEnd() {
    const g = pcDrag; pcDrag = null; $('#pc_tip').hidden = true; if (!g) return; g.btn.onpointermove = g.btn.onpointerup = null;
    if (!g.moved || (!g.dm && !g.dk)) { g.btn.classList.remove('dragging'); g.btn.style.transform = ''; return; }
    pcJust = true; setTimeout(() => pcJust = false, 250);
    let m = Math.max(0, evPos(g.e.start).m + g.dm), d = dayStart(g.k0 + g.dk), dk = g.dk; if (m >= 1440) { m = Math.min(1435, m - 1440); d = dayStart(g.k0 + g.dk + 1); dk = g.dk + 1; } if (evPos(g.e.start).dk !== dkey(g.e.start)) dk -= 1;   // phiên lố qua 0h đang nằm ở cột hôm trước
    try {
      if (g.e.type === 'lich') {
        await api('/api/post/job/move', 'POST', { id: g.e.jobId, time: g.e.time, toTime: fmt(m), dayDelta: dk });
        flash(`Đã dời "${g.e.title}" sang ${fmt(m)}${dk ? ', lùi/tiến ' + Math.abs(dk) + ' ngày' : ''} – áp dụng cho mọi ngày lặp`);
      } else {
        const at = new Date(d); at.setHours(Math.floor(m / 60), m % 60, new Date(g.e.start).getSeconds(), 0);
        if (at.getTime() < Date.now()) throw new Error('Không dời về quá khứ được');
        await api('/api/post/plan/edit', 'POST', { id: g.e.planId, op: 'move', at: at.getTime() });
        flash(`Đã dời phiên sang ${DN[at.getDay()]} ${fmt(m)} và khoá lại (máy không xếp đè)`);
      }
    } catch (e) { flash('Không dời được: ' + (e.message || e)); }
    await loadPost(); pcLoad();
  }

  // v4.3.24: thống kê từng món của 1 acc (thay bảng "Còn trống") – chỉ hiện khi chọn 1 acc cụ thể
  let IS = { acc: '', t: 0, data: null, busy: false };
  function renderItems() {
    const box = $('#pc_items');
    if (!box.closest('details').open) return;
    if (pcAcc === 'all') { $('#pc_isLbl').textContent = ''; renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Chọn một tài khoản ở trên để xem thống kê từng món.</p>'); return; }
    if (IS.acc === pcAcc && IS.data && IS.t) drawItems(IS.data);
    else { $('#pc_isLbl').textContent = ''; renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Đang tải…</p>'); }
    if (IS.busy || (IS.acc === pcAcc && Date.now() - IS.t < 60e3)) return;
    const acc = pcAcc; IS.busy = true;
    api('/api/post/itemstats?acc=' + encodeURIComponent(acc), 'GET', undefined, true)
      .then(d => { IS = { acc, t: Date.now(), data: d, busy: false }; if (pcAcc === acc) drawItems(d); else renderItems(); })
      .catch(() => { IS.busy = false; if (pcAcc === acc) renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm)">Chưa tải được thống kê – thử lại sau ít phút.</p>'); else renderItems(); });
  }
  function drawItems(d) {
    const rows = (d.rows || []).filter(r => r.status !== 'daban'), box = $('#pc_items');
    const on = rows.filter(r => r.active), off = rows.filter(r => !r.active);
    $('#pc_isLbl').textContent = on.length ? on.length + ' món đang đăng' : '';
    const dd = t => { const x = new Date(t); return x.getDate() + '/' + (x.getMonth() + 1); };
    const row = r => `<tr data-j="${r.jobId}" class="${r.active ? '' : 'off'}" title="Bấm để mở món"><td><div class="t">${esc(r.title || 'Món #' + r.jobId)}${r.kind === 'kygui' ? ' <span class="kg">ký gửi</span>' : ''}</div>
      <div class="mut s">${r.firstAt ? dd(r.firstAt) + (r.lastAt && dd(r.lastAt) !== dd(r.firstAt) ? ' → ' + dd(r.lastAt) : '') : 'chưa đăng lượt nào'}</div></td>
      <td class="n"><b>${r.days || '–'}</b>${r.days ? '<div class="mut s">ngày</div>' : ''}</td>
      <td class="n">${r.sends}<div class="mut s">${r.live} lên${r.today ? ' · nay ' + r.today : ''}</div></td>
      <td class="n">${r.buyers || r.cmts ? `${r.buyers}<div class="mut s">${r.cmts} cmt</div>` : '–'}</td></tr>`;
    const head = '<thead><tr><th>Món</th><th style="text-align:right">Đã đăng</th><th style="text-align:right">Lượt gửi</th><th style="text-align:right">Khách</th></tr></thead>';
    const html = rows.length ? `<table class="pc-capt pc-items">${head}<tbody>${on.map(row).join('')}${off.length ? `<tr class="sep"><td colspan="4">Đã tắt (${off.length})</td></tr>` + off.map(row).join('') : ''}</tbody></table>
      <p class="mut" style="font-size:var(--fs-xs);margin:var(--s-6px) 0 0">Số ngày tính từ lượt gửi đầu tiên. Số bài lên nhóm và lượt gửi được cập nhật mỗi phút.</p>`
      : '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Tài khoản này chưa có món nào.</p>';
    if (renderHTML(box, html)) $$('#pc_items tr[data-j]').forEach(tr => tr.onclick = () => poEdit(+tr.dataset.j));
  }
  function navDot() { const b = $('#nav button[data-t="post"]'); if (!b) return; const any = CAL && Object.values(CAL.live).some(L => L.busy); b.classList.toggle('pc-live', !!any); }

  /* ---------- hộp chi tiết ---------- */
  async function pcOpen(key, refresh, trigger = null) {
    if (!refresh) returnFocus = trigger;
    const request = ++detailRequest;
    const e = CAL && CAL.events.find(x => x.key === key); if (!e) { pcClose(); return; }
    pcOpenKey = key; const st = stateOf(e), L = live(e), s = minOf(e.start), en = minOf(e.end), d = new Date(e.start), now = Date.now();
    const j = e.jobId && PO ? PO.jobs.find(x => x.id === e.jobId) : null;
    let h = `<h3 id="pc_dT"><span style="width:13px;height:13px;border-radius:var(--r-circle);background:${accCol(e.acc)};display:inline-block;box-shadow:inset 0 0 0 2px rgba(var(--white-rgb), .55)"></span>${esc(e.title)} <span class="tag">${KIND[e.type] || e.type}</span>${e.locked ? ' <span class="tag">🔒 đã khoá</span>' : ''}</h3>
      <dl class="pc-kv"><dt>Acc</dt><dd>${esc(aName(e.acc))}${e.mainAcc && e.mainAcc !== e.acc ? ` <span class="down">(acc chính ${esc(aName(e.mainAcc))} đang nghỉ → chuyển)</span>` : ''}</dd>
      <dt>Lúc</dt><dd>${DL[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1} · ${fmt(s)} → ~${fmt(en)} (${dur(Math.round((e.end - e.start) / 60e3))})</dd>
      <dt>Số nhóm</dt><dd>${e.n || 0}${e.type === 'lich' && e.lists ? ' · ' + esc(e.lists.join(', ')) : ''}</dd>
      ${!st.txt && st.wait ? `<dt>Tình trạng</dt><dd class="mut" style="font-weight:500">${esc(st.wait)}</dd>` : ''}
      ${st.txt ? `<dt>Tình trạng</dt><dd style="color:${st.c}">${esc(st.txt)}${e.run && e.run.msg ? ` <span class="mut" style="font-weight:400">– ${esc(e.run.msg)}</span>` : e.msg ? ` <span class="mut" style="font-weight:400">– ${esc(e.msg)}</span>` : ''}</dd>` : ''}
      ${e.type === 'lich' && j ? `<dt>Lặp</dt><dd>${j.days.length === 7 ? 'Mỗi ngày' : [1, 2, 3, 4, 5, 6, 0].filter(x => j.days.includes(x)).map(x => DN[x]).join(' ')} lúc ${j.times.join(', ')}</dd>` : ''}</dl>`;
    if (e.run && e.run.warn && e.run.warn.length) h += `<div class="pc-warnbox"><b>⚠ Kiểm tra trước lượt (vẫn đăng):</b><ul>${e.run.warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
    if (L && L.cur) h += `<div class="pc-next live"><div>Đang ở nhóm <b class="t">${L.cur.i}/${L.cur.n}</b>${L.cur.group ? ' · <b>' + esc(L.cur.group) + '</b>' : ''}${L.cur.title && e.type === 'phien' ? ' – món ' + esc(L.cur.title) : ''}</div><div class="pc-prog"><i style="width:${Math.round(L.cur.i / Math.max(1, L.cur.n) * 100)}%"></i></div><div class="mut" style="font-size:var(--fs-sm)">${postPhase(L)}</div></div>`;
    // phiên tự xếp: danh sách món → nhóm (bỏ được từng nhóm khi chưa chạy)
    let logRows = null; if (e.run && e.run.id) { try { logRows = (await api('/api/post/log?run=' + e.run.id)).rows; } catch { logRows = []; } }
    if (e.type === 'phien') {
      const editable = e.status === 'cho' && !e.run, doneG = new Map((logRows || []).map(r => [r.jobId + '|' + r.gid, r]));
      const byJob = new Map();
      for (const task of e.tasks) {
        if (!byJob.has(task.jobId)) byJob.set(task.jobId, []);
        byJob.get(task.jobId).push(task);
      }
      h += `<div><b style="font-size:var(--fs-md)">Máy đã chốt sẵn ${e.tasks.length} nhóm cho phiên này</b>${editable ? ' <span class="mut" style="font-size:var(--fs-sm)">– bấm ✕ để bỏ nhóm nào em thấy không hợp</span>' : ''}</div>
        <ul class="pc-tasks">${[...byJob.values()].map(ts => ts.map(x => { const r = doneG.get(x.jobId + '|' + x.gid);
          return `<li><span><b>${esc(x.title)}</b> → ${esc(x.name || x.gid)} <button type="button" class="btn btn-sm" data-fb-job="${x.jobId}" data-fb-gid="${esc(x.gid)}">Xem bài</button> <a class="g" href="${esc(x.url)}" target="_blank" rel="noopener">mở nhóm</a></span>${r ? poTag(...(POST_ST[r.status] || [r.status, 'khac'])) : editable ? `<button class="ic del" title="Bỏ nhóm này khỏi phiên" data-confirm="Bỏ nhóm này khỏi phiên và khóa phiên lại?" data-rm="${x.jobId}|${esc(x.gid)}">✕</button>` : e.run && e.run.status === 'dang' ? '<span class="mut" style="font-size:var(--fs-sm)">chờ</span>' : ''}</li>`; }).join('')).join('')}</ul>`;
      if (e.status === 'cho' || e.status === 'xoa') {
        const dv = new Date(e.start - new Date(e.start).getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
        h += `<div class="pc-btns">${e.status === 'cho' ? `<button class="btn" data-op="${e.locked ? 'unlock' : 'lock'}">${e.locked ? '🔓 Mở khoá (cho máy xếp lại)' : '🔒 Khoá phiên này'}</button>
          <label class="row" style="gap:var(--s-6px);font-size:var(--fs-sm)">Dời tới <input type="datetime-local" id="pc_mvAt" value="${dv}" step="300" style="width:auto"></label><button class="btn" data-op="move">Dời</button>
          <button class="btn stop" data-op="del">🗑 Bỏ phiên</button>` : e.start > now ? '<button class="btn" data-op="undel">↩ Lấy lại phiên</button>' : ''}</div>
          <p class="mut" style="font-size:var(--fs-sm);margin:0">Phiên máy tự xếp: giờ bốc theo giờ khách hay hỏi. Em dời / bỏ nhóm thì phiên tự khoá. Tới giờ, máy vẫn kiểm lại từng nhóm (món còn bật, chưa đăng nhóm đó trong 48–72 giờ…) rồi mới đăng.</p>`; }
    }
    if (e.type === 'lich' && j) {
      h += '<div id="pc_fb"></div>';
      h += `<div class="pc-btns"><button class="btn" data-op="edit">✏️ Sửa món</button>${!e.run || e.run.status !== 'dang' ? `<button class="btn ok" data-op="now">🚀 Đăng ngay</button><button class="btn" data-op="dry">🧪 Chạy thử</button><button class="btn danger" data-op="deleteJob">Xóa cấu hình món</button>` : ''}<button class="btn" data-op="copy">📋 Copy 1 bản caption</button></div>`;
    }
    if (logRows && logRows.length) h += `<div><b style="font-size:var(--fs-md)">Từng nhóm</b><table style="margin-top:var(--s-6px)"><tbody>${logRows.map(x => { const shot = (String(x.msg).match(/ảnh: (\S+\.png)/) || [])[1];
      const status = x.publicationStatus || x.status;
      const link = /^https:\/\/www\.facebook\.com\/groups\/[\w.-]+\/(?:posts|permalink)\/\d+\/?$/.test(x.link || '') ? x.link : '';
      return `<tr><td class="mut" style="width:60px">${fmt(minOf(x.t))}</td><td><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name || x.gid)}</a>
        ${link ? `<div><a href="${esc(link)}" target="_blank" rel="noopener">Mở bài Facebook</a></div>` : ''}
        ${e.type === 'phien' ? `<div class="mut" style="font-size:var(--fs-xs)">${esc(((PO && PO.jobs.find(z => z.id === x.jobId)) || {}).title || '')}</div>` : ''}</td>
        <td style="width:110px">${poTag(...(POST_ST[status] || [status, 'khac']))}</td><td class="mut" style="font-size:var(--fs-sm)">${esc(String(x.reason || x.msg || '').replace(/ · ảnh: \S+/, ''))}${shot ? ` · <a href="/post-shots/${esc(shot)}" target="_blank">ảnh lỗi</a>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
    else if (e.run && e.run.status === 'lo') h += '<p class="mut" style="margin:0;font-size:var(--fs-sm)">Lúc tới giờ máy không đăng: app chưa mở, máy tắt, hoặc ô "Bật tự chạy" đang tắt. App chỉ đăng bù nếu trễ dưới 90 phút.</p>';
    if(e.type==='phien'&&e.tasks?.length)h+='<div id="pc_fb"></div>';
    const activeRun = e.run?.status === 'dang' || e.status === 'dang' || L;
    h += `<div class="pc-btns" style="justify-content:flex-end">${activeRun ? '' : '<button class="btn stop" data-op="removeCalendar">Xóa khỏi lịch</button>'}<button class="btn" data-op="close">Đóng</button></div>`;
    if (request !== detailRequest) return;
    const body = $('#pc_dBody'), sc = body.parentElement.scrollTop, active = document.activeElement;
    const op = body.contains(active) ? active.dataset.op : '';
    const changed = renderHTML(body, h);
    $('#pc_dlg').hidden = false;
    if (refresh) {
      body.parentElement.scrollTop = sc;
      if (changed && op) (body.querySelector(`[data-op="${CSS.escape(op)}"]`) || body.querySelector('[data-op="close"]')).focus({ preventScroll: true });
      if (!changed) return;
    } else body.querySelector('[data-op="close"]').focus();
    const fb=body.querySelector('#pc_fb');
    if(fb){
      const show=(jobId,gid)=>fbFrame.init(fb,()=>({jobId,acc:e.acc,gid,groupName:e.tasks?.find(x=>String(x.gid)===String(gid))?.name}));
      if(e.type==='lich')show(j.id,e.gid);
      else show(e.tasks[0].jobId,e.tasks[0].gid);
      body.querySelectorAll('[data-fb-job]').forEach(b=>b.onclick=()=>{
        show(Number(b.dataset.fbJob),b.dataset.fbGid);
        fb.scrollIntoView({block:'nearest'});
      });
    }
    body.querySelectorAll('[data-rm]').forEach(b => b.onclick = ButtonUI.action(async () => { const [jobId, gid] = b.dataset.rm.split('|');
      await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'taskRm', jobId: +jobId, gid }); flash('Đã bỏ nhóm khỏi phiên – phiên tự khoá'); await pcLoad(); }));
    body.querySelectorAll('[data-op]').forEach(b => b.onclick = ButtonUI.action(async () => { const op = b.dataset.op;
      if (op === 'close') return pcClose();
      if (op === 'edit') { pcClose(); return poEdit(e.jobId); }
      if (op === 'now' || op === 'dry') { pcClose(); await poNow(e.jobId, op === 'dry'); return pcLoad(); }
      if (op === 'copy') { const t = $('#pc_fb')?.dataset.caption || ''; try { await navigator.clipboard.writeText(t); flash('📋 Đã copy 1 bản caption'); } catch { prompt('Copy caption:', t); } return; }
      try {
        if (op === 'deleteJob') { if (await poDel(e.jobId)) { pcClose(); await pcLoad(); } return; }
        if (op === 'removeCalendar') {
          const request = e.planId ? { kind: 'plan', id: e.planId }
            : e.run?.id ? { kind: 'run', id: e.run.id } : { kind: 'slot', id: e.jobId, slot: e.slot };
          const pending = e.status === 'cho' || e.run?.status === 'cho' || (!e.run?.id && !e.planId && e.start > now);
          if (!confirm(pending ? 'Xóa mục này khỏi lịch và hủy lượt gửi đã hẹn? Các ngày lặp khác vẫn giữ.' : 'Xóa mục này khỏi Lịch đăng? Lịch sử gửi và link bài vẫn xem được trong Báo cáo.')) return;
          b.disabled = true;
          try { await api('/api/post/calendar/remove', 'POST', request, true); }
          catch (err) { b.disabled = false; throw err; }
          CAL.events = CAL.events.filter(ev => ev.key !== e.key);
          pcClose();
          pcRender();
          flash('Đã xóa khỏi lịch');
          await pcLoad();
          return;
        }
        if (op === 'lock' || op === 'unlock') await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'lock', on: op === 'lock' });
        else if (op === 'del') { if (!confirm('Bỏ phiên này? Máy sẽ không đăng phiên này và không xếp phiên khác thay vào chỗ đó.')) return; await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'del' }); }
        else if (op === 'undel') await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'undel' });
        else if (op === 'move') { const v = $('#pc_mvAt').value; if (!v) return; await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'move', at: new Date(v).getTime() }); flash('Đã dời phiên và khoá lại'); }
      } catch (err) { return flash(err.message || 'Lỗi'); }
      await pcLoad(); }));
  }
  function pcClose() {
    const key = pcOpenKey, trigger = returnFocus;
    pcOpenKey = null;
    returnFocus = null;
    detailRequest++;
    $('#pc_dlg').hidden = true;
    const item = trigger?.isConnected ? trigger : key && document.querySelector(`#pc_root :is(#pc_day,#pc_grid) [data-key="${CSS.escape(key)}"]`);
    (item || $('#pc_add')).focus({ preventScroll: true });
  }
  $('#pc_dlg').addEventListener('click', ev => { if (ev.target.id === 'pc_dlg') pcClose(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#pc_dlg').hidden) { ev.stopPropagation(); pcClose(); } }, true);

  /* ---------- tìm giờ trống (trình sửa món) ---------- */
  window.pcFindFree = async function () {
    if (!poEd) return; const acc = $('#pe_acc').value, days = poEd.days || [];
    if (!days.length) return flash('Chọn ngày lặp trước đã');
    if (!CAL || pcWk !== 0) { pcWk = 0; CAL = await api('/api/post/calendar?from=' + monday().getTime()); }
    const j = poEd.id && PO.jobs.find(x => x.id === poEd.id); const n = j ? j.nGroups || 15 : 15;
    // v5.35.0: estMin chỉ có ở máy chủ – trước đây nút Tìm giờ trống báo lỗi "estMin is not defined"
    const speed = Number(CAL.speed) || 25, need = Math.max(5, Math.round(n * speed / 5 + Math.floor(Math.max(0, n - 1) / 9) * 17 * Math.min(1, speed / 25)));
    const [w0, w1] = (CAL.win || ['07:00', '23:30']).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    const busy = dw => inWeek().filter(e => e.acc === acc && new Date(e.start).getDay() === dw && !(e.type === 'lich' && e.jobId === poEd.id) && stateOf(e).cls !== 'gone')
      .map(e => [minOf(e.start) - 15, minOf(e.start) + (e.end - e.start) / 60e3 + 15]);
    const B = days.map(busy);
    for (let m = w0; m + need <= w1; m += 5) if (B.every(iv => !iv.some(([a, b]) => m < b && a < m + need))) {
      $('#pe_tin').value = fmt(m); $('#pe_free').textContent = `${fmt(m)} trống (~${dur(need)} cho ${n} nhóm) – bấm + Thêm giờ`; return; }
    $('#pe_free').textContent = 'Không còn khung trống đủ dài trong các ngày đã chọn';
  };

  /* ---------- nút trên thanh ---------- */
  const step = by => {
    if (pcView === 'week') { pcWk += by; pcDow = null; return pcLoad(); }
    const next = selDow() + by, week = Math.floor(next / 7);
    pcWk += week; pcDow = next - week * 7;
    if (!pcWk && pcDow === todayDow()) pcDow = null;
    pcRender();
    if (week) return pcLoad();
  };
  $('#pc_prev').onclick = () => step(-1); $('#pc_next').onclick = () => step(1);
  $$('#pc_view button').forEach(b => b.onclick = () => setView(b.dataset.view));
  $('#pc_day').addEventListener('click', e => {
    const row = e.target.closest('[data-key]');
    if (row) pcOpen(row.dataset.key, false, row); else if (e.target.closest('[data-pd-add]')) addPost();
  });
  $('#pc_day').addEventListener('toggle', e => { const id = e.target.dataset.fold; if (id) { e.target.open ? pcOpened.add(id) : pcOpened.delete(id); } }, true);
  narrow.addEventListener('change', () => pcRender());
  $('#pc_range').onclick = () => { pcFull = !pcFull; try { localStorage.setItem('lcr_pcfull', pcFull ? '1' : '0'); } catch { } pcRender(); };
  $('#pc_nowb').onclick = () => { const away = pcWk; pcWk = 0; pcDow = null; pcRender(); const go = () => pcView === 'week' && pcScrollTo(evPos(Date.now()).m - 90); if (away) pcLoad().then(go); else go(); };
  // Đang xem một ngày sắp tới thì tạo lịch cho đúng ngày đó.
  function addPost() {
    const m = Math.ceil((minOf(Date.now()) + 60) / 15) * 15, d = pcView === 'day' && selDay() > new Date() ? selDay() : new Date();
    poEdit(0, { timeMode: 'manual', groupMode: 'list', times: [fmt(Math.min(m, 1425))], days: [d.getDay()], acc: pcAcc !== 'all' ? pcAcc : accs()[0].id });
  }
  $('#pc_add').onclick = addPost;

  $('#pc_items').closest('details').addEventListener('toggle', e => { if (e.target.open && CAL) { IS.t = 0; renderItems(); } });
  window.pcLoad = pcLoad; window.pcDirty = () => { if (typeof tab !== 'undefined' && tab === 'post' && poSub === 'cal') pcLoad(); };
  // cập nhật trực tiếp: 4 giây / lần khi đang xem lịch (không làm khi đang kéo khối)
  setInterval(() => { if (typeof tab === 'undefined' || tab !== 'post' || poSub !== 'cal' || pcDrag || document.hidden) return; pcLoad(true); }, 8000);
})();
