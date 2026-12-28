'use strict';

// Kênh Facebook → Nhóm đăng bài: Radar biết bao nhiêu nhóm, nhóm nào dùng để đăng, chia theo hãng.
window.postGroups = (() => {
  const root = $('#po_lists').closest('.popane'), sort = $('#pg_sort'), PAGE = 60;
  let data = null, failed = '', opened = '', shown = PAGE, lastQuery = '', foldOpen = false, parsed = null, readId = 0;

  const link = (g, text = g.name || g.gid) => /^https:\/\//.test(g.url || '') ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
  const manual = () => (PO?.lists || []).filter(l => !l.key);
  /* Các mục để mở ra xem. Chưa bật cách chia mới thì danh sách cũ vẫn đứng riêng, vì bài đang đăng theo nó. */
  function sections() {
    if (data && sort.value) return [{ head: 'Mọi nhóm, ' + sort.selectedOptions[0].text.toLowerCase(), rows: [{ id: 'all', name: 'Mọi nhóm',
      rows: [...data.groups].sort((a, b) => b[sort.value] - a[sort.value] || b.asks - a.asks || b.orders - a.orders) }] }];
    const groups = data?.groups || [], byId = new Map(groups.map(g => [g.gid, g])), part = status => groups.filter(g => g.status === status);
    const ask = part('ask'), spare = part('spare'), off = part('off');
    const own = manual().map(l => ({ id: 'l' + l.id, list: l.id, name: l.name, note: l.note, rows: l.groups.map(g => ({ ...byId.get(g.gid), ...g, name: g.name || byId.get(g.gid)?.name })) }));
    const radar = (data?.lists || []).map(l => {
      const rows = groups.filter(g => g.status === 'used' && g.keys.includes(l.key)).sort((a, b) => b.often - a.often);
      return { id: l.key, name: l.name, rows, note: rows.filter(g => g.often).length + ' thường xuyên' };
    });
    const rest = [ask.length && { id: 'ask', name: 'Cần em xem', rows: ask, note: 'chọn loại để dùng, hoặc để yên thì không đăng' },
      spare.length && { id: 'spare', name: 'Dự phòng', rows: spare, note: 'tự vào thay khi có nhóm bị nghỉ' },
      off.length && { id: 'off', name: 'Không đăng', rows: off }].filter(Boolean);
    return data?.managed ? [{ head: 'Danh sách theo hãng', rows: radar }, { head: 'Danh sách em tự nhập', rows: own }, { head: 'Nhóm chưa dùng', rows: rest }]
      : [{ head: 'Danh sách đang dùng', rows: own }, { head: 'Xem trước cách chia mới', rows: radar, fold: `${radar.length} danh sách · ${part('used').length} nhóm` }, { head: 'Nhóm chưa dùng', rows: rest }];
  }

  const facts = g => [g.sent ? `Lên ${g.live}/${g.sent} bài trong 30 ngày` : 'Chưa đăng', g.why, { ai: 'AI xếp', em: 'Em xếp' }[g.by]].filter(Boolean).join(' · ');
  function picker(g) {
    if (!data || !g.status) return '';
    const now = g.why === 'Em đã tắt' ? 'off' : g.keys.length === 1 ? g.keys[0] : '';
    const label = g.keys.length > 1 ? 'Riêng · ' + g.keys.map(k => k.slice(5)).join(' + ') : 'Chọn loại';
    return `<select data-pg-kind="${esc(g.gid)}" aria-label="Loại của nhóm ${esc(g.name)}">${now && data.kinds.some(k => k.key === now) || now === 'off' ? '' : `<option value="" selected disabled>${esc(now === 'khac' ? 'Không đăng' : label)}</option>`}
      ${data.kinds.map(k => `<option value="${esc(k.key)}" ${k.key === now ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}
      <option value="off" ${now === 'off' ? 'selected' : ''}>Không đăng</option>${g.by === 'em' ? '<option value="auto">Để Radar tự xếp</option>' : ''}</select>`;
  }
  const tier = g => `<select data-pg-tier="${esc(g.gid)}" aria-label="Nhịp đăng của nhóm ${esc(g.name)}"><option value="often" ${g.often ? 'selected' : ''}>Thường xuyên</option><option value="rare" ${g.often ? '' : 'selected'}>Thỉnh thoảng</option>${g.tier ? '<option value="">Để Radar tự chọn</option>' : ''}</select>`;
  const groupRow = (g, s) => `<li><div><b>${link(g)}</b><span class="mut">${esc(facts(g))}</span></div>${g.status ? `<div class="pg-nums"><span><b>${g.asks}</b> khách hỏi</span><span><b>${g.orders}</b> đơn</span></div>` : ''}${s.list
    ? `<button type="button" class="btn btn-sm" data-pg="drop" data-list="${s.list}" data-gid="${esc(g.gid)}" data-confirm="Bỏ nhóm này khỏi danh sách đăng bài?" aria-label="Bỏ ${esc(g.name || g.gid)} khỏi danh sách">Bỏ</button>` : `<div class="pg-pickers">${g.status === 'used' ? tier(g) : ''}${picker(g)}</div>`}</li>`;
  function section(s, query) {
    const rows = query ? s.rows.filter(g => strip(g.name || g.gid).includes(query)) : s.rows, hit = !query || rows.length || strip(s.name).includes(query);
    if (!hit) return '';
    const list = query && !rows.length ? s.rows : rows, open = opened === s.id || (!!query && rows.length > 0);
    return `<div class="po-list" data-list-row="${esc(s.id)}"><div class="po-list-head">
      <button class="po-list-toggle" type="button" data-pg="toggle" data-id="${esc(s.id)}" aria-expanded="${open}"><b data-keep-text>${esc(s.name)}</b><span class="mut" data-keep-text>${s.rows.length} nhóm${s.note ? ' · ' + esc(s.note) : ''}</span></button>
      ${open && s.list ? `<div class="row"><button class="btn" type="button" data-pg="rename" data-list="${s.list}" title="Đổi tên">Đổi tên</button><button class="btn danger" type="button" data-pg="del" data-list="${s.list}">Xoá danh sách</button></div>` : ''}</div>
      ${open ? `<ul class="pg-rows" role="list">${list.slice(0, shown).map(g => groupRow(g, s)).join('')}</ul>${list.length > shown ? `<button type="button" class="btn pg-more" data-pg="more">Xem thêm ${list.length - shown} nhóm</button>` : ''}` : ''}</div>`;
  }

  function top() {
    if (failed) return `<p class="pg-say" role="alert">${esc(failed)} <button type="button" class="btn btn-sm" data-pg="retry">Thử lại</button></p>`;
    if (!data) return '<p class="mut" role="status">Đang đếm nhóm…</p>';
    const used = data.groups.filter(g => g.status === 'used').length, unsure = data.unsure;
    const stat = (n, text) => `<div><b>${n}</b><span>${text}</span></div>`;
    const join = data.accs.filter(a => a.join.length);
    return `<div class="pg-stats">${stat(data.known, 'nhóm Radar biết')}${stat(used, data.managed ? 'nhóm dùng để đăng' : 'nhóm đủ điều kiện đăng')}${stat(data.inUse, 'nhóm các bài đang bật sẽ gửi')}${stat(data.sent7, 'nhóm đã gửi trong 7 ngày')}</div>
      <p class="pg-say">${data.managed ? 'Mỗi món tự lấy nhóm riêng của hãng và mọi nhóm chung. Điểm ở Chấm điểm nhóm chỉ quyết định việc quét, không bỏ nhóm khỏi chỗ đăng bài.'
        : 'Radar đã xếp thử theo hãng ở phần xem trước. Em xem qua rồi bấm dùng, bài đang bật sẽ tự đổi sang danh sách mới.'}</p>
      ${used ? `<p class="pg-say">${data.often} nhóm đăng thường xuyên, ${used - data.often} nhóm thỉnh thoảng, chia lượt đăng 2:1.${data.managed && data.ratio.often + data.ratio.rare ? ` 7 ngày qua đã gửi ${data.ratio.often} và ${data.ratio.rare} lượt.` : ''}</p>` : ''}
      <div class="row pg-act">${data.managed ? '' : `<button type="button" class="btn pri" data-pg="apply" ${used ? '' : 'disabled'}>Dùng cách chia mới</button>`}
        ${unsure && data.ai.ready ? `<button type="button" class="btn" data-pg="sort">Nhờ AI xếp ${unsure} nhóm chưa rõ</button>` : ''}
        ${data.backupAt ? '<button type="button" class="btn" data-pg="undo">Quay lại danh sách cũ</button>' : ''}</div>
      ${unsure && !data.ai.ready ? `<p class="mut">Còn ${unsure} nhóm chưa rõ loại. Thêm khoá AI trong Cài đặt để AI xếp, hoặc em tự chọn ở mục Cần em xem.</p>` : ''}
      ${join.length ? `<details class="po-fold pg-join"><summary>Nhóm chưa tham gia<small>${join.map(a => esc(a.name) + ' ' + a.join.length).join(' · ')}</small></summary>
        <p class="mut">Em mở từng nhóm bằng đúng tài khoản rồi bấm tham gia. Radar không tự xin vào nhóm.</p>
        ${join.map(a => `<h3>${esc(a.name)}</h3><ul class="pg-rows" role="list">${a.join.map(g => `<li><div><b>${link(g)}</b></div></li>`).join('')}</ul>`).join('')}</details>` : ''}`;
  }
  function draw() {
    if (!PO) return;
    const query = strip($('#po_groupFind').value.trim()), focus = root.contains(document.activeElement) && document.activeElement.dataset;
    const wasOpen = !!$('#pg_top details')?.open;
    $('#pg_top').innerHTML = top();
    if (wasOpen && $('#pg_top details')) $('#pg_top details').open = true;
    const r = data?.results;
    $('#pg_results').textContent = !r ? '' : `Tính trong ${r.days} ngày gần đây: khách hỏi dưới bài đã lên, đơn theo ngày chốt.` +
      (r.unknown ? ` Chưa rõ nhóm: ${r.unknown} đơn.` : '') + (r.elsewhere ? ` Từ web hoặc nguồn khác: ${r.elsewhere} đơn.` : '');
    const parts = sections().map(p => ({ ...p, html: p.rows.map(s => section(s, query)).join('') })).filter(p => p.html);
    // Phần xem trước gập lại, đang tìm thì tự mở để thấy kết quả.
    if (!lastQuery) foldOpen = !!$('#po_lists details')?.open;
    lastQuery = query;
    $('#po_lists').innerHTML = parts.map(p => p.fold ? `<details class="po-fold pg-part" ${query || foldOpen ? 'open' : ''}><summary>${p.head}<small>${p.fold}</small></summary>${p.html}</details>`
      : `<div class="pg-part"><h3>${p.head}</h3>${p.html}</div>`).join('') || (query ? '' : '<p class="mut">Chưa có danh sách nhóm.</p>');
    $('#po_groupEmpty').hidden = !query || parts.length > 0;
    if (focus?.pg) [...root.querySelectorAll(`[data-pg="${focus.pg}"]`)].find(b => (b.dataset.id || b.dataset.list) === (focus.id || focus.list))?.focus({ preventScroll: true });
    else if (focus?.pgTier) root.querySelector(`[data-pg-tier="${CSS.escape(focus.pgTier)}"]`)?.focus({ preventScroll: true });
    else if (focus?.pgKind) root.querySelector(`[data-pg-kind="${CSS.escape(focus.pgKind)}"]`)?.focus({ preventScroll: true });
  }

  async function load() {
    const id = ++readId;
    try { const next = await api('/api/post/pool', 'GET', null, true); if (id !== readId) return; data = next; failed = ''; }
    catch (e) { if (id !== readId) return; failed = data ? 'Chưa cập nhật được, đang hiện số lần trước.' : 'Chưa đếm được nhóm.'; }
    draw();
  }
  async function send(path, body, done) {
    let next;
    try { next = await api('/api/post/pool/' + path, 'POST', body, true); }
    catch (e) { flash('Chưa làm được: ' + e.message, 6000, true); return draw(); }
    readId++; data = next; failed = '';
    await loadPost();
    draw();
    flash(typeof done === 'function' ? done(next) : done, 4000);
  }
  const sorted = r => r.ai.error ? `AI dừng giữa chừng: ${r.ai.error}. Đã xếp ${r.ai.sorted}/${r.ai.asked} nhóm.` : `AI đã xếp ${r.ai.sorted}/${r.ai.asked} nhóm`;
  const save = body => api('/api/post/list', 'POST', body).then(() => Promise.all([loadPost(), load()]));

  const actions = {
    retry: () => load(),
    more: () => { shown += PAGE; draw(); },
    toggle: b => { opened = b.getAttribute('aria-expanded') === 'true' ? '' : b.dataset.id; shown = PAGE; if ($('#po_groupFind').value && !opened) $('#po_groupFind').value = ''; draw(); },
    sort: () => send('sort', {}, sorted),
    apply: () => confirm('Dùng cách chia mới cho mọi bài?\nDanh sách cũ được cất lại, em quay lại lúc nào cũng được.') && send('apply', {}, 'Đã dùng cách chia mới'),
    undo: () => confirm('Quay lại danh sách cũ?\nLoại nhóm em đã chọn vẫn được giữ để dùng sau.') && send('undo', {}, 'Đã quay lại danh sách cũ'),
    drop: b => { const l = PO.lists.find(x => x.id === +b.dataset.list); return save({ id: l.id, name: l.name, note: l.note, groups: l.groups.filter(g => g.gid !== b.dataset.gid) }); },
    rename: b => { const l = PO.lists.find(x => x.id === +b.dataset.list), name = prompt('Tên mới của danh sách', l.name); return name?.trim() && save({ id: l.id, name: name.trim(), note: l.note }); },
    del: b => {
      const l = PO.lists.find(x => x.id === +b.dataset.list), used = PO.jobs.filter(j => j.lists.includes(l.id)).length;
      return confirm(`Xoá danh sách "${l.name}" (${l.n} nhóm)?${used ? `\n${used} món đang dùng sẽ mất danh sách này.` : ''}`) && api('/api/post/list/del', 'POST', { id: l.id }).then(() => Promise.all([loadPost(), load()]));
    },
    parse: () => parse(), saveImport: () => saveImport()
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-pg]');
    if (!b) return;
    if (['toggle', 'more'].includes(b.dataset.pg)) actions[b.dataset.pg](b);
    else ButtonUI.run(b, () => actions[b.dataset.pg](b));
  });
  root.addEventListener('change', e => {
    const gid = e.target.dataset.pgKind, tierOf = e.target.dataset.pgTier;
    if (tierOf) { e.target.disabled = true; send('tier', { gid: tierOf, tier: e.target.value }, 'Đã đổi nhịp đăng'); }
    else if (gid) { e.target.disabled = true; send('group', { gid, kind: e.target.value }, 'Đã đổi loại nhóm'); }
    else if (e.target.id === 'pi_file') { readFile(e.target.files[0]); e.target.value = ''; }
  });
  sort.addEventListener('change', () => { opened = sort.value ? 'all' : ''; shown = PAGE; draw(); });
  $('#po_groupFind').addEventListener('input', () => { shown = PAGE; draw(); });

  /* ----- nhập nhóm ----- */
  $('#po_importLists').addEventListener('click', e => {
    const box = $('#po_imp');
    box.hidden = !box.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) $('#pi_name').focus();
  });
  function readFile(f) {
    if (!f) return;
    const reader = new FileReader(), excel = /\.xlsx$/i.test(f.name);
    reader.onload = () => { if (!excel) $('#pi_txt').value = reader.result; parse(excel ? { xlsx: reader.result } : undefined); };
    if (excel) reader.readAsDataURL(f); else reader.readAsText(f);
    if (!$('#pi_name').value) $('#pi_name').value = f.name.replace(/\.\w+$/, '').replace(/^\d+[_ -]*/, '').replace(/[-_]/g, ' ');
  }
  async function parse(body) {
    parsed = (await api('/api/post/list/parse', 'POST', body || { text: $('#pi_txt').value })).groups;
    const known = new Set((data?.groups || []).map(g => g.gid)), fresh = parsed.filter(g => !known.has(g.gid)).length;
    $('#pi_prev').innerHTML = parsed.length ? `<p><b>${parsed.length} nhóm</b> <span class="mut">${fresh} nhóm Radar chưa biết</span></p>
      <ul class="pg-rows pg-pick" role="list">${parsed.map((g, i) => `<li><label><input type="checkbox" data-i="${i}" checked> ${esc(g.name || g.gid)}</label>${known.has(g.gid) ? '' : '<span class="mut">Mới</span>'}</li>`).join('')}</ul>
      <div class="row"><select id="pi_to" aria-label="Lưu vào danh sách nào"><option value="">Tạo danh sách mới</option>${manual().map(l => `<option value="${l.id}">Thay danh sách ${esc(l.name)}</option>`).join('')}</select><button type="button" class="btn pri" data-pg="saveImport">Lưu nhóm đã chọn</button></div>`
      : '<p class="mut">Chưa thấy link nhóm nào.</p>';
  }
  async function saveImport() {
    const groups = [...$('#pi_prev').querySelectorAll('[data-i]:checked')].map(c => parsed[+c.dataset.i]), to = manual().find(l => l.id === +$('#pi_to').value);
    const name = to?.name || $('#pi_name').value.trim();
    if (!name) { $('#pi_name').focus(); return flash('Đặt tên danh sách trước'); }
    await save({ id: to?.id, name, note: to ? to.note : 'Nhập ' + new Date().toLocaleDateString('vi-VN'), groups });
    $('#po_imp').hidden = true; $('#po_importLists').setAttribute('aria-expanded', 'false');
    $('#pi_txt').value = $('#pi_name').value = ''; $('#pi_prev').innerHTML = '';
    flash(`Đã lưu ${groups.length} nhóm vào "${name}"`);
  }
  /* Danh sách hợp với món đang soạn: riêng của hãng cộng nhóm chung. Chưa chia theo hãng thì trả []. */
  const pick = body => api('/api/post/pool/pick', 'POST', body, true).then(r => r.lists).catch(() => []);
  return { open: load, draw, pick };
})();
