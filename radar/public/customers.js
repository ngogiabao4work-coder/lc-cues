'use strict';

window.customerDesk=(()=>{
  const dialog=document.createElement('dialog');
  dialog.id='customerDialog';
  dialog.setAttribute('aria-labelledby','customerTitle');
  document.body.appendChild(dialog);
  const q=selector=>dialog.querySelector(selector);
  const call=(action,data={})=>api('/api/needs','POST',{action,...data},true);
  const sourceNames={radar:'Radar',comment:'Bình luận',publication:'Khách hỏi',need:'Đã ghi nhớ',lead:'Hồ sơ cũ',order:'Đơn hàng'};
  const channels={facebook:'Facebook',zalo:'Zalo',store:'Cửa hàng'};
  const stages={new:'Mới',contacted:'Đã liên hệ',quoted:'Đã báo giá',deposit:'Đã cọc',won:'Đã mua',lost:'Hết nhu cầu',sent:'Đã đánh dấu nhắn',waiting:'Chờ hàng'};
  const filters={all:'Tất cả khách',due:'Sau bán · đến hẹn',planned:'Sau bán · còn hẹn',purchased:'Đã chốt đơn',
    marked:'Đã đánh dấu nhắn',replied:'Đã trả lời bình luận',radar:'Radar',comment:'Bình luận',publication:'Khách hỏi',need:'Đã ghi nhớ'};
  const tasks={delivery:'Xác nhận giao hàng',experience:'Hỏi trải nghiệm',accessory:'Gợi ý phụ kiện'};
  const time=t=>t?new Date(t).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'Chưa rõ ngày';
  const line=values=>esc(values.filter(Boolean).join(' · '));
  const button=(action,text)=>`<button type="button" class="btn" data-cr="${action}">${esc(text)}</button>`;
  const link=(url,text)=>url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(text)}${svgIco('external-link')}</a>`:esc(text);
  const appointment=at=>at?`<strong class="${at<=Date.now()?'cr-due':''}">${at<=Date.now()?'Đến hẹn':'Hẹn'} ${time(at)}</strong>`:'';
  let filter,query,offset,listScroll,person,editing,busy=false,changed=false,seq=0,badgeSeq=0;

  async function refreshDue() {
    const id=++badgeSeq;
    const badge=document.getElementById('customerDue');
    try {
      const {count}=await call('careDue');
      if(id!==badgeSeq)return;
      badge.hidden=!count;
      badge.textContent=count?' · '+count+' lịch đến hạn':'';
    } catch {if(id===badgeSeq)badge.hidden=true;}
  }

  function show(title,content,back='') {
    dialog.innerHTML=`<div class="cr-line cr-head">${back?button(back,'Quay lại'):''}
      <h2 id="customerTitle" tabindex="-1">${esc(title)}</h2>
      <button class="ic" type="button" data-cr="close" aria-label="Đóng">${svgIco('x')}</button></div>
      <p id="customerError" role="alert" hidden></p><div id="customerContent">${content}</div>`;
    if(!dialog.open)dialog.showModal();
    q('#customerTitle').focus({preventScroll:true});
  }
  function error(e) {
    const el=q('#customerError');
    el.textContent=e.message||'Chưa tải được hồ sơ.';
    el.hidden=false;
  }
  function row(r) {
    return `<button type="button" class="cr-row" data-cr="profile" data-id="${r.id}">
      <span><b>${esc(r.name)}</b> <span class="mut">${esc(r.label)}</span>
      <small>${line(r.sources.map(s=>sourceNames[s]))}</small></span>
      <span>${appointment(r.dueAt)||time(r.at)}
      <small>${line([r.marked?'Đã đánh dấu nhắn':'',r.replied?'Đã trả lời bình luận':'',r.purchases?r.purchases+' đơn':''])}</small></span>
      ${svgIco('chevron-right')}</button>`;
  }
  async function list() {
    const token=++seq;
    person=editing=null;
    show('Hồ sơ khách',`<form id="customerSearch" class="cr-line" autocomplete="off">
      <input type="search" name="q" placeholder="Tên khách, tài khoản hoặc món" aria-label="Tìm khách" value="${esc(query)}" maxlength="120">
      <select name="filter" aria-label="Lọc khách">${Object.entries(filters).map(([key,title])=>`<option value="${key}" ${key===filter?'selected':''}>${title}</option>`).join('')}</select>
      <button type="submit" class="btn">Tìm</button></form><div id="customerList" role="status">Đang tải…</div>`);
    try {
      const data=await call('customers',{q:query,offset,filter});
      if(token!==seq)return;
      if(offset && !data.rows.length){offset=0;return list();}
      const body=q('#customerList');
      body.innerHTML=data.rows.length?`<div class="cr-line cr-page"><span class="mut">${offset+1}–${offset+data.rows.length} / ${data.total} khách</span>
        ${offset?button('prev','Trước'):''}${offset+data.rows.length<data.total?button('next','Sau'):''}</div>
        ${data.rows.map(row).join('')}`:`<p class="mut">${['due','planned'].includes(filter)?'Chưa có lịch phù hợp. Chọn Đã chốt đơn để hẹn chăm sóc từng khách.':'Chưa có khách khớp bộ lọc.'}</p>`;
      q('#customerContent').scrollTop=listScroll;
    } catch(e){if(token===seq){error(e);q('#customerList').innerHTML=button('list','Thử lại');}}
  }

  function event(r) {
    const eventNote=r.marked?'Đã đánh dấu nhắn'+(r.markedAt?' · '+time(r.markedAt):' · chưa rõ giờ'):
      r.replied===1?'Đã trả lời bình luận':r.replied===-1?'Chưa xác nhận trả lời':stages[r.stage||r.status]||'';
    const title=line([sourceNames[r.source],r.source==='lead'?'#'+r.id:'',r.channel,r.name,r.archived?'Bản lưu':'']);
    return `<article class="cr-event">
      <div class="cr-line"><b>${title}</b>${r.link?link(r.link,'Bài gốc'):''}</div>
      <small>${line([r.source==='need' && r.marked?'':time(r.at),r.groupName,r.product,r.contact])}</small>
      ${r.text?`<p>${esc(r.text)}</p>`:''}
      ${eventNote?`<strong>${esc(eventNote)}</strong>`:''}</article>`;
  }

  function taskLine(t) {
    const state=t.doneAt?'Đã xong · '+time(t.doneAt):appointment(t.dueAt);
    return `<div class="cr-task" data-kind="${t.kind}">
      <div class="cr-line"><b>${tasks[t.kind]}</b>${state}
        ${t.doneAt?'':button('edit',t.dueAt?'Sửa hẹn':'Đặt hẹn')}</div>
      ${t.draft?`<p class="cr-draft">${esc(t.draft)}</p>`:''}
      ${t.dueAt && !t.doneAt?`<div class="cr-line">${button('copy','Sao chép')}${button('done','Đánh dấu xong')}${button('cancel','Bỏ hẹn')}</div>`:''}
    </div>`;
  }
  function orderCard(o) {
    const state=o.eligible?({new:'Chờ giao',shipping:'Đang giao',delivered:'Đã giao'}[o.delivery]||'Đã chốt'):
      o.delivery==='returned'?'Đã hoàn hàng':o.cancelledAt?'Đã hủy':'Đang hoàn tác';
    const date=o.saleDate?o.saleDate.split('-').reverse().join('/'):time(o.at);
    return `<article class="cr-order" data-order="${o.id||0}">
      <div class="cr-line"><b>${esc(o.itemName||'Món đã bán')}</b>
        ${o.id?button('order','Mở đơn #'+o.id):'Giao dịch cũ'}</div>
      <small>${line([date,channels[o.channel],o.contact,state,o.amount?Number(o.amount).toLocaleString('vi-VN')+' ₫':''])}</small>
      ${o.tasks?`<p class="mut">Phụ kiện gợi ý · ${esc(o.accessory)}</p>${o.tasks.map(taskLine).join('')}`:''}
    </article>`;
  }

  async function detail(target,at=0,scroll=0) {
    const token=++seq;
    editing=null;
    show('Hồ sơ khách','Đang tải…','list');
    try {
      const result=await call('profile',{...target,offset:at});
      if(token!==seq)return;
      person=result;
      person.offset=at;
      show(person.name,`<div class="cr-line cr-meta">${link(person.url,person.label)}
        <span>${person.purchases} đơn đã chốt</span>${appointment(person.dueAt)}</div>
        ${person.orders.length?`<h3>Lịch sử mua và hẹn sau bán</h3>${person.orders.map(orderCard).join('')}`:''}
        ${person.total?`<h3>Nguồn và liên hệ</h3>
          <div class="cr-line">${at?button('earlier','Mới hơn'):''}${at+person.events.length<person.total?button('later','Cũ hơn'):''}</div>
          ${person.events.map(event).join('')}`:''}`,'list');
      q('#customerContent').scrollTop=scroll;
    } catch(e){if(token===seq){error(e);q('#customerContent').textContent='';}}
  }

  function edit(order,task) {
    const drafts={
      delivery:`Chào bạn, bạn đã nhận được ${order.itemName} chưa? Hàng đến nơi có ổn không bạn?`,
      experience:`Chào bạn, bạn dùng ${order.itemName} thấy thế nào rồi? Có gì cần mình hỗ trợ thêm không?`,
      accessory:`Chào bạn, bạn có muốn mình tư vấn thêm ${order.accessory} cho ${order.itemName} không?`
    };
    const date=new Date(task.dueAt||Date.now()+({delivery:2,experience:7,accessory:30}[task.kind])*86400000);
    const value=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
    editing={order,task,scroll:q('#customerContent').scrollTop};
    show(tasks[task.kind],`<form id="customerCare" autocomplete="off">
      <b>${line([person.name,'Đơn #'+order.id,order.itemName])}</b>
      <label>Thời gian nhắc<input type="datetime-local" name="date" value="${value}" required></label>
      <label>Nội dung dự kiến<textarea name="draft" required maxlength="1200" rows="4">${esc(task.draft||drafts[task.kind])}</textarea></label>
      <span class="mut">Radar chỉ lưu lịch trên máy. Bạn tự sao chép và gửi khi muốn.</span>
      <div class="cr-line">${button('copy','Sao chép')}<button class="btn pri" type="submit">Lưu hẹn</button></div>
      </form>`,'back');
  }

  async function save(operation,{order,task,scroll},values={}) {
    if(busy)return;
    busy=true;
    q('#customerContent').inert=true;
    try {
      await call('care',{operation,orderId:order.id,ref:order.ref,kind:task.kind,revision:task.revision,...values});
      changed=false;
      void refreshDue();
      window.dispatchEvent(new Event('needschanged'));
      await detail({id:person.id},person.offset,scroll);
    } catch(e){error(e);}
    finally {busy=false;q('#customerContent').inert=false;}
  }
  function leave() {
    if(busy || (changed && !confirm('Bỏ chỉnh sửa chưa lưu?')))return false;
    changed=false;
    return true;
  }
  function close() {
    if(!leave())return;
    ++seq;
    dialog.close();
    dialog.replaceChildren();
    person=editing=null;
  }
  function open(view='all',target=null) {
    filter=view;query='';offset=listScroll=0;
    return target?detail(target):list();
  }
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('input',()=>{if(editing)changed=true;});
  dialog.addEventListener('change',e=>{if(e.target.name==='filter')e.target.form.requestSubmit();});
  dialog.addEventListener('submit',e=>{
    e.preventDefault();
    const form=new FormData(e.target);
    if(editing)return save('schedule',editing,{dueAt:new Date(form.get('date')).getTime(),draft:form.get('draft')});
    query=form.get('q');filter=form.get('filter');offset=listScroll=0;
    return list();
  });
  dialog.addEventListener('click',async e=>{
    const b=e.target.closest('[data-cr]');
    if(!b || busy)return;
    const action=b.dataset.cr;
    const order=person?.orders.find(o=>o.id===Number(b.closest('[data-order]')?.dataset.order));
    const task=order?.tasks?.find(t=>t.kind===b.closest('[data-kind]')?.dataset.kind);
    const scroll=q('#customerContent').scrollTop;
    switch(action) {
      case 'close':return close();
      case 'list':return list();
      case 'next':case 'prev':offset+=action==='next'?20:-20;listScroll=0;return list();
      case 'profile':listScroll=scroll;return detail({id:b.dataset.id});
      case 'earlier':case 'later':return detail({id:person.id},person.offset+(action==='later'?25:-25),scroll);
      case 'order':return window.saleRecord.view(order.id,b);
      case 'edit':return edit(order,task);
      case 'back':if(leave())return detail({id:person.id},person.offset,editing.scroll);return;
      case 'done':case 'cancel':
        if(confirm(action==='done'?'Đánh dấu việc chăm sóc này đã xong?':'Bỏ lịch hẹn và xóa bản nháp này?'))
          return save(action,{order,task,scroll});
        return;
      case 'copy':
        try {
          await navigator.clipboard.writeText(editing?q('[name=draft]').value:task.draft);
          b.textContent='Đã sao chép';
        } catch {if(b.isConnected)error(new Error('Hãy chọn nội dung bản nháp rồi bấm Ctrl+C.'));}
    }
  });

  const launcher=document.getElementById('customerOpen');
  launcher.onclick=()=>open(document.getElementById('customerDue').hidden?'all':'due');
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-customer]');
    if(!b)return;
    const row=b.closest('tr');
    const sourceId=b.dataset.sourceId||row?.dataset.cid||row?.dataset.id;
    void open('all',{source:b.dataset.customer,sourceId});
  });
  new IntersectionObserver(([entry])=>{if(entry.isIntersecting)void refreshDue();}).observe(launcher);
  setInterval(()=>{if(!document.hidden && tab==='radar')void refreshDue();},60000);
  return {open,refreshDue};
})();
