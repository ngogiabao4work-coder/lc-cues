'use strict';
const itemInsights=(()=>{
  const el=id=>document.querySelector('#ie_'+id);
  const dialog=el('detail'),limit=25;
  // Có thể mở chi tiết từ Hỏi Radar khi thẻ Đăng bài đang ẩn.
  document.body.appendChild(dialog);
  const money=v=>v>0?Number(v).toLocaleString('vi-VN')+' ₫':'—';
  const date=v=>v?(typeof v==='string'?v.split('-').reverse().join('/'):new Date(v).toLocaleDateString('vi-VN')):'—';
  const age=r=>r.age==null?'—':r.age+' ngày';
  const name=r=>[r.code,r.name].filter(Boolean).join(' · ');
  let data=[],page=0,seq=0,detailSeq=0;
  function render(){
    const find=strip(el('find').value.trim()),kind=el('kind').value,state=el('state').value,sort=el('sort').value;
    const focus=el('focus').value;
    const matches=r=>!focus||(focus==='priority'?r.priority:focus==='undated'?!r.entered:r.advice.type===focus);
    const rows=data.filter(r=>matches(r)&&(kind?r.kind===kind:r.kind!=='bundle')&&(!state||r.state===state)&&strip(name(r)).includes(find));
    rows.sort((a,b)=>(b[sort]??-1)-(a[sort]??-1)||name(a).localeCompare(name(b),'vi'));
    page=Math.max(0,Math.min(page,Math.ceil(rows.length/limit)-1));
    const start=page*limit,list=rows.slice(start,start+limit);
    el('count').textContent=rows.length?(start+1)+'–'+(start+list.length)+' trong '+rows.length+' kết quả':'0 kết quả';
    el('prev').disabled=!page;
    el('next').disabled=start+limit>=rows.length;
    el('list').innerHTML=!rows.length?'<p class="mut ie-empty">Chưa có món phù hợp với bộ lọc.</p>':
      '<div class="ie-grid ie-head"><span>Sản phẩm</span><span>Ngày tồn</span><span>Đã gửi</span><span>Đã lên</span><span>Khách hỏi</span><span>Đánh giá</span></div>'+
      list.map(r=>`<button class="ie-grid ie-row" data-key="${esc(r.key)}">
        <span><b>${esc(name(r))}</b><small>${r.kind==='kg'?'Ký gửi · ':r.kind==='bundle'?'Bài tổng · ':''}${money(r.price)}${r.state==='sold'?' · Đã bán':''}</small></span>
        <span data-label="Ngày tồn">${age(r)}</span><span data-label="Gửi">${r.sends}</span><span data-label="Lên">${r.live}</span>
        <span data-label="Hỏi">${r.buyers}${r.unknown?'<small>+'+r.unknown+' lượt thiếu mã</small>':''}</span>
        <span><b class="ie-rating" data-type="${r.advice.type}">${esc(r.advice.label)}</b>${r.priority?'<small>Ưu tiên xử lý</small>':''}</span></button>`).join('');
  }
  const url=()=>'/api/post/insights?days='+el('days').value;
  async function open(fresh=false){
    const id=++seq;
    el('stamp').textContent='Đang tổng hợp…';
    el('refresh').disabled=true;
    try {
      const result=await api(url()+(fresh?'&fresh=1':''),'GET',null,true);
      if(id!==seq)return;
      data=result.rows;
      el('stamp').textContent='Tất cả tài khoản · Cập nhật lúc '+new Date(result.at).toLocaleTimeString('vi-VN');
      render();
    }catch{
      if(id===seq){data=[];render();el('stamp').textContent='Chưa tải được. Bấm Làm mới để thử lại.';}
    }finally{if(id===seq)el('refresh').disabled=false;}
  }
  const sections={groups:'Nhóm',accounts:'Tài khoản',captions:'Caption đã gửi',covers:'Ảnh bìa gốc',prices:'Giá lúc đăng'};
  function comparisons(d){
    const pct=v=>v.live?Math.round(v.engaged*100/v.live)+'%':'—';
    if(!d.row.sends)return '<p class="mut">Chưa có lượt gửi để so sánh trong kỳ.</p>';
    return '<h3>So sánh hiệu quả</h3><p class="mut ie-note">Tỷ lệ hỏi là phần trăm bài đã lên có bình luận hỏi mua. Một người có thể hỏi ở nhiều nhóm. Dưới 5 bài chỉ nên tham khảo.</p>'+
    Object.entries(sections).map(([key,label])=>{
      const {rows,total}=d.details[key];
      const useful=rows.filter(v=>v.live>=5 && (key!=='covers'||v.photo) && v.label!=='Thiếu nội dung');
      const ranked=useful.sort((a,b)=>b.engaged/b.live-a.engaged/a.live);
      const top=ranked.length>=2 && ranked[0].engaged/ranked[0].live>ranked[1].engaged/ranked[1].live ?ranked[0]:null;
      return `<details class="ie-part" data-section="${key}"><summary>${label} <span class="mut">${total}</span></summary>
        ${key==='covers'?'<small>Ảnh đầu trước khi chèn logo. Chỉ xem được nếu bản gốc vẫn khớp. Bài cũ thiếu dữ liệu để riêng.</small>':''}
        ${total>30?'<small>Hiện 30 mục có nhiều khách hỏi nhất.</small>':''}
        ${rows.map(v=>`<div class="ie-variant">
          ${v.photo?'<img loading="lazy" alt="Ảnh gốc" width="62" height="62" src="/api/post/insight-cover?id='+v.photo+'">':''}
          <div><b>${esc(key==='accounts'&&PO?accName(v.label):v.label)}</b>
          <small>${v.sends} gửi · ${v.live} lên · ${v.buyers} khách · ${v.asks} lượt hỏi</small>
          ${v===top?'<small class="up">Tỷ lệ hỏi cao nhất trong các mục hiển thị đủ 5 bài. Thử lại ở điều kiện tương tự.</small>':''}</div>
          <strong>${pct(v)}</strong></div>`).join('')}</details>`;
    }).join('');
  }
  function content(d){
    const r=d.row;
    const fields=[['Ngày nhập',date(r.entered)],['Đăng đầu tiên',date(r.first)],['Gửi gần nhất',date(r.last)],
      [r.state==='returned'?'Ngày trả':'Ngày bán',date(r.end)],[r.end?'Thời gian giữ':'Tồn kho',age(r)],['Giá',money(r.price)]];
    const prices={dang:'Giá đăng',up:'Giá up',web:'Giá web'};
    return `<div class="ie-info">${fields.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')}</div>
      ${r.kind==='bundle'?'<p>Bài tổng được thống kê riêng. Lượt hỏi không cộng vào từng cây.</p>':
      `<form id="ie_form"><label>Ngày nhập kho <input type="date" min="2000-01-01" max="${esc(r.end||d.today)}" value="${esc(r.entered)}" id="ie_date"></label>
       <button type="submit" class="btn pri">Lưu ngày</button><small id="ie_saved" role="status">Chỉ lưu trên máy. Để trống nếu chưa rõ.</small></form>`}
      <div class="ie-advice"><b class="ie-rating" data-type="${r.advice.type}">${esc(r.advice.label)}</b><p>${esc(r.advice.why)}</p>
      ${r.demand==null?'':'<small>'+r.demand+' bài tìm mua khớp mức A trong 14 ngày gần nhất.</small>'}</div>
      <h3>${esc(el('days').selectedOptions[0].textContent)}</h3>
      <p>${r.sends} lượt gửi · ${r.live} bài đã lên · ${r.pending} chờ duyệt · ${r.failed} bị từ chối hoặc không lên</p>
      <p>${r.buyers} khách có mã · ${r.asks} bình luận hỏi mua, gồm ${r.unknown} lượt thiếu mã.</p>
      ${comparisons(d)}
      ${r.kind==='bundle'?'':'<h3>Lịch sử giá</h3>'+(d.prices.map(p=>`<div class="ie-line"><span>${date(p.at)} · ${prices[p.kind]}</span><b>${money(p.oldPrice)} → ${money(p.newPrice)}</b></div>`).join('')||'<p class="mut">Chưa ghi nhận thay đổi giá.</p>')}`;
  }
  async function detail(key,saved=false){
    const id=++detailSeq;
    el('title').textContent=name(data.find(r=>r.key===key)||{});
    el('content').textContent='Đang đọc chi tiết…';
    if(!dialog.open)dialog.showModal();
    try{
      const d=await api(url()+'&key='+encodeURIComponent(key),'GET',null,true);
      if(!dialog.open||id!==detailSeq)return;
      if(!d.row){el('content').textContent='Món không còn trong kho.';return;}
      el('title').textContent=name(d.row);
      el('content').innerHTML=content(d);
      if(!el('form'))return;
      if(saved)el('saved').textContent='Đã lưu ngày nhập trên máy.';
      el('form').onsubmit=async e=>{
        e.preventDefault();
        const btn=e.currentTarget.querySelector('button');
        const input=el('date'),msg=el('saved');
        btn.disabled=input.disabled=true;
        msg.textContent='Đang lưu…';
        try {
          await api('/api/post/entry-date','POST',{key,date:input.value},true);
          void open(true);
          if(id===detailSeq&&dialog.open)void detail(key,true);
        } catch(error){btn.disabled=input.disabled=false;msg.textContent=error.message;}
      };
    }catch{if(id===detailSeq)el('content').textContent='Chưa tải được chi tiết. Đóng và mở lại để thử.';}
  }
  el('content').addEventListener('error',e=>{if(e.target.tagName==='IMG')e.target.hidden=true;},true);
  function outcomeRows(rows,key) {
    return rows.map(v=>`<div class="ie-variant">
      ${v.photo?'<img loading="lazy" alt="Ảnh gốc" width="62" height="62" src="/api/post/insight-cover?id='+v.photo+'">':''}
      <div><b>${esc(key==='accounts'&&PO?accName(v.label):v.label)}</b>
        <small>${v.live} bài · ${v.buyers} khách · ${v.asks} lượt hỏi</small></div><strong>${v.orders} đơn</strong></div>`).join('')
      || '<p class="mut">Chưa có dữ liệu.</p>';
  }
  function outcomeSummary({orders,details,web,today,from}){
    const count=source=>orders.filter(o=>o.source===source).length;
    const groups=details.groups.rows;
    const inquiries=groups.filter(g=>g.buyers>0).sort((a,b)=>b.buyers-a.buyers).slice(0,30);
    const sold=groups.filter(g=>g.orders>0).sort((a,b)=>b.orders-a.orders).slice(0,30);
    const webTotal=field=>{
      const known=web.filter(r=>r[field]!=null);
      return known.length?known.reduce((sum,r)=>sum+r[field],0).toLocaleString('vi-VN')+' · '+known.length+' ngày':'Chưa có số liệu';
    };
    return `<h3>${orders.length} đơn đã xác nhận · ${esc(el('days').selectedOptions[0].textContent)}</h3>
      <p>${count('post')} từ bài đăng · ${count('web')} từ web · ${count('other')} nguồn khác · <b>${count('unknown')} chưa rõ</b></p>
      <details class="ie-part" id="ie_sources"><summary>Kiểm tra và gắn nguồn từng đơn</summary>
        <small>Radar nhận nguồn khi hồ sơ chỉ có bình luận mua đã xác minh trên cùng một bài của cây trước khi chốt. Bạn có thể chỉnh nguồn khi đã đối chiếu.</small>
        <p><select id="ie_sourceFilter" aria-label="Lọc nguồn đơn"><option value="unknown">Chưa rõ nguồn</option><option value="">Tất cả đơn</option>
          <option value="post">Bài đăng</option><option value="web">Web</option><option value="other">Nguồn khác</option></select></p>
        <div id="ie_orders"></div></details>
      <h3>Website</h3><div class="ie-info"><div><small>Lượt xem cây</small><b>${webTotal('views')}</b></div>
        <div><small>Bấm liên hệ</small><b>${webTotal('contacts')}</b></div><div><small>Đơn từ web</small><b>${count('web')}</b></div></div>
      <details class="ie-part" id="ie_web"><summary>Nhập số lượt theo ngày từ Google Analytics</summary>
        <small>Ghi tổng sự kiện view_item và contact_click trong ngày. Để trống nếu thiếu số liệu. Nhập lại cùng ngày sẽ thay số cũ.</small>
        <form id="ie_traffic" class="ie-controls">
          <label>Ngày <input type="date" name="day" min="${from||'2000-01-01'}" max="${today}" value="${today}" required></label>
          <label>Lượt xem <input type="number" min="0" max="1000000000" name="views"></label>
          <label>Bấm liên hệ <input type="number" min="0" max="1000000000" name="contacts"></label>
          <button class="btn" type="submit">Lưu ngày</button></form></details>
      <h3>So sánh nguồn</h3>
      <small>Bài và lượt hỏi tính theo ngày đăng. Đơn tính theo ngày chốt, kể cả từ bài cũ. Mỗi nhóm đếm một khách một lần theo mã. Mỗi mục hiện tối đa 30 kết quả.</small>
      <details class="ie-part"><summary>Nhóm tìm được khách</summary>${outcomeRows(inquiries,'groups')}</details>
      <details class="ie-part"><summary>Nhóm bán được hàng</summary>${outcomeRows(sold,'groups')}</details>
      ${Object.entries(sections).filter(([key])=>key!=='groups').map(([key,label])=>
        `<details class="ie-part"><summary>${label}</summary>${outcomeRows(details[key].rows.slice(0,30),key)}</details>`).join('')}`;
  }
  function orderList(orders,filter,start) {
    const rows=orders.filter(o=>!filter || o.source===filter);
    if(start>=rows.length)start=Math.max(0,start-limit);
    const box=el('orders');
    box.innerHTML=rows.slice(start,start+limit).map(o=>{
      const source=o.source==='post'?`Bài #${o.postId} · ${o.group||'Chưa rõ nhóm'}${o.auto?' · Theo hồ sơ':''}`
        :({unknown:'Chưa rõ',web:'Website',other:'Nguồn khác'})[o.source];
      if (o.kind) return `<div class="ie-line"><div><b>${esc(o.kind)} · ${esc(o.name||'Món đã bán')}</b>
        <small>${date(o.at)} · Chưa có mã đơn để gắn nguồn</small></div></div>`;
      return `<div class="ie-line"><div><b>#${o.id} · ${esc(o.name)}</b><small>${date(o.at)} · ${esc(source)}</small></div>
        <button class="btn" data-order="${o.id}">Chọn nguồn</button></div>`;
    }).join('')||'<p class="mut">Chưa có đơn phù hợp.</p>';
    if(rows.length>limit)box.insertAdjacentHTML('beforeend',`<button class="btn" data-page="-1" ${start?'':'disabled'}>Trước</button>
      <button class="btn" data-page="1" ${start+limit<rows.length?'':'disabled'}>Sau</button>`);
    box.onclick=async e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.dataset.page)return orderList(orders,filter,start+Number(b.dataset.page)*limit);
      const o=rows.find(r=>r.id===Number(b.dataset.order));
      if(!o)return;
      b.disabled=true;
      try {
        const options=await api('/api/post/order-options?id='+o.id,'GET',null,true);
        if(!b.isConnected)return;
        const form=document.createElement('form');
        form.className='ie-controls';
        form.innerHTML=`<select aria-label="Nguồn đơn" name="source" required><option value="">Chọn nguồn…</option>
          <option value="web">Website</option><option value="other">Nguồn khác</option><option value="unknown">Chưa rõ</option>
          <option value="auto">Theo hồ sơ</option>${options.map(p=>`<option value="${p.id}">Bài #${p.id} · ${date(p.postedAt)} · ${esc(p.groupName||p.gid||'—')} · ${esc(PO?accName(p.acc):p.acc||'—')} · ${esc(p.caption||'')}</option>`).join('')}</select>
          <button class="btn pri" type="submit">Xác nhận</button>`;
        form.onsubmit=async event=>{
          event.preventDefault();
          const choice=form.elements.source.value;
          const submit=form.querySelector('button');
          submit.disabled=true;
          try {
            await api('/api/post/order-source','POST',{id:o.id,source:Number(choice)?'post':choice,postId:Number(choice)||0,revision:o.revision},true);
            if(form.isConnected && dialog.open) await outcomes({filter,start});
          } catch(err){flash(err.message,5000,true);submit.disabled=false;}
        };
        b.replaceWith(form);
      } catch(err){flash(err.message,5000,true);b.disabled=false;}
    };
  }
  async function outcomes(reopen={}) {
    const id=++detailSeq;
    el('title').textContent='Từ bài đăng đến đơn chốt';
    el('content').textContent='Đang đối chiếu đơn…';
    if(!dialog.open)dialog.showModal();
    try {
      const data=await api(url()+'&key=outcomes','GET',null,true);
      if(id!==detailSeq || !dialog.open)return;
      el('content').innerHTML=outcomeSummary(data);
      const filter=el('sourceFilter');
      filter.value=reopen.filter??(data.orders.some(o=>o.source==='unknown')?'unknown':'');
      el('sources').open=reopen.filter!==undefined;
      orderList(data.orders,filter.value,reopen.start||0);
      filter.onchange=()=>orderList(data.orders,filter.value,0);
      const form=el('traffic'),fields=form.elements;
      el('web').open=!!reopen.day;
      fields.day.value=reopen.day||data.today;
      const record=()=>data.web.find(r=>r.day===fields.day.value);
      fields.day.onchange=()=>{
        const old=record();
        fields.views.value=old?.views??'';
        fields.contacts.value=old?.contacts??'';
      };
      fields.day.onchange();
      form.onsubmit=async e=>{
        e.preventDefault();
        const value=el=>el.value===''?null:el.valueAsNumber;
        const day=fields.day.value;
        const submit=form.querySelector('button');
        submit.disabled=true;
        try {
          await api('/api/post/web-day','POST',{day,views:value(fields.views),contacts:value(fields.contacts),revision:record()?.revision||0},true);
          if(dialog.open && id===detailSeq)await outcomes({day});
        } catch(err){flash(err.message,5000,true);submit.disabled=false;}
      };
    } catch(err) {
      if(id===detailSeq)el('content').textContent=err.message;
    }
  }
  el('outcomes').onclick=()=>outcomes();
  el('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{detailSeq++;el('content').replaceChildren();};
  el('list').onclick=e=>{const row=e.target.closest('[data-key]');if(row)void detail(row.dataset.key);};
  el('days').onchange=()=>{page=0;data=[];render();void open();};
  el('refresh').onclick=()=>open(true);
  for(const k of ['kind','sort','state','find','focus'])el(k).oninput=()=>{page=0;render();};
  for(const k of ['prev','next'])el(k).onclick=()=>{page+=k==='next'?1:-1;render();el('find').scrollIntoView({block:'nearest'});};
  return {open,detail};
})();
