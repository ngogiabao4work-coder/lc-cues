/* =====================================================================
   LC Radar v3.4 – 🗓 LỊCH ĐĂNG (tab con đầu tiên của Đăng bài)
   Lấy cách bày của web lc-cues (tab theo acc, lịch tuần, cột Hôm nay, cảnh báo, còn trống, kéo thả, bấm ô trống để đặt giờ)
   nhưng nối thẳng với máy đăng: mỗi khối là 1 lượt THẬT – giờ em chọn, phiên máy tự xếp (đã chốt món → nhóm), đăng ngay / chạy thử –
   kèm tình trạng: đang chờ, đang đăng (nhóm mấy / tên nhóm), xong, lỡ giờ, lỗi.
   Dùng chung hàm của trang chính: $, $$, esc, api, flash, PO, loadPost, poEdit, poNow, poSubGo, POST_ST, poTag, tab, poSub.
   ===================================================================== */
(() => {
  const DAY = 86400e3, DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], DL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const TYPES = [['ngon', 'Ngọn'], ['chuoi', 'Chuôi'], ['full', 'Cơ nguyên cây'], ['pha', 'Phá / Nhảy'], ['bao', 'Bao cơ'], ['khac', 'Khác']];
  const KIND = { lich: 'Giờ em chọn', phien: 'Máy tự xếp', ngay: 'Đăng ngay', thu: 'Chạy thử' };
  const pad = n => String(n).padStart(2, '0');
  const fmt = m => { m = Math.round(m); return pad(Math.floor(((m % 1440) + 1440) % 1440 / 60)) + ':' + pad(((m % 60) + 60) % 60); };
  const minOf = t => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
  const dkey = t => { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const guessType = n => { n = String(n || '').toLowerCase();
    if (/phá|nhảy|pha nhay|break|jump/.test(n)) return 'pha'; if (/^bao|bao cơ|bao |case/.test(n)) return 'bao';
    if (/ngọn|shaft|revo|vigor/.test(n)) return 'ngon'; if (/chuôi|butt/.test(n)) return 'chuoi'; if (/cây|cơ|full|combo/.test(n)) return 'full'; return 'khac'; };
  const typeOfEv = e => e.titles && e.titles.length > 1 ? (new Set(e.titles.map(guessType)).size === 1 ? guessType(e.titles[0]) : 'khac') : guessType(e.title);
  const accs = () => (PO && PO.settings && PO.settings.accs) || [{ id: 'ba', name: 'Bá Long' }, { id: 'gb', name: 'Gia Bảo' }, { id: 'er', name: 'Eric Ngô' }];
  const accIdx = id => Math.max(0, accs().findIndex(a => a.id === id));
  const accCol = id => ['var(--ball1)', 'var(--ball2)', 'var(--ball3)'][accIdx(id) % 3];
  const aName = id => (accs().find(a => a.id === id) || { name: id || '—' }).name;
  const estMin = n => { const sp = (CAL && CAL.speed) || 25; return Math.max(5, Math.round(n * sp / 5 + Math.floor(Math.max(0, n - 1) / 9) * 17 * Math.min(1, sp / 25))); };
  const dur = m => m >= 60 ? Math.floor(m / 60) + ' giờ' + (m % 60 ? ' ' + (m % 60) + ' phút' : '') : m + ' phút';

  let CAL = null, pcAcc = 'all', pcWk = 0, pcFull = false, pcDrag = null, pcJust = false, pcOpenKey = null, pcBusy = false, pcScrolled = false;
  // Bản nháp ở ô mục tiêu chỉ thuộc tài khoản đang nhập, kể cả khi đổi tab trong lúc lưu.
  const targetDrafts = new Map();
  let targetSaving = false;
  try { pcAcc = localStorage.getItem('lcr_pcacc') || 'all'; pcFull = localStorage.getItem('lcr_pcfull') === '1'; } catch { }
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
  const mine = () => CAL ? CAL.events.filter(e => pcAcc === 'all' || e.acc === pcAcc) : [];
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
      if (!PO) await loadPost();
      const from = monday().getTime();
      const current = CAL?.from === from && (!CAL.daily?.refreshAt || CAL.daily.refreshAt > Date.now());
      const url = versionedPath('/api/post/calendar?from=' + from, current ? CAL.v : undefined);
      const next = await api(url, 'GET', null, quiet);
      if (from !== monday().getTime()) return;
      if (next.same) { renderStats(); return; }
      CAL = next;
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
    try { renderTabs(); renderStats(); renderTarget(CAL.daily); renderLegend(); renderGrid(); renderToday(); renderWarns(); renderItems(); navDot(); }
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
    else if (row.target && total < row.target) note = `Hôm nay xếp được ${total}/${row.target}, thiếu ${row.target - total} vì hết nhóm tới hạn hoặc hết khung giờ.`;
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
    const cnt = id => CAL.events.filter(e => (id === 'all' || e.acc === id) && e.start >= Date.now() - 3600e3 && !['gone'].includes(stateOf(e).cls)).length;
    const html = [['all', 'Tất cả']].concat(accs().map(a => [a.id, a.name])).map(([id, n]) =>
      `<button role="tab" aria-selected="${pcAcc === id}" data-a="${esc(id)}">${id === 'all' ? '' : `<i class="ball" style="--c:${accCol(id)}"></i>`}${esc(n)}<small>${cnt(id)}</small></button>`).join('');
    if (renderHTML($('#pc_tabs'), html)) $$('#pc_tabs button').forEach(b => b.onclick = () => { pcAcc = b.dataset.a; try { localStorage.setItem('lcr_pcacc', pcAcc); } catch { } pcRender(); });
    const m = new Date(CAL.from), s = new Date(CAL.from + 6 * DAY + 3 * 3600e3);
    $('#pc_wk').textContent = `${pcWk === 0 ? 'Tuần này' : pcWk === 1 ? 'Tuần sau' : pcWk === -1 ? 'Tuần trước' : 'Tuần'} ${m.getDate()}/${m.getMonth() + 1} – ${s.getDate()}/${s.getMonth() + 1}`;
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
  function renderLegend() {
    const html = TYPES.map(([t, n]) => `<span><i style="--c:var(--t-${t})"></i>${n}</span>`).join('')
      + '<span class="sep"></span><span><i style="--c:var(--t-khac)"></i>Giờ em chọn</span><span><i class="k-auto"></i>Máy tự xếp</span><span><i class="k-now"></i>Đăng ngay / chạy thử</span>'
      + (pcAcc === 'all' ? '<span class="sep"></span>' + accs().map(a => `<span><i style="--c:${accCol(a.id)};border-radius:var(--r-circle)"></i>${esc(a.name)}</span>`).join('') : '');
    renderHTML($('#pc_legend'), html);
  }
  /* xếp khối trùng giờ thành làn song song (như Google Calendar) */
  function lanes(items) {
    items.sort((a, b) => a.s - b.s || b.e - a.e); let cl = [], end = -1; const out = [];
    const flush = () => { const L = []; cl.forEach(it => { let k = L.findIndex(x => x <= it.s); if (k < 0) { k = L.length; L.push(0); } L[k] = it.e; it.lane = k; }); cl.forEach(it => it.lanes = L.length); out.push(...cl); cl = []; };
    items.forEach(it => { if (it.s >= end && cl.length) flush(); cl.push(it); end = Math.max(end, it.e); }); if (cl.length) flush(); return out;
  }
  function renderGrid() {
    const hh = HH(), [R0, R1] = range(), now = Date.now(), y = m => (m - R0) / 60 * hh, Hpx = (R1 - R0) / 60 * hh;
    const [w0, w1] = (CAL.win || ['07:00', '23:30']).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    const clash = new Set(); for (const w of CAL.warns) if (w.kind === 'chong') (w.jobs || []).forEach(j => clash.add(j));
    let h = '<div class="pc-hd"></div>';
    for (let k = 0; k < 7; k++) { const d = dayStart(k), ev = mine().filter(e => evPos(e.start).dk === dkey(d) && stateOf(e).cls !== 'gone');
      h += `<div class="pc-hd${dkey(d) === dkey(now) ? ' today' : ''}"><span class="dn">${DN[d.getDay()]}</span><span class="dd">${d.getDate()}</span><span class="ds">${ev.reduce((a, e) => a + (e.n || 0), 0) || ''}${ev.length ? ' nhóm' : ''}</span></div>`; }
    h += `<div class="pc-gut" style="height:${Hpx}px">`; for (let m = R0 + 60; m < R1; m += 60) h += `<span style="top:${y(m)}px">${fmt(m)}</span>`; h += '</div>';
    for (let k = 0; k < 7; k++) {
      const d = dayStart(k), dk = dkey(d), past = d.getTime() + DAY <= now, isT = dk === dkey(now);
      h += `<div class="pc-col${isT ? ' today' : ''}${past ? ' past' : ''}" data-k="${k}" style="height:${Hpx}px">`;
      if (w0 > R0) h += `<div class="pc-off" style="top:0;height:${y(w0)}px"></div>`; if (w1 < R1) h += `<div class="pc-off" style="top:${y(w1)}px;height:${Hpx - y(w1)}px"></div>`;
      const items = lanes(mine().filter(e => evPos(e.start).dk === dk).map(ev => { const s0 = evPos(ev.start).m; return { ev, s: s0, e: Math.min(s0 + Math.max(10, (ev.end - ev.start) / 60e3), R1) }; }))
        .filter(it => it.e > R0 && it.s < R1);
      for (const it of items) {
        const e = it.ev, st = stateOf(e), s = Math.max(it.s, R0), en = Math.min(it.e, R1), top = y(s), ht = Math.max(y(en) - top, 30), w = 100 / it.lanes, l = w * it.lane;
        const L = live(e), prog = L ? L.cur.i / Math.max(1, L.cur.n) : st.cls === 'run' && e.run ? (e.run.ok + e.run.pending + (e.run.uncertain || 0) + e.run.fail) / Math.max(1, e.run.total) : 0;
        const cls = ['pc-ev', e.type === 'phien' ? 'auto' : e.type === 'ngay' ? 'now' : e.type === 'thu' ? 'thu' : '', st.cls, e.jobId && clash.has(e.jobId) && e.type === 'lich' && !e.run ? 'clash' : ''].filter(Boolean).join(' ');
        const sub = L ? `${svgIco('play')} ${L.cur.i}/${L.cur.n}${L.cur.group ? ' · ' + esc(L.cur.group) : ''}` : st.txt ? esc(st.txt) : `${e.n || 0} nhóm${e.type === 'lich' && e.lists && e.lists.length ? ' · ' + esc(e.lists.join(', ')) : ''}`;
        h += `<button type="button" class="${cls}" data-key="${esc(e.key)}" style="--c:var(--t-${typeOfEv(e)});--ac:${pcAcc === 'all' ? accCol(e.acc) : 'transparent'};top:${top}px;height:${ht}px;left:calc(${l}% + 2px);width:calc(${w}% - 5px)"
          title="${esc(e.title)} · ${KIND[e.type] || e.type} · ${aName(e.acc)} · ${fmt(it.s)}–${fmt(it.e)}${st.txt ? ' · ' + esc(st.txt) : ''}">${e.locked ? '<span class="lk" aria-label="đã khoá">🔒</span>' : ''}<b>${st.cls === 'done' ? svgIco('check') : ''}${esc(e.title)}</b><span>${fmt(it.s)}–${fmt(it.e)}${pcAcc === 'all' ? ' · ' + esc(aName(e.acc)) : ''}</span>${ht > 46 ? `<span>${sub}</span>` : ''}${prog ? `<i class="bar"><i style="width:${Math.round(prog * 100)}%"></i></i>` : ''}</button>`;
      }
      { const np = evPos(now), nm = np.m; if (np.dk === dk && nm >= R0 && nm <= R1) h += `<div class="pc-now" style="top:${y(nm)}px"></div>`; }
      h += '</div>';
    }
    if (!renderHTML($('#pc_grid'), h)) return;
    $$('#pc_grid .pc-ev').forEach(b => { b.onclick = ev => { ev.stopPropagation(); if (pcJust) return; pcOpen(b.dataset.key, false, b); }; b.onpointerdown = ev => dragStart(ev, b); });
    $$('#pc_grid .pc-col').forEach(c => c.onclick = ev => { if (ev.target !== c && !ev.target.classList.contains('pc-off')) return; const k = +c.dataset.k;
      if (dayStart(k).getTime() + DAY <= Date.now()) return flash('Ngày đã qua – bấm vào ngày hôm nay hoặc sau đó');
      const r = c.getBoundingClientRect(); let m = R0 + (ev.clientY - r.top) / hh * 60; m = Math.max(0, Math.min(R1 - 5, Math.round(m / 15) * 15)); let d = dayStart(k); if (m >= 1440) { m -= 1440; d = dayStart(k + 1); }
      poEdit(0, { timeMode: 'manual', groupMode: 'list', times: [fmt(m)], days: [d.getDay()], acc: pcAcc !== 'all' ? pcAcc : accs()[0].id });
      flash(`Món mới đăng lúc ${fmt(m)} ${DL[d.getDay()]} – điền caption, ảnh, list rồi Lưu`); });
  }
  function pcScrollTo(m) { const [R0] = range(); $('#pc_scroller').scrollTop = Math.max(0, (m - R0) / 60 * HH()); }

  /* ---------- kéo thả ---------- */
  function dragStart(ev, btn) {
    if (ev.button !== 0) return; const e = CAL.events.find(x => x.key === btn.dataset.key); if (!e || !canDrag(e)) return;
    const col = btn.parentElement, cols = $$('#pc_grid .pc-col');
    pcDrag = { e, btn, x0: ev.clientX, y0: ev.clientY, k0: +col.dataset.k, cw: col.getBoundingClientRect().width, top0: parseFloat(btn.style.top), moved: false, dm: 0, dk: 0, ncol: cols.length };
    btn.setPointerCapture(ev.pointerId); btn.onpointermove = dragMove; btn.onpointerup = dragEnd; btn.onpointercancel = () => { btn.classList.remove('dragging'); btn.style.transform = ''; pcDrag = null; $('#pc_tip').hidden = true; };
  }
  function dragMove(ev) {
    const g = pcDrag; if (!g) return; const dx = ev.clientX - g.x0, dy = ev.clientY - g.y0;
    if (!g.moved && Math.hypot(dx, dy) < 5) return; g.moved = true; g.btn.classList.add('dragging');
    g.dm = Math.round(dy / HH() * 60 / 5) * 5; g.dk = Math.max(-g.k0, Math.min(6 - g.k0, Math.round(dx / g.cw)));
    g.btn.style.transform = `translate(${g.dk * g.cw}px, ${g.dm / 60 * HH()}px)`;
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

  /* ---------- cột phải ---------- */
  /* v4.3.33: chi tiết hôm nay gọn: phiên xong gom 1 dòng (bấm mở), mỗi phiên 1 dòng: giờ · món · số nhóm · trạng thái ngắn */
  function shortState(e) {
    const L = live(e), r = e.run, st = stateOf(e);
    if (L) return { t: `▶ ${L.cur.i}/${L.cur.n}`, c: 'var(--ball1)' };
    if (st.cls === 'gone') return { t: 'đã bỏ', c: 'var(--mut)' };
    if (r) {
      if (r.status === 'xong') return { t: `✓ ${r.ok}${r.pending ? ' · ⏳' + r.pending : ''}${(r.uncertain || 0) + r.fail ? ' · ✕' + ((r.uncertain || 0) + r.fail) : ''}`, c: 'var(--mua)' };
      if (r.status === 'dang') return { t: `▶ ${r.ok + r.pending + (r.uncertain || 0) + r.fail}/${r.total}`, c: 'var(--ball1)' };
      if (r.status === 'cho') return { t: 'chờ máy', c: 'var(--hoi)' };
      return { t: { lo: 'lỡ giờ', loi: 'lỗi', chan: 'FB cảnh báo', dung: 'dừng', bo: 'bỏ' }[r.status] || r.status, c: 'var(--ban)' };
    }
    if (st.cls === 'done') return { t: `✓ ${e.done ?? e.n ?? ''}`, c: 'var(--mua)' };
    if (st.cls === 'run') return { t: '▶', c: 'var(--ball1)' };
    if (st.cls === 'miss') return { t: st.txt.toLowerCase(), c: 'var(--ban)' };
    return { t: '', c: 'var(--mut)' };
  }
  function renderToday() {
    const now = Date.now(), td = new Date(), all = pcAcc === 'all';
    const ids = all ? accs().map(a => a.id) : [pcAcc];
    const evs = (CAL.events || []).filter(e => (all || e.acc === pcAcc) && dkey(e.start) === dkey(now) && stateOf(e).cls !== 'gone').sort((a, b) => a.start - b.start);
    const done = evs.filter(e => stateOf(e).cls === 'done'), rest = evs.filter(e => stateOf(e).cls !== 'done');
    const sumN = l => l.reduce((n, e) => n + (e.n || 0), 0);
    $('#pc_tdLbl').textContent = `${DL[td.getDay()]} ${td.getDate()}/${td.getMonth() + 1}` + (evs.length ? ` · ${evs.length} phiên · ${sumN(evs)} nhóm` : '');
    let head = '';
    for (const id of ids) { const L = CAL.live[id]; if (!L || !L.busy) continue; const c = L.cur;
      head += `<div class="pc-next live"><div><b>${svgIco('play')} ${esc(aName(id))}</b>${c ? ` · ${esc(c.title || '')} · <b class="t">${c.i}/${c.n}</b>` : ''}</div>
        ${c ? `<div class="pc-prog"><i style="width:${Math.round(c.i / Math.max(1, c.n) * 100)}%"></i></div>` : ''}
        ${c && c.group || L.queue ? `<div class="mut">${c && c.group ? esc(c.group) : ''}${L.queue ? `${c && c.group ? ' · ' : ''}${L.queue} lượt chờ` : ''}</div>` : ''}</div>`; }
    for (const id of ids.filter(id => CAL.paused[id] > now)) head += `<div class="pc-next" style="background:var(--warnbg)"><b>${svgIco('octagon-x')} ${esc(aName(id))} nghỉ tới ${new Date(CAL.paused[id]).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</b></div>`;
    const row = e => { const s = shortState(e);
      return `<li class="${stateOf(e).cls === 'run' ? 'run' : ''}" style="--c:var(--t-${typeOfEv(e)})" data-key="${esc(e.key)}" role="button" tabindex="0" title="${esc(e.title)} · ${KIND[e.type] || ''} · ${esc(aName(e.acc))}">
        <span class="tt">${fmt(minOf(e.start))}</span>${all ? `<i class="ball" style="--c:${accCol(e.acc)}"></i>` : ''}<span class="nm">${esc(e.title)}</span><span class="n">${e.n || 0}</span><span class="st" data-ui-icons style="color:${s.c}">${esc(s.t)}</span></li>`; };
    const doneOk = done.reduce((n, e) => n + (e.run ? e.run.ok : e.done || 0), 0);
    const html = head + (evs.length ? (done.length ? `<details class="pc-done"><summary>✓ Đã xong ${done.length} phiên · ${doneOk} nhóm lên</summary><ul class="pc-tl pc-tl-c">${done.map(row).join('')}</ul></details>` : '')
      + (rest.length ? `<ul class="pc-tl pc-tl-c">${rest.map(row).join('')}</ul>` : '<p class="mut" style="margin:0;font-size:var(--fs-sm)">Hết phiên hôm nay.</p>')
      : `<p class="mut" style="margin:0;font-size:var(--fs-sm)">${pcWk ? 'Chọn Tuần này để xem từng lượt hôm nay.' : 'Hôm nay không có lượt nào trong lịch.'}</p>`);
    if (renderHTML($('#pc_today'), html)) $$('#pc_today li[data-key]').forEach(li => {
      li.onclick = () => pcOpen(li.dataset.key, false, li);
      li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); } };
    });
  }
  function renderWarns() {
    const out = [], now = Date.now();
    for (const w of CAL.warns) if (pcAcc === 'all' || w.acc === pcAcc || w.acc2 === pcAcc)
      out.push({ html: `<b>${{ chong: 'Trùng giờ', day: 'List đăng dày', cap: 'Caption', list: 'Thiếu list', gio: 'Thiếu giờ', nghi: 'Acc nghỉ', gia: 'Giá đã đổi', giatay: 'Giá gõ tay', giaxem: 'Giá cần xem' }[w.kind] || 'Lưu ý'}:</b> ${esc(w.text)}`, job: (w.jobs || [])[0], convert: w.convert, info: w.kind === 'gia' ? 1 : 0 });
    // vượt mức tối đa / ngày
    const ids = pcAcc === 'all' ? accs().map(a => a.id) : [pcAcc];
    for (let k = 0; k < 7; k++) { const d = dayStart(k); if (d.getTime() + DAY <= now) continue;
      for (const id of ids) { const cap = (CAL.caps[id] || [])[k]; if (!cap) continue;
        const n = CAL.events.filter(e => e.acc === id && dkey(e.start) === dkey(d) && !['gone', 'miss'].includes(stateOf(e).cls)).reduce((a, e) => a + (e.n || 0), 0);
        const done = dkey(d) === dkey(now) ? 0 : 0;
        if (n + done > cap) out.push({ html: `<b>Quá mức ngày:</b> ${DL[d.getDay()]} ${esc(aName(id))} xếp ${n} nhóm, mức tối đa ${cap} – các lượt sau sẽ bị cắt bớt nhóm` }); } }
    // giờ em chọn nằm ngoài khung giờ được chạy
    const [w0, w1] = (CAL.win || []).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    const seen = new Set();
    for (const e of mine()) if (e.type === 'lich' && !e.run && e.start > now) { const m = minOf(e.start); if ((m < w0 || m > w1) && !seen.has(e.jobId + e.time)) { seen.add(e.jobId + e.time);
      out.push({ html: `<b>Ngoài khung giờ:</b> "${esc(e.title)}" lúc ${e.time} nằm ngoài ${CAL.win.join('–')} – vẫn đăng đúng giờ em chọn, nhưng khuya / sớm dễ bị để ý hơn`, job: e.jobId, info: 1 }); } }
    $('#pc_wN').textContent = out.length ? out.length + ' mục' : '';
    const html = out.length ? out.map((o, i) => `<li class="${o.info ? 'info' : ''}" data-i="${i}">${o.html}</li>`).join('') : '<li class="info">Không có lượt trùng giờ, list đăng dày hay caption lỗi.</li>';
    if (renderHTML($('#pc_warns'), html)) $$('#pc_warns li[data-i]').forEach(li => li.onclick = async () => { const o = out[+li.dataset.i];
      if (o && o.convert) {   // v5.1.0: đổi giá gõ tay sang {giá}
        if (!confirm('Đổi các chỗ gõ giá tay đúng giá Kho sang {giá}? Sau này em sửa giá trên Notion là caption tự theo.')) return;
        try { const r = await api('/api/post/price-convert', 'POST', { jobId: o.convert }, true); flash(`Đã đổi ${r.changed} chỗ sang {giá}` + (r.unsure.length ? ` · còn ${r.unsure.length} chỗ khác giá Kho, em xem lại` : '')); pcLoad(true); } catch (e) { flash('Chưa đổi được: ' + e.message); }
        return;
      }
      if (o && o.job) poEdit(o.job); });
  }
  function renderCap() {
    const ids = pcAcc === 'all' ? accs().map(a => a.id) : [pcAcc], now = Date.now();
    const [w0, w1] = (CAL.win || ['07:00', '23:30']).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    let rows = '';
    for (let k = 0; k < 7; k++) { const d = dayStart(k); if (d.getTime() + DAY <= now) continue;
      for (const id of ids) { const cap = (CAL.caps[id] || [])[k];
        const evs = CAL.events.filter(e => e.acc === id && dkey(e.start) === dkey(d) && !['gone', 'miss'].includes(stateOf(e).cls));
        const n = evs.reduce((a, e) => a + (e.n || 0), 0);
        const from = dkey(d) === dkey(now) ? Math.max(w0, minOf(now)) : w0;
        const iv = evs.map(e => [Math.max(minOf(e.start), from), Math.min(minOf(e.start) + (e.end - e.start) / 60e3, w1)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
        const u = []; iv.forEach(([a, b]) => { if (u.length && a <= u[u.length - 1][1]) u[u.length - 1][1] = Math.max(u[u.length - 1][1], b); else u.push([a, b]); });
        const free = Math.max(0, (w1 - from) - u.reduce((a, [x, y]) => a + (y - x), 0));
        rows += `<tr class="${cap && n > cap ? 'over' : ''}"><td>${DN[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}${ids.length > 1 ? `<div class="mut" style="font-size:var(--fs-xs)">${esc(aName(id))}</div>` : ''}</td><td class="n">${n}${cap ? ' / ' + cap : ''} nhóm</td><td class="n">${Math.floor(free / 60)}h${pad(Math.round(free % 60))} trống</td></tr>`; } }
    const html = rows ? `<table class="pc-capt"><thead><tr><th>Ngày</th><th style="text-align:right">Đã xếp / tối đa</th><th style="text-align:right">Giờ trống</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="mut" style="font-size:var(--fs-xs);margin:var(--s-6px) 0 0">Khung giờ được chạy ${esc((CAL.win || []).join('–'))} · sửa ở tab Cài đặt. "Tối đa" là mức mỗi acc tự tăng dần (ngày CN nhẹ hơn).</p>` : '<p class="mut" style="margin:0">Tuần này đã qua.</p>';
    renderHTML($('#pc_cap'), html);
  }
  // v4.3.24: thống kê từng món của 1 acc (thay bảng "Còn trống") – chỉ hiện khi chọn 1 acc cụ thể
  let IS = { acc: '', t: 0, data: null, busy: false };
  function renderItems() {
    const box = $('#pc_items'); if (!box) return;
    if (pcAcc === 'all') { $('#pc_isLbl').textContent = ''; renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Chọn 1 acc ở thanh trên để xem từng món của acc đó đã đăng bao lâu, bao nhiêu lượt.</p>'); return; }
    if (IS.acc === pcAcc && IS.data) drawItems(IS.data);
    else { $('#pc_isLbl').textContent = ''; renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Đang tải…</p>'); }
    if (IS.busy || (IS.acc === pcAcc && Date.now() - IS.t < 60e3)) return;
    const acc = pcAcc; IS.busy = true;
    api('/api/post/itemstats?acc=' + encodeURIComponent(acc), 'GET', undefined, true)
      .then(d => { IS = { acc, t: Date.now(), data: d, busy: false }; if (pcAcc === acc) drawItems(d); })
      .catch(() => { IS.busy = false; if (pcAcc === acc) renderHTML(box, '<p class="mut" style="font-size:var(--fs-sm)">Chưa tải được thống kê – thử lại sau ít phút.</p>'); });
  }
  function drawItems(d) {
    const rows = (d && d.rows) || [], box = $('#pc_items');
    const on = rows.filter(r => r.active && r.status !== 'daban'), off = rows.filter(r => !(r.active && r.status !== 'daban'));
    $('#pc_isLbl').textContent = on.length ? on.length + ' món đang đăng' : '';
    const dd = t => { const x = new Date(t); return x.getDate() + '/' + (x.getMonth() + 1); };
    const row = r => `<tr data-j="${r.jobId}" class="${r.active ? '' : 'off'}" title="Bấm để mở món"><td><div class="t">${esc(r.title || 'Món #' + r.jobId)}${r.kind === 'kygui' ? ' <span class="kg">ký gửi</span>' : ''}</div>
      <div class="mut s">${r.firstAt ? dd(r.firstAt) + (r.lastAt && dd(r.lastAt) !== dd(r.firstAt) ? ' → ' + dd(r.lastAt) : '') : 'chưa đăng lượt nào'}</div></td>
      <td class="n"><b>${r.days || '–'}</b>${r.days ? '<div class="mut s">ngày</div>' : ''}</td>
      <td class="n">${r.sends}<div class="mut s">${r.live} lên${r.today ? ' · nay ' + r.today : ''}</div></td>
      <td class="n">${r.buyers || r.cmts ? `${r.buyers}<div class="mut s">${r.cmts} cmt</div>` : '–'}</td></tr>`;
    const head = '<thead><tr><th>Món</th><th style="text-align:right">Đã đăng</th><th style="text-align:right">Lượt gửi</th><th style="text-align:right">Khách</th></tr></thead>';
    const html = rows.length ? `<table class="pc-capt pc-items">${head}<tbody>${on.map(row).join('')}${off.length ? `<tr class="sep"><td colspan="4">Đã tắt / đã bán (${off.length})</td></tr>` + off.map(row).join('') : ''}</tbody></table>
      <p class="mut" style="font-size:var(--fs-xs);margin:var(--s-6px) 0 0">"Đã đăng" tính từ lượt gửi đầu tiên của acc này (ngày đầu → ngày gần nhất). "Lên" là bài đã thấy trên nhóm. Số liệu cập nhật mỗi phút.</p>`
      : '<p class="mut" style="font-size:var(--fs-sm);margin:var(--s-2px) 0">Acc này chưa có món nào.</p>';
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
    if (L && L.cur) h += `<div class="pc-next live"><div>Đang ở nhóm <b class="t">${L.cur.i}/${L.cur.n}</b>${L.cur.group ? ' · <b>' + esc(L.cur.group) + '</b>' : ''}${L.cur.title && e.type === 'phien' ? ' – món ' + esc(L.cur.title) : ''}</div><div class="pc-prog"><i style="width:${Math.round(L.cur.i / Math.max(1, L.cur.n) * 100)}%"></i></div><div class="mut" style="font-size:var(--fs-sm)">${esc(L.phase || '')}</div></div>`;
    // phiên tự xếp: danh sách món → nhóm (bỏ được từng nhóm khi chưa chạy)
    let logRows = null; if (e.run && e.run.id) { try { logRows = (await api('/api/post/log?run=' + e.run.id)).rows; } catch { logRows = []; } }
    if (e.type === 'phien') {
      const editable = e.status === 'cho' && !e.run, doneG = new Map((logRows || []).map(r => [r.jobId + '|' + r.gid, r]));
      const byJob = {}; for (const t of e.tasks) (byJob[t.title] = byJob[t.title] || []).push(t);
      h += `<div><b style="font-size:var(--fs-md)">Máy đã chốt sẵn ${e.tasks.length} nhóm cho phiên này</b>${editable ? ' <span class="mut" style="font-size:var(--fs-sm)">– bấm ✕ để bỏ nhóm nào em thấy không hợp</span>' : ''}</div>
        <ul class="pc-tasks">${Object.entries(byJob).map(([t, ts]) => ts.map(x => { const r = doneG.get(x.jobId + '|' + x.gid);
          return `<li><span><b>${esc(t)}</b> → ${esc(x.name || x.gid)} <a class="g" href="${esc(x.url)}" target="_blank" rel="noopener">mở nhóm</a></span>${r ? poTag(...(POST_ST[r.status] || [r.status, 'khac'])) : editable ? `<button class="ic del" title="Bỏ nhóm này khỏi phiên" data-confirm="Bỏ nhóm này khỏi phiên và khóa phiên lại?" data-rm="${x.jobId}|${esc(x.gid)}">✕</button>` : e.run && e.run.status === 'dang' ? '<span class="mut" style="font-size:var(--fs-sm)">chờ</span>' : ''}</li>`; }).join('')).join('')}</ul>`;
      if (e.status === 'cho' || e.status === 'xoa') {
        const dv = new Date(e.start - new Date(e.start).getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
        h += `<div class="pc-btns">${e.status === 'cho' ? `<button class="btn" data-op="${e.locked ? 'unlock' : 'lock'}">${e.locked ? '🔓 Mở khoá (cho máy xếp lại)' : '🔒 Khoá phiên này'}</button>
          <label class="row" style="gap:var(--s-6px);font-size:var(--fs-sm)">Dời tới <input type="datetime-local" id="pc_mvAt" value="${dv}" step="300" style="width:auto"></label><button class="btn" data-op="move">Dời</button>
          <button class="btn stop" data-op="del">🗑 Bỏ phiên</button>` : e.start > now ? '<button class="btn" data-op="undel">↩ Lấy lại phiên</button>' : ''}</div>
          <p class="mut" style="font-size:var(--fs-sm);margin:0">Phiên máy tự xếp: giờ bốc theo giờ khách hay hỏi. Em dời / bỏ nhóm thì phiên tự khoá. Tới giờ, máy vẫn kiểm lại từng nhóm (món còn bật, chưa đăng nhóm đó trong 48–72 giờ…) rồi mới đăng.</p>`; }
    }
    if (e.type === 'lich' && j) {
      const cap = j.captions[e.acc] || j.captions[j.acc] || '';
      h += cap ? `<div><div class="row" style="justify-content:space-between"><b style="font-size:var(--fs-md)">Caption của ${esc(aName(e.acc))} (1 bản trộn)</b><button class="btn btn-sm" data-op="spin">🔀 Bản khác</button></div><pre class="pc-cap" id="pc_spin">${esc(cap)}</pre></div>` : '<div class="down" style="font-size:var(--fs-sm)">Acc này chưa có caption cho món này.</div>';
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
    if (e.type === 'lich' && j && !refresh) spinOne(j.captions[e.acc] || j.captions[j.acc] || '', j.id);
    body.querySelectorAll('[data-rm]').forEach(b => b.onclick = ButtonUI.action(async () => { const [jobId, gid] = b.dataset.rm.split('|');
      await api('/api/post/plan/edit', 'POST', { id: e.planId, op: 'taskRm', jobId: +jobId, gid }); flash('Đã bỏ nhóm khỏi phiên – phiên tự khoá'); await pcLoad(); }));
    body.querySelectorAll('[data-op]').forEach(b => b.onclick = ButtonUI.action(async () => { const op = b.dataset.op;
      if (op === 'close') return pcClose();
      if (op === 'edit') { pcClose(); return poEdit(e.jobId); }
      if (op === 'now' || op === 'dry') { pcClose(); await poNow(e.jobId, op === 'dry'); return pcLoad(); }
      if (op === 'spin') return spinOne(j.captions[e.acc] || j.captions[j.acc] || '', j.id);
      if (op === 'copy') { const t = $('#pc_spin') ? $('#pc_spin').textContent : ''; try { await navigator.clipboard.writeText(t); flash('📋 Đã copy 1 bản caption'); } catch { prompt('Copy caption:', t); } return; }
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
  async function spinOne(cap, jobId) { const el = $('#pc_spin'); if (!el || !cap) return; try { const r = await api('/api/post/preview', 'POST', { caption: cap, jobId }); el.textContent = r.samples[0] || cap; } catch { } }
  function pcClose() {
    const key = pcOpenKey, trigger = returnFocus;
    pcOpenKey = null;
    returnFocus = null;
    detailRequest++;
    $('#pc_dlg').hidden = true;
    const item = trigger?.isConnected ? trigger : key && document.querySelector(`#pc_grid [data-key="${CSS.escape(key)}"]`);
    (item || $('#pc_add')).focus({ preventScroll: true });
  }
  $('#pc_dlg').addEventListener('click', ev => { if (ev.target.id === 'pc_dlg') pcClose(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#pc_dlg').hidden) { ev.stopPropagation(); pcClose(); } }, true);

  /* ---------- tìm giờ trống (trình sửa món) ---------- */
  window.pcFindFree = async function () {
    if (!poEd) return; const acc = $('#pe_acc').value, days = poEd.days || [];
    if (!days.length) return flash('Chọn ngày lặp trước đã');
    if (!CAL || pcWk !== 0) { pcWk = 0; CAL = await api('/api/post/calendar?from=' + monday().getTime()); }
    const j = poEd.id && PO.jobs.find(x => x.id === poEd.id); const n = j ? j.nGroups || 15 : 15, need = estMin(n);
    const [w0, w1] = (CAL.win || ['07:00', '23:30']).map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
    const busy = dw => CAL.events.filter(e => e.acc === acc && new Date(e.start).getDay() === dw && !(e.type === 'lich' && e.jobId === poEd.id) && stateOf(e).cls !== 'gone')
      .map(e => [minOf(e.start) - 15, minOf(e.start) + (e.end - e.start) / 60e3 + 15]);
    const B = days.map(busy);
    for (let m = w0; m + need <= w1; m += 5) if (B.every(iv => !iv.some(([a, b]) => m < b && a < m + need))) {
      $('#pe_tin').value = fmt(m); $('#pe_free').textContent = `${fmt(m)} trống (~${dur(need)} cho ${n} nhóm) – bấm + Thêm giờ`; return; }
    $('#pe_free').textContent = 'Không còn khung trống đủ dài trong các ngày đã chọn';
  };

  /* ---------- nút trên thanh ---------- */
  $('#pc_prev').onclick = () => { pcWk--; pcLoad(); }; $('#pc_next').onclick = () => { pcWk++; pcLoad(); };
  $('#pc_this').onclick = () => { pcWk = 0; pcLoad().then(() => pcScrollTo(evPos(Date.now()).m - 90)); };
  $('#pc_range').onclick = () => { pcFull = !pcFull; try { localStorage.setItem('lcr_pcfull', pcFull ? '1' : '0'); } catch { } pcRender(); };
  $('#pc_nowb').onclick = () => { if (pcWk) { pcWk = 0; pcLoad().then(() => pcScrollTo(evPos(Date.now()).m - 90)); } else pcScrollTo(evPos(Date.now()).m - 90); };
  $('#pc_add').onclick = () => { const m = Math.ceil((minOf(Date.now()) + 60) / 15) * 15; poEdit(0, { timeMode: 'manual', groupMode: 'list', times: [fmt(Math.min(m, 1425))], days: [new Date().getDay()], acc: pcAcc !== 'all' ? pcAcc : accs()[0].id }); };

  window.pcLoad = pcLoad; window.pcDirty = () => { if (typeof tab !== 'undefined' && tab === 'post' && poSub === 'cal') pcLoad(); };
  // cập nhật trực tiếp: 4 giây / lần khi đang xem lịch (không làm khi đang kéo khối)
  setInterval(() => { if (typeof tab === 'undefined' || tab !== 'post' || poSub !== 'cal' || pcDrag || document.hidden) return; pcLoad(true); }, 8000);
  // chấm "đang đăng" trên menu khi đang ở tab khác
  setInterval(() => { if (typeof PO === 'undefined' || !PO || !PO.accs) return; const b = $('#nav button[data-t="post"]'); if (b && !(tab === 'post' && poSub === 'cal')) b.classList.toggle('pc-live', PO.accs.some(a => a.busy)); }, 5000);
})();
