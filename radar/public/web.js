'use strict';
window.webPanel = (() => {
  const root = document.getElementById('web');
  const q = s => root.querySelector(s), qa = s => [...root.querySelectorAll(s)];
  const tabs = [[5,'Tổng quan'],[0,'Sản phẩm'],[1,'Ảnh và video'],[2,'Giao diện'],[6,'Trang chủ'],
    [7,'Chính sách và liên hệ'],[8,'SEO và thống kê'],[3,'Hóa đơn'],[4,'Xuất bản']];
  const post = (name, data = {}) => api('/api/web/' + name, 'POST', data, true);
  const money = v => v ? v.toLocaleString('vi-VN') + ' đ' : '—';
  const stamp = at => at ? new Date(at).toLocaleString('vi-VN') : 'Chưa đăng';
  const safe = v => esc(String(v ?? ''));
  const check = (name,label,on) => `<label class="wc"><input type="checkbox" name="${name}" ${on?'checked':''}>${label}</label>`;
  const field = (name,label,v,type='text',extra='') => `<label>${label}<input type="${type}" name="${name}" value="${safe(v)}" ${extra}></label>`;
  const area = (name,label,v) => `<label>${label}<textarea rows="3" name="${name}" maxlength="${({policyText:1500,description:200,returns:380,videos:3000})[name]||500}">${safe(v)}</textarea></label>`;
  const select = (name,label,opts,value) => `<label>${label}<select name="${name}">${opts.map(([k,v])=>`<option value="${safe(k)}" ${k===value?'selected':''}>${safe(v)}</option>`).join('')}</select></label>`;
  const btn = (action,label,extra='') => `<button type="button" class="btn" data-web="${action}" ${extra}>${label}</button>`;
  const save = label => `<button class="btn pri" type="submit">${label}</button>`;
  const photo = (r,n) => '/api/web/photo?' + new URLSearchParams({dir:r.dir,f:n,thumb:'1'});
  const thumb = (r,n) => n ? `<img loading="lazy" class="wthumb" src="${safe(photo(r,n))}" alt="">` : '<span class="wthumb">—</span>';
  const gridCover = row => row.photos.includes(row.prefs.gridCover) ? row.prefs.gridCover : row.photos[0];
  const list = () => state.rows.filter(r=>!r.sold);
  const control = name => q('[name="'+name+'"]');
  const selected = new Set();
  let heroEditor;
  function navigation() {
    const link = ([i,title]) => btn('tab',title,`data-index="${i}" aria-pressed="${i===page}"`);
    const primary = [5,0,2];
    const more = !primary.includes(page);
    return `<div class="wtabs" role="group" aria-label="Quản lý web">
      ${tabs.filter(([i])=>primary.includes(i)).map(link).join('')}
      <button type="button" class="btn" id="webMore" aria-expanded="${more}" aria-controls="webExtra">Thêm ▾</button>
    </div><div id="webExtra" ${more?'':'hidden'}>${tabs.filter(([i])=>!primary.includes(i)).map(link).join('')}</div>`;
  }
  const render = () => {
    root.innerHTML = `${navigation()}
      ${state.error?`<div class="card down" role="alert">${safe(state.error)} ${btn('drive','Mở Từ Drive')}</div>`:''}
      <div id="wcontent">${[stock,drive,style,bill,publish,overview,home,policy,seo][page]()}</div>`;
    heroEditor = page===6 ? window.backgroundEditor(q('.bg-panel'),state.config.site.backgrounds,post,safe,previewDraft) : null;
    if (page===0) table();
    if (page===3) updateBill();
  };
  let state={rows:[],orphan:[]}, page=5, rowsAt=0, dirty=false, search='', onlyMissing=false, editing='', draft, receipt, busy=false;
  async function load(reuse=false) {
    const needsRows=[0,1,3].includes(page);
    if(!reuse || (needsRows && (Date.now()-rowsAt>25000 || (page===3 && !('qr' in state.config))))) {
      if (needsRows) {
        const data=await api('/api/web/status'+(page===3?'?invoice=1':'?compact=1'));
        state={...state,...data,error:data.error};
        rowsAt=Date.now();
      } else state={...state,...await api('/api/web/overview'),error:''};
    }
    dirty=false;
    render();
    const warning = document.getElementById('wVideoWarn');
    if (page===5 && state.needsEncoder && warning) {
      api('/api/web/video-count','GET',null,true).then(({count})=>{
        if (!count || !warning.isConnected) return;
        warning.textContent='Có '+count+' video trong thư mục nhưng máy chưa có FFmpeg. Chạy Cai-ffmpeg.bat rồi làm mới Tổng quan.';
        warning.hidden=false;
      }).catch(()=>{ warning.textContent='Chưa kiểm tra được video. Hãy kiểm tra kết nối Drive.'; warning.hidden=false; });
    }
  }
  function stock() {
    const rows = list(), missing = rows.filter(r=>r.missing.length).length;
    const available = new Map(rows.filter(r=>!r.prefs.hidden && r.code && r.photos.length).map(r=>[r.id,r.code]));
    for (const id of selected) if (!available.has(id)) selected.delete(id);
    const links = (state.comparisons || []).map(link=>{
      const codes = link.items.map(i=>'#'+safe(i.code)+(available.get(i.id)===i.code?'':' (ẩn)')).join(' · ');
      const status = link.revoked?'Chờ thu hồi':link.published?'Đã đăng':'Chờ xuất bản';
      const attr = 'data-token="'+safe(link.token)+'"';
      return `<div class="wbar wdir"><div><b>${codes}</b><small>${status} · Tạo lúc ${stamp(link.createdAt)}</small></div>
        ${link.revoked?'':`<div class="wa">${btn('viewCompare','Xem trước',attr)}
        ${btn('copyCompare','Chép link so sánh',attr+(link.published?'':' disabled'))}
        ${btn('revokeCompare','Thu hồi',attr)}</div>`}</div>`;
    }).join('');
    return `<div class="card wstock">
      <div class="wbar"><div><h2>${rows.length} cây còn hàng</h2><span class="mut">${rows.filter(r=>r.code && !r.prefs.hidden && r.photos.length).length} có ảnh và đang bật · ${missing} thiếu thông tin</span></div>
      <div class="wa">${btn('reload','Quét lại') }${btn('refresh','Đồng bộ Notion')}</div></div>
      <div class="wa wfilter"><input type="search" name="search" aria-label="Tìm trong Kho" placeholder="Tìm mã, tên, hãng" value="${safe(search)}">
      ${check('missing','Chỉ cây thiếu',onlyMissing)} <span class="${state.connected?'up':'mut'}">${state.connected?'Đã nối Kho':'Chưa đồng bộ Kho'}</span></div>
      <div class="wa">${btn('compare','Tạo link so sánh','id="wCompare"')}
        <span id="wSelection" class="mut" role="status"></span></div>
      <details id="wLinks" class="wdir" ${state.comparisons?.some(l=>l.revoked || !l.published)?'open':''}>
        <summary>Link gửi khách (${state.comparisons?.length || 0})</summary>
        <p class="mut">Chọn 2–8 cây đang bật. Ai có link đều xem được. Tạo link, ẩn cây đã bán và thu hồi có hiệu lực sau lần xuất bản thành công tiếp theo.</p>
        ${links}${btn('jump','Mở Xuất bản','data-index="4"')}</details>
      <div class="wscroll"><table><thead><tr><th>Cây</th><th>Loại</th><th class="num">Giá Kho</th><th class="num">Giá web</th><th>Thiếu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody></tbody></table></div></div>`;
  }
  function selection() {
    q('#wCompare').disabled = selected.size < 2 || selected.size > 8;
    q('#wSelection').textContent = selected.size
      ? list().filter(r=>selected.has(r.id)).map(r=>'#'+r.code).join(' · ')
      : 'Chọn 2–8 cây để gửi khách';
  }
  function table() {
    selection();
    const matches = list().filter(r=>(!onlyMissing || r.missing.length) && strip([r.code,r.name,r.specs.brand].join(' ')).toLowerCase().includes(strip(search).toLowerCase()));
    q('tbody').innerHTML = matches.map(r=>{
      const visible = !r.prefs.hidden && r.code && r.photos.length;
      return `<tr data-id="${safe(r.id)}"><td><div class="wname"><input type="checkbox" name="compare" aria-label="So sánh #${safe(r.code)}" ${selected.has(r.id)?'checked':''} ${visible?'':'disabled'}>
        ${thumb(r,gridCover(r))}<div><b>${safe(r.name)}</b><small>#${safe(r.code||'—')} · ${r.photos.length} ảnh${r.prefs.profile?' · Có hồ sơ':''}</small></div></div></td>
        <td>${safe(r.specs.type||'—')}</td><td class="num">${money(r.price)}</td><td class="num"><b>${money(r.displayPrice)}</b>${r.priceWeb?'<small>Đặt riêng</small>':''}</td>
        <td class="wlack">${r.missing.length?safe(r.missing.join(', ')):'<span class="mut">—</span>'}</td>
        <td><button class="wshow" data-web="toggle" aria-pressed="${!r.prefs.hidden}" title="Bật hoặc ẩn cây này">${r.prefs.hidden?'Đã ẩn':visible?'Đang bật':'Chờ ảnh / mã'}</button></td>
        <td><div class="wa">${btn('edit',editing===r.id?'Đóng':'Sửa') }${btn('copy','Chép link',visible?'':'disabled')}</div></td></tr>
        ${editing===r.id?`<tr><td colspan="7" class="wdetail">${editor(r)}</td></tr>`:''}`;
    }).join('') || '<tr><td colspan="7" class="wempty">Không có cây phù hợp. Kiểm tra Kho hoặc bộ lọc.</td></tr>';
    if (editing && q('#wprices')) pricePanel.mount(q('#wprices'),editing);
  }
  window.addEventListener('pricesaved',e=>{
    const change=e.detail, row=state.rows.find(r=>r.id===change.id);
    if (!row) return;
    row.price=change.dang; row.priceWeb=change.web;
    row.displayPrice=change.web || webPrice(change.dang);
    if (change.edited) row.updatedAt=change.edited;
    const tr=qa('tr[data-id]').find(el=>el.dataset.id===change.id);
    if (tr) {
      tr.cells[2].textContent=money(row.price);
      tr.cells[3].innerHTML='<b>'+money(row.displayPrice)+'</b>'+(row.priceWeb?'<small>Đặt riêng</small>':'');
    }
  });
  function pictures() {
    const r = draft;
    return r.names.map((n,i)=>`<div class="wpic" draggable="true" data-index="${i}">${thumb(r,n)}
      <div class="wa">${btn('left','←',`aria-label="Đưa ảnh ${i+1} lên trước" ${i?'':'disabled'}`)}
      ${btn('right','→',`aria-label="Đưa ảnh ${i+1} ra sau" ${i===r.names.length-1?'disabled':''}`)}</div>
      <label class="wc"><input type="checkbox" name="gridCover" ${r.prefs.gridCover===n?'checked':''}
        ${r.prefs.excluded.includes(n)?'disabled':''} aria-label="Bìa lưới ảnh ${i+1}">Bìa lưới</label>
      ${check('skip','Ẩn ảnh',r.prefs.excluded.includes(n))}
      ${check('spin','Góc 360°',r.prefs.profile?.spin?.includes(n))}
      ${btn('mark','Đánh dấu',`aria-label="Đánh dấu ảnh ${i+1}"`)}</div>`).join('') || '<span class="mut">Chưa có ảnh</span>';
  }
  const measurements = [
    ['weightG','Khối lượng món (g)',5000],['buttG','Chuôi (g)',1500],
    ['shaftG','Ngọn (g)',500],['balanceCm','Cân bằng từ đuôi (cm)',200]
  ];
  function profileFields(r) {
    const info = r.prefs.profile || {};
    const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
    return `<details class="wprofile" ${r.prefs.profile?'open':''}>
      <summary>Hồ sơ kiểm tra · Khách xem trên web</summary>
      <small>Chỉ điền số đo thực tế. Bỏ trống ô chưa kiểm tra. Hồ sơ được lưu trong Radar.</small>
      <div class="wfields">
        ${field('checkedAt','Ngày kiểm tra',info.checkedAt,'date',`min="1900-01-01" max="${today}"`)}
        ${measurements.map(([key,label,max]) =>
          field(key,label,info[key],'number',`min="0.1" max="${max}" step="0.1" inputmode="decimal"`)).join('')}
        ${select('straightness','Độ thẳng',[['','Chưa kiểm tra'],['straight','Thẳng'],['slight','Đảo nhẹ'],['bent','Cong']],info.straightness)}
        ${select('method','Cách kiểm tra',[['','Chưa ghi'],['sight','Quan sát dọc thân'],['roll','Lăn trên bàn'],['gauge','Đo bằng dụng cụ']],info.method)}
      </div>
      <div class="wfields">
        ${field('accessories','Phụ kiện đi kèm',info.accessories,'text','maxlength="300"')}
        ${field('repairs','Lịch sử sửa chữa',info.repairs,'text','maxlength="300"')}
      </div>
    </details>`;
  }
  function mediaNotes() {
    const { marks = [], spin = [], hashes } = draft.prefs.profile || {};
    const hidden = file => draft.prefs.excluded.includes(file) || !draft.names.includes(file);
    const incomplete = spin.some(hidden);
    const blocked = incomplete || spin.length < 4;
    return `${spin.length ? `<div class="wa wframes">
      <b class="${blocked?'down':''}">${spin.length} góc · ${incomplete ? 'Thiếu ảnh hoặc có ảnh ẩn, bộ xoay sẽ tạm ẩn' :
        spin.length<4?'Chọn thêm '+(4-spin.length)+' ảnh':'Xoay theo thứ tự ảnh trên'}</b>
      ${btn('clearSpin','Bỏ bộ xoay')}</div>` : ''}
      ${hashes && (marks.length || spin.length) ? check('renewPhotos','Tôi đã xem lại dấu và góc xoay sau khi thay ảnh cùng tên trên Drive',draft.renewPhotos) : ''}
      ${marks.map(({file,label,x,y},i)=>{
        const pos = draft.names.indexOf(file);
        const open = draft.activeMark===i && pos!==-1;
        const attr = `data-index="${i}"`;
        const src = '/api/web/photo?' + new URLSearchParams({dir:draft.dir,f:file});
        return `<div class="wmark">
          <div class="wa">
            ${thumb(draft,pos===-1?null:file)}
            <label>Dấu ${i+1} · ${pos===-1?'Mất ảnh':'Ảnh '+(pos+1)}${hidden(file)?' · Tạm ẩn trên web':''}
              <input name="markText" ${attr} required maxlength="160" placeholder="Ví dụ, vết xước nhỏ gần đuôi" value="${safe(label)}">
            </label>
            ${pos===-1?'':btn('locate',open?'Thu gọn':'Chọn vị trí',attr+` aria-expanded="${open}"`)}
            ${btn('removeMark','Xóa dấu',attr)}
          </div>
          ${open?`<small>Chọn vị trí trên ảnh hoặc dùng phím mũi tên để dịch dấu.</small>
            <button type="button" class="wtarget" ${attr} aria-label="Vị trí dấu ${i+1}">
              <img src="${safe(src)}" alt="Ảnh ${pos+1}" draggable="false">
              <span style="left:${Number(x)}%;top:${Number(y)}%"></span>
            </button>`:''}
        </div>`;
      }).join('')}`;
  }
  function readProfile(inputs) {
    const { marks = [], spin = [] } = draft.prefs.profile || {};
    const info = {};
    for (const [key] of measurements) {
      if (inputs.get(key)) info[key] = Number(inputs.get(key));
    }
    for (const key of ['checkedAt','straightness','method','accessories','repairs']) {
      const text = inputs.get(key).trim();
      if (text) info[key] = text;
    }
    if (info.method && !info.straightness) throw Error('Chọn kết quả kiểm tra độ thẳng.');
    if (marks.length) info.marks = marks;
    if (spin.length) {
      info.spin = draft.names.filter(file=>spin.includes(file));
      info.spin.push(...spin.filter(file=>!draft.names.includes(file)));
    }
    return info;
  }
  const labels = {type:'Loại',brand:'Hãng',joint:'Ren',condition:'Tình trạng %',tipMm:'Đường kính tẩy (mm)',tip:'Đầu tẩy',material:'Chất liệu',size:'Kích cỡ bao'};
  function editor(r) {
    const p = r.specs;
    return `<div id="wprices"></div><form data-form="item"><h3>Thông tin Kho · #${safe(r.code)}</h3><div class="wfields">
      ${field('name','Tên cây',r.name,'text','required') }
      ${Object.entries(labels).map(([k,label])=>field(k,label,p[k],['tipMm','condition'].includes(k)?'number':'text','step="any"')).join('')}
      ${select('spa','Spa',[['','Chưa rõ'],['true','Đã spa'],['false','Chưa spa']],String(p.spa??''))}
      ${check('full','Full cây',p.full)}
      ${area('conditionNote','Mô tả tình trạng',p.conditionNote)}</div>
      <h3>Chỉ trên web</h3><div class="wfields">
      ${area('videos','Video Drive thêm (không bắt buộc), mỗi dòng một link hoặc ID',r.prefs.videos.join('\n'))}
      ${check('hidden','Ẩn cây',r.prefs.hidden)}</div>
      ${profileFields(r)}
      <p class="mut">Kéo ảnh hoặc bấm mũi tên để đổi thứ tự. Chọn Bìa lưới để dùng ảnh riêng ngoài kho. Bỏ chọn để dùng ảnh đầu tiên đang hiện.${r.clips.length?' Video trong thư mục (tự lên web 720p, tối đa 2 video, cần ffmpeg) · '+safe(r.clips.join(', ')):' Muốn có video thì bỏ file mp4/mov vào thư mục của cây, web tự lấy.'}</p>
      ${r.names.length?'<p class="mut">Đánh dấu để chỉ vết xước. Chỉ chọn Góc 360° khi có 4–72 ảnh chụp lần lượt đủ một vòng.</p>':''}
      <div class="wa" id="wpics">${pictures()}</div>
      <div id="wmarks">${mediaNotes()}</div>
      <div class="wa wend">${save('Lưu thay đổi')}${btn('cancel','Hủy')}</div></form>`;
  }
  async function saveItem(form) {
    const r = state.rows.find(x=>x.id===editing);
    const inputs = new FormData(form), patch = {};
    for (const [key,original] of Object.entries({...r.specs,name:r.name})) {
      const raw = inputs.get(key)?.trim() || '';
      const v = key==='full' ? inputs.has(key) : key==='spa' ? raw ? raw==='true':null :
        ['condition','tipMm'].includes(key) ? raw ? Number(raw):null : raw;
      if (v !== (key==='full'?!!original:original)) patch[key]=v;
    }
    const prefs = {order:draft.names,gridCover:draft.prefs.gridCover || '',hidden:inputs.has('hidden'),excluded:draft.prefs.excluded,
      videos:inputs.get('videos').trim().split(/\s+/).filter(Boolean)};
    const info = readProfile(inputs);
    if (Object.keys(info).length || r.prefs.profile) prefs.profile = info;
    if (Object.keys(patch).length && !confirm('Ghi các ô vừa sửa vào Kho Notion?')) return;
    await post('item',{id:r.id,updatedAt:r.updatedAt,patch,prefs,
      profileRevision:r.prefs.profileRevision, renewPhotos:inputs.has('renewPhotos')});
    editing=''; await load(); flash('Đã lưu cây');
  }
  function drive() {
    return `<div class="card"><h2>Thư mục ảnh trên máy</h2><form data-form="drive" class="wa">
      ${field('driveRoot','Đường dẫn Google Drive',state.config.driveRoot,'text','required') }${save('Lưu và quét')}</form>
      <p class="mut">Chọn thư mục gốc chứa các loại gậy, hoặc thư mục có Kho và Đã Bán.</p>
      <div class="wa">${btn('prepare','Tạo cột Web còn thiếu') }<span class="mut">Bổ sung thông số Kho và cột giá cho CSKH khi cần.</span></div></div>
      <div class="card"><div class="wbar"><h2>Thư viện sản phẩm</h2><span class="mut">${list().length} cây</span></div>
      <p class="mut">Chọn cây để đổi ảnh bìa, sắp xếp, ẩn ảnh hoặc dán link video Drive.</p>
      <div class="wmedia">${list().map(r=>`<button type="button" class="wmediaitem" data-web="media" data-id="${safe(r.id)}">
      ${thumb(r,gridCover(r))}<span><b>${safe(r.code)} · ${safe(r.name)}</b><small>${r.photos.length} ảnh · ${r.clips.length + r.prefs.videos.length} video</small></span></button>`).join('')}</div></div>
      <div class="card"><div class="wbar"><h2>Có ở Drive, chưa có ở Notion · ${state.orphan.length}</h2>${btn('reload','Quét lại')}</div>
      ${state.orphan.map((f,i)=>`<div class="wbar wdir"><div class="wname">${thumb(f,f.photos[0])}<div><b>${safe(f.name)}</b><small>${f.consigned?'Ký gửi · ':''}${safe(f.type)} · ${f.photos.length} ảnh · ${f.videos.length} video</small></div></div>
      ${btn('create','Tạo dòng Kho',`data-index="${i}"`)}</div>`).join('') || '<p class="mut">Không có thư mục ảnh nào đang chờ nối.</p>'}</div>`;
  }

  const publishedRows = () => state.snapshot?.products || [];
  const link = (page,label,extra='')=>btn('jump',label,`data-index="${page}" ${extra}`);
  const online = 'https://lccues.com/';
  const logs = items => items.map(l=>`<div class="wbar wdir"><div><b class="${l.error?'down':''}">${safe(l.message)}</b>
    <small>${stamp(l.at)} · ${l.auto?'Tự động':'Thủ công'}</small></div>
    <span>${l.count!=null?l.count+' cây · '+l.sold+' đã bán':''}${l.skipped?.length?' · Lỗi ảnh '+safe(l.skipped.join(', ')):''}</span></div>`).join('') || '<p class="mut">Chưa có lượt đăng hay xem trước.</p>';
  function overview() {
    const p=state.published, snap=state.snapshot, items=publishedRows();
    const incomplete=items.filter(i=>i.missing), photos=items.reduce((n,x)=>n+x.photos,0);
    const stat=(name,value,sub)=>`<div><span>${name}</span><strong>${value??'—'}</strong><small>${sub}</small></div>`;
    return `<div class="card wsummary">
      <div class="wbar"><div><h2>lccues.com</h2><small>${p?'Đăng lần cuối · '+stamp(p.at):'Chưa có lần đăng từ Radar'}</small></div>
      <div class="wa"><a class="btn" href="${online}" target="_blank" rel="noopener">Mở website ↗</a>${link(4,'Xuất bản','data-primary')}</div></div>
      <div class="wmetrics">${stat('Đang bán',p?.count,'Lần đăng gần nhất')}${stat('Đã bán',p?.sold,'Không hiển thị giá')}
      ${stat('Ảnh sản phẩm',snap?photos:null,'Bản trên máy')}${stat('Thiếu thông tin',snap?incomplete.length:null,'Cây trong bản trên máy')}</div></div>
      <div id="wInbox" class="card"><div class="wbar">
        <div><h2>Yêu cầu từ website</h2><small>Tư vấn, săn cơ, theo dõi giá, giữ chỗ, hẹn thử, đổi bù và ký gửi</small></div>
        ${btn('inbox','Mở hộp thư')}</div></div>
      <div class="wpanes"><div class="card"><div class="wbar"><h2>Việc cần xem</h2>${btn('reload','Làm mới')}</div>
      <p id="wVideoWarn" class="down" role="status" hidden></p>
      <div class="wdir wbar"><div><b>Thông tin sản phẩm</b><small>${!snap?'Chưa dựng bản xem trước':incomplete.length?'Còn thiếu ở '+incomplete.slice(0,4).map(i=>'#'+safe(i.code)).join(', ')+(incomplete.length>4?' và '+(incomplete.length-4)+' cây khác':''):'Đã đủ thông số trong bản trên máy'}</small></div>${link(0,'Xem sản phẩm',incomplete.length?'data-missing="1"':'')}</div>
      <div class="wdir wbar"><div><b>Kho Notion</b><small>${state.connected?'Đã kết nối':'Chưa đồng bộ Kho'}</small></div>${link(1,'Ảnh và video')}</div>
      <div class="wdir wbar"><div><b>Tự đăng</b><small>${state.config.auto?'Đang bật · 10 phút khi Radar chạy':'Đang tắt'}${state.busy?' · Đang xử lý':''}</small></div>${link(4,'Cài đặt')}</div>
      <div class="wdir wbar"><div><b>Google Analytics</b><small>${state.config.analyticsOn?'Đã bật trong cấu hình':'Đang tắt'}</small></div>${link(8,'SEO và thống kê')}</div>
      </div><div class="card"><div class="wbar"><h2>Hoạt động gần đây</h2>${link(4,'Xem tất cả')}</div>${logs(state.log.slice(0,4))}</div></div>`;
  }
  function preview() {
    return `<div class="card wpreview"><div class="wbar"><h2>Xem trước</h2>${state.snapshot?'<a href="/web-preview/" target="_blank" rel="noopener">Mở toàn trang ↗</a>':''}</div>
      ${state.snapshot?'<small>'+stamp(state.snapshot.at)+'</small><iframe title="Xem trước lccues.com" src="/web-preview/"></iframe>':'<p class="mut">Lưu và xem trước để dựng web trên máy.</p>'}</div>`;
  }
  function siteForm(title,body,side=preview()) {
    return `<div class="wsplit"><form class="card" data-form="site"><h2>${title}</h2>${page===2?link(6,'Chỉnh ảnh nền và nội dung trang chủ'):''}${body}
      <p class="mut">${state.config.auto?'Tự đăng đang bật. Thay đổi đã lưu sẽ lên web ở lượt tiếp theo.':'Bản lưu chỉ ở trên máy đến khi anh bấm đăng.'}</p>
      <div class="wa wend">${save('Lưu và xem trước')}${btn('saveOnly','Lưu nhanh')}</div></form>${side}</div>`;
  }
  function style() {
    const s=state.config.site;
    return siteForm('Giao diện và bố cục',`
      <fieldset class="w-appearance">
        <legend>Giao diện mặc định</legend>
        <label><input type="radio" name="appearance" value="olive" ${s.layout.appearance==='olive'?'checked':''}>Ô liu</label>
        <label><input type="radio" name="appearance" value="modern" ${!['classic','olive'].includes(s.layout.appearance)?'checked':''}>Mới</label>
        <label><input type="radio" name="appearance" value="classic" ${s.layout.appearance==='classic'?'checked':''}>Cũ</label>
        <p class="mut">Ô liu dùng tiêu đề Spectral và màu cát cố định. Bảng màu bên dưới áp dụng cho Mới và Cũ.</p>
        <p class="mut">Áp dụng cho khách lần đầu ghé web và khách chọn “Theo cửa hàng”.</p>
      </fieldset>
      <div class="wfields">
      ${select('font','Phông chữ',[['archivo','Archivo'],['barlow','Barlow'],['montserrat','Montserrat'],['plus-jakarta-sans','Plus Jakarta Sans'],['be-vietnam-pro','Be Vietnam Pro']],s.font)}
      ${field('logoSize','Cỡ logo (px)',s.logoSize,'number','min="60" max="600" required')}
      ${select('columns','Số cột trên máy tính',['2','3','4'].map(n=>[n,n+' cột']),String(s.layout.columns))}
      ${field('max','Số cây đã bán',s.sold.max,'number','min="1" max="100" required')}</div>
      <div class="wa">${check('show','Hiện cây đã bán',s.sold.show)}${check('buyShow','Hiện mục thu gậy',s.layout.buy)}</div>
      <div class="wbar"><h3>Bảng màu</h3>${btn('cream','Dùng màu kem')}</div>
      <div class="wfields">${Object.entries({bg:'Nền trang',ink:'Chữ và nút',case:'Nền ảnh',paper:'Nền bộ lọc'}).map(([k,v])=>field(k,v,s.colors[k],'color')).join('')}</div>`);
  }
  function home() {
    const s=state.config.site, items=publishedRows(), codes=s.showcase.codes;
    const choices=[['','Chưa chọn'],...items.map(p=>[p.code,'#'+p.code+' · '+p.name])];
    for(const c of codes) if(!items.some(p=>p.code===c)) choices.push([c,'#'+c+' · Chưa có trong bản trên máy']);
    return siteForm('Nội dung trang chủ',`<div class="bg-panel"></div>${area('heroTitle','Tiêu đề chính',s.hero.title)}${area('heroSub','Lời giới thiệu',s.hero.sub)}
      ${field('buyTitle','Tiêu đề thu gậy',s.buy.title)}${area('buyText','Nội dung thu gậy',s.buy.text)}
      <h3>Cây nổi bật</h3>${check('featured','Hiện trước danh sách sản phẩm',s.showcase.show)}
      <small>Chọn tối đa 3 cây từ bản trên máy. Cây đã bán hoặc bị ẩn sẽ không hiện.</small>
      ${[0,1,2].map(i=>select('pick'+i,'Vị trí '+(i+1),choices,codes[i]||'')).join('')}`);
  }
  function policy() {
    const s=state.config.site;
    return siteForm('Chính sách và liên hệ',`${field('area','Khu vực',s.contact.area,'text','required')}
      ${field('messenger','Link Messenger',s.contact.messenger,'url','required')}
      ${field('zalo','Số Zalo',s.contact.zalo,'tel','required pattern="[0-9]{9,11}"')}
      <h3>Chính sách công khai</h3>${check('policyShow','Hiện ở cuối trang chủ',s.policy.show)}
      ${field('policyTitle','Tiêu đề chính sách',s.policy.title,'text','maxlength="90"')}
      ${area('policyText','Nội dung đã duyệt',s.policy.text)}
      <small>Phần đổi trả trên ảnh hóa đơn chỉnh riêng ở mục Hóa đơn.</small>`);
  }
  function stats() {
    const counts=new Map(), rows=publishedRows();
    for (const row of rows) counts.set(row.type||'Chưa rõ',(counts.get(row.type||'Chưa rõ')||0)+1);
    const videos=rows.reduce((n,r)=>n+r.videos,0);
    return `<div><div class="card"><h2>Bản trên máy</h2><small>${state.snapshot?stamp(state.snapshot.at):'Chưa có bản dựng'}</small>
      ${[...counts].sort((a,b)=>b[1]-a[1]).map(([name,n])=>`<div class="wstat"><span>${safe(name)}</span><progress max="${rows.length}" value="${n}"></progress><b>${n}</b></div>`).join('')}
      <p>${rows.length} cây đang bán · ${videos} video · ${state.snapshot?.sold||0} đã bán</p>
      <small>${state.log.length} lượt xử lý gần nhất · ${state.log.filter(l=>l.error).length} lỗi</small></div>
      <div class="card"><h2>Kết quả tìm kiếm mẫu</h2><small>https://lccues.com/</small>
      <h3 class="wseoTitle">${safe(state.config.site.seo.title)}</h3><p class="wseoText">${safe(state.config.site.seo.description)}</p>
      <a href="/web-preview/" target="_blank" rel="noopener">Mở bản trên máy ↗</a> · <a href="https://lccues.com/sitemap.xml" target="_blank" rel="noopener">Sơ đồ website ↗</a></div></div>`;
  }
  function seo() {
    const c=state.config,s=c.site;
    return siteForm('SEO và thống kê',`${field('seoTitle','Tiêu đề trang chủ',s.seo.title,'text','required maxlength="80"')}
      ${area('description','Mô tả tìm kiếm và chia sẻ',s.seo.description)}
      <small>Tối đa 200 ký tự. Mỗi cây có link và ảnh chia sẻ riêng.</small>
      <h3>Google Analytics 4</h3>${field('analyticsId','Mã đo lường',c.analyticsId,'text','maxlength="26" placeholder="G-XXXXXXXXXX" autocomplete="off"')}
      ${check('analyticsOn','Đo lượt xem và bấm liên hệ trên website thật',c.analyticsOn)}
      <p class="mut">Chỉ nhập mã G-… của luồng web. Bản xem trước trên máy không gửi dữ liệu.</p>
      <a href="https://analytics.google.com/" target="_blank" rel="noopener">Mở báo cáo Google Analytics ↗</a>`,stats());
  }
  function stylePatch(form) {
    const f=new FormData(form),get=k=>String(f.get(k)||'').trim(),s=structuredClone(state.config.site);
    const patch={site:s,compact:true};
    if(page===2) {
      s.font=get('font');s.logoSize=Number(get('logoSize'));
      s.colors=Object.fromEntries(Object.keys(s.colors).map(k=>[k,get(k).toUpperCase()]));
      s.sold={max:Number(get('max')),show:f.has('show')};
      s.layout={columns:Number(get('columns')),buy:f.has('buyShow'),appearance:get('appearance')};
    } else if(page===6){
      s.hero={title:get('heroTitle'),sub:get('heroSub')}; s.buy={title:get('buyTitle'),text:get('buyText')};
      const codes=[0,1,2].map(i=>get('pick'+i)).filter(Boolean);
      if(new Set(codes).size!==codes.length) throw Error('Mỗi vị trí cần một cây khác nhau.');
      s.backgrounds=heroEditor.read();
      s.showcase={show:f.has('featured'),codes};
    } else if(page===7){
      s.contact={area:get('area'),zalo:get('zalo'),messenger:get('messenger')};
      s.policy={show:f.has('policyShow'),title:get('policyTitle'),text:get('policyText')};
      if(s.policy.show&&!s.policy.text) throw Error('Nhập chính sách đã duyệt trước khi cho hiện.');
    } else if(page===8){
      s.seo={title:get('seoTitle'),description:get('description')};
      patch.analyticsId=get('analyticsId');patch.analyticsOn=f.has('analyticsOn');
    }
    return patch;
  }
  let previewTimer;
  function previewDraft() {
    clearTimeout(previewTimer);
    const form=q('[data-form=site]'), frame=q('.wpreview iframe');
    if (!form || !frame) return;
    previewTimer=setTimeout(()=>{
      if (!form.isConnected || !frame.contentWindow) return;
      let patch;
      try { patch=stylePatch(form); } catch { return; }
      frame.contentWindow.postMessage({type:'lc-preview',site:patch.site,slide:heroEditor?.index()},location.origin);
    },140);
  }
  window.addEventListener('message',e=>{
    if(e.origin===location.origin && e.source===q('.wpreview iframe')?.contentWindow && e.data?.type==='lc-ready') previewDraft();
  });
  async function saveStyle(form,build=true) {
    if (!form.reportValidity()) return;
    const patch=stylePatch(form);
    state.config=await post('config',patch); dirty=false;
    if (build) {
      try { await post('build'); }
      catch(e) { throw Error('Đã lưu, chưa dựng được bản xem trước. '+e.message); }
    }
    await load(); flash(build?'Đã lưu và tạo bản xem trước':'Đã lưu cài đặt');
  }
  const readImage = f => new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Không đọc được ảnh QR'));
    reader.readAsDataURL(f);
  });
  async function saveReceipt(form) {
    const f=new FormData(form), qr=f.get('qr'), config={returns:f.get('returns')};
    if(qr.size>3000000) throw Error('Chọn ảnh QR dưới 3 MB');
    if(qr.size) config.qr=await readImage(qr);
    else if(f.has('clearQr')) config.qr='';
    state.config=await post('config',config);
    dirty=false;
    flash('Đã lưu thông tin hóa đơn');
    render();
  }
  function receiptForm() {
    const c=state.config;
    return `<details class="card"><summary>QR và câu đổi trả trên hóa đơn</summary>
      <form data-form="receipt">${area('returns','Câu đổi trả đã duyệt',c.returns)}
      <label>QR nhận tiền · tự cắt phần mã · tối đa 3 MB<input type="file" name="qr" accept="image/png,image/jpeg,image/webp"></label>
      ${c.qrUnreadable?'<p class="warn">Chưa đọc được mã. Chọn ảnh rõ, đủ bốn góc.</p>'+check('clearQr','Bỏ QR hiện tại',false):''}
      ${c.qr?`<div class="wa"><img class="wqr" alt="QR hiện tại" src="${safe(c.qr)}">${check('clearQr','Bỏ QR hiện tại',false)}</div>`:''}
      <div class="wa wend">${save('Lưu thông tin hóa đơn')}</div></form></details>`;
  }
  function billItems() {
    return [...list().filter(r=>r.code), ...(state.consigned || [])];
  }

  function billLine(item, manual=false) {
    const group = (label,rows) => rows.length ? `<optgroup label="${label}">${rows.map(r=>
      `<option value="${safe(r.id)}" ${r.id===item?.id?'selected':''}>#${safe(r.code)} · ${safe(r.name)}</option>`
    ).join('')}</optgroup>` : '';
    return `<div class="wbillLine">
      <label class="wbillName">Sản phẩm
        <select name="id" required>
          <option value="">Chọn món</option>
          ${group('Hàng nhà',list().filter(r=>r.code))}
          ${group('Ký gửi',state.consigned || [])}
          <option value="manual" ${manual?'selected':''}>Tự nhập món</option>
        </select>
      </label>
      ${field('price','Giá chốt (đ)',item?.price || '','text','inputmode="numeric" required placeholder="Nhập giá"')}
      ${btn('removeLine','Bỏ','aria-label="Bỏ món khỏi hóa đơn"')}
      <label class="wbillManual" ${manual?'':'hidden'}>Tên trên hóa đơn
        <input name="manualName" maxlength="130" required ${manual?'':'disabled'} placeholder="Ví dụ bọc tay, phấn">
      </label>
    </div>`;
  }

  function bill() {
    const first = billItems()[0];
    receipt=null;
    const pending=(state.pendingInvoices || []).map(row=>`<div class="card wbar">
      <span>Hóa đơn LC-${safe(row.batch.slice(0,8).toUpperCase())} · ${safe(row.date)} · ${row.count} món ký gửi chờ Notion</span>
      ${btn('retryBill','Thử lại',`data-key="${safe(row.batch)}"`)}</div>`).join('');
    return `${pending}<div class="wsplit wbill"><form class="card" data-form="invoice">
      <div class="wbar"><h2>Tạo hóa đơn</h2><span id="wcount" class="mut"></span></div>
      <div id="wbillLines">${billLine(first,!first)}</div>
      <div class="wa wbillAdd">${btn('addLine','Thêm món')}${btn('manualLine','Tự nhập món')}</div>
      <div class="wfields">
        ${field('buyer','Tên khách','','text','required maxlength="80"')}
        ${field('date','Ngày chốt',new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date()),'date','required')}
        ${field('contact','Liên hệ trên ảnh','','text','maxlength="120" placeholder="Để trống để dùng link Facebook"')}
        ${field('facebookLink','Link Facebook khách','','text','placeholder="facebook.com/…" maxlength="300"')}
      </div>
      <div class="wfields">
        ${select('template','Mẫu hóa đơn',[['bien-nhan','A · Kem xanh có ảnh'],['chuan','B · Tối giản'],['the-san-pham','C · Đen vàng có ảnh'],['','Đơn giản']],billPref('template','bien-nhan'))}
        ${select('payMode','Thanh toán',[['ck','Chuyển khoản đủ'],['coc','Đặt cọc, còn lại COD'],['cod','COD toàn bộ'],['tm','Tiền mặt']],billPref('payMode','ck'))}
      </div>
      <div class="wfields wbillMoney">
        ${field('ship','Phí ship (đ)','','text','inputmode="numeric" placeholder="0"')}
        ${field('discount','Chiết khấu (đ)','','text','inputmode="numeric" placeholder="0"')}
        ${field('deposit','Đã cọc (đ)','','text','inputmode="numeric" placeholder="0"')}
      </div>
      <div id="wbillTotal" aria-live="polite"></div>
      <div class="wbar">${check('hidePrice','Che giá',billPref('hidePrice','')==='1')}${save('Xuất ảnh PNG')}</div>
    </form>
    <div class="card" id="wresult"><h2>Ảnh gửi khách</h2><p class="mut">Xem trước ảnh và tin nhắn ở đây. Chỉ ghi bán khi xác nhận.</p></div></div>${receiptForm()}`;
  }

  function billLines() {
    return qa('.wbillLine').map(line=>{
      const id=line.querySelector('select').value;
      const price=line.querySelector('[name=price]').value;
      return id==='manual' ? {manual:true,name:line.querySelector('[name=manualName]').value,price} : {id,price};
    });
  }

  function updateBill() {
    const lines=billLines();
    const used=new Set(lines.map(line=>line.id).filter(Boolean));
    for (const line of qa('.wbillLine')) {
      const select=line.querySelector('select');
      for (const opt of select.options) opt.disabled=opt.value!==select.value && used.has(opt.value);
      line.querySelector('[data-web=removeLine]').hidden=lines.length===1;
    }
    q('#wcount').textContent=lines.length+' món';
    for (const button of qa('.wbillAdd button')) button.disabled=lines.length>=30;
    updateBillTotal();
  }

  function updateBillTotal() {
    const prices=billLines().map(l=>saleInput.priceVnd(l.price));
    const cost = el=>el.value.trim() && el.value.trim()!=='0' ? saleInput.priceVnd(el.value) : 0;
    const ship=cost(control('ship')), deposit=cost(control('deposit')), mode=control('payMode').value;
    const discount=saleInput.invoiceDiscount(control('discount').value);
    const sum=prices.reduce((a,b)=>a+b,0);
    const total=sum+ship-discount;
    const valid=prices.every(Boolean) && ship!==null && deposit!==null && discount!==null && total>=0;
    const show=n=>valid?n.toLocaleString('vi-VN')+' đ':'—';
    const due=mode==='coc' || mode==='cod';
    const error = discount===null ? 'Nhập chiết khấu bằng đồng, ví dụ 200k.' :
      prices.every(Boolean) && total<0 ? 'Chiết khấu lớn hơn tổng đơn.' :
      valid && discount && total<prices.length ? 'Mỗi món cần còn ít nhất 1 đ.' :
      valid && deposit>total ? 'Tiền cọc lớn hơn tổng đơn.' :
      mode==='cod' && deposit ? 'Chọn Đặt cọc nếu khách đã cọc.' : '';
    q('#wbillTotal').innerHTML=`<div class="wbar"><span>Tiền hàng</span><span>${show(sum)}</span></div>
      ${ship ? `<div class="wbar"><span>Phí vận chuyển</span><span>${show(ship)}</span></div>` : ''}
      ${discount ? `<div class="wbar up"><span>Chiết khấu</span><b>−${show(discount)}</b></div>` : ''}
      <div class="wbar wbillGrand"><b>Tổng đơn</b><b>${show(total)}</b></div>
      ${error ? `<div class="down">${error}</div>` :
        due ? `<div class="wbar"><span>Còn thu COD</span><b>${show(total-deposit)}</b></div>` : ''}`;
  }

  function editBill(key,button) {
    const manual=key==='manualLine';
    if (key==='removeLine') {
      if (qa('.wbillLine').length<=1) return;
      button.closest('.wbillLine').remove();
      q('[data-web=addLine]').focus();
    } else {
      if (qa('.wbillLine').length>=30) return;
      const lines=q('#wbillLines');
      lines.insertAdjacentHTML('beforeend',billLine(null,manual));
      lines.lastElementChild.querySelector(manual?'[name=manualName]':'select').focus();
    }
    dirty=true;
    invalidateBill();
    updateBill();
  }

  function invalidateBill() {
    if (!receipt) return;
    receipt=null;
    q('#wresult').innerHTML='<h2>Ảnh gửi khách</h2><p class="mut" role="status">Thông tin đã đổi. Xuất lại ảnh trước khi gửi.</p>';
  }

  function billPref(k,d) { try { return localStorage.getItem('lcr_bill_'+k) ?? d; } catch { return d; } }
  async function exportBill(form) {
    const f = new FormData(form);
    const data = {lines:billLines(),hidePrice:f.has('hidePrice')};
    for (const key of ['buyer','date','contact','facebookLink','template','payMode','deposit','ship','discount']) data[key]=f.get(key);
    try {
      localStorage.setItem('lcr_bill_template',data.template);
      localStorage.setItem('lcr_bill_payMode',data.payMode);
      localStorage.setItem('lcr_bill_hidePrice',data.hidePrice?'1':'');
    } catch {}
    form.inert = true;
    invalidateBill();
    try {
      receipt = await post('invoice',data);
      if (receipt.prior && !saleInput.priceVnd(data.deposit)) {
        control('deposit').value=receipt.deposit;
        control('payMode').value=receipt.mode;
        updateBillTotal();
        flash('Đã tính '+money(receipt.prior)+' tiền cọc từ hồ sơ khách.');
      }
    } finally {
      form.inert = false;
    }
    dirty=false;
    q('#wresult').innerHTML=`<h2>Ảnh gửi khách</h2><img class="winvoice" alt="Hóa đơn LC Cues" src="${receipt.image}">
      <div class="wa">${btn('copyImage','Chép ảnh')}${btn('copyText','Chép tin nhắn')}
      <a download="LC-Cues.png" href="${receipt.image}">Tải PNG</a></div>
      <p class="mut wbillText">${safe(receipt.message)}</p>${receipt.note?`<p class="warn">${safe(receipt.note)}</p>`:''}
      <div id="wbillActions" class="wa">${billActions()}</div>`;
    if (q('#wresult').getBoundingClientRect().top<65 || matchMedia('(max-width:1050px)').matches) {
      q('#wresult').scrollIntoView({block:'start'});
    }
  }
  function billActions() {
    const missing=billItems().filter(item=>item.needsDue && billLines().some(line=>line.id===item.id));
    return missing.map(item=>field('due-'+item.id,'Hoàn về chủ '+item.code+' (nội bộ)','','text','inputmode="numeric" placeholder="Nhập trước khi ghi bán"')).join('')+
      `<div class="wa">${btn('confirmBill','Ghi bán…')}${btn('recordBill','Chỉ ghi CSKH')}</div>`;
  }

  async function confirmBill(sold) {
    if (!receipt?.key) throw Error('Xuất ảnh trước khi ghi bán.');
    if (!saleInput.facebookProfile(control('facebookLink').value)) {
      control('facebookLink').focus();
      throw Error('Nhập link Facebook của khách rồi xuất lại ảnh trước khi ghi CSKH.');
    }
    const dues={};
    if (sold) {
      for (const el of qa('#wbillActions input')) {
        if (!saleInput.priceVnd(el.value)) {
          el.focus();
          throw Error('Nhập tiền hoàn về chủ trước khi ghi bán.');
        }
        dues[el.name.slice(4)]=el.value;
      }
    }
    const lines=billLines();
    const allocation=receipt.allocation;
    const summary=lines.map((line,index)=>{
      const product=billItems().find(item=>item.id===line.id);
      const name=product ? '#'+product.code+' '+product.name : line.name;
      const price=allocation ? allocation.prices[index] : saleInput.priceVnd(line.price);
      return name+' · '+money(price);
    }).join('\n');
    const hasKg=lines.some(l=>l.id?.startsWith('kg:'));
    const question=sold ? 'Ghi bán '+lines.length+' món và lưu tổng giá hàng vào CSKH?' : 'Chỉ ghi tên khách và tổng giá hàng vào CSKH?';
    const explain=sold && hasKg ? '\nMỗi món ký gửi sẽ tạo một dòng Đã bán trong Kho Notion với giá thu bằng tiền hoàn về chủ.' : '';
    const net=allocation ? '\nGiá sau chiết khấu '+money(allocation.discount)+'\n' : '\n';
    const amount=allocation ? '\nTiền hàng ghi CSKH '+money(allocation.net)+' · Ship '+money(allocation.ship) : '';
    if (!confirm(question+net+summary+amount+explain)) return;
    const form=q('[data-form=invoice]');
    form.inert=true;
    try {
      const result=await post('invoice-confirm',{key:receipt.key,sold,dues,confirm:true});
      if (!result.sold) {
        q('[data-web=recordBill]').replaceWith(document.createTextNode('Đã ghi CSKH.'));
        return;
      }
      for (const field of form.elements) field.disabled=true;
      q('#wbillActions').innerHTML=`<span role="status" class="${result.pending?'warn':'up'}">${safe(result.note || 'Đã ghi bán và lưu CSKH.')}</span>
        ${result.pending ? btn('retryCurrentBill','Thử lại Notion') : ''}${btn('newBill','Hóa đơn mới')}`;
      dirty=false;
    } finally {
      form.inert=false;
    }
  }

  function publish() {
    const at = state.published;
    return `<div class="card"><div class="wbar"><div><h2>lccues.com</h2><span class="mut">${at?'Đã đăng '+at.count+' cây · '+stamp(at.at):'Chưa đăng từ Radar'}</span></div>
      <div class="wa">${btn('preview','Xem trước')}<button class="btn pri" data-web="deploy">Đăng lên lccues.com</button></div></div>
      <div class="wend">${check('auto','Tự đăng khi có thay đổi, tối đa một lần mỗi 10 phút',state.config.auto)}</div>
      <p class="mut">Đăng nhập một lần trên máy bằng <code>hostinger auth login</code>. Kiểm tra bản xem trước trước khi đăng lần đầu.</p>
      <a href="/web-preview/" target="_blank" rel="noopener">Mở bản xem gần nhất</a></div>
      <div class="card"><div class="wbar"><h2>Nhật ký</h2>${btn('reload','Làm mới')}</div>
      ${logs(state.log)}</div>`;
  }
  async function perform(button, task) {
    if (busy) return;
    busy=true;
    if (button) ButtonUI.busy(button,true);
    try { await task(); }
    catch(e) { flash(e.message || 'Chưa thực hiện được. Thử lại sau.',6000,true); }
    finally { busy=false; if (button) ButtonUI.busy(button,false); }
  }
  function move(from,to) {
    if (from<0 || to<0 || to>=draft.names.length) return;
    dirty=true;
    draft.names.splice(to,0,draft.names.splice(from,1)[0]);
    q('#wpics').innerHTML=pictures();
    q('#wmarks').innerHTML=mediaNotes();
  }
  function placeMark(e) {
    const target=e.target.closest('.wtarget');
    if (!target) return;
    const mark=draft.prefs.profile.marks[Number(target.dataset.index)];
    if (e.type==='keydown') {
      const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const step=moves[e.key];
      if (!step) return;
      e.preventDefault();
      const distance=e.shiftKey?5:1;
      mark.x+=step[0]*distance;
      mark.y+=step[1]*distance;
    } else {
      if (!e.detail) return;
      const rect=target.querySelector('img').getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mark.x=(e.clientX-rect.left)*100/rect.width;
      mark.y=(e.clientY-rect.top)*100/rect.height;
    }
    const pin=target.querySelector('span');
    for (const key of ['x','y']) mark[key]=Math.max(0,Math.min(100,Math.round(mark[key]*100)/100));
    pin.style.left=mark.x+'%';
    pin.style.top=mark.y+'%';
    dirty=true;
  }
  function editMark(key,button,index) {
    const info=draft.prefs.profile ||= {};
    const marks=info.marks ||= [];
    if (key==='mark') {
      if (marks.length>=20) throw Error('Đánh dấu tối đa 20 vị trí trên ảnh.');
      const file=draft.names[Number(button.closest('.wpic').dataset.index)];
      draft.activeMark=marks.length;
      marks.push({file,x:50,y:50,label:''});
      dirty=true;
    } else if (key==='locate') {
      draft.activeMark=draft.activeMark===index?null:index;
    } else {
      marks.splice(index,1);
      draft.activeMark=null;
      dirty=true;
    }
    q('#wmarks').innerHTML=mediaNotes();
    if (draft.activeMark!=null) {
      const row=qa('.wmark')[draft.activeMark];
      row.scrollIntoView({block:'center'});
      row.querySelector(key==='mark'?'input':'.wtarget').focus({preventScroll:true});
    }
  }
  async function action(b) {
    const key=b.dataset.web, index=Number(b.dataset.index);
    const r=state.rows.find(x=>x.id===b.closest('tr')?.dataset.id);
    if (dirty && ['toggle','reload','refresh'].includes(key)) throw Error('Lưu hoặc hủy nội dung đang sửa trước.');
    if (['addLine','manualLine','removeLine'].includes(key)) return editBill(key,b);
    if (key==='confirmBill' || key==='recordBill') return confirmBill(key==='confirmBill');
    if (key==='newBill') return load();
    if (key==='retryCurrentBill') {
      const result=await post('invoice-retry',{key:receipt.key});
      if (result.pending) return flash(result.note,8000,true);
      q('#wbillActions').innerHTML=`<span class="up">Đã đồng bộ ký gửi.</span>${btn('newBill','Hóa đơn mới')}`;
      return;
    }
    if (key==='retryBill') {
      const result=await post('invoice-retry',{key:b.dataset.key});
      if (result.pending) return flash(result.note,8000,true);
      b.closest('.card').remove();
      flash('Đã đồng bộ ký gửi.');
      return;
    }
    if (key==='inbox') {
      const container=q('#wInbox');
      await import('./showroom-inbox.js');
      if (container.isConnected) window.showroomInbox(container,publishedRows(),value=>{ dirty=value; });
      return;
    }
    if (['mark','locate','removeMark'].includes(key)) return editMark(key,b,index);
    if (key==='clearSpin') {
      draft.prefs.profile.spin=[];
      dirty=true;
      for (const el of qa('[name=spin]')) el.checked=false;
      q('#wmarks').innerHTML=mediaNotes();
      return;
    }
    if (key==='tab' || key==='drive' || key==='jump' || key==='media') {
      if (dirty && !confirm('Bỏ các thay đổi chưa lưu để chuyển mục?')) return;
      const previous=page;
      page=key==='drive'?1:key==='media'?0:index;
      editing=''; receipt=null;
      if (page===0) { onlyMissing=!!b.dataset.missing; search=''; }
      try {
        await load([0,1].includes(previous) && [0,1].includes(page));
      } catch(e) { page=previous; throw e; }
      if(key==='media'){
        const row=list().find(x=>x.id===b.dataset.id);
        if(!row) throw Error('Cây vừa thay đổi. Vui lòng quét lại.');
        editing=row.id; draft=structuredClone(row);table();
        q('.wdetail').scrollIntoView({block:'start'});
      }
      return;
    }
    if(key==='saveOnly') return saveStyle(q('[data-form=site]'),false);
    if(key==='cream'){
      control('bg').value='#F8F3E8';control('paper').value='#FFFCF5';dirty=true;previewDraft();return;
    }
    if (key==='edit' || key==='cancel') {
      if (dirty && key==='edit' && !confirm('Bỏ thay đổi chưa lưu?')) return;
      dirty=false;
      editing=key==='cancel' || editing===r.id?'':r.id;
      draft=editing?structuredClone(r):null; table(); return;
    }
    if (key==='left' || key==='right') {
      const from = Number(b.closest('.wpic').dataset.index);
      return move(from,from+(key==='left'?-1:1));
    }
    if (key==='copy' || key==='copyText') {
      await navigator.clipboard.writeText(key==='copy'?'https://lccues.com/p/'+r.code+'/':receipt.message);
      return flash(key==='copy'?'Đã chép link':'Đã chép tin nhắn');
    }
    if (key==='copyImage') {
      const image = fetch(receipt.image).then(r=>r.blob());
      await navigator.clipboard.write([new ClipboardItem({'image/png':image})]);
      return flash('Đã chép ảnh');
    }
    if (key==='prepare') {
      if (!confirm('Thêm cột thông số còn thiếu vào Kho và cột giá chốt vào CSKH? Các cột đã có được giữ nguyên.')) return;
      const out=await post('prepare',{confirm:true});
      flash(out.added.length?'Đã thêm '+out.added.length+' cột':'Đã đủ cột');
    }
    if (key==='refresh') await post('refresh');
    if (key==='copyCompare') {
      await navigator.clipboard.writeText('https://lccues.com/so-sanh/'+b.dataset.token+'/');
      return flash('Đã chép link so sánh');
    }
    if (key==='viewCompare') {
      await post('build');
      const a=document.createElement('a');
      a.href='/web-preview/so-sanh/'+b.dataset.token+'/';
      a.textContent='Mở trang vừa dựng';
      a.target='_blank';
      a.rel='noopener';
      b.replaceWith(a);
      return a.focus();
    }
    if (key==='compare' || key==='revokeCompare') {
      if (dirty) throw Error('Lưu hoặc hủy nội dung đang sửa trước.');
      if (key==='compare') {
        await post('compare',{ids:[...selected]});
        selected.clear();
      } else {
        if (!confirm('Thu hồi link này trong lần xuất bản tiếp theo?')) return;
        await post('compare/revoke',{token:b.dataset.token});
      }
      flash('Đã lưu. Thay đổi có hiệu lực sau lần xuất bản thành công tiếp theo.');
    }
    if (key==='toggle') await post('item',{id:r.id,prefs:{hidden:!r.prefs.hidden}});
    if (key==='create') {
      const f=state.orphan[index];
      if (!confirm('Tạo dòng Kho Notion cho '+f.name+' và nối ảnh?')) return;
      await post('create',{dir:f.dir}); flash('Đã tạo dòng Kho');
    }
    if (key==='preview') {
      if (page===2) return saveStyle(q('[data-form=site]'));
      const out=await post('build');
      page=2; await load();
      flash('Bản xem trước · '+out.count+' cây'); return;
    }
    if (key==='deploy') {
      if (!confirm('Đăng bản mới thay nội dung đang phục vụ tại lccues.com?')) return;
      try { flash((await post('deploy',{confirm:true})).message); }
      finally { await load(); }
      return;
    }
    editing=''; await load();
  }
  root.addEventListener('click', e=>{
    if (e.target.closest('#webMore')) {
      const extra=q('#webExtra');
      extra.hidden=!extra.hidden;
      q('#webMore').setAttribute('aria-expanded',String(!extra.hidden));
      return;
    }
    const b=e.target.closest('[data-web]');
    if (b) perform(b,()=>action(b));
    else placeMark(e);
  });
  root.addEventListener('keydown',placeMark);
  root.addEventListener('invalid',e=>{
    const details=e.target.closest('.wprofile');
    if (details) details.open=true;
  },true);
  root.addEventListener('input',e=>{
    if (e.target.closest('form')) dirty=true;
    if (e.target.name==='markText') draft.prefs.profile.marks[Number(e.target.dataset.index)].label=e.target.value;
    if (e.target.closest('[data-form=invoice]')) {
      invalidateBill();
      if (['price','ship','discount','deposit','payMode'].includes(e.target.name)) updateBillTotal();
    }
    if (e.target.closest('[data-form=site]')) previewDraft();
    if (e.target.name==='seoTitle') q('.wseoTitle').textContent=e.target.value;
    if (e.target.name==='description') q('.wseoText').textContent=e.target.value;
    if (e.target.name==='search') {
      if (dirty) {
        e.target.value=search;
        return flash('Lưu hoặc hủy nội dung đang sửa trước.');
      }
      editing='';
      search=e.target.value.trim(); table();
    }
  });
  root.addEventListener('change',e=>{
    const el=e.target;
    if (el.name==='compare') {
      const id=el.closest('tr').dataset.id;
      if (el.checked && selected.size>=8) {
        el.checked=false;
        return flash('Mỗi link so sánh tối đa 8 cây.');
      }
      if (el.checked) selected.add(id);
      else selected.delete(id);
      selection();
    }
    if (el.name==='missing') {
      if (dirty) {
        el.checked=onlyMissing;
        return flash('Lưu hoặc hủy nội dung đang sửa trước.');
      }
      editing='';
      onlyMissing=el.checked; table();
    }
    if (el.name==='renewPhotos') draft.renewPhotos=el.checked;
    if (el.name==='spin') {
      const n=draft.names[Number(el.closest('.wpic').dataset.index)];
      const info=draft.prefs.profile ||= {};
      const spin=info.spin || [];
      info.spin=el.checked?[...spin,n]:spin.filter(file=>file!==n);
      q('#wmarks').innerHTML=mediaNotes();
    }
    if (el.name==='gridCover') {
      const name=draft.names[Number(el.closest('.wpic').dataset.index)];
      draft.prefs.gridCover=el.checked ? name : '';
      for (const box of qa('[name=gridCover]')) if (box!==el) box.checked=false;
    }
    if (el.name==='skip') {
      const n=draft.names[Number(el.closest('.wpic').dataset.index)];
      const cover=el.closest('.wpic').querySelector('[name=gridCover]');
      cover.disabled=el.checked;
      if (el.checked && cover.checked) {
        cover.checked=false;
        draft.prefs.gridCover='';
      }
      draft.prefs.excluded=el.checked?[...draft.prefs.excluded,n]:draft.prefs.excluded.filter(x=>x!==n);
      q('#wmarks').innerHTML=mediaNotes();
    }
    if (el.name==='id' && page===3) {
      const line=el.closest('.wbillLine');
      const name=line.querySelector('[name=manualName]');
      name.disabled=name.parentElement.hidden=el.value!=='manual';
      line.querySelector('[name=price]').value=billItems().find(item=>item.id===el.value)?.price || '';
      if (!name.disabled) name.focus();
      invalidateBill();
      updateBill();
    }
    if (el.name==='auto') perform(null,async()=>{
      if (el.checked && !confirm('Cho Radar tự đăng lên lccues.com khi dữ liệu đổi?')) { el.checked=false; return; }
      try { state.config=await post('config',{auto:el.checked}); flash('Đã lưu lịch đăng'); }
      finally { el.checked=state.config.auto; }
    });
  });
  let dragging=null;
  root.addEventListener('dragstart',e=>{dragging=e.target.closest('.wpic')?.dataset.index??null;});
  root.addEventListener('dragover',e=>{if (e.target.closest('.wpic')) e.preventDefault();});
  root.addEventListener('drop',e=>{
    const pic=e.target.closest('.wpic'); if (!pic || dragging==null) return;
    e.preventDefault(); move(Number(dragging),Number(pic.dataset.index)); dragging=null;
  });
  root.addEventListener('submit',e=>{
    e.preventDefault();
    const f=e.target;
    perform(e.submitter,async()=>{
      if (f.dataset.form==='item') await saveItem(f);
      if (f.dataset.form==='drive') { await post('config',{driveRoot:control('driveRoot').value}); await load(); }
      if (f.dataset.form==='site') await saveStyle(f);
      if (f.dataset.form==='receipt') await saveReceipt(f);
      if (f.dataset.form==='invoice') await exportBill(f);
    });
  });
  let pendingItem='';
  return {selectItem(id) {
    if (dirty || busy) return false;
    pendingItem=id;
    page=0;
    search='';
    onlyMissing=false;
    return true;
  }, selectInvoices() {
    if (dirty || busy) return false;
    page = 3;
    return true;
  }, open() {
    if (dirty || busy) return;
    editing='';
    if(!state.config) root.innerHTML='<div class="card" role="status">Đang mở quản trị website…</div>';
    const id=pendingItem;
    pendingItem='';
    return perform(null,async()=>{
      await load();
      if (!id || tab!=='web') return;
      const row=list().find(item=>item.id===id);
      if (!row) throw Error('Món này không còn trong kho web.');
      editing=id;
      draft=structuredClone(row);
      table();
      q('.wdetail').scrollIntoView({block:'start'});
    });
  }};
})();
