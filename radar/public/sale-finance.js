'use strict';

(() => {
  const el = id => document.getElementById('sf_'+id);
  const cash = value => value==null ? 'Chưa rõ' : value.toLocaleString('vi-VN')+' đ';
  const channel = {facebook:'Facebook',zalo:'Zalo',store:'Cửa hàng'};
  const delivery = {new:'Chưa giao',shipping:'Đang giao',delivered:'Đã giao',returned:'Đã hoàn hàng',cancelled:'Đã hủy'};
  const waitingForSync = 'Đã hoàn đơn · Chờ đồng bộ Notion';
  const btn = (action,label,primary=false) =>
    `<button type="button" class="btn${primary?' pri':''}" data-finance="${action}">${label}</button>`;
  function actions(p) {
    const buttons = [];
    if (p.delivery==='new') buttons.push(btn('ship','Đang giao'));
    if (p.delivery!=='delivered') buttons.push(btn('deliver','Đã giao'));
    if (!p.receivedAt && p.method==='unknown' && p.left>0) buttons.push(btn('cod','Chờ COD'));
    if (!p.receivedAt && p.left>0) buttons.push(btn('receive','Đã nhận '+cash(p.left),true));
    buttons.push(btn('expense','Thêm chi phí'));
    return buttons.join('');
  }
  function paint(box,order) {
    const p = order.payment;
    const identity = [order.id,p.revision,order.canCancel,order.notionState,order.cancelledAt,
      p.trade?.status,p.trade?.price,p.trade?.resaleProfit].join('/');
    if (box.firstElementChild && box.dataset.key===identity) return;
    const previous = box.querySelector('.sf-bill');
    const receipt = el('receipt');
    const samePayment = box.dataset.payment===order.id+'/'+p.revision;
    box.dataset.payment=order.id+'/'+p.revision;
    box.dataset.key=identity;
    const undo = order.notionState.startsWith('undo_');
    const active = !order.cancelledAt && !undo;
    const state = undo ? waitingForSync : delivery[p.delivery];
    const paid = p.receivedAt ? 'Đã nhận đủ' : p.method==='cod' ? 'Chờ COD' : 'Chưa đối chiếu';
    const info = [channel[p.channel],p.contact,state,active && paid].filter(Boolean);
    const summary = active ? [order.deposit && 'Đã cọc '+cash(order.deposit),p.ship && 'Phí giao '+cash(p.ship),
      'Đã nhận '+cash(p.received),'Còn thu '+cash(p.left)] : [];
    if (p.expense) summary.push('Chi phí '+cash(p.expense));
    const t = p.trade;
    let trade = '', controls = '';
    if (active && t) {
      const resale = t.status==='Đã bán'
        ? 'Cây đổi đã bán '+cash(t.price)+' · Lãi bán lại '+cash(t.resaleProfit)
        : 'Giá đăng '+cash(t.price)+' · Lãi dự kiến bán lại '+cash(t.expected);
      trade = `<p>Cây đổi · ${esc(t.name)} · ${cash(t.value)} · Khách bù ${cash(t.difference)}</p>
        <p>Lãi đơn gốc ${cash(t.realized)} · ${resale}</p>`;
    }
    if (active) {
      const canUndo = order.canCancel || order.notionState==='sent';
      controls = `<div class="row">${actions(p)}${canUndo ? btn('return',p.delivery==='new'?'Hủy đơn':'Hoàn hàng') : ''}</div>`;
      if (order.unified) controls += `<div class="row sf-bill">
        <select name="template" aria-label="Mẫu hóa đơn"><option value="bien-nhan">A · Kem xanh có ảnh</option>
          <option value="chuan">B · Tối giản</option><option value="the-san-pham">C · Đen vàng có ảnh</option></select>
        <label><input type="checkbox" name="hidePrice"> Che giá</label>${btn('invoice','Xuất hóa đơn',true)}
        </div><div id="sf_receipt"></div>`;
    } else if (['undo_queued','undo_blocked'].includes(order.notionState)) controls=btn('retry','Thử lại hoàn đơn');
    box.innerHTML=`<b>${esc(info.join(' · '))}</b><p>${esc(summary.filter(Boolean).join(' · '))}</p>${trade}${controls}`;
    const next=box.querySelector('.sf-bill');
    if (next && previous) {
      next.replaceWith(previous);
      if (samePayment && receipt) el('receipt').replaceWith(receipt);
    }
  }
  document.getElementById('sr_finance').addEventListener('change',()=>el('receipt')?.replaceChildren());

  function reference(ref) {
    const [kind,id]=ref.split(':');
    if (kind==='o') return 'Đơn #'+id;
    if (kind==='k') return 'KG'+id.padStart(3,'0');
    if (kind==='h') return 'Cọc #'+id;
    return 'Giao dịch cũ · '+ref.slice(2);
  }
  async function change(action,p) {
    const payload = {ref:p.ref,revision:p.revision,action};
    if (action==='return') {
      payload.reason=prompt('Lý do hoàn '+reference(p.ref));
      if (!payload.reason?.trim()) return false;
      const refund=p.received ? ' và đã hoàn '+cash(p.received)+' cho khách' : '';
      if (!confirm('Xác nhận đã nhận lại cây ký gửi'+refund+'? Bài sẽ ở trạng thái tắt.')) return false;
      payload.confirm=true;
    }
    if (action==='receive') {
      if (!confirm('Đã nhận thêm '+cash(p.left)+' cho '+reference(p.ref)+'?')) return false;
      payload.confirm=true;
    }
    if (action==='cod' && p.ref.startsWith('k:')) {
      payload.deposit=prompt('Tiền khách đã cọc cho món ký gửi (đ)','0');
      if (payload.deposit===null) return false;
    }
    if (action==='expense') {
      payload.amount=prompt('Chi phí thực trả (đ)');
      if (!payload.amount) return false;
      payload.note=prompt('Nội dung khoản chi');
      if (!payload.note) return false;
      payload.requestId=crypto.randomUUID();
    }
    await api('/api/sales/finance','POST',payload,true);
    return true;
  }
  async function act(button,order) {
    const action=button.dataset.finance, p=order.payment;
    const payload={id:order.id,revision:p.revision};
    if (action==='invoice') {
      const box=document.getElementById('sr_finance');
      const target=el('receipt');
      target.replaceChildren();
      payload.template=box.querySelector('[name=template]').value;
      payload.hidePrice=box.querySelector('[name=hidePrice]').checked;
      const bill=await api('/api/sales/invoice','POST',payload,true);
      if (payload.template!==box.querySelector('[name=template]').value ||
          payload.hidePrice!==box.querySelector('[name=hidePrice]').checked) return false;
      target.innerHTML=`<img alt="Hóa đơn #${order.id}" src="${bill.image}">
        <div class="row"><a class="btn" download="LC-${order.id}.png" href="${bill.image}">Tải PNG</a>
        ${btn('copy','Chép ảnh')}</div><p>${esc(bill.message)}</p><small>${esc(bill.note)}</small>`;
      target.scrollIntoView({block:'nearest'});
      return false;
    }
    if (action==='copy') {
      const image=el('receipt').querySelector('img').src;
      await navigator.clipboard.write([new ClipboardItem({'image/png':fetch(image).then(r=>r.blob())})]);
      flash('Đã chép ảnh');
      return false;
    }
    if (action==='return') {
      const reason=prompt('Lý do hủy hoặc hoàn đơn #'+order.id);
      if (!reason?.trim()) return false;
      const refund=p.received ? ' và đã hoàn '+cash(p.received)+' cho khách' : '';
      const exchange=p.trade ? ' Cây nhận đổi cũng sẽ xuất khỏi kho.' : '';
      if (!confirm('Xác nhận hàng đã về kho'+refund+'?'+exchange)) return false;
      await api('/api/sales/return','POST',{...payload,reason,confirm:true},true);
      return true;
    }
    if (action==='retry') {
      await api('/api/sales/notion-retry','POST',{id:order.id},true);
      return true;
    }
    return change(action,p);
  }

  window.saleFinance = { paint, act };
})();
