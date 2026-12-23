'use strict';

(() => {
  const app = window.LC;
  const {state, esc, icon, imageUrl, toggleIcon, card, body, open, commands, productUrl, moduleAt, toast} = app;
  const {price, money, facts, related} = window.LCCatalog;
  const $ = selector => document.querySelector(selector);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function lightbox(product, index, select) {
    const photos = product.photos;
    open(product.name,`<div class="zoom-view" tabindex="0"><img alt="${esc(product.name)}"></div>
      <div class="zoom-tools">
        <button class="icon" data-dir="-1" aria-label="Ảnh trước">${icon('left')}</button>
        <output aria-live="polite"></output>
        <button class="icon" data-dir="1" aria-label="Ảnh sau">${icon('right')}</button>
        <button class="pill outline" id="magnify">Phóng to</button></div>`,'lightbox');
    const view = body.querySelector('.zoom-view');
    const image = view.querySelector('img');
    const magnify = $('#magnify');
    function zoom(event) {
      if (!image.naturalWidth) return;
      // object-fit:contain có thể để lại viền trống. Tính theo phần ảnh thực.
      const scale = Math.min(view.clientWidth/image.naturalWidth,view.clientHeight/image.naturalHeight);
      const x = event.target === image ? .5 + (event.offsetX - view.clientWidth/2)/(image.naturalWidth*scale) : .5;
      const y = event.target === image ? .5 + (event.offsetY - view.clientHeight/2)/(image.naturalHeight*scale) : .5;
      const large = view.classList.toggle('large');
      magnify.textContent = large ? 'Thu nhỏ' : 'Phóng to';
      if (large) {
        view.scrollLeft = image.clientWidth * x - view.clientWidth / 2;
        view.scrollTop = image.clientHeight * y - view.clientHeight / 2;
      }
    }
    function display(delta) {
      index = (index + delta + photos.length) % photos.length;
      view.classList.remove('large');
      magnify.textContent = 'Phóng to';
      if (delta) select?.(index);
      image.src = imageUrl(photos[index].src || photos[index].thumb);
      body.querySelector('output').textContent = (index+1) + ' / ' + photos.length;
    }
    image.onclick = magnify.onclick = zoom;
    // Khi đang soi ảnh, để trình duyệt xử lý kéo và thu phóng bằng hai ngón.
    let start;
    view.ontouchstart = event => {
      start = event.touches.length === 1 && !view.classList.contains('large') ? event.touches[0] : null;
    };
    view.ontouchcancel = () => { start = null; };
    view.ontouchend = event => {
      if (!start) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.clientX;
      const dy = end.clientY - start.clientY;
      start = null;
      if (photos.length > 1 && Math.abs(dx) > Math.max(40,Math.abs(dy)*1.5)) {
        display(dx < 0 ? 1 : -1);
      }
    };
    body.querySelectorAll('[data-dir]').forEach(b => {
      b.hidden = photos.length < 2;
      b.onclick = () => display(Number(b.dataset.dir));
    });
    view.onkeydown = event => {
      if (view.classList.contains('large')) return;
      if (event.key === 'ArrowLeft') display(-1);
      if (event.key === 'ArrowRight') display(1);
    };
    display(0);
    view.focus({preventScroll:true});
  }

  function gallery(product) {
    const photos = product.photos;
    const videos = (product.videos || []).filter(v=>v.src || /^[\w-]{10,120}$/.test(v.driveId));
    // Trình duyệt có thể tải sẵn nhiều khung ngoài màn hình dù đã đặt lazy.
    const panels = photos.map((photo,i) => {
      const src = i && photo.thumb ? photo.thumb : photo.src || photo.thumb;
      return `<button class="frame" data-photo="${i}" aria-label="Phóng to ảnh ${i+1}"><img src="${esc(imageUrl(src))}" alt="${esc(product.name)}, ảnh ${i+1}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}></button>`;
    });
    for (const [i,v] of videos.entries()) {
      const title = 'Video ' + (i+1);
      panels.push(v.src ? `<div class="frame"><video controls playsinline preload="none" src="${esc(imageUrl(v.src))}" poster="${esc(imageUrl(v.poster))}" aria-label="${title}"></video></div>` :
        `<div class="frame"><button class="pill cream" data-video="${esc(v.driveId)}">Phát ${title}</button></div>`);
    }
    const track = $('#track');
    track.innerHTML = panels.join('');
    const count = panels.length;
    const thumbs = $('#thumbs');
    if (count > 1) {
      thumbs.innerHTML = [...photos.map(p=>p.thumb || p.src),...videos.map(v=>v.poster)].map((src,i) => {
        const label = i < photos.length ? 'Ảnh ' + (i+1) : 'Video ' + (i+1-photos.length);
        return `<button aria-label="${label}" data-slide="${i}">${src ? `<img src="${esc(imageUrl(src))}" loading="lazy" alt="">` : ''}${i>=photos.length ? '<span>▶</span>' : ''}</button>`;
      }).join('');
    }
    const previous = $('#gp'), next = $('#gn');
    previous.hidden = next.hidden = count < 2;
    let current = 0;
    const counter = $('#counter');
    function loadPhoto(i) {
      const photo = photos[i];
      if (!photo?.src || !photo.thumb || photo.src === photo.thumb) return;
      const img = track.children[i].querySelector('img');
      const full = imageUrl(photo.src);
      img.onerror = () => {
        img.onerror = null;
        img.src = imageUrl(photo.thumb);
      };
      if (img.getAttribute('src') !== full) {
        img.loading = 'eager';
        img.src = full;
      }
    }
    function mark(i) {
      current = i;
      loadPhoto(i);
      counter.classList.toggle('on-video',i >= photos.length);
      counter.textContent = (i+1) + ' / ' + count;
      for (const [index,button] of [...thumbs.children].entries()) {
        button.setAttribute('aria-current', index === i);
        if (index === i) thumbs.scrollLeft = button.offsetLeft - (thumbs.clientWidth-button.clientWidth)/2;
      }
      for (const frame of track.children) {
        if (frame === track.children[current]) continue;
        frame.querySelector('video')?.pause();
        const embedded = frame.querySelector('iframe');
        if (embedded) {
          embedded.remove();
          frame.querySelector('button').hidden = false;
        }
      }
    }
    function show(index, instant = false) {
      const target = (index + count) % count;
      // Ghi nhận ngay lần bấm, kể cả khi hiệu ứng cuộn trước chưa kết thúc.
      mark(target);
      track.scrollTo({left:target*track.clientWidth,behavior:instant || reduced() ? 'instant' : 'smooth'});
    }
    previous.onclick = () => show(current-1);
    next.onclick = () => show(current+1);
    thumbs.onclick = event => {
      const button = event.target.closest('[data-slide]');
      if (button) show(Number(button.dataset.slide));
    };
    track.onclick = event => {
      const photo = event.target.closest('[data-photo]');
      if (photo) lightbox(product,Number(photo.dataset.photo),index=>show(index,true));
      const play = event.target.closest('[data-video]');
      if (play) {
        const iframe = document.createElement('iframe');
        iframe.src = 'https://drive.google.com/file/d/' + play.dataset.video + '/preview';
        iframe.allow = 'autoplay; fullscreen';
        iframe.title = 'Video ' + product.name;
        play.hidden = true;
        play.after(iframe);
      }
    };
    track.onkeydown = event => {
      if (event.target.tagName === 'VIDEO') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        show(current + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    };
    let idle;
    track.addEventListener('scroll', () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        if (!track.isConnected || !track.clientWidth) return;
        const index = Math.max(0,Math.min(count-1,Math.round(track.scrollLeft/track.clientWidth)));
        if (index !== current) mark(index);
      },80);
    },{passive:true});
    mark(0);
  }

  function updateAvailability() {
    const product = state.current;
    const history = $('#price-log');
    if (state.online && history && !history.dataset.init) {
      history.dataset.init = '1';
      history.hidden = false;
      history.ontoggle = async () => {
        if (!history.open) return;
        const list = history.querySelector('ol');
        try {
          const params = new URLSearchParams({ code:product.code });
          if (product.unitKey) params.set('unit',product.unitKey);
          const r = await fetch('api/showroom/history?' + params,{cache:'no-store',signal:AbortSignal.timeout(5000)});
          if (r.status === 409) {
            list.textContent = 'Mã này đã đổi cây. Hãy tải lại trang.';
            return;
          }
          if (!r.ok) throw Error();
          const {points} = await r.json();
          list.innerHTML = points.slice(-12).reverse().map(row => {
            const date = new Date(row.at).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
            return '<li>' + date + ' · ' + money(row.price) + '</li>';
          }).join('') || '<li>Chưa có lịch sử giá.</li>';
        } catch { list.textContent = 'Chưa tải được lịch sử giá.'; }
      };
    }
    const button = $('#reserve');
    if (!product || !button) return;
    const held = state.held.has(product.code);
    button.hidden = !state.online;
    button.dataset.act = held ? 'alert' : 'hold';
    button.textContent = held ? 'Báo khi có thể giữ lại' : 'Giữ cây 30 phút';
    const label = held ? 'Đang có người giữ' : 'Đang bán';
    $('#availability').textContent = state.statusStale
      ? (held ? 'Đã có người giữ · Chờ kiểm tra lại' : 'Chờ kiểm tra tình trạng giữ cây')
      : label;
    const retry = $('#check-stock');
    retry.hidden = !state.statusStale;
    retry.onclick = async () => {
      retry.disabled = true;
      try { await window.LC.refreshStatus(); }
      finally { retry.disabled = false; }
    };
  }

  function specifications(p, sold) {
    const unclear = window.LCCatalog.unclearBundle(p);
    const rows = facts(p).filter(([key]) => !(unclear && key === 'Loại'));
    const details = rows.filter(([,value])=>value)
      .map(([key,value])=>`<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('');
    const missing = rows.filter(([,value])=>!value).map(([key])=>key.toLowerCase());
    const list = details ? `<dl id="i-spec">${details}</dl>` : '';
    if (sold || (!unclear && !missing.length)) return list;
    const title = unclear ? 'Sản phẩm gồm những gì?' : 'Thông tin đang cập nhật';
    const description = unclear
      ? 'Hỏi Long để xác nhận giá này gồm riêng chuôi hay cả ngọn, cùng thông số ren và tình trạng thực tế.'
      : 'Bạn có thể hỏi Long về ' + missing.join(', ') + '.';
    return list + `<div class="pending-spec"><h3>${title}</h3><p>${esc(description)}</p>
      <button type="button" data-act="inquiry" data-code="${p.code}">Hỏi về #${p.code} ${icon('arrow')}</button></div>`;
  }

  function syncProductLayout() {
    const extra = $('#item .other-options');
    if (!extra) return;
    const mode = document.documentElement.dataset.appearance;
    const classic = mode === 'classic';
    const olive = mode === 'olive';
    const info = $('#item .item-info');
    const specs = info.querySelector('.spec');
    if (olive && !specs) {
      const group = document.createElement('details');
      group.className = 'spec';
      group.innerHTML = '<summary>Tình trạng & thông số</summary>';
      group.append(info.querySelector('.spec-content'));
      info.querySelector('.services').before(group);
    } else if (!olive && specs) {
      extra.after(specs.querySelector('.spec-content'));
      specs.remove();
    }
    const contacts = olive ? extra.querySelector('div') : info.querySelector('.ask');
    for (const link of info.querySelectorAll('#i-mess,#i-zalo')) contacts.append(link);
    const group = classic ? $('#item .services') : extra.querySelector('div');
    for (const button of document.querySelectorAll('#item .item-info [data-act=trade], #item .item-info [data-act=alert]')) {
      group.append(button);
    }
    const bag = $('#item .item-info [data-act=bag]');
    bag.classList.toggle('text-btn', classic);
    if (classic) $('#price-log').after(bag);
    else group.append(bag);
    extra.hidden = classic;
  }

  function renderProduct(p, sold) {
    const chat = esc($('.js-mess').href);
    const zalo = esc($('.js-zalo').href);
    const more = related(p,state.products,state.held);
    $('#item').innerHTML = `<div class="product-nav">
      <a href="#hang" id="back">${icon('left')} Kho cơ</a>
      <div class="actions">${sold ? '' : toggleIcon(p.code,'favorite',true) + toggleIcon(p.code,'compare',true)}
        <button class="icon" data-act="share" aria-label="Chia sẻ" title="Chia sẻ">${icon('share')}</button>
      </div></div>
      <div class="product-layout">
        <div class="photos">
          <div class="stage">
            <div id="track" tabindex="0" aria-label="Ảnh và video sản phẩm"></div>
            <button class="icon" id="gp" aria-label="Ảnh trước">${icon('left')}</button>
            <button class="icon" id="gn" aria-label="Ảnh sau">${icon('right')}</button>
            <span id="counter" aria-live="polite"></span>
          </div>
          <div id="thumbs" role="group" aria-label="Chọn ảnh"></div>
        </div>
        <div class="item-info">
          <div class="muted">#${p.code} · <span class="olive-only">${p.photos.length} ảnh · </span><span id="availability" aria-live="polite">${sold ? 'Đã bán' : 'Đang bán'}</span>
            ${window.LCCatalog.unclearBundle(p) ? '<small class="olive-only">Chưa rõ ngọn đi kèm</small>' : ''}</div>
          <h1 id="i-name">${esc(p.name)}</h1>
          ${sold ? '<p>Cây này đã có chủ. Long có thể tìm cây tương tự cho bạn.</p>' : `<div id="i-price">${money(price(p))}</div>`}
          <div class="ask">
            ${sold ? '' : `<button class="pill dark olive-only" data-act="inquiry" data-code="${p.code}">Hỏi Long về cây này</button>
            <button class="pill outline olive-only" data-act="nextProduct" ${state.products.length < 2 ? 'hidden' : ''}>Cây tiếp theo →</button>`}
            ${sold ? `<button class="pill dark" data-act="hunt" data-code="${p.code}">Tìm cây tương tự</button>` :
            `<a class="pill dark" id="i-mess" href="${chat}" target="_blank" rel="noopener">${icon('chat')} Messenger</a>
            <a class="pill outline" id="i-zalo" href="${zalo}" target="_blank" rel="noopener">Zalo</a>`}
          </div>
          ${sold ? '' : `<div class="services">
            <button data-act="visit">${icon('calendar')}Hẹn thử</button>
            <button id="reserve" data-act="hold" hidden>Giữ cây 30 phút</button>
            <button id="check-stock" hidden>Kiểm tra lại</button>
          </div>
          <details class="other-options">
            <summary>Thêm lựa chọn ${icon('chevron')}</summary>
            <div>
              ${state.site.layout?.buy === false ? '' : '<button data-act="trade">Đổi bù</button>'}
              ${p.displayPrice ? '<button data-act="alert">Báo giảm giá</button>' : ''}
              <button data-code="${p.code}" data-act="bag">Lưu vào túi cơ của tôi</button>
            </div>
          </details>`}
          <div class="spec-content">${specifications(p,sold)}</div>
          ${p.conditionNote ? `<p class="condition-note">${esc(p.conditionNote)}</p>` : ''}
          <div id="inspection"></div>
          ${sold ? '' : '<details id="price-log" hidden><summary>Lịch sử giá trên web</summary><ol>Đang tải…</ol></details>'}
          ${sold ? `<button class="text-btn" data-code="${p.code}" data-act="bag">Lưu vào túi cơ của tôi</button>` : ''}
        </div>
      </div>
      ${more.length ? `<section class="related"><div class="section-head"><h2>Gợi ý cùng xem</h2><a href="#hang">Xem kho cơ ${icon('arrow')}</a></div>
        <div class="grid">${more.map(other=>card(other)).join('')}</div></section>` : ''}`;
    syncProductLayout();
    gallery(p);
    const options = $('#item .other-options');
    if (options) options.ontoggle = () => {
      if (options.open && document.documentElement.dataset.appearance === 'olive') {
        options.scrollIntoView({block:'nearest'});
      }
    };
    updateAvailability();
    if (p.profile) {
      const container = $('#inspection');
      moduleAt('inspection').then(() => {
        if (container.isConnected) window.LCInspection.mount(container,p,{imageUrl,openPhoto:index=>lightbox(p,index)});
      }).catch(e => { container.textContent = e.message; });
    }
    const inquiry = `Chào Long, cho mình hỏi cây #${p.code} ${p.name}. ${productUrl(p.code)}`;
    for (const link of document.querySelectorAll('#i-mess,#i-zalo')) {
      link.addEventListener('click',async () => {
        try {
          await navigator.clipboard.writeText(inquiry);
          toast('Đã chép câu hỏi. Dán vào tin nhắn gửi Long nhé.');
        } catch { toast('Nhắn Long kèm mã #' + p.code); }
      });
    }
  }

  function encodePhoto(image, type) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image,0,0);
    return new Promise((resolve,reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(Error()),type,.92);
    });
  }

  function share() {
    const p = state.current;
    const url = productUrl(p.code);
    const description = [p.name + ' · #' + p.code,app.find(p.code) ? money(price(p)) : 'Đã bán',url].join('\n');
    const selected = Number($('#thumbs [aria-current=true]')?.dataset.slide);
    let index = p.photos[selected] ? selected : 0;
    open('Chia sẻ sản phẩm',`<div class="share-preview"><img alt="${esc(p.name)}"><div>
      <h3>${esc(p.name)}</h3><span>#${p.code}</span>
      ${p.photos.length > 1 ? `<div class="share-picker">
        <button class="icon" id="share-prev" aria-label="Ảnh trước">${icon('left')}</button>
        <output aria-live="polite"></output>
        <button class="icon" id="share-next" aria-label="Ảnh sau">${icon('right')}</button>
      </div>` : ''}</div></div>
      <div class="share-buttons">
        <button class="pill dark" id="copy-photo" disabled>Chép ảnh</button>
        <button class="pill outline" id="copy-url">Chép link</button>
      </div>
      <p class="muted share-tip" role="status"></p>
      <div class="menu-list">
        ${navigator.share ? `<button id="native"><span>Chia sẻ link qua ứng dụng</span> ${icon('share')}</button>` : ''}
        <button id="copy-text">Chép thông tin và link ${icon('chat')}</button>
        <a id="save-photo" download>Tải ảnh đang chọn ${icon('download')}</a>
        <a href="assets/og/${p.code}.jpg" download="LC-Cues-${p.code}.jpg">Tải thẻ sản phẩm ${icon('download')}</a>
      </div>`);
    const image = $('.share-preview img');
    const save = $('#save-photo');
    const copyPhoto = $('#copy-photo');
    const tip = $('.share-tip');
    const native = $('#native');
    const counter = $('.share-picker output');
    const linkOnly = {title:p.name + ' · LC Cues', url};
    let payload;
    function choose(delta) {
      index = (index + delta + p.photos.length) % p.photos.length;
      const photo = p.photos[index];
      if (counter) counter.textContent = (index+1) + ' / ' + p.photos.length;
      const source = imageUrl(photo.src || photo.thumb);
      save.href = source;
      save.download = 'LC-Cues-' + p.code + '-' + (index+1) + '.' + source.split('.').pop();
      copyPhoto.disabled = true;
      tip.textContent = 'Dán ảnh vào Messenger trước, rồi chép và dán link vào cùng tin nhắn.';
      payload = linkOnly;
      if (native) native.querySelector('span').textContent = 'Chia sẻ link qua ứng dụng';
      image.src = source;
    }
    image.onerror = () => {
      const fallback = imageUrl(p.photos[index].thumb);
      if (fallback && image.getAttribute('src') !== fallback) {
        image.src = save.href = fallback;
      } else {
        tip.textContent = 'Chưa tải được ảnh. Hãy chọn ảnh khác hoặc chép link.';
      }
    };
    image.onload = async () => {
      copyPhoto.disabled = false;
      if (!native || !navigator.canShare) return;
      // Chuẩn bị tệp trước khi chạm để iPhone vẫn nhận thao tác chia sẻ trực tiếp.
      const current = index;
      try {
        const blob = await encodePhoto(image,'image/jpeg');
        if (current !== index || !image.isConnected) return;
        const file = new File([blob],`LC-Cues-${p.code}-${index+1}.jpg`,{type:blob.type});
        const data = {...linkOnly,files:[file]};
        if (navigator.canShare(data)) {
          payload = data;
          native.querySelector('span').textContent = 'Chia sẻ ảnh và link';
        }
      } catch { /* Vẫn chia sẻ được link. */ }
    };
    if (counter) {
      $('#share-prev').onclick = () => choose(-1);
      $('#share-next').onclick = () => choose(1);
    }
    choose(0);
    copyPhoto.onclick = async () => {
      const current = index;
      try {
        if (!navigator.clipboard?.write || !window.ClipboardItem) throw Error();
        const item = new ClipboardItem({'image/png':encodePhoto(image,'image/png')});
        await navigator.clipboard.write([item]);
        if (current === index) tip.textContent = 'Đã chép ảnh. Dán vào Messenger trước khi chép link.';
      } catch {
        if (current === index) tip.textContent = 'Hãy tải ảnh đang chọn, đính kèm vào Messenger rồi chép link.';
      }
    };
    $('#copy-url').onclick = () => app.copy(url,'Đã chép link sản phẩm');
    $('#copy-text').onclick = () => app.copy(description,'Đã chép thông tin sản phẩm');
    if (native) native.onclick = async () => {
      try { await navigator.share(payload); }
      catch (e) { if (e.name !== 'AbortError') tip.textContent = 'Hãy chép ảnh và link để gửi riêng.'; }
    };
  }

  commands.share = share;
  Object.assign(app,{renderProduct,updateAvailability,syncProductLayout});
})();
