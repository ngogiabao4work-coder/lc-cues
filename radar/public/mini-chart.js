'use strict';
/* v5.11.0 – BIỂU ĐỒ NHỎ cho tab Thị trường (SVG thuần, không thư viện).
   MiniChart.mount(el, { id, labels, series:[{name, values, slot}], types, type, unit, fmt })
   Nút đổi kiểu: cot (cột cạnh nhau) · chong (cột chồng) · duong (đường) · tron (tròn) · bang (bảng). Nhớ kiểu em chọn theo từng biểu đồ. */
const MiniChart = (() => {
  const NAMES = { cot: 'Cột', chong: 'Cột chồng', duong: 'Đường', tron: 'Tròn', bang: 'Bảng' };
  let W = 640; const H = 240, PAD = { l: 44, r: 10, t: 12, b: 34 };   // W theo bề rộng khung lúc vẽ → chữ không bị co nhỏ
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => Number(v || 0).toLocaleString('vi-VN');
  const col = s => `var(--viz-${s || 1})`;
  const keyOf = id => 'lcr_chart_' + id;
  const nice = max => { if (max <= 5) return 5; const p = 10 ** Math.floor(Math.log10(max)), m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
  // cột: bo tròn 3px ở đầu số liệu, chân cột phẳng sát trục
  const bar = (x, y, w, h, r = 3) => { if (h <= 0) return ''; r = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };

  function legend(series) {
    if (series.length < 2) return '';
    return `<div class="mc-legend">${series.map(s => `<span><i style="background:${col(s.slot)}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  }
  function table(o) {
    const sum = o.series.map(s => s.values.reduce((a, b) => a + (b || 0), 0));
    return `<div class="mc-table"><table><thead><tr><th>${esc(o.labelName || '')}</th>${o.series.map(s => `<th class="num">${esc(s.name)}</th>`).join('')}</tr></thead><tbody>
      ${o.labels.map((l, i) => `<tr><td>${esc(l)}</td>${o.series.map(s => `<td class="num">${o.fmt ? o.fmt(s.values[i]) : num(s.values[i])}</td>`).join('')}</tr>`).join('')}
      <tr class="mc-sum"><td>Cộng</td>${sum.map(v => `<td class="num">${o.fmt ? o.fmt(v) : num(v)}</td>`).join('')}</tr></tbody></table></div>`;
  }
  function axes(max, n) {
    const ih = H - PAD.t - PAD.b, out = [];
    for (let k = 0; k <= 4; k++) { const v = max * k / 4, y = PAD.t + ih - ih * k / 4;
      out.push(`<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${y}" y2="${y}" class="mc-grid"/><text x="${PAD.l - 6}" y="${y + 4}" text-anchor="end" class="mc-tick">${num(Math.round(v))}</text>`); }
    return out.join('');
  }
  function xLabels(labels, x, bw) {
    const step = Math.max(1, Math.ceil(labels.length / 10));
    return labels.map((l, i) => i % step ? '' : `<text x="${x(i) + bw / 2}" y="${H - PAD.b + 16}" text-anchor="middle" class="mc-tick">${esc(String(l).length > 10 ? String(l).slice(0, 9) + '…' : l)}</text>`).join('');
  }
  function bars(o, stacked) {
    const n = o.labels.length, iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b, slot = iw / Math.max(1, n);
    const tot = i => o.series.reduce((a, s) => a + (s.values[i] || 0), 0);
    const max = nice(Math.max(1, ...(stacked ? o.labels.map((_, i) => tot(i)) : o.series.flatMap(s => s.values))));
    const groupW = Math.min(64, slot * 0.72), bw = stacked ? groupW : Math.max(2, (groupW - (o.series.length - 1) * 2) / o.series.length);
    const x = i => PAD.l + slot * i + (slot - groupW) / 2, y = v => ih * v / max;
    let marks = '';
    o.labels.forEach((_, i) => {
      if (stacked) {
        // cột chồng: khe 2px giữa các phần, chỉ phần trên cùng bo tròn
        const segs = o.series.map(s => ({ s, h: y(s.values[i] || 0) })).filter(g => g.h > 0);
        let base = PAD.t + ih;
        segs.forEach((g, k) => { const top = base - g.h, last = k === segs.length - 1, gap = k ? 2 : 0;
          marks += `<path d="${bar(x(i), top, groupW, Math.max(0.5, g.h - gap), last ? 3 : 0)}" fill="${col(g.s.slot)}"/>`; base = top; });
      } else o.series.forEach((s, k) => { const h = y(s.values[i] || 0); if (h) marks += `<path d="${bar(x(i) + k * (bw + 2), PAD.t + ih - h, bw, h)}" fill="${col(s.slot)}"/>`; });
      marks += `<rect x="${PAD.l + slot * i}" y="${PAD.t}" width="${slot}" height="${ih}" fill="transparent" data-i="${i}" class="mc-hit"/>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" role="img">${axes(max, n)}${marks}${xLabels(o.labels, x, groupW)}<line x1="${PAD.l}" x2="${W - PAD.r}" y1="${PAD.t + ih}" y2="${PAD.t + ih}" class="mc-axis"/></svg>`;
  }
  function lines(o) {
    const n = o.labels.length, iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
    const max = nice(Math.max(1, ...o.series.flatMap(s => s.values)));
    const x = i => PAD.l + (n < 2 ? iw / 2 : iw * i / (n - 1)), y = v => PAD.t + ih - ih * (v || 0) / max;
    const paths = o.series.map(s => `<polyline points="${s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="${col(s.slot)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`
      + (n <= 31 ? s.values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${col(s.slot)}" stroke="var(--card)" stroke-width="2"/>`).join('') : '')).join('');
    const hits = o.labels.map((_, i) => `<rect x="${x(i) - iw / Math.max(1, n) / 2}" y="${PAD.t}" width="${iw / Math.max(1, n)}" height="${ih}" fill="transparent" data-i="${i}" class="mc-hit"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img">${axes(max, n)}<line class="mc-cross" x1="0" x2="0" y1="${PAD.t}" y2="${PAD.t + ih}" style="display:none"/>${paths}${xLabels(o.labels, i => x(i) - 0, 0)}${hits}</svg>`;
  }
  function donut(o) {
    // 1 dãy số → chia theo nhãn (tối đa 8 phần, còn lại gộp "Khác"); nhiều dãy → chia theo dãy
    let parts = o.series.length > 1 ? o.series.map(s => ({ name: s.name, v: s.values.reduce((a, b) => a + (b || 0), 0), slot: s.slot }))
      : o.labels.map((l, i) => ({ name: l, v: o.series[0].values[i] || 0, slot: (i % 8) + 1 }));
    parts = parts.filter(p => p.v > 0).sort((a, b) => o.series.length > 1 ? 0 : b.v - a.v);
    if (parts.length > 8) { const rest = parts.slice(7); parts = [...parts.slice(0, 7), { name: `Khác (${rest.length})`, v: rest.reduce((a, p) => a + p.v, 0), slot: 8 }]; }
    const sum = parts.reduce((a, p) => a + p.v, 0) || 1, R = 88, r = 54, cx = 120, cy = 112;
    let a0 = -Math.PI / 2, arcs = '';
    for (const [i, p] of parts.entries()) {
      const a1 = a0 + 2 * Math.PI * p.v / sum, gap = parts.length > 1 ? 0.012 : 0, s = a0 + gap, e = a1 - gap, big = e - s > Math.PI ? 1 : 0;
      const P = (rr, a) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
      arcs += parts.length === 1 ? `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${col(p.slot)}" stroke-width="${R - r}" data-p="${i}" class="mc-hit"/>`
        : `<path d="M${P(R, s)}A${R},${R} 0 ${big} 1 ${P(R, e)}L${P(r, e)}A${r},${r} 0 ${big} 0 ${P(r, s)}Z" fill="${col(p.slot)}" data-p="${i}" class="mc-hit"/>`;
      a0 = a1;
    }
    const list = parts.map(p => `<li><i style="background:${col(p.slot)}"></i><span>${esc(p.name)}</span><b>${num(p.v)}</b><small>${Math.round(p.v / sum * 100)}%</small></li>`).join('');
    return { html: `<div class="mc-donut"><svg viewBox="0 0 240 224" role="img"><text x="${cx}" y="${cy - 2}" text-anchor="middle" class="mc-big">${num(sum)}</text><text x="${cx}" y="${cy + 16}" text-anchor="middle" class="mc-tick">tổng</text>${arcs}</svg><ul>${list}</ul></div>`, parts, sum };
  }

  function mount(el, o) {
    const types = o.types || ['cot', 'chong', 'duong', 'tron', 'bang'];
    let type = o.type || types[0];
    try { const saved = localStorage.getItem(keyOf(o.id)); if (saved && types.includes(saved)) type = saved; } catch { }
    const draw = () => {
      W = Math.max(300, Math.min(1100, Math.round(el.clientWidth || 640)));
      const bar_ = `<div class="mc-bar" role="group" aria-label="Đổi kiểu biểu đồ">${types.map(t => `<button type="button" data-t="${t}" class="${t === type ? 'on' : ''}" aria-pressed="${t === type}">${NAMES[t]}</button>`).join('')}</div>`;
      let body = '', d = null;
      if (!o.labels.length || !o.series.some(s => s.values.some(v => v > 0))) body = '<p class="mut">Chưa có dữ liệu trong khoảng này.</p>';
      else if (type === 'bang') body = table(o);
      else if (type === 'tron') { d = donut(o); body = d.html; }
      else body = (type === 'duong' ? lines(o) : bars(o, type === 'chong')) + legend(o.series);
      el.innerHTML = bar_ + `<div class="mc-plot">${body}<div class="mc-tip" hidden></div></div>`;
      el.querySelectorAll('.mc-bar button').forEach(b => b.onclick = () => { type = b.dataset.t; try { localStorage.setItem(keyOf(o.id), type); } catch { } draw(); });
      const tip = el.querySelector('.mc-tip'), plot = el.querySelector('.mc-plot'), cross = el.querySelector('.mc-cross');
      plot.onmousemove = e => {
        const t = e.target.closest('.mc-hit'); if (!t) { tip.hidden = true; if (cross) cross.style.display = 'none'; return; }
        let html;
        if (t.dataset.p !== undefined) { const p = d.parts[+t.dataset.p]; html = `<b>${esc(p.name)}</b><br>${num(p.v)} · ${Math.round(p.v / d.sum * 100)}%`; }
        else { const i = +t.dataset.i; html = `<b>${esc(o.labels[i])}</b>` + o.series.map(s => `<br><i style="background:${col(s.slot)}"></i>${esc(s.name)}: <b>${o.fmt ? o.fmt(s.values[i]) : num(s.values[i])}</b>`).join('');
          if (cross) { const bx = t.getBBox(); cross.setAttribute('x1', bx.x + bx.width / 2); cross.setAttribute('x2', bx.x + bx.width / 2); cross.style.display = ''; } }
        tip.innerHTML = html; tip.hidden = false;
        const r = plot.getBoundingClientRect(); tip.style.left = Math.min(r.width - 170, e.clientX - r.left + 12) + 'px'; tip.style.top = (e.clientY - r.top + 12) + 'px';
      };
      plot.onmouseleave = () => { tip.hidden = true; if (cross) cross.style.display = 'none'; };
    };
    draw();
    if (window.ResizeObserver && !el._mcRo) { let last = el.clientWidth; el._mcRo = new ResizeObserver(() => { if (Math.abs(el.clientWidth - last) > 40) { last = el.clientWidth; draw(); } }); el._mcRo.observe(el); }
  }
  return { mount, NAMES };
})();
