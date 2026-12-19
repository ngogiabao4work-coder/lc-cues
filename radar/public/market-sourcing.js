'use strict';

const marketDesk=(()=>{
  const panels=new Map();
  const call=(action,body)=>api('/api/needs','POST',{action,...body},true);
  const money=n=>Number.isFinite(n)?n.toLocaleString('vi-VN')+' ₫':'Chưa rõ';
  const days=r=>r.days==null?'Thiếu ngày':r.days.toLocaleString('vi-VN')+' ngày';
  const link=(url,label)=>url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(label)} ${svgIco('external-link')}</a>`:'';
  const button=(action,label,extra='')=>`<button type="button" class="btn" data-ms="${action}" ${extra}>${esc(label)}</button>`;
  const hints={
    hunt:'Bài bán mới trong 7 ngày. Chênh lệch bằng trần ngân sách trừ giá rao, chưa trừ chi phí.',
    offers:'So cùng hãng, mẫu, loại, phiên bản ghi trong bài và tình trạng. Giá thấp khi rẻ hơn trung vị ít nhất 15% với từ 3 bài khác. Mỗi mã người bán góp một giá gần nhất.',
    valuation:'Giá rao và giá chốt là trung vị theo mẫu, loại và phiên bản. Chọn một mẫu để thử tính hoặc nhập giá dự kiến.',
    capital:'Lãi gộp bằng giá chốt trừ vốn hàng nhà. Tỷ suất tính trên tổng vốn đã biết. Số ngày là trung vị từ ngày nhập đến ngày bán.'
  };
  const labels={
    hunt:'Chưa có bài bán khớp. Kiểm tra hãng và mẫu trong nhu cầu của khách.',
    offers:'Chưa có bài rao theo bộ lọc này.',
    valuation:'Chưa nhận ra mẫu trong bài rao, đơn bán hoặc nhu cầu.',
    capital:'Chưa có giao dịch hoặc nhu cầu theo nhóm này.'
  };
  function listing(r) {
    const name=[r.brand,r.model,r.variant].filter(Boolean).join(' ')||'Chưa nhận ra mẫu';
    const details=[r.type,r.condition,r.author,new Date(r.at).toLocaleDateString('vi-VN')].filter(Boolean).join(' · ');
    return `<div class="ms-line"><b>${esc(name)}</b><span>${esc(details)}</span>
      ${link(r.url,'Bài bán gốc')}</div>
      <div class="ms-line"><strong>Rao ${money(r.price)}</strong>${r.problem?`<span class="ms-warning">${esc(r.problem)}</span>`:''}</div>
      <p class="ms-text">${esc(r.excerpt)}</p>`;
  }
  function budget(c) {
    if(c.max && c.min)return money(c.min)+' – '+money(c.max);
    if(c.min)return 'Từ '+money(c.min);
    return c.max?'Tối đa '+money(c.max):'Chưa rõ ngân sách';
  }
  function customer(c) {
    const gap=c.gap==null?'Chưa tính được chênh lệch':c.gap<0?'Vượt '+money(-c.gap):'Chênh '+money(c.gap);
    return `<div class="ms-customer">
      <div><button class="ms-plain" data-nd="edit" data-id="${esc(c.id)}" type="button" title="Mở nhu cầu">${esc(c.name)}</button>
        <span>${esc(c.source)}</span> ${link(c.url,'Bài mua')}</div>
      <span>${budget(c)}</span><strong class="${c.gap<0?'ms-warning':''}">${gap}</strong></div>`;
  }
  function opportunity(r,seen) {
    return `<article class="ms-entry" data-token="${esc(r.token)}">${listing(r)}
      <div class="ms-customers">${r.customers.map(customer).join('')}</div>
      <div class="ms-line">${r.count>r.customers.length?button('more','Xem thêm khách') : ''}
        <span>${r.count} khách phù hợp</span>${seen?'':button('seen','Đã xem')}</div></article>`;
  }
  function sources(posts) {
    return posts.map(p=>link(p.url,money(p.price))).join(' · ');
  }
  function offer(r) {
    const compare=r.count?`Trung vị ${money(r.median)} · ${r.count} bài đối chiếu`:'0 bài đối chiếu';
    return `<article class="ms-entry">${listing(r)}
      <div class="ms-line">${r.low?`<strong class="ms-positive">Thấp hơn ${r.discount}%</strong>`:''}
        <span>${compare}</span>
        ${r.warning && !r.problem?`<span class="ms-warning">${esc(r.warning)}</span>`:''}
        ${!r.variant?'<span>Chưa ghi phiên bản riêng</span>':''}</div>
      ${r.sources.length?`<details><summary>Xem bài đối chiếu gần trung vị · tối đa 4</summary>${sources(r.sources)}</details>`:''}</article>`;
  }
  function proof(r) {
    if(!r.sales.length && !r.posts?.length)return '';
    const sales=r.sales.map(s=>`<div class="ms-line">
      ${s.orderId?button('order','Đơn #'+s.orderId,`data-order="${s.orderId}"`):'<span>Kho</span>'}
      <span>${esc([s.code,s.name,s.date].filter(Boolean).join(' · '))}</span>
      <strong>${money(s.price)}</strong><span>${days(s)}</span></div>`).join('');
    return `<details><summary>Nguồn gần nhất · tối đa 5 mỗi loại</summary>
      ${sales}${r.posts?.length?`<div>Bài rao · ${sources(r.posts)}</div>`:''}</details>`;
  }
  function figures(values) {
    return `<dl>${values.map(([name,value])=>`<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
  }
  function valuation(r,i) {
    return `<article class="ms-entry"><div class="ms-line"><b>${esc(r.label)}</b>
      ${button('quote','Thử tính giá thu',`data-row="${i}"`)}</div>
      ${figures([
        [`Giá rao · ${r.priced}/${r.listings} bài rõ giá`,money(r.asking)],
        [`Giá chốt · ${r.transactions} giao dịch`,money(r.closed)],
        ['Khách đang tìm',r.customers],
        [`Thời gian bán · ${r.dated} món`,days(r)]
      ])}
      ${r.transactions<3?'<p class="ms-warning">Dưới 3 giao dịch có giá chốt. Kiểm tra từng món trước khi ước tính.</p>':''}
      ${proof(r)}</article>`;
  }
  function capital(r) {
    return `<article class="ms-entry"><div class="ms-line"><b>${esc(r.label)}</b><strong>${esc(r.advice)}</strong></div>
      ${figures([
        ['Giao dịch',r.transactions],
        [`Lãi gộp · ${r.costed} món có vốn`,money(r.gross)],
        ['Lãi trên vốn',r.roi==null?'Chưa rõ':r.roi.toLocaleString('vi-VN')+'%'],
        [`Quay vòng · ${r.dated} món`,days(r)],
        ['Khách tìm / bài rao',r.customers+' / '+r.listings]
      ])}${proof(r)}</article>`;
  }
  function calculator() {
    return `<div class="ms-calculator"><b data-product>Giá thu tối đa tham khảo</b>
      <div class="ms-line">
        <label>Giá bán dự kiến<input name="resale" placeholder="8tr" maxlength="24"></label>
        <label>Chi phí<input name="expense" placeholder="200k" maxlength="24"></label>
        <label>Lãi mong muốn<input name="profit" placeholder="1tr" maxlength="24"></label>
        <output aria-live="polite"></output></div></div>`;
  }
  function calculate(form) {
    const read=name=>{
      const raw=form.querySelector('[name='+name+']').value.trim();
      return raw==='0' && name!=='resale' ? 0 : saleInput.priceVnd(raw);
    };
    const values=['resale','expense','profit'].map(read);
    const [resale,expense,profit]=values;
    let message='Nhập đủ 3 số tiền, ví dụ 8tr, 200k, 0.';
    if(!values.includes(null)) {
      const max=resale-expense-profit;
      message=max>0?'Thu tối đa '+money(max):'Giá bán chưa đủ bù chi phí và lãi mong muốn.';
    }
    form.querySelector('output').textContent=message;
  }
  function controls(mode) {
    if(mode==='hunt')return `<select name="filter" aria-label="Trạng thái bài bán">
      <option value="new">Chưa xem</option><option value="seen">Đã xem</option></select>`;
    const search=`<input type="search" name="q" maxlength="80" aria-label="Tìm trong báo cáo" placeholder="Tìm theo hãng, mẫu…">`;
    if(mode==='offers')return search+`<select name="filter" aria-label="Lọc bài bán">
      <option value="all">Tất cả bài rao</option><option value="low">Giá thấp</option><option value="uncertain">Cần kiểm tra</option></select>`;
    if(mode==='capital')return search+`<select name="dimension" aria-label="Nhóm giao dịch">
      <option value="brand">Theo hãng</option><option value="model">Theo mẫu</option><option value="band">Theo tầm giá</option></select>`;
    return search;
  }

  function mount(host,mode) {
    const hunting=mode==='hunt';
    const scopeNote=['valuation','capital'].includes(mode)?
      ' Bộ lọc ngày và HCM áp dụng cho bài rao và khách tìm. Nhu cầu đang ghim được giữ qua các kỳ. Lịch sử chốt gồm mọi kỳ và khu vực.':'';
    const bands=mode==='capital'?' Tầm giá dựa vào giá chốt, trần ngân sách và giá rao.':'';
    const advice=mode==='capital'?`<details><summary>Cách đọc gợi ý nhập hàng</summary>
      <p class="ms-hint">Cần ít nhất 3 món có giá vốn và 3 món đủ ngày nhập, ngày bán.
      Xem xét nhập khi lãi trên vốn từ 10%, quay vòng tối đa 30 ngày, có ít nhất 2 khách tìm và số khách ít nhất bằng số bài rao.
      Hạn chế gom khi lãi gộp bằng 0 hoặc âm, quay vòng trên 60 ngày, hoặc có từ 3 bài rao mà chưa có khách tìm.</p></details>`:'';
    host.innerHTML=`<div class="ms-panel ${hunting?'nd-scroll':'card'}">
      <form class="ms-line ms-tools" autocomplete="off">${controls(mode)}
        <button type="submit" class="btn">${hunting?'Làm mới':'Xem kết quả'}</button>
        <span role="status"></span>
      </form>
      <p class="ms-hint">${hints[mode]+scopeNote+bands}</p>${advice}
      ${mode==='valuation'?calculator():''}
      <div class="ms-list"></div>
      <div class="ms-line ms-page" hidden>${button('prev','Trước')}<span></span>${button('next','Sau')}</div></div>`;
    const q=s=>host.querySelector(s);
    const panel=q('.ms-panel'),form=q('form'),list=q('.ms-list'),status=q('[role=status]'),nav=q('.ms-page');
    let seq=0,scope={},result,offset=0;
    const calc=q('.ms-calculator');
    if(calc) {
      calc.oninput=()=>calculate(calc);
      calculate(calc);
    }
    function error(e) {status.textContent=e.message||'Chưa đọc được báo cáo. Thử lại sau.';}
    async function load(keepScroll=false) {
      const id=++seq;
      const scroll=panel.scrollTop;
      status.textContent='Đang đối chiếu…';
      list.inert=true;
      nav.hidden=true;
      const body={...scope,...Object.fromEntries(new FormData(form)),offset};
      body.seen=body.filter==='seen';
      try {
        const data=await call(mode,body);
        if(id!==seq || !panel.isConnected)return;
        if(!data.rows.length && offset) {offset=0;return load();}
        result=data;
        const render=hunting?r=>opportunity(r,body.seen):({offers:offer,valuation,capital})[mode];
        const empty=hunting && body.seen?'Chưa đánh dấu bài nào.':labels[mode];
        list.innerHTML=data.rows.length?data.rows.map(render).join(''):`<p class="ms-hint">${empty}</p>`;
        status.textContent=data.total+' kết quả'+(data.missing?' · '+data.missing+' giao dịch thiếu thông tin nhóm':'');
        nav.hidden=data.total<=data.limit;
        nav.querySelector('span').textContent=`${offset+1}–${offset+data.rows.length} / ${data.total}`;
        q('[data-ms=prev]').disabled=!offset;
        q('[data-ms=next]').disabled=offset+data.limit>=data.total;
        if(hunting)panel.scrollTop=keepScroll?scroll:0;
      } catch(e) {
        if(seq===id){list.replaceChildren();error(e);}
      } finally {if(seq===id)list.inert=false;}
    }
    form.onsubmit=e=>{e.preventDefault();offset=0;void load();};
    form.onchange=e=>{if(e.target.matches('select'))form.requestSubmit();};
    panel.onclick=async e=>{
      const button=e.target.closest('[data-ms]');
      if(!button || !result || button.disabled)return;
      const action=button.dataset.ms;
      if(action==='prev'||action==='next') {
        offset+=action==='next'?result.limit:-result.limit;
        await load();
        if(!hunting)form.scrollIntoView({block:'center'});
        return;
      }
      if(action==='order')return window.saleRecord.view(Number(button.dataset.order),button);
      if(action==='quote') {
        const r=result.rows[Number(button.dataset.row)];
        calc.querySelector('[data-product]').textContent='Giá thu tối đa tham khảo · '+r.label+
          (r.closed?' · Giá chốt trung vị '+money(r.closed):' · Nhập giá bán dự kiến');
        const sale=calc.querySelector('[name=resale]');
        sale.value=r.closed?r.closed.toLocaleString('vi-VN'):'';
        calculate(calc);
        sale.focus();
        sale.select();
        return;
      }
      const entry=button.closest('[data-token]');
      const token=entry.dataset.token;
      button.disabled=true;
      const id=seq;
      try {
        if(action==='seen') {
          await call('huntSeen',{token});
          if(seq===id && panel.isConnected)await load(true);
        } else if(action==='more') {
          const area=entry.querySelector('.ms-customers');
          const buyerOffset=area.childElementCount;
          const data=await call('hunt',{token,buyerOffset,seen:form.elements.filter.value==='seen'});
          if(seq!==id || !entry.isConnected)return;
          const next=data.rows[0];
          if(!next)return load(true);
          area.insertAdjacentHTML('beforeend',next.customers.map(customer).join(''));
          button.hidden=area.childElementCount>=next.count;
        }
      } catch(e) {if(seq===id)error(e);}
      finally {button.disabled=false;}
    };
    return next=>{
      if(JSON.stringify(scope)!==JSON.stringify(next))offset=0;
      scope=next;
      return load(true);
    };
  }

  function open(zone,mode) {
    if(zone!=='khach'||!['offers','valuation','capital'].includes(mode))return;
    const host=document.querySelector(`#mkt .mkp[data-k="${mode}"]`);
    if(!panels.has(mode))panels.set(mode,mount(host,mode));
    void panels.get(mode)({...window.mkFilter(),days:document.getElementById('m_days').value});
  }
  return {open,hunt:host=>mount(host,'hunt')({})};
})();
