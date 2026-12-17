'use strict';

(() => {
  const el = id => document.getElementById(id);
  const review = el('po_review'), filter = el('po_repStatus'), output = el('po_rep');
  const reportData = el('po_reportData'), reportNotice = el('po_reportNotice'), reviewShortcut = el('po_reportReview');
  let period = 'today', offset = 0, reportSeq = 0, reviewSeq = 0, reviewId = 0, reviewFocus = false;
  let refreshAt = 0, reportKey = '', reviewKey = '', displayedPeriod = '';

  const number = new Intl.NumberFormat('vi-VN');
  const clock = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' });
  const rate = (n, total) => total ? (n / total).toLocaleString('vi-VN', { style: 'percent', maximumFractionDigits: 1 }) : '—';
  const stamp = t => clock.format(t);
  const displayPost = row => row.status === 'ok' && !row.link ? 'khong_ro' : row.status;
  const reason = s => String(s || '').replace(/\s*· ảnh: \S+/g, '');
  const openLink = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  const groupLink = gid => `https://www.facebook.com/groups/${encodeURIComponent(gid)}/`;

  function renderReport(r) {
    const t = r.total;
    try { renderCharts(r); } catch (e) { console.warn('biểu đồ', e); }
    const firstDay = r.dayKeys[0].split('-').reverse().join('/');
    const lastDay = r.dayKeys.at(-1).split('-').reverse().join('/');
    el('po_reportPeriod').textContent = firstDay === lastDay ? firstDay : firstDay + ' – ' + lastDay;
    el('po_reportSent').textContent = number.format(t.attempts);
    el('po_reportLive').textContent = number.format(t.posts);
    el('po_reportPending').textContent = number.format(t.pending);
    el('po_reportUncertain').textContent = number.format(t.uncertain);
    reviewShortcut.setAttribute('aria-pressed', String(r.filter === 'review'));
    const meta = [t.attempts ? rate(t.posts, t.attempts) + ' đã lên có link' : '',
      t.approved !== t.posts ? number.format(t.approved) + ' bài từng lên' : '',
      t.notPublished ? number.format(t.notPublished) + ' từ chối / không lên' : '',
      t.removed ? number.format(t.removed) + ' đã gỡ / link lỗi' : '',
      t.expired ? number.format(t.expired) + ' không rõ sau 14 ngày' : '',
      t.notFound ? number.format(t.notFound) + ' không tìm thấy' : '',
      t.buyers ? number.format(t.buyers) + ' bình luận hỏi mua' : ''].filter(Boolean);
    el('po_reportMeta').textContent = meta.join(' · ');
    el('po_reportMatching').textContent = number.format(r.matched) + ' lượt' +
      (r.filter ? ' · ' + filter.selectedOptions[0].textContent.trim() : '');
    const attempts = r.attempts.map(row => {
      const status = displayPost(row);
      const source = { facebook: 'mã Facebook', radar: 'Radar', manual: 'dán tay' }[row.confirmationSource];
      const detail = row.reason || (status === 'cho_duyet' ? 'Lượt gửi đã được ghi nhận là chờ duyệt.' : '');
      return `<tr role="row" data-attempt-id="${row.id}"><td role="cell">${stamp(row.postedAt)}<div class="po-report-meta">${esc(row.accName)}</div></td>
        <td role="cell"><b>${esc(row.title || 'Bài đăng')}</b><div class="po-report-meta">${esc(row.groupName || row.gid)}</div></td>
        <td role="cell">${poTag(...(POST_ST[status] || POST_ST.khong_ro))}
          ${row.publishedAt ? `<div class="po-report-meta">Giờ lên${row.confirmationSource === 'radar' ? ' (ước lượng)' : ''} ${stamp(row.publishedAt)}</div>` : ''}
          ${row.confirmedAt ? `<div class="po-report-meta">App xác nhận ${stamp(row.confirmedAt)}${source ? ' · ' + source : ''}</div>` : ''}</td>
        <td role="cell">${detail ? esc(reason(detail)) : ''}
          ${row.reviewNote ? `<div class="po-report-meta">${esc(row.reviewNote)}</div>` : ''}
          ${row.reviewedAt && !row.confirmedAt ? `<div class="po-report-meta">Kiểm tra ${stamp(row.reviewedAt)}</div>` : ''}
          ${row.link ? `<div>${openLink(row.link, 'Mở bài Facebook')}</div>` :
            ['cho_duyet', 'khong_ro'].includes(status) ? `<button class="btn" type="button" data-open-review="${row.id}" style="margin-top:var(--s1)">Đối soát</button>` : ''}</td></tr>`;
    }).join('');
    output.innerHTML = attempts ? `<div class="po-report-table"><table role="table" aria-labelledby="po_reportListTitle"><thead role="rowgroup"><tr role="row"><th scope="col">Giờ gửi</th><th scope="col">Món và nhóm</th>
      <th scope="col">Kết quả</th><th scope="col">Chi tiết và link bài</th></tr></thead><tbody role="rowgroup">${attempts}</tbody></table></div>` :
      `<p class="mut">${r.filter === 'review' ? 'Kỳ này không có lượt cần đối soát.' : 'Kỳ này chưa có lượt gửi thuộc trạng thái đã chọn.'}</p>`;
    if (r.more || r.offset) output.insertAdjacentHTML('beforeend', `<div class="row po-report-actions"><button type="button" class="btn" data-offset="${Math.max(0,r.offset - r.limit)}" ${r.offset ? '' : 'disabled'}>Trang trước</button>
      <span class="mut">${r.offset + 1}–${r.offset + r.attempts.length} / ${number.format(r.matched)}</span><button type="button" class="btn" data-offset="${r.offset + r.limit}" ${r.more ? '' : 'disabled'}>Trang sau</button></div>`);
    const groupRows = r.byGroup.map(g => `<tr><td>${esc(g.name || g.gid)}</td><td>${g.attempts}</td><td>${g.posts}</td>
      <td>${rate(g.posts,g.attempts)}</td><td>${g.pending}</td><td>${g.notPublished}</td><td>${g.buyers}</td></tr>`).join('');
    el('po_reportGroups').innerHTML = `<h3>Theo nhóm</h3>${groupRows ? `<div class="po-report-table"><table><thead><tr>
        <th>Nhóm</th><th>Gửi</th><th>Đã lên</th><th>Tỷ lệ</th><th>Chờ</th><th>Không lên</th><th>Hỏi mua</th></tr></thead><tbody>${groupRows}</tbody></table></div>` : '<p class="mut">Chưa có dữ liệu trong kỳ.</p>'}
      <div class="po-report-rank"><div><h3>Theo tài khoản</h3>${reportBreakdown(r.byAcc, a => a.accName)}</div>
      <div><h3>Theo giờ gửi</h3>${reportBreakdown(r.byHour, a => String(a.hour).padStart(2,'0') + ':00')}</div></div>
      ${r.byJob.length ? `<h3>Theo món và tài khoản</h3>${reportBreakdown(r.byJob, a => (a.title || 'Món #' + a.jobId) + ' · ' + a.accName)}` : ''}
      ${r.beforeSend.length ? `<h3>Lượt dừng trước khi gửi</h3><ul>${r.beforeSend.map(f => `<li>${esc(reason(f.msg))} · ${f.n}</li>`).join('')}</ul>` : ''}`;
    const whyRows = (r.uncertainWhy || []).map(w => `<li>${esc(w.accName)}: ${esc(reason(w.why))} · <b>${w.n}</b></li>`).join('');
    const weak = (r.weakGroups || []).map(g => `<li>${esc(g.name || g.gid)}: ${g.unclear}/${g.attempts} lượt chưa rõ (${rate(g.unclear, g.attempts)})</li>`).join('');
    el('po_reportWhy').innerHTML = whyRows || weak ? `<details class="po-report-section"><summary>Vì sao có lượt chưa rõ</summary>${whyRows ? `<ul>${whyRows}</ul>` : ''}${weak ? `<h3>Nhóm hay không rõ (trên 30%)</h3><ul>${weak}</ul>` : ''}</details>` : '';
    const commentCounts = r.commentTotals || {};
    const totals = Object.entries({first:'Bình luận đầu', up:'Up bài', reply:'Trả lời khách'}).map(([kind, label]) => {
      const count = commentCounts[kind] || { attempted: 0, published: 0 };
      return `${label}: <b>${count.published}</b> đã đăng · ${count.attempted} đã thử`;
    }).join(' · ');
    const cRows = r.comments.map(c => `<tr><td>${c.scheduledAt ? stamp(c.scheduledAt) : '—'}</td><td>${stamp(c.t)}<div class="po-report-meta">${c.commentId ? 'Đã đăng · mã ' + esc(c.commentId) : 'Đã thử · chưa đọc được mã'}</div></td>
      <td>${({first:'Bình luận đầu',up:'Up bài',reply:'Trả lời khách'})[c.kind]}<div class="po-report-meta">${esc(c.title || c.groupName)}</div></td>
      <td class="po-report-caption">${esc(c.text)}${c.link ? '<div>' + openLink(c.link, 'Mở bài Facebook') + '</div>' : ''}</td></tr>`).join('');
    el('po_reportComments').innerHTML = `<p class="mut">${totals}</p>` + (cRows ? `<div class="po-report-table"><table><thead><tr><th>Hẹn</th><th>Giờ thử gửi</th><th>Loại</th><th>Nội dung</th></tr></thead>
      <tbody>${cRows}</tbody></table></div>` : '<p class="mut">Chưa có lượt bình luận nào ghi đủ nội dung và giờ cho từng bài trong kỳ.</p>');
  }

  /* ===== v4.3.19: biểu đồ (SVG thuần, không cần mạng) ===== */
  const C_LIVE = 'var(--mua)', C_WAIT = 'var(--hoi)', C_FAIL = 'var(--ban)', C_OTHER = 'var(--mut)';
  const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
  const legend = items => `<div class="po-legend">${items.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>`;
  const bands = [['posts', C_LIVE, 'Đã lên có link'], ['pending', C_WAIT, 'Chờ duyệt'],
    ['unavailable', C_FAIL, 'Không lên / gỡ / mất link'], ['uncertain', C_OTHER, 'Cần đối soát'], ['expired', 'var(--ink)', 'Không rõ']];
  const chartCounts = row => ({
    attempts: row.attempts, posts: row.posts, pending: row.pending, uncertain: row.uncertain, expired: row.expired || 0,
    unavailable: row.notPublished + row.removed + row.notFound
  });
  function stackedDays(r) {   // lượt gửi theo ngày: đã lên / chờ / không lên / chưa rõ
    const days = r.dayKeys;
    const by = new Map(days.map(day => [day, { attempts: 0, posts: 0, pending: 0, unavailable: 0, uncertain: 0, expired: 0 }]));
    for (const row of r.byDay) {
      const bucket = by.get(row.day);
      if (!bucket) continue;
      for (const [key, value] of Object.entries(chartCounts(row))) bucket[key] += value;
    }
    const vals = days.map(d => by.get(d)), max = Math.max(1, ...vals.map(v => v.attempts));
    const W = 640, H = 190, padL = 30, padB = 22, bw = (W - padL) / days.length, step = Math.ceil(days.length / 10);
    let bars = '';
    vals.forEach((v, i) => { let y = H - padB; const x = padL + i * bw + bw * 0.15, w = Math.max(2, bw * 0.7);
      for (const [key, color] of bands) { const h = (H - padB - 8) * v[key] / max; if (h > 0) { y -= h; bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${color}"/>`; } }
      const counts = bands.map(([key, , label]) => `${label} ${number.format(v[key])}`).join(' · ');
      bars += `<rect data-report-day="${days[i]}" x="${(padL + i * bw).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - padB}" fill="transparent"><title>${days[i].split('-').reverse().slice(0, 2).join('/')} · ${number.format(v.attempts)} lượt · ${counts}</title></rect>`;
      if (i % step === 0) bars += `<text x="${(padL + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${days[i].split('-').reverse().slice(0, 2).join('/')}</text>`; });
    const grid = [0.5, 1].map(f => `<line x1="${padL}" x2="${W}" y1="${(H - padB - (H - padB - 8) * f).toFixed(1)}" y2="${(H - padB - (H - padB - 8) * f).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="${padL - 4}" y="${(H - padB - (H - padB - 8) * f + 4).toFixed(1)}" text-anchor="end">${Math.round(max * f)}</text>`).join('');
    const sum = vals.reduce((a, v) => ({ posts: a.posts + v.posts, attempts: a.attempts + v.attempts }), { posts: 0, attempts: 0 });
    return `<div class="po-chart" style="grid-column:1/-1"><h4>Lượt gửi mỗi ngày</h4><div class="sub" id="po_dailyChartTotals">${number.format(sum.attempts)} lượt · ${number.format(sum.posts)} đã lên có link${sum.attempts ? ' (' + rate(sum.posts, sum.attempts) + ')' : ''}</div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ lượt gửi theo ngày">${grid}${bars}</svg>${legend(bands.map(([, color, label]) => [color, label]))}</div>`;
  }
  function donut(t) {   // tỷ lệ trạng thái
    const counts = chartCounts(t);
    const parts = bands.map(([key, color, label]) => [counts[key], color, label]).filter(([n]) => n > 0);
    const all = parts.reduce((a, p) => a + p[0], 0); if (!all) return '';
    let a0 = -Math.PI / 2, arcs = '';
    const R = 62, r = 40, cx = 80, cy = 80, pt = (rad, a) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
    for (const [n, c, lab] of parts) { const a1 = a0 + 2 * Math.PI * n / all - 0.0001; const big = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0] = pt(R, a0), [x1, y1] = pt(R, a1), [x2, y2] = pt(r, a1), [x3, y3] = pt(r, a0);
      arcs += `<path d="M${x0} ${y0}A${R} ${R} 0 ${big} 1 ${x1} ${y1}L${x2} ${y2}A${r} ${r} 0 ${big} 0 ${x3} ${y3}Z" fill="${c}"><title>${lab} · ${number.format(n)} (${rate(n, all)})</title></path>`; a0 = a1; }
    return `<div class="po-chart"><h4>Kết quả lượt gửi</h4><div class="sub">${number.format(all)} lượt trong kỳ</div>
      <div class="row" style="gap:var(--s3);align-items:center"><svg viewBox="0 0 160 160" style="width:130px;flex:none">${arcs}<text x="80" y="78" text-anchor="middle" style="font-size:var(--fs-lg);font-weight:700;fill:var(--ink)">${rate(t.posts, all)}</text><text x="80" y="96" text-anchor="middle">đã lên có link</text></svg>
      <div style="font-size:var(--fs-sm);line-height:var(--lh-body)">${parts.map(([n, c, lab]) => `<div><i style="display:inline-block;width:10px;height:10px;border-radius:calc(var(--r-xs) - var(--r-step));background:${c};margin-right:var(--s-6px)"></i>${lab} · <b>${number.format(n)}</b> <span class="mut">(${rate(n, all)})</span></div>`).join('')}</div></div></div>`;
  }
  function hbars(title, sub, rows, label) {   // thanh ngang: gửi + phần đã lên
    if (!rows.length) return '';
    const max = Math.max(1, ...rows.map(x => x.attempts));
    return `<div class="po-chart"><h4>${title}</h4><div class="sub">${sub}</div>${rows.map(x => `<div class="po-hbar" title="${esc(label(x))} · ${number.format(x.attempts)} lượt · ${number.format(x.posts)} đã lên có link (${rate(x.posts, x.attempts)})">
      <span class="nm">${esc(label(x))}</span><span class="tr" style="width:${Math.max(4, 100 * x.attempts / max)}%"><span style="width:${pct(x.posts, x.attempts)}%;background:${C_LIVE}"></span><span style="flex:1;background:${C_OTHER}"></span></span>
      <b>${rate(x.posts, x.attempts)}</b></div>`).join('')}${legend([[C_LIVE, 'Đã lên có link'], [C_OTHER, 'Trạng thái khác']])}</div>`;
  }
  function hours(r) {   // giờ gửi: cột = số lượt, chấm = tỷ lệ lên
    if (!r.byHour.length) return '';
    const by = new Map(r.byHour.map(h => [Number(h.hour), h])), max = Math.max(1, ...r.byHour.map(h => h.attempts));
    const W = 420, H = 150, bw = W / 24; let g = '';
    for (let h = 0; h < 24; h++) { const x = by.get(h); const n = x?.attempts || 0, hh = (H - 30) * n / max, p = x ? pct(x.posts, n) : 0;
      g += `<rect x="${(h * bw + 2).toFixed(1)}" y="${(H - 20 - hh).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${hh.toFixed(1)}" rx="2" fill="${n ? C_WAIT : 'transparent'}" opacity=".35"><title>${h}h · ${number.format(n)} lượt gửi</title></rect>`;
      if (n) g += `<circle cx="${(h * bw + bw / 2).toFixed(1)}" cy="${(H - 20 - (H - 30) * p / 100).toFixed(1)}" r="3.5" fill="${C_LIVE}"><title>${h}h · ${rate(x.posts, n)} đã lên có link</title></circle>`;
      if (h % 3 === 0) g += `<text x="${(h * bw + bw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle">${h}h</text>`; }
    return `<div class="po-chart"><h4>Theo giờ gửi</h4><div class="sub">Cột = số lượt gửi · chấm xanh = % bài lên</div><svg viewBox="0 0 ${W} ${H}">${g}</svg></div>`;
  }
  function commentChart(r) {   // bình luận đầu / up / trả lời: đã thử vs đã thấy trên FB, theo ngày
    const ct = r.commentTotals || {}; const kinds = [['first', 'Bình luận đầu', 'var(--acc)'], ['up', 'Up bài', 'var(--mua)'], ['reply', 'Trả lời khách', 'var(--ban)']];
    if (!kinds.some(([k]) => (ct[k]?.attempted || 0) > 0)) return '';
    const days = r.dayKeys, W = 420, H = 150, padB = 20, bw = W / days.length;
    const per = new Map(); for (const x of r.commentsByDay || []) { if (!per.has(x.day)) per.set(x.day, {}); per.get(x.day)[x.kind] = x.n; }
    const max = Math.max(1, ...days.map(d => Object.values(per.get(d) || {}).reduce((a, b) => a + b, 0)));
    let g = ''; days.forEach((d, i) => { let y = H - padB; for (const [k, , c] of kinds) { const n = per.get(d)?.[k] || 0, h = (H - padB - 6) * n / max; if (h > 0) { y -= h; g += `<rect x="${(i * bw + bw * .15).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, bw * .7).toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${c}"><title>${d.slice(5)} · ${k}: ${n}</title></rect>`; } } });
    return `<div class="po-chart"><h4>Bình luận đầu · Up · Trả lời khách</h4><div class="sub">${kinds.map(([k, lab]) => `${lab} ${ct[k]?.attempted || 0} (${ct[k]?.published || 0} đã thấy)`).join(' · ')}</div>
      <svg viewBox="0 0 ${W} ${H}">${g}</svg>${legend(kinds.map(([, lab, c]) => [c, lab]))}</div>`;
  }
  function renderCharts(r) {
    const box = el('po_reportCharts'); if (!box) return;
    const topGroups = [...r.byGroup].sort((a, b) => b.attempts - a.attempts).slice(0, 8);
    box.innerHTML = stackedDays(r) + donut(r.total) + hbars('Theo tài khoản', 'Độ dài thanh = số lượt gửi · phần xanh = đã lên', r.byAcc, a => a.accName) + hours(r) + commentChart(r)
      + hbars('8 nhóm gửi nhiều nhất', 'Nhóm nào hay duyệt bài, nhóm nào hay chặn', topGroups, g => g.name || g.gid);
  }

  function reportBreakdown(rows, label) {
    if (!rows.length) return '<p class="mut">Chưa có dữ liệu trong kỳ.</p>';
    return `<table><thead><tr><th>Phân nhóm</th><th>Gửi</th><th>Đã lên</th><th>Tỷ lệ</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(label(r))}</td><td>${r.attempts}</td><td>${r.posts}</td><td>${rate(r.posts,r.attempts)}</td></tr>`).join('')}</tbody></table>`;
  }

  function showReportNotice(text) {
    reportNotice.textContent = text;
    reportNotice.hidden = !text;
  }

  function loadReportList() {
    reportKey = '';
    el('po_reportMatching').textContent = 'Đang tải lượt gửi…';
    output.replaceChildren();
    poReport();
  }

  async function poReport(nextPeriod) {
    if (nextPeriod !== undefined) {
      period = String(nextPeriod);
      offset = 0;
    }
    const request = ++reportSeq;
    for (const b of el('po_rdays').querySelectorAll('button')) {
      const selected = b.dataset.d === period;
      b.classList.toggle('on', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    if (period !== displayedPeriod) {
      reportData.hidden = true;
      el('po_reportPeriod').textContent = '';
      showReportNotice('Đang tải báo cáo…');
    }
    try {
      const query = new URLSearchParams({ days: period, offset, status: filter.value });
      const response = await api('/api/post/report?' + query, 'GET', null, true);
      if (request !== reportSeq) return;
      const data = response.dayKeys ? response : legacyReport(response, period, filter.value);
      if (!data || !Array.isArray(data.attempts) || data.period !== period) {
        showReportNotice('Mở lại LC Radar để nạp báo cáo mới.');
        return;
      }
      offset = data.offset;
      const { since, until, ...content } = data;
      const key = JSON.stringify(content);
      if (reportKey !== key) { renderReport(content); reportKey = key; }
      displayedPeriod = period;
      reportData.hidden = false;
      showReportNotice('');
    } catch {
      if (request !== reportSeq) return;
      reportData.hidden = true;
      displayedPeriod = reportKey = '';
      showReportNotice('Chưa tải được báo cáo. Chọn lại khoảng ngày để thử lại.');
    }
  }

  // Giao diện có thể đã được tải lại trong khi tiến trình LC Radar cũ còn đang chạy.
  function legacyReport(r, selected, status) {
    if (!['7', '30'].includes(selected) || !Array.isArray(r.attempts) || r.days !== Number(selected)) return null;
    const keys = new Set([...r.byDay, ...r.commentsByDay].map(row => row.day));
    const now = new Date(Date.now() + 7 * 3600000);
    keys.add(now.toISOString().slice(0, 10));
    const metrics = { live: 'posts', pending: 'pending', review: 'uncertain', failed: 'notPublished', removed: 'removed', notfound: 'notFound', expired: 'expired' };
    return { ...r, period: selected, dayKeys: [...keys].sort(), filter: status, matched: r.total[metrics[status] || 'attempts'] };
  }

  function revealReportTarget(target, focus = target) {
    const list = el('po_reportList'); if (list && list.contains(target)) list.open = true;
    target.scrollIntoView({ block: 'start' });
    focus.focus({ preventScroll: true });
  }

  function poGoReview(id = 0) {
    reviewId = Number(id) || 0;
    reviewFocus = !!reviewId;
    poSubGo('rep');
    if (!reviewFocus) revealReportTarget(el('po_reviewPanel'), el('po_reviewTitle'));
  }

  async function poReview() {
    const request = ++reviewSeq;
    if (!review.textContent.trim()) review.textContent = 'Đang tải lượt gửi…';
    try {
      const query = reviewId ? '?' + new URLSearchParams({ focus: reviewId }) : '';
      const data = await api('/api/post/review' + query, 'GET', null, true);
      if (request !== reviewSeq) return;
      renderBulk(data.bulk, data.total);
      const key = JSON.stringify(data);
      if (key !== reviewKey) {
        const open = new Map([...review.querySelectorAll('details[open]')].map(d => [d.id, d.querySelector('input')?.value || '']));
        review.innerHTML = data.rows.map(row => {
          const [label, color] = POST_ST[row.status === 'cho_duyet' ? 'cho_duyet' : 'khong_ro'];
          return `<details class="po-review-row" id="po-review-${row.id}"><summary><b>${esc(row.title || 'Bài đăng')}</b> · ${esc(row.groupName || row.gid)}
              · ${esc(row.accName)} · ${stamp(row.postedAt)} ${poTag(label,color)}</summary>
            <p class="po-review-caption">${esc(row.text)}</p>
            ${row.reason || row.reviewNote ? `<p class="po-report-meta">${esc(row.reviewNote || row.reason)}${row.reviewedAt ? ' · ' + stamp(row.reviewedAt) : ''}</p>` : ''}
            <div class="row po-report-actions">
              <button type="button" class="btn" data-check="${row.id}" ${row.checking ? 'disabled aria-busy="true"' : ''}>${row.checking ? 'Đang kiểm tra…' : 'Kiểm tra Facebook'}</button>
              ${openLink(groupLink(row.gid), 'Mở nhóm Facebook')}
            </div>
            <form data-review-id="${row.id}">
              <label for="po-link-${row.id}">Link bài đã lên</label>
              <input type="url" name="link" id="po-link-${row.id}" placeholder="https://www.facebook.com/groups/…" required>
              <div class="row po-report-actions"><button class="btn pri" name="status" value="ok">Xác nhận đã lên</button>
                <button class="btn danger" name="status" value="khong_len" formnovalidate>Xác nhận bài không lên</button></div>
              <span class="po-report-meta" role="status"></span>
            </form></details>`;
        }).join('') || '<p class="mut">Tất cả lượt gửi đã được đối soát.</p>';
        if (data.total > data.rows.length) review.insertAdjacentHTML('afterbegin', `<p class="mut">Đang hiện ${data.rows.length} / ${data.total} lượt chờ xử lý.</p>`);
        for (const [id, text] of open) {
          const details = el(id);
          if (details) { details.open = true; details.querySelector('input').value = text; }
        }
        reviewKey = key;
      }
      if (reviewId) {
        const node = el('po-review-' + reviewId);
        if (reviewFocus) {
          if (node) {
            node.open = true;
            revealReportTarget(node, node.querySelector('summary'));
          } else {
            revealReportTarget(el('po_reviewPanel'), el('po_reviewTitle'));
            flash('Lượt gửi này đã rời danh sách đối soát.');
          }
          reviewFocus = false;
        }
        if (!node) reviewId = 0;
      }
    } catch {
      if (request === reviewSeq) { review.textContent = 'Chưa tải được lượt gửi. Bấm Làm mới để thử lại.'; reviewKey = ''; }
    }
  }

  let bulkRunning = false;
  function renderBulk(b, total) {
    const box = el('po_reviewBulk'), all = el('po_reviewAll'), skip = el('po_reviewSkip');
    bulkRunning = !!b?.running;
    all.disabled = bulkRunning || !total; skip.disabled = bulkRunning || !total;
    ButtonUI.busy(all, bulkRunning);
    all.textContent = bulkRunning ? 'Đang đối soát…' : `Đối soát hết ngay${total ? ' (' + total + ')' : ''}`;
    if (!b) { box.textContent = ''; return; }
    const head = bulkRunning ? `Đang đối soát: ${b.done}/${b.total} nhóm` : `Đối soát xong ${b.done}/${b.total} nhóm lúc ${stamp(b.endedAt)}`;
    box.textContent = `${b.viaRadar ? `Radar xác nhận ${b.viaRadar} lượt · ` : ''}${head} · tìm thấy ${b.found} lượt · chưa thấy ${b.missing}${b.skipped ? ` · ${b.skipped} nhóm bỏ qua vì tài khoản đang tạm nghỉ` : ''}${b.current?.length ? ' · ' + b.current.join(' · ') : ''}`;
  }
  el('po_reviewAll').addEventListener('click', ButtonUI.action(async () => {
    try {
      const r = await api('/api/post/review/all', 'POST', {}, true);
      flash((r.bulk?.viaRadar ? `Radar xác nhận ${r.bulk.viaRadar} lượt. ` : '') + (r.bulk?.total ? `Đã xếp đối soát ${r.bulk.total} nhóm (${r.bulk.posts} lượt)` : 'Không còn nhóm nào cần mở Facebook đối soát'));
      refreshAt = 0; await poReview();
    } catch (err) { flash(err.message); }
  }));
  el('po_reviewSkip').addEventListener('click', ButtonUI.action(async () => {
    if (!confirm('Chuyển MỌI lượt đang chờ đối soát thành "Không tìm thấy"?\nNhóm sẽ được mở khoá để gửi lại. Các lượt này vẫn xem được trong Báo cáo.')) return;
    try {
      const r = await api('/api/post/review/skip', 'POST', { confirm: true }, true);
      flash(`Đã bỏ qua ${r.n} lượt`);
      await Promise.all([poReview(), poReport(), loadPost()]);
    } catch (err) { flash(err.message); }
  }));
  output.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.openReview) return poGoReview(button.dataset.openReview);
    if (button.hasAttribute('data-offset')) {
      offset = Number(button.dataset.offset);
      loadReportList();
      revealReportTarget(el('po_reportListTitle'));
    }
  });
  filter.addEventListener('change', () => {
    offset = 0;
    loadReportList();
  });
  reviewShortcut.addEventListener('click', () => {
    filter.value = 'review';
    offset = 0;
    loadReportList();
    revealReportTarget(el('po_reportListTitle'));
  });
  el('po_reportShowCharts').addEventListener('click', () => {
    const details = el('po_reportGraphs');
    details.open = true;
    revealReportTarget(details, details.querySelector('summary'));
  });
  review.addEventListener('click', async e => {
    const button = e.target.closest('button[data-check]');
    if (!button) return;
    button.disabled = true; ButtonUI.busy(button, true);
    try {
      await api('/api/post/review/check', 'POST', { id: Number(button.dataset.check) }, true);
      button.textContent = 'Đang kiểm tra…';
      flash('Đã xếp lượt kiểm tra Facebook');
      await poReview();
    } catch (err) { button.disabled = false; ButtonUI.busy(button, false); flash(err.message); }
  });
  review.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, status = e.submitter?.value;
    if (status !== 'ok' && status !== 'khong_len') return;
    if (status === 'khong_len' && !confirm('Em đã kiểm tra và xác nhận lượt này không lên bài?')) return;
    const buttons = [...form.querySelectorAll('button')], message = form.querySelector('[role=status]');
    for (const b of buttons) b.disabled = true;
    ButtonUI.busy(e.submitter, true);
    message.textContent = 'Đang lưu…';
    try {
      await api('/api/post/review', 'POST', { id: Number(form.dataset.reviewId), status, link: form.elements.link.value.trim() }, true);
      flash('Đã lưu kết quả đối soát');
      await Promise.all([poReview(), poReport(), loadPost()]);
    } catch (err) {
      message.textContent = err.message;
      for (const b of buttons) b.disabled = false;
    } finally { ButtonUI.busy(e.submitter, false); }
  });
  setInterval(() => {
    if (tab !== 'post' || poSub !== 'rep' || document.activeElement?.closest('.po-review-row form')) return;
    if (Date.now() < refreshAt) return;
    refreshAt = Date.now() + (bulkRunning ? 4000 : 15000);
    poReview();
    poReport();
  }, 5000);
  Object.assign(window, { poReport, poReview, poGoReview });
})();
