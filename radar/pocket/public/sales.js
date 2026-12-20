import {$,$$,api,dialog,errors,html,icon,money,panel,showSpec,working} from '/common.js';

const fold=text=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase();
const productLink=code=>'https://lccues.com/p/'+encodeURIComponent(code)+'/';

export function setReply(text) {
  const reply=$('#edit [name=reply]');
  if(!reply)return false;
  if(reply.value.trim()&&reply.value!==text&&!confirm('Thay nội dung lời nhắn đang soạn?'))return false;
  reply.value=text;
  reply.setSelectionRange(0,0);
  reply.focus();
  reply.scrollTop=0;
  return true;
}

function message(items){
  const lines=['Bác xem thử '+(items.length>1?'mấy món này':'món này')+' bên em nhé.'];
  for(const p of items){
    const price=p.displayPrice?money(p.displayPrice):'em kiểm tra giá rồi báo bác';
    lines.push(`#${p.code} · ${p.name} · ${price}\n${productLink(p.code)}`);
  }
  lines.push('Bác muốn xem kỹ phần nào để em chụp thêm cho bác ạ?');
  return lines.join('\n\n');
}

export async function compose(lead,valid){
  const {products}=await api('catalog');
  if(!valid())return;
  const selected=new Set(lead.codes.filter(code=>products.some(p=>p.code===code)).slice(0,3));
  const budget=lead.budget;
  const inRange=p=>p.displayPrice&&(!budget||p.displayPrice<=budget)&&p.displayPrice>=(lead.min||0);
  const candidates=products.slice().sort((a,b)=>Number(selected.has(b))-Number(selected.has(a))||
    Number(inRange(b))-Number(inRange(a))||(a.displayPrice||Infinity)-(b.displayPrice||Infinity));
  dialog('Gợi ý từ kho',`<div class="stack compact-stack">
    <input id="lookup" type="search" aria-label="Tìm trong kho" placeholder="Tên, mã cơ hoặc ren">
    ${budget?`<label class="line"><input type="checkbox" id="in-budget" ${selected.size?'':'checked'}>Trong tầm ${money(budget)} mỗi món</label>`:''}
    <div id="choices"></div>
    <div class="stack compact-stack sales-footer">
      <span id="selection" class="minor"></span>
      ${errors}
      <button id="draft" class="btn primary">${icon('chat')} Soạn lời nhắn kèm link</button>
    </div>
  </div>`,'sales');
  const list=$('#choices');
  const draft=$('#draft');
  function sync(){
    const codes=[...selected].map(code=>'#'+code);
    $('#selection').textContent=codes.length?'Đã chọn '+codes.join(', '):'Chọn tối đa 3 món để giới thiệu cho khách.';
    for(const box of $$('input',list))box.disabled=selected.size>=3&&!box.checked;
    draft.disabled=!selected.size;
  }
  function filter(){
    const q=fold($('#lookup').value.trim().replace(/^#/,''));
    const rows=candidates.filter(p=>selected.has(p.code)||(
      (!$('#in-budget')?.checked||inRange(p))&&fold([p.code,p.name,p.brand,p.joint,p.type].join(' ')).includes(q)
    ));
    list.innerHTML=rows.map(p=>`<label class="pick">
      <input type="checkbox" value="${html(p.code)}" ${selected.has(p.code)?'checked':''}>
      <img src="${p.photo}" class="little" loading="lazy" alt="">
      <span>${html(p.name)}<small>#${html(p.code)} · ${showSpec(p)}</small></span>
      <b>${money(p.displayPrice)}</b></label>`).join('')||'<p>Thử đổi từ khóa hoặc mức giá.</p>';
    sync();
  }
  $('#lookup').oninput=filter;
  if($('#in-budget'))$('#in-budget').onchange=filter;
  list.onchange=e=>{
    if(e.target.checked)selected.add(e.target.value);
    else selected.delete(e.target.value);
    sync();
  };
  filter();
  draft.onclick=()=>working(panel,draft,async()=>{
    const current=await api('catalog');
    if(!valid()||!draft.isConnected||!panel.open)return;
    const items=[...selected].map(code=>current.products.find(p=>p.code===code));
    if(items.some(p=>!p||p.displayPrice!==products.find(item=>item.code===p.code).displayPrice)){
      throw Error('Kho vừa đổi. Mở lại danh sách để chọn đúng giá và mã.');
    }
    if(!items.length)return;
    if(setReply(message(items))){
      panel.close();
      $('#edit [name=reply]').focus();
    }
  });
}
