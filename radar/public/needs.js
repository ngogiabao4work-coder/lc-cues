'use strict';

window.needPanel=(()=>{
  const box=document.createElement('dialog');
  box.id='ndDialog';
  box.setAttribute('aria-labelledby','ndTitle');
  document.body.appendChild(box);
  const q=s=>box.querySelector(s);
  const call=(action,data={})=>api('/api/needs','POST',{action,...data},true);
  const statuses={new:'Chưa liên hệ',sent:'Đã nhắn',waiting:'Chờ hàng',won:'Đã mua',lost:'Hết nhu cầu'};
  const levels={A:'Rất phù hợp',B:'Có thể phù hợp',C:'Tham khảo'};
  const views={pinned:'Em đã ghi nhớ',active:'Mọi khách cần mua 30 ngày',due:'Đến hạn liên hệ',newStock:'Khớp hàng mới',drop:'Khớp giá giảm',
    ...statuses,...levels,all:'Tất cả'};
  const sources=['Facebook','Messenger','Zalo','Cửa hàng','Khác'];
  const when=t=>new Date(t).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const date=t=>new Date(t).toLocaleDateString('vi-VN');
  const currency=n=>n?Number(n).toLocaleString('vi-VN')+' ₫':'Chưa có giá';
  const budget=r=>r.min&&r.max?currency(r.min)+' – '+currency(r.max):r.max?'Tối đa '+currency(r.max):r.min?'Từ '+currency(r.min):'Chưa rõ ngân sách';
  const opts=(map,selected)=>Object.entries(map).map(([k,label])=>`<option value="${esc(k)}" ${k===selected?'selected':''}>${esc(label)}</option>`).join('');
  const button=(a,label,icon='',extra='')=>`<button type="button" class="btn" data-nd="${a}" ${extra}>${icon?svgIco(icon):''}${esc(label)}</button>`;
  const link=(url,label)=>url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(label)}${svgIco('external-link')}</a>`:'';
  let filter,term,item,offset,seq=0,timer,changed=false,saving=false,dirty=false,editing=null,counts={},countSeq=0;
  function header(title,actions='') {
    box.innerHTML=`<div class="nd-head"><h2 id="ndTitle">${esc(title)}</h2>${actions}
      <button type="button" class="ic" aria-label="Đóng" data-nd="close">${svgIco('x')}</button></div>
      <div id="ndError" role="alert" hidden></div><div id="ndBody"></div>`;
    if(box.open)return;
    box.showModal();
    moved.disconnect();
    const screen=document.querySelector('main > section.on');
    if(screen)moved.observe(screen,{attributes:true,attributeFilter:['class']});
  }
  // Hồ sơ món mở từ đây có thể đưa em sang màn khác. Đổi màn thì đóng bảng này theo.
  const moved=new MutationObserver(([m])=>{if(box.open&&!m.target.classList.contains('on'))dismiss();});
  function error(e) {
    const el=q('#ndError');
    if(el){el.textContent=e.message||'Chưa đọc được dữ liệu. Vui lòng thử lại.';el.hidden=false;}
  }
  function productTitle(r) {
    const name=[r.brand,r.model,r.type].filter(Boolean).join(' · ');
    return name||r.note||r.text?.slice(0,100)||'Chưa xác định mẫu';
  }
  function matchLine(m) {
    return `<div class="nd-fit"><span class="nd-rank nd-${m.level}">${levels[m.level]}</span>
      <span><button type="button" class="nd-item" data-nd="item" data-item="${esc(m.id)}" title="Mở hồ sơ món">${esc(m.name)}</button>${m.id.startsWith('kg:')?' · Ký gửi':''} · ${currency(m.price)}</span>
      ${m.reason?`<strong>${m.reason==='new'?'Hàng mới':'Vừa giảm giá'}</strong>${button('seen','Đã xem','check','data-item="'+esc(m.id)+'"')}`:''}</div>`;
  }
  function row(r) {
    const closed=['won','lost'].includes(r.status), due=r.nextAt && r.nextAt<=Date.now();
    const info=[r.source,r.region,date(r.at),r.count>1?r.count+' bài':''].filter(Boolean).join(' · ');
    return `<article class="nd-entry" data-id="${esc(r.id)}" data-rev="${r.rev}" data-post="${esc(r.postId||'')}">
      <div class="nd-line"><div class="nd-person">${r.pinned?`<span class="nd-star" title="Em đã ghi nhớ" aria-label="Em đã ghi nhớ">${svgIco('star')}</span>`:''}
        <b>${esc(r.name)}</b><span>${esc(info)}</span></div><span class="nd-state">${statuses[r.status]}</span></div>
      <div class="nd-interest">${esc(productTitle(r))}<b>${budget(r)}</b></div>
      ${r.text?`<details class="nd-excerpt"><summary>Nội dung gốc</summary><p>${esc(r.text)}</p></details>`:''}
      ${r.note && r.note!==productTitle(r)?`<p>${esc(r.note)}</p>`:''}
      <div class="nd-line nd-meta">
        ${link(r.url,'Bài gốc')}${link(r.contactUrl,'Liên hệ')}${r.contact&&!r.contactUrl?`<span>${esc(r.contact)}</span>`:''}
        ${r.lastContact?`<span>Đã nhắn ${when(r.lastContact)}</span>`:''}
        ${r.nextAt?`<strong class="${due?'nd-due':''}">${due?'Đến hạn':'Nhắc'} ${when(r.nextAt)}</strong>`:''}
      </div>
      ${r.items.slice(0,2).map(matchLine).join('')}
      ${r.items.length>2?`<details><summary>Thêm ${r.items.length-2} món</summary>${r.items.slice(2).map(matchLine).join('')}</details>`:''}
      <div class="nd-line nd-actions">
        ${button('edit',r.pinned?'Chỉnh sửa':'Ghi nhớ','pencil')}
        ${closed?'':button('sent','Đã nhắn','check')+button('remind','Hẹn lại','clock')}
        <label>Trạng thái <select data-state aria-label="Trạng thái của ${esc(r.name)}">${opts(statuses,r.status)}</select></label>
      </div></article>`;
  }
  function waiting() {return '<p class="nd-empty" role="status">Đang đối chiếu nhu cầu với kho…</p>';}
  async function load() {
    clearTimeout(timer);
    const id=++seq;
    q('#ndError').hidden=true;
    const area=q('#ndResults');
    if(!area)return;
    try {
      const d=await call('list',{item,filter,q:term,offset});
      if(seq!==id||!box.open)return;
      if(!d.rows.length&&offset){offset=0;return load();}
      q('#ndTitle').textContent=item?(d.itemName||'Món không còn bán'):'Đã ghi nhớ';
      q('#ndTotal').textContent=d.total+' nhu cầu';
      area.innerHTML=d.rows.length?d.rows.map(row).join(''):`<div class="nd-empty">
        <b>${filter==='pinned'&&!term&&!item?'Chưa ghi nhớ khách nào':'Không có nhu cầu phù hợp'}</b>
        <p>${item?'Xem lại giá và thông tin sản phẩm.':term?'Thử từ khóa khác hoặc đổi bộ lọc.':filter==='pinned'?'Ở Radar bấm Thêm rồi Ghi nhớ khách, hoặc bấm Thêm khách ở trên.':'Radar tự lưu bài tìm mua hợp lệ trong 30 ngày. Em cũng có thể thêm khách trực tiếp.'}</p></div>`;
      q('#ndPrev').disabled=!offset;
      q('#ndNext').disabled=offset+20>=d.total;
      q('#ndPage').hidden=d.total<=20;
      q('#ndRange').textContent=`${offset+1}–${offset+d.rows.length} / ${d.total}`;
      area.scrollTop=0;
    } catch(e) {
      if(id===seq && box.open){error(e);area.innerHTML=button('retry','Thử lại','refresh-cw');}
    }
  }
  function list() {
    dirty=false;editing=null;
    header('Đã ghi nhớ',button('hunt','Săn hàng','search')+button('stats','Thống kê','chart-column')+button('add','Thêm khách','plus'));
    q('#ndBody').innerHTML=`<div class="nd-controls">
      <input type="search" id="ndQuery" value="${esc(term)}" placeholder="Tìm khách, hãng, model…" aria-label="Tìm nhu cầu">
      <select id="ndFilter" aria-label="Lọc nhu cầu">${opts(views,filter)}</select>
      <span id="ndTotal" role="status"></span></div>
      <div id="ndResults">${waiting()}</div>
      <div id="ndPage" class="nd-line" hidden><button class="btn" id="ndPrev" data-nd="prev">Trước</button><span id="ndRange"></span>
        <button class="btn" id="ndNext" data-nd="next">Sau</button></div>`;
    void load();
  }
  function open(view='active',product='') {
    filter=view;item=product;term='';offset=0;changed=false;
    list();
  }
  async function stats() {
    clearTimeout(timer);
    const id=++seq;
    header('Nhu cầu chưa được đáp ứng',button('back','Quay lại','chevron-left'));
    q('#ndBody').innerHTML=waiting();
    try{
      const rows=await call('stats');
      if(id!==seq || !box.open)return;
      q('#ndBody').innerHTML=`<div class="nd-scroll"><p>Khách còn tìm trong 30 ngày qua và các nhu cầu quan trọng còn hiệu lực. Chỉ tính món rất phù hợp. Thiếu ngân sách cũng có thể khiến khách chưa có kết quả.</p>
        <table><thead><tr><th>Nhu cầu</th><th>Khách tìm</th><th>Chưa khớp</th><th>Món khớp</th></tr></thead>
        <tbody>${rows.map(g=>`<tr><td>${esc(g.label)}</td><td>${g.count}</td><td>${g.unmet}</td><td>${g.stock}</td></tr>`).join('')}</tbody></table>
        ${rows.length?'<p>Tối đa 50 nhu cầu theo số khách chưa khớp.</p>':'<p>Chưa có nhu cầu đủ thông tin.</p>'}</div>`;
    }catch(e){if(id===seq)error(e);}
  }
  async function edit(query={},focus='') {
    clearTimeout(timer);
    const id=++seq;
    dirty=false;
    header(query.id||query.postId?'Ghi nhớ nhu cầu':'Thêm khách',button('back','Quay lại','chevron-left'));
    q('#ndBody').innerHTML=waiting();
    let r;
    try {r=query.id||query.postId?await call('get',query):{name:'',source:'Cửa hàng',status:'new'};}
    catch(e){if(id===seq)error(e);return;}
    if(id!==seq||!box.open)return;
    editing=r;
    const field=(k,label,hint='',n=80)=>`<label>${label}<input name="${k}" maxlength="${n}" placeholder="${esc(hint)}"
      ${k==='name'?'required':''} value="${esc(['min','max'].includes(k)?r[k]?Number(r[k]).toLocaleString('vi-VN'):'':r[k]||'')}"></label>`;
    const remind={'0':'Không hẹn','1':'Sau 1 ngày','3':'Sau 3 ngày','7':'Sau 7 ngày'};
    q('#ndBody').innerHTML=`<form id="ndForm" autocomplete="off"><div class="nd-scroll">
      ${r.text?`<div class="nd-original">${esc(r.text)} ${link(r.url,'Bài gốc')}</div>`:''}
      <div class="nd-fields">
        ${field('name','Tên khách','Tên hoặc biệt danh',120)}
        <label>Nguồn<select name="source">${opts(Object.fromEntries(sources.map(s=>[s,s])),r.source)}</select></label>
        ${field('contact','Liên hệ','Số điện thoại hoặc đường dẫn',500)}${field('region','Khu vực','Tỉnh, thành phố')}
        ${field('brand','Hãng','Mezz')}${field('model','Model','EC9')}
        ${field('type','Loại sản phẩm','Ngọn carbon, chuôi, bao…')}
        <label>Trạng thái<select name="status">${opts(statuses,r.status)}</select></label>
        ${field('min','Ngân sách từ','Ví dụ 8tr')}${field('max','Đến','Ví dụ 10tr')}
        <label class="nd-wide">Ghi chú<textarea name="note" maxlength="800" rows="2" placeholder="Màu sắc, tình trạng, yêu cầu khác…">${esc(r.note||'')}</textarea></label>
        <label>Nhắc liên hệ<select name="remind">${r.nextAt?`<option value="" selected>Giữ hẹn ${when(r.nextAt)}</option>`:''}${opts(remind,r.nextAt?'':'0')}</select></label>
        <label>Giữ nhu cầu<select name="forever"><option value="no">90 ngày từ khi lưu</option><option value="yes" ${r.untilAt===0?'selected':''}>Đến khi xóa</option></select></label>
      </div>
      ${r.history?.length?`<details><summary>Lịch sử liên hệ · ${r.history.length}</summary>${r.history.map(t=>`<p>Đánh dấu đã nhắn · ${when(t)}</p>`).join('')}</details>`:''}
      <p class="nd-hint">Lưu trên máy này và ưu tiên trong danh sách. Radar chỉ nhắc, em chủ động liên hệ.</p></div>
      <div class="nd-line nd-bottom">${r.id?button('remove','Xóa','trash-2'):''}<button class="btn pri" type="submit">Lưu nhu cầu</button></div></form>`;
    const form=q('#ndForm');
    form.elements[focus||'name'].focus({preventScroll:true});
  }

  function leave() {
    return !saving && (!dirty||confirm('Bỏ thay đổi chưa lưu của nhu cầu này?'));
  }
  function dismiss() {
    if(!leave())return;
    clearTimeout(timer);++seq;box.close();
    box.replaceChildren();dirty=false;editing=null;
    if(changed)window.dispatchEvent(new Event('needschanged'));
  }
  async function mutate(action,values,finish=false,post='') {
    if(saving)return;
    saving=true;
    box.setAttribute('aria-busy','true');
    const content=q('#ndBody');
    content.inert=true;
    try {
      await call(action,values);
      changed=true;
      // Đã nhắn ở đây thì bài đó ở Radar cũng là đã nhắn.
      if(post && (values.contacted||values.status==='sent'))await api('/api/posts/status','POST',{ids:[post],status:'xong'},true);
      dirty=false;saving=false;
      if(finish) {
        dismiss();
        flash(values.remove?'Đã xóa nhu cầu.':'Đã lưu nhu cầu trên máy.');
      } else {
        const area=q('#ndResults'),scroll=area.scrollTop;
        await load();
        area.scrollTop=scroll;
      }
    }catch(e){
      const state=values.id && q('[data-id="'+CSS.escape(values.id)+'"] [data-state]');
      if(state)state.value=state.querySelector('option[selected]')?.value||'new';
      error(e);
    }
    finally {saving=false;content.inert=false;box.removeAttribute('aria-busy');}
  }
  box.addEventListener('submit',e=>{
    e.preventDefault();
    if(!editing)return;
    const data=Object.fromEntries(new FormData(e.target));
    data.forever=data.forever==='yes';
    if(data.remind==='')delete data.remind;
    void mutate('save',{...data,pin:true,id:editing.id,rev:editing.rev},true);
  });
  box.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
  box.addEventListener('keydown',e=>e.stopPropagation());
  box.addEventListener('input',e=>{
    if(e.target.closest('#ndForm'))dirty=true;
    if(e.target.id!=='ndQuery')return;
    term=e.target.value;offset=0;++seq;
    clearTimeout(timer);timer=setTimeout(load,220);
  });
  box.addEventListener('change',e=>{
    if(e.target.id==='ndFilter') {filter=e.target.value;offset=0;void load();}
    if(e.target.hasAttribute('data-state')) {
      const {id,rev,post}=e.target.closest('[data-id]').dataset;
      const status=e.target.value;
      if(['won','lost'].includes(status)&&!confirm('Đóng nhu cầu và ngừng nhắc khách này?')) {void load();return;}
      void mutate('save',{id,rev:Number(rev),status},false,post);
    }
  });
  box.addEventListener('click',e=>{
    const b=e.target.closest('[data-nd]');
    if(!b||saving)return;
    const {id,rev,post}=b.closest('[data-id]')?.dataset||{};
    switch(b.dataset.nd) {
      case 'close':return dismiss();
      case 'back':if(leave())list();return;
      case 'stats':return stats();
      case 'hunt':
        clearTimeout(timer);
        ++seq;
        header('Săn hàng theo nhu cầu',button('back','Quay lại','chevron-left'));
        return marketDesk.hunt(q('#ndBody'));
      case 'prev':offset=Math.max(0,offset-20);return load();
      case 'next':offset+=20;return load();
      case 'add':return edit();
      case 'edit':return edit({id});
      case 'remind':return edit({id},'remind');
      case 'sent':
        if(!confirm('Ghi nhận em đã nhắn khách và bỏ lịch hẹn trước đó?'))return;
        return mutate('save',{id,rev:Number(rev),contacted:true},false,post);
      case 'item':return ButtonUI.run(b,()=>openItem(b.dataset.item));
      case 'seen':return mutate('seen',{id,item:b.dataset.item});
      case 'remove':
        if(editing?.id&&confirm('Xóa nhu cầu và lịch nhắc trên máy? Bài gốc trong Radar vẫn giữ nguyên.'))
          return mutate('save',{id:editing.id,rev:editing.rev,remove:true},true);
        return;
      case 'retry':return load();
    }
  });
  document.getElementById('ndOpen').onclick=()=>open('pinned');
  function openRecord(query) {
    filter='pinned';term='';item='';offset=0;changed=false;
    return edit(query);
  }

  function count(node,id) {
    const el=node.querySelector('[data-nd-item]');
    if(!el)return;
    const n=Object.hasOwn(counts,id)?counts[id]:0;
    el.hidden=!n;
    el.title='Gồm cả khách ở mức tham khảo. Bấm để xem mức độ phù hợp.';
    el.textContent=n?n+' khách phù hợp':'';
  }
  async function refreshCounts() {
    const id=++countSeq;
    try {
      const data=await api('/api/needs/counts','GET',null,true);
      if(id!==countSeq)return;
      counts=data;
    } catch {if(id!==countSeq)return;counts={};}
    for(const el of document.querySelectorAll('#pr_table [data-nd-item]'))count(el.parentElement,el.dataset.ndItem);
  }
  document.getElementById('pr_table').addEventListener('click',e=>{
    const el=e.target.closest('[data-nd-item]');
    if(el)open('active',el.dataset.ndItem);
  });
  for(const event of ['pricesaved','needschanged'])window.addEventListener(event,()=>{
    if(tab==='warehouse'&&!document.getElementById('wh_prices').hidden)void refreshCounts();
  });
  return {open,count,refreshCounts,openRecord:id=>openRecord({id}),openPost:postId=>openRecord({postId})};
})();
