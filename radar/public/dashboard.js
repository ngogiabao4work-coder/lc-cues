'use strict';

window.homePanel = (() => {
  const root = document.getElementById('homeRoot');
  const q = selector => root.querySelector(selector);
  const periods = {today:'Hôm nay', yesterday:'Hôm qua', week:'7 ngày qua', days30:'30 ngày qua',
    month:'Tháng này', lastMonth:'Tháng trước', custom:'Chọn ngày…'};
  const icon = svgIco, arrow = icon('chevron-right');
  const number = new Intl.NumberFormat('vi-VN');
  const money = n => number.format(n) + ' ₫';
  const fmt = d => d.slice(8) + '/' + d.slice(5,7);
  const span = (a,b) => a === b ? fmt(a) : fmt(a) + ' – ' + fmt(b);
  const time = at => new Date(at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'});
  const link = (act,label) => button(act,label + arrow,null,'hm-link');
  const button = (act,label,symbol,cls='') => `<button type="button" data-home="${act}" class="${cls}">${symbol?icon(symbol):''}${label}</button>`;
  const windows = {today:'today',7:'week',30:'days30'};
  let data, last, timer, loading, metric = 'amount', detailId = 0, showOk = false;
  let period = 'today', salesData;
  root.innerHTML = `<div id="hmError" role="alert" hidden></div>
    <div id="hmContent">Đang đọc số liệu…</div>
    <dialog id="hmDialog" aria-labelledby="hmTitle"></dialog>`;
  // Dòng khách do inbox.js vẽ, nằm trên số liệu.
  q('#hmContent').before(document.getElementById('ib_home'));
  const modal = q('#hmDialog');
  const notice = q('#hmError');
  function error(message) {
    notice.textContent = message || '';
    notice.hidden = !message;
    if (message) notice.insertAdjacentHTML('beforeend',button('reload','Thử lại'));
  }

  function delta(value,prev,format=money) {
    if (value === prev) return 'Không đổi';
    const diff = value-prev;
    return `<span class="${diff>0?'hm-positive':'hm-negative'}">${diff>0?'+':'−'}${format(Math.abs(diff))}</span>`;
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
    const salesPeriod = q('#hmPeriod').value;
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
      salesDialog(salesData,salesPeriod);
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
    return `<div class="hm-totals">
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
  function tasks({stock,kg,tasks,systems:s,needs={}},showAll=false) {
    const rows = [
      [tasks.paused,'paused','Acc đang nghỉ vì cảnh báo','triangle-alert'],
      [tasks.scanStopped,'ctl','Acc quét dừng vì cảnh báo','triangle-alert'],
      [s.web?.failing && '','web','Web chưa cập nhật được từ '+hm(s.web?.failing),'triangle-alert'],
      [s.notion.error && '','ctl','Notion lỗi, kiểm tra kết nối và đồng bộ lại','triangle-alert'],
      [s.drive.error && '','ctl','Drive lỗi, kiểm tra kết nối và đồng bộ lại','triangle-alert'],
      [tasks.publications,'review','Lượt gửi cần đối soát','circle-alert'],
      [tasks.refused,'refused','Bài bị nhiều nhóm từ chối','circle-alert'],
      [tasks.blind,'ctl','Acc quét không đọc được bài nào','triangle-alert'],
      [tasks.webRequests,'webInbox','Yêu cầu mới từ website','users'],
      [tasks.webHeld,'web','Cây chưa lên được web','circle-alert'],
      [tasks.fix,'fix','Bài cần sửa chữ','clipboard-list'],
      [tasks.pending,'pending','Đơn COD chờ thu tiền','clipboard-list'],
      [kg.unpaid,'owed','Ký gửi chưa trả chủ · '+money(kg.owed),'handshake'],
      [needs.due,'needDue','Đã ghi nhớ, đến hạn nhắn','clock'],
      [needs.care,'careDue','Lịch chăm sóc sau bán','users'],
      [needs.new,'needNew','Khách khớp hàng mới','magnet'],
      [needs.drop,'needDrop','Khách khớp giá vừa giảm','tag'],
      [tasks.review,'check','Món cần kiểm tra bán','clipboard-list'],
      [stock.missingPrice,'missingPrice','Món thiếu giá bán','tag'],
      [tasks.backlog,'ctl','Đơn chờ đồng bộ Notion','refresh-cw'],
    ].filter(([n])=>n || n==='');   // '' là lỗi, không có số đếm
    const list = items => `<div class="hm-taskList">${items.map(([n,act,label,sym])=>
      button(act,`<span>${label}</span>${n?`<b>${n}</b>`:''}${arrow}`,sym,'hm-task')).join('') ||
      `<p class="hm-clear">${icon('circle-check')} Không có việc đang chờ.</p>`}</div>`;
    if (showAll) return list(rows);
    return `<div class="hm-head"><h2>Cần xử lý</h2>${rows.length>5 ? link('allTasks','Xem cả '+rows.length+' việc') : ''}</div>
      ${list(rows.slice(0,5))}`;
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
  function posting({posting:p}) {
    const a = p.activity, today = p.period === 'today';
    const max = Math.max(1,...p.accounts.map(acc=>Math.max(acc.sent,today ? acc.target : 0)));
    const bar = acc => `<div class="hm-result" role="img" aria-label="${outcomes.map(([k,label])=>label+' '+acc[k]).join(', ')}">
      <div style="width:${100*Math.max(acc.sent,today ? acc.target : 0)/max}%">${outcomes.filter(([k])=>acc[k]).map(([k])=>`<i class="hm-${k}" style="flex-grow:${acc[k]}"></i>`).join('')}
      ${today && acc.target>acc.sent ? `<i style="flex-grow:${acc.target-acc.sent}"></i>` : ''}</div></div>`;
    const t = p.total;
    return `
      ${a.active || a.queued ? `<div class="hm-row"><b>${a.active} phiên chạy · ${a.queued} chờ</b></div>` : ''}
      ${p.accounts.map(acc=>`<div class="hm-account"><div class="hm-name"><b>${esc(String(acc.name))}</b><small>${accountState(acc)}</small></div>
        ${bar(acc)}${count(acc.live,acc.sent,'lên')}${count(acc.buyers,undefined,'khách hỏi')}</div>`).join('')}
      ${p.accounts.length>1 ? `<div class="hm-account hm-all"><b>Cả ${p.accounts.length} acc</b>${count(t.live,t.sent,'lên')}${count(t.buyers,undefined,'khách hỏi')}</div>` : ''}
      ${legend(outcomes,t)}
      <p class="hm-caption">Tự đối soát: ${esc(p.autoReview)}</p>
      <div class="hm-foot">${link('create','Tạo bài')}</div>`;
  }
  const upKinds = [['done','Đã up'],['unsure','Chưa xác nhận'],['skipped','Bỏ lượt']];
  const upReasons = [['full','Hết lượt trong ngày'],['hot','Bài đang tự nổi'],['busy','Acc bận'],['noBox','Không có ô bình luận']];
  const upCount = r => r.done+r.unsure+r.skipped;
  const upRate = r => upCount(r) ? Math.round(100*r.done/upCount(r))+'%' : null;
  function up({up:u}) {
    const all = upCount, max = Math.max(1,...u.accounts.map(all)), t = u.total;
    const rate = r => count(r.done,all(r),'lượt') + count(upRate(r) || '–',undefined,'đã up');
    const why = upReasons.filter(([k])=>t[k]).sort(([a],[b])=>t[b]-t[a]);
    return `
      ${all(t) ? u.accounts.map(r=>`<div class="hm-account"><div class="hm-name"><b>${esc(String(r.name))}</b>${r.removed?'<small>Đã gỡ khỏi app</small>':''}</div>
        <div class="hm-result" role="img" aria-label="${upKinds.map(([k,label])=>label+' '+r[k]).join(', ')}"><div style="width:${100*all(r)/max}%">
          ${upKinds.filter(([k])=>r[k]).map(([k])=>`<i class="hm-${k}" style="flex-grow:${r[k]}"></i>`).join('')}</div></div>${rate(r)}</div>`).join('')
        + (u.accounts.length>1 ? `<div class="hm-account hm-all"><b>Cả ${u.accounts.length} acc</b>${rate(t)}</div>` : '') + legend(upKinds,t)
        : '<p class="hm-empty">Chưa có lượt up nào trong kỳ này.</p>'}
      ${u.advice ? `<div class="hm-advice"><p>${esc(u.advice.text)}</p>${u.advice.perDay ? `<button type="button" data-home="upPerDay" data-n="${u.advice.perDay}"
        data-confirm="Đổi số lần up mỗi bài từ ${u.advice.from} còn ${u.advice.perDay} lần/ngày cho mọi acc?\n\nBài đã xếp lịch up giữ nguyên lịch cũ. Bài lên sau khi đổi mới theo số mới.">Đổi còn ${u.advice.perDay} lần/ngày</button>` : ''}</div>` : ''}
      ${why.length ? `<div class="hm-foot"><span>Lý do bỏ: ${why.map(([k,label])=>label+' <b>'+number.format(t[k])+'</b>').join(' · ')}</span></div>` : ''}`;
  }
  function systems({systems:s,posting:p}) {
    const notes = [];
    if (!p.activity.on) notes.push('<a href="#post/cal">Tự đăng đang tắt</a>');
    else if (p.accounts.some(a=>a.held && !a.pausedUntil)) notes.push('<a href="#post/cal">Có tài khoản đang tạm dừng</a>');
    for (const [name,source] of [['Notion',s.notion],['Drive',s.drive]]) {
      if (source.error) continue;   // đã nằm trong Cần xử lý
      if (!source.configured) notes.push(`<a href="#set">Cấu hình ${name}</a>`);
      else if (source.busy) notes.push(`${name} đang đồng bộ`);
      else if (!source.at) notes.push(`<a href="#ctl">Đồng bộ ${name}</a>`);
    }
    if (s.web?.unchecked && !s.web.failing) notes.push('<a href="#web">Web đã gửi lên, chưa kiểm lại được</a>');
    if (!s.published) notes.push('<a href="#web">Website chưa xuất bản · mở Quản trị web</a>');
    // Quét nghỉ thì thanh bên đã báo, ở đây chỉ không nói là mọi thứ đang chạy.
    if (!notes.length && (!s.scanning || s.notion.error || s.drive.error || s.web?.failing)) return '';
    return `<div class="hm-systems" id="hmSources" role="status">${notes.length?notes.join(' · '):icon('circle-check')+' Mọi thứ đang chạy'}</div>`;
  }

  function performanceSummary({posting, up, current, previous}) {
    const total=posting.total, missing='Chưa đủ số liệu';
    const card = (action,label,value,change='')=>button(action,
      `<span>${label}</span><strong>${value ?? missing}</strong>${change ? '<small>'+change+'</small>' : ''}`,null,'hm-metric');
    const change = Number.isFinite(previous.orders) && Number.isFinite(current.orders)
      ? delta(current.orders,previous.orders,n=>number.format(n))+' so với kỳ trước' : '';
    return `<div class="hm-head"><h2>Hiệu quả</h2>
        <select id="hmWindow" aria-label="Kỳ xem hiệu quả">${['today','7','30'].map(k=>
          `<option value="${k}" ${k===posting.period?'selected':''}>${periods[windows[k]]}</option>`).join('')}</select>
      </div>
      <div class="hm-metrics">
        ${card('posting','Đã lên / đã gửi',total.sent ? total.live+' / '+total.sent : null)}
        ${card('up','Up thành công',upRate(up.total))}
        ${card('buyers','Khách hỏi từ bài trong kỳ',total.sent ? total.buyers : null)}
        ${card('sales','Bán được · hàng nhà',current.orders,change)}
      </div>`;
  }

  // Facebook không cho biết mức hạn chế, nên số ở đây là Radar tự đo (src/acc-limits.js).
  const LIMIT = {heavy:['octagon-x','Bị chặn nhiều'], some:['triangle-alert','Có dấu hiệu bị chặn'], ok:['circle-check','Bình thường'], few:['clock','Chưa đủ số'],
    rest:['octagon-x','Đang nghỉ'], banned:['octagon-x','Facebook đang hạn chế']};
  const PROBE = {'':'đang chờ kết quả', len:'bài đã lên', chua:'bài chưa lên', nhom:'nhóm đó không nhận, mai thử nhóm khác', khong_ro:'chưa rõ', khong_gui:'chưa gửi được'};
  function limitCard(a) {
    // Số đo của acc đang nghỉ dừng ở lúc nghỉ, nên không được ghi là Bình thường.
    const level = a.pausedUntil && ['ok','few'].includes(a.level) ? (a.byFacebook ? 'banned' : 'rest') : a.level;
    const [sym,label] = LIMIT[level], facts = [];
    if (a.pausedUntil) facts.push(a.byFacebook ? `Hết hạn chế <b>${hm(a.pausedUntil)}</b>` : `Radar cho nghỉ tới <b>${hm(a.pausedUntil)}</b>, ${esc(a.why)}`);
    if (a.probe?.last) facts.push(`Đăng dò ${hm(a.probe.last.at)}: <b>${PROBE[a.probe.last.result]}</b>`);
    if (a.probe?.next) facts.push(`Đăng dò tiếp ${a.probe.next<=Date.now() ? 'trong hôm nay' : hm(a.probe.next)}`);
    if (a.upPausedUntil>Date.now()) facts.push(`Nghỉ up tới <b>${hm(a.upPausedUntil)}</b>`);
    facts.push(a.warns ? `Facebook cảnh báo <b>${a.warns} lần</b> trong 30 ngày` : 'Không có cảnh báo trong 30 ngày');
    if (a.cap<a.usual) facts.push(`Đang đăng tối đa <b>${a.cap}/${a.usual}</b> lần mỗi ngày`);
    const known = a.blocked!==null;
    return `<div class="hm-limit" data-level="${level}" data-acc="${esc(a.acc)}"><div class="hm-limitTop"><b>${esc(a.name)}</b><span>${icon(sym)}${label}</span></div>
      ${known ? `<p class="hm-limitNum"><strong>${a.blocked}%</strong> bài bị chặn${a.pausedUntil ? ', đo trước lúc nghỉ' : ''}</p>
        <div class="hm-meter" role="img" aria-label="Khoảng ${a.blocked}% bài bị chặn"><i style="width:${a.blocked}%"></i></div>
        <p>${a.up>=a.expected ? `Lên <b>${a.up}/${a.posts}</b> bài so được, không thua mức bình thường của nhóm.` : `${a.posts} bài so được: đáng ra lên khoảng <b>${a.expected}</b>, thật ra lên <b>${a.up}</b>.`}${a.before!==null ? ` Tuần trước đó ${a.before}%.` : ''}</p>`
        : `<p>Mới có <b>${a.posts}</b> bài so được với mức bình thường của nhóm, cần ${a.need} bài ở 4 nhóm.${a.sent ? ` Bài lên ${a.live}/${a.sent}.` : ''}</p>`}
      <ul>${facts.map(f=>`<li>${f}</li>`).join('')}</ul></div>`;
  }
  const fine = a => a.level==='ok' && !a.pausedUntil && !(a.upPausedUntil>Date.now());
  function limits({limits:rows}) {
    const ok = rows.filter(fine), shown = [...rows.filter(a=>!fine(a)),...(showOk ? ok : [])];
    return `<div class="hm-head"><h2>Mức hạn chế của Facebook</h2>${link('paused','Tài khoản')}</div>
      ${ok.length ? `<button type="button" class="hm-okAccs" data-home="okAccs" aria-expanded="${showOk}">${icon('circle-check')}${ok.length} acc bình thường${icon('chevron-down')}</button>` : ''}
      ${shown.length ? `<div class="hm-limits">${shown.map(limitCard).join('')}</div>
    <p class="hm-caption">Số ước tính trong 7 ngày. Facebook không công bố mức hạn chế, nên Radar lấy tỷ lệ bài lên bình thường của từng nhóm rồi so với số bài acc thật sự lên.</p>` : ''}`;
  }

  function paint() {
    const panel = q('#hmContent');
    const focus = panel.contains(document.activeElement) ? document.activeElement : null;
    const html = `<div class="hm-grid">
      <article class="hm-box hm-tasks">${tasks(data)}</article>
      <article class="hm-box hm-performance">${performanceSummary(data)}${systems(data)}</article>
      ${data.limits?.length ? `<article class="hm-box">${limits(data)}</article>` : ''}
    </div>`;
    if (html === last) return;
    last = html;
    panel.innerHTML = html;
    if (focus) {
      const target = focus.id ? q('#hmWindow') : [...panel.querySelectorAll('button,a')].find(b=>
        focus.dataset.home ? b.dataset.home===focus.dataset.home : b.textContent===focus.textContent);
      target?.focus({preventScroll:true});
    }
  }
  function dialog(title,body) {
    modal.innerHTML = `<div class="hm-head"><h2 id="hmTitle">${title}</h2>
      <button type="button" data-home="close" aria-label="Đóng">${icon('x')}</button></div>`+body;
    detailId++;
    if (!modal.open) modal.showModal();
    else q('[data-home=close]').focus();
  }
  function salesDialog(result, value) {
    salesData = result;
    const {from,to,today} = result.range;
    dialog('Doanh số hàng nhà',`<div class="hm-tools">
      <select id="hmPeriod" aria-label="Kỳ bán hàng">${Object.entries(periods).map(([k,v])=>
        `<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('')}</select>
      ${link('ordersDetail','Xem đơn')}</div>
      <form id="hmDates" ${value==='custom'?'':'hidden'}>
        <label>Từ <input type="date" min="2000-01-01" max="${today}" name="from" value="${from}" required></label>
        <label>Đến <input type="date" min="2000-01-01" max="${today}" name="to" value="${to}" required></label>
        <button>Áp dụng</button>
      </form>
      <article class="hm-sales">${sales(result)}</article>`);
    const dates=q('#hmDates'), filter=q('#hmPeriod');
    filter.onchange = ()=>{
      detailId++;
      dates.hidden = filter.value!=='custom';
      if (!dates.hidden) dates.elements.from.focus();
      else readSales(filter.value);
    };
    dates.onsubmit = e=>{
      e.preventDefault();
      const from=dates.elements.from.value, to=dates.elements.to.value;
      if (from>to || Date.parse(to)-Date.parse(from)>365*86400000) {
        flash('Chọn khoảng ngày hợp lệ, tối đa 366 ngày.');
        return;
      }
      readSales('custom',{from,to});
    };
    async function readSales(next,dates={}) {
      const id=++detailId;
      try {
        const result = await api('/api/home?'+new URLSearchParams({period:next,...dates}),'GET',null,true);
        if (modal.open && id===detailId) {
          salesDialog(result,next);
          q('#hmPeriod').focus();
        }
      } catch {
        if (modal.open && id===detailId) {
          salesDialog(salesData,value);
          flash('Chưa tải được kỳ đã chọn. Đang giữ số liệu trước.');
        }
      }
    }
  }

  function postingDialog() {
    dialog('Đăng bài · '+periods[windows[data.posting.period]],`<article class="hm-posting">${posting(data)}</article>`);
  }
  // Đơn COD còn phải thu. Thu xong ở hộp đơn thì danh sách và số ngoài Trang chủ đọc lại.
  let pendingPage = 0;
  async function pending(page=0) {
    const title = 'Đơn COD chờ thu tiền';
    dialog(title,'<p role="status">Đang đọc đơn…</p>');
    const id=detailId;
    pendingPage=page;
    try {
      const {rows,more,totals} = await api('/api/sales/finance?filter=pending&offset='+page*40,'GET',null,true);
      if (!modal.open || id!==detailId) return;
      const nav = (to,label) => `<button data-home="pending" data-page="${to}">${label}</button>`;
      dialog(title,rows.length?`<p class="hm-caption">Còn phải thu ${money(totals.pending)}</p><div class="hm-detail">${rows.map(r=>`<${r.orderId?`button type="button" data-home="order" data-list="pending" data-id="${r.orderId}" title="Xem đơn"`:'div'} class="hm-row">
        <span>${r.at?new Date(r.at).toLocaleDateString('vi-VN',{day:'2-digit',month:'2-digit'})+' · ':''}${esc(r.name||'Món đã bán')}</span><div><b>${money(r.remaining)}</b>
        <small>${r.orderId?r.held?'Đã cọc '+money(r.held):'Chưa cọc':'Ký gửi'}</small></div></${r.orderId?'button':'div'}>`).join('')}</div>
        ${page||more?`<div class="hm-foot">${page?nav(page-1,'Trước'):''}Trang ${page+1}${more?nav(page+1,'Sau'):''}</div>`:''}`:'<p>Không còn đơn COD nào chờ thu.</p>');
    } catch {
      if (modal.open && id===detailId) dialog(title,'<p>Chưa đọc được đơn. Đóng rồi mở lại để thử.</p>');
    }
  }
  async function detail(from,to,page=0) {
    const title = 'Đơn hàng nhà · '+span(from,to);
    dialog(title,'<p role="status">Đang đọc đơn…</p>');
    const id=detailId;
    try {
      const {rows,more} = await api('/api/home?'+new URLSearchParams({period:'custom',from,to,detail:1,page}),'GET',null,true);
      if (!modal.open || id!==detailId) return;
      const nav = (offset,label) => `<button data-home="day" data-page="${page+offset}" data-from="${from}" data-to="${to}">${label}</button>`;
      dialog(title,rows.length?`<div class="hm-detail">${rows.map(r=>`<${r.id?`button type="button" data-home="order" data-id="${r.id}" title="Xem đơn"`:'div'} class="hm-row">
        <span>${fmt(r.d)} · ${esc(r.name||'Món đã bán')}</span><div><b>${r.amount?money(r.amount):'Thiếu giá bán'}</b>
        <small>${r.cost>0?'Vốn '+money(r.cost):'Thiếu giá vốn'}</small></div></${r.id?'button':'div'}>`).join('')}</div>
        <div class="hm-foot">${page?nav(-1,'Trước'):''}Trang ${page+1}${more?nav(1,'Sau'):''}</div>`:'<p>Chưa có đơn trong khoảng này.</p>');
    } catch {
      if (modal.open && id===detailId) dialog(title,'<p>Chưa đọc được đơn. Đóng rồi mở lại để thử.</p>');
    }
  }
  modal.addEventListener('close',()=>{ detailId++; });
  root.addEventListener('change',e=>{
    if (e.target.id!=='hmWindow') return;
    period=e.target.value;
    refresh();
  });
  function idle() {
    clearTimeout(timer);
    if (tab==='home' && !document.hidden) timer = setTimeout(()=>refresh(true),60000);
  }
  async function refresh(auto=false) {
    if (tab!=='home' || document.hidden) return;
    if (auto && (loading || modal.open)) return idle();
    clearTimeout(timer);
    loading?.abort();
    const request = loading = new AbortController();
    if (!auto) error('');
    try {
      const response = await fetch('/api/home?period='+windows[period]+'&posting='+period,{signal:request.signal});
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
      paint();
      error('');
    } catch {
      if (loading===request) {
        if (data) q('#hmWindow').value=period=data.posting.period;
        else q('#hmContent').textContent='';
        error('Chưa cập nhật được Trang chủ.'+(data?' Đang hiện số liệu lần trước.':''));
      }
    } finally {
      if (loading===request) { loading=null; idle(); }
    }
  }
  root.addEventListener('click',async e=>{
    const el = e.target.closest('button[data-home]');
    if (!el) return;
    const {home:action,from,to,page} = el.dataset;
    switch (action) {
      case 'reload': return refresh();
      case 'close': return modal.close();
      case 'allTasks': return dialog('Cần xử lý',tasks(data,true));
      case 'posting': case 'buyers': return postingDialog();
      case 'up': return dialog('Tỷ lệ up · '+periods[windows[data.up.period]],`<article class="hm-up">${up(data)}</article>`);
      case 'sales': return salesDialog(data,windows[data.posting.period]);
      case 'okAccs': showOk = !showOk; return paint();
      case 'order': return saleRecord.view(Number(el.dataset.id),el,el.dataset.list && (()=>{ refresh(); if (modal.open) return pending(pendingPage); }));
      case 'pending': return pending(Number(page)||0);
      case 'owed': return show('warehouse','kg');
      case 'goal': return editGoal();
      case 'monthSales': return detail(data.range.today.slice(0,8)+'01',data.range.today);
      case 'ordersDetail': return detail(salesData.range.from,salesData.range.to);
      case 'day': return detail(from,to,Number(page)||0);
      case 'amount': case 'orders':
        metric=action;
        q('.hm-sales').innerHTML=sales(salesData);
        q('[data-home="'+action+'"]').focus({preventScroll:true});
        return;
      case 'upPerDay': return ButtonUI.run(el,async()=>{
        const n = Number(el.dataset.n);
        try { await api('/api/post/settings','POST',{postUpPerDay:n}); } catch { return; }
        modal.close();
        flash('Đã đổi còn '+n+' lần up mỗi ngày');
        return refresh();
      });
      case 'fix': return window.poGoFix();
      case 'refused': return postRefused.open();
      case 'paused':
        show('post','cal');
        $('#po_controlsDetails').open = true;
        return;
      case 'check': return window.pwSaleOpen();
      case 'review': return window.poGoReview();
      case 'missingPrice': return pricePanel.fromHome(true);
      case 'careDue': return window.customerDesk.open('due');
      case 'needDue': return window.needPanel.open('due');
      case 'needNew': return window.needPanel.open('newStock');
      case 'needDrop': return window.needPanel.open('drop');
      case 'ctl': case 'web': return show(action);
      case 'webInbox': return webPanel.inbox();
      case 'create':
        show('post','jobs');
        try { await loadPost(true); } catch { return; }
        if (tab==='post' && poSub==='jobs' && PO) {
          if (poEd) flash('Đã giữ bài em đang soạn.');
          else poEdit();
        }
        return;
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
