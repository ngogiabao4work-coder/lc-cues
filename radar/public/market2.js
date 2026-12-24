'use strict';
/* v5.11.0 – THỊ TRƯỜNG 2 KHU: 👥 Khách (người mua / bán lẻ) · 🌐 Tổng (mọi bài mua bán gậy, chia lớp).
   Mỗi khu có tab nhỏ; biểu đồ có nút đổi kiểu (MiniChart). Bộ lọc thời gian / HCM / loại dùng chung với phần cũ. */
const market2 = (() => {
  const groups = {
    khach: [
      {label:'Tổng quan', views:{tq:'Tổng quan'}},
      {label:'Nhu cầu', views:{co:'Cơ hội gom / bán', xh:'Xếp hạng model', cay:'Cây nhu cầu'}},
      {label:'Thu mua và vốn', views:{offers:'Rao giá thấp', valuation:'Định giá thu mua', capital:'Hiệu suất vốn'}}
    ],
    tong: [
      {label:'Tổng quan', views:{tq:'Tổng quan'}},
      {label:'Sản phẩm', views:{hang:'Hãng và loại', model:'Model và giá'}},
      {label:'Người bán', views:{nguoi:'Người bán'}}
    ]
  };
  const LAYER_SLOT = { le: 1, dealer: 2, em: 3, black: 4 };
  const sub = {khach:'tq', tong:'tq'};
  let zone = 'khach', req = 0;
  // Dùng lại mã báo cáo đã chọn ở các bản trước, kể cả báo cáo nay nằm trong nhóm con.
  try {
    zone = localStorage.getItem('lcr_mk_zone') === 'tong' ? 'tong' : 'khach';
    const stored = JSON.parse(localStorage.getItem('lcr_mk_sub') || '{}');
    for (const [key, list] of Object.entries(groups)) {
      const view = stored?.[key];
      if (typeof view === 'string' && list.some(group=>Object.hasOwn(group.views,view))) sub[key] = view;
    }
  } catch {}
  const n = v => Number(v || 0).toLocaleString('vi-VN');
  const money = v => v ? (v >= 1e6 ? (Math.round(v / 1e5) / 10).toLocaleString('vi-VN') + ' tr' : Math.round(v / 1e3) + 'k') : '–';
  const short = d => d.slice(8, 10) + '/' + d.slice(5, 7);

  function press(button, active) {
    button.classList.toggle('on',active);
    button.setAttribute('aria-pressed',String(active));
  }
  function drawTabs() {
    $$('#mk_zone button').forEach(b=>press(b,b.dataset.z===zone));
    const tabs = $('#mk_tabs'), view = $('#mk_view');
    if (tabs.dataset.zone !== zone) {
      tabs.dataset.zone = zone;
      tabs.innerHTML = groups[zone].map((group,index)=>
        `<button type="button" data-group="${index}">${group.label}</button>`).join('');
    }
    const current = groups[zone].find(group=>Object.hasOwn(group.views,sub[zone]));
    current.last = sub[zone];
    groups[zone].forEach((group,i)=>press(tabs.children[i],group===current));
    const options = Object.entries(current.views);
    view.hidden = options.length === 1;
    if (view.dataset.group !== current.label) {
      view.dataset.group = current.label;
      view.replaceChildren(...options.map(([key,label])=>new Option(label,key)));
    }
    view.value = sub[zone];
    $$('#mkt .mkp').forEach(p => { p.hidden = !(p.dataset.z === zone && p.dataset.k === sub[zone]); });
  }
  function save() { try { localStorage.setItem('lcr_mk_zone', zone); localStorage.setItem('lcr_mk_sub', JSON.stringify(sub)); } catch { } }

  function funnel(d) {
    const max = Math.max(1, ...d.funnel.filter(f => !f.minus && f.key !== 'read').map(f => f.BAN + f.MUA));
    const rows = d.funnel.map(f => {
      if (f.key === 'read') return `<tr><td>${esc(f.name)}</td><td class="num" colspan="2">${n(f.n)}</td><td></td></tr>`;
      const w = Math.round((f.BAN + f.MUA) / max * 100);
      return `<tr class="${f.minus ? 'mut' : f.key === 'le' ? 'mk-strong' : ''}"><td>${esc(f.name)}</td><td class="num">${n(f.MUA)}</td><td class="num">${n(f.BAN)}</td>
        <td style="width:30%">${f.minus ? '' : `<div class="mk-fbar"><i style="width:${w}%"></i></div>`}</td></tr>`;
    }).join('');
    return `<table class="mk-funnel"><thead><tr><th>Đường đi của số liệu (${d.days} ngày)</th><th class="num">Cần mua</th><th class="num">Đang bán</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function kpis(d) {
    const tiles = [[n(d.perDay.BAN), 'bài bán / ngày'], [n(d.perDay.MUA), 'bài cần mua / ngày'], [n(d.BAN), `bài bán ${d.days} ngày`], [n(d.MUA), `bài cần mua ${d.days} ngày`],
      [d.BAN ? Math.round(d.MUA / d.BAN * 100) + '%' : '–', 'người tìm / người bán'], [n(d.copies), 'bài chép caption (người khác đăng y chữ)']];
    return tiles.map(([v, l]) => `<div class="stat"><div class="n">${v}</div><div class="l">${esc(l)}</div></div>`).join('');
  }
  function scanNote(d) {
    if (!d.scan.marks.length) return '';
    return `<p class="warnline" style="font-size:var(--fs-sm)" title="${esc(d.scan.marks.map(m => `${short(m.day)}: ${n(m.read)} lượt, thường ~${n(m.before)}`).join('\n'))}">Ngày ${d.scan.marks.map(m => short(m.day)).join(', ')} Radar đọc nhiều / ít khác thường (đổi cách quét). Số lên xuống quanh các ngày này phần lớn do Radar, không hẳn do thị trường.</p>`;
  }
  function overview(d) {
    const z = d.zone;
    const box = $(`#mk_${z}_tq`), open = box.querySelector('.more-data')?.open;
    box.innerHTML = `${z === 'tong' ? `<div class="grid">${kpis(d)}</div>` : ''}${scanNote(d)}
      <div class="card" style="margin:var(--s3) 0 0"><h2>${z === 'tong' ? 'Bài bán mỗi ngày theo lớp người bán' : 'Cần mua và đang bán mỗi ngày'}</h2><div id="mk_${z}_daily"></div></div>
      <details class="card more-data" ${open ? 'open' : ''}><summary>Đường đi của số liệu và khu vực</summary>${z === 'khach' ? `<div class="grid">${kpis(d)}</div>` : ''}<div class="mk-two"><div style="min-width:0;overflow-x:auto">${funnel(d)}<p class="mut" style="font-size:var(--fs-sm);margin:var(--s2) 0 0">Radar là <b>mẫu</b>: chỉ thấy bài ở các nhóm nó vào. Bài share sang nhiều nhóm tính 1 lần. Bài người khác chép y chữ vẫn tính riêng (cây khác nhau).
        ${n(d.noBrand.BAN)} bài bán và ${n(d.noBrand.MUA)} bài mua chưa nhận ra hãng nên không có trong bảng hãng / model.</p></div>
      <div style="min-width:0"><h2>Khu vực</h2><div id="mk_${z}_region"></div></div></div></details>`;
    const labels = d.daily.labels.map(short);
    const series = z === 'tong'
      ? ['le', 'dealer', 'em', 'black'].map(l => ({ name: d.layerName[l], values: d.daily.layers[l], slot: LAYER_SLOT[l] })).filter(s => s.values.some(v => v))
      : [{ name: 'Cần mua', values: d.daily.MUA, slot: 1 }, { name: 'Đang bán', values: d.daily.BAN, slot: 2 }];
    MiniChart.mount($(`#mk_${z}_daily`), { id: 'mk_daily_' + z, labels, series, labelName: 'Ngày', type: z === 'tong' ? 'chong' : 'duong' });
    MiniChart.mount($(`#mk_${z}_region`), { id: 'mk_region_' + z, labels: d.regions.map(r => r.name), series: [{ name: 'Cần mua', values: d.regions.map(r => r.MUA), slot: 1 }, { name: 'Đang bán', values: d.regions.map(r => r.BAN), slot: 2 }], labelName: 'Khu vực', type: 'bang', types: ['bang', 'cot', 'tron'] });
  }
  function brandsTab(d) {
    const box = $('#mk_tong_hang');
    const known = l => l.filter(r => r.name !== '(chưa rõ)'), unk = l => l.find(r => r.name === '(chưa rõ)') || { MUA: 0, BAN: 0 };
    const note = l => `<span class="mut" style="font-size:var(--fs-sm);font-weight:400"> · chưa nhận ra: ${n(unk(l).BAN)} bài bán, ${n(unk(l).MUA)} bài mua (không vẽ)</span>`;
    box.innerHTML = `<div class="mk-two"><div class="card" style="margin:0"><h2>Theo hãng${note(d.brands)}</h2><div id="mk_brand"></div></div><div class="card" style="margin:0"><h2>Theo loại${note(d.types)}</h2><div id="mk_type"></div></div></div>
      <div class="card" style="margin:var(--s3) 0 0"><h2>Ai đang bán: bán lẻ, Dealer, em…</h2><div id="mk_layer"></div></div>`;
    const two = list => [{ name: 'Cần mua', values: list.map(r => r.MUA), slot: 1 }, { name: 'Đang bán', values: list.map(r => r.BAN), slot: 2 }];
    const B = known(d.brands), T = known(d.types);
    MiniChart.mount($('#mk_brand'), { id: 'mk_brand', labels: B.map(r => r.name), series: two(B), labelName: 'Hãng', type: 'cot' });
    MiniChart.mount($('#mk_type'), { id: 'mk_type', labels: T.map(r => r.name), series: two(T), labelName: 'Loại', type: 'cot' });
    const L = ['le', 'dealer', 'em', 'black'];
    MiniChart.mount($('#mk_layer'), { id: 'mk_layer', labels: L.map(l => d.layerName[l]), series: [{ name: 'Bài bán', values: L.map(l => d.byLayer[l].BAN), slot: 2 }], labelName: 'Lớp người bán', type: 'tron', types: ['tron', 'cot', 'bang'] });
  }
  function modelsTab(d) {
    const box = $('#mk_tong_model');
    const rows = d.models.map((m, i) => `<tr><td>${i + 1}</td><td><b>${esc(m.model)}</b> <span class="mut">${esc(m.brand)}</span></td><td class="num">${n(m.BAN)}</td><td class="num">${n(m.sellers)}</td><td class="num">${n(m.dealer)}</td>
      <td class="num">${n(m.MUA)}</td><td class="num">${m.ratio === null ? '–' : Math.round(m.ratio * 100) + '%'}</td>
      <td class="num" title="${m.nPriceBan} bài có ghi giá">${m.nPriceBan >= 3 ? money(m.priceBan) : '<span class="mut">ít mẫu</span>'}</td><td class="num" title="${m.nPriceMua} bài có ghi giá">${m.nPriceMua >= 3 ? money(m.priceMua) : '<span class="mut">ít mẫu</span>'}</td></tr>`).join('');
    box.innerHTML = `<div class="card" style="margin:0"><h2>Model nhiều bài bán nhất</h2><div id="mk_model_chart"></div></div>
      <div class="card" style="margin:var(--s3) 0 0;overflow-x:auto"><table class="rank"><thead><tr><th>#</th><th>Model</th><th class="num">Bài bán</th><th class="num">Người bán</th><th class="num">Bài Dealer</th>
        <th class="num">Cần mua</th><th class="num" title="Cần mua / đang bán">Tìm / bán</th><th class="num" title="Trung vị giá các bài bán có ghi giá (cần ≥ 3 bài)">Giá rao</th><th class="num" title="Trung vị ngân sách người cần mua (cần ≥ 3 bài)">Khách trả</th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="mut">Chưa có dữ liệu</td></tr>'}</tbody></table>
        <p class="mut" style="font-size:var(--fs-sm)">Giá là <b>trung vị</b> (con số ở giữa) của bài có ghi giá, nên ít bị kéo lệch bởi bài rao quá cao / quá thấp. Rê chuột lên ô giá để xem số bài có giá.</p></div>`;
    const top = d.models.slice(0, 12);
    MiniChart.mount($('#mk_model_chart'), { id: 'mk_model', labels: top.map(m => m.model), series: [{ name: 'Đang bán', values: top.map(m => m.BAN), slot: 2 }, { name: 'Cần mua', values: top.map(m => m.MUA), slot: 1 }], labelName: 'Model', type: 'cot' });
  }
  function sellersTab(d) {
    const box = $('#mk_tong_nguoi');
    const rows = d.sellers.map((s, i) => `<tr><td>${i + 1}</td><td><b>${esc(s.name)}</b></td><td>${poTagSafe(d.layerName[s.layer], s.layer)}</td><td class="num">${n(s.n)}</td><td class="num">${s.pct}%</td><td class="mut">${esc(s.top.join(' · '))}</td></tr>`).join('');
    box.innerHTML = `<div class="card" style="margin:0;overflow-x:auto"><h2>20 người đăng bán nhiều nhất (${d.days} ngày)</h2><table class="rank"><thead><tr><th>#</th><th>Người bán</th><th>Lớp</th><th class="num">Bài bán</th><th class="num">% thị trường</th><th>Model đăng nhiều</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="mut">Chưa có dữ liệu</td></tr>'}</tbody></table>
      <p class="mut" style="font-size:var(--fs-sm)">Dealer = người đăng nhiều bài khác nhau trong thời gian ngắn, theo luật ở tab Người đăng. Người quen cho vào White list để không bị tính là Dealer.</p></div>`;
  }
  const poTagSafe = (t, layer) => `<span class="tag mk-layer" style="--c:var(--viz-${LAYER_SLOT[layer] || 1})">${esc(t)}</span>`;

  async function load() {
    const id = ++req;
    marketDesk.open(zone,sub[zone]);
    const f = window.mkFilter ? window.mkFilter() : {};
    const p = new URLSearchParams({ zone, days: $('#m_days').value, ptype: f.ptype || '', region: f.region || '' });
    $('#mk_status').textContent = 'Đang tính…';
    try {
      const d = await api('/api/market2?' + p, 'GET', null, true);
      if (id !== req) return;
      $('#mk_status').textContent = '';
      overview(d);
      if (zone === 'tong') { brandsTab(d); modelsTab(d); sellersTab(d); }
    } catch (e) { if (id === req) $('#mk_status').textContent = 'Chưa tải được: ' + e.message; }
  }

  function choose(key) {
    if (key === sub[zone]) return;
    sub[zone] = key;
    save();
    drawTabs();
    marketDesk.open(zone,key);
  }

  function init() {
    $('#mk_zone').addEventListener('click', event=>{
      const button = event.target.closest('button');
      if (!button || button.dataset.z === zone) return;
      zone = button.dataset.z;
      save();
      drawTabs();
      load();
    });
    $('#mk_tabs').addEventListener('click', event=>{
      const button = event.target.closest('button');
      if (!button) return;
      const group = groups[zone][button.dataset.group];
      choose(group.last || Object.keys(group.views)[0]);
    });
    $('#mk_view').onchange = event=>choose(event.target.value);
    drawTabs();
  }
  return { init, load, get zone() { return zone; } };
})();
