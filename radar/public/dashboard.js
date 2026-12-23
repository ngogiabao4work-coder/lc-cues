'use strict';

window.homePanel = (() => {
  const root = document.getElementById('homeRoot');
  const q = selector => root.querySelector(selector);
  const labels = {tasks:'Cần xử lý', posting:'Đăng bài', up:'Tỷ lệ up', sales:'Doanh số'};
  const periods = {today:'Hôm nay', yesterday:'Hôm qua', week:'7 ngày qua', days30:'30 ngày qua',
    month:'Tháng này', lastMonth:'Tháng trước', custom:'Chọn ngày…'};
  const icon = svgIco, arrow = icon('chevron-right');
  const number = new Intl.NumberFormat('vi-VN');
  const money = n => number.format(n) + ' ₫';
  const fmt = d => d.slice(8) + '/' + d.slice(5,7);
  const span = (a,b) => a === b ? fmt(a) : fmt(a) + ' – ' + fmt(b);
  const time = at => new Date(at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'});
  const stamp = at => !at ? 'Chưa có dữ liệu' : time(at) + ' · ' + new Date(at).toLocaleDateString('vi-VN');
  const button = (act,label,symbol,cls='') => `<button type="button" data-home="${act}" class="${cls}">${symbol?icon(symbol):''}${label}</button>`;
  const link = (act,label) => button(act,label + arrow,null,'hm-link');
  const key = 'lc_home_layout_v1';
  const defaults = () => Object.keys(labels).map(id=>({id,visible:id!=='sales'}));
  let layout = defaults(), draft, data, last, timer, loading, selection = 'period=today', postingPeriod = 'today', metric = 'amount', detailId = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) {
      const valid = saved.filter(x => x && Object.hasOwn(labels,x.id) && typeof x.visible === 'boolean');
      // Bố cục lưu trước khi có thẻ Tỷ lệ up: đặt ngay sau Đăng bài, giữ nguyên các lựa chọn khác.
      if (!valid.some(x=>x.id==='up')) valid.splice(valid.findIndex(x=>x.id==='posting')+1,0,{id:'up',visible:true});
      if (valid.length === layout.length && new Set(valid.map(x=>x.id)).size === layout.length && valid.some(x=>x.visible)) {
        layout = valid;
      }
    }
  } catch {}
  root.innerHTML = `<div class="hm-tools">
    <label class="hm-period" hidden>${icon('calendar-days')}<select id="hmPeriod" aria-label="Kỳ bán hàng">
      ${Object.entries(periods).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label>
    <span id="hmStamp" aria-live="polite"></span>
    <button type="button" data-home="reload" aria-label="Làm mới" title="Làm mới">${icon('refresh-cw')}</button>
    ${button('layout','Tùy chỉnh','sliders-horizontal')}
    ${button('create','Tạo bài','plus','hm-primary')}
  </div>
  <form id="hmDates" hidden><label>Từ <input type="date" min="2000-01-01" name="from" required></label>
    <label>Đến <input type="date" min="2000-01-01" name="to" required></label><button>Áp dụng</button></form>
  <div id="hmError" role="alert" hidden></div>
  <div id="hmContent" aria-live="off">Đang đọc số liệu…</div>
  <dialog id="hmDialog" aria-labelledby="hmTitle"></dialog>`;
  // Khung Khách hỏi nằm ngoài phần vẽ lại mỗi phút, để chữ đang soạn không mất.
  q('#hmContent').before(document.getElementById('po_custCard'));
  const modal = q('#hmDialog'), dates = q('#hmDates'), filter = q('#hmPeriod');
  const notice = q('#hmError');
  function error(message) {
    notice.textContent = message || '';
    notice.hidden = !message;
    if (message) notice.insertAdjacentHTML('beforeend',button('reload','Thử lại'));
  }

  function delta(value,prev) {
    if (value === prev) return 'Không đổi';
    const diff = value-prev;
    return `<span class="${diff>0?'hm-positive':'hm-negative'}">${diff>0?'+':'−'}${money(Math.abs(diff))}</span>`;
  }
  function groups(series) {
    const stride = Math.ceil(series.length / 14), out = [];
    for (let i=0;i<series.length;i+=stride) {
      const group = series.slice(i,i+stride);
      out.push({from:group[0].date,to:group.at(-1).date,
        orders:group.reduce((n,r)=>n+r.orders,0),amount:group.reduce((n,r)=>n+r.amount,0)});
    }
    return out;
  }
  function chart({series,range}) {
    const rows = groups(series);
    const max = Math.max(...rows.map(r=>r[metric]));
    const step = Math.max(1, Math.ceil(rows.length/7));
    const bars = rows.map((r,i)=>{
      const hint = span(r.from,r.to) + ' · ' + money(r.amount) + ' · ' + r.orders + ' đơn';
      const height = r[metric] ? Math.max(2,100*r[metric]/max) : 0;
      return `<button type="button" class="hm-bar" data-home="day" data-from="${r.from}" data-to="${r.to}" title="${hint}" aria-label="${hint}">
        <span class="hm-column"><i style="height:${height}%"></i></span>
        <span>${i%step===0 ? fmt(r.from) : ''}</span></button>`;
    }).join('');
    return `<div class="hm-head hm-chartTitle"><span>${range.days===1?'7 ngày đến '+fmt(range.to):span(range.from,range.to)}
      ${rows.length<series.length?' · '+Math.ceil(series.length/14)+' ngày/cột':''}</span>
      <div class="hm-switch" role="group" aria-label="Thước đo biểu đồ">${['amount','orders'].map((k,i)=>
        `<button type="button" data-home="${k}" aria-pressed="${k===metric}">${i?'Số đơn':'Doanh số'}</button>`).join('')}</div></div>
      ${max?`<div class="hm-plot"><div class="hm-scale"><span>${metric==='amount'?money(max):max+' đơn'}</span><span>0</span></div>
        <div class="hm-bars">${bars}</div></div>`:'<p class="hm-empty">Chưa ghi nhận '+(metric==='amount'?'doanh số':'đơn bán')+' trong khoảng này.</p>'}`;
  }
  const goalKey = today => 'lc_home_goal_' + today.slice(0,7);
  function readGoal(today) {
    try { return saleInput.priceVnd(localStorage.getItem(goalKey(today))); }
    catch { return null; }
  }
  function monthGoal({range,monthAmount}) {
    const target = readGoal(range.today);
    if (!target) return link('goal','Đặt mục tiêu tháng');
    const percent = Math.floor(100 * monthAmount / target);
    return `<div class="hm-goal">
      <div class="hm-row">${link('goal','Mục tiêu tháng '+range.today.slice(5,7))}
        <b>${percent}%</b></div>
      <progress max="${target}" value="${Math.min(target,monthAmount)}" aria-label="Tiến độ doanh số hàng nhà"></progress>
      <div class="hm-row"><small>${money(monthAmount)} / ${money(target)}</small>
        ${link('monthSales','Xem đơn tháng này')}</div></div>`;
  }
  function editGoal() {
    const today = data.range.today;
    const current = readGoal(today);
    dialog('Mục tiêu tháng '+today.slice(5,7)+'/'+today.slice(0,4),`
      <form id="hmGoalForm">
        <label for="hmGoal">Doanh số hàng nhà (đồng)</label>
        <input id="hmGoal" type="text" inputmode="numeric" autocomplete="off" maxlength="22"
          value="${current?number.format(current):''}" placeholder="Ví dụ 100.000.000" required aria-describedby="hmGoalHint">
        <p id="hmGoalHint">Lưu trên trình duyệt này cho tháng hiện tại. Có thể nhập 100tr.</p>
        <div class="hm-foot">${current?button('clearGoal','Bỏ mục tiêu'):''}
          <button class="hm-primary">Lưu mục tiêu</button></div>
      </form>`);
    const field = q('#hmGoal');
    field.focus();
    field.select();
    field.oninput = () => field.setCustomValidity('');
    function saveGoal(amount) {
      try {
        if (amount) localStorage.setItem(goalKey(today),String(amount));
        else localStorage.removeItem(goalKey(today));
      } catch {
        q('#hmGoalHint').textContent = 'Trình duyệt chặn lưu mục tiêu. Kiểm tra quyền lưu dữ liệu.';
        return;
      }
      modal.close();
      paint();
    }
    q('#hmGoalForm').onsubmit = e => {
      e.preventDefault();
      const amount = saleInput.priceVnd(field.value);
      if (amount) return saveGoal(amount);
      field.setCustomValidity('Nhập doanh số lớn hơn 0, tối đa 1 tỷ đồng.');
      field.reportValidity();
    };
    if (current) q('[data-home=clearGoal]').onclick = e => {
      e.stopPropagation();
      saveGoal(null);
    };
  }
  function sales(d) {
    const {current:c, previous:p, range:r, consign:k} = d;
    const warnings = [c.missing && c.missing+' đơn thiếu vốn', c.unpriced && c.unpriced+' đơn thiếu giá bán'].filter(Boolean);
    const comparison = span(r.prevFrom,r.prevTo);
    return `<div class="hm-head"><h2>Doanh số</h2>${link('ordersDetail','Xem đơn')}</div>
      <div class="hm-totals">
        <div><span>Doanh số</span><strong>${money(c.amount)}</strong><small>${delta(c.amount,p.amount)}</small></div>
        <div><span>Lãi gộp tạm tính</span><strong class="${c.gross<0?'hm-negative':''}">${c.orders && !c.priced ? 'Chưa rõ' : money(c.gross)}</strong>
          <small>${warnings.length?esc(warnings.join(', ')):p.missing||p.unpriced?'Kỳ trước thiếu giá':delta(c.gross,p.gross)}</small></div>
        <div><span>Số đơn</span><strong>${c.orders}</strong><small>Trước đó ${p.orders}</small></div>
      </div>
      <div class="hm-caption">${span(r.from,r.to)} so với ${comparison}${c.priced?' · Vốn '+money(c.cost)+(warnings.length?' ('+c.priced+' đơn đủ giá)':''):''}</div>
      ${monthGoal(d)}
      ${chart(d)}
      <div class="hm-foot"><span>Ký gửi · ${k.orders} đơn</span><b>${money(k.amount)}</b>
      <span>Chênh lệch ${k.orders && k.orders===k.missing?'chưa rõ':money(k.gross)}${k.missing?' (thiếu giá '+k.missing+' đơn)':''}</span></div>`;
  }
  function tasks({stock,tasks,systems,needs={}}) {
    const rows = [
      [tasks.paused,'paused','Acc đang nghỉ vì cảnh báo','triangle-alert'],
      [tasks.publications,'review','Lượt gửi cần đối soát','circle-alert'],
      [tasks.fix,'fix','Bài cần sửa chữ','clipboard-list'],
      [needs.due,'needDue','Khách đến hạn liên hệ','clock'],
      [needs.care,'careDue','Lịch chăm sóc sau bán','users'],
      [needs.new,'needNew','Khách khớp hàng mới','magnet'],
      [needs.drop,'needDrop','Khách khớp giá vừa giảm','tag'],
      [tasks.review,'check','Món cần kiểm tra bán','clipboard-list'],
      [stock.missingPrice,'missingPrice','Món thiếu giá bán','tag'],
      [tasks.backlog,'ctl','Đơn chờ đồng bộ Notion','refresh-cw'],
      [Number(systems.notion.error)+Number(systems.drive.error),'ctl','Nguồn kho báo lỗi','triangle-alert']
    ].filter(row=>row[0]);
    return `<div class="hm-head"><h2>Cần xử lý</h2></div>
      <div class="hm-taskList">${rows.map(([n,act,label,sym])=>
        button(act,`<span>${label}</span><b>${n}</b>${arrow}`,sym,'hm-task')).join('') ||
        `<p class="hm-clear">${icon('circle-check')} Không có việc đang chờ.</p>`}</div>
      <div class="hm-quick">${button('match','Tin cần mua','magnet')}${button('prices','Chỉnh giá','tag')}
      ${button('wait','Chờ lên bài','calendar-days')}${button('sync','Đồng bộ kho','refresh-cw')}</div>`;
  }
  const outcomes = [['live','Đã lên'],['waiting','Đang chờ kết quả'],['failed','Không lên']];
  function accountState(acc) {
    if (acc.removed) return 'Đã gỡ khỏi app';
    if (acc.pausedUntil) {
      const today = new Date(acc.pausedUntil).toDateString() === new Date().toDateString();
      return `<em>Đang nghỉ tới ${time(acc.pausedUntil)}${today ? '' : ' ' + new Date(acc.pausedUntil).toLocaleDateString('vi-VN',{day:'numeric',month:'numeric'})}</em>`;
    }
    if (acc.held) return '<em>Đang tạm dừng</em>';
    return acc.target ? 'Mục tiêu '+acc.target+'/ngày' : 'Chưa đặt mục tiêu';
  }
  const count = (n,of,label) => `<div class="hm-num"><b>${typeof n==='number'?number.format(n):n}</b><small>${of===undefined?'':'/ '+number.format(of)+' '}${label}</small></div>`;
  const legend = (kinds,totals) => `<div class="hm-legend">${kinds.map(([k,label])=>`<span><i class="hm-${k}"></i>${label} <b>${number.format(totals[k])}</b></span>`).join('')}</div>`;
  const postingPeriods = [['today','Hôm nay'],['yesterday','Hôm qua'],['7','7 ngày'],['30','30 ngày']];
  const periodSwitch = (current,label) => `<div class="hm-switch" role="group" aria-label="${label}">${postingPeriods.map(([id,name])=>
    `<button type="button" data-home="postingPeriod" data-period="${id}" aria-pressed="${id===current}">${name}</button>`).join('')}</div>`;
  function posting({posting:p,tasks}) {
    const a = p.activity, today = p.period === 'today';
    const showReview = tasks.publications && !layout.some(row=>row.id==='tasks' && row.visible);
    const max = Math.max(1,...p.accounts.map(acc=>Math.max(acc.sent,today ? acc.target : 0)));
    const bar = acc => `<div class="hm-result" role="img" aria-label="${outcomes.map(([k,label])=>label+' '+acc[k]).join(', ')}">
      <div style="width:${100*Math.max(acc.sent,today ? acc.target : 0)/max}%">${outcomes.filter(([k])=>acc[k]).map(([k])=>`<i class="hm-${k}" style="flex-grow:${acc[k]}"></i>`).join('')}
      ${today && acc.target>acc.sent ? `<i style="flex-grow:${acc.target-acc.sent}"></i>` : ''}</div></div>`;
    const t = p.total;
    return `<div class="hm-head"><h2>Đăng bài</h2>${periodSwitch(p.period,'Kỳ đăng bài')}</div>
      ${a.active || a.queued ? `<div class="hm-row"><b>${a.active} phiên chạy · ${a.queued} chờ</b></div>` : ''}
      ${p.accounts.map(acc=>`<div class="hm-account"><div class="hm-name"><b>${esc(String(acc.name))}</b><small>${accountState(acc)}</small></div>
        ${bar(acc)}${count(acc.live,acc.sent,'lên')}${count(acc.buyers,undefined,'khách hỏi')}</div>`).join('')}
      ${p.accounts.length>1 ? `<div class="hm-account hm-all"><b>Cả ${p.accounts.length} acc</b>${count(t.live,t.sent,'lên')}${count(t.buyers,undefined,'khách hỏi')}</div>` : ''}
      ${legend(outcomes,t)}
      <p class="hm-caption">Tự đối soát: ${esc(p.autoReview)}</p>
      <div class="hm-foot">${link('cal','Lịch đăng')}${showReview ? link('review',tasks.publications+' lượt cần đối soát') : ''}${link('rep','Chi tiết')}</div>`;
  }
  /* Một nút kỳ ở thẻ Đăng bài dùng cho cả hai thẻ. Đăng bài đang ẩn thì thẻ này có nút riêng. */
  const upKinds = [['done','Đã up'],['unsure','Chưa xác nhận'],['skipped','Bỏ lượt']];
  const upReasons = [['full','Hết lượt trong ngày'],['hot','Bài đang tự nổi'],['busy','Acc bận'],['noBox','Nhóm không có ô bình luận']];
  function up({up:u}) {
    const all = r => r.done+r.unsure+r.skipped, max = Math.max(1,...u.accounts.map(all)), t = u.total;
    const rate = r => count(r.done,all(r),'lượt') + count(all(r) ? Math.round(100*r.done/all(r))+'%' : '–',undefined,'đã up');
    const shared = layout.some(row=>row.id==='posting' && row.visible);
    const why = upReasons.filter(([k])=>t[k]).sort(([a],[b])=>t[b]-t[a]);
    return `<div class="hm-head"><h2>Tỷ lệ up</h2>${shared ? `<small>${postingPeriods.find(([id])=>id===u.period)[1]}, theo kỳ của Đăng bài</small>` : periodSwitch(u.period,'Kỳ up bài')}</div>
      ${all(t) ? u.accounts.map(r=>`<div class="hm-account"><div class="hm-name"><b>${esc(String(r.name))}</b>${r.removed?'<small>Đã gỡ khỏi app</small>':''}</div>
        <div class="hm-result" role="img" aria-label="${upKinds.map(([k,label])=>label+' '+r[k]).join(', ')}"><div style="width:${100*all(r)/max}%">
          ${upKinds.filter(([k])=>r[k]).map(([k])=>`<i class="hm-${k}" style="flex-grow:${r[k]}"></i>`).join('')}</div></div>${rate(r)}</div>`).join('')
        + (u.accounts.length>1 ? `<div class="hm-account hm-all"><b>Cả ${u.accounts.length} acc</b>${rate(t)}</div>` : '') + legend(upKinds,t)
        : '<p class="hm-empty">Chưa có lượt up nào trong kỳ này.</p>'}
      ${u.advice ? `<div class="hm-advice"><p>${esc(u.advice.text)}</p>${u.advice.perDay ? `<button type="button" data-home="upPerDay" data-n="${u.advice.perDay}"
        data-confirm="Đổi số lần up mỗi bài từ ${u.advice.from} còn ${u.advice.perDay} lần/ngày cho mọi acc?\n\nBài đã xếp lịch up giữ nguyên lịch cũ. Bài lên sau khi đổi mới theo số mới.">Đổi còn ${u.advice.perDay} lần/ngày</button>` : ''}</div>` : ''}
      ${why.length ? `<div class="hm-foot"><span>Lý do bỏ: ${why.map(([k,label])=>label+' <b>'+number.format(t[k])+'</b>').join(' · ')}</span></div>` : ''}`;
  }
  let sourcesOpen = false;
  function systems({systems:s,posting:p}) {
    const today = new Date().toDateString();
    const dateLabel = at => new Date(at).toDateString() === today ? time(at) : stamp(at);
    const sync = source => {
      if (source.error) return 'Có lỗi';
      if (source.busy) return 'Đang đồng bộ';
      if (!source.configured) return 'Chưa cấu hình';
      return source.at ? dateLabel(source.at) : 'Chưa có dữ liệu';
    };
    const rows = [
      ['ctl','Quét nhóm',s.scanning?'Đang quét':'Đang nghỉ'],
      ['cal','Tự đăng',p.activity.on?'Bật':'Tắt'],
      ['ctl','Notion',sync(s.notion),s.notion.error],
      ['ctl','Drive',sync(s.drive),s.drive.error],
      ['web','Website',s.published?dateLabel(s.published):'Chưa xuất bản']
    ];
    const items = rows.map(([act,name,status,error])=>
      button(act,`<b>${name}</b> <span>${status}</span>`,null,error?'hm-error':'')).join('');
    const compact = s.published && [s.notion,s.drive].every(source=>
      source.configured && source.at && !source.busy && !source.error);
    const toggle = compact ? `<button class="hm-system-toggle" type="button" data-home="systems"
      aria-controls="hmSources" aria-expanded="${sourcesOpen}">
      ${s.scanning?'Đang quét':'Quét nghỉ'} · ${p.activity.on?'Đăng bật':'Đăng tắt'} · Kho và web ${icon('chevron-down')}
    </button>` : '';
    return `${toggle}<div class="hm-systems" id="hmSources" role="group" aria-label="Trạng thái hệ thống">${items}</div>`;
  }
  function paint() {
    if (!data) return;
    const focus = document.activeElement, buttons = [...root.querySelectorAll('#hmContent button')];
    const index = buttons.indexOf(focus);
    const showSales = layout.some(x=>x.id==='sales' && x.visible);
    q('.hm-period').hidden = !showSales;
    dates.hidden = !showSales || filter.value !== 'custom';
    const content = layout.filter(x=>x.visible).map(({id})=>
      `<article class="hm-box hm-${id}">${({sales,tasks,posting,up})[id](data)}</article>`).join('');
    const html = '<div class="hm-grid">'+content+'</div>'+systems(data);
    if (html === last) return;
    last = html;
    q('#hmContent').innerHTML = html;
    if (index>=0) {
      const next = root.querySelectorAll('#hmContent button')[index];
      if (next?.dataset.home===focus.dataset.home) next.focus({preventScroll:true});
    }
  }

  function dialog(title,body) {
    modal.innerHTML = `<div class="hm-head"><h2 id="hmTitle">${title}</h2>
      <button type="button" data-home="close" aria-label="Đóng">${icon('x')}</button></div>`+body;
    if (!modal.open) modal.showModal();
  }
  function customize() {
    dialog('Tùy chỉnh Trang chủ', `<p>Chọn nội dung và thứ tự hiển thị trên máy này.</p>`+
      draft.map(({id,visible},i)=>`<div class="hm-sort"><label><input type="checkbox" data-row="${i}" ${visible?'checked':''}>${labels[id]}</label>
        ${['up','down'].map((dir,j)=>`<button type="button" data-home="${dir}" data-row="${i}"
          aria-label="Đưa ${labels[id]} ${j?'xuống':'lên'}" ${(j?i===draft.length-1:i===0)?'disabled':''}>${icon('arrow-up')}</button>`).join('')}</div>`).join('')+
      `<div class="hm-foot">${button('reset','Mặc định')}${button('save','Lưu bố cục',null,'hm-primary')}</div>`);
    q('[data-home="save"]').disabled = !draft.some(row=>row.visible);
  }
  async function detail(from,to,page=0) {
    const id = ++detailId, title = 'Đơn hàng nhà · '+span(from,to);
    dialog(title,'<p role="status">Đang đọc đơn…</p>');
    try {
      const {rows,more} = await api('/api/home?'+new URLSearchParams({period:'custom',from,to,detail:1,page}),'GET',null,true);
      if (!modal.open || id!==detailId) return;
      const nav = (offset,label) => `<button data-home="day" data-page="${page+offset}" data-from="${from}" data-to="${to}">${label}</button>`;
      dialog(title,rows.length?`<div class="hm-detail">${rows.map(r=>`<div class="hm-row">
        <span>${fmt(r.d)} · ${esc(r.name||'Món đã bán')}</span><div><b>${r.amount?money(r.amount):'Thiếu giá bán'}</b>
        <small>${r.cost>0?'Vốn '+money(r.cost):'Thiếu giá vốn'}</small></div></div>`).join('')}</div>
        <div class="hm-foot">${page?nav(-1,'Trước'):''}Trang ${page+1}${more?nav(1,'Sau'):''}</div>`:'<p>Chưa có đơn trong khoảng này.</p>');
    } catch {
      if (modal.open && id===detailId) dialog(title,'<p>Chưa đọc được đơn. Đóng rồi mở lại để thử.</p>');
    }
  }
  modal.addEventListener('close',()=>{ detailId++; });
  modal.addEventListener('change',e=>{
    if (e.target.type!=='checkbox') return;
    draft[e.target.dataset.row].visible = e.target.checked;
    q('[data-home="save"]').disabled = !draft.some(row=>row.visible);
  });

  function idle() {
    clearTimeout(timer);
    if (tab==='home' && !document.hidden) timer = setTimeout(()=>refresh(true),60000);
  }
  async function refresh(auto=false) {
    if (tab!=='home' || document.hidden) return;
    refreshPostBadges(true).catch(()=>{});   // Khách hỏi đọc từ dữ liệu của Đăng bài
    if (auto && (loading || modal.open)) return idle();
    clearTimeout(timer);
    loading?.abort();
    const request = loading = new AbortController();
    const reload = q('[data-home="reload"]');
    reload.disabled = true;
    if (!auto) error('');
    try {
      const response = await fetch('/api/home?'+selection+'&posting='+postingPeriod,{signal:request.signal});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (loading!==request || tab!=='home') return;
      result.needs=data?.needs;
      data = result;
      // Tải độc lập để việc dựng danh sách lần đầu không giữ Trang chủ.
      api('/api/needs/summary','GET',null,true).then(counts=>{
        if(tab==='home' && data===result) { data.needs=counts; paint(); }
      }).catch(()=>{
        if(tab==='home' && data===result) {
          data.needs={};
          paint();
          error('Chưa đọc được lịch nhắc khách. Các số liệu khác vẫn dùng được.');
        }
      });
      dates.elements.from.max = dates.elements.to.max = data.range.today;
      paint();
      q('#hmStamp').textContent = 'Cập nhật '+time(data.at);
      error('');
    } catch {
      if (loading===request) {
        if (!data) q('#hmContent').textContent='';
        error('Chưa cập nhật được Trang chủ.'+(data?' Đang hiện số liệu lần trước.':''));
      }
    } finally {
      if (loading===request) { loading=null; reload.disabled=false; idle(); }
    }
  }
  filter.onchange = ()=>{
    dates.hidden = filter.value!=='custom';
    if (!dates.hidden) {
      dates.elements.from.value = data?.range.from || '';
      dates.elements.to.value = data?.range.to || '';
      dates.elements.from.focus();
      return;
    }
    selection='period='+filter.value;
    refresh();
  };
  dates.onsubmit = e=>{
    e.preventDefault();
    const from=dates.elements.from.value, to=dates.elements.to.value;
    if (from>to || Date.parse(to)-Date.parse(from)>365*86400000) {
      flash('Chọn khoảng ngày hợp lệ, tối đa 366 ngày.');
      return;
    }
    selection='period=custom&'+new URLSearchParams({from,to});
    refresh();
  };
  root.addEventListener('click',async e=>{
    const el = e.target.closest('button[data-home]');
    if (!el) return;
    const {home:action,from,to,page,row} = el.dataset;
    switch (action) {
      case 'reload': return refresh();
      case 'systems':
        sourcesOpen = !sourcesOpen;
        el.setAttribute('aria-expanded',String(sourcesOpen));
        return;
      case 'layout': draft=layout.map(r=>({...r})); return customize();
      case 'close': return modal.close();
      case 'reset': draft=defaults(); return customize();
      case 'up': case 'down': {
        const i=Number(row), j=i+(action==='up'?-1:1);
        [draft[i],draft[j]]=[draft[j],draft[i]];
        customize();
        const b=q('[data-home="'+action+'"][data-row="'+j+'"]');
        (b.disabled?q('input[data-row="'+j+'"]'):b).focus();
        return;
      }
      case 'save':
        layout=draft;
        try { localStorage.setItem(key,JSON.stringify(layout)); } catch { flash('Bố cục chỉ áp dụng trong lần mở này.'); }
        modal.close();
        return paint();
      case 'goal': return editGoal();
      case 'monthSales': return detail(data.range.today.slice(0,8)+'01',data.range.today);
      case 'ordersDetail': return detail(data.range.from,data.range.to);
      case 'day': return detail(from,to,Number(page)||0);
      case 'amount': case 'orders': metric=action; return paint();
      case 'postingPeriod': postingPeriod=el.dataset.period; return refresh();
      case 'upPerDay': return ButtonUI.run(el,async()=>{
        const n = Number(el.dataset.n);
        try { await api('/api/post/settings','POST',{postUpPerDay:n}); } catch { return; }
        $('#pu_pd').value = n;   // Cài đặt đăng bài đang mở dở cũng theo số mới, lưu sau không ghi lại số cũ
        flash('Đã đổi còn '+n+' lần up mỗi ngày');
        return refresh();
      });
      case 'rep': return window.poGoHistory(data.posting.period);
      case 'fix': return window.poGoHistory(30,'fix');
      case 'paused':
        show('post','cal');
        $('#po_controlsDetails').open = true;
        return;
      case 'check': return window.pwSaleOpen();
      case 'review': return window.poGoReview();
      case 'missingPrice': case 'prices': return pricePanel.fromHome(action==='missingPrice');
      case 'match': radarIntent('MUA'); return show('radar');
      case 'careDue': return window.customerDesk.open('due');
      case 'needDue': return window.needPanel.open('due');
      case 'needNew': return window.needPanel.open('newStock');
      case 'needDrop': return window.needPanel.open('drop');
      case 'wait': return show('post','wait','mine');
      case 'web': case 'ctl': return show(action);
      case 'sync':
        show('ctl');
        return $('#ctl_syncNow').click();
      case 'create':
        show('post','jobs');
        try { await loadPost(true); } catch { return; }
        if (tab==='post' && poSub==='jobs' && PO) {
          if (poEd) flash('Đã giữ bài em đang soạn.');
          else poEdit();
        }
        return;
      default: return show('post',action);
    }
  });
  function close() {
    clearTimeout(timer);
    loading?.abort();
    loading=null;
    if (modal.open) modal.close();
  }
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) clearTimeout(timer);
    else if (tab==='home' && !loading) refresh(true);
  });
  window.addEventListener('needschanged',()=>{if(tab==='home')refresh();});
  return {open:()=>refresh(),close};
})();
