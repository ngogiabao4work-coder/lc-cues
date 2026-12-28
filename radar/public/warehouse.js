'use strict';

/* Màn Kho: tab, lưới món, lọc, chọn nhiều, thanh đăng web và link so sánh.
   Chỉ ghi vào #wh_main. Bảng giá ở #wh_prices do prices.js lo, từng món do itemPanel lo. */
window.warehouse = (() => {
  const root = $('#wh_main');
  const picked = new Set();
  let rows = [], web = {}, comparisons = [], folders = 0, loadedAt = 0, revision = 0, loadError = '', seen = '', timer;
  let mode = 'catalog', state = '', check = 'all', category = '', query = '';
  let deploying = false, deployError = '', working = '', failure = null;

  const sorts = [['','Xếp mặc định'],['new','Mới nhập'],['low','Giá thấp trước'],['high','Giá cao trước']];
  let sort = '';
  try { sort = localStorage.getItem('lcr_whsort') || ''; } catch {}
  if (!sorts.some(([key])=>key===sort)) sort = '';

  const offWeb = r => r.kg || r.trade;   // ký gửi và cây nhận đổi không lên web
  const waiting = r => ['changed','new'].includes(r.web.state) || r.web.state==='hidden' && (r.web.live!=null || !!r.web.why);
  const lacks = r => [...(r.code || r.missing.includes('STT') ? [] : ['Mã']),
    ...(r.price || r.missing.includes('Giá') ? [] : ['Giá']),...r.missing].filter(m=>!r.held || m!=='Giá');
  const states = [
    ['','Tất cả món',()=>true],
    ['on','Đang bật trên web',r=>comparable(r)],
    ['new','Chưa lên web',r=>['new','blocked'].includes(r.web.state)],
    ['nopost','Chưa đăng bài',r=>!r.held && !r.posts.active && !r.posts.groups],
    ['hidden','Đang ẩn trên web',r=>r.web.state==='hidden'],
    ['waiting','Chờ đăng web',waiting]   // chỉ mở từ thanh đăng web
  ];
  // Mục này là màn thư mục ảnh ở #wh_folders, không phải bộ lọc món.
  const onFolders = () => mode==='issues' && check==='folders';
  // Thiếu ảnh, giá, mã hoặc loại thì chưa bán được. Ô thông số còn trống chỉ để bổ sung dần.
  const urgent = r => lacks(r).filter(m=>/^(Ảnh|Giá|Mã|STT|Loại)/.test(m));
  const details = r => lacks(r).filter(m=>!urgent(r).includes(m));
  const checks = [
    ['all','Tất cả',r=>!offWeb(r) && urgent(r).length>0],
    ['photo','Thiếu ảnh',r=>!offWeb(r) && !r.photos.length],
    ['price','Thiếu giá',r=>!offWeb(r) && !r.price && !r.held],
    ['type','Sai loại',r=>r.missing.includes('Loại không khớp tên')],
    ['notype','Chưa phân loại',r=>!offWeb(r) && r.missing.includes('Loại')],
    ['code','Thiếu mã',r=>!offWeb(r) && !r.code],
    ['specs','Thiếu thông số',r=>!offWeb(r) && details(r).length>0],   // không cộng vào số trên tab
    ['folders','Thư mục ảnh',()=>false]
  ];
  const test = (list,key) => list.find(item=>item[0]===key)[2];
  const money = price => price ? price.toLocaleString('vi-VN')+' ₫' : 'Hỏi giá';
  const type = r => pricePanel.category(r);
  const label = r => (r.code ? '#'+r.code+' ' : '')+r.name;
  const find = id => rows.find(r=>r.id===id);
  const chosen = () => [...picked].map(find);
  const comparable = r => !!r && !offWeb(r) && !r.prefs.hidden && !!r.code && r.photos.length>0;
  const linksWaiting = () => comparisons.filter(l=>l.revoked || !l.published).length;

  root.innerHTML = `<div class="wh-tabs" role="group" aria-label="Các phần của Kho">
      <button data-wh="catalog">Sản phẩm</button>
      <button data-wh="prices">Bảng giá</button>
      <button data-wh="issues">Cần kiểm tra<span id="wh_todo"></span></button>
      <button data-wh="kg">Ký gửi</button>
    </div>
    <div id="wh_web"></div>
    <div id="wh_list">
      <div class="wh-tools">
        <label>${svgIco('search')}<input id="wh_query" type="search" placeholder="Tìm mã, tên, hãng" aria-label="Tìm trong kho" autocomplete="off"><small id="wh_count" role="status"></small></label>
        <select id="wh_state" aria-label="Lọc theo trạng thái"></select>
        <details id="wh_more">
          <summary class="btn">Thêm<span id="wh_kind"></span>${svgIco('chevron-down')}</summary>
          <div>
            <select id="wh_type" aria-label="Loại hàng"></select>
            <select id="wh_sort" aria-label="Sắp xếp">${sorts.map(([key,title])=>`<option value="${key}">${title}</option>`).join('')}</select>
            <button data-wh="sync" title="Đồng bộ Notion và đọc lại ảnh trên Drive">${svgIco('refresh-cw')}Đồng bộ</button>
            <button data-wh="folders">${svgIco('image-plus')}Thêm món từ thư mục ảnh</button>
            <button data-wh="links" title="Link so sánh gửi khách">${svgIco('external-link')}Link gửi khách<b id="wh_linkCount"></b></button>
          </div>
        </details>
      </div>
      <div class="wh-chips" id="wh_checks" role="group" aria-label="Việc cần bổ sung"></div>
      <div id="wh_msg"></div>
      <div id="wh_grid"></div>
      <div id="wh_selection" hidden></div>
    </div>`;
  $('#wh_sort').value = sort;

  const links = document.createElement('dialog');
  links.className = 'wh-dialog';
  links.id = 'wh_links';
  links.setAttribute('aria-labelledby','wh_linksTitle');
  links.innerHTML = `<header><h2 id="wh_linksTitle">Link gửi khách</h2>
      <button class="btn" data-link="close" aria-label="Đóng">${svgIco('x')}</button></header>
    <p class="mut">Chọn 2 đến 8 món trong Kho, bấm Thêm rồi Tạo link so sánh. Ai có link đều xem được. Tạo mới, thu hồi hay ẩn cây đã bán có hiệu lực sau lần đăng web tới.</p>
    <p id="wh_linkSay" role="status"></p><div id="wh_linkList"></div>`;
  document.body.append(links);

  // Chỉ thay khi nội dung đổi, và trả con trỏ về đúng nút vừa bấm.
  function put(el, html) {
    if (el.lastHtml===html) return;
    const focused = el.contains(document.activeElement) && el!==document.activeElement ? {...document.activeElement.dataset} : null;
    el.lastHtml = html;
    el.innerHTML = html;
    if (!focused) return;
    const same = [...el.querySelectorAll('button')].find(b=>Object.entries(focused).every(([k,v])=>b.dataset[k]===v));
    same?.focus({preventScroll:true});
  }
  function setText(el, text) { if (el.textContent!==text) el.textContent = text; }

  /* ---------- thẻ món ---------- */
  function cover(r) {
    if (r.cover) return r.cover;
    const file = r.photos.includes(r.prefs?.gridCover) ? r.prefs.gridCover : r.photos[0];
    return file ? '/api/web/photo?'+new URLSearchParams({dir:r.dir,f:file,w:'640'}) : '';
  }
  // Chỉ một việc trên thẻ. Hồ sơ giữ đầy đủ thông tin web và bài đăng.
  function status(r) {
    if (mode==='issues') return 'Cần bổ sung '+(check==='specs' ? details(r) : urgent(r)).join(', ');
    const noPhoto = !r.photos.length && !r.cover && (offWeb(r) || r.missing.includes('Ảnh') || !web.error);
    const noPrice = !r.price && !r.held;
    if (noPhoto) return noPrice ? 'Thiếu ảnh và giá' : 'Thiếu ảnh';
    if (noPrice) return 'Thiếu giá';
    const {state:now,why} = r.web;
    if (now==='changed') return 'Web khác Kho'+(why ? ': '+why.replace(/^Giá /,'') : '');
    if (now==='hidden' && waiting(r)) return 'Đã ẩn, web còn hiện';
    if (now==='new' || now==='blocked') return 'Chưa lên web'+(why ? ': '+why : '');
    if (r.held || r.posts.active) return '';
    if (r.posts.jobs.some(j=>j.active && j.blocked)) return 'Bài tổng dừng';
    return r.posts.groups ? '' : r.posts.jobs.length ? 'Bài đang tắt' : 'Chưa đăng bài';
  }
  function body(r) {
    const tag = r.kg ? 'Ký gửi' : r.held ? 'Đang giữ cọc' : r.trade ? 'Nhận đổi' : '';
    const note = status(r);
    return `<small>${[r.code?'#'+esc(r.code):'',type(r),tag?'<b>'+tag+'</b>':'',r.qty?'<b>Còn '+r.qty+' cây</b>':''].filter(Boolean).join(' · ')}</small>
      <span class="wh-name">${esc(r.name)}</span>
      ${r.price?`<span class="wh-price">${money(r.price)}</span>`:''}
      ${note?`<span class="wh-line">${esc(note)}</span>`:''}`;
  }
  const shell = r => `<article data-item="${esc(r.id)}">
      <button data-wh="detail" aria-haspopup="dialog"><span class="wh-photo"></span><span class="wh-body"></span></button>
      ${offWeb(r)?'':'<button class="wh-pick" data-wh="pick"></button>'}</article>`;
  function markPick(node, r) {
    const button = node.querySelector('.wh-pick');
    if (!button) return;
    const on = picked.has(r.id);
    button.setAttribute('aria-pressed',String(on));
    button.setAttribute('aria-label','Chọn '+r.name);
    put(button,svgIco(on?'check':'plus'));
  }
  // Thẻ được giữ nguyên, chỉ phần chữ thay. Ảnh máy chủ không cho lưu tạm nên vẽ lại thẻ là chớp.
  function patch(node, r) {
    const photo = node.querySelector('.wh-photo'), src = cover(r);
    if (photo.dataset.src!==src) {
      photo.dataset.src = src;
      photo.innerHTML = src ? `<img loading="lazy" src="${esc(src)}" alt="">` : svgIco('image');
    }
    put(node.querySelector('.wh-body'),body(r));
    markPick(node,r);
  }

  /* ---------- lọc và sắp xếp ---------- */
  function matcher() {
    const match = itemMatch(query);
    return r => match({code:r.code,name:r.name,brand:r.specs.brand,type:(r.specs.type || '')+' '+type(r)});
  }
  function ordered(list) {
    if (!sort) return list;
    const number = r => r.kg ? 0 : Number(r.code) || 0;
    if (sort==='new') return [...list].sort((a,b)=>number(b)-number(a));
    const far = sort==='low' ? Infinity : -Infinity;   // món chưa có giá luôn đứng cuối
    return [...list].sort((a,b)=>{
      const x = a.price || far, y = b.price || far;
      return x===y ? 0 : sort==='low' ? x-y : y-x;
    });
  }
  const chip = (action,key,title,on) => `<button data-wh="${action}" data-key="${esc(key)}" aria-pressed="${on}">${esc(title)}</button>`;
  function draw() {
    const issues = mode==='issues';
    for (const b of root.querySelectorAll('.wh-tabs button')) b.setAttribute('aria-pressed',String(b.dataset.wh===mode));
    const todo = rows.filter(test(checks,'all')).length;
    setText($('#wh_todo'),todo?' · '+todo:'');
    $('#wh_list').hidden = mode==='prices' || mode==='kg';
    $('#wh_kg').hidden = mode!=='kg';
    $('#wh_web').hidden = mode==='kg';
    $('#wh_prices').hidden = mode!=='prices';
    webBar();
    if (links.open) drawLinks();
    const opening = $('#wh_folders').hidden && onFolders();
    $('#wh_folders').hidden = !onFolders();
    root.querySelector('.wh-tools').hidden = onFolders();
    if (opening) {
      window.stockPanel.open();
      window.pwLoad(true);
    }
    if ($('#wh_list').hidden) return;

    // Đăng web xong thì hết món chờ, về lại đủ món để khỏi tưởng mất hàng.
    if (state==='waiting' && !rows.some(waiting)) state = '';
    const present = new Set((issues ? rows.filter(test(checks,check)) : rows).map(r=>r.category));
    const types = [...pricePanel.categories.keys()].filter(key=>present.has(key));
    if (!issues && !types.includes(category)) category = '';
    const kind = types.includes(category) ? category : '';   // loại đang lọc ở lưới không có món cần kiểm tra thì tạm bỏ
    const pool = rows.filter(r=>!kind || r.category===kind);
    const kinds = types.length>1 ? ['',...types] : [];
    setText($('#wh_kind'),kind?' · '+pricePanel.categories.get(kind):'');
    put($('#wh_type'),kinds.map(t=>`<option value="${t}">${pricePanel.categories.get(t) || 'Mọi loại'}</option>`).join(''));
    $('#wh_type').hidden = !kinds.length;
    $('#wh_type').value = kind;
    $('#wh_type').classList.toggle('is-on',!!kind);
    put($('#wh_checks'),!issues ? '' : checks.map(([key,title,ok])=>{
      if (key==='folders') return chip('check',key,title+(folders?' · '+folders:''),key===check);
      const n = pool.filter(ok).length;
      return n || key==='all' || key===check ? chip('check',key,title+' · '+n,key===check) : '';
    }).join(''));
    if (onFolders()) $('#wh_checks').scrollLeft = 9999;   // mục cuối dãy, màn hẹp phải kéo mới thấy
    const filter = $('#wh_state');
    filter.hidden = issues;
    put(filter,states.filter(([key])=>key!=='waiting' || key===state).map(([key,title,ok])=>
      `<option value="${key}">${title}${key?' · '+pool.filter(ok).length:''}</option>`).join(''));
    filter.value = state;
    filter.classList.toggle('is-on',!!state);

    const search = matcher();
    const list = ordered(pool.filter(issues ? test(checks,check) : test(states,state)).filter(search));
    const total = rows.length+' món';
    setText($('#wh_count'),!rows.length ? '' : list.length===rows.length ? total : list.length+' / '+total);
    syncRows($('#wh_grid'),list,r=>r.id,r=>String(offWeb(r)),shell,'item');
    for (const [i,node] of [...$('#wh_grid').children].entries()) patch(node,list[i]);
    message(list.length,rows.filter(search).length,!!kind || (issues ? check!=='all' : !!state));
    setText($('#wh_linkCount'),comparisons.length?String(comparisons.length):'');
    selection();
  }
  function message(shown, elsewhere, filtered) {
    const typed = query.trim();
    const html = [];
    if (loadError) html.push(`<p role="alert" class="wh-alert">${rows.length?'Chưa tải lại được Kho, đang xem dữ liệu lần trước':'Chưa đọc được Kho'}. ${esc(loadError)}</p>
      <button class="btn" data-wh="again">Thử lại</button>`);
    else if (!loadedAt) html.push('<p role="status">Đang đọc kho…</p>');
    else {
      if (!shown && !onFolders()) {
        const text = !rows.length ? 'Kho chưa có món còn hàng. Bấm Thêm → Đồng bộ để lấy danh sách từ Notion.' :
          typed && filtered && elsewhere ? 'Không có ở mục này, còn '+elsewhere+' món khớp ở mục khác.' :
          typed ? 'Không tìm thấy món khớp.' :
          mode==='issues' ? 'Không có món nào cần kiểm tra.' : 'Không còn món nào ở mục này.';
        html.push(`<p class="mut">${text}</p>${filtered || typed ? '<button class="btn" data-wh="clearFilter">Bỏ lọc</button>' : ''}`);
      }
    }
    put($('#wh_msg'),html.join(''));
  }

  /* ---------- thanh đăng web ---------- */
  function webBar() {
    const box = $('#wh_web'), noTools = mode==='prices' || onFolders();   // hai màn này không có menu Thêm
    const items = web.pending || 0, shares = linksWaiting(), unknown = rows.find(r=>r.web.state==='unknown');
    // Đăng lỗi thì máy chủ cũng ghi lại đúng câu đó, chỉ nói một lần.
    const error = [deployError && 'Chưa đăng được. '+deployError,
      ![deployError,unknown?.web.why].includes(web.error) && web.error].filter(Boolean);
    if (!loadedAt || !(items || shares || unknown || error.length || deploying || web.busy || !web.connected)) return put(box,'');
    const what = [items?items+' món đổi':'',shares?shares+' link so sánh':''].filter(Boolean).join(' và ');
    const shown = rows.filter(waiting).length, viewing = mode==='catalog' && state==='waiting';
    // Đang có lỗi, ví dụ mất ổ Drive, thì đăng lại không giúp gì, chỉ báo lỗi.
    const why = /^Chưa có lần đăng/.test(unknown?.web.why || '') ? '' : unknown?.web.why, unread = error.length>0;
    const notes = [];
    let title;
    if (deploying) {
      title = 'Đang đăng lên lccues.com…';
      notes.push('Có thể mất vài phút. Vẫn xem Kho bình thường.');
    } else {
      title = what ? what+(web.auto ? ', sẽ tự lên web' : ', chưa lên web') : web.busy ? 'Radar đang xử lý web' :
        unknown && !unread ? 'Chưa biết web đang có gì' : error.length ? 'Web cần xem lại' : 'Kho chưa đồng bộ Notion';
      const counts = web.counts || {}, kinds = [['changed','đổi'],['new','mới'],['hidden','ẩn'],['gone','đã bán']].filter(([key])=>counts[key]);
      if (kinds.length>1 || kinds.length && !counts.changed) notes.push(kinds.map(([key,word])=>counts[key]+' '+word).join(' · ')+'.');
      const gone = web.gone || [];
      if (gone.length) notes.push('Web còn hiện '+gone.slice(0,4).map(g=>'#'+g.code+' '+g.name).join(', ')+(gone.length>4?' và '+(gone.length-4)+' món khác':'')+'.');
      if (unknown && !web.busy && !unread) notes.push(why ? why+'.' :
        (what?'Chưa biết web đang có gì. ':'')+'Đăng một lần để Kho theo dõi.');
      if (web.busy) notes.push('Đợi việc web đang chạy xong rồi đăng tiếp.');
      if (web.checking) notes.push('Đang kiểm ảnh.');
      if (!web.connected) notes.push('Bấm '+(noTools?'':'Thêm → ')+'Đồng bộ để nối lại Kho Notion.');
    }
    const calm = web.auto && !error.length && !unknown;
    put(box,`<div class="wh-web${calm?' is-calm':''}">
      <div><b role="status">${esc(title)}</b>${notes.length?'<small>'+esc(notes.join(' '))+'</small>':''}
        ${deploying?'':error.map(text=>'<p role="alert" class="wh-alert">'+esc(text)+'</p>').join('')}</div>
      <div class="wh-acts">
        ${shown && !deploying?`<button class="btn" data-wh="waiting" aria-pressed="${viewing}">${viewing?'Xem tất cả':'Xem '+shown+' món'}</button>`:''}
        ${!web.connected && !deploying && noTools?'<button class="btn" data-wh="sync">Đồng bộ</button>':''}
        ${what || unknown || error.length || deploying?`<button class="btn${calm?'':' pri'}" data-wh="deploy" ${deploying?'aria-busy="true"':web.busy?'disabled':''}>${deploying?'Đang đăng':deployError?'Đăng lại':web.auto && what?'Đăng ngay':'Đăng web'}</button>`:''}
      </div></div>`);
  }
  async function deploy() {
    if (deploying || web.busy) return;
    const shares = linksWaiting();
    if (!confirm('Đăng bản mới lên lccues.com?\n\nLên web: giá, ảnh, thông tin và món đang bật trong Kho, kèm thay đổi giao diện đã lưu trong Quản trị web'+
      (shares?' và '+shares+' link so sánh đang chờ':'')+'.')) return;
    deploying = true;
    deployError = '';
    draw();
    try {
      const {message:done} = await api('/api/web/deploy','POST',{confirm:true},true);
      flash(done,5000);
      linkSay(done);
      return true;
    } catch(e) {
      deployError = e.message || 'Mất kết nối với Radar.';
      linkSay('Chưa đăng được. '+deployError);
    } finally {
      deploying = false;
      draw();
      await load();
    }
  }

  // Gọi từ hồ sơ món hoặc hộp ghi bán: vẫn là deploy(), nhưng ở đó không thấy thanh web nên báo lỗi tại chỗ.
  // Trả về true khi đã đăng xong, false khi Long bấm Hủy hoặc đăng lỗi.
  async function deployFrom(trigger) {
    if (!loadedAt || web.busy) await load();
    if (deploying || web.busy) {
      flash('Radar đang xử lý web. Đợi xong rồi đăng tiếp.',5000);
      return false;
    }
    deployError = '';
    const work = !trigger || trigger.getAttribute('aria-busy')==='true' ? deploy() : ButtonUI.run(trigger,deploy);
    const done = await work===true;
    if (deployError) flash('Chưa đăng được. '+deployError,6000,true);
    return done;
  }

  /* ---------- chọn nhiều món ---------- */
  function selection() {
    const bar = $('#wh_selection'), list = chosen();
    bar.hidden = !list.length;
    if (!list.length) { failure = null; return put(bar,''); }
    const hidden = list.filter(r=>r.prefs.hidden).length, shown = list.length-hidden;
    const mixed = n => hidden && shown ? ' · '+n : '';
    const wrong = list.filter(r=>!comparable(r));
    const why = list.length<2 ? 'Chọn từ 2 món' : list.length>8 ? 'Tối đa 8 món, đang chọn '+list.length :
      wrong.length ? 'Đang ẩn, thiếu ảnh hoặc mã: '+wrong.map(r=>r.code?'#'+r.code:r.name).join(', ') : '';
    const open = bar.querySelector('details')?.open && !working;
    put(bar,`${failure?`<p role="alert" class="wh-alert">${esc(failure.text)}</p><button class="btn" data-wh="retry">Thử lại</button>`:''}
      <button class="btn" data-wh="clear" aria-label="Bỏ chọn ${list.length} món" ${working?'disabled':''}>${svgIco('x')} ${list.length} món</button>
      ${working?`<span role="status">${esc(working)}</span>`:`<details><summary class="btn">Thêm ▴</summary><div>
        <button data-wh="compare" ${why?'disabled':''}>Tạo link so sánh<small>${esc(why || list.map(r=>'#'+r.code).join(' · '))}</small></button>
        ${shown?`<button data-wh="hide">Ẩn trên web${mixed(shown)}</button>`:''}
        ${hidden?`<button data-wh="unhide">Hiện trên web${mixed(hidden)}</button>`:''}</div></details>
      ${list.length===1?'<button class="btn" data-wh="single">Bài đơn</button>':''}
      <button class="btn pri" data-wh="bundle">Tạo bài tổng</button>`}`);
    if (open) bar.querySelector('details').open = true;
  }
  async function setHidden(hidden) {
    if (working) return;
    const verb = hidden ? 'ẩn' : 'hiện', ids = chosen().filter(r=>!!r.prefs.hidden!==hidden).map(r=>r.id);
    failure = null;
    if (!ids.length) return draw();
    working = 'Đang '+verb+' '+ids.length+' món…';
    selection();
    try {
      const {done,failed} = await api('/api/web/visibility','POST',{ids,hidden},true);
      if (failed.length) {
        // Chỉ giữ món lỗi trong phần chọn để Thử lại là đúng những món đó.
        picked.clear();
        for (const {id} of failed) if (find(id)) picked.add(id);
        failure = {hidden,text:(done.length?'Đã '+verb+' '+done.length+' món. ':'')+'Chưa '+verb+' được '+failed.length+' món: '+
          failed.map(({id,error})=>(find(id)?label(find(id)):id)+' ('+error+')').join('; ')};
      } else {
        picked.clear();
        flash('Đã '+verb+' '+done.length+' món. Web đổi sau lần đăng tới.',5000);
      }
    } catch(e) { failure = {hidden,text:'Chưa '+verb+' được món nào. '+(e.message || 'Mất kết nối với Radar.')}; }
    working = '';
    draw();
    await load();
  }

  /* ---------- link so sánh ---------- */
  function linkSay(text) { $('#wh_linkSay').textContent = text; }
  function drawLinks() {
    const code = i => '#'+esc(i.code)+(comparable(find(i.id)) && find(i.id).code===i.code ? '' : ' (ẩn)');
    put($('#wh_linkList'),(comparisons.map(l=>{
      const key = `data-token="${esc(l.token)}"`;
      return `<article><b>${l.items.map(code).join(' · ')}</b>
        <small>${l.revoked?'Chờ đăng web để thu hồi':l.published?'Đã lên web':'Chờ đăng web, khách chưa mở được'} · Tạo lúc ${new Date(l.createdAt).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'})}</small>
        ${l.revoked?'':`<div class="wh-acts"><button class="btn${l.published?' pri':''}" data-link="copy" ${key} ${l.published?'':'disabled'}>Chép link</button>
          <button class="btn" data-link="view" ${key}>Xem trước</button>
          <button class="btn" data-link="revoke" ${key}>Thu hồi</button></div>`}</article>`;
    }).join('') || '<p>Chưa có link nào.</p>')+
      (linksWaiting()?`<button class="btn pri" data-link="deploy" ${deploying?'aria-busy="true"':web.busy?'disabled':''}>${deploying?'Đang đăng':'Đăng web'}</button>`:''));
  }
  function openLinks(text = '') {
    linkSay(text);
    drawLinks();
    if (!links.open) links.showModal();
  }
  links.onclick = e => {
    if (e.target===links) return links.close();
    const b = e.target.closest('[data-link]');
    if (!b) return;
    const {link,token} = b.dataset;
    if (link==='close') return links.close();
    if (link==='deploy') return deploy();
    if (link==='revoke' && !confirm('Thu hồi link này? Khách không mở được nữa sau lần đăng web tới.')) return;
    linkSay('');
    ButtonUI.run(b,async()=>{
      try {
        if (link==='copy') {
          await navigator.clipboard.writeText('https://lccues.com/so-sanh/'+token+'/');
          linkSay('Đã chép link so sánh.');
        }
        if (link==='view') {
          linkSay('Đang dựng bản xem trước…');
          await api('/api/web/build','POST',{},true);
          const a = document.createElement('a');
          Object.assign(a,{href:'/web-preview/so-sanh/'+token+'/',textContent:'Mở trang vừa dựng',target:'_blank',rel:'noopener',className:'btn'});
          b.replaceWith(a);
          a.focus();
          linkSay('');
        }
        if (link==='revoke') {
          await api('/api/web/compare/revoke','POST',{token},true);
          await load();
          linkSay('Đã thu hồi. Đăng web để link hết hẳn.');
        }
      } catch(err) { linkSay(err.message || 'Chưa thực hiện được. Thử lại sau.'); }
    });
  };

  /* ---------- dữ liệu ---------- */
  async function load() {
    const request = ++revision;
    clearTimeout(timer);
    try {
      const data = await api('/api/warehouse','GET',null,true);
      if (request!==revision) return;
      if (data.web.busy && !deploying || data.web.checking) later(5000);   // xem lại tới khi web rảnh và kiểm xong ảnh
      const payload = JSON.stringify(data);
      const same = payload===seen && !loadError && !root.querySelector('.is-broken');
      seen = payload;
      const featured = data.featured || [];
      const rank = r => {
        if (offWeb(r)) return featured.length+2;
        if (!r.photos.length) return featured.length+1;
        const i = featured.indexOf(r.code);
        return i<0 ? featured.length : i;
      };
      for (const r of data.rows) if (!pricePanel.categories.has(r.category)) r.category = 'khac';
      rows = data.rows.sort((a,b)=>rank(a)-rank(b));
      web = data.web;
      comparisons = data.comparisons || [];
      loadedAt = Date.now();
      loadError = '';
      for (const photo of root.querySelectorAll('.wh-photo.is-broken')) {
        photo.classList.remove('is-broken');
        delete photo.dataset.src;
      }
      if (!web.pending && !linksWaiting()) deployError = '';
      for (const id of picked) if (!find(id)) picked.delete(id);
      if (same) return;   // rows vẫn là bản mới để hồ sơ món biết đã tải được, chỉ khỏi vẽ lại
    } catch(e) {
      if (request!==revision) return;
      loadError = e.message || 'Mất kết nối với Radar.';
    }
    draw();
  }
  function later(ms) {
    clearTimeout(timer);
    timer = setTimeout(()=>{ if (tab==='warehouse' && !document.hidden) load(); },ms);
  }
  async function countFolders() {
    try { foldersRead(await api('/api/stock/import','GET',null,true)); }
    catch { foldersRead({rows:[]}); }
  }
  function foldersRead(data) {
    folders = data.rows.filter(r=>r.kind!=='ignored').length+(data.sold?.rows.length || 0);
    if (mode==='issues') draw();
  }
  window.addEventListener('foldersread',e=>foldersRead(e.detail));
  // Đổi tab luôn qua show('warehouse',sub): navigation giữ địa chỉ và che vốn khi rời Bảng giá.
  // Không có sub thì về lưới, giữ nguyên bộ lọc đang dùng.
  function open(sub) {
    const next = sub==='folders' ? 'issues' : sub || 'catalog';
    if (sub==='folders') check = 'folders';
    else if (check==='folders') check = 'all';
    if (next==='prices' && mode!=='prices') pricePanel.filter({query,category});
    if (next!=='prices' && mode==='prices') {
      ({query,category} = pricePanel.filter());
      $('#wh_query').value = query;
    }
    mode = next;
    if (mode==='prices') window.pricePanel.open();
    if (mode==='issues' && !onFolders()) countFolders();   // màn thư mục tự đọc rồi báo số
    draw();
    if (mode==='kg') window.kgPanel.open();
    return load();
  }
  // Nơi khác dẫn tới danh sách món còn thiếu, ví dụ Tổng quan web.
  function openChecks() {
    clearFilter();
    pricePanel.filter({query,category});
    show('warehouse','issues');
  }
  function clearFilter() {
    category = state = query = $('#wh_query').value = '';
    check = 'all';
  }

  root.addEventListener('click',e=>{
    const b = e.target.closest('[data-wh]');
    if (!b) return;
    if (b.closest('#wh_more')) {
      $('#wh_more').open = false;
      $('#wh_more summary').focus();
    }
    const item = find(b.closest('article')?.dataset.item);
    const run = task => ButtonUI.run(b,()=>task().catch(err=>flash(err.message || 'Chưa thực hiện được. Thử lại sau.',6000,true)));
    switch(b.dataset.wh) {
      case 'prices': return show('warehouse','prices');
      case 'kg': return show('warehouse','kg');
      case 'detail': return item && window.itemPanel.open(item.id);
      case 'links': return openLinks();
      case 'again': return run(load);
      case 'sync': return run(async()=>{
        let problem;
        try { await api('/api/web/refresh','POST',{},true); }
        catch(err) {
          problem = err;
          await api('/api/drive/scan','POST',{},true).catch(()=>{});   // Notion lỗi thì thư mục ảnh vẫn được quét lại
        }
        await load();
        if (mode==='issues') countFolders();
        if (problem) throw Error('Chưa đồng bộ được Notion. '+problem.message);
        flash('Đã đồng bộ Kho.',3000);
      });
      case 'folders': return show('warehouse','folders');
      case 'deploy': return deploy();
      case 'compare': return run(async()=>{
        await api('/api/web/compare','POST',{ids:[...picked]},true);
        picked.clear();
        draw();
        await load();
        openLinks('Đã tạo link. Đăng web xong là chép gửi khách được.');
      });
      case 'hide': return setHidden(true);
      case 'unhide': return setHidden(false);
      case 'retry': return setHidden(failure.hidden);
      case 'clear': picked.clear(); return draw();
      case 'pick':
        if (working) return;
        if (!picked.delete(item.id)) picked.add(item.id);
        failure = null;
        markPick(b.closest('article'),item);
        return selection();
      case 'single': return run(()=>pwCompose([...picked][0]));
      case 'bundle':
        if (picked.size>ptLimit) return flash('Một bài tổng tối đa '+ptLimit+' món. Bỏ bớt '+(picked.size-ptLimit)+' món.',5000);
        return run(async()=>{
          const ids = [...picked];
          await loadPost(true);
          if (tab!=='warehouse') return;
          show('post','tong');
          await ptEdit(null,ids);
        });
      case 'waiting': {
        const viewing = mode==='catalog' && state==='waiting';
        clearFilter();
        pricePanel.filter({query,category});
        if (!viewing) state = 'waiting';
        if (mode!=='catalog') return show('warehouse');
        break;
      }
      case 'catalog':
        if (mode!=='catalog') return show('warehouse');
        clearFilter();
        break;
      case 'issues': return show('warehouse','issues');
      case 'check': {
        const leaving = onFolders();
        check = b.dataset.key;
        if (leaving || onFolders()) return show('warehouse',onFolders() ? 'folders' : 'issues');
        break;
      }
      case 'clearFilter': clearFilter(); break;
      default: return;
    }
    draw();
    // Kéo riêng thanh ngang, không làm nhảy cả trang.
    for (const el of root.querySelectorAll('.wh-chips [aria-pressed=true]')) {
      const box = el.parentElement, left = el.offsetLeft-box.offsetLeft;
      box.scrollLeft = Math.min(Math.max(box.scrollLeft,left+el.offsetWidth-box.clientWidth+16),Math.max(0,left-16));
    }
  });
  $('#wh_grid').addEventListener('error',e=>{
    const photo = e.target.closest('.wh-photo');
    photo.classList.add('is-broken');   // lần tải sau thử lại
    e.target.outerHTML = '<span class="mut">Chưa tải được ảnh</span>';
  },true);
  function closeOutside(e) {
    for (const menu of root.querySelectorAll('#wh_more[open], #wh_selection details[open]')) {
      if (!menu.contains(e.target)) menu.open = false;
    }
  }
  document.addEventListener('click',closeOutside);
  document.addEventListener('focusin',closeOutside);
  root.addEventListener('keydown',e=>{
    const menu = e.key==='Escape' && e.target.closest('#wh_more[open], #wh_selection details[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });
  $('#wh_query').oninput = e => { query = e.target.value; draw(); };
  $('#wh_state').onchange = e => { state = e.target.value; draw(); };
  $('#wh_type').onchange = e => { category = e.target.value; draw(); };
  $('#wh_sort').onchange = e => {
    sort = e.target.value;
    try { localStorage.setItem('lcr_whsort',sort); } catch {}
    draw();
  };
  window.addEventListener('pricesaved',e=>{
    const change = e.detail, r = find(change.id);
    seen = '';   // thẻ đã đổi trước máy chủ, lần tải tới phải vẽ lại
    if (r) {
      r.price = change.dang;
      r.priceUp = change.up;
      if (change.edited) r.updatedAt = change.edited;
      if (!offWeb(r)) {
        r.priceWeb = change.web;
        r.displayPrice = r.web.next = change.web || webPrice(change.dang);
        if (['live','changed'].includes(r.web.state) && r.web.live!==r.web.next) {
          if (r.web.state==='live') {
            web.pending++;
            if (web.counts) web.counts.changed++;
          }
          const plain = n => n ? n.toLocaleString('vi-VN') : 'Hỏi giá';
          Object.assign(r.web,{state:'changed',why:'Giá '+plain(r.web.live)+' → '+plain(r.web.next)});
        }
      }
      draw();
    }
    // Lần tải đang dở có thể còn giá cũ. Ở Bảng giá thì chờ về lưới mới tải lại.
    ++revision;
    if (tab==='warehouse' && (mode!=='prices' || !loadedAt)) later(400);
  });
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && tab==='warehouse' && mode!=='prices' && (web.checking || Date.now()-loadedAt>30000)) load();
  });
  return {open,openChecks,clearFilter,waiting,deploy:deployFrom,reload:load,rows:()=>rows,find};
})();
