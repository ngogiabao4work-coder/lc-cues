import {$,$$,main,state,api,html,icon,errors,amount,field,textarea,stock,showSpec,back,
  onSubmit,working,copy,money,date,number,key,parseMoney,readForm,flash,zoom} from '/common.js';

function care(r) {
  return [r.careUntil?'Hỗ trợ đến '+date(r.careUntil):'',r.careText].filter(Boolean)
    .map(text=>`<p>${html(text)}</p>`).join('');
}
const moneyRow=(label,value)=>`<div class="line apart"><span>${label}</span><b>${money(value)}</b></div>`;
function entry(form){
  const b=readForm(form);
  for(const k of ['price','shipping','deposit','paid'])b[k]=parseMoney(b[k])??0;
  return b;
}
export function issue(code){
  const {day}=state.context;
  const ref='LC-'+day.replaceAll('-','')+'-'+key().slice(0,6).toUpperCase();
  main.innerHTML=`<section class="desk">${back('kho','Kho cơ')}
    <h1>Lập hóa đơn</h1>
    ${state.context.cached?'<p class="warn">Mở Kho cơ và đồng bộ lại trước khi lập hóa đơn.</p>':''}
    <form class="columns" id="issue">
      <div class="stack">
        <label class="field">Chọn sản phẩm<select name="code" required><option value="">Chọn mã cơ</option>
          ${state.products.map(p=>`<option value="${html(p.code)}" ${p.code===code?'selected':''}>#${html(p.code)} · ${html(p.name)}</option>`).join('')}</select>
        </label>
        <div class="grid reference">${field('reference','Mã hóa đơn','',ref,true,36)}
          <label class="field">Ngày bán<input type="date" name="day" required value="${day}" max="${day}"></label>
          ${amount('price','Giá bán','',true)}${amount('shipping','Phí giao hàng',0)}
          ${amount('deposit','Đã cọc',0)}${amount('paid','Đã nhận thêm',0)}
        </div>
        <details><summary>Hỗ trợ sau bán</summary>
          <div class="stack compact-stack">
            <label class="field">Hỗ trợ đến ngày<input type="date" name="careUntil"></label>
            ${textarea('careText','Điều kiện hiển thị cho khách','Ví dụ, kiểm tra ren miễn phí tại cửa hàng','',450)}
            <small>Ai mở QR cũng đọc được. Chỉ ghi điều kiện đã thống nhất, tránh thông tin cá nhân.</small>
          </div>
        </details>
      </div>
      <div class="paper stack">
        <h2>Kiểm tra trước khi lưu</h2>
        <div id="summary" class="stack compact-stack" aria-live="polite"></div>
        <small>Khi lưu, sản phẩm sẽ rời kho khả dụng trong Pocket trên máy này.</small>
        ${errors}<button class="btn primary">${icon('qr')} Lưu và tạo hồ sơ QR</button>
      </div>
    </form></section>`;
  const form=$('#issue');
  function preview(){
    const b=entry(form);
    const p=stock(b.code);
    const total=b.price+b.shipping;
    const due=total-b.deposit-b.paid;
    $('#summary').innerHTML=p?`<div class="line simple"><img class="little" alt="" src="${p.photo}"><div><b>${html(p.name)}</b>
      <small>#${html(p.code)} · ${showSpec(p)}</small></div></div>
      ${moneyRow('Tổng cộng',total)}${moneyRow('Đã nhận',b.deposit+b.paid)}
      <div class="total">${due<0?'<span class="warn">Kiểm tra lại khoản đã nhận.</span>':moneyRow('Còn thu',due)}</div>`:'<p>Chọn sản phẩm để xem số tiền còn thu.</p>';
    form.querySelector('button').disabled=!p||due<0||!b.price;
  }
  function select(){
    const price=stock(form.elements.code.value)?.displayPrice;
    form.elements.price.value=price?number(price):'';
    preview();
  }
  form.elements.code.onchange=select;
  form.oninput=preview;
  select();
  onSubmit(form,async()=>{
    const row=await api('record',{...entry(form),catalogRevision:state.catalogRevision});
    if(form.isConnected)location.hash='hoadon/'+row.id;
  });
}
function history(rows){
  return rows.length?`<div class="history"><h3>Lịch sử chăm sóc</h3>
    ${rows.map(s=>`<div><div class="line apart"><b>${html(s.kind)}</b><small>${date(s.day)}</small></div>
    ${s.note?`<p class="minor">${html(s.note)}</p>`:''}</div>`).join('')}</div>`:'';
}
export async function record(id,valid){
  if(state.context.book){
    const status=await api('book/check',{recordId:id});
    if(!valid())return;
    if(status.voided){
      flash('Đơn đã hủy trên Radar. Hồ sơ đã đóng và QR đã khóa.');
      location.hash='hoso';
      return;
    }
  }
  const row=await api('record/'+id);
  if(!valid())return;
  const {receipt:r,qr,token,revision}=row;
  const p=r.product;
  const {demo,day,wifi}=state.context;
  const qrHint=wifi?'Chỉ mở khi cùng Wi-Fi và phiên thử còn chạy.':'Chỉ mở được trên máy tính đang chạy Pocket.';
  main.innerHTML=`<div class="desk receipt">${back('hoso','Hồ sơ')}
    <div class="columns">
      <article class="paper stack" id="bill">
        <div class="line apart"><img class="mark" src="/logo.webp" alt="LC Cues"><div><h1>Phiếu bán hàng</h1>
          <small>${html(r.reference)} · ${date(r.day)}</small></div></div>
        ${demo?'<b class="warn">Bản thử · Dữ liệu minh họa</b>':''}
        <div class="line simple"><img class="little" src="${p.photo}" alt=""><div><h2>${html(p.name)}</h2><small>#${html(p.code)} · ${showSpec(p)}</small></div></div>
        <div class="stack compact-stack">
        ${moneyRow('Giá bán',r.price)}${moneyRow('Phí giao hàng',r.shipping)}${moneyRow('Tổng cộng',r.total)}
        ${moneyRow('Đã cọc',r.deposit)}${moneyRow('Đã nhận thêm',r.paid)}
        <div class="total">${moneyRow('Còn thu',r.due)}</div></div>
        ${care(r)}
        ${qr?`<div class="line simple"><img class="qr" src="${qr}" alt="QR hồ sơ sản phẩm"><div><b>QR tra cứu hồ sơ</b><small>${qrHint}</small></div></div>`:''}
      </article>
      <aside class="stack">
        <button id="print" class="btn primary">${icon('print')} In phiếu có giá hoặc lưu PDF</button>
        <div class="stack compact-stack">
          <h2>Hồ sơ của khách</h2>
          <p class="minor">Khách xem thông số cây, ngày mua, hỗ trợ và lịch sử chăm sóc. Giá và ghi chú riêng chỉ hiện trong Pocket.</p>
          ${token?`<div class="grid"><a href="#cay/${token}" class="btn">Xem và in hồ sơ ${icon('right')}</a>
            <button id="copy-link" class="btn">${icon('copy')} Chép liên kết</button></div>
            <button data-action="revoke" class="textlink">${icon('lock')} Khóa QR</button>`:'<button data-action="renew" class="btn">Cấp QR mới</button>'}
          ${errors}
        </div>
        ${history(row.services)}
        <details><summary>Thêm lần chăm sóc</summary>
          <form class="stack compact-stack" id="service">
            <div class="grid"><label class="field">Ngày<input type="date" name="day" value="${day}" min="${r.day}" max="${day}" required></label>
            <label class="field">Dịch vụ<select name="kind">${['Kiểm tra','Thay đầu tẩy','Vệ sinh','Bảo dưỡng','Đổi ngọn'].map(k=>`<option>${k}</option>`).join('')}</select></label></div>
            ${textarea('note','Ghi chú riêng','','',450)}${errors}<button class="btn">Lưu lần chăm sóc</button>
          </form></details>
        <button data-action="void" class="textlink danger">Hủy phiếu bán hàng</button>
      </aside></div></div>`;
  $('#print').onclick=()=>window.print();
  if(token)$('#copy-link').onclick=e=>copy(row.link,e.currentTarget);
  async function save(action,data={}){
    await api('record/'+id,{...data,revision,action});
    if(!valid())return;
    if(action==='void'){location.hash='hoso';return}
    await record(id,valid);
    if(valid())flash('Đã cập nhật hồ sơ.');
  }
  const prompts={revoke:'Khóa liên kết hiện tại? Mã in trước đây sẽ hết hiệu lực.',void:'Hủy phiếu và khóa QR? Cây sẽ trở lại kho Pocket nếu vẫn có trong danh mục.'};
  $$('[data-action]').forEach(btn=>btn.onclick=()=>{
    const action=btn.dataset.action;
    if(!prompts[action]||confirm(prompts[action]))working($('aside'),btn,()=>save(action));
  });
  onSubmit($('#service'),b=>save('service',b));
}
export async function profile(access,valid){
  const r=await api('profile',{access});
  if(!valid())return;
  const p=r.product;
  main.innerHTML=`<article class="layout profile">
    <button class="portrait" aria-label="Xem ảnh lớn"><img src="${p.photo}" alt="${html(p.name)}"></button>
    <div class="stack">
      <div><img class="mark print-only" src="/logo.webp" alt="LC Cues"><h1>${html(p.name)}</h1><p>#${html(p.code)} · ${showSpec(p)}</p></div>
      ${state.context.demo?'<b class="warn print-only">Bản thử · Dữ liệu minh họa</b>':''}
      <div class="stack compact-stack"><h2>Nhận cây ngày ${date(r.day)}</h2>${care(r)}</div>
      ${history(r.services)}
      <div class="stack compact-stack profile-actions">
        <button class="btn primary" id="swap-again">Hỏi Long về đổi bù ${icon('right')}</button>
        <button class="btn" id="save-profile">${icon('print')} In hoặc lưu hồ sơ PDF</button>
      </div>
    </div></article>`;
  $('#save-profile').onclick=()=>window.print();
  $('.portrait').onclick=()=>zoom(p.photo,p.name);
  $('#swap-again').onclick=()=>{
    sessionStorage.setItem('lc-swap',p.name);
    location.hash='gui/doi';
  };
}
