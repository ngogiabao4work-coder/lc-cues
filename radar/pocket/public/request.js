import {$,state,html,money,icon,field,textarea,key,dialog,panel,onSubmit,errors,api,copy,formatCode,stock,dataNote} from '/common.js';

export const consent=()=>state.context.web?'<label class="line"><input type="checkbox" name="consent" required>Đồng ý để LC Cues liên hệ về yêu cầu này. Chỉ dùng dữ liệu mẫu.</label>':'';
export function inquiry(codes,need,budget=0){
  const requestKey=state.context.web?crypto.randomUUID():key();
  const items=codes.map(stock).filter(Boolean);
  dialog(codes.length?'Hỏi Long về lựa chọn này':'Nhờ Long tìm giúp',`
    <form id="question" class="stack">
      ${items.map(p=>`<div class="line simple"><img class="little" src="${p.photo}" alt=""><div>${html(p.name)} <small>#${html(p.code)}</small><b>${money(p.displayPrice)}</b></div></div>`).join('')}
      ${field('contact','Zalo hoặc tên Messenger','Để Long liên hệ lại',state.context.demo?'Khách mẫu':'',true)}
      ${textarea('need','Điều bác muốn hỏi','Ví dụ, em muốn xem thêm ảnh ren',need)}
      ${consent()}${errors}
      <button class="btn primary">${icon('chat')} Gửi vào ${state.context.web?'hộp thư web':'Pocket'}${state.context.demo?' thử nghiệm':''}</button>
      <button type="button" class="btn" id="copy-question">${icon('copy')} Chép lời nhắn</button>
      <small>${dataNote()}. Long sẽ xem yêu cầu trong hộp thư.</small>
    </form>`);
  const form=$('#question',panel);
  $('#copy-question',form).onclick=e=>copy([items.map(p=>p.name+' (#'+p.code+')').join(' + '),form.elements.need.value].filter(Boolean).join('\n'),e.currentTarget);
  onSubmit(form,async b=>{
    const row=await api('request',{key:requestKey,kind:'find',contact:b.contact,codes,need:b.need,budget,
      consent:b.consent==='on',catalogRevision:state.catalogRevision});
    if(form.isConnected)success(row.id);
  });
}
export function success(id) {
  if(state.context.web){
    dialog('Đã nhận yêu cầu thử',`<div class="stack"><p>Phiếu đã vào hộp thư web cục bộ.</p>
      ${state.context.owner?`<a class="btn primary" href="#web/${html(id)}">Mở phiếu web</a>`:''}
      <a class="btn" id="finish" href="#chon">Tiếp tục chọn cơ</a></div>`);
    $('#finish').onclick=()=>panel.close();
    return;
  }
  dialog('Đã lưu yêu cầu '+formatCode(id),`<div class="stack">
    <p>${state.context.demo?'Phiếu đã vào hộp thư thử nghiệm của Pocket.':'Long đã nhận được thông tin bác gửi.'}</p>
    ${state.context.owner?`<a class="btn primary" href="#phieu/${id}">Xem phiếu trong Pocket ${icon('right')}</a>`:''}
    <a class="btn" id="finish" href="#chon">Tiếp tục chọn cơ</a></div>`);
  $('#finish').onclick=()=>panel.close();
}
