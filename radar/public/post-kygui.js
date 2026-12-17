/* v4.3.15 – Chờ lên bài → 🤝 Ký gửi: hàng bán giùm trong thư mục SGC (không gắn Notion).
   Mỗi thư mục SGC/<loại>/<món> = 1 món. Tạo bài → nhập giá + caption trong màn sửa món. Đã bán → món rời khỏi danh sách. */
(() => {
  let side = 'mine', KG = null, busy = false;
  const { formatPrice } = saleInput;
  const name = id => ((typeof PO !== 'undefined' && PO?.settings?.accs) || []).find(a => a.id === id)?.name || id || '—';

  function setSide(s) {
    side = s;
    $$('#pw_side button').forEach(b => {
      b.classList.toggle('on', b.dataset.s === s);
      b.setAttribute('aria-pressed', String(b.dataset.s === s));
    });
    const kg = s === 'kg';
    $('#pw_root').classList.toggle('pw-kgmode', kg);
    $('#pw_kg').hidden = !kg;
  }

  window.pwSelectSide = setSide;

  async function load(quiet) {
    try { KG = await api('/api/consign', 'GET', null, quiet); draw(); window.pwRevealMatch(true); }
    catch (e) { if (!quiet) $('#pw_kg').innerHTML = `<p class="mut">Không tải được hàng ký gửi. Bấm lại Ký gửi để thử lại. (${esc(e.message)})</p>`; }
  }

  function card(r) {
    const j = r.job;
    const cover = r.photos[0] ? `/drive-photo?dir=${encodeURIComponent(r.dir)}&f=${encodeURIComponent(r.photos[0])}` : j?.cover;
    const thumb = cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : '<div class="noph">Thư mục chưa có ảnh</div>';
    const state = !j ? poTag('Chưa tạo bài', 'khac')
      : poTag(j.active ? 'Đã bật đăng' : 'Bài đang tắt', j.active ? 'mua' : 'khac');
    return `<article data-match-stock="${j?'kg:'+j.id:''}" class="pw-card pw-item-card"><div class="pw-ph">${thumb}</div><div class="pw-bd">
      <div class="pw-h">${j ? `<button type="button" class="pr-name" data-price-id="kg:${j.id}">${esc(r.name)}</button>` : `<b>${esc(r.name)}</b>`}${j?.price > 0 ? `<span class="pw-pr">${formatPrice(j.price)}</span>` : '<span class="pw-pr pw-missing">Thiếu giá</span>'}</div>
      <div class="pw-why">${state}<span class="mut">${esc(r.catName)}${j ? ` · ${esc(name(j.acc))} · đã gửi ${r.sent} lượt (${r.live} lên)${r.today ? ' · hôm nay ' + r.today : ''}` : ''}</span></div>
      ${!j?.caps ? '<ul class="pw-needs" aria-label="Việc còn thiếu"><li>Chưa có caption</li></ul>' : ''}
      ${r.loose ? '<div class="warnline" style="font-size:var(--fs-sm)">Ảnh đang để thẳng trong thư mục loại. Nên tạo thư mục con theo tên cây (vd SGC/Nhảy/Nhảy Mezz…).</div>' : ''}
      <div class="row" style="gap:var(--s-6px);flex-wrap:wrap">${!j ? `<button class="btn pri" data-kgnew="${esc(r.dir)}">Tạo bài</button>`
        : `<button class="btn" data-kged="${j.id}">Sửa bài</button><button class="btn" ${j.active ? 'data-confirm="Tắt đăng món ký gửi này?"' : ''} data-kgon="${j.id}" data-v="${j.active ? 0 : 1}">${j.active ? 'Tắt đăng' : 'Bật đăng'}</button><button class="btn" data-kgsold="${j.id}" data-t="${esc(r.name)}">Đã bán</button>`}<button class="btn danger" data-kgdel="${esc(r.dir)}" data-t="${esc(r.name)}" title="Xoá món và thư mục ảnh trên Drive">Xoá</button></div></div></article>`;
  }

  function draw() {
    if (!KG) return;
    navBadge($('#pw_kgN'), KG.rows.length, 'món ký gửi');
    $('#pw_kg').innerHTML = `
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);margin:var(--s2) 0 var(--s-10px)">
        <div style="font-size:var(--fs-md)">Hôm nay đã đăng <b>${KG.today}/${KG.perDay}</b> lượt ký gửi <span class="mut">(mọi acc cộng lại · phần còn lại của lịch là hàng của em)</span></div>
        <label class="row" style="gap:var(--s-6px);font-size:var(--fs-sm)">Mỗi ngày tối đa <input id="kg_per" type="number" min="0" max="15" value="${KG.perDay}" style="width:64px"> lượt</label></div>
      ${KG.err ? `<p class="warnline">${esc(KG.err)}</p>` : ''}
      ${KG.lost.length ? `<p class="warnline">Không còn thấy thư mục của: ${KG.lost.map(l => esc(l.title)).join(', ')} (đổi tên / chuyển chỗ?). Bài vẫn đăng bằng ảnh đã lưu trong app. ${KG.lost.map(l => `<button class="btn danger pw-sm" data-kgdel="${esc(l.srcDir)}" data-t="${esc(l.title)}">Xoá ${esc(l.title)}</button>`).join(' ')}</p>` : ''}
      ${KG.rows.length ? `<div class="pw-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">${KG.rows.map(card).join('')}</div>`
        : '<p class="mut">Chưa có món ký gửi. Bỏ ảnh vào thư mục <b>SGC/&lt;loại&gt;/&lt;tên cây&gt;</b> trong Drive rồi bấm Quét thư mục.</p>'}
      ${KG.sold ? `<p class="mut" style="font-size:var(--fs-sm);margin-top:var(--s2)">${KG.sold} món ký gửi đã bán (đã ẩn).</p>` : ''}`;
    const per = $('#kg_per');
    per.onchange = async () => { try { await api('/api/post/settings', 'POST', { postKyguiPerDay: Math.max(0, Math.min(15, +per.value || 0)) }); flash('Đã lưu: tối đa ' + Math.max(0, Math.min(15, +per.value || 0)) + ' lượt ký gửi / ngày'); await load(true); } catch (e) { flash('Lỗi: ' + e.message); } };
    $$('#pw_kg [data-kgnew]').forEach(b => b.onclick = () => act(b, async () => { const r = await api('/api/consign/create', 'POST', { dir: b.dataset.kgnew }); await openEd(r.id); }));
    $$('#pw_kg [data-kged]').forEach(b => b.onclick = () => act(b, () => openEd(+b.dataset.kged)));
    $$('#pw_kg [data-kgon]').forEach(b => b.onclick = () => act(b, async () => { await api('/api/post/job/active', 'POST', { id: +b.dataset.kgon, on: b.dataset.v === '1' }); flash(b.dataset.v === '1' ? 'Đã bật đăng' : 'Đã tắt đăng'); await load(true); }));
    $$('#pw_kg [data-kgdel]').forEach(b => b.onclick = () => act(b, () => del(b.dataset.kgdel, b.dataset.t)));
    $$('#pw_kg [data-kgsold]').forEach(b => b.onclick = () => { if (!confirm(`“${b.dataset.t}” đã bán? App ngừng đăng / up món này và bỏ nó khỏi danh sách Ký gửi (thư mục ảnh giữ nguyên).`)) return;
      act(b, async () => { await api('/api/post/job/sold', 'POST', { id: +b.dataset.kgsold, sold: true }); flash('Đã ghi bán – món rời khỏi danh sách Ký gửi'); await load(true); }); });
  }
  /* v5.7: Xoá món ký gửi = cất bài + xoá ảnh tạm + xoá thư mục trên Drive (vào Thùng rác Drive, khôi phục trong 30 ngày) */
  async function del(dir, title) {
    const pv = await api('/api/consign/remove?dir=' + encodeURIComponent(dir), 'GET');
    const lines = [`Xoá món ký gửi “${title}”?`, '',
      pv.exists ? (pv.loose ? `• ${pv.photos} ảnh nằm thẳng trong thư mục loại sẽ bị xoá (thư mục con của món khác giữ nguyên)` : `• Thư mục ${dir} (${pv.photos} ảnh) bị xoá trên máy, Google Drive chuyển vào Thùng rác (khôi phục được trong 30 ngày)`) : '• Thư mục không còn trên máy',
      `• ${pv.jobs.length} bài sẽ ngừng đăng${pv.posts ? ` (lịch sử ${pv.posts} lượt đã đăng vẫn giữ trong Báo cáo)` : ''}`, '', 'Không hoàn tác được trong app.'];
    if (!confirm(lines.join('\n'))) return;
    const r = await api('/api/consign/remove', 'POST', { dir, confirm: true });
    flash(r.ok ? 'Đã xoá món ký gửi ✓' : 'Chưa xoá hết: ' + r.steps.filter(x => !x.ok).map(x => x.label + ' – ' + x.msg).join(' · ') + ' (bấm Xoá lại để thử lại)');
    await load(true);
  }
  async function act(btn, fn) { if (busy) return; busy = true; try { await ButtonUI.run(btn, fn); } catch (e) { flash('Lỗi: ' + e.message); } finally { busy = false; } }
  async function openEd(id) {
    await loadPost();
    if (!PO.jobs.some(j => j.id === id)) return flash('Chưa tải được bài này, thử lại');
    poEdit(id);
  }

  const css = document.createElement('style');
  css.textContent = '.pw-kgmode #pw_chips,.pw-kgmode #pw_saleWarn,.pw-kgmode #pw_warn,.pw-kgmode #pw_list,.pw-kgmode #pw_hint{display:none!important}';
  document.head.appendChild(css);
  function init() {
    const bar = $('#pw_side'); if (!bar) return;
    $$('#pw_side button').forEach(b => b.onclick = () => show('post', 'wait', b.dataset.s));
    setSide(side);
    // tải nhẹ số món để hiện trên nút
    if (side !== 'kg') load(true);
  }
  window.pwKgReload = () => side === 'kg' && load(true);
  const orig = window.pwLoad;   // mở lại Chờ lên bài / tải lại → tải luôn phần Ký gửi
  if (orig) window.pwLoad = (source, quiet) => {
    if (side === 'kg') load(quiet);
    return orig(source, quiet);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

/* v4.3.17: 🗂 Sắp xếp thư mục Drive – xem trước danh sách đổi tên, bấm làm, hoàn tác được */
(() => {
  const dlg = () => $('#pw_dlg'), body = () => $('#pw_dBody');
  const close = () => { dlg().hidden = true; };
  async function open() {
    dlg().hidden = false; body().innerHTML = '<p class="mut">Đang xem các thư mục…</p>';
    let r; try { r = await api('/api/drive/reorg'); } catch (e) { body().innerHTML = `<p class="warnline">${esc(e.message)}</p><button class="btn" data-x>Đóng</button>`; $('#pw_dBody [data-x]').onclick = close; return; }
    const moves = r.ops.filter(o => o.op === 'move' && !o.file), files = r.ops.filter(o => o.file), mk = r.ops.filter(o => o.op === 'mkdir');
    const row = o => `<li style="margin:var(--s-3px) 0"><span class="mut">${esc(o.from || '')}</span>${o.from ? ' → ' : ''}<b>${esc(o.to)}</b> <span class="mut" style="font-size:var(--fs-sm)">· ${esc(o.why || '')}</span></li>`;
    body().innerHTML = `<h3 id="pw_dT" style="margin-top:0">${svgIco('folder-tree')} Sắp xếp thư mục Drive</h3>
      <p class="mut" style="font-size:var(--fs-sm)">Thư mục món đổi thành <b>&lt;STT&gt; &lt;tên món Notion&gt;</b> (STT = cột Notion tự đánh theo thứ tự nhập). Ký gửi đánh <b>K01, K02…</b>. Chỉ đổi tên / chuyển chỗ / tạo thư mục – <b>không xoá ảnh nào</b>, làm xong có nút hoàn tác.</p>
      ${r.noStt ? '<p class="warnline">App chưa đọc được cột STT trên Notion – bấm “Đồng bộ Notion” rồi mở lại.</p>' : ''}
      ${!r.ops.length ? '<p><b>Mọi thư mục đã đúng thứ tự rồi.</b></p>' : `<p><b>${moves.length}</b> thư mục đổi tên / chuyển chỗ · <b>${mk.length}</b> thư mục tạo mới${files.length ? ` · <b>${files.length}</b> ảnh gom vào thư mục con` : ''}</p>`}
      <div style="max-height:46vh;overflow:auto;font-size:var(--fs-sm);border:1px solid var(--line);border-radius:var(--r-panel);padding:var(--s-6px) var(--s-10px)">
        ${moves.length ? `<b>Đổi tên / chuyển chỗ</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${moves.map(row).join('')}</ul>` : ''}
        ${mk.length ? `<b>Tạo mới</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${mk.map(row).join('')}</ul>` : ''}
        ${files.length ? `<b>Gom ảnh</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${files.slice(0, 20).map(row).join('')}${files.length > 20 ? `<li>… và ${files.length - 20} ảnh nữa</li>` : ''}</ul>` : ''}
        ${r.notes.length ? `<b>Để nguyên – em xem giúp</b><ul style="margin:var(--s1) 0;padding-left:var(--s-18px)">${r.notes.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s-10px)">
        <div>${r.logs.length ? `<button class="btn" data-undo="${esc(r.logs[0])}">↩️ Hoàn tác lần sắp xếp gần nhất</button>` : ''}</div>
        <div class="row" style="gap:var(--s2)"><button class="btn" data-x>Đóng</button>${r.ops.length && !r.noStt ? '<button class="btn pri" data-go>Sắp xếp ngay</button>' : ''}</div></div>`;
    $('#pw_dBody [data-x]').onclick = close;
    const go = $('#pw_dBody [data-go]');
    if (go) go.onclick = ButtonUI.action(async () => { go.disabled = true; go.textContent = 'Đang sắp xếp…';
      try { const x = await api('/api/drive/reorg', 'POST'); flash(x.error ? 'Làm được ' + x.done + '/' + x.total + ' – ' + x.error : `Đã sắp xếp ${x.done} thư mục ✓`); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); go.disabled = false; go.textContent = 'Sắp xếp ngay'; } });
    const un = $('#pw_dBody [data-undo]');
    if (un) un.onclick = ButtonUI.action(async () => { if (!confirm('Đổi tên các thư mục về như trước lần sắp xếp gần nhất?')) return; un.disabled = true;
      try { const x = await api('/api/drive/reorg/undo', 'POST', { log: un.dataset.undo }); flash(`Đã hoàn tác ${x.undone}/${x.total}` + (x.error ? ' – ' + x.error : '')); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); un.disabled = false; } });
  }
  const init = () => { const b = $('#pw_reorg'); if (b) b.onclick = ButtonUI.action(open); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
