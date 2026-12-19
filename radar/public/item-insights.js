'use strict';
const itemInsights=(()=>{
  const el=id=>document.querySelector('#ie_'+id);
  const dialog=el('detail'),limit=25;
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
  function comparisons(d){
    const sections={groups:'Nhóm',accounts:'Tài khoản',captions:'Caption đã gửi',covers:'Ảnh bìa gốc',prices:'Giá lúc đăng'};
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
  el('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{detailSeq++;el('content').replaceChildren();};
  el('list').onclick=e=>{const row=e.target.closest('[data-key]');if(row)void detail(row.dataset.key);};
  el('days').onchange=()=>{page=0;data=[];render();void open();};
  el('refresh').onclick=()=>open(true);
  for(const k of ['kind','sort','state','find','focus'])el(k).oninput=()=>{page=0;render();};
  for(const k of ['prev','next'])el(k).onclick=()=>{page+=k==='next'?1:-1;render();el('find').scrollIntoView({block:'nearest'});};
  return {open};
})();
