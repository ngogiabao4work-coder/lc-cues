'use strict';

// Hồ sơ món: xem và sửa giá, web, ảnh, bài đăng của một món tại một chỗ. Mở từ Kho.
window.itemPanel = (() => {
  const {check,field,area,select} = webPanel.fields;
  const dlg = document.createElement('dialog');
  dlg.id = 'wi';
  dlg.setAttribute('aria-labelledby','wi_name');
  document.body.append(dlg);
  const q = s => dlg.querySelector(s), qa = s => [...dlg.querySelectorAll(s)];
  const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
  const money = n => n ? n.toLocaleString('vi-VN')+' ₫' : 'Hỏi giá';
  const btn = (action,label,extra='') => `<button type="button" class="btn" data-wi="${action}" ${extra}>${label}</button>`;
  const src = (r,file,size) => '/api/web/photo?'+new URLSearchParams({dir:r.dir,f:file,...size}); // không có size là ảnh gốc
  const wide = {w:1280};
  const thumb = (r,file) => file ? `<img loading="lazy" class="wthumb" src="${esc(src(r,file,{thumb:1}))}" alt="">` : '<span class="wthumb">—</span>';
  const specLabels = {type:'Loại',brand:'Hãng',joint:'Ren',condition:'Tình trạng %',tipMm:'Đường kính tẩy (mm)',tip:'Đầu tẩy',material:'Chất liệu',size:'Kích cỡ bao'};
  // Tên ô thiếu do máy chủ trả về → tên ô trong form.
  const lackFields = {'Loại':'type','Hãng':'brand','Ren':'joint','BU':'spa','Tình trạng %':'condition','Đường kính tẩy (mm)':'tipMm',
    'Đầu tẩy':'tip','Chất liệu':'material','Kích cỡ':'size','Loại không khớp tên':'type'};
  const measurements = [
    ['weightG','Khối lượng món (g)',5000],['buttG','Chuôi (g)',1500],
    ['shaftG','Ngọn (g)',500],['balanceCm','Cân bằng từ đuôi (cm)',200]
  ];
  const webStates = {
    live:'Trên web', changed:'Web khác Kho', new:'Chưa lên web',
    hidden:'Đang ẩn trên web', blocked:'Chưa lên web được', unknown:'Chưa rõ trên web'
  };
  // row: món mới nhất từ Kho · base: món lúc dựng form · draft: phần ảnh và hồ sơ đang sửa
  let row, base, draft, ids = [], cover = '', jumped = '', dirty = false, priceTouched = false, picking = false, saving = false, token = 0, dragging = null;

  const onWeb = () => row.web.state!=='none'; // Ký gửi và cây nhận đổi không lên web.
  const visible = () => !row.prefs.hidden && row.code && row.photos.length;
  const link = () => 'https://lccues.com/p/'+row.code+'/';
  const priceUnsaved = () => priceTouched && !!q('#wi_prices :is([data-pr-save]:not([hidden]),[data-pr-choice])');
  function ask() {
    if (saving) {
      say('Đang lưu, chờ một chút rồi bấm lại.');
      return false;
    }
    if (dirty && !confirm('Bỏ thay đổi chưa lưu của món này?')) return false;
    return !priceUnsaved() || confirm('Giá vừa nhập chưa lưu. Vẫn rời đi? Số đang gõ còn giữ đến khi tải lại trang.');
  }
  function say(text,bad=false) {
    const el = q('.wi-say');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('down',bad);
    clearTimeout(say.timer);
    if (!bad) say.timer = setTimeout(()=>{ el.textContent=''; },5000);
  }
  // Đã đổi món hoặc đóng hồ sơ trong lúc chờ thì nói rõ tên, không để tưởng nhầm món đang xem.
  function tell(mine,name,text,bad=false) {
    if (mine!==token && name) text = name+': '+text;
    if (dlg.open) say(text,bad);
    else flash(text,5000,bad);
  }
  // Vẽ lại một khối mà không làm mất nút đang được chọn bằng bàn phím.
  function put(node,html) {
    const old = document.activeElement;
    const had = node.contains(old), key = had && old.dataset.wi;
    const again = key && `[data-wi="${key}"]`+(old.dataset.id?`[data-id="${old.dataset.id}"]`:'');
    node.innerHTML = html;
    if (again) node.querySelector(again)?.focus({preventScroll:true});
    if (had) settle();
  }
  // Nút vừa bấm không còn thì đưa tiêu điểm tới chỗ gần nhất, để Tab và Esc vẫn chạy trong hồ sơ.
  function settle(...places) {
    if (dlg.contains(document.activeElement)) return;
    for (const place of [...places,'#wi_name']) {
      const el = q(place);
      if (el && !el.disabled) return el.focus({preventScroll:true});
    }
  }

  /* ---------- khung ---------- */
  const box = (key,title) => `<div class="wi-box" id="wi_${key}" data-part tabindex="-1" role="group" aria-label="${title}"></div>`;
  const fold = (key,title,body) => `<details class="wi-box" id="wi_${key}" data-part><summary>${title} <small></small></summary>${body}</details>`;
  function draw() {
    const web = onWeb();
    const parts = [['gia','Giá'],...(web?[['web','Web']]:[]),['bai','Bài đăng'],
      ...(web?[['thongso','Thông số'],['anh','Ảnh'],['kiemtra','Kiểm tra']]:[])];
    dlg.innerHTML = `<header class="wi-head"></header>
      <div class="wi-nav" role="navigation" aria-label="Các phần của hồ sơ">${parts.map(([key,title])=>`<button type="button" data-wi="go" data-id="${key}">${title}</button>`).join('')}</div>
      <div class="wi-body"><div class="wi-side"></div><div class="wi-main">
        ${box('gia','Giá')}${web?box('web','Trên web'):''}${box('bai','Bài đăng')}
        ${web?'<form id="wi_form"></form>':''}
      </div></div>
      <p class="wi-say" role="status"></p>
      <footer class="wi-foot"></footer>`;
    q('#wi_gia').innerHTML = row.held ? '<h3>Giá</h3><p>Đang giữ cọc. Giá giữ nguyên đến khi chốt hoặc bỏ cọc.</p>' : '<div id="wi_prices"></div>';
    if (!row.held) pricePanel.mount(q('#wi_prices'),row.id,()=>{
      // Khung giá về sau làm các phần bên dưới tụt xuống, nhảy lại đúng chỗ vừa chọn.
      if (jumped) go(jumped,false);
      else follow();
    });
    cover = jumped = '';
    reset();
    paint();
    q('.wi-body').onscroll = follow;
    follow();
  }
  function paint() {
    head();
    side();
    if (onWeb()) web();
    posts();
    foot();
  }
  function head() {
    const i = ids.indexOf(row.id), n = ids.length;
    put(q('.wi-head'),`<div class="wi-title"><h2 id="wi_name" tabindex="-1" title="${esc(row.name)}">${esc(row.name)}</h2>
        <small>${[row.kg?'Ký gửi':row.trade?'Nhận đổi':'',row.code?'#'+row.code:'',row.kg?'':pricePanel.category(row),row.specs.brand,row.held?'Đang giữ cọc':'',row.qty?'Còn '+row.qty+' cây':''].filter(Boolean).map(esc).join(' · ')}</small></div>
      ${i>=0 && n>1?`<div class="wi-step">${btn('step',svgIco('chevron-left'),`data-id="-1" aria-label="Món trước" ${i?'':'disabled'}`)}
        <span>${i+1} / ${n}</span>${btn('step',svgIco('chevron-right'),`data-id="1" aria-label="Món sau" ${i<n-1?'':'disabled'}`)}</div>`:''}
      ${btn('close',svgIco('x'),'aria-label="Đóng hồ sơ"')}`);
  }
  function side() {
    if (!row.photos.includes(cover)) cover = row.photos.includes(row.prefs?.gridCover) ? row.prefs.gridCover : row.photos[0] || '';
    const large = cover ? `<a class="wi-photo" href="${esc(src(row,cover))}" target="_blank" rel="noopener" title="Mở ảnh gốc"><img src="${esc(src(row,cover,wide))}" alt="${esc(row.name)}"></a>`
      : row.cover ? `<div class="wi-photo"><img src="${esc(row.cover)}" alt="${esc(row.name)}"></div>`
      : `<div class="wi-photo wi-nophoto"><span>Chưa có ảnh</span>${onWeb()?btn('folder','Chọn thư mục ảnh'):''}</div>`;
    const lacks = row.missing.filter(m=>m==='Giá' ? !row.held : onWeb());
    // Story sẽ đọc lại Kho và kiểm tra từng ảnh công khai khi mở trình soạn.
    const canDraft = !row.kg && !row.sold && !row.held && row.price > 0 &&
      /^\d{3,9}$/.test(row.code) && ['live','changed'].includes(row.web.state) && row.web.live != null &&
      visible() && !row.missing.some(name=>name.startsWith('Ảnh'));
    put(q('.wi-side'),`${large}
      ${row.photos.length>1?`<div class="wi-strip">${row.photos.map((file,i)=>`<button type="button" data-wi="photo" data-id="${i}" aria-label="Ảnh ${i+1}" aria-pressed="${file===cover}">${thumb(row,file)}</button>`).join('')}</div>`:''}
      ${canDraft?`<button type="button" class="btn wi-story" data-story="${row.code}" aria-haspopup="dialog">Soạn Story</button>`:''}
      ${lacks.length?`<div class="wi-lack"><b>Cần bổ sung</b><div>${lacks.map(lack).join('')}</div></div>`:''}`);
  }
  function lack(name) {
    if (name==='STT') {
      const page = row.id.replaceAll('-','');
      return /^[\da-f]{32}$/i.test(page) ? `<a class="btn" href="https://www.notion.so/${page}" target="_blank" rel="noopener noreferrer">Mã STT trên Notion ${svgIco('external-link')}</a>` : '<span>Mã STT</span>';
    }
    if (name.startsWith('Ảnh')) return btn('folder',esc(name));
    return btn('fix',esc(name==='BU'?'Spa (BU)':name),`data-id="${esc(name)}"`);
  }

  /* ---------- web ---------- */
  function web() {
    // live là null khi web không bán món này, là 0 khi web ghi Hỏi giá.
    const {state,live,next,why} = row.web, shown = live!=null, gone = state==='hidden' && shown;
    const price = n => '<b>'+money(n)+'</b>', prices = [];
    if (shown) prices.push(live===(next||0)?'Giá trên web '+price(live):'Web đang hiện '+price(live));
    if (state==='new' || shown && next && next!==live) prices.push((shown?'sẽ lên ':'Giá sẽ lên ')+price(next));
    const note = gone ? 'Món này còn trên web đến lần đăng tiếp theo.' : why;
    put(q('#wi_web'),`<div class="wi-line"><h3>Trên web</h3>
        <span class="wi-tag" data-state="${esc(state)}">${gone?'Đã ẩn, web còn hiện':webStates[state]||''}</span></div>
      ${prices.length?'<p>'+prices.join(' · ')+(row.priceWeb?' <span class="mut">(giá đặt riêng)</span>':'')+'</p>':''}
      ${note?'<p class="mut">'+esc(note)+'</p>':''}
      <div class="wi-acts">${visible()?btn('preview','Xem trước'):''}
        ${shown?`<a class="btn" href="${esc(link())}" target="_blank" rel="noopener">Mở trên web ${svgIco('external-link')}</a>`:''}</div>`);
  }

  /* ---------- bài đăng ---------- */
  function posts() {
    const {jobs,groups,lastAt} = row.posts;
    const facts = [groups?'Đang có ở '+groups+' nhóm':'', lastAt?'gần nhất '+hm(lastAt):''].filter(Boolean).join(' · ');
    const state = j => !j.active ? 'Đang tắt' : j.blocked ? '<span class="down">Đang bật nhưng tạm dừng, có món đã hết hoặc giữ cọc</span>' : '<span class="up">Đang bật</span>';
    put(q('#wi_bai'),`<div class="wi-line"><h3>Bài đăng</h3>${facts?'<span class="mut">'+facts+'</span>':''}</div>
      ${jobs.map(j=>`<div class="wi-job"><div><b>${esc(j.title||'(chưa đặt tên)')}</b>
        <small>${[j.kind==='tong'?'Bài tổng':'',PO && j.acc?esc(accName(j.acc)):'',state(j)].filter(Boolean).join(' · ')}</small></div>
        <div class="wi-acts">${btn('job',j.active?'Tắt':'Bật',`data-id="${j.id}" aria-label="${j.active?'Tắt':'Bật'} bài ${esc(j.title)}"`)}
        ${btn('edit','Mở bài',`data-id="${j.id}" aria-label="Mở bài ${esc(j.title)}"`)}</div></div>`).join('')||'<p class="mut">Chưa có bài nào.</p>'}
      ${row.held || row.kg || jobs.some(j=>j.kind!=='tong') ? '' : '<div class="wi-acts">'+btn('compose','Tạo bài')+'</div>'}
      <p class="mut wi-hint">Đổi giá xong, lượt đăng, bình luận đầu và lượt up sau dùng giá mới. Radar không sửa bài đã lên Facebook, chữ trong đó vẫn là giá cũ.</p>`);
    if (!PO) {
      const mine = token;
      loadPost(true).then(()=>{ if (PO && mine===token && row) posts(); }).catch(()=>{});
    }
  }

  function foot() {
    put(q('.wi-foot'),dirty ? `<b>Có thay đổi chưa lưu</b>${btn('drop','Bỏ')}<button type="submit" form="wi_form" class="btn pri">Lưu</button>` :
      row.kg ? btn('kg','Ghi bán, trả chủ ở Ký gửi') :
      '<button type="button" class="btn pri" data-wi="sell">Ghi bán</button>'+(onWeb() ?
        btn('copy','Chép link',visible()?'':'disabled title="Món đang ẩn hoặc thiếu ảnh, mã nên chưa có trang cho khách"')+
        btn('toggle',row.prefs.hidden?'Hiện trên web':'Ẩn trên web')+
        (warehouse.waiting(row) && !priceUnsaved() ? btn('deploy','Đăng web','title="Đăng bản mới của cả Kho lên lccues.com"') : '') : ''));
  }
  // Khung giá cập nhật nút Lưu sau sự kiện này, nên chờ một nhịp rồi mới xét nút Đăng web.
  function priceTouch() {
    priceTouched = true;
    setTimeout(()=>{ if (row && !dirty) foot(); });
  }
  function touch() {
    if (dirty) return;
    dirty = true;
    foot();
  }

  /* ---------- trình sửa: thông số, ảnh, hồ sơ kiểm tra ---------- */
  function reset() {
    dirty = false;
    if (!onWeb()) return;
    base = row;
    draft = structuredClone(row);
    const open = new Set(qa('#wi_form details[open]').map(el=>el.id)), old = document.activeElement;
    const at = q('#wi_form').contains(old) && old.name;
    const p = row.specs, info = row.prefs.profile || {};
    const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'});
    q('#wi_form').innerHTML = fold('thongso','Thông số',`<p class="mut">Lưu thẳng vào Kho Notion.</p><div class="wfields">
        ${field('name','Tên cây',row.name,'text','required')}
        ${Object.entries(specLabels).map(([k,label])=>field(k,label,p[k],['tipMm','condition'].includes(k)?'number':'text','step="any"')).join('')}
        ${select('spa','Spa (BU)',[['','Chưa rõ'],['true','Đã spa'],['false','Chưa spa']],String(p.spa??''))}
        ${check('full','Full cây',p.full)}</div>
        ${area('conditionNote','Mô tả tình trạng',p.conditionNote)}`)+
      fold('anh','Ảnh trên web',`<p class="mut">Kéo ảnh hoặc bấm mũi tên để đổi thứ tự. Bìa lưới là ảnh ngoài cửa hàng, không chọn thì dùng ảnh đầu.${row.names.length?' Góc 360° cần 4–72 ảnh chụp đủ một vòng.':''}</p>
        <div class="wi-pics">${pictures()}</div><div class="wi-marks">${mediaNotes()}</div>
        <div class="wi-acts">${btn('folder','Đổi thư mục ảnh')}<small class="mut">${esc(row.dir)}</small></div>`)+
      fold('kiemtra','Video và hồ sơ kiểm tra',`${area('videos','Video Drive thêm, tối đa 12, mỗi dòng một link hoặc ID',row.prefs.videos.join('\n'))}
        <p class="mut">${row.clips.length?'Video trong thư mục: '+esc(row.clips.join(', '))+'. Web lấy tối đa 2 video, bản 720p, cần FFmpeg.':'Bỏ file mp4 hoặc mov vào thư mục của cây, web tự lấy.'}</p>
        <h3>Hồ sơ kiểm tra, khách xem trên web</h3>
        <p class="mut">Chỉ điền số đo thật. Ô chưa kiểm tra thì bỏ trống.</p>
        <div class="wfields">
          ${field('checkedAt','Ngày kiểm tra',info.checkedAt,'date',`min="1900-01-01" max="${today}"`)}
          ${measurements.map(([key,label,max])=>field(key,label,info[key],'number',`min="0.1" max="${max}" step="0.1" inputmode="decimal"`)).join('')}
          ${select('straightness','Độ thẳng',[['','Chưa kiểm tra'],['straight','Thẳng'],['slight','Đảo nhẹ'],['bent','Cong']],info.straightness)}
          ${select('method','Cách kiểm tra',[['','Chưa ghi'],['sight','Quan sát dọc thân'],['roll','Lăn trên bàn'],['gauge','Đo bằng dụng cụ']],info.method)}
          ${field('accessories','Phụ kiện đi kèm',info.accessories,'text','maxlength="300"')}
          ${field('repairs','Lịch sử sửa chữa',info.repairs,'text','maxlength="300"')}
        </div>`);
    for (const el of qa('#wi_form details')) el.open = open.has(el.id);
    if (at) settle(`#wi_form [name="${at}"]`);
    const lacks = row.missing.filter(m=>lackFields[m]).length, hidden = row.names.length-row.photos.length;
    const videos = row.clips.length+row.prefs.videos.length;
    const note = (key,text)=>{ q('#wi_'+key+' summary small').textContent=text; };
    note('thongso',lacks?'thiếu '+lacks+' ô':[p.brand,p.joint].filter(Boolean).join(' · '));
    note('anh',row.photos.length+' ảnh'+(hidden?' · '+hidden+' ảnh ẩn':''));
    note('kiemtra',videos+' video · '+(row.prefs.profile?'có hồ sơ':'chưa có hồ sơ'));
  }
  function pictures() {
    const {names,prefs} = draft;
    return names.map((n,i)=>`<div class="wpic" draggable="true" data-index="${i}">${thumb(draft,n)}
      <div class="wi-acts">${btn('left','←',`aria-label="Đưa ảnh ${i+1} lên trước" ${i?'':'disabled'}`)}
      ${btn('right','→',`aria-label="Đưa ảnh ${i+1} ra sau" ${i===names.length-1?'disabled':''}`)}</div>
      <label class="wc"><input type="checkbox" name="gridCover" ${prefs.gridCover===n?'checked':''}
        ${prefs.excluded.includes(n)?'disabled':''} aria-label="Bìa lưới ảnh ${i+1}">Bìa lưới</label>
      ${check('skip','Ẩn ảnh',prefs.excluded.includes(n))}
      ${check('spin','Góc 360°',prefs.profile?.spin?.includes(n))}
      ${btn('mark','Đánh dấu',`aria-label="Đánh dấu ảnh ${i+1}"`)}</div>`).join('') || '<span class="mut">Chưa có ảnh trong thư mục.</span>';
  }
  function mediaNotes() {
    const { marks = [], spin = [], hashes } = draft.prefs.profile || {};
    const hidden = file => draft.prefs.excluded.includes(file) || !draft.names.includes(file);
    const incomplete = spin.some(hidden);
    const blocked = incomplete || spin.length < 4;
    return `${spin.length ? `<div class="wi-acts">
      <b class="${blocked?'down':''}">${spin.length} góc · ${incomplete ? 'Thiếu ảnh hoặc có ảnh ẩn, bộ xoay sẽ tạm ẩn' :
        spin.length<4?'Chọn thêm '+(4-spin.length)+' ảnh':'Xoay theo thứ tự ảnh trên'}</b>
      ${btn('clearSpin','Bỏ bộ xoay')}</div>` : ''}
      ${hashes && (marks.length || spin.length) ? check('renewPhotos','Tôi đã xem lại dấu và góc xoay sau khi thay ảnh cùng tên trên Drive',draft.renewPhotos) : ''}
      ${marks.map(({file,label,x,y},i)=>{
        const pos = draft.names.indexOf(file);
        const open = draft.activeMark===i && pos!==-1;
        const attr = `data-index="${i}"`;
        return `<div class="wmark">
          <div class="wi-acts">
            ${thumb(draft,pos===-1?null:file)}
            <label>Dấu ${i+1} · ${pos===-1?'Mất ảnh':'Ảnh '+(pos+1)}${hidden(file)?' · Tạm ẩn trên web':''}
              <input name="markText" ${attr} required maxlength="160" placeholder="Ví dụ, vết xước nhỏ gần đuôi" value="${esc(label)}">
            </label>
            ${pos===-1?'':btn('locate',open?'Thu gọn':'Chọn vị trí',attr+` aria-expanded="${open}"`)}
            ${btn('removeMark','Xóa dấu',attr)}
          </div>
          ${open?`<small>Chọn vị trí trên ảnh hoặc dùng phím mũi tên để dịch dấu.</small>
            <button type="button" class="wtarget" ${attr} aria-label="Vị trí dấu ${i+1}">
              <img src="${esc(src(draft,file,wide))}" alt="Ảnh ${pos+1}" draggable="false">
              <span style="left:${Number(x)}%;top:${Number(y)}%"></span>
            </button>`:''}
        </div>`;
      }).join('')}`;
  }
  const drawMarks = () => { q('.wi-marks').innerHTML = mediaNotes(); };
  function move(from,to) {
    if (from<0 || to<0 || to>=draft.names.length || from===to) return;
    draft.names.splice(to,0,draft.names.splice(from,1)[0]);
    q('.wi-pics').innerHTML = pictures();
    drawMarks();
    touch();
  }
  function placeMark(e) {
    const target = e.target.closest('.wtarget');
    if (!target) return;
    const mark = draft.prefs.profile.marks[Number(target.dataset.index)];
    if (e.type==='keydown') {
      const step = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if (!step) return;
      e.preventDefault();
      const distance = e.shiftKey?5:1;
      mark.x += step[0]*distance;
      mark.y += step[1]*distance;
    } else {
      if (!e.detail) return;
      const rect = target.querySelector('img').getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mark.x = (e.clientX-rect.left)*100/rect.width;
      mark.y = (e.clientY-rect.top)*100/rect.height;
    }
    const pin = target.querySelector('span');
    for (const key of ['x','y']) mark[key] = Math.max(0,Math.min(100,Math.round(mark[key]*100)/100));
    pin.style.left = mark.x+'%';
    pin.style.top = mark.y+'%';
    touch();
  }
  function editMark(key,button,index) {
    const info = draft.prefs.profile ||= {};
    const marks = info.marks ||= [];
    if (key==='mark') {
      if (marks.length>=20) throw Error('Đánh dấu tối đa 20 vị trí trên ảnh.');
      draft.activeMark = marks.length;
      marks.push({file:draft.names[Number(button.closest('.wpic').dataset.index)],x:50,y:50,label:''});
      touch();
    } else if (key==='locate') {
      draft.activeMark = draft.activeMark===index?null:index;
    } else {
      marks.splice(index,1);
      draft.activeMark = null;
      touch();
    }
    drawMarks();
    if (draft.activeMark!=null) {
      const line = qa('.wmark')[draft.activeMark];
      line.scrollIntoView({block:'center'});
      line.querySelector(key==='mark'?'input':'.wtarget').focus({preventScroll:true});
    } else settle(`.wmark [data-wi=${key}][data-index="${index}"]`,`.wmark [data-wi=${key}][data-index="${index-1}"]`,'.wpic [data-wi=mark]');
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
  // Chỉ gửi phần đã đổi, để form mở lâu không ghi đè lệnh Ẩn hoặc sửa đổi ở nơi khác.
  function changedPrefs(inputs) {
    const prefs = {}, old = base.prefs;
    if (!same(draft.names,base.names)) prefs.order = draft.names;
    if (!same(draft.prefs.excluded,old.excluded)) prefs.excluded = draft.prefs.excluded;
    if ((draft.prefs.gridCover||'')!==(old.gridCover||'')) prefs.gridCover = draft.prefs.gridCover || '';
    const videos = inputs.get('videos').trim().split(/\s+/).filter(Boolean);
    if (videos.length>12) {
      const input = q('#wi_form [name=videos]');
      go('kiemtra',false);
      input.scrollIntoView({block:'center'});
      input.focus({preventScroll:true});
      throw Error('Tối đa 12 video Drive, đang có '+videos.length+'. Bớt lại rồi lưu.');
    }
    if (!same(videos,old.videos)) prefs.videos = videos;
    const info = readProfile(inputs), sorted = o => Object.entries(o).sort(([a],[b])=>a<b?-1:1);
    const {hashes,...before} = old.profile || {};
    if (inputs.has('renewPhotos') || !same(sorted(info),sorted(before))) prefs.profile = info;
    return prefs;
  }
  async function save(form) {
    const inputs = new FormData(form), patch = {};
    for (const [key,original] of Object.entries({...base.specs,name:base.name})) {
      const raw = inputs.get(key)?.trim() || '';
      const v = key==='full' ? inputs.has(key) : key==='spa' ? raw ? raw==='true':null :
        ['condition','tipMm'].includes(key) ? raw ? Number(raw):null : raw;
      if (v !== (key==='full'?!!original:original)) patch[key] = v;
    }
    const prefs = changedPrefs(inputs), notion = Object.keys(patch).length;
    if (notion && !confirm('Ghi các ô vừa sửa vào Kho Notion?')) return;
    // Khóa form đến khi vẽ lại xong, chữ gõ thêm trong lúc chờ sẽ mất mà không ai hay.
    const mine = token, name = base.name;
    const at = form.contains(document.activeElement) && document.activeElement.name;
    saving = form.inert = true;
    try {
      if (notion || Object.keys(prefs).length) await api('/api/web/item','POST',{id:base.id,updatedAt:base.updatedAt,patch,prefs,
        profileRevision:base.prefs.profileRevision,renewPhotos:inputs.has('renewPhotos')},true);
      saving = dirty = false;
      foot();
      await finish(mine,name,'Đã lưu');
    } finally {
      if (mine===token) saving = false;
      form.inert = false;
      if (mine===token) settle(...(at?[`#wi_form [name="${at}"]`]:[]));
    }
  }
  async function finish(mine,name,text) {
    await (mine===token ? refresh() : warehouse.reload());
    tell(mine,name,text);
  }

  /* ---------- mở, đóng, đi lại ---------- */
  async function refresh() {
    const mine = token, id = row.id;
    // Lần tải khác chen vào hoặc lỗi mạng thì Kho vẫn trả món cũ, thử thêm một lần.
    await warehouse.reload();
    if (warehouse.find(id)===row) await warehouse.reload();
    if (mine!==token || !dlg.open) return;
    const next = warehouse.find(id);
    if (next===row) throw Error('Chưa tải lại được Kho, số đang xem có thể cũ. Đóng hồ sơ rồi mở lại.');
    if (!next) {
      close();
      return flash('Món này không còn trong Kho.',5000);
    }
    const reshaped = !!next.held===!!q('#wi_prices'); // so với khung đang vẽ, vì lúc gõ dở thì chưa vẽ lại
    row = next;
    if (reshaped && !dirty) return draw();
    if (!dirty) reset();
    paint();
  }
  function go(key,focus=true) {
    const el = q('#wi_'+key);
    if (!el) return;
    jumped = key;
    if (el.matches('details')) el.open = true;
    el.scrollIntoView({block:'start'});
    follow();
    if (focus) (el.querySelector('summary')||el).focus({preventScroll:true});
  }
  function fix(name) {
    const key = lackFields[name];
    go(name==='Giá'?'gia':'thongso',false);
    const input = q(name==='Giá'?'[data-pr-key=dang]':`#wi_form [name="${key}"]`);
    if (!input) return;
    input.scrollIntoView({block:'center'});
    input.focus({preventScroll:true});
  }
  function follow() {
    const box = q('.wi-body');
    if (!box) return;   // cuộn xong thì hồ sơ đã chuyển sang món khác
    const top = box.getBoundingClientRect().top+90, parts = qa('[data-part]');
    // Phần gần cuối không cuộn lên đỉnh được, nên vừa bấm phần nào thì sáng phần đó.
    const now = jumped || (parts.filter(el=>el.getBoundingClientRect().top<=top).at(-1) || parts[0]).id.slice(3);
    for (const b of qa('.wi-nav button')) {
      if (b.dataset.id===now) b.setAttribute('aria-current','true');
      else b.removeAttribute('aria-current');
    }
  }
  async function open(id,section='') {
    if (!dlg.open) await gone;
    if (dlg.open && row?.id===id) return go(section);
    if (dlg.open && row && !ask()) return;
    const mine = ++token;
    dirty = priceTouched = false;
    if (!dlg.open) {
      dlg.innerHTML = '<p id="wi_name" class="wi-say" role="status">Đang đọc món…</p>';
      dlg.showModal();
      push();
      pricePanel.mask(); // Bảng giá phía sau có thể đang hiện vốn.
    }
    if (!warehouse.find(id)) await warehouse.reload();
    if (mine!==token || !dlg.open) return;
    const next = warehouse.find(id);
    if (!next) {
      close();
      return flash(warehouse.rows().length?'Món này không còn trong Kho.':'Chưa đọc được Kho. Thử lại sau.',5000,true);
    }
    // Nút trước và sau đi theo đúng các món đang hiện ở lưới. Giữ nguyên danh sách khi đang đi.
    if (!ids.includes(id)) ids = $('#wh_grid')?.offsetParent ? [...$('#wh_grid').children].map(el=>el.dataset.item) : [];
    row = next;
    draw();
    if (section) go(section);
    else q('#wi_name').focus({preventScroll:true});
  }
  function close() {
    if (dlg.open) dlg.close();
    clean();
    return drop();
  }
  // Dọn ngay lúc đóng: sự kiện close đến trễ, có thể rơi vào món vừa mở tiếp theo.
  function clean() {
    const id = row?.id;
    token++;
    row = base = draft = null;
    ids = [];
    dirty = priceTouched = false;
    dlg.innerHTML = '';
    // Lưới có thể đã vẽ lại trong lúc hồ sơ đang mở.
    if (id && tab==='warehouse' && document.activeElement===document.body) {
      document.querySelector('#warehouse [data-item="'+CSS.escape(id)+'"] button')?.focus({preventScroll:true});
    }
  }
  dlg.addEventListener('close',()=>{
    if (dlg.open) return;
    if (!row) return close();
    // Android có thể tự đóng hộp thoại mà không cho chặn. Còn nội dung chưa lưu thì mở lại rồi hỏi.
    dlg.showModal();
    leave();
  });
  function leave() {
    if (!row || ask()) close();
    return !dlg.open;
  }

  /* ---------- nút Back ---------- */
  // Hồ sơ mở thì đứng trên một mục lịch sử riêng, cùng địa chỉ với màn phía sau. Mở từ màn nào thì đóng về màn đó.
  let home = '', dropping = false, gone = Promise.resolve();
  const onEntry = () => !!history.state?.itemPanel;
  function push() {
    home = location.hash;
    history.pushState({itemPanel:true},'',home);
  }
  // Lùi khỏi mục đó. Trình duyệt lùi trễ, nên việc chuyển trang tiếp theo phải chờ gone.
  function drop() {
    if (onEntry() && !dropping) {
      dropping = true;
      gone = new Promise(done=>window.addEventListener('popstate',()=>{ dropping = false; done(); },{once:true}));
      history.back();
    }
    return gone;
  }
  function closeChild() {
    const sale = $('#sale_record');
    if (sale?.open) $('#sr_close').click();
    else if (picking) $('#pw_dlg').click();
    else return false;
    return true;
  }
  function onHistory(e) {
    if (!dlg.open) {
      if (e.type==='popstate') drop(); // Bấm Tới về mục của hồ sơ đã đóng.
      return;
    }
    const back = location.hash===home;
    if (back && onEntry()) return;
    if (!closeChild() && leave()) return;
    if (back) return history.forward();
    // Đã sang địa chỉ khác mà chọn ở lại: trả về chỗ cũ, không cho trang phía sau đổi theo.
    e.stopImmediatePropagation();
    history.pushState(null,'',home);
    push();
  }
  // Đăng ký trước navigation.js để chặn được nó.
  window.addEventListener('popstate',onHistory);
  window.addEventListener('hashchange',onHistory);
  drop(); // Tải lại trang khi hồ sơ đang mở.
  dlg.addEventListener('cancel',e=>{
    if (e.target!==dlg) return;
    e.preventDefault();
    if (!picking) leave();
  });
  // Esc phải tự xử lý: Chrome đóng thẳng hộp thoại ở lần Esc thứ hai, không hỏi lại.
  window.addEventListener('keydown',e=>{
    if (e.key!=='Escape' || !dlg.open || $('#sale_record')?.open) return;
    if (!picking && !dlg.contains(e.target) && e.target!==document.body) return;
    e.preventDefault();
    if (!picking && !e.repeat) leave();
  },true);

  /* ---------- thao tác ---------- */
  async function pickFolder(trigger) {
    if (dirty) return say('Lưu hoặc bỏ thay đổi trước khi chọn thư mục ảnh.',true);
    const id = row.id, mine = token, data = await api('/api/drive','GET',null,true);
    if (mine!==token) return;
    const modal = $('#pw_dlg');
    dlg.append(modal); // Hộp chọn thư mục phải nằm trong hồ sơ mới bấm được.
    picking = true;
    pwOpenPick(id,{row:data.rows.find(r=>r.id===id)||{name:row.name,dir:''},dirs:data.dirs,trigger,onClose:()=>{
      document.body.append(modal);
      setTimeout(()=>{ picking = false; });
      if (row?.id===id) refresh().catch(e=>say(e.message,true));
    }});
  }
  async function openJob(id) {
    if (!ask()) return;
    await loadPost(true);
    if (!PO?.jobs.some(j=>j.id===id)) return say('Bài này vừa thay đổi. Mở lại hồ sơ để xem.',true);
    if (poEd && poEd.id!==id) {
      if (!poLeaveDraft()) return;
      poEdClose();
    }
    await close();
    await poEdit(id);
  }
  async function act(b) {
    const key = b.dataset.wi, index = Number(b.dataset.index), at = Number(b.closest('.wpic')?.dataset.index);
    switch (key) {
      case 'close': return leave();
      case 'step': return open(ids[ids.indexOf(row.id)+Number(b.dataset.id)]);
      case 'go': return go(b.dataset.id);
      case 'fix': return fix(b.dataset.id);
      case 'folder': return pickFolder(b);
      case 'photo': cover = row.photos[Number(b.dataset.id)]; return side();
      case 'left': case 'right': {
        const to = at+(key==='left'?-1:1), moved = `.wpic[data-index="${to}"] `;
        move(at,to);
        return settle(moved+`[data-wi=${key}]`,moved+'[data-wi=mark]');
      }
      case 'mark': case 'locate': case 'removeMark': return editMark(key,b,index);
      case 'clearSpin':
        draft.prefs.profile.spin = [];
        for (const el of qa('[name=spin]')) el.checked = false;
        drawMarks();
        settle('[name=spin]');
        return touch();
      case 'drop':
        if (saving) return ask();
        reset();
        paint();
        return refresh();
      case 'copy':
        await navigator.clipboard.writeText(link());
        return say(row.web.live!=null?'Đã chép link':'Đã chép link. Khách mở được sau lần đăng web tiếp theo.');
      case 'toggle': {
        const hidden = !row.prefs.hidden, mine = token, name = row.name;
        const {failed} = await api('/api/web/visibility','POST',{ids:[row.id],hidden},true);
        if (failed.length) {
          await refresh(); // món đã bán thì bản mới đóng hồ sơ và tự báo
          if (mine!==token || !dlg.open) return;
          throw Error(failed[0].error);
        }
        return finish(mine,name,hidden?'Đã ẩn. Web gỡ món này ở lần đăng tiếp theo.':'Đã hiện lại. Món lên web ở lần đăng tiếp theo.');
      }
      case 'deploy': {
        const mine = token;
        if (await warehouse.deploy() && mine===token) await refresh();
        return;
      }
      case 'preview': {
        await api('/api/web/build','POST',{},true);
        const a = document.createElement('a');
        a.className = 'btn';
        a.href = '/web-preview/p/'+row.code+'/';
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = 'Mở bản vừa dựng';
        b.replaceWith(a);
        return a.focus();
      }
      case 'job': {
        const job = row.posts.jobs.find(j=>j.id===Number(b.dataset.id)), mine = token, name = row.name;
        if (job.kind==='tong' && !confirm(job.active?'Tắt cả bài tổng này? Các món khác trong bài cũng ngừng đăng theo.':'Bật cả bài tổng này? Các món khác trong bài cũng được đăng theo.')) return;
        await api('/api/post/job/active','POST',{id:job.id,on:!job.active},true);
        loadPost().catch(()=>{});
        return finish(mine,name,job.active?'Đã tắt bài':'Đã bật bài');
      }
      case 'edit': return openJob(Number(b.dataset.id));
      case 'compose': case 'kg': {
        if (!ask()) return;
        const id = row.id;
        await close();
        return key==='kg' ? pwOpenMatch(id) : pwCompose(id);
      }
      case 'sell':
        if (!ask()) return;
        return saleRecord.open(row.id,{trigger:b,saved:()=>{
          close();
          return warehouse.reload();
        }});
    }
  }
  const run = (button,task) => ButtonUI.run(button,async()=>{
    const mine = token, name = row?.name;
    try { await task(); }
    catch (e) { tell(mine,name,e.message || 'Chưa làm được. Thử lại sau.',true); }
  });
  dlg.addEventListener('click',e=>{
    if (e.target.closest('[data-pr-auto]')) priceTouch();
    const b = e.target.closest('[data-wi]');
    if (b) run(b,()=>act(b));
    else placeMark(e);
  });
  dlg.addEventListener('keydown',placeMark);
  for (const type of ['wheel','touchmove','pointerdown','keydown']) dlg.addEventListener(type,()=>{ jumped = ''; },{passive:true,capture:true});
  dlg.addEventListener('invalid',e=>{
    const el = e.target.closest('details');
    if (el) el.open = true;
  },true);
  dlg.addEventListener('submit',e=>{
    if (e.target.id!=='wi_form') return;
    e.preventDefault();
    if (saving) return;
    run(e.submitter,()=>save(e.target));
  });
  dlg.addEventListener('input',e=>{
    if (e.target.closest('[data-pr-key]')) priceTouch();
    if (!e.target.closest('#wi_form')) return;
    touch();
    if (e.target.name==='markText') draft.prefs.profile.marks[Number(e.target.dataset.index)].label = e.target.value;
  });
  dlg.addEventListener('change',e=>{
    const el = e.target, name = draft?.names[Number(el.closest('.wpic')?.dataset.index)];
    if (el.name==='renewPhotos') draft.renewPhotos = el.checked;
    if (el.name==='spin') {
      const info = draft.prefs.profile ||= {}, spin = info.spin || [];
      info.spin = el.checked?[...spin,name]:spin.filter(file=>file!==name);
      drawMarks();
    }
    if (el.name==='gridCover') {
      draft.prefs.gridCover = el.checked ? name : '';
      for (const other of qa('[name=gridCover]')) if (other!==el) other.checked = false;
    }
    if (el.name==='skip') {
      const grid = el.closest('.wpic').querySelector('[name=gridCover]');
      grid.disabled = el.checked;
      if (el.checked && grid.checked) {
        grid.checked = false;
        draft.prefs.gridCover = '';
      }
      draft.prefs.excluded = el.checked?[...draft.prefs.excluded,name]:draft.prefs.excluded.filter(x=>x!==name);
      drawMarks();
    }
  });
  dlg.addEventListener('dragstart',e=>{ dragging = e.target.closest?.('.wpic')?.dataset.index ?? null; });
  dlg.addEventListener('dragover',e=>{ if (dragging!=null && e.target.closest('.wpic')) e.preventDefault(); });
  dlg.addEventListener('drop',e=>{
    const pic = e.target.closest('.wpic');
    if (!pic || dragging==null) return;
    e.preventDefault();
    move(Number(dragging),Number(pic.dataset.index));
    dragging = null;
  });
  window.addEventListener('pricesaved',e=>{
    if (!dlg.open || !row || e.detail.id!==row.id) return;
    priceTouched = false;
    // Lưu giá cũng đổi giờ sửa của trang Notion. Form đang gõ giữ nguyên, chỉ nhận giờ mới để lưu được.
    if (e.detail.edited && base) base = {...base,updatedAt:e.detail.edited};
    refresh().catch(err=>say(err.message,true));
  });
  return {open,close:leave,unsaved:()=>dirty || priceUnsaved()};
})();
