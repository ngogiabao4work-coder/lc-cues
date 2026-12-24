'use strict';
window.captionPrices=(()=>{
  const rows=$('#pe_extra_rows'), field=$('#pe_cap'), notice=$('#pe_price_note'), review=$('#pe_price_review');
  const get=()=>[...rows.children].map(el=>({key:el.children[0].value.trim(),price:el.children[1].value.trim()})).filter(v=>v.price||v.key);
  function row({key='',price=''}={}){
    const el=document.createElement('div');
    el.className='cp-row';
    el.innerHTML='<input placeholder="Tên, ví dụ chuôi" aria-label="Tên giá phụ" maxlength="20"><input placeholder="Ví dụ 5m2" aria-label="Giá phụ"><button class="btn" type="button" aria-label="Xóa giá phụ">×</button>';
    el.children[0].value=key;
    el.children[1].value=price&&price%1000 ? price : saleInput.formatPrice(price);
    el.lastChild.onclick=()=>{el.remove();poCapInput();};
    rows.append(el);
    return el;
  }
  $('#pe_extra_add').onclick=()=>row().firstChild.focus();
  rows.oninput=()=>poCapInput();
  function init(j){
    rows.replaceChildren(); (j.extraPrices||[]).forEach(row);
    notice.textContent=''; notice.title='';
    poEd.ignoredPrices=[...(j.ignoredPrices||[])];
    show(field,review,[],[],()=>{});
  }
  function show(input,box,issues,keys,refresh,ignore,bundle=false){
    box.replaceChildren();
    const mirror=input.parentElement.querySelector('.cp-mirror');
    if(mirror){
      mirror.replaceChildren();
      const style=getComputedStyle(input);
      for(const p of ['padding','borderWidth','font','lineHeight','letterSpacing','wordSpacing','whiteSpace','overflowWrap','textIndent','tabSize'])mirror.style[p]=style[p];
      const text=input.value;
      let at=0;
      for(const issue of issues){
        const i=issue.index;
        if(i==null||text.slice(i,i+issue.token.length)!==issue.token)continue;
        const mark=document.createElement('mark');
        mark.textContent=issue.token;
        mirror.append(text.slice(at,i),mark);at=i+issue.token.length;
      }
      mirror.append(text.slice(at)+'\n');
      input.onscroll=()=>{mirror.scrollTop=input.scrollTop;mirror.scrollLeft=input.scrollLeft;};
      input.onscroll();
    }
    for(const u of issues){
      const line=document.createElement('div');line.className='cp-issue';
      const mark=document.createElement('mark');mark.textContent=u.text;
      line.append(mark,' '+u.why+' ');
      const button=(title,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn';b.textContent=title;b.onclick=fn;line.append(b);};
      for(const key of (bundle ? keys : ['',...keys,'up'])){
        button('Giá '+(key||'đăng'),()=>{
          if(input.value.slice(u.index,u.index+u.token.length)!==u.token)return refresh();
          const slot='{giá'+(key?' '+key:'')+(/x/i.test(u.token)?' mx':'')+'}';
          input.setRangeText(slot,u.index,u.index+u.token.length,'end');
          input.dispatchEvent(new Event('input',{bubbles:true}));input.focus();
          refresh();
        });
      }
      if(ignore)button('Không phải giá',()=>{ignore(u.token);refresh();});
      box.append(line);
    }
  }
  function inspect(conversion){
    const extras=get().map(r=>r.key.toLowerCase()).filter(Boolean);
    show(field,review,conversion?.unsure||[],extras,()=>poPrev(),token=>poEd.ignoredPrices.push(token));
  }
  function saved(b,r){
    const report=r.report;
    if(!report)return;
    for(const [acc,value] of Object.entries(r.captions)){
      if(CaptionCondition.forPost(acc,poEd.captions[acc]||'')!==b.captions[acc])continue;
      if(b.captions[acc]===value)continue;
      poEd.captions[acc]=value;
      if(acc===poCapAcc)field.value=value;
    }
    const current=poCmtPayload();
    for(const k of ['up','first']){
      const name=k+'Texts';
      if(r[name]?.length&&JSON.stringify(current[name])===JSON.stringify(b[name]))$('#pe_'+k).value=r[name].join('\n');
    }
    notice.textContent=report.changed?'Đã đổi '+report.changed+' chỗ giá thành ô giá tự động.':'';
    notice.title=report.details.join('\n');
    poPrev();
  }
  function badge(j){
    if(!j.priceWarnings?.length)return '';
    // Món chưa có giá thì sửa giá, caption không sai.
    if(j.priceWarnings.every(w=>w.missing)&&j.itemId)
      return '<div class="cp-warning">Món chưa có giá <button type="button" class="btn" data-price-id="'+esc(j.itemId)+'">Nhập giá</button></div>';
    return '<div class="cp-warning">Giá cũ trong caption <button type="button" class="btn" data-fix-price="'+Number(j.id)+'">Sửa caption</button></div>';
  }
  let last=0;
  async function control(){
    if(Date.now()-last<15000)return;
    last=Date.now();
    const data=await api('/api/post/price-warnings','GET',null,true).catch(()=>null);
    if(!Array.isArray(data))return;
    const box=$('#ctl_price_notes');
    box.hidden=!data.length;
    box.innerHTML='<h3>Caption còn giá gõ tay hoặc thiếu giá</h3>'+data.map(j=>'<div class="cp-note"><b>'+esc(j.title)+'</b> · '+esc(j.priceWarnings.map(w=>w.text).join(', '))+badge(j)+'</div>').join('');
  }
  document.addEventListener('click',async e=>{
    const btn=e.target.closest('[data-fix-price]');if(!btn)return;
    if(tab!=='post')$('#nav [data-t="post"]').click();
    await loadPost(true);
    const j=PO.jobs.find(j=>j.id===Number(btn.dataset.fixPrice));if(!j)return;
    if(j.kind==='tong'){poSubGo('tong');return window.ptEdit(j);}
    if (!poEdit(j.id)) return;
    const [kind,key]=(j.priceWarnings?.[0]?.field||'cap:'+j.acc).split(':');
    if(kind==='cap')poCapTab(key);
    const el=kind==='cap'?field:$('#pe_'+kind);
    el.closest('details')?.setAttribute('open','');
    el.focus();el.scrollIntoView({block:'center'});
  });
  return {get,init,inspect,saved,badge,control,show};
})();
