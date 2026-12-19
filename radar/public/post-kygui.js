/* v4.3.17: 🗂 Sắp xếp thư mục Drive – xem trước danh sách đổi tên, bấm làm, hoàn tác được */
(() => {
  const dlg = () => $('#pw_dlg'), body = () => $('#pw_dBody');
  const close = () => { dlg().hidden = true; };
  async function open() {
    dlg().hidden = false; body().innerHTML = '<p class="mut">Đang xem các thư mục…</p>';
    let r; try { r = await api('/api/drive/reorg'); } catch (e) { body().innerHTML = `<p class="warnline">${esc(e.message)}</p><button class="btn" data-x>Đóng</button>`; $('#pw_dBody [data-x]').onclick = close; return; }
    const moves = r.ops.filter(o => o.op === 'move' && !o.file), files = r.ops.filter(o => o.file), mk = r.ops.filter(o => o.op === 'mkdir');
    const row = o => `<li style="margin:var(--s-3px) 0"><span class="mut">${esc(o.from || '')}</span>${o.from ? ' → ' : ''}<b>${esc(o.to)}</b> <span class="mut" style="font-size:var(--fs-sm)">· ${esc(o.why || '')}</span></li>`;
    body().innerHTML = `<h3 id="pw_dT" style="margin-top:0">${svgIco('folder-tree')} Sắp xếp thư mục Drive</h3>
      <p class="mut" style="font-size:var(--fs-sm)">Thư mục món đổi thành <b>&lt;STT&gt; &lt;tên món Notion&gt;</b> (STT = cột Notion tự đánh theo thứ tự nhập). Ký gửi đánh <b>K01, K02…</b>. Chỉ đổi tên / chuyển chỗ / tạo thư mục – <b>không xoá ảnh nào</b>, làm xong có nút hoàn tác.</p>
      ${r.noStt ? '<p class="warnline">App chưa đọc được cột STT trên Notion – bấm “Đồng bộ Notion” rồi mở lại.</p>' : ''}
      ${!r.ops.length ? '<p><b>Mọi thư mục đã đúng thứ tự rồi.</b></p>' : `<p><b>${moves.length}</b> thư mục đổi tên / chuyển chỗ · <b>${mk.length}</b> thư mục tạo mới${files.length ? ` · <b>${files.length}</b> ảnh gom vào thư mục con` : ''}</p>`}
      <div style="max-height:46vh;overflow:auto;font-size:var(--fs-sm);border:1px solid var(--line);border-radius:var(--r-panel);padding:var(--s-6px) var(--s-10px)">
        ${moves.length ? `<b>Đổi tên / chuyển chỗ</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${moves.map(row).join('')}</ul>` : ''}
        ${mk.length ? `<b>Tạo mới</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${mk.map(row).join('')}</ul>` : ''}
        ${files.length ? `<b>Gom ảnh</b><ul style="margin:var(--s1) 0 var(--s2);padding-left:var(--s-18px)">${files.slice(0, 20).map(row).join('')}${files.length > 20 ? `<li>… và ${files.length - 20} ảnh nữa</li>` : ''}</ul>` : ''}
        ${r.notes.length ? `<b>Để nguyên – em xem giúp</b><ul style="margin:var(--s1) 0;padding-left:var(--s-18px)">${r.notes.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s-10px)">
        <div>${r.logs.length ? `<button class="btn" data-undo="${esc(r.logs[0])}">↩️ Hoàn tác lần sắp xếp gần nhất</button>` : ''}</div>
        <div class="row" style="gap:var(--s2)"><button class="btn" data-x>Đóng</button>${r.ops.length && !r.noStt ? '<button class="btn pri" data-go>Sắp xếp ngay</button>' : ''}</div></div>`;
    $('#pw_dBody [data-x]').onclick = close;
    const go = $('#pw_dBody [data-go]');
    if (go) go.onclick = ButtonUI.action(async () => { go.disabled = true; go.textContent = 'Đang sắp xếp…';
      try { const x = await api('/api/drive/reorg', 'POST'); flash(x.error ? 'Làm được ' + x.done + '/' + x.total + ' – ' + x.error : `Đã sắp xếp ${x.done} thư mục ✓`); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); go.disabled = false; go.textContent = 'Sắp xếp ngay'; } });
    const un = $('#pw_dBody [data-undo]');
    if (un) un.onclick = ButtonUI.action(async () => { if (!confirm('Đổi tên các thư mục về như trước lần sắp xếp gần nhất?')) return; un.disabled = true;
      try { const x = await api('/api/drive/reorg/undo', 'POST', { log: un.dataset.undo }); flash(`Đã hoàn tác ${x.undone}/${x.total}` + (x.error ? ' – ' + x.error : '')); close(); window.pwLoad && pwLoad(); }
      catch (e) { flash('Lỗi: ' + e.message); un.disabled = false; } });
  }
  const init = () => { const b = $('#pw_reorg'); if (b) b.onclick = ButtonUI.action(open); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

// Dùng lại màn hình cho liên kết cũ #post/wait/kg và kết quả Khớp hàng.
(() => {
  const panel=document.createElement('div');
  panel.className='kg-panel';
  const dlg=document.createElement('dialog');
  dlg.className='kg-dialog';
  document.body.append(dlg);
  const cash=n=>n==null?'—':Number(n).toLocaleString('vi-VN')+' đ';
  const time=t=>t?new Date(t).toLocaleString('vi-VN',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'}):'—';
  const sum=(rows,key)=>rows.reduce((n,r)=>n+(r[key]||0),0);
  const profit=r=>r.state==='sold' && r.final && r.due ? r.final-r.due : null;
  const pending=r=>r.state==='sold' && !r.paidAt;
  let data,seq=0,mode='items',owner='',query='',status='',busy=false;
  const alias=name=>data.owners.find(o=>o.name===name)?.alias || name;
  const btn=(action,id,text,pri=false)=>`<button type="button" class="btn${pri?' pri':''}" data-kg="${action}" data-id="${esc(id)}">${text}</button>`;
  const meta=r=>`<small>${esc(r.code)} · ${esc(alias(r.owner))}</small>`;
  const summary=rows=>{
    const sold=rows.filter(r=>r.state==='sold');
    return {sold:sold.length,open:rows.filter(r=>r.state==='open').length,
      debt:sum(sold.filter(pending),'due'),profit:sold.reduce((n,r)=>n+(profit(r)||0),0)};
  };
  function draw() {
    const {rows,owners}=data;
    const nav=[['items','Sản phẩm'],['owners','Người gửi'],['ledger','Đối soát']];
    const filters=[['','Còn hàng'],['active','Đang đăng'],['wait','Chờ đăng'],['sold','Đã bán'],['returned','Đã trả chủ']];
    panel.innerHTML=`<div class="kg-line"><h2>Ký gửi</h2>${btn('sync','','Đồng bộ Drive')}</div>
      <div class="kg-line"><div class="chips">${nav.map(([id,title])=>`<button type="button" data-kg="tab" data-id="${id}" class="${mode===id?'on':''}" aria-pressed="${mode===id}">${title}</button>`).join('')}</div>
      <small id="kg_per">Ký gửi hôm nay <b>${data.today}/${data.total}</b> lượt gửi · Mục tiêu 1/8</small></div>
      ${data.err?`<p class="warnline">${esc(data.err)}</p>`:''}
      ${mode==='owners'?'':`<div class="kg-filters">
        <input type="search" aria-label="Tìm ký gửi" placeholder="Tìm tên hoặc mã KG" value="${esc(query)}">
        <select aria-label="Người gửi"><option value="">Tất cả người gửi</option>${owners.map(o=>`<option value="${esc(o.name)}" ${owner===o.name?'selected':''}>${esc(o.alias||o.name)}</option>`).join('')}</select>
        ${mode==='items'?`<select aria-label="Trạng thái">${filters.map(([v,t])=>`<option value="${v}" ${v===status?'selected':''}>${t}</option>`).join('')}</select>`:''}</div>`}
      <div class="kg-content"></div>
      <div class="kg-line kg-foot"><small>Quét Drive · ${time(data.at)}</small><small>${esc(data.backup.err||('Kiểm tra sao lưu riêng · '+time(data.backup.at)))}</small></div>`;
    const input=panel.querySelector('input');
    if(input) {
      input.oninput=()=>{query=input.value;content();};
      const [people,states]=panel.querySelectorAll('select');
      people.onchange=()=>{owner=people.value;content();};
      if(states)states.onchange=()=>{status=states.value;content();};
    }
    content();
  }
  function content() {
    const rows=data.rows.filter(r=>(!owner||r.owner===owner) && (r.code+' '+r.name+' '+alias(r.owner)).toLowerCase().includes(query.toLowerCase().trim()));
    const box=panel.querySelector('.kg-content');
    let html='';
    if(mode==='items') {
      const list=rows.filter(r=>status==='active'?r.state==='open'&&r.job?.active:status==='wait'?r.state==='open'&&!r.job?.active:r.state===(status||'open'));
      html=list.map(r=>{
        const j=r.job;
        const badge=r.state==='returned'?'Đã trả chủ':r.state==='sold'?'Đã bán':j?.active?'Đang đăng':[!r.price&&'Thiếu giá bán',!j?.caps&&'Chưa có caption'].filter(Boolean).join(' · ')||'Đang tắt';
        const src=r.photos.length?'/drive-photo?dir='+encodeURIComponent(r.dir)+'&f='+encodeURIComponent(r.photos[0]):'';
        return `<article class="kg-product pw-card pw-item-card" data-match-stock="${j?'kg:'+j.id:''}">
          ${src?`<img loading="lazy" alt="" src="${esc(src)}">`:'<span class="kg-nophoto">Chưa có ảnh</span>'}
          <div class="kg-main"><b>${esc(r.name)}</b>${meta(r)}
          <small>${r.missing?'Mất liên kết Drive':r.nPhotos+' ảnh'} · ${badge} · ${r.today} lượt hôm nay</small></div>
          <div class="kg-money"><b>${cash(r.price||null)}</b><small>Hoàn về ${cash(r.due)}</small></div>
          <div class="kg-buttons">${r.state==='open'?btn('edit',r.id,'Chi tiết')+
            (j?`<button type="button" class="btn" data-kg="compose" data-id="${r.id}" data-kged="${j.id}">Sửa bài</button>`:
            r.nPhotos?btn('compose',r.id,'Tạo bài',true):'')+
            (j?.active?btn('active',r.id,'Tạm dừng'):j?.caps&&j.images&&r.price?btn('active',r.id,'Bật đăng',true):'')
            :r.state==='sold'?btn('tab','ledger','Đối soát'):`<small>${time(r.closedAt)}</small>`}</div>
        </article>`;
      }).join('');
    } else if(mode==='owners') {
      html=data.owners.map(o=>{
        const info=summary(data.rows.filter(r=>r.owner===o.name));
        return `<div class="kg-line kg-row"><div class="kg-main"><b>${esc(o.alias||o.name)}</b><small>${esc(o.contact||o.name)} · ${info.open} còn hàng · ${info.sold} đã bán</small></div>
          <div class="kg-money"><b>${cash(info.debt)}</b><small>Cần trả chủ</small></div>
          <div class="kg-buttons">${btn('owner',o.name,'Thông tin')}${btn('view',o.name,'Xem hàng')}${btn('debt',o.name,'Đối soát')}</div></div>`;
      }).join('');
    } else {
      const sold=rows.filter(r=>r.state==='sold').sort((a,b)=>Number(!!a.paidAt)-Number(!!b.paidAt)||b.closedAt-a.closedAt);
      const info=summary(sold);
      if(sold.length)html=`<div class="kg-line kg-totals"><div><small>Chưa thanh toán</small><b>${cash(info.debt)}</b></div><div><small>Đã trả chủ</small><b>${cash(sum(sold.filter(r=>r.paidAt),'due'))}</b></div><div><small>Lãi gộp</small><b>${cash(info.profit)}</b></div></div>`+
        sold.map(r=>`<div class="kg-line kg-row"><div class="kg-main"><b>${esc(r.name)}</b>${meta(r)}<small>Bán ${time(r.closedAt)} · ${cash(r.final)} · Lãi ${cash(profit(r))}</small></div>
        <div class="kg-money"><b>${cash(r.due)}</b><small>${r.paidAt?'Đã trả '+time(r.paidAt):'Cần trả chủ'}</small></div>
        ${pending(r)&&r.due?btn('paid',r.id,'Ghi đã trả'):''}</div>`).join('');
    }
    box.innerHTML=html||`<p class="mut">${mode==='ledger'?'Chưa có giao dịch bán phù hợp.':!data.rows.length?'Đặt ảnh trong Ký Gửi / Người gửi / Tên món rồi chọn Đồng bộ Drive.':'Không có kết quả phù hợp.'}</p>`;
  }
  function detail(r,o) {
    const input=(field,title,value='')=>`<label>${title}<input name="${field}" value="${esc(value??'')}" maxlength="160"></label>`;
    dlg.innerHTML=`<form><div class="kg-line"><h3>${esc(o?o.name:r.code+' · '+alias(r.owner))}</h3>${btn('close','','Đóng')}</div>
      ${o?input('alias','Tên hiển thị',o.alias)+input('contact','Liên hệ',o.contact):
      input('name','Tên sản phẩm',r.name)+`<div class="kg-line">${input('price','Giá đăng bán',r.price||'')}${input('due','Hoàn về chủ',r.due||'')}</div>
      <small id="kg_margin"></small>
      ${!r.due && r.suggested?btn('suggest','','Dùng gợi ý hoàn về '+cash(r.suggested)):''}
      <small>${esc(r.dir)} · Lần gửi gần nhất ${time(r.last)}</small>`}
      <label>Ghi chú riêng<textarea name="note" rows="2" maxlength="1000">${esc((o||r).note)}</textarea></label>
      <div class="kg-line">${o?'':btn('return',r.id,'Trả chủ')+btn('sell',r.id,'Đã bán')}<button type="submit" class="btn pri">Lưu</button></div>
      <p role="alert"></p></form>`;
    const form=dlg.querySelector('form');
    if(r){
      const margin=()=>{
        const a=saleInput.priceVnd(form.elements.price.value),b=saleInput.priceVnd(form.elements.due.value);
        $('#kg_margin').textContent=a&&b?'Lãi dự kiến '+cash(a-b):'Nhập tiền theo đồng hoặc viết 2tr5, 950k.';
      };
      form.oninput=margin; margin();
      const suggest=dlg.querySelector('[data-kg=suggest]');
      if(suggest)suggest.onclick=()=>{form.elements.due.value=r.suggested;margin();};
      const closeItem=async action=>{
        if(!form.reportValidity())return;
        const values=Object.fromEntries(new FormData(form));
        if(action==='sell'&&!saleInput.priceVnd(values.due))throw Error('Cần giá hoàn về trước khi bán.');
        const final=action==='sell'?prompt('Giá bán thực tế (đồng)',values.price):null;
        if(action==='sell'&&final===null)return;
        if(action==='sell'&&!saleInput.priceVnd(final))throw Error('Giá bán thực tế không hợp lệ.');
        if(!confirm(action==='sell'?'Ghi bán '+r.code+' với giá '+cash(saleInput.priceVnd(final))+' và ngừng đăng? Cần trả chủ '+cash(saleInput.priceVnd(values.due))+'.':'Trả '+r.code+' cho chủ và ngừng đăng? Ảnh và lịch sử vẫn giữ nguyên.'))return;
        await change(r,action,{...values,final});
      };
      for(const action of ['sell','return'])dlg.querySelector('[data-kg='+action+']').onclick=()=>run(()=>closeItem(action));
    }
    dlg.querySelector('[data-kg=close]').onclick=()=>dlg.close();
    form.onsubmit=e=>{e.preventDefault();run(()=>change(o||r,o?'owner':'edit',Object.fromEntries(new FormData(form))));};
    dlg.showModal();
  }
  async function change(row,action,extra={}) {
    await api('/api/consign/change','POST',{action,id:row.id,owner:row.name,rev:row.rev,expected:row.price,updatedAt:row.job?.updatedAt,...extra},true);
    dlg.close();
    if(action==='sell') {mode='ledger';query='';}
    flash('Đã lưu');
    await load();
  }
  async function run(fn) {
    if(busy)return;
    busy=true;
    try {await fn();} catch(e) {
      if(dlg.open)dlg.querySelector('[role=alert]').textContent=e.message;
      else flash(e.message,5000,true);
    } finally {busy=false;}
  }
  panel.onclick=e=>{
    const b=e.target.closest('button[data-kg]');
    if(!b)return;
    const {kg,id}=b.dataset;
    const row=data.rows.find(r=>r.id===+id);
    run(async()=>{
      if(kg==='tab'||kg==='view'||kg==='debt'){
        mode=kg==='tab'?id:kg==='view'?'items':'ledger';
        query=status='';owner=kg==='tab'?'':id; draw();
      }else if(kg==='sync')await ButtonUI.run(b,()=>load(true));
      else if(kg==='edit')detail(row);
      else if(kg==='owner')detail(null,data.owners.find(o=>o.name===id));
      else if(kg==='compose'){
        if (!row.job && poEd) {
          if (!poLeaveDraft()) return;
          poEdClose();
        }
        const job=row.job||await ButtonUI.run(b,()=>api('/api/consign/create','POST',{id:row.id},true));
        await loadPost(); poEdit(job.id);
      }else if(kg==='active'){
        await api('/api/post/job/active','POST',{id:row.job.id,on:!row.job.active},true);
        await load();
      }else if(kg==='paid'&&confirm('Xác nhận em đã trả '+cash(row.due)+' cho '+alias(row.owner)+' · '+row.code+'? Chỉ ghi sổ, không chuyển tiền.')){
        await change(row,'paid');
      }
    });
  };
  async function load(sync=false) {
    const token=++seq;
    const box=poSub==='wait'?$('#pw_kg'):$('#kg_home');
    if(panel.parentElement!==box){box.append(panel);panel.innerHTML='<p class="mut">Đang đọc ký gửi…</p>';}
    try {
      const result=await api(sync?'/api/consign/sync':'/api/consign',sync?'POST':'GET',sync?{}:null,true);
      if(token!==seq)return;
      data=result;
      navBadge($('#pw_kgN'),data.rows.filter(r=>r.state==='open').length,'món ký gửi');
      draw();
      window.pwRevealMatch(true);
    }catch(e){if(token===seq)panel.innerHTML='<p class="mut">Không tải được. Bấm lại Ký gửi để thử lại. '+esc(e.message)+'</p>';}
  }
  window.kgOpen=()=>load();
  window.kgLedger=selectedOwner=>{
    mode='ledger';
    owner=selectedOwner;
    query=status='';
    show('post','kg');
  };
  window.pwSelectSide=side=>{
    for(const b of $$('#pw_side button')) {
      b.classList.toggle('on',b.dataset.s===side);
      b.setAttribute('aria-pressed',String(b.dataset.s===side));
    }
    $('#pw_root').classList.toggle('pw-kgmode',side==='kg');
    $('#pw_kg').hidden=side!=='kg';
    if(side==='kg'){mode='items';owner=query=status='';}
  };
  for(const b of $$('#pw_side button'))b.onclick=()=>show('post','wait',b.dataset.s);
  window.pwKgReload=()=>!$('#pw_kg').hidden && load();
  const orig=window.pwLoad;
  window.pwLoad=(source,quiet)=>{
    if(!$('#pw_kg').hidden)load();
    return orig(source,quiet);
  };
})();
