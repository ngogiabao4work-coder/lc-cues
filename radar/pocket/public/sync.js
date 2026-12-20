import {$,api,html,money,icon,working,state,dialog,panel,errors} from '/common.js';

async function demoOrder(valid){
  const order=await api('order-demo');
  if(!valid())return;
  const {input,revision,catalogRevision}=order;
  dialog('Đơn Radar mẫu',`<div class="stack" id="demo-order">
    <div><b>#${html(input.code)} · ${html(order.name)}</b>
      <small>${html(input.reference)} · Dữ liệu minh họa</small></div>
    <div class="line apart">Giá chốt<b>${money(input.price)}</b></div>
    <div class="line apart">Đã cọc<b>${money(input.deposit)}</b></div>
    <div class="line apart">Phí giao hàng<b>${money(input.shipping)}</b></div>
    <div class="line apart">Còn thu COD<b>${money(order.due)}</b></div>
    <small>Tạo hồ sơ sẽ đánh dấu cây đã bán trong phiên thử này. Mở lại cùng đơn sẽ dùng hồ sơ đã tạo.</small>
    ${errors}<button class="btn primary" id="create-demo">Mở hồ sơ QR</button>
  </div>`);
  const button=$('#create-demo');
  button.onclick=()=>working($('#demo-order'),button,async()=>{
    const saved=await api('order-demo',{revision,catalogRevision});
    if(valid()&&panel.open&&button.isConnected)location.hash='hoadon/'+saved.id;
  });
}

const time=ts=>new Date(ts).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour12:false});
function reasons(list){
  return list.map(row=>`<div class="line apart"><b>#${html(row.code)}</b><span>${html(row.reason)}
    ${Object.hasOwn(row,'before')?money(row.before)+' → '+money(row.after):''}</span></div>`).join('');
}
export async function syncPanel(valid,refreshStock){
  const root=$('#inventory-sync');
  if(!root)return;
  function render({lastGood,metadata:m,fresh,error,busy}){
    root.innerHTML=`<div class="line apart">
      <div><strong>${m?'Khớp '+m.matched+' mã':'Đối chiếu kho'}</strong>
        <small>${m?'Radar '+m.radar+' · Website '+m.web+' · '+time(lastGood):'Đang chờ dữ liệu từ Radar và lccues.com'}</small>
      </div>
      <button type="button" class="btn" id="sync-now">${icon('reload')} ${busy?'Đang đồng bộ…':'Đồng bộ kho'}</button>
    </div>
    ${!busy&&!fresh&&error?`<p class="warn" role="alert">${html(error)} ${m?'Đang xem bản đã lưu.':''}</p>`:''}
    ${m&&!m.holds?'<small>Website chưa cung cấp trạng thái giữ chỗ. Hóa đơn ở đây chỉ dùng thử.</small>':''}
    ${m&&(m.conflicts.length||m.changes.length)?`<details><summary>${m.conflicts.length} mã cần đối chiếu · ${m.changes.length} thay đổi</summary>
      <div class="stack compact-stack">${reasons(m.conflicts)}${reasons(m.changes)}</div></details>`:''}
    ${state.context.web&&fresh&&m.matched?'<button type="button" id="try-order" class="textlink">Xem đơn Radar mẫu '+icon('right')+'</button>':''}
    ${errors}`;
    const order=$('#try-order',root);
    if(order)order.onclick=()=>working(root,order,()=>demoOrder(valid));
    const button=$('#sync-now',root);
    button.onclick=()=>working(root,button,async()=>{
      button.textContent='Đang đối chiếu…';
      try{
        const next=await api('sync',{});
        if(!valid())return;
        await refreshStock();
        if(valid())render(next);
      }finally{
        if(button.isConnected)button.textContent='Đồng bộ lại';
      }
    });
  }
  const report=await api('sync');
  if(valid())render(report);
  if(valid()&&report.busy)$('#sync-now',root).click();
}
