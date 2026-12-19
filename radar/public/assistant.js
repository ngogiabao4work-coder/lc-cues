'use strict';

(() => {
  const examples = [
    'Hãng nào lãi nhất tháng này?', 'Cây nào tồn hơn 30 ngày?',
    'Mẫu nào nhiều khách hỏi nhất?', 'Ai đang tìm Mezz EC9?',
    'Đơn nào đang chờ COD?', 'Bài nào rao giá thấp?',
    'Doanh thu 7 ngày qua?', 'Còn nợ chủ ký gửi bao nhiêu?'
  ];
  const launch = document.createElement('button');
  launch.type = 'button';
  launch.className = 'hbtn';
  launch.id = 'askOpen';
  launch.setAttribute('aria-haspopup','dialog');
  launch.setAttribute('aria-label','Hỏi Radar');
  launch.title = 'Hỏi Radar về dữ liệu cửa hàng';
  launch.innerHTML = svgIco('message-circle')+'<span>Hỏi Radar</span>';
  $('#hbtn').before(launch);

  const dialog = document.createElement('dialog');
  dialog.id = 'askDialog';
  dialog.setAttribute('aria-labelledby','askTitle');
  dialog.innerHTML = '<div class="ask-head"><h2 id="askTitle">Hỏi Radar</h2>'+
    '<button id="askClose" class="ic" type="button" aria-label="Đóng">'+svgIco('x')+'</button></div>'+
    '<form id="askForm" autocomplete="off">'+
      '<input id="askInput" autofocus required maxlength="240" spellcheck="false" aria-label="Câu hỏi" placeholder="Hỏi về đơn, kho, khách, giá rao…">'+
      '<button class="btn pri" type="submit">Hỏi '+svgIco('arrow-up')+'</button></form>'+
    '<div id="askScroll"><details id="askExamples" open><summary>Câu hỏi mẫu</summary><div>'+
    examples.map(s=>'<button type="button">'+esc(s)+'</button>').join('')+'</div></details>'+
    '<div id="askAnswer" aria-live="polite"></div></div>'+
    '<footer>'+svgIco('lock')+'Tra cứu trên máy này. Câu hỏi được xóa khi đóng.</footer>';
  document.body.appendChild(dialog);

  const input = $('#askInput'), form = $('#askForm'), answer = $('#askAnswer');
  const suggestions = $('#askExamples'), scroll = $('#askScroll');
  const send = form.querySelector('button');
  let seq = 0;

  const link = (url,label) => '<a target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" href="'+
    esc(url)+'">'+esc(label)+svgIco('external-link')+'</a>';
  function row(r) {
    let action = '';
    if (r.orderId) action = '<button class="btn" data-order="'+esc(r.orderId)+'">Đơn #'+esc(r.orderId)+'</button>';
    if (r.itemKey) action = '<button class="btn" data-item="'+esc(r.itemKey)+'">Chi tiết</button>';
    if (r.needId) action = '<button class="btn" data-need="'+esc(r.needId)+'">Nhu cầu</button>';
    if (r.url) action = link(r.url,'Bài gốc');
    const sources = r.sources?.length ? '<details><summary>Bài đối chiếu</summary>'+
      r.sources.map(s=>link(s.url,s.price.toLocaleString('vi-VN')+' ₫')).join(' ')+'</details>' : '';
    return '<article><div><b>'+esc(r.label)+'</b><small>'+esc(r.detail)+'</small>'+sources+'</div>'+
      '<strong>'+esc(r.value)+'</strong>'+action+'</article>';
  }

  function render(data) {
    const {rows=[],total,offset,limit} = data;
    const header = '<h3>'+esc(data.title)+'</h3><p>'+esc(data.note)+'</p>';
    const warning = data.warning ? '<p class="ask-warning">'+esc(data.warning)+'</p>' : '';
    const ranks = data.ranking?.length>1 ?
      '<details><summary>Xếp hạng · Tối đa 5 kết quả</summary><ol>'+
        data.ranking.map(r=>'<li>'+esc(r)+'</li>').join('')+'</ol></details>' : '';
    const ledger = data.filter ? '<button class="btn" data-ledger="'+esc(data.filter)+'">Mở sổ dòng tiền</button>' : '';
    const page = total>limit ? '<div class="ask-page"><button class="btn" data-offset="'+(offset-limit)+'" '+
      (offset?'':'disabled')+'>Trước</button><span>'+(offset+1)+'–'+(offset+rows.length)+' / '+total+
      '</span><button class="btn" data-offset="'+(offset+limit)+'" '+(offset+limit>=total?'disabled':'')+'>Sau</button></div>' : '';
    suggestions.open = !!data.clarify;
    answer.innerHTML = header+warning+ranks+ledger+rows.map(row).join('')+page;
    scroll.scrollTop = data.clarify ? scroll.scrollHeight : 0;
  }

  function reset() {
    ++seq;
    send.disabled = !input.value.trim();
    answer.replaceChildren();
    suggestions.open = true;
  }

  async function ask(offset=0) {
    const question = input.value.trim();
    if (!question || send.disabled) return;
    const id = ++seq;
    send.disabled = true;
    suggestions.open = false;
    answer.textContent = 'Đang tra cứu…';
    try {
      const result = await api('/api/needs','POST',{action:'ask',question,offset},true);
      if (seq===id && dialog.open) render(result);
    } catch (error) {
      if (seq===id && dialog.open) answer.textContent = error.message || 'Chưa đọc được dữ liệu. Thử lại sau.';
    } finally {
      if (seq===id) send.disabled = false;
    }
  }

  launch.onclick = () => {
    form.reset();
    reset();
    dialog.showModal();
    input.focus();
  };
  $('#askClose').onclick = () => dialog.close();
  dialog.addEventListener('close',()=>{ form.reset(); reset(); });
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  form.onsubmit = event=>{ event.preventDefault(); void ask(); };
  input.oninput = reset;
  suggestions.onclick = event=>{
    const button = event.target.closest('button');
    if (!button) return;
    input.value = button.textContent;
    reset();
    input.focus();
    void ask();
  };
  answer.onclick = event=>{
    const button = event.target.closest('button');
    if (!button) return;
    const {order,item,need,ledger,offset} = button.dataset;
    if (order) return window.saleRecord.view(Number(order),button);
    if (item) return itemInsights.detail(item);
    if (need) return window.needPanel.openRecord(need);
    if (ledger) return window.saleFinance.open(ledger);
    if (offset!==undefined) return ask(Number(offset));
  };
})();
