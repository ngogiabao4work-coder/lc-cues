'use strict';

window.postRecovery = (() => {
  const endpoint='/api/post/recovery', notice=$('#rc_notice'), live=$('#rc_live');
  const dialog=$('#rc_pause'), duration=$('#rc_duration'), time=$('#rc_time');
  const fields=[$('#rc_auto'),$('#rc_seconds'),$('#rc_hours')];
  let expanded = false, interrupted = false;
  let previous='', writing=false, target='', revision=0;
  function el(tag,text,cls) {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (cls) node.className=cls;
    return node;
  }
  function button(label,action,acc,cls='') {
    const b=el('button',label,'btn '+cls);
    b.type='button';
    b.dataset.action=action;
    b.dataset.acc=acc;
    return b;
  }
  function line(parent,title,detail) {
    const row=el('div','','rc-row'), desc=el('div','','rc-desc');
    desc.append(el('strong',title));
    if (detail) desc.append(el('span',detail));
    row.append(desc);
    parent.append(row);
    return row;
  }
  function countdown() {
    for (const node of notice.querySelectorAll('[data-wake]')) {
      const n=Math.ceil((Number(node.dataset.wake)-Date.now())/1000);
      node.textContent=n<=0?'Đang kiểm tra điều kiện đăng…':n<=90?'Tự tiếp tục sau '+n+' giây':
        'Tiếp tục lúc '+new Date(Number(node.dataset.wake)).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'});
    }
  }
  function render(rows, readRevision=revision) {
    if (writing || readRevision!==revision) return;
    const key=JSON.stringify(rows);
    if (key===previous) return;
    previous=key;
    for (const parent of [notice,live]) {
      const held=parent===notice;
      const list=rows.filter(r=>!!r.type===held);
      parent.replaceChildren();
      parent.hidden=!list.length;
      if (!list.length) {
        if (held) {
          interrupted=false;
          expanded=false;
        }
        continue;
      }
      const title=held ? (list.some(r=>r.type==='crash')?'Phiên đăng bị gián đoạn':'Đã giữ phiên đăng') : 'Phiên đang chạy';
      if (held) {
        const crash=list.some(r=>r.type==='crash');
        if (crash && !interrupted) expanded=true;
        interrupted=crash;
        const toggle=el('button',title+' · '+list.length,'rc-toggle');
        toggle.type='button';
        const update=()=>{
          toggle.setAttribute('aria-expanded',String(expanded));
          notice.classList.toggle('rc-folded',!expanded);
        };
        toggle.onclick=()=>{ expanded=!expanded; update(); };
        parent.append(toggle);
        update();
      }
      const head=line(parent,title,held?'Lượt chưa rõ kết quả sẽ được đối soát.':null);
      if (!held) head.append(button('Lưu phiên và đóng Radar','saveQuit','*'));
      if (list.length>1) {
        if (held && list.some(r=>r.wake)) head.append(button('Tạm dừng tất cả','pause','*'));
        head.append(button(held?'Tiếp tục tất cả':'Tạm dừng tất cả',held?'resume':'pause','*'));
      }
      for (const r of list) {
        const progress=r.total?r.done+'/'+r.total+' nhóm đã xử lý':'Đang chờ';
        const queued=r.queued;
        const row=line(parent,r.name,progress+(queued?' · '+queued+' phiên chờ':''));
        const desc=row.firstChild;
        if (r.total) {
          const bar=el('progress'); bar.max=r.total; bar.value=r.done;
          bar.setAttribute('aria-label',progress); desc.append(bar);
        }
        if (held) {
          const info=el('span',r.why || 'Chờ xác nhận');
          if (r.wake && !r.why) info.dataset.wake=String(r.wake);
          desc.append(info);
          row.append(button(r.wake?'Tiếp tục ngay':'Tiếp tục','resume',r.acc,'pri'));
        }
        row.append(button(held&&!r.wake?'Hẹn giờ':'Tạm dừng','pause',r.acc));
        row.append(button('Huỷ phiên','cancel',r.acc,'danger'));
      }
    }
    countdown();
  }
  async function send(action,acc,extra={}) {
    if (writing) return false;
    writing=true;
    let res;
    try { res=await api(endpoint,'POST',{action,acc,...extra},true); }
    catch (e) { flash(e.message,5500,true); return false; }
    // Bỏ cả kết quả đọc nền bắt đầu trong lúc chờ ghi.
    finally { revision++; writing=false; }
    render(res.rows);
    if (action==='saveQuit') flash('Radar sẽ đóng sau khi lưu phiên.');
    if (action==='settings') flash('Đã lưu cài đặt khôi phục.');
    return true;
  }
  function choose(e) {
    const b=e.target.closest('button[data-action]');
    if (!b || writing) return;
    const {action,acc}=b.dataset;
    if (action==='pause') {
      target=acc;
      $('#rc_title').textContent=acc==='*'?'Tạm dừng tất cả':'Tạm dừng '+b.closest('.rc-row').querySelector('strong').textContent;
      duration.value='0'; time.hidden=true; time.value=''; time.required=false;
      dialog.showModal(); return;
    }
    if (action==='cancel' && !confirm('Huỷ phần còn lại của phiên và hàng đợi của tài khoản này?')) return;
    if (action==='saveQuit' && !confirm('Lưu các phiên và đóng Radar? Lần sau mở lại, bấm Tiếp tục để đăng tiếp.')) return;
    send(action,acc);
  }
  duration.onchange=()=>{ time.required=duration.value==='time'; time.hidden=!time.required; };
  $('#rc_back').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=async e=>{
    e.preventDefault();
    const wake=duration.value==='time'?new Date(time.value).getTime():Number(duration.value)?Date.now()+Number(duration.value)*60000:0;
    if (await send('pause',target,{wake})) dialog.close();
  };
  for (const parent of [notice,live]) parent.addEventListener('click',choose);
  async function loadPrefs() {
    if (!$('#rc_settings').open) return;
    fields.forEach(f=>f.disabled=true);
    try {
      const {prefs,history}=await api(endpoint);
      fields[0].checked=prefs.automatic;
      fields[1].value=String(prefs.seconds);
      fields[2].value=String(prefs.hours);
      $('#rc_history').replaceChildren(...history.map(h=>el('div',new Date(h.at).toLocaleString('vi-VN')+' · '+h.event)));
      if (!history.length) $('#rc_history').textContent='Chưa có phiên khôi phục trong 30 ngày qua.';
      fields.forEach(f=>f.disabled=false);
    } catch { $('#rc_history').textContent='Chưa tải được cài đặt.'; }
  }
  $('#rc_settings').addEventListener('toggle',loadPrefs);
  for (const f of fields) f.onchange=async()=>{
    fields.forEach(node=>node.disabled=true);
    const ok=await send('settings','*',{automatic:fields[0].checked,seconds:Number(fields[1].value),hours:Number(fields[2].value)});
    if (!ok) return loadPrefs();
    fields.forEach(node=>node.disabled=false);
  };
  setInterval(()=>{ if (!notice.hidden) countdown(); },1000);
  return {render, get revision() { return revision; }};
})();
