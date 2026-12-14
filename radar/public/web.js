'use strict';
window.webPanel = (() => {
  const root = document.getElementById('web');
  const q = s => root.querySelector(s), qa = s => [...root.querySelectorAll(s)];
  const tabs = ['Hàng trên web','Từ Drive','Giao diện','Hóa đơn','Đăng web'];
  const post = (name, data = {}) => api('/api/web/' + name, 'POST', data, true);
  const money = v => v ? v.toLocaleString('vi-VN') + ' đ' : '—';
  const stamp = at => at ? new Date(at).toLocaleString('vi-VN') : 'Chưa đăng';
  const safe = v => esc(String(v ?? ''));
  const check = (name,label,on) => `<label class="wc"><input type="checkbox" name="${name}" ${on?'checked':''}>${label}</label>`;
  const field = (name,label,v,type='text',extra='') => `<label>${label}<input type="${type}" name="${name}" value="${safe(v)}" ${extra}></label>`;
  const area = (name,label,v) => `<label>${label}<textarea rows="3" name="${name}">${safe(v)}</textarea></label>`;
  const select = (name,label,opts,value) => `<label>${label}<select name="${name}">${opts.map(([k,v])=>`<option value="${safe(k)}" ${k===value?'selected':''}>${safe(v)}</option>`).join('')}</select></label>`;
  const btn = (action,label,extra='') => `<button type="button" class="btn" data-web="${action}" ${extra}>${label}</button>`;
  const save = label => `<button class="btn pri" type="submit">${label}</button>`;
  const photo = (r,n) => '/api/web/photo?' + new URLSearchParams({dir:r.dir,f:n});
  const thumb = (r,n) => n ? `<img loading="lazy" class="wthumb" src="${safe(photo(r,n))}" alt="">` : '<span class="wthumb">—</span>';
  const list = () => state.rows.filter(r=>!r.sold);
  const control = name => q('[name="'+name+'"]');
  const render = () => {
    root.innerHTML = `<div class="wtabs" role="group" aria-label="Quản lý web">${tabs.map((t,i)=>btn('tab',t,`data-index="${i}" aria-pressed="${i===page}"`)).join('')}</div>
      ${state.error?`<div class="card down" role="alert">${safe(state.error)} ${btn('drive','Mở Từ Drive')}</div>`:''}
      <div id="wcontent">${[stock,drive,style,bill,publish][page]()}</div>`;
    if (page===0) table();
  };
  let state, page=0, search='', onlyMissing=false, editing='', draft, receipt, busy=false;
  async function load() {
    state = await api('/api/web/status');
    render();
  }
  function stock() {
    const rows = list(), missing = rows.filter(r=>r.missing.length).length;
    return `<div class="card wstock">
      <div class="wbar"><div><h2>${rows.length} cây còn hàng</h2><span class="mut">${rows.filter(r=>r.code && !r.prefs.hidden && r.photos.length).length} có ảnh và đang bật · ${missing} thiếu thông tin</span></div>
      <div class="wa">${btn('reload','Quét lại') }${btn('refresh','Đồng bộ Notion')}</div></div>
      <div class="wa wfilter"><input type="search" name="search" aria-label="Tìm trong Kho" placeholder="Tìm mã, tên, hãng" value="${safe(search)}">
      ${check('missing','Chỉ cây thiếu',onlyMissing)} <span class="${state.connected?'up':'mut'}">${state.connected?'Đã nối Kho':'Chưa đồng bộ Kho'}</span></div>
      <div class="wscroll"><table><thead><tr><th>Cây</th><th>Loại</th><th class="num">Giá Kho</th><th class="num">Giá web</th><th>Thiếu</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody></tbody></table></div></div>`;
  }
  function table() {
    const matches = list().filter(r=>(!onlyMissing || r.missing.length) && strip([r.code,r.name,r.specs.brand].join(' ')).toLowerCase().includes(strip(search).toLowerCase()));
    q('tbody').innerHTML = matches.map(r=>{
      const visible = !r.prefs.hidden && r.code && r.photos.length;
      return `<tr data-id="${safe(r.id)}"><td><div class="wname">${thumb(r,r.photos[0])}<div><b>${safe(r.name)}</b><small>#${safe(r.code||'—')} · ${r.photos.length} ảnh</small></div></div></td>
        <td>${safe(r.specs.type||'—')}</td><td class="num">${money(r.price)}</td><td class="num"><b>${money(r.displayPrice)}</b>${r.prefs.override?'<small>Gõ đè</small>':''}</td>
        <td class="wlack">${r.missing.length?safe(r.missing.join(', ')):'<span class="mut">—</span>'}</td>
        <td><button class="wshow" data-web="toggle" aria-pressed="${!r.prefs.hidden}" title="Bật hoặc ẩn cây này">${r.prefs.hidden?'Đã ẩn':visible?'Đang bật':'Chờ ảnh / mã'}</button></td>
        <td><div class="wa">${btn('edit',editing===r.id?'Đóng':'Sửa') }${btn('copy','Chép link',visible?'':'disabled')}</div></td></tr>
        ${editing===r.id?`<tr><td colspan="7" class="wdetail">${editor(r)}</td></tr>`:''}`;
    }).join('') || '<tr><td colspan="7" class="wempty">Không có cây phù hợp. Kiểm tra Kho hoặc bộ lọc.</td></tr>';
  }
  function pictures() {
    const r = draft;
    return r.names.map((n,i)=>`<div class="wpic" draggable="true" data-index="${i}">${thumb(r,n)}
      <div class="wa">${btn('left','←',`aria-label="Đưa ảnh ${i+1} lên trước" ${i?'':'disabled'}`)}
      ${btn('right','→',`aria-label="Đưa ảnh ${i+1} ra sau" ${i===r.names.length-1?'disabled':''}`)}</div>
      ${check('skip','Ẩn ảnh',r.prefs.excluded.includes(n))}</div>`).join('') || '<span class="mut">Chưa có ảnh</span>';
  }
  const labels = {type:'Loại',brand:'Hãng',joint:'Ren',condition:'Tình trạng %',tipMm:'Đường kính tẩy (mm)',tip:'Đầu tẩy',material:'Chất liệu',size:'Kích cỡ bao'};
  function editor(r) {
    const p = r.specs;
    return `<form data-form="item"><h3>Thông tin Kho · #${safe(r.code)}</h3><div class="wfields">
      ${field('name','Tên cây',r.name,'text','required') }${field('price','Giá đề xuất (đ)',r.price,'number','min="1"')}
      ${Object.entries(labels).map(([k,label])=>field(k,label,p[k],['tipMm','condition'].includes(k)?'number':'text','step="any"')).join('')}
      ${select('spa','BU',[['','Chưa rõ'],['true','Đã qua spa'],['false','Chưa qua spa']],String(p.spa??''))}
      ${check('full','Full cây',p.full)}
      ${area('conditionNote','Mô tả tình trạng',p.conditionNote)}</div>
      <h3>Chỉ trên web</h3><div class="wfields">
      ${field('override','Giá web gõ đè (đ)',r.prefs.override,'number',`min="1" placeholder="Tự tính · ${money(r.calculated)}"`)}
      ${area('videos','Video Drive, mỗi dòng một link hoặc ID',r.prefs.videos.join('\n'))}
      ${check('hidden','Ẩn cây',r.prefs.hidden)}</div>
      <p class="mut">Kéo ảnh hoặc bấm mũi tên để đổi thứ tự. Ảnh đầu tiên đang hiện là ảnh bìa.${r.clips.length?' Video trong thư mục · '+safe(r.clips.join(', ')):''}</p>
      <div class="wa" id="wpics">${pictures()}</div><div class="wa wend">${save('Lưu thay đổi')}${btn('cancel','Hủy')}</div></form>`;
  }
  async function saveItem(form) {
    const r = state.rows.find(x=>x.id===editing);
    const inputs = new FormData(form), patch = {};
    for (const [key,original] of Object.entries({...r.specs,price:r.price,name:r.name})) {
      const raw = inputs.get(key)?.trim() || '';
      const v = key==='full' ? inputs.has(key) : key==='spa' ? raw ? raw==='true':null :
        ['condition','tipMm','price'].includes(key) ? raw ? Number(raw):null : raw;
      if (v !== (key==='full'?!!original:original)) patch[key]=v;
    }
    if (Object.keys(patch).length && !confirm('Ghi các ô vừa sửa vào Kho Notion?')) return;
    const prefs = {order:draft.names,hidden:inputs.has('hidden'),excluded:draft.prefs.excluded,
      videos:inputs.get('videos').trim().split(/\s+/).filter(Boolean), override:inputs.get('override')?Number(inputs.get('override')):null};
    await post('item',{id:r.id,updatedAt:r.updatedAt,patch,prefs});
    editing=''; await load(); flash('Đã lưu cây');
  }
  function drive() {
    return `<div class="card"><h2>Thư mục ảnh trên máy</h2><form data-form="drive" class="wa">
      ${field('driveRoot','Đường dẫn Google Drive',state.config.driveRoot,'text','required') }${save('Lưu và quét')}</form>
      <p class="mut">Chọn thư mục gốc chứa các loại gậy, hoặc thư mục có Kho và Đã Bán.</p>
      <div class="wa">${btn('prepare','Tạo cột Web còn thiếu') }<span class="mut">Bổ sung thông số Kho và cột giá cho CSKH khi cần.</span></div></div>
      <div class="card"><div class="wbar"><h2>Có ở Drive, chưa có ở Notion · ${state.orphan.length}</h2>${btn('reload','Quét lại')}</div>
      ${state.orphan.map((f,i)=>`<div class="wbar wdir"><div class="wname">${thumb(f,f.photos[0])}<div><b>${safe(f.name)}</b><small>${f.consigned?'Ký gửi · ':''}${safe(f.type)} · ${f.photos.length} ảnh · ${f.videos.length} video</small></div></div>
      ${btn('create','Tạo dòng Kho',`data-index="${i}"`)}</div>`).join('') || '<p class="mut">Không có thư mục ảnh nào đang chờ nối.</p>'}</div>`;
  }

  function style() {
    const c=state.config, s=c.site;
    return `<div class="wsplit"><form class="card" data-form="site"><h2>Giao diện lccues.com</h2>
      <div class="wfields">
      ${select('font','Phông chữ',[['archivo','Archivo'],['barlow','Barlow'],['montserrat','Montserrat'],['plus-jakarta-sans','Plus Jakarta Sans'],['be-vietnam-pro','Be Vietnam Pro']],s.font)}
      ${field('logoSize','Cỡ logo (px)',s.logoSize,'number','min="60" max="600" required')}
      ${Object.entries({bg:'Nền',ink:'Chữ',case:'Nền ảnh',paper:'Nền giấy'}).map(([k,v])=>field(k,v,s.colors[k],'color')).join('')}
      ${area('heroTitle','Tiêu đề',s.hero.title)}${area('heroSub','Lời giới thiệu',s.hero.sub)}
      ${field('buyTitle','Tiêu đề thu gậy',s.buy.title)}${area('buyText','Nội dung thu gậy',s.buy.text)}
      ${field('area','Khu vực',s.contact.area)}${field('messenger','Link Messenger',s.contact.messenger,'url','required')}
      ${field('zalo','Số Zalo',s.contact.zalo,'tel','required') }${field('max','Số cây đã bán',s.sold.max,'number','min="1" max="100" required')}
      ${check('show','Hiện cây đã bán',s.sold.show)}</div>
      <h3>Riêng trên hóa đơn</h3>${area('returns','Câu đổi trả đã duyệt',c.returns)}
      <label>QR nhận tiền · tối đa 3 MB<input type="file" name="qr" accept="image/png,image/jpeg,image/webp"></label>
      ${c.qr?`<div class="wa"><img class="wqr" alt="QR hiện tại" src="${safe(c.qr)}">${check('clearQr','Bỏ QR hiện tại',false)}</div>`:''}
      <div class="wa wend">${save('Lưu và xem trước')}</div></form>
      <div class="card wpreview"><div class="wbar"><h2>Xem trước</h2>${btn('preview','Lưu và xem trước')}</div>
      ${state.log.some(x=>!x.error)?'<iframe title="Xem trước lccues.com" src="/web-preview/"></iframe><a href="/web-preview/" target="_blank" rel="noopener">Mở toàn trang</a>':'<p class="mut">Bấm Lưu và xem trước để dựng web với thông tin đang nhập.</p>'}</div></div>`;
  }
  const readImage = f => new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Không đọc được ảnh QR'));
    reader.readAsDataURL(f);
  });
  async function saveStyle(form) {
    const f = new FormData(form), get = k => f.get(k), qr = get('qr');
    if (qr.size>3000000) throw Error('Chọn ảnh QR dưới 3 MB');
    const config = {site:{font:get('font'),logoSize:Number(get('logoSize')),
      colors:{bg:get('bg'),ink:get('ink'),case:get('case'),paper:get('paper')},
      hero:{title:get('heroTitle'),sub:get('heroSub')},buy:{title:get('buyTitle'),text:get('buyText')},
      contact:{area:get('area'),messenger:get('messenger'),zalo:get('zalo')},
      sold:{max:Number(get('max')),show:f.has('show')},showcase:state.config.site.showcase},returns:get('returns')};
    if (qr.size) config.qr = await readImage(qr);
    else if (f.has('clearQr')) config.qr='';
    state.config=await post('config',config);
    await post('build'); await load(); flash('Đã lưu và tạo bản xem trước');
  }
  function bill() {
    const items = list().filter(r=>r.code);
    return `<div class="wsplit"><form class="card" data-form="invoice"><h2>Tạo hóa đơn</h2>
      ${select('id','Chọn cây',items.map(r=>[r.id,'#'+r.code+' · '+r.name]),items[0]?.id)}
      <div class="wfields">${field('buyer','Tên khách','','text','required maxlength="80"') }${field('price','Giá chốt (đ)',items[0]?.price,'number','min="1" max="1000000000" required')}
      ${field('contact','Liên hệ trên ảnh','','text','maxlength="120"') }${field('facebookLink','Link Facebook khách','','text','placeholder="facebook.com/…"')}
      ${field('date','Ngày chốt',new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date()),'date','required')}</div>
      <p class="mut">Nếu để trống liên hệ, ảnh sẽ dùng link Facebook. ${state.config.qr?'Đã có QR.':'Chưa chọn QR.'} ${state.config.returns?'Đã có câu đổi trả.':'Chưa nhập câu đổi trả.'}</p>
      <div class="wa">${check('record','Ghi khách và giá vào CSKH',false)}${check('sold','Chuyển cây sang Đã bán',false)}</div>
      <div class="wa wend">${save('Xuất ảnh PNG')}</div></form>
      <div class="card" id="wresult"><h2>Ảnh gửi khách</h2><p class="mut">Xuất ảnh để kiểm tra trước khi chép vào tin nhắn.</p></div></div>`;
  }
  async function exportBill(form) {
    const f = new FormData(form), record=f.has('record'),sold=f.has('sold');
    if (record && !confirm(sold?'Ghi CSKH và chốt bán cây này? Radar sẽ đồng bộ đơn với Notion và Drive.':'Ghi khách và giá chốt vào CSKH?')) return;
    receipt = await post('invoice',{...Object.fromEntries(f),record,sold,confirm:record});
    q('#wresult').innerHTML=`<h2>Ảnh gửi khách</h2><img class="winvoice" alt="Hóa đơn LC Cues" src="${receipt.image}">
      <div class="wa">${btn('copyImage','Chép ảnh') }${btn('copyText','Chép tin nhắn')}
      <a download="LC-Cues.png" href="${receipt.image}">Tải PNG</a></div>
      <p class="mut">${safe(receipt.message)}</p>${record?`<p class="up">Đã ghi CSKH.${sold?' Đã tạo đơn, theo dõi đồng bộ ở Khách hàng.':''}</p>`:''}`;
    if (sold) {
      state=await api('/api/web/status');
      form.querySelector('[name=id] option:checked').disabled=true;
      form.querySelector('button[type=submit]').disabled=true;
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
      ${state.log.map(l=>`<div class="wbar wdir"><div><b class="${l.error?'down':''}">${safe(l.message)}</b><small>${stamp(l.at)} · ${l.auto?'Tự động':'Thủ công'}</small></div>
        <span>${l.count!=null?l.count+' cây · '+l.sold+' đã bán':''}${l.skipped?.length?' · Lỗi ảnh '+safe(l.skipped.join(', ')):''}</span></div>`).join('') || '<p class="mut">Chưa có lượt đăng hay xem trước.</p>'}</div>`;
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
    draft.names.splice(to,0,draft.names.splice(from,1)[0]);
    q('#wpics').innerHTML=pictures();
  }
  async function action(b) {
    const key=b.dataset.web, index=Number(b.dataset.index);
    const r=state.rows.find(x=>x.id===b.closest('tr')?.dataset.id);
    if (key==='tab' || key==='drive') {
      page=key==='drive'?1:index; editing=''; receipt=null; render(); return;
    }
    if (key==='edit' || key==='cancel') {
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
    const b=e.target.closest('[data-web]');
    if (b) perform(b,()=>action(b));
  });
  root.addEventListener('input',e=>{
    if (e.target.name==='search') { search=e.target.value.trim(); table(); }
  });
  root.addEventListener('change',e=>{
    const el=e.target;
    if (el.name==='missing') { onlyMissing=el.checked; table(); }
    if (el.name==='skip') {
      const n=draft.names[Number(el.closest('.wpic').dataset.index)];
      draft.prefs.excluded=el.checked?[...draft.prefs.excluded,n]:draft.prefs.excluded.filter(x=>x!==n);
    }
    if (el.name==='id' && page===3) {
      q('#wresult').innerHTML='<h2>Ảnh gửi khách</h2><p class="mut">Xuất lại ảnh cho cây đã chọn.</p>';
      control('price').value=list().find(r=>r.id===el.value)?.price || '';
      q('button[type=submit]').disabled=false;
    }
    if (page===3 && el.name==='sold' && el.checked) control('record').checked=true;
    if (page===3 && el.name==='record' && !el.checked) control('sold').checked=false;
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
      if (f.dataset.form==='invoice') await exportBill(f);
    });
  });
  return {open() { editing=''; return perform(null,load); }};
})();
