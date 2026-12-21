/* v5.10.0 – Đăng bài → 🧩 Bài tổng: nhiều món một bài, ảnh ghép giữ tỉ lệ, {ds} = danh sách đánh số.
   Long tự chọn món; app không tự gộp. Bài lẻ vẫn ở "Bài đăng". */
(() => {
  let S = null;   // trạng thái hộp thoại
  const accName = id => (PO.settings.accs.find(a => a.id === id) || {}).name || id || '—';
  const jobsTong = () => (PO?.jobs || []).filter(j => j.kind === 'tong');

  function list() {
    const rows = jobsTong(), box = $('#pt_list'); if (!box) return;
    const mix = PO.mixInfo;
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
  function refreshPick() {
    $('#pt_groups').innerHTML=groupControl();
    $('#pt_pick').innerHTML=pickList();
  }

  function source() {
    return {
      jobId:S.id||undefined, kind:'tong', title:$('#pt_title').value, acc:$('#pt_acc').value,
      frames:Number($('#pt_frames').value), size:$('#pt_size').value, mode:$('#pt_mode').value,
      limit:Number($('#pt_limit').value), lineTemplate:S.lineTemplate,
      members:S.members, captions:Object.fromEntries($$('#pt_dlg [data-pt-cap]').map(t=>[t.dataset.ptCap,t.value])),
      lists:$$('#pt_dlg [data-pt-list]:checked').map(t=>isNaN(t.value)?t.value:Number(t.value)),
      groupMode:'list', ignoredPrices:S.ignored
    };
  }

  function accountFields(a,job) {
    return `<div class="pt-head"><b>${esc(a.name)}</b>
        <button type="button" class="btn btn-sm" data-pt-random="${esc(a.id)}" aria-haspopup="dialog">Random caption</button>
        <button type="button" class="btn btn-sm" data-pt-ds="${esc(a.id)}">Chèn {ds}</button></div>
      <div class="f"><div class="cp-wrap"><div class="cp-mirror" aria-hidden="true"></div>
        <textarea aria-label="Caption ${esc(a.name)}" data-pt-cap="${esc(a.id)}">${esc(job?.captions?.[a.id])}</textarea>
      </div></div><div data-pt-review></div>`;
  }
  function form(job) {
    const config=job?.collage||{},accs=PO.settings.accs;
    const selected=(value,target)=>value===target?'selected':'';
    const preset=tongCaption.presets.findIndex(([,value])=>value===S.lineTemplate);
    return `<form id="pt_form">
      <div class="pt-head"><h3>${job?'Sửa bài tổng':'Tạo bài tổng'}</h3>
        <button type="button" class="btn" data-pt-close>Đóng</button></div>
      <div class="pt-options">
        <label class="f"><span>Tên bài</span><input id="pt_title" value="${esc(job?.title)}" placeholder="Ví dụ ngọn mộc dưới 3 triệu"></label>
        <label class="f"><span>Tài khoản chính</span><select id="pt_acc">
          ${accs.map(a=>`<option value="${esc(a.id)}" ${selected(a.id,job?.acc)}>${esc(a.name)}</option>`).join('')}</select></label>
        <label class="f"><span>Chế độ ảnh</span><select id="pt_mode"><option value="khung">Khung ghép</option>
          <option value="muc-luc" ${selected(config.mode,'muc-luc')}>Mục lục + chi tiết</option></select></label>
        <label class="f"><span>Tỉ lệ</span><select id="pt_size"><option value="4x5">4:5</option>
          <option value="vuong" ${selected(config.size,'vuong')}>Vuông</option></select></label>
        <label class="f"><span>Số khung</span><select id="pt_frames">
          ${[1,2,3,4].map(n=>`<option ${selected(n,config.frames)}>${n}</option>`).join('')}</select></label>
        <label class="f"><span>Tối đa cả bìa</span><input id="pt_limit" type="number" min="2" max="30" value="${esc(config.limit??12)}"></label>
      </div>
      <div class="pt-grid">
        <section class="pt-pick"><div class="pt-head"><h4>Món còn hàng</h4><b id="pt_count"></b></div>
          <div id="pt_groups">${groupControl()}</div><input type="search" id="pt_find" placeholder="Tìm tên món" aria-label="Tìm món còn hàng">
          <div id="pt_pick">${pickList()}</div></section>
        <section class="pt-selected"><h4>Ảnh và chi tiết từng món</h4>
          <small class="mut">Kéo tên để đổi thứ tự. Chọn 1–4 ảnh, kéo ảnh lên ảnh khác để đặt làm bìa.</small>
          <div id="pt_members"></div><p id="pt_empty" class="mut">Chọn món để bắt đầu.</p></section>
        <section class="pt-result">
          <div class="pt-head"><h4>Xem trước</h4><select id="pt_index" aria-label="Ảnh xem trước"></select>
            <button type="button" class="btn btn-sm" data-pt-prev>Xem bản đăng thật</button></div>
          <div id="pt_prev"></div>
          <div id="pt_prevmsg" class="mut" role="status"></div><div id="pt_density"></div>
          <div class="pt-head"><h4>Mẫu dòng {ds}</h4><select id="pt_preset" aria-label="Mẫu dòng">
            ${tongCaption.presets.map(([name],i)=>`<option value="${i}" ${selected(i,preset)}>${esc(name)}</option>`).join('')}
            <option value="-1" ${selected(-1,preset)}>Tự viết</option></select></div>
          <textarea id="pt_line" maxlength="400" aria-label="Nội dung mẫu dòng">${esc(S.lineTemplate)}</textarea>
          <small class="mut">{ds chi tiết} dùng giá đầy đủ. Ô trống tự ẩn cùng dấu phân cách.</small>
          <div id="pt_error" class="warnline"></div>
          ${accs.map(a=>accountFields(a,job)).join('')}
          <h4>Nhóm đăng</h4><div id="pt_lists">${(PO.lists||[]).map(l=>`<label><input type="checkbox" data-pt-list="${esc(l.id)}"
            value="${esc(l.id)}" ${job?.lists?.includes(l.id)?'checked':''}> ${esc(l.name)}</label>`).join('')||'Chưa có danh sách nhóm.'}</div>
          <div id="pt_fb"></div>
        </section>
      </div>
      <div class="pt-actions"><progress id="pt_progress" hidden></progress><span class="mut" id="pt_msg" role="status"></span>
        <button type="button" class="btn pri" data-pt-save>Lưu bài tổng</button></div>
    </form>`;
  }

  function reviews(state,ta) {
    let timer,seq=0;
    async function refresh() {
      const token=++seq;
      if (state!==S || !ta.isConnected) return;
      const r=await api('/api/post/preview','POST',{kind:'tong',members:S.members,lineTemplate:S.lineTemplate,
        caption:ta.value,ignoredPrices:S.ignored},true).catch(()=>null);
      if (!r || state!==S || token!==seq || !ta.isConnected) return;
      captionPrices.show(ta,ta.closest('.f').nextElementSibling,r.conversion?.unsure||[],
        S.members.map((_,i)=>'món '+(i+1)),refresh,t=>S.ignored.push(t),true);
    }
    ta.oninput=()=>{
      const start=performance.now();
      seq++;
      clearTimeout(timer);
      timer=setTimeout(refresh,250);
      state.frame.edit(ta.dataset.ptCap);
      requestAnimationFrame(()=>window.tongTiming?.('caption',start));
    };
    if (ta.value) refresh();
  }

  function open(job) {
    S?.destroy();
    const state=S={
      id:job?.id,updatedAt:job?.updatedAt,active:job?!!job.active:true,opened:performance.now(),
      members:(job?.members||[]).map(m=>({...m,photos:[...m.photos]})),
      blocked:job?.blockedMembers||[],ignored:[...(job?.ignoredPrices||[])],lineTemplate:job?.collage?.lineTemplate||tongCaption.standard,
      group:'',groups:null,find:'',photos:new Map(),awaiting:0
    };
    let dlg=$('#pt_dlg');
    if (!dlg) {
      dlg=document.createElement('dialog');
      dlg.id='pt_dlg';
      document.body.append(dlg);
    }
    dlg.innerHTML=form(job);
    $('#pt_form').onsubmit=e=>e.preventDefault();
    dlg.showModal();
    state.frame=fbFrame.init($('#pt_fb'),()=>({...source(),textOnly:true}));
    state.preview=tongPreview.create(state,source);
    state.cards=tongCards.create(state,()=>{
      refreshPick();
      state.preview.update();
      state.frame.edit();
    });
    let timer;
    state.destroy=()=>{
      clearTimeout(timer);
      state.preview.destroy();
      state.frame.destroy();
      state.photos.clear();
    };
    dlg.onclose=()=>{
      if (dlg.open || S!==state) return;
      state.destroy();
      dlg.replaceChildren();
      S=null;
    };
    $('#pt_find').oninput=e=>{
      state.find=e.target.value;
      clearTimeout(timer);
      timer=setTimeout(()=>{$('#pt_pick').innerHTML=pickList();},120);
    };
    $('#pt_groups').onchange=e=>{state.group=e.target.value;refreshPick();};
    $('#pt_acc').onchange=e=>state.frame.edit(e.target.value);
    $('#pt_lists').onchange=()=>state.frame.edit();
    $('#pt_preset').onchange=e=>{
      const line=$('#pt_line');
      if (+e.target.value<0) return line.focus();
      line.value=tongCaption.presets[+e.target.value][1];
      line.dispatchEvent(new Event('input'));
    };
    $('#pt_line').oninput=e=>{
      S.lineTemplate=e.target.value;
      $('#pt_preset').value=String(tongCaption.presets.findIndex(([,v])=>v===S.lineTemplate));
      $('#pt_error').textContent=tongCaption.check(S.lineTemplate);
      S.cards.renumber();
      S.frame.edit();
    };
    const update=()=>{
      const catalog=$('#pt_mode').value==='muc-luc';
      $('#pt_frames').parentElement.hidden=catalog;
      $('#pt_limit').parentElement.hidden=!catalog;
      state.preview.update();
    };
    for (const key of ['mode','size','frames','limit']) $('#pt_'+key).onchange=update;
    state.cards.append(state.members);
    update();
    for (const ta of $$('#pt_dlg [data-pt-cap]')) reviews(state,ta);
  }

  async function save() {
    const draft=source(), state=S;
    if (state.saving) return;
    const message=$('#pt_msg');
    if (!draft.members.length) {message.textContent='Chọn ít nhất 1 món.';return;}
    if (draft.members.some(m=>S.blocked.some(b=>b.itemId===m.itemId))) {message.textContent='Bỏ món có cảnh báo trước khi lưu.';return;}
    if (draft.members.some(m=>!m.photos.length)) {message.textContent='Mỗi món cần ít nhất 1 ảnh.';return;}
    const error=tongCaption.check(draft.lineTemplate);
    if (error) {message.textContent=error;return;}
    const start=performance.now(), progress=$('#pt_progress'), progressKey=crypto.randomUUID();
    const controls=$$('#pt_form .pt-grid,#pt_form .pt-options,#pt_form [data-pt-save]');
    state.saving=true;
    for (const control of controls) control.inert=true;
    progress.hidden=false;
    message.textContent='Đang ghép và lưu…';
    const timer=setInterval(async()=>{
      const r=await api('/api/post/collage/progress?key='+progressKey,'GET',null,true).catch(()=>null);
      if (state.saving && r?.total) {
        progress.max=r.total;
        progress.value=r.done;
        message.textContent='Đã ghép '+r.done+' / '+r.total+' ảnh';
      }
    },400);
    try {
      const result=await api('/api/post/job','POST',{...draft,progressKey,id:state.id,updatedAt:state.updatedAt,
        active:state.active,timeMode:'auto'});
      captionMaker.saved(state,result.id,'tong');
      if (state===S) $('#pt_dlg').close();
      flash('Đã lưu bài tổng'+(result.report?.changed?' · Đã đổi '+result.report.changed+' chỗ giá':''));
      await loadPost();
      list();
    } catch(e) {
      if (state===S) message.textContent=e.message;
      else flash(e.message);
    }
    finally {
      clearInterval(timer);
      progress.hidden=true;
      progress.removeAttribute('value');
      state.saving=false;
      for (const control of controls) control.inert=false;
      window.tongTiming?.('save',start);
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
      if (S.members.length+ids.length>24) return flash('Mỗi bài tổng tối đa 24 món.');
      const added=ids.map(itemId=>({itemId,photos:[]}));
      S.members.push(...added);
      S.cards.append(added,true);
      refreshPick();
      S.frame.edit();
      S.preview.update();
      return;
    }
    if (d.ptSave!==undefined) return save();
    if (d.ptDs!==undefined) {
      const ta=$$('#pt_dlg [data-pt-cap]').find(t=>t.dataset.ptCap===d.ptDs);
      ta.value+=(ta.value && !ta.value.endsWith('\n')?'\n':'')+'{ds}';
      ta.dispatchEvent(new Event('input',{bubbles:true}));
      ta.focus();
      return;
    }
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
  window.ptLoad = () => list();
  window.ptEdit = open;
  window.ptList = list;
})();
