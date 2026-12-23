'use strict';
window.pricePanel = (() => {
  const {formatPrice:fmt,priceVnd:parse} = saleInput;
  const labels = {dang:'Giá đăng',up:'Giá up',web:'Giá web'};
  const categories = new Map([
    ['nguyen bo','Cơ nguyên cây'], ['ngon','Ngọn'], ['chuoi','Chuôi'], ['pha','Phá'],
    ['nhay','Nhảy'], ['pha nhay','Phá nhảy'], ['bao','Bao'], ['phu kien','Phụ kiện'], ['khac','Khác']
  ]);
  const keys = row => row.kg ? ['dang','up'] : ['dang','up','web'];
  const time = n => n ? new Date(n).toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit',year:'2-digit'}) : '';
  const snapshot = r => ({dang:r.dang,up:r.up,web:r.web});
  const normalize = v => v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replaceAll('đ','d');
  const status = $('#pr_status'), table = $('#pr_table'), all = $('#pr_saveAll');
  const rows = new Map(), edits = new Map(), saving = new Set(), panels = new Map();
  const tabs = [$('#pr_active'),$('#pr_idle')];
  const priceFilter = $('#pr_filter');
  let bulk = false, loading = 0, posting = true, visible = [];
  const reveal = $('#pr_cost');
  const oldFirst = $('#pr_old');
  let costInfo = new Map(), detailsId = 0;

  function mask() {
    detailsId++;
    costInfo.clear();
    reveal.setAttribute('aria-pressed','false');
    reveal.textContent = 'Xem vốn và lãi';
    oldFirst.checked = false;
    oldFirst.disabled = true;
    oldFirst.parentElement.hidden = true;
    for (const el of table.querySelectorAll('[data-pr-margin]')) el.textContent = '';
  }

  function paintMargin(node, id, price) {
    const el = node.querySelector('[data-pr-margin]');
    if (!el) return;
    const item = costInfo.get(id);
    if (!item) { el.textContent = ''; return; }
    const money = n => n.toLocaleString('vi-VN') + ' ₫';
    const details = [
      item.age == null ? 'Thiếu ngày nhập' : item.age+' ngày',
      item.buyers+' khách hỏi trong 30 ngày',
      item.cost ? (item.kg?'Trả chủ ':'Vốn ') + money(item.cost) : item.kg?'Thiếu tiền trả chủ':'Thiếu vốn'
    ];
    if (price && item.cost) details.push('Lãi dự kiến '+money(price-item.cost));
    el.textContent = details.join(' · ');
  }

  reveal.onclick = async () => {
    if (reveal.getAttribute('aria-pressed')==='true') {
      mask();
      draw();
      return;
    }
    const id = ++detailsId;
    reveal.setAttribute('aria-pressed','true');
    reveal.textContent = 'Che vốn và lãi';
    try {
      const data = await api('/api/stock/margins','GET',null,true);
      if (detailsId !== id) return;
      costInfo = new Map(data.map(row => [row.id,row]));
      oldFirst.disabled = false;
      oldFirst.parentElement.hidden = false;
      draw();
    } catch (error) {
      if (detailsId !== id) return;
      mask();
      flash(error.message);
    }
  };
  oldFirst.onchange = draw;
  window.addEventListener('pagehide',mask);

  function switchTab(i) {
    posting = i===0;
    status.textContent='';
    draw();
    tabs[i].focus({preventScroll:true});
  }
  tabs.forEach((button,i)=>{
    button.onclick=()=>switchTab(i);
    button.onkeydown=e=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      switchTab(e.key==='Home'?0:e.key==='End'?1:1-i);
    };
  });

  // Giá lẻ như 900.500 phải đọc lại được khi người dùng chỉ sửa cột bên cạnh.
  const inputPrice = value => value && value < 1e6 && value % 1000 ? String(value) : fmt(value);
  function model(r) {
    if (!edits.has(r.id)) edits.set(r.id,{id:r.id,kg:r.kg,expected:snapshot(r),values:{
      dang:inputPrice(r.dang),up:inputPrice(r.up),web:inputPrice(r.legacy || r.web)
    },legacy:r.legacy});
    return edits.get(r.id);
  }
  const dirty = edit => edit.legacy || keys(edit).some(k=>edit.values[k].trim()!==inputPrice(edit.expected[k]));
  const draftIds = () => visible.filter(id=>edits.has(id) && dirty(edits.get(id)) && !edits.get(id).conflict);
  function count() {
    const n = draftIds().length;
    for (const [i,button] of tabs.entries()) {
      const unsaved = [...edits.values()].some(s=>rows.get(s.id)?.posting===(i===0) && dirty(s));
      button.classList.toggle('pr-draft',unsaved);
      button.title=unsaved?'Có giá chưa lưu':'';
    }
    all.title='Lưu các dòng đang hiển thị';
    all.disabled = bulk || !n || !!saving.size;
    all.hidden = !bulk && !n;
    all.textContent = bulk ? 'Đang lưu…' : 'Lưu tất cả'+(n ? ' ('+n+')' : '');
  }
  // Đổi giá đăng không kéo theo giá đã đặt riêng. Nhắc lại để khỏi quên, không tự xoá.
  const automatic = {up:['Bằng giá đăng',n=>n],web:['Để tự tính',webPrice]};
  function kept(state,dang) {
    if (!dang || dang===state.expected.dang || state.conflict) return [];
    return keys(state).filter(k=>{
      const own = k==='web' && state.legacy || state.expected[k];
      return k!=='dang' && own && state.values[k].trim()===inputPrice(own) && own!==automatic[k][1](dang);
    });
  }
  const views = id => document.querySelectorAll('[data-pr-row="'+CSS.escape(id)+'"]');
  function update(id,redraw=false) {
    const state = edits.get(id);
    if (!state) return;
    const busy = saving.has(id), dang = parse(state.values.dang);
    for (const node of views(id)) {
      for (const field of node.querySelectorAll('[data-pr-key]')) {
        const k = field.dataset.prKey;
        field.disabled = busy;
        if (field.value !== state.values[k]) field.value = state.values[k];
        field.placeholder = k === 'dang' ? 'Bắt buộc' : !dang ? '' : k === 'up' ? '= '+fmt(dang) : 'Tự tính '+fmt(webPrice(dang));
        field.setAttribute('aria-invalid',String(!!field.value && !parse(field.value)));
      }
      paintMargin(node,id,dang);
      const separate = kept(state,dang), reminder = node.querySelector('[data-pr-kept]');
      if (reminder.dataset.prKept !== separate.join()) {
        reminder.dataset.prKept = separate.join();
        reminder.hidden = !separate.length;
        reminder.innerHTML = separate.map(k=>`<div><span>${labels[k]} vẫn <b>${parse(state.values[k]).toLocaleString('vi-VN')}</b> (đặt riêng)</span>
          <button type="button" class="btn" data-pr-auto="${k}">${automatic[k][0]}</button></div>`).join('');
      }
      for (const el of reminder.querySelectorAll('button')) el.disabled = busy;
      const btn = node.querySelector('[data-pr-save]');
      btn.hidden = !!state.conflict || !busy && !dirty(state);
      btn.disabled = busy;
      btn.textContent = busy ? 'Đang lưu…' : state.failure ? 'Thử lại' : 'Lưu';
      const notice = node.querySelector('[data-pr-notice]');
      notice.classList.toggle('pr-error',!!state.failure);
      notice.textContent = state.message || (state.legacy ? 'Giá web cũ chưa chuyển lên Notion' : '');
      notice.hidden = !notice.textContent;
      if (state.conflict) {
        const {snapshot:other,local} = state.conflict;
        const summary = keys(state).map(k=>labels[k]+' '+(fmt(other[k]) || (k==='web'?'tự tính':'= giá đăng'))).join(' · ');
        notice.innerHTML = `${local?'Giá trong Radar':'Giá trên Notion'} vừa đổi thành <b>${esc(summary)}</b>. Em muốn giữ giá nào?
          <div class="pr-actions"><button type="button" class="btn" data-pr-choice="notion">Giữ giá ${local?'Radar':'Notion'}</button>
          <button type="button" class="btn" data-pr-choice="app">Dùng giá vừa nhập</button></div>`;
      }
    }
    if (!redraw) count();
  }
  function form(r,inline,heading = null) {
    model(r);
    const fields = keys(r).map(k=>`<label class="pr-field"><span>${labels[k]}</span>
      <input type="text" autocomplete="off" maxlength="18" spellcheck="false" aria-label="${labels[k]}${inline?'':' · '+esc(r.name)}" data-pr-key="${k}"></label>`).join('');
    const item = inline ? '' : `<div class="pr-product">${r.cover?`<img alt="" loading="lazy" src="${esc(r.cover)}">`:'<span class="pr-blank" aria-hidden="true"></span>'}
      <div><button class="pr-name" data-price-id="${esc(r.id)}" type="button">${esc(r.name)}</button>
      <small>${esc(r.code)} · ${esc(r.type)}</small>
      <small data-pr-margin></small>
      <button type="button" data-nd-item="${esc(r.id)}" hidden aria-haspopup="dialog"></button></div></div>`;
    return `<div class="pr-row ${inline?'pr-inline':''}" data-pr-row="${esc(r.id)}">
      ${heading ? `<h3 class="pr-category">${esc(categories.get(r.category))}<small>${heading} món</small></h3>` : ''}
      ${item}${fields}${r.kg && !inline?'<span class="mut pr-na">—</span>':''}
      ${inline?'':`<time class="mut" data-pr-time>${time(r.at)}</time>`}
      <div class="pr-submit"><button type="button" class="btn pri" data-pr-save>Lưu</button></div>
      <div class="pr-kept" role="status" data-pr-kept="" hidden></div>
      <div class="pr-msg" role="status" data-pr-notice hidden></div></div>`;
  }
  function history(r,open) {
    return `<details class="pr-log"${open?' open':''}><summary>Lịch sử giá</summary>
      ${r.history.map(c=>`<div><time>${time(c.at)}</time><span>${esc(labels[c.kind]||c.kind.replace(/^phu:/,'Giá '))}</span><b>${fmt(c.oldPrice)||'—'} → ${fmt(c.newPrice)||'—'}</b><span>${c.by==='app'?'Radar':'Notion'}</span></div>`).join('') || '<p>Chưa có thay đổi.</p>'}</details>`;
  }
  async function mount(node,id,onLoad) {
    const active = {id,onLoad}, reading = panels.get(node)?.id===id && !!node.querySelector('.pr-log')?.open;
    for (const el of panels.keys()) if (!el.isConnected) panels.delete(el);
    panels.set(node,active);
    node.hidden = !id;
    node.innerHTML = id ? '<p class="mut">Đang đọc giá…</p>' : '';
    if (!id) return;
    try {
      const row = await api('/api/prices/item?id='+encodeURIComponent(id),'GET',null,true);
      if (panels.get(node)!==active || !node.isConnected) return;
      const previous = edits.get(id);
      if (previous && !dirty(previous) && !saving.has(id)) {
        edits.delete(id);
        if (previous.message && keys(row).every(k=>row[k]===previous.expected[k])) model(row).message=previous.message;
      }
      node.innerHTML = `<div class="pr-section"><h3>Giá</h3>${form(row,true)}${history(row,reading)}</div>`;
      update(id);
      onLoad?.(row);
    } catch (err) {
      if (panels.get(node)!==active) return;
      node.innerHTML = `<p class="mut">${esc(err.message)} <button type="button" class="btn">Thử lại</button></p>`;
      node.querySelector('button').onclick = ()=>mount(node,id,onLoad);
    }
  }
  function fromHome(missing) {
    if (missing) {
      $('#pr_find').value = '';
      $('#pr_type').value = '';
      priceFilter.value = 'missing';
    } else if (priceFilter.value==='missing') priceFilter.value = '';
    if (rows.size) draw({pickTab:true});
    show('warehouse','prices');
    window.scrollTo({top:0,behavior:'instant'});
  }
  function matchesPrice(row) {
    // Số món thiếu giá trên Trang chủ chỉ tính hàng nhà.
    switch (priceFilter.value) {
      case 'missing': return !row.kg && !(row.dang > 0);
      case 'up': return !row.up;
      case 'web': return !row.kg && !row.web;
      default: return true;
    }
  }
  function draw({pickTab=false} = {}) {
    const search = normalize($('#pr_find').value.trim()), type = $('#pr_type').value;
    const matches = [...rows.values()].filter(r=>(!type || r.category===type) &&
      normalize(r.code+' '+r.name).includes(search) && matchesPrice(r));
    if (pickTab && matches.length && !matches.some(r=>r.posting===posting)) posting = !posting;
    for (const [i,button] of tabs.entries()) {
      const selected = posting===(i===0);
      button.setAttribute('aria-selected',String(selected));
      button.tabIndex=selected?0:-1;
      button.querySelector('span').textContent=matches.filter(r=>r.posting===(i===0)).length;
      if (selected) table.setAttribute('aria-labelledby',button.id);
    }
    let shown = matches.filter(r=>r.posting===posting);
    const headings = new Map();
    if (!oldFirst.checked) {
      const groups = new Map([...categories.keys()].map(key=>[key,[]]));
      for (const item of shown) groups.get(item.category).push(item);
      shown = [];
      for (const items of groups.values()) {
        if (!items.length) continue;
        headings.set(items[0].id,items.length);
        shown.push(...items);
      }
    }
    if (oldFirst.checked) shown.sort((a,b) => (costInfo.get(b.id)?.age ?? -1) - (costInfo.get(a.id)?.age ?? -1));
    visible = shown.map(r=>r.id);
    const empty = search || type || priceFilter.value ? 'Không có món khớp bộ lọc trong tab này.' :
      posting ? 'Chưa có món nào bật đăng.' : 'Tất cả món đều đang bật đăng.';
    if (!shown.length) table.innerHTML = '<p class="mut">'+empty+'</p>';
    else {
      if (!table.querySelector('.pr-head')) table.innerHTML = `<div class="pr-row pr-head" aria-hidden="true"><span>Món</span><span>Giá đăng</span>
        <span>Giá up</span><span>Giá web</span><span>Đổi gần nhất</span></div><div style="display:contents"></div>`;
      syncRows(table.lastElementChild,shown,r=>r.id,
        r=>JSON.stringify([r.name,!!r.cover,r.code,r.type,r.kg,r.category,headings.get(r.id)]),
        r=>form(r,false,headings.get(r.id)),'prRow');
      for (const node of table.lastElementChild.children) {
        const id=node.dataset.prRow, r=rows.get(id);
        model(r);
        window.needPanel?.count(node,id);
        const img=node.querySelector('img');
        if (img && img.getAttribute('src')!==r.cover) img.src=r.cover;
        const label=node.querySelector('time'), value=time(r.at);
        if (label.textContent!==value) label.textContent=value;
        update(id,true);
      }
    }
    count();
  }
  async function open() {
    window.needPanel?.refreshCounts();
    const seq = ++loading;
    status.textContent='Đang cập nhật…';
    try {
      const data = await api('/api/prices','GET',null,true);
      if (loading!==seq) return;
      const pickTab = !rows.size || priceFilter.value==='missing';
      rows.clear();
      for (const r of data) {
        if (!categories.has(r.category)) r.category='khac';
        rows.set(r.id,r);
        if (edits.has(r.id) && !dirty(edits.get(r.id)) && !saving.has(r.id)) edits.delete(r.id);
      }
      const types = $('#pr_type'), old = types.value;
      types.innerHTML='<option value="">Tất cả loại</option>';
      const present = new Set(data.map(r=>r.category));
      for (const [key,label] of categories) if (present.has(key)) types.add(new Option(label,key));
      types.value = [...types.options].some(o=>o.value===old) ? old : '';
      status.textContent='';
      draw({pickTab});
    } catch (err) {
      if (loading!==seq) return;
      status.innerHTML=esc(err.message)+' <button class="btn" type="button">Thử lại</button>';
      status.querySelector('button').onclick=open;
    }
  }
  async function save(id,choice) {
    const s = edits.get(id);
    if (!s || saving.has(id) || !dirty(s) || s.conflict && !choice) return false;
    const prices = {};
    for (const k of keys(s)) {
      prices[k] = parse(s.values[k]);
      if (!prices[k] && (k==='dang'||s.values[k].trim())) {
        s.message = 'Kiểm tra '+labels[k].toLowerCase()+'. Ví dụ 7m5 hoặc 900k.';
        update(id);
        return false;
      }
    }
    const conflict = s.conflict;
    const resolve = conflict && !conflict.local ? {...conflict,choice} : undefined;
    if (conflict?.local) s.expected = conflict.snapshot;
    s.conflict=null;
    s.message='';
    saving.add(id); update(id);
    try {
      const keep = conflict?.local && choice==='notion' && await api('/api/prices/item?id='+encodeURIComponent(id),'GET',null,true);
      const result = keep ? {dang:keep.dang,up:keep.up,web:keep.web,at:keep.history[0]?.at || 0,message:'Đã giữ giá Radar'} :
        await api('/api/prices','POST',{id,prices,expected:s.expected,resolve},true);
      ++loading; // Không cho lần tải cũ ghi đè giá vừa lưu.
      if (status.textContent==='Đang cập nhật…') status.textContent='';
      const row = {...rows.get(id),...result,id,kg:s.kg,legacy:null};
      if (rows.has(id)) rows.set(id,row);
      edits.delete(id);
      model(row).message=result.message;
      for (const el of views(id)) {
        const when = el.querySelector('time');
        if (when) when.textContent=time(row.at);
      }
      for (const [node,panel] of [...panels]) {
        if (!node.isConnected) panels.delete(node);
        else if (panel.id===id) void mount(node,id,panel.onLoad);
      }
      if (PO && !row.kg) {
        const it=PO.items.find(r=>r.id===id);
        if (it) it.price=row.dang;
        const option=[...$('#pe_item').options].find(o=>o.value===id);
        if (it && option) option.textContent=it.name+' · '+fmt(row.dang);
      }
      window.dispatchEvent(new CustomEvent('pricesaved',{detail:row}));
      if (!bulk && priceFilter.value==='missing' && visible.includes(id) && !matchesPrice(row)) {
        status.textContent = row.name + ' · ' + (result.message || 'Đã lưu giá');
        draw({pickTab:true});
      }
      if (typeof tab!=='undefined' && tab==='post' && poSub==='wait') { pwLoad(); window.pwKgReload?.(); }
      return true;
    } catch (err) {
      s.failure=true;
      s.message=err.message;
      s.conflict=err.conflict;
      return false;
    } finally {saving.delete(id);update(id);}
  }
  function setValue(id,key,value) {
    const state=edits.get(id);
    state.values[key]=value;
    state.failure=false; state.message=''; state.conflict=null;
    update(id);
  }
  document.addEventListener('input',e=>{
    const field=e.target.closest('[data-pr-key]');
    if (!field) return;
    setValue(field.closest('[data-pr-row]').dataset.prRow,field.dataset.prKey,field.value);
  });
  document.addEventListener('click',e=>{
    const name=e.target.closest('[data-price-id]');
    if (name) {
      const id=name.dataset.priceId;
      if (window.itemPanel && name.closest('#pr_table')) return void itemPanel.open(id,'gia');
      $('#pr_title').textContent=rows.get(id)?.name || name.textContent;
      mount($('#pr_item'),id);
      $('#pr_dialog').showModal();
      return;
    }
    const auto=e.target.closest('[data-pr-auto]');
    if (auto) {
      const node=auto.closest('[data-pr-row]'), key=auto.dataset.prAuto;
      setValue(node.dataset.prRow,key,'');
      node.querySelector('[data-pr-key="'+key+'"]').focus({preventScroll:true});
      return;
    }
    const btn=e.target.closest('[data-pr-save],[data-pr-choice]');
    if (btn) save(btn.closest('[data-pr-row]').dataset.prRow,btn.dataset.prChoice);
  });
  $('#pr_close').onclick=()=>$('#pr_dialog').close();
  $('#pr_dialog').onclose=()=>mount($('#pr_item'),'');
  $('#pr_find').oninput=draw;
  priceFilter.onchange=()=>draw({pickTab:true});
  $('#pr_type').onchange=draw;
  all.onclick=async ()=>{
    const ids=draftIds();
    bulk=true;count();
    let n=0, processed=0;
    try {
      for (const id of ids) {
        status.textContent='Đang lưu '+(++processed)+' / '+ids.length;
        if (await save(id)) n++;
      }
      const left = [...edits.values()].filter(s=>rows.has(s.id) && !visible.includes(s.id) && dirty(s));
      const other = left.filter(s=>rows.get(s.id).posting!==posting).length;
      status.textContent=['Đã lưu '+n+' / '+ids.length+' món.',
        n<ids.length && 'Kiểm tra các dòng chưa lưu.',
        other && 'Còn '+other+' món chưa lưu ở tab '+(posting?'Chưa đăng':'Đang đăng')+'.',
        left.length>other && 'Còn '+(left.length-other)+' món chưa lưu đang bị bộ lọc che.'
      ].filter(Boolean).join(' ');
      flash(status.textContent,5000,n<ids.length);
    } finally {
      bulk=false;
      if (priceFilter.value==='missing') draw({pickTab:true});
      else count();
    }
  };
  return {open,mount,mask,fromHome};
})();
