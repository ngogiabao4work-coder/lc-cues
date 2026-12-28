/* Kênh Facebook → Bài tổng: nhiều món một bài, ảnh ghép giữ tỉ lệ, {ds} = danh sách đánh số.
   Long tự chọn món, app không tự gộp. Bài lẻ vẫn ở "Bài đăng".
   Hộp thoại dựng một lần khi mở. Sau đó chỉ sửa đúng thẻ món, ảnh hoặc dòng chữ vừa đổi. */
(() => {
  const MAX_ITEMS = 24, MAX_PHOTOS = 4, READS = 4;
  let S = null;   // bài đang soạn, null khi hộp thoại đóng
  const accName = id => (PO.settings.accs.find(a => a.id === id) || {}).name || id || '—';
  const thumb = q => '/drive-thumb?' + new URLSearchParams(q);
  const jobsTong = () => (PO?.jobs || []).filter(j => j.kind === 'tong');
  /* Hai kiểu khung, hình nhỏ vẽ đúng cách xếp thật. */
  const STYLES = {
    luoi: ['Lưới kín', '<rect width="64" height="80" fill="#faf5e7"/><g fill="#58645f"><rect x="1" y="1" width="30.5" height="35.5"/><rect x="32.5" y="1" width="30.5" height="35.5"/><rect x="1" y="37.5" width="30.5" height="35.5"/><rect x="32.5" y="37.5" width="30.5" height="35.5"/></g><path d="M0 74h64v6H0z" fill="#171a19"/><path d="M27 77h10" stroke="#faf5e7" stroke-width="2"/>'],
    chuluc: ['Cây chủ lực', '<rect width="64" height="80" fill="#faf5e7"/><g fill="#58645f"><rect x="1" y="1" width="40.5" height="72"/><rect x="42.5" y="1" width="20.5" height="23.3"/><rect x="42.5" y="25.3" width="20.5" height="23.3"/><rect x="42.5" y="49.6" width="20.5" height="23.4"/></g><path d="M0 74h64v6H0z" fill="#171a19"/><path d="M27 77h10" stroke="#faf5e7" stroke-width="2"/>']
  };
  const MAX_CHOICES = [12, 16, 20, 25, 30];

  const setText = (frames, own) => frames + ' khung' + (own ? ` + ${own} ảnh riêng` : '');

  /* ---------- danh sách bài ---------- */
  function row(j) {
    const blocked = j.blockedMembers || [], sold = blocked.length && blocked.every(m => m.sold);
    const total = j.members?.length || 0, alive = total - blocked.length;
    const [label, tone] = blocked.length ? ['Tạm dừng', 'ban'] : !j.active ? ['Đang tắt', 'khac']
      : j.setupIssue ? ['Không đăng được', 'ban'] : j.manualIssue ? ['Tạm dừng', 'ban']
      : PO.settings.on ? ['Đang chạy', 'mua'] : ['Chờ bật tự chạy', 'khac'];
    const why = blocked.length ? blocked.map(m => `#${m.n} ${m.name} · ${m.reason}`).join(' / ')
      : j.setupIssue ? j.setupIssue + '. Bấm Sửa để bổ sung.' : j.active ? j.manualIssue : '';
    const info = [accName(j.acc), `${alive}/${total} món`, setText(j.collage?.files?.length || 1, j.collage?.details?.length || 0), `${j.nGroups || 0} nhóm`, `đăng ${j.posts || 0} lượt`, `${j.buyers || 0} bình luận`];
    const toggle = sold ? `<button class="btn pri" data-pt-rebuild="${j.id}" ${alive ? '' : 'disabled'}>Bỏ món đã bán và ghép lại</button>`
      : j.active ? `<button class="btn" data-pt-on="${j.id}" data-v="0">Tắt</button>`
      : j.setupIssue ? '' : `<button class="btn" data-pt-on="${j.id}" data-v="1">Bật</button>`;
    return `<article class="pt-row">
      ${j.images?.[0] ? `<img src="${esc(thumb({ w: 160, job: j.id, f: j.images[0] }))}" alt="" width="56" height="70">` : '<span class="pt-noimg"></span>'}
      <div class="pt-row-main"><b>${esc(j.title)}</b> ${poTag(label, tone)}<div class="mut">${esc(info.join(' · '))}</div>
        ${why ? `<div class="warnline">${esc(why)}</div>` : ''}${captionPrices.badge(j)}</div>
      <div class="pt-row-do"><button class="btn ${j.setupIssue && !blocked.length ? 'pri' : ''}" data-pt-edit="${j.id}">Sửa</button>${toggle}
        <button class="btn danger" data-pt-del="${j.id}" data-confirm="Xoá bài tổng này? Ảnh ghép của bài cũng bị xoá.">Xoá</button></div></article>`;
  }
  function list() {
    const rows = jobsTong(), box = $('#pt_list'); if (!box || !PO) return;
    const mix = PO.mixInfo;
    $('#pt_mix').textContent = mix && (mix.tong || mix.le) ? `Tuần này · ${mix.tong} bài tổng · ${mix.le} bài lẻ` : '';
    box.innerHTML = rows.length ? (PO.settings.on ? '' : '<p class="mut">Tự chạy đang tắt nên chưa bài nào được đăng. Bật ở mục Tài khoản.</p>') + rows.map(row).join('')
      : '<p class="mut">Chọn các món để ghép ảnh và đăng chung một bài.</p>';
  }

  /* ---------- trạng thái bài đang soạn ---------- */
  const itemOf = id => PO.items.find(i => i.id === id);
  const nameOf = id => itemOf(id)?.name || S.blocked.find(m => m.itemId === id)?.name || id;
  const payload = () => S.members.map(({ itemId, photos, own, label, note, showPrice, line, keepTone }) => ({ itemId, photos, own, label, note, showPrice, line, keepTone }));
  const ownOf = m => m.own || m.photos[0];
  const nPhotos = () => S.members.reduce((n, m) => n + m.photos.length, 0);
  const look = () => ({ frames: S.frames, style: S.style, hero: S.hero, own: S.own, tidy: S.tidy, max: S.max, numbers: S.numbers, edge: S.edge, tint: S.tint, tone: S.tone });
  const nFrames = () => Math.min(S.frames, nPhotos() || 1);
  /* Bao nhiêu món đầu có ảnh riêng, sau khi trừ các khung trong mức ảnh một bài. */
  const nOwn = () => S.own ? Math.min(S.members.length, Math.max(0, S.max - nFrames())) : 0;
  const NO_PHOTO = {
    offline: 'Chưa mở được Google Drive. Kiểm tra Drive đang chạy rồi đọc lại.',
    error: 'Chưa đọc được ảnh của món này.',
    unlinked: 'Chưa nối thư mục ảnh. Nối ở Chờ lên bài rồi đọc lại.',
    missing: 'Không thấy thư mục ảnh đã nối. Kiểm tra ở Chờ lên bài.',
    unreadable: 'Không đọc được thư mục ảnh trong Drive.'
  };
  /* Món này đang vướng gì. drop = bỏ món là xong, còn lại là sửa được ngay trên thẻ. */
  function trouble(m) {
    const info = S.folders[m.itemId];
    const issue = info ? info.issue : S.blocked.find(b => b.itemId === m.itemId)?.reason;
    if (issue) return { text: issue + '. Bỏ món này để lưu.', drop: true };
    if (!info) return null;
    if (!info.photos.length) {
      return { text: NO_PHOTO[info.state] || (info.heic ? `Chỉ có ${info.heic} ảnh HEIC. Đổi sang JPG rồi đọc lại.` : 'Thư mục Drive chưa có ảnh.'),
        drop: !['offline', 'error'].includes(info.state), retry: true };
    }
    if (m.photos.some(p => S.bad.has(p))) return { text: 'Có ảnh bị lỗi. Bỏ tick ảnh đó.' };
    if (S.own && S.bad.has(m.own)) return { text: 'Ảnh riêng bị lỗi. Bấm Đổi ảnh riêng để chọn ảnh khác.' };
    if (!m.photos.length) return { text: 'Chưa tick ảnh nào.' };
    return null;
  }
  /* Những thứ còn thiếu, xếp theo thứ tự trên màn hình. Lưu mà chưa đăng thì chỉ cần món và ảnh. */
  function missing(active) {
    const out = [], stuck = S.members.map((m, i) => [m, i, trouble(m)]).filter(x => x[2]);
    if (!S.members.length) out.push({ text: 'Chưa chọn món', el: $('#pt_find') });
    if (stuck.length) {
      const [m, i, t] = stuck[0];
      out.push({ text: `Món ${i + 1} (${nameOf(m.itemId)}): ${t.text.replace(/\.$/, '')}` + (stuck.length > 1 ? `, và ${stuck.length - 1} món nữa` : ''),
        el: m.node.querySelector(t.drop ? '[data-pt-rm]' : '[data-pt-reload],input'), cards: stuck.map(x => x[0].node) });
    }
    if (!active) return out;
    const cap = capBox(S.acc).querySelector('textarea');
    if (!S.caps[S.acc]?.trim()) out.push({ text: accName(S.acc) + ' chưa có caption', el: cap });
    else if (S.issues[S.acc]?.length) out.push({ text: 'Caption ' + S.issues[S.acc].join('; '), el: cap });
    if (!PO.lists.length) out.push({ text: 'Chưa có danh sách nhóm nào, tạo ở Nâng cao → Nhóm đăng bài', el: $('#pt_lists') });
    else if (!S.lists.length) out.push({ text: 'Chưa chọn nhóm đăng', el: $('#pt_lists input') });
    else if (!PO.lists.some(l => l.n && S.lists.includes(l.id))) out.push({ text: 'Danh sách đã chọn chưa có nhóm nào', el: $('#pt_lists input:checked') });
    return out;
  }
  /* dòng tổng kết cạnh nút lưu */
  function status() {
    if (!S || S.saving) return;
    const reading = S.members.filter(m => !S.folders[m.itemId]).length, lack = missing(true);
    $('#pt_count').textContent = `${S.members.length} món` + (S.members.length ? ' · ' + setText(nFrames(), nOwn()) : '');
    const box = $('#pt_msg');
    box.classList.toggle('warnline', !!S.failed || !!S.tried && lack.length > 0);
    box.textContent = S.failed ? S.failed : reading ? `Đang đọc ảnh của ${reading} món…` : S.members.length && lack.length ? lack.map(x => x.text).join(' · ') : '';
    for (const part of $$('#pt_dlg .pt-bad')) part.classList.remove('pt-bad');
    if (S.tried) for (const x of lack) for (const el of x.cards || [x.el.closest('.pt-part')]) el.classList.add('pt-bad');
    const drop = S.members.filter(m => trouble(m)?.drop).length, bar = $('#pt_drop');
    bar.hidden = !drop;
    if (drop) bar.innerHTML = `<span>${drop} món không dùng được cho bài này.</span><button type="button" class="btn btn-sm" data-pt-drop>Bỏ ${drop} món này</button>`;
  }
  /* mọi thay đổi của Long đều qua đây */
  function touched(acc) {
    S.dirty = true;
    S.failed = '';
    $('#pt_shots').inert = true;   // chờ bản xem mới, kẻo bấm nhầm ô của món vừa đổi chỗ
    status();
    S.frame.edit(acc || S.acc);
  }
  /* ---------- kiểu ảnh ----------
     Số khung của bài mới tự chia cho tới khi Long chọn: bốn ảnh một khung thì cây nào cũng rõ. */
  function photosChanged() {
    if (S.autoFrames) S.frames = Math.min(4, Math.ceil(nPhotos() / 4)) || 1;
    drawLook();
    clearTimeout(S.sizing);
    S.sizing = setTimeout(async () => {
      const current = S, seq = S.sizeSeq = (S.sizeSeq || 0) + 1;
      const r = nPhotos() ? await api('/api/post/collage/sizes', 'POST', { members: payload(), ...look() }, true).catch(() => null) : null;
      if (current !== S || seq !== S.sizeSeq) return;
      S.sizes = r?.sizes || [];
      drawSizes();
    }, 200);
  }
  function setFrames(n) {
    S.autoFrames = false;
    S.frames = n;
    drawLook();
  }
  /* Vẽ lại các ô chọn kiểu ảnh, dòng đếm và dấu "ảnh riêng" trên thẻ món. */
  function drawLook() {
    for (const el of $$('#pt_dlg [name=pt_style]')) el.checked = el.value === S.style;
    $('#pt_frames').value = S.frames;
    $('#pt_own').checked = S.own;
    $('#pt_tidy').checked = S.tidy;
    $('#pt_numbers').checked = S.numbers;
    $('#pt_tone').checked = S.tone;
    $('#pt_members').classList.toggle('pt-toned', S.tone);
    $('#pt_edge').value = S.edge;
    $('#pt_edge_now').textContent = S.edge ? S.edge + ' px' : 'Không viền';
    $('#pt_tint').value = S.tint;
    const hero = $('#pt_hero'), at = Math.max(0, S.members.findIndex(m => m.itemId === S.hero));
    hero.closest('label').hidden = S.style !== 'chuluc' || !S.members.length;
    hero.innerHTML = S.members.map((m, i) => `<option value="${esc(m.itemId)}" ${i === at ? 'selected' : ''}>${i + 1}. ${esc(nameOf(m.itemId))}</option>`).join('');
    const own = nOwn(), left = S.members.length - own, full = nFrames() + S.members.length;
    $('#pt_set').textContent = S.members.length ? setText(nFrames(), own) : '';
    const max = $('#pt_max');
    max.closest('label').hidden = !S.own || full <= MAX_CHOICES[0];
    max.value = S.max;
    $('#pt_left').textContent = S.own && left ? `Món ${left > 1 ? own + 1 + ' đến ' : ''}${S.members.length} chỉ có trong khung, không có ảnh riêng.` + (S.max < MAX_CHOICES.at(-1) ? ' Tăng mức tối đa nếu muốn đủ.' : '') : '';
    S.members.forEach((m, i) => markOwn(m, i < own));
    drawSizes();
  }
  function markOwn(m, on) {
    if (!m.node) return;
    m.node.querySelector('.pt-chosen').textContent = m.photos.length + ' ảnh' + (S.own && !on ? ' · không có ảnh riêng' : '');
    for (const input of m.node.querySelectorAll('[data-pt-photo]')) input.closest('label').classList.toggle('pt-own', on && input.value === ownOf(m));
  }
  /* Ghép nhiều ảnh vào một khung thì mỗi ảnh nhỏ lại. Số đo lấy từ đúng cách xếp và đúng cỡ gửi Facebook.
     Có ảnh riêng thì khách bấm xem ảnh lớn được, nên trong khung nhỏ hơn mới cần báo. */
  function drawSizes() {
    const box = $('#pt_sizes'), now = S.sizes?.[S.frames - 1], side = z => Math.sqrt(z.w * z.h), [tiny, small] = S.own ? [220, 300] : [380, 500];
    $('[data-pt-prev]').disabled = !nPhotos();
    box.className = now && side(now) < small ? side(now) < tiny ? 'pt-tiny' : 'pt-small' : '';
    if (!now) { box.textContent = ''; return; }
    let text = `Ảnh nhỏ nhất trong khung ${now.w} × ${now.h} px khi lên Facebook.`, more = '';
    if (box.className) {
      const next = [1, 2, 3, 4].filter(n => n > S.frames && side(S.sizes[n - 1]) > side(now) * 1.05);
      const n = next.find(n => side(S.sizes[n - 1]) >= small) || next.at(-1);
      text = (box.className === 'pt-tiny' ? 'Ảnh trong khung quá nhỏ, khó xem rõ. ' : 'Ảnh trong khung hơi nhỏ. ') + text;
      if (n) more = ` <button type="button" class="btn btn-sm" data-pt-frames="${n}">Tăng lên ${n} khung (${S.sizes[n - 1].w} × ${S.sizes[n - 1].h} px)</button>`;
      else text += ' Bớt ảnh hoặc bớt món để ảnh lớn hơn.';
    }
    box.innerHTML = `<span>${esc(text)}</span>${more}`;
  }
  function membersChanged() {
    order();
    photosChanged();
    $('#pt_groups').innerHTML = groupControl();
    drawPick();
    touched();
    pickLists();
    for (const id of Object.keys(S.checkCap)) S.checkCap[id](true);
  }

  /* ---------- cột 1: món còn hàng ---------- */
  function remainingGroup() {
    const group = S.groups?.[S.group];
    if (!group) return [];
    const ids = new Set(PO.items.filter(i => i.status === 'Còn hàng').map(i => i.id));
    for (const m of S.members) ids.delete(m.itemId);
    return group.ids.filter(id => ids.has(id));
  }
  function groupControl() {
    if (!S.groups) return '<button class="btn btn-sm" type="button" data-pt-groups>Gom theo hãng hoặc tầm giá</button>';
    if (!S.groups.length) return '<small class="mut">Chưa có nhóm đủ hai cây.</small>';
    const left = remainingGroup().length;
    return `<select id="pt_group" aria-label="Gom theo hãng hoặc tầm giá"><option value="">Mọi hãng và tầm giá</option>
      ${S.groups.map((g, i) => `<option value="${i}" ${S.group === String(i) ? 'selected' : ''}>${esc(g.label)} · ${g.ids.length} cây</option>`).join('')}</select>
      ${left && left + S.members.length <= MAX_ITEMS ? `<button class="btn btn-sm" type="button" data-pt-add-group>Chọn cả nhóm (+${left})</button>` : ''}`;
  }
  function drawPick() {
    const q = strip(S.find.trim()), chosen = new Set(S.members.map(m => m.itemId));
    const group = S.groups?.[S.group], allowed = group && new Set(group.ids);
    const rows = PO.items.filter(i => i.status === 'Còn hàng' && (!allowed || allowed.has(i.id)) && (S.type === 'all' || tongKit.typeOf(i.id) === S.type) && !chosen.has(i.id) && (!q || strip(i.name).includes(q)));
    const box = $('#pt_pick'), top = box.scrollTop;
    box.innerHTML = rows.slice(0, 60).map(i => `<button type="button" data-pt-add="${esc(i.id)}"><span>${esc(i.name)}</span><small>${i.price ? esc(i.price.toLocaleString('vi-VN') + ' đ') : 'Chưa có giá'}</small></button>`).join('')
      + (rows.length > 60 ? `<p class="mut">Còn ${rows.length - 60} món. Gõ tên để tìm.</p>` : '') || '<p class="mut">Không có món phù hợp.</p>';
    box.scrollTop = top;
  }

  /* ---------- cột 2: ảnh từng món ---------- */
  function makeCard(m) {
    const el = m.node = document.createElement('article');
    el.className = 'pt-card';
    el.dataset.ptMember = m.itemId;
    const price = itemOf(m.itemId)?.price;
    el.innerHTML = `<div class="pt-card-head"><span class="pt-no"></span><div class="pt-name"><b>${esc(nameOf(m.itemId))}</b><small class="mut">${price ? esc(price.toLocaleString('vi-VN') + ' đ') : 'Chưa có giá'} · <span class="pt-chosen"></span></small></div>
      <button type="button" class="btn btn-sm" data-pt-mv data-d="-1" aria-label="Lên">▲</button><button type="button" class="btn btn-sm" data-pt-mv data-d="1" aria-label="Xuống">▼</button><button type="button" class="btn btn-sm" data-pt-own>Đổi ảnh riêng</button><button type="button" class="btn btn-sm" data-pt-rm>Bỏ</button></div>
      <div class="pt-note" role="status"></div><div class="pt-photos"></div>
      <label class="pt-check pt-keep"><input type="checkbox" data-pt-tone ${m.keepTone ? 'checked' : ''}> Giữ màu nền gốc cho món này</label>
      <div class="pt-words"><input data-pt-label maxlength="80" aria-label="Tên trong caption" placeholder="${esc(nameOf(m.itemId))}" value="${esc(m.label || '')}">
        <input data-pt-memo maxlength="300" aria-label="Ghi chú" placeholder="Ghi chú: tình trạng, thông số" value="${esc(m.note || '')}"><button type="button" class="btn btn-sm" data-pt-suggest>Gợi ý</button>
        <label><input type="checkbox" data-pt-price ${m.showPrice === false ? '' : 'checked'}> Hiện giá</label></div><output class="mut"></output>`;
    dragCard(m, el);
    fillCard(m);
  }
  /* Kéo phần đầu thẻ để đổi số. Nút ▲▼ vẫn dùng được bằng bàn phím và trên điện thoại. */
  function dragCard(m, el) {
    const head = el.querySelector('.pt-card-head');
    head.draggable = true;
    head.title = 'Kéo để đổi thứ tự';
    head.ondragstart = e => { S.drag = m; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', nameOf(m.itemId)); };
    head.ondragend = () => { if (S) S.drag = null; el.parentElement?.querySelector('.pt-over')?.classList.remove('pt-over'); };
    el.ondragover = e => { if (S.drag && S.drag !== m) { e.preventDefault(); el.classList.add('pt-over'); } };
    el.ondragleave = e => { if (!el.contains(e.relatedTarget)) el.classList.remove('pt-over'); };
    el.ondrop = e => {
      el.classList.remove('pt-over');
      if (!S.drag || S.drag === m) return;
      e.preventDefault();
      const to = S.members.indexOf(m);
      S.members.splice(S.members.indexOf(S.drag), 1);
      S.members.splice(to, 0, S.drag);
      membersChanged();
    };
  }
  /* Dòng của món này trong {ds}, đúng như lúc đăng. Giá mập mờ lấy một cách viết làm mẫu. */
  function drawLine(m, i = S.members.indexOf(m)) {
    m.node.classList.toggle('pt-lined', !!m.line);
    m.node.querySelector('output').textContent = tongCaption.line(S.lineTemplate, { ...m, n: i + 1 }, itemOf(m.itemId) || { name: nameOf(m.itemId) }).replace(/\{([^{}|]+)\|[^{}]*\}/gu, '$1');
  }
  function wordsChanged(m) {
    if (m) drawLine(m); else S.members.forEach(drawLine);
    drawLines();
    for (const id of Object.keys(S.checkCap)) S.checkCap[id](true);
    touched();
  }
  /* Mỗi món một ô chữ ở mục Caption. Chưa sửa thì đi theo mẫu và ghi chú trên thẻ món. */
  function drawLines() {
    $('#pt_lines').innerHTML = tongKit.lines(S.members, S.lineTemplate, m => itemOf(m.itemId) || { name: nameOf(m.itemId) }) || '<span class="mut">Chọn món trước.</span>';
  }
  function lineEdited(t) {
    const m = S.members.find(x => x.itemId === t.dataset.ptLine), plain = tongCaption.draft(S.lineTemplate, m, itemOf(m.itemId) || { name: nameOf(m.itemId) });
    m.line = t.value.trim() && t.value !== plain ? t.value : '';
    t.nextElementSibling.hidden = !m.line;
    drawLine(m);
    for (const id of Object.keys(S.checkCap)) S.checkCap[id](true);
    touched();
  }
  /* Đổi loại bài: lọc món và đổi caption mẫu. Caption Long đã sửa thì giữ nguyên. */
  function setType(type) {
    S.type = type;
    drawType();
    drawPick();
    if (!S.caps[S.acc]?.trim() || S.caps[S.acc] === S.autoCap) useTemplate();
  }
  function useTemplate() {
    const ta = capBox(S.acc).querySelector('textarea');
    ta.value = S.autoCap = tongKit.caption(S.type);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function drawType() {
    $('#pt_types').innerHTML = tongKit.tabs(PO.items, S.type);
    $('[data-pt-use]').textContent = 'Dùng mẫu ' + tongKit.nameOf(S.type);
    $('[data-pt-keep]').textContent = 'Lưu làm mẫu ' + tongKit.nameOf(S.type);
    $('[data-pt-forget]').hidden = !tongKit.saved(S.type);
  }
  async function keepTemplate(text, button) {
    const current = S;
    button.disabled = true;
    try {
      await tongKit.keepCaption(S.type, text);
      flash(text ? 'Đã lưu mẫu ' + tongKit.nameOf(current.type) : 'Đã về mẫu có sẵn');
      if (current !== S) return;
      if (text) S.autoCap = S.caps[S.acc];
      drawType();
    } catch (e) { flash('⚠ ' + e.message, 5000, true); }
    finally { button.disabled = false; }
  }
  async function suggest(m, button) {
    const current = S, input = m.node.querySelector('[data-pt-memo]'), before = input.value;
    button.disabled = true;
    try {
      const { note } = await api('/api/post/tong-note?' + new URLSearchParams({ itemId: m.itemId, acc: S.acc }), 'GET', null, true);
      if (current !== S || input.value !== before) return;
      if (!note) return noteCard(m, 'Kho và Drive chưa có thông số của món này.');
      if (before && !confirm('Thay ghi chú đang viết bằng gợi ý này?\n' + note)) return;
      input.value = m.note = note;
      wordsChanged(m);
      input.focus();
    } catch (e) { if (current === S) noteCard(m, e.message); }
    finally { button.disabled = false; }
  }
  function fillCard(m) {
    const info = S.folders[m.itemId], box = m.node.querySelector('.pt-photos');
    box.innerHTML = info ? info.photos.map((f, i) => { const rel = info.dir + '/' + f;
      return `<label class="pt-photo" title="${esc(f)}"><input type="checkbox" data-pt-photo value="${esc(rel)}" aria-label="Ảnh ${i + 1}" ${m.photos.includes(rel) ? 'checked' : ''}><img src="${esc(thumb({ w: 320, dir: info.dir, f, v: info.v[i] }))}" alt="" loading="lazy" decoding="async" width="76" height="95"></label>`; }).join('')
      : '<span class="mut">Đang đọc ảnh…</span>';
    for (const img of box.querySelectorAll('img')) img.onerror = () => {
      const label = img.closest('label');
      label.classList.add('pt-broken');
      S?.bad.add(label.firstChild.value);
      if (S) { noteCard(m); status(); }
    };
    noteCard(m);
  }
  function noteCard(m, text) {
    const t = trouble(m), note = m.node.querySelector('.pt-note');
    markOwn(m, S.members.indexOf(m) < nOwn());
    const say = t?.text || text || m.hint || m.tone || '';
    note.classList.toggle('warnline', !!t);
    note.innerHTML = esc(say) + (t?.retry ? ' <button type="button" class="btn btn-sm" data-pt-reload>Đọc lại ảnh</button>' : '');
  }
  /* Đúng thứ tự và số món. Chỉ chuyển chỗ thẻ có sẵn, ảnh không phải tải lại. */
  function order() {
    const box = $('#pt_members');
    S.members.forEach((m, i) => {
      if (!m.node) makeCard(m);
      if (box.children[i] !== m.node) box.insertBefore(m.node, box.children[i] || null);
      m.node.querySelector('.pt-no').textContent = i + 1;
      drawLine(m, i);
      const [up, down] = m.node.querySelectorAll('[data-pt-mv]');
      up.disabled = !i;
      down.disabled = i === S.members.length - 1;
    });
    while (box.children.length > S.members.length) box.lastChild.remove();
    drawLines();
  }

  /* Đọc danh sách ảnh của vài món cùng lúc. */
  const waiting = [];
  let reading = 0;
  function pump() {
    while (reading < READS && waiting.length) {
      reading++;
      void waiting.shift()().finally(() => { reading--; pump(); });
    }
  }
  function loadPhotos(m) {
    const current = S;
    delete S.folders[m.itemId];
    fillCard(m);
    const job = new Promise(done => waiting.push(async () => {
      if (current === S && S.members.includes(m)) {
        const info = await api('/api/post/drive-photos?itemId=' + encodeURIComponent(m.itemId), 'GET', null, true).catch(() => ({ dir: '', photos: [], v: [], state: 'error' }));
        if (current === S && S.members.includes(m)) loaded(m, info);
        if (current === S && m.auto) await pickBest(m);
      }
      done();
    }));
    S.loads.add(job);
    void job.then(() => current.loads.delete(job));
    pump();
  }
  function loaded(m, info) {
    S.folders[m.itemId] = info;
    if (info.photos.length) {
      // Ảnh đã đổi tên hoặc xoá trong Drive thì không ghép được nữa và cũng không còn ô để bỏ tick.
      const all = new Set(info.photos.map(f => info.dir + '/' + f)), kept = m.photos.filter(p => all.has(p));
      if (kept.length < m.photos.length) m.hint = 'Ảnh chọn trước không còn trong Drive. Xem lại ảnh đang tick.';
      m.photos = kept.length ? kept : [info.dir + '/' + info.photos[0]];
      if (m.own && !all.has(m.own)) m.own = '';
    }
    fillCard(m);
    photosChanged();
    status();
    S.frame.edit(S.acc);
  }
  /* Máy chấm ảnh của món: khung lấy tấm rõ hoa văn, ảnh riêng lấy tấm thấy trọn cây. Long đã tự tick thì không đụng vào. */
  async function pickBest(m) {
    const current = S, info = S.folders[m.itemId];
    if (!info?.photos.length) return;
    info.looks ||= (await api('/api/post/photo-look?itemId=' + encodeURIComponent(m.itemId), 'GET', null, true).catch(() => null));
    if (current !== S || !m.auto || !S.members.includes(m) || S.folders[m.itemId] !== info || !info.looks) return;
    const { frame, whole } = info.looks.pick;
    if (info.photos.includes(frame)) m.photos = [info.dir + '/' + frame];
    if (info.photos.includes(whole)) m.own = info.dir + '/' + whole;
    fillCard(m);
    checkTone();
    photosChanged();
    status();
    S.frame.edit(S.acc);
  }
  async function bestPhotos(button) {
    const current = S, ready = S.members.filter(m => S.folders[m.itemId]?.photos.length);
    button.disabled = true;
    for (const m of ready) m.auto = true;
    await Promise.all(ready.map(pickBest));
    if (current !== S) return;
    button.disabled = false;
    touched();
  }
  /* Nền ảnh nào sáng hẳn so với các món còn lại thì báo Long, app không tự sửa nền. */
  function checkTone() {
    const tones = S.members.map(m => [m, S.folders[m.itemId]?.looks?.floors[m.photos[0]?.split('/').at(-1)]]).filter(x => x[1] != null);
    const sorted = tones.map(x => x[1]).sort((a, b) => a - b), middle = sorted[(sorted.length - 1) >> 1];
    for (const [m, floor] of tones) {
      m.tone = tones.length > 2 && Math.abs(floor - middle) > 45 ? `Nền ảnh này ${floor > middle ? 'sáng' : 'tối'} hơn hẳn các món khác. Chọn ảnh khác hoặc chụp lại nền giống cho đều.` : '';
      noteCard(m);
    }
  }
  /* Khung vừa ghép, mỗi ô là một nút đổi ảnh. */
  async function drawShots(r) {
    const current = S, seq = S && (S.shotSeq = (S.shotSeq || 0) + 1);
    // Tải xong ảnh mới rồi mới thay, để kéo viền không bị chớp trắng.
    await Promise.all((r.images || []).slice(0, r.cells?.length || 0).map(src => { const img = new Image(); img.src = src; return img.decode().catch(() => {}); }));
    const box = $('#pt_shots');
    if (!S || !box || current !== S || seq !== S.shotSeq) return;
    box.innerHTML = (r.cells || []).map((cells, f) => `<div><img src="${esc(r.images[f])}" alt="Khung ${f + 1}">${cells.map(c =>
      `<button type="button" data-pt-cell="${c.n - 1}:${c.photo}" aria-label="Đổi ảnh món ${c.n}" title="Đổi ảnh món ${c.n}" style="left:${c.x * 100}%;top:${c.y * 100}%;width:${c.w * 100}%;height:${c.h * 100}%"></button>`).join('')}</div>`).join('');
    box.inert = false;
  }
  /* Hộp đổi ảnh của một món. kind: 'frame' là ô vừa bấm trong khung, 'own' là ảnh riêng. */
  function swap(m, kind, photo = 0) {
    const current = S, info = S.folders[m.itemId];
    if (!info?.photos.length) return;
    const done = () => { m.auto = false; m.hint = ''; fillCard(m); checkTone(); membersChanged(); };
    tongPick.open(() => current === S && S.members.includes(m) && {
      title: S.members.indexOf(m) + 1 + '. ' + nameOf(m.itemId), kind, first: S.members[0] === m, last: S.members.at(-1) === m,
      hero: S.style === 'chuluc' ? (S.members.find(x => x.itemId === S.hero) || S.members[0]) === m : null,
      now: { frame: m.photos[photo], own: ownOf(m) },
      best: info.looks && { frame: info.dir + '/' + info.looks.pick.frame, own: info.dir + '/' + info.looks.pick.whole },
      photos: info.photos.map((f, i) => ({ rel: info.dir + '/' + f, src: thumb({ w: 320, dir: info.dir, f, v: info.v[i] }) }))
    }, {
      kind(next) { kind = next; },
      use(rel) {
        if (kind === 'own') m.own = rel;
        else {
          m.own = ownOf(m);
          const other = m.photos.indexOf(rel);
          if (other >= 0) m.photos[other] = m.photos[photo];
          m.photos[photo] = rel;
        }
        done();
      },
      move(step) {
        const i = S.members.indexOf(m);
        [S.members[i], S.members[i + step]] = [S.members[i + step], S.members[i]];
        membersChanged();
      },
      hero() { S.hero = m.itemId; photosChanged(); touched(); },
      remove() { remove([m]); }
    });
  }
  /* Bài mới tự tick nhóm riêng của các hãng trong bài và nhóm chung, tới khi Long tự tick. */
  async function pickLists() {
    if (!S.autoLists) return;
    const now = S, key = S.members.map(m => m.itemId).join(), lists = await postGroups.pick({ kind: 'tong', members: payload() });
    if (S !== now || !S.autoLists || key !== S.members.map(m => m.itemId).join()) return;
    S.lists = lists;
    for (const c of $$('#pt_lists input')) c.checked = lists.includes(+c.dataset.ptList);
    touched();
  }
  function add(ids) {
    if (S.members.length + ids.length > MAX_ITEMS) { $('#pt_pickmsg').textContent = `Mỗi bài tổng tối đa ${MAX_ITEMS} món.`; return; }
    $('#pt_pickmsg').textContent = '';
    const added = ids.map(itemId => ({ itemId, photos: [], auto: true }));
    S.members.push(...added);
    membersChanged();
    for (const m of added) loadPhotos(m);
    if (S.members.length===added.length && document.activeElement?.closest('#pt_pick')) {
      $('#pt_pick').scrollIntoView({block:'nearest'});
    }
  }
  function remove(gone) {
    S.members = S.members.filter(m => !gone.includes(m));
    $('#pt_pickmsg').textContent = '';
    membersChanged();
  }

  /* ---------- cột 3: caption, nhóm đăng, xem trước ---------- */
  const capBox = acc => $$('#pt_dlg .pt-cap').find(el => el.dataset.acc === acc);
  function capHtml(a) {
    return `<div class="pt-cap" data-acc="${esc(a.id)}"><div class="pt-cap-head"><b>${esc(a.name)}</b>
        <button type="button" class="btn btn-sm" data-pt-random="${esc(a.id)}" aria-haspopup="dialog">Random caption</button><button type="button" class="btn btn-sm" data-pt-ds="${esc(a.id)}">Chèn danh sách món</button></div>
      <div class="cp-wrap"><div class="cp-mirror" aria-hidden="true"></div><textarea aria-label="Caption ${esc(a.name)}" data-pt-cap="${esc(a.id)}">${esc(S.caps[a.id] || '')}</textarea></div>
      <div class="warnline" data-pt-issue role="status"></div><div data-pt-review></div></div>`;
  }
  /* Caption tài khoản chính ở trên, các tài khoản khác gập lại. */
  function placeCaptions() {
    for (const a of PO.settings.accs) $(a.id === S.acc ? '#pt_cap_main' : '#pt_cap_rest').append(capBox(a.id));
    captionSummary();
  }
  function captionSummary() {
    const rest = PO.settings.accs.filter(a => a.id !== S.acc), done = rest.filter(a => S.caps[a.id]?.trim()).length;
    $('#pt_others').hidden = !rest.length;
    $('#pt_others summary').textContent = `Tài khoản khác (${done}/${rest.length} có caption, không bắt buộc)`;
  }
  /* Máy chủ báo giá gõ tay và chữ cấm. now = không đợi gõ xong. */
  function captionChecker(acc) {
    const box = capBox(acc), ta = box.querySelector('textarea'), current = S;
    let timer, seq = 0;
    const run = async () => {
      const n = ++seq;
      if (!ta.value.trim()) { S.issues[acc] = []; paint([]); return; }
      const r = await api('/api/post/preview', 'POST', { kind: 'tong', members: payload(), lineTemplate: S.lineTemplate, caption: ta.value, ignoredPrices: S.ignored }, true).catch(() => null);
      if (!r || current !== S || n !== seq) return;
      S.issues[acc] = r.issues;
      paint(r.conversion.unsure);
    };
    const paint = unsure => {
      box.querySelector('[data-pt-issue]').textContent = S.issues[acc].join(' · ');
      captionPrices.show(ta, box.querySelector('[data-pt-review]'), unsure, S.members.map((_, i) => 'món ' + (i + 1)), run, t => S.ignored.push(t), true);
      status();
    };
    return later => {
      clearTimeout(timer);
      if (!later) return run();
      timer = setTimeout(run, 300);
    };
  }
  function setAccount(acc) {
    const before = S.acc;
    S.acc = acc;
    // Caption mẫu chưa sửa thì đi theo tài khoản chính mới.
    if (S.caps[before] === S.autoCap && !S.caps[acc]?.trim()) {
      for (const [id, text] of [[acc, S.caps[before]], [before, '']]) {
        S.caps[id] = capBox(id).querySelector('textarea').value = text;
        S.checkCap[id]();
      }
    }
    placeCaptions();
  }

  /* ---------- hộp thoại ---------- */
  async function open(job, selected = []) {
    await tongKit.load();
    if (S) return;
    if (selected.length && (tab !== 'post' || poSub !== 'tong')) return;
    if (selected.some(id => itemOf(id)?.status !== 'Còn hàng')) {
      flash('Kho vừa thay đổi. Mở lại Kho để kiểm tra món đã chọn.', 5000, true);
      return;
    }
    if (!PO.settings.accs.length) return flash('Thêm tài khoản đăng trước khi tạo bài tổng.');
    const accs = PO.settings.accs, acc = job?.acc || accs[0].id, last = job?.collage?.style ? job.collage : tongKit.look, autoCap = job ? null : tongKit.caption('all');
    S = { id: job?.id || 0, updatedAt: job?.updatedAt, title: job?.title || '', acc, frames: job?.collage?.frames || 1, autoFrames: !job,
      style: last.style || 'luoi', hero: job?.collage?.hero || '', own: last.own !== false, tidy: last.tidy !== false, max: last.max || 12,
      numbers: last.numbers !== false, edge: last.edge ?? 12, tint: last.tint || 'be', tone: job?.collage?.style ? !!last.tone : last.tone !== false, type: job ? tongKit.guess(job.members.map(m => m.itemId)) : 'all', autoCap, active: !!job?.active,
      members: (job?.members || []).map(({ itemId, photos, own, label, note, showPrice, line, keepTone }) => ({ itemId, photos: photos.slice(), own, label, note, showPrice, line, keepTone })),
      lineTemplate: job?.collage?.lineTemplate || tongCaption.standard,
      caps: job ? { ...job.captions } : { [acc]: autoCap }, ignored: [...(job?.ignoredPrices || [])],
      lists: job ? job.lists.filter(id => PO.lists.some(l => l.id === id)) : PO.lists.length === 1 ? [PO.lists[0].id] : [], autoLists: !job && PO.lists.some(l => l.key),
      folders: {}, bad: new Set(), loads: new Set(), issues: {}, checkCap: {}, find: '', groups: null, group: '', blocked: job?.blockedMembers || [], tried: !!job?.setupIssue };
    let dlg = $('#pt_dlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'pt_dlg';
      dlg.setAttribute('aria-labelledby', 'pt_heading');
      document.body.append(dlg);
      dlg.addEventListener('click', onClick);
      dlg.addEventListener('input', onInput);
      dlg.addEventListener('cancel', e => { if (e.target === dlg && !leave()) e.preventDefault(); });
      dlg.addEventListener('close', e => { if (e.target !== dlg) return; clearTimeout(S.sizing); S.frame.destroy(); S = null; dlg.replaceChildren(); });
    }
    const main = !S.id ? 'Lưu và bật đăng' : S.active ? 'Lưu thay đổi' : 'Lưu và bật đăng';
    dlg.innerHTML = `<div class="pt-head"><h2 id="pt_heading">${S.id ? 'Sửa bài tổng' : 'Tạo bài tổng'}</h2>
        <input id="pt_title" aria-label="Tên bài" value="${esc(S.title)}" placeholder="Tên bài cho dễ nhận, ví dụ Ngọn mộc dưới 3 triệu"><button type="button" class="btn" data-pt-close>Đóng</button></div>
      <div class="pt-jump" role="group" aria-label="Đi tới phần soạn bài">
        <button type="button" data-pt-jump="pt-col-pick">Chọn món</button>
        <button type="button" data-pt-jump="pt-col-photos">Ảnh</button>
        <button type="button" data-pt-jump="pt-layout">Khung</button>
        <button type="button" data-pt-jump="pt-text">Caption</button>
        <button type="button" data-pt-jump="pt-target">Nhóm</button>
      </div>
      <div class="pt-body">
        <div class="pt-work">
          <div class="pt-part pt-layout"><h3><span>3</span>Kiểu ảnh<b id="pt_set" role="status"></b></h3>
            <div id="pt_shots"></div>
            <div class="pt-styles" role="radiogroup" aria-label="Kiểu khung">${Object.entries(STYLES).map(([key, [name, art]]) => `<label><input type="radio" name="pt_style" value="${key}"><svg viewBox="0 0 64 80" width="48" height="60" aria-hidden="true">${art}</svg><span>${name}</span></label>`).join('')}</div>
            ${job && !job.collage?.style ? '<div class="mut">Bài này đang dùng khung kiểu cũ. Lưu lại sẽ đổi sang kiểu đang chọn.</div>' : ''}
            <label class="f pt-hero" hidden><span>Cây chính</span><select id="pt_hero"></select></label>
            <label class="pt-check"><input type="checkbox" id="pt_tidy"> Tự canh khung: xoay cây cùng chiều, căn giữa, cân sáng nhẹ</label>
            <label class="pt-check"><input type="checkbox" id="pt_tone"> Đồng bộ màu nền tối trong khung, ảnh riêng giữ màu gốc</label>
            <label class="pt-check"><input type="checkbox" id="pt_own"> Kèm ảnh riêng từng món</label>
            <label class="pt-check"><input type="checkbox" id="pt_numbers"> Đánh số trên ảnh</label>
            <div class="pt-edge"><label class="f"><span>Viền</span><input type="range" id="pt_edge" min="0" max="48" step="2"></label><output id="pt_edge_now" for="pt_edge"></output>
              <label class="f"><span>Màu lưới</span><select id="pt_tint"><option value="be">Be, trùng logo</option><option value="trang">Trắng</option></select></label></div>
            <div class="pt-frames"><label class="f"><span>Số khung</span><select id="pt_frames">${[1, 2, 3, 4].map(n => `<option>${n}</option>`).join('')}</select></label>
              <label class="f"><span>Tối đa</span><select id="pt_max">${[...new Set([...MAX_CHOICES, S.max])].sort((a, b) => a - b).map(n => `<option value="${n}">${n} ảnh một bài</option>`).join('')}</select></label>
              <button type="button" class="btn btn-sm" data-pt-prev disabled>Xem đúng cỡ đăng</button></div>
            <div class="mut" id="pt_left"></div><div id="pt_sizes" role="status"></div></div>
          <div class="pt-part pt-col-pick"><h3><span>1</span>Chọn món</h3><div id="pt_types" role="group" aria-label="Loại bài"></div><div id="pt_groups">${groupControl()}</div>
            <input type="search" id="pt_find" aria-label="Tìm món" placeholder="Tìm món còn hàng"><div class="warnline" id="pt_pickmsg" role="status"></div><div id="pt_pick"></div></div>
          <div class="pt-part pt-col-photos"><h3><span>2</span>Ảnh từng món</h3><div class="mut">Thứ tự món là số trên ảnh. Mỗi món tối đa ${MAX_PHOTOS} ảnh.</div>
            <div><button type="button" class="btn btn-sm" data-pt-best>Chọn ảnh đẹp nhất cho từng món</button></div>
            <div class="pt-drop" id="pt_drop" hidden></div><div id="pt_members" data-empty="Bấm món ở mục 1 để thêm vào bài."></div></div>
        </div>
        <div class="pt-col-post">
          <div class="pt-part pt-text"><h3><span>4</span>Caption</h3><div class="f pt-acc"><span>Tài khoản đăng bài</span><div class="chips" id="pt_acc" role="group" aria-label="Tài khoản đăng bài"></div></div>
            <div class="pt-kit"><button type="button" class="btn btn-sm" data-pt-use></button><button type="button" class="btn btn-sm" data-pt-keep></button><button type="button" class="btn btn-sm" data-pt-forget data-confirm="Bỏ mẫu đã lưu, dùng lại mẫu có sẵn?">Bỏ mẫu đã lưu</button></div>
            <div id="pt_cap_main"></div>
            <details id="pt_lines_box" open><summary>Sửa từng dòng trong {ds}</summary><div class="mut">Sửa chữ nào cũng được. {số} và {giá mx} để app tự điền số và giá trong Kho.</div><div id="pt_lines"></div></details>
            <label class="f pt-acc"><span>Mỗi dòng {ds}</span><select id="pt_line">${[...tongCaption.presets, ...(tongCaption.presets.some(p => p[1] === S.lineTemplate) ? [] : [['Mẫu riêng của bài', S.lineTemplate]])].map(([name, value]) => `<option value="${esc(value)}" ${value === S.lineTemplate ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
            <div class="mut">{ds chi tiết} ghi giá đầy đủ. Giá lấy từ Kho lúc đăng.</div>
            <details id="pt_others"><summary></summary><div id="pt_cap_rest">${accs.map(capHtml).join('')}</div></details></div>
          <div class="pt-part pt-target"><h3><span>5</span>Nhóm đăng</h3><div id="pt_lists" tabindex="-1">${PO.lists.map(l => `<label><input type="checkbox" data-pt-list="${l.id}" ${S.lists.includes(l.id) ? 'checked' : ''}><span>${esc(l.name)} <small class="mut">${l.n} nhóm</small></span></label>`).join('') || '<span class="mut">Chưa có danh sách nhóm. Tạo ở Nâng cao → Nhóm đăng bài.</span>'}</div>
            <div class="mut">Giờ đăng do app tự xếp.</div></div>
          <div class="pt-part"><h3><span>6</span>Xem trước</h3><div id="pt_fb"></div></div>
        </div>
      </div>
      <div class="pt-foot"><div class="pt-state"><b id="pt_count"></b><div id="pt_msg" role="status"></div></div>
        <button type="button" class="btn" data-pt-draft>${S.active ? 'Lưu và tắt đăng' : 'Lưu, chưa đăng'}</button><button type="button" class="btn pri" data-pt-save>${main}</button></div>`;
    accChips('#pt_acc', accs, S.acc, setAccount);
    for (const a of accs) S.checkCap[a.id] = captionChecker(a.id);
    placeCaptions();
    drawType();
    drawPick();
    order();
    drawLook();
    S.frame = fbFrame.init($('#pt_fb'), () => S && { jobId: S.id || undefined, kind: 'tong', members: payload(), ...look(), lineTemplate: S.lineTemplate, captions: S.caps, acc: S.acc, lists: S.lists, groupMode: 'list', ignoredPrices: S.ignored }, {},
      async () => (await api('/api/post/collage/preview', 'POST', { jobId: S.id || undefined, members: payload(), ...look() }, true)).frames, drawShots);
    dlg.showModal();
    if (selected.length) {
      setType(tongKit.guess(selected));
      add(selected);
      $('#pt_title').focus({preventScroll:true});
    } else {
      if (!job) $('#pt_find').focus();
      for (const m of S.members) loadPhotos(m);
    }
    for (const a of accs) if (S.caps[a.id]?.trim()) S.checkCap[a.id]();
    status();
  }
  const leave = () => !S.dirty || confirm('Đóng mà không lưu? Phần vừa sửa sẽ mất.');
  window.ptUnsaved = () => !!S?.dirty && $('#pt_dlg').open;

  async function save(active) {
    if (S.saving) return;
    const current = S, msg = $('#pt_msg');
    if (S.loads.size) { msg.textContent = 'Đang đọc ảnh, xong sẽ lưu…'; await Promise.all(S.loads); }
    if (current !== S) return;
    if (active) await S.checkCap[S.acc]();
    if (current !== S || S.saving) return;
    const lack = missing(active);
    if (lack.length) {
      S.tried = true;
      status();
      msg.classList.add('warnline');
      msg.textContent = 'Chưa lưu được. ' + lack.map(x => x.text).join(' · ');
      (lack[0].cards?.[0] || lack[0].el.closest('.pt-part')).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      lack[0].el?.focus({ preventScroll: true });
      return;
    }
    const button = $(active ? '[data-pt-save]' : '[data-pt-draft]'), body = $('#pt_dlg .pt-body');
    S.saving = body.inert = true;
    S.failed = '';
    $('[data-pt-save]').disabled = $('[data-pt-draft]').disabled = true;
    ButtonUI.busy(button, true);
    msg.classList.remove('warnline');
    msg.textContent = `Đang tạo ${setText(nFrames(), nOwn())} và lưu…`;
    try {
      const result = await api('/api/post/job', 'POST', { ignoredPrices: S.ignored, id: S.id || undefined, updatedAt: S.updatedAt, kind: 'tong', title: S.title, acc: S.acc, captions: S.caps, lists: S.lists, members: payload(), ...look(), lineTemplate: S.lineTemplate, timeMode: 'auto', groupMode: 'list', active }, true);
      captionMaker.saved(current, result.id, 'tong');
      // Bài mới sau này mở ra đúng kiểu ảnh này. Sửa bài cũ thì không đụng tới.
      if (!current.id) await tongKit.keepLook(look()).catch(() => {});
      if (current === S) { S.dirty = false; $('#pt_dlg').close(); }
      flash((active ? 'Đã lưu bài tổng' : 'Đã lưu, chưa bật đăng') + (result.report?.changed ? ' · Đã đổi ' + result.report.changed + ' chỗ giá' : '')
        + (active && !PO.settings.on ? ' · Bật tự chạy để bài lên lịch' : ''), 3500);
      await loadPost();
      list();
    } catch (e) {
      if (current !== S) return flash('⚠ Chưa lưu được bài tổng: ' + e.message, 6000, true);
      msg.classList.add('warnline');
      msg.textContent = S.failed = 'Chưa lưu được. ' + (e instanceof TypeError ? 'Không nối được với LC Radar. Mở lại app rồi bấm lưu lần nữa.' : e.message);
    } finally {
      if (current === S) {
        S.saving = body.inert = false;
        $('[data-pt-save]').disabled = $('[data-pt-draft]').disabled = false;
        ButtonUI.busy(button, false);
      }
    }
  }

  /* ---------- thao tác trong hộp thoại ---------- */
  async function onClick(ev) {
    const t = ev.target.closest('button'); if (!t || !S) return;
    const d = t.dataset, m = S.members.find(x => x.node === t.closest('.pt-card'));
    if (d.ptJump) {
      if (d.ptJump === 'pt-col-photos' && !S.members.length) {
        $('#pt_find').focus();
        $('#pt_pickmsg').textContent = 'Chọn món trước để xem ảnh.';
        return;
      }
      const part = $('#pt_dlg .' + d.ptJump);
      part.tabIndex = -1;
      part.focus({preventScroll:true});
      part.scrollIntoView({block:'start'});
    }
    else if (d.ptClose !== undefined) { if (leave()) $('#pt_dlg').close(); }
    else if (d.ptAdd) {
      const i = Array.from(t.parentElement.children).indexOf(t);
      add([d.ptAdd]);
      $$('#pt_pick button')[i]?.focus({ preventScroll: true });
    }
    else if (d.ptType) setType(d.ptType);
    else if (d.ptUse !== undefined) { if (!S.caps[S.acc]?.trim() || S.caps[S.acc] === S.autoCap || confirm('Thay caption đang viết bằng mẫu ' + tongKit.nameOf(S.type) + '?')) useTemplate(); }
    else if (d.ptKeep !== undefined) { if (S.caps[S.acc]?.trim()) await keepTemplate(S.caps[S.acc], t); else $('#pt_msg').textContent = 'Viết caption trước rồi mới lưu làm mẫu.'; }
    else if (d.ptForget !== undefined) await keepTemplate('', t);
    else if (d.ptUnline) { S.members.find(x => x.itemId === d.ptUnline).line = ''; wordsChanged(); }
    else if (d.ptAddGroup !== undefined) add(remainingGroup());
    else if (d.ptDrop !== undefined) remove(S.members.filter(x => trouble(x)?.drop));
    else if (d.ptRm !== undefined) remove([m]);
    else if (d.ptReload !== undefined) loadPhotos(m);
    else if (d.ptOwn !== undefined) swap(m, 'own');
    else if (d.ptCell) { const [i, photo] = d.ptCell.split(':').map(Number); if (S.members[i]) swap(S.members[i], 'frame', photo); }
    else if (d.ptBest !== undefined) await bestPhotos(t);
    else if (d.ptSuggest !== undefined) await suggest(m, t);
    else if (d.ptMv !== undefined) {
      const i = S.members.indexOf(m), k = i + +d.d;
      [S.members[i], S.members[k]] = [S.members[k], S.members[i]];
      membersChanged();
      (t.disabled ? m.node.querySelector('[data-pt-mv]:enabled') : t)?.focus({ preventScroll: true });
      m.node.scrollIntoView({ block: 'nearest' });
    }
    else if (d.ptRandom) captionMaker.openBundle(S, d.ptRandom, capBox(d.ptRandom).querySelector('textarea'));
    else if (d.ptDs) {
      const ta = capBox(d.ptDs).querySelector('textarea'), before = ta.value.slice(0, ta.selectionStart);
      ta.focus();
      ta.setRangeText((before && !before.endsWith('\n') ? '\n' : '') + '{ds}', ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    else if (d.ptPrev !== undefined) S.frame.zoom();
    else if (d.ptFrames) { setFrames(+d.ptFrames); touched(); }
    else if (d.ptSave !== undefined) await save(true);
    else if (d.ptDraft !== undefined) await save(false);
    else if (d.ptGroups !== undefined) {
      const current = S;
      t.disabled = true;
      try {
        const result = await api('/api/post/insights?key=bundle-options&days=0&fresh=1', 'GET', null, true);
        if (current !== S) return;
        S.groups = result.groups;
        $('#pt_groups').innerHTML = groupControl();
      } catch (e) { if (current === S) { t.disabled = false; $('#pt_pickmsg').textContent = e.message; } }
    }
  }
  function onInput(ev) {
    const t = ev.target, d = t.dataset;
    if (!S || t.closest('#pt_fb')) return;
    if (t.id === 'pt_find') { S.find = t.value; drawPick(); return; }
    if (t.id === 'pt_group') { S.group = t.value; $('#pt_groups').innerHTML = groupControl(); drawPick(); $('#pt_group').focus(); return; }
    if (t.id === 'pt_title') { S.title = t.value; S.dirty = true; return; }
    if (d.ptLine) return lineEdited(t);
    if (t.id === 'pt_line') { S.lineTemplate = t.value; return wordsChanged(); }
    if (d.ptLabel !== undefined || d.ptMemo !== undefined || d.ptPrice !== undefined) {
      const m = S.members.find(x => x.node === t.closest('.pt-card'));
      if (d.ptLabel !== undefined) m.label = t.value.trim();
      else if (d.ptMemo !== undefined) m.note = t.value.trim();
      else m.showPrice = t.checked;
      return wordsChanged(m);
    }
    if (d.ptPhoto !== undefined) {
      const m = S.members.find(x => x.node === t.closest('.pt-card'));
      if (t.checked && m.photos.length >= MAX_PHOTOS) { t.checked = false; noteCard(m, `Mỗi món tối đa ${MAX_PHOTOS} ảnh. Bỏ tick một ảnh khác trước.`); return; }
      m.photos = t.checked ? [...m.photos, t.value] : m.photos.filter(p => p !== t.value);
      m.hint = '';
      m.auto = false;
      noteCard(m);
      checkTone();
      photosChanged();
    }
    else if (d.ptCap) { S.caps[d.ptCap] = t.value; captionSummary(); S.checkCap[d.ptCap](true); }
    else if (d.ptList) { S.lists = $$('#pt_lists input:checked').map(c => +c.dataset.ptList); S.autoLists = false; }
    else if (t.id === 'pt_frames') setFrames(+t.value);
    else if (t.name === 'pt_style') { S.style = t.value; photosChanged(); }
    else if (t.id === 'pt_hero') { S.hero = t.value; photosChanged(); }
    else if (t.id === 'pt_tidy') S.tidy = t.checked;
    else if (t.id === 'pt_own') { S.own = t.checked; photosChanged(); }
    else if (t.id === 'pt_tone') { S.tone = t.checked; drawLook(); }
    else if (d.ptTone !== undefined) S.members.find(x => x.node === t.closest('.pt-card')).keepTone = t.checked;
    else if (t.id === 'pt_numbers') S.numbers = t.checked;
    else if (t.id === 'pt_edge') { S.edge = +t.value; photosChanged(); }
    else if (t.id === 'pt_tint') S.tint = t.value;
    else if (t.id === 'pt_max') { S.max = +t.value; drawLook(); }
    else return;
    touched(d.ptCap);
  }

  /* ---------- thao tác ở danh sách ---------- */
  document.addEventListener('click', async ev => {
    const t = ev.target.closest('#pt_root button'); if (!t) return;
    const d = t.dataset;
    if (d.ptNew !== undefined) return open(null);
    if (d.ptEdit) return open(PO.jobs.find(j => j.id === +d.ptEdit));
    if (d.ptOn) await api('/api/post/job/active', 'POST', { id: +d.ptOn, on: d.v === '1' });
    else if (d.ptDel) await api('/api/post/job/del', 'POST', { id: +d.ptDel });
    else if (d.ptRebuild) {
      const job = jobsTong().find(j => j.id === +d.ptRebuild);
      if (!job) return;
      const sold = job.blockedMembers.filter(m => m.sold);
      const names = sold.map(m => '#' + m.n + ' ' + m.name).join(', ');
      if (!confirm('Bỏ ' + names + ' khỏi bài tổng, đánh số lại, ghép ảnh lại rồi bật đăng lại?')) return;
      try {
        const r = await api('/api/post/job/rebuild', 'POST', { id: job.id, sold: sold.map(m => m.itemId) });
        flash(`Đã ghép lại, còn ${r.left} món`);
      } catch (e) { flash(e.message); }
    } else return;
    await loadPost();
    list();
  });

  window.ptLimit = MAX_ITEMS;
  window.ptEdit = open;
  window.ptList = list;
})();
