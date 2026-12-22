/* v5.10.0 – Đăng bài → 🧩 Bài tổng: nhiều món một bài, ảnh ghép giữ tỉ lệ, {ds} = danh sách đánh số.
   Long tự chọn món; app không tự gộp. Bài lẻ vẫn ở "Bài đăng". */
(() => {
  let S = null;   // trạng thái hộp thoại
  const accName = id => (PO.settings.accs.find(a => a.id === id) || {}).name || id || '—';
  const photoUrl = (dir, f) => `/drive-photo?dir=${encodeURIComponent(dir)}&f=${encodeURIComponent(f)}`;
  const jobsTong = () => (PO?.jobs || []).filter(j => j.kind === 'tong');
  const frameHint = 'Ảnh ghép có viền, giữ đủ ảnh gốc. Logo được chèn khi đăng.';

  function list() {
    const rows = jobsTong(), box = $('#pt_list'); if (!box) return;
    const mix = PO?.mixInfo;
    $('#pt_mix').textContent = mix && (mix.tong || mix.le) ? `Tuần này · ${mix.tong} bài tổng · ${mix.le} bài lẻ` : '';
    if (!rows.length) { box.innerHTML = '<p class="mut">Chọn các món để ghép ảnh và đăng chung một bài.</p>'; return; }
    box.innerHTML = `<table><thead><tr><th>Ảnh</th><th>Bài</th><th>Món</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${rows.map(j => {
      const blocked = j.blockedMembers || [];
      const sold = blocked.length && blocked.every(m=>m.sold);
      const total = j.members?.length || 0, alive = total - blocked.length;
      const cover = j.images?.[0] ? `/media/${j.id}/${encodeURIComponent(j.images[0])}` : '';
      const state = blocked.length ? poTag('Tạm dừng', 'ban') : j.active ? poTag('Đang chạy', 'mua') : poTag('Đang tắt', 'khac');
      const warning = blocked.length ? blocked.map(m=>`#${m.n} ${m.name} · ${m.reason}`).join(' / ') : j.active && j.manualIssue;
      return `<tr><td>${cover ? `<img src="${esc(cover)}" alt="" style="width:56px;height:70px;object-fit:cover;border-radius:6px">` : ''}</td>
        <td><b>${esc(j.title)}</b>${captionPrices.badge(j)}<div class="mut" style="font-size:var(--fs-sm)">${esc(accName(j.acc))} · ${j.collage?.frames || 1} khung · đăng ${j.posts || 0} lượt · ${j.buyers || 0} bình luận</div></td>
        <td>${alive}/${total}</td>
        <td>${state}${warning ? `<div class="warnline" style="font-size:var(--fs-sm)">${esc(warning)}</div>` : ''}</td>
        <td class="row" style="gap:var(--s-6px);flex-wrap:wrap"><button class="btn" data-pt-edit="${j.id}">Sửa</button>
          ${sold ? `<button class="btn pri" data-pt-rebuild="${j.id}" ${alive?'':'disabled'}>Bỏ món đã bán và ghép lại</button>` : `<button class="btn" data-pt-on="${j.id}" data-v="${j.active ? 0 : 1}">${j.active ? 'Tắt' : 'Bật'}</button>`}
          <button class="btn" data-pt-del="${j.id}" data-confirm="Xoá bài tổng này? Ảnh ghép của bài cũng bị xoá.">Xoá</button></td></tr>`; }).join('')}</tbody></table>`;
  }

  /* ---------- hộp thoại tạo / sửa ---------- */
  function open(job) {
    const members = (job?.members || []).map(m => ({ itemId: m.itemId, photos: m.photos.slice() }));
    S = { id: job?.id || 0, updatedAt: job?.updatedAt, title: job?.title || '', acc: job?.acc || PO.settings.accs[0]?.id, frames: job?.collage?.frames || 1, members, caps: { ...(job?.captions || {}) },
      ignored:[...(job?.ignoredPrices||[])],lists: (job?.lists || []).slice(), photosOf: {}, find: '', groups:null, group:'', blocked:job?.blockedMembers||[] };
    let dlg = $('#pt_dlg');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'pt_dlg'; dlg.style.cssText = 'max-width:min(1100px,96vw);width:100%;padding:var(--s3)'; document.body.append(dlg); }
    draw(); dlg.showModal();
    for (const m of S.members) loadPhotos(m.itemId);
  }
  async function loadPhotos(itemId) {
    if (S.photosOf[itemId]) return;
    const current=S;
    try { current.photosOf[itemId] = await api('/api/post/drive-photos?itemId=' + encodeURIComponent(itemId), 'GET', null, true); } catch { current.photosOf[itemId] = { photos: [], state: 'error' }; }
    if (current!==S) return;
    drawMembers(); S.frame?.edit();
  }
  const nameOf = id => PO.items.find(i => i.id === id)?.name || S.blocked.find(m=>m.itemId===id)?.name || id;
  function remainingGroup() {
    const group=S.groups?.[S.group];
    if(!group)return [];
    const ids=new Set(PO.items.map(i=>i.id));
    for(const m of S.members)ids.delete(m.itemId);
    return group.ids.filter(id=>ids.has(id));
  }
  function groupControl() {
    if(!S.groups)return '<button class="btn" type="button" data-pt-groups>Gom theo hãng hoặc tầm giá</button>';
    if(!S.groups.length)return '<small class="mut">Chưa có nhóm đủ hai cây.</small>';
    const left=remainingGroup().length;
    return `<select id="pt_group" aria-label="Gom theo hãng hoặc tầm giá" style="width:100%"><option value="">Mọi hãng và tầm giá</option>
      ${S.groups.map((g,i)=>`<option value="${i}" ${S.group===String(i)?'selected':''}>${esc(g.label)} · ${g.ids.length} cây</option>`).join('')}</select>
      ${left && left+S.members.length<=24?`<button class="btn" type="button" data-pt-add-group>Chọn cả nhóm (+${left})</button>`:''}`;
  }
  function pickList() {
    const q = S.find.trim().toLowerCase(), chosen = new Set(S.members.map(m => m.itemId));
    const group=S.groups?.[S.group], allowed=group && new Set(group.ids);
    return PO.items.filter(i => (!allowed || allowed.has(i.id)) && !chosen.has(i.id) && (!q || String(i.name).toLowerCase().includes(q))).slice(0, 60)
      .map(i => `<button type="button" class="btn" data-pt-add="${esc(i.id)}" style="justify-content:space-between;width:100%;text-align:left">${esc(i.name)}<span class="mut">${i.price ? esc(i.price.toLocaleString('vi-VN')+' đ') : ''}</span></button>`).join('') || '<p class="mut">Không có món phù hợp.</p>';
  }
  function drawMembers() {
    const box = $('#pt_members'); if (!box) return;
    clearPreview();
    box.innerHTML = S.members.map((m, i) => {
      const info = S.photosOf[m.itemId], dir = info?.dir || '';
      const blocked=S.blocked.find(b=>b.itemId===m.itemId);
      const thumbs = info?.photos?.length ? info.photos.map(f => { const rel = dir + '/' + f, on = m.photos.includes(rel);
        return `<label style="position:relative;cursor:pointer"><input type="checkbox" data-pt-photo="${i}" value="${esc(rel)}" ${on ? 'checked' : ''} style="position:absolute;left:4px;top:4px;z-index:1"><img src="${esc(photoUrl(dir, f))}" alt="" loading="lazy" style="width:72px;height:90px;object-fit:cover;border-radius:6px;opacity:${on ? 1 : 0.45}"></label>`; }).join('')
        : `<span class="mut">${info ? 'Món này chưa có ảnh trong Drive' : 'Đang đọc ảnh…'}</span>`;
      return `<div class="stat" style="margin-bottom:var(--s1)"><div class="row" style="justify-content:space-between;gap:var(--s1)"><b>${i + 1}. ${esc(nameOf(m.itemId))}</b>
        <span class="row" style="gap:4px"><button type="button" class="btn" data-pt-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Lên">▲</button><button type="button" class="btn" data-pt-mv="${i}" data-d="1" ${i < S.members.length - 1 ? '' : 'disabled'} aria-label="Xuống">▼</button><button type="button" class="btn" data-pt-rm="${i}">Bỏ</button></span></div>
        ${blocked?`<div class="warnline">${esc(blocked.reason)} · Bỏ món trước khi lưu lại</div>`:''}
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:6px">${thumbs}</div></div>`; }).join('') || '<p class="mut">Chọn món ở cột bên trái. Thứ tự món = số trên ảnh ghép.</p>';
  }
  function draw() {
    const dlg = $('#pt_dlg'), accs = PO.settings.accs;
    S.frame?.destroy();
    dlg.innerHTML = `<form method="dialog" id="pt_form" style="display:flex;flex-direction:column;gap:var(--s2)">
      <div class="row" style="justify-content:space-between"><h3 style="margin:0">${S.id ? 'Sửa bài tổng' : 'Tạo bài tổng'}</h3><button type="button" class="btn" data-pt-close>Đóng</button></div>
      <div class="row" style="gap:var(--s2);flex-wrap:wrap"><label class="f" style="flex:1;min-width:220px"><span>Tên bài (chỉ để em dễ nhận)</span><input id="pt_title" value="${esc(S.title)}" placeholder="Ví dụ: Ngọn mộc dưới 3 triệu"></label>
        <label class="f"><span>Tài khoản chính</span><select id="pt_acc">${accs.map(a => `<option value="${esc(a.id)}" ${a.id === S.acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <label class="f"><span>Số khung ảnh ghép</span><select id="pt_frames">${[1, 2, 3, 4].map(n => `<option ${n === S.frames ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div style="display:grid;grid-template-columns:minmax(220px,1fr) 2fr;gap:var(--s2)">
        <div><b>1. Chọn món</b><div id="pt_groups">${groupControl()}</div><input type="search" id="pt_find" placeholder="Tìm món còn hàng" value="${esc(S.find)}" style="width:100%;margin:6px 0"><div id="pt_pick" style="max-height:340px;overflow:auto;display:flex;flex-direction:column;gap:4px">${pickList()}</div></div>
        <div><b>2. Chọn ảnh cho từng món</b> <span class="mut">(mặc định ảnh đầu, tick thêm tối đa 4)</span><div id="pt_members" style="max-height:340px;overflow:auto;margin-top:6px"></div></div></div>
      <div><b>3. Ghép ảnh</b> <button type="button" class="btn" data-pt-prev>Xem trước</button> <span class="mut" id="pt_prevmsg" role="status">${frameHint}</span>
        <div id="pt_prev" class="row" style="gap:var(--s1);flex-wrap:wrap;margin-top:6px"></div></div>
      <div><b>4. Caption từng tài khoản</b> <button type="button" class="btn" data-pt-ds>Chèn danh sách {ds}</button> <span class="mut">{ds} = “1. tên · giá mx” theo thứ tự số; {ds chi tiết} dùng giá đăng.</span>
        ${accs.map(a => `<div class="row" style="margin:8px 0 4px;gap:10px"><span>${esc(a.name)}</span><button type="button" class="btn btn-sm" data-pt-random="${esc(a.id)}" aria-haspopup="dialog">Random caption</button></div><div class="f"><div class="cp-wrap"><div class="cp-mirror" aria-hidden="true"></div><textarea aria-label="Caption ${esc(a.name)}" data-pt-cap="${esc(a.id)}" style="min-height:90px;font-family:inherit">${esc(S.caps[a.id] || '')}</textarea></div></div><div data-pt-review></div>`).join('')}</div>
      <div id="pt_fb"></div>
      <div><b>Nhóm đăng</b> <span class="mut">(lịch và giờ do app xếp tự động, chung giới hạn bài/nhóm/ngày)</span><div class="row" style="gap:var(--s1);flex-wrap:wrap;margin-top:6px">${(PO.lists || []).map(l => `<label><input type="checkbox" data-pt-list="${esc(String(l.id))}" ${S.lists.includes(l.id) ? 'checked' : ''}> ${esc(l.name)}</label>`).join('') || '<span class="mut">Chưa có danh sách nhóm.</span>'}</div></div>
      <div class="row" style="justify-content:flex-end;gap:var(--s1)"><span class="mut" id="pt_msg" role="status"></span><button type="button" class="btn pri" data-pt-save>Lưu bài tổng</button></div></form>`;
    drawMembers();
    const frame=fbFrame.init($('#pt_fb'),()=>{
      readForm();
      return {jobId:S.id||undefined,kind:'tong',members:S.members,frames:S.frames,captions:S.caps,acc:S.acc,lists:S.lists,groupMode:'list',ignoredPrices:S.ignored};
    });
    S.frame=frame;
    dlg.onclose=()=>frame.destroy();
    dlg.oninput=e=>{if(!e.target.closest('#pt_fb')&&e.target.id!=='pt_find')frame.edit(e.target.dataset.ptCap||$('#pt_acc').value);};
    dlg.onclick=e=>{if(e.target.closest('[data-pt-rm],[data-pt-mv],[data-pt-ds]'))frame.edit();};
    for(const ta of $$('#pt_dlg [data-pt-cap]')){
      let timer,seq=0;
      const refresh=async()=>{
        const n=++seq, current=S;
        const r=await api('/api/post/preview','POST',{kind:'tong',members:S.members,caption:ta.value,ignoredPrices:S.ignored},true).catch(()=>null);
        if(!r||current!==S||n!==seq||!ta.isConnected)return;
        captionPrices.show(ta,ta.closest('.f').nextElementSibling,r.conversion?.unsure||[],S.members.map((_,i)=>'món '+(i+1)),refresh,t=>S.ignored.push(t),true);
      };
      ta.oninput=()=>{clearTimeout(timer);timer=setTimeout(refresh,300);};
      if(ta.value)refresh();
    }
  }
  function readForm() {
    S.title = $('#pt_title').value; S.acc = $('#pt_acc').value; S.frames = +$('#pt_frames').value || 1;
    for (const t of $$('#pt_dlg [data-pt-cap]')) S.caps[t.dataset.ptCap] = t.value;
    S.lists = $$('#pt_dlg [data-pt-list]').filter(c => c.checked).map(c => isNaN(c.dataset.ptList) ? c.dataset.ptList : Number(c.dataset.ptList));
  }
  function clearPreview() {
    const box = $('#pt_prev');
    if (!box) return;
    S.preview = null;
    box.replaceChildren();
    $('[data-pt-prev]').disabled = false;
    $('#pt_prevmsg').textContent = frameHint;
  }
  async function preview() {
    readForm();
    const members = S.members.map(m => ({ itemId: m.itemId, photos: m.photos }));
    if (!members.length || members.some(m => !m.photos.length)) { $('#pt_prevmsg').textContent = 'Mỗi món cần ít nhất 1 ảnh để xem trước.'; return; }
    const token = S.preview = Symbol();
    const button = $('[data-pt-prev]');
    button.disabled = true;
    $('#pt_prevmsg').textContent = 'Đang ghép…';
    try {
      const r = await api('/api/post/collage/preview', 'POST', { members, frames: S.frames });
      if (S.preview !== token || !$('#pt_dlg').open) return;
      const box = $('#pt_prev');
      box.replaceChildren(...r.frames.map((f, i) => {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.style.cssText = 'background:none;border:none;padding:0;max-width:100%;cursor:zoom-in';
        const img = document.createElement('img');
        img.alt = 'Khung ghép ' + (i + 1);
        img.src = f.image;
        img.style.cssText = 'display:block;width:240px;max-width:100%;height:auto;border-radius:6px';
        toggle.append(img);
        const resize = expanded => {
          toggle.setAttribute('aria-expanded',String(expanded));
          toggle.setAttribute('aria-label',(expanded ? 'Thu nhỏ khung ' : 'Phóng to khung ') + (i + 1));
          toggle.style.cursor = expanded ? 'zoom-out' : 'zoom-in';
          img.style.width = expanded ? 'min(100%,720px)' : '240px';
        };
        resize(false);
        toggle.onclick = () => resize(toggle.getAttribute('aria-expanded') !== 'true');
        return toggle;
      }));
      $('#pt_prevmsg').textContent = `${r.frames.length} khung · Ảnh đăng ${r.width} × ${r.height} px. Bấm ảnh để xem lớn.`;
    } catch (e) {
      if (S.preview === token) $('#pt_prevmsg').textContent = e.message;
    } finally {
      if (S.preview === token) button.disabled = false;
    }
  }
  async function save() {
    readForm();
    const members = S.members.map(m => ({ itemId: m.itemId, photos: m.photos }));
    if (!members.length) { $('#pt_msg').textContent = 'Chọn ít nhất 1 món.'; return; }
    if (members.some(m=>S.blocked.some(b=>b.itemId===m.itemId))) { $('#pt_msg').textContent='Bỏ các món có cảnh báo trước khi lưu.'; return; }
    if (members.some(m => !m.photos.length)) { $('#pt_msg').textContent = 'Mỗi món cần ít nhất 1 ảnh.'; return; }
    const current=S;
    const saveButton=$('[data-pt-save]');
    saveButton.disabled=true;
    $('#pt_msg').textContent = 'Đang ghép và lưu…';
    try {
      const result=await api('/api/post/job', 'POST', {ignoredPrices:S.ignored, id: S.id || undefined, updatedAt:S.updatedAt, kind: 'tong', title: S.title, acc: S.acc, captions: S.caps, lists: S.lists, members, frames: S.frames, timeMode: 'auto', groupMode: 'list', active: true });
      captionMaker.saved(current, result.id, 'tong');
      if(current!==S) return loadPost();
      $('#pt_dlg').close(); flash('Đã lưu bài tổng'+(result.report?.changed?' · Đã đổi '+result.report.changed+' chỗ giá':'')); await loadPost(); list();
    } catch (e) {
      if (current===S) $('#pt_msg').textContent = e.message;
    } finally {
      saveButton.disabled=false;
    }
  }

  document.addEventListener('click', async ev => {
    const t = ev.target.closest('button,input'); if (!t) return;
    const d = t.dataset;
    if (d.ptNew !== undefined) return open(null);
    if (d.ptEdit) return open(PO.jobs.find(j => j.id === +d.ptEdit));
    if (d.ptClose !== undefined) return $('#pt_dlg').close();
    if (d.ptRandom !== undefined) {
      const target = $$('#pt_dlg [data-pt-cap]').find(el => el.dataset.ptCap === d.ptRandom);
      return captionMaker.openBundle(S, d.ptRandom, target);
    }
    if (d.ptGroups!==undefined) {
      t.disabled=true;
      const current=S;
      try {
        const result=await api('/api/post/insights?key=bundle-options&days=0&fresh=1','GET',null,true);
        if (current!==S)return;
        S.groups=result.groups;
        $('#pt_groups').innerHTML=groupControl();
      } catch(e) { t.disabled=false; flash(e.message); }
      return;
    }
    if (d.ptAdd || d.ptAddGroup!==undefined) {
      const ids=d.ptAdd?[d.ptAdd]:remainingGroup();
      if(S.members.length+ids.length>24)return flash('Mỗi bài tổng tối đa 24 món.');
      readForm();
      const current=S, added=ids.map(itemId=>({itemId,photos:[]}));
      S.members.push(...added);
      draw();
      for(const member of added) {
        await loadPhotos(member.itemId);
        if (current!==S || !$('#pt_dlg').open)return;
        if (!S.members.includes(member))continue;
        const info=S.photosOf[member.itemId];
        if (info?.photos?.length && !member.photos.length) member.photos.push(info.dir + '/' + info.photos[0]);
      }
      drawMembers();
      S.frame?.edit();
      return;
    }
    if (d.ptRm !== undefined) {
      S.members.splice(+d.ptRm, 1);
      drawMembers();
      $('#pt_groups').innerHTML=groupControl();
      $('#pt_pick').innerHTML=pickList();
      return;
    }
    if (d.ptMv !== undefined) { const i = +d.ptMv, k = i + +d.d; [S.members[i], S.members[k]] = [S.members[k], S.members[i]]; drawMembers(); return; }
    if (d.ptPhoto !== undefined) { const m = S.members[+d.ptPhoto], rel = t.value; if (t.checked) { if (m.photos.length >= 4) { t.checked = false; return; } m.photos.push(rel); } else m.photos = m.photos.filter(p => p !== rel); drawMembers(); return; }
    if (d.ptPrev !== undefined) return preview();
    if (d.ptSave !== undefined) return save();
    if (d.ptDs !== undefined) { const ta = $$('#pt_dlg [data-pt-cap]')[0]; if (ta) { ta.value += (ta.value && !ta.value.endsWith('\n') ? '\n' : '') + '{ds}'; ta.focus(); } return; }
    if (d.ptOn) { await api('/api/post/job/active', 'POST', { id: +d.ptOn, on: d.v === '1' }); await loadPost(); list(); return; }
    if (d.ptDel) { if (!confirm(t.dataset.confirm)) return; await api('/api/post/job/del', 'POST', { id: +d.ptDel }); await loadPost(); list(); return; }
    if (d.ptRebuild) {
      const job=jobsTong().find(j=>j.id===+d.ptRebuild);
      if(!job)return;
      const sold=job.blockedMembers.filter(m=>m.sold);
      const names=sold.map(m=>'#'+m.n+' '+m.name).join(', ');
      if(!confirm('Bỏ '+names+' khỏi bài tổng, đánh số lại, ghép ảnh lại rồi bật đăng lại?')) return;
      try {
        const r=await api('/api/post/job/rebuild','POST',{id:job.id,sold:sold.map(m=>m.itemId)});
        flash(`Đã ghép lại, còn ${r.left} món`);
      } catch (e) { flash(e.message); }
      await loadPost();
      list();
    }
  });
  document.addEventListener('input', ev => { if (ev.target.id === 'pt_find' && S) { S.find = ev.target.value; $('#pt_pick').innerHTML = pickList(); } });
  document.addEventListener('change', ev => {
    if (ev.target.id==='pt_frames' && S) clearPreview();
    if (ev.target.id==='pt_group' && S) {
      S.group=ev.target.value;
      $('#pt_groups').innerHTML=groupControl();
      $('#pt_pick').innerHTML=pickList();
    }
  });

  window.ptLoad = () => list();
  window.ptEdit = open;
  window.ptList = list;
})();
