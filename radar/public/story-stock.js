'use strict';

// Danh sách chỉ chứa các trường công khai của Story. Nháp lưu tham chiếu, không chép ảnh Kho.
const StoryStock = (() => {
  const $ = selector => document.querySelector(selector);
  const dialog = $('#stockDialog');
  const grid = $('#stockGrid');
  const search = $('#stockSearch');
  const message = $('#stockMessage');
  const refresh = $('#stockRefresh');
  let products = [], request, choose;

  async function catalog(signal) {
    const timeout = AbortSignal.timeout(45000);
    const response = await fetch('/api/post/story/catalog', {
      cache:'no-store', signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
    }).catch(() => { throw new Error('Chưa kết nối được với Kho. Bấm đọc lại để thử lại.'); });
    if (!response.ok) throw new Error('Chưa đọc được Kho. Kiểm tra phiên bản Radar rồi thử lại.');
    return response.json();
  }

  async function verify(item, signal) {
    const result = await catalog(signal);
    const current = result.products.find(p => p.id === item.id);
    if (!current) throw new Error('Món này chưa dùng được. Mở “Chọn từ Kho” để kiểm tra.');
    if (current.price !== item.price || current.code !== item.code || current.name !== item.name ||
        JSON.stringify(current.photos) !== JSON.stringify(item.photos)) {
      throw new Error('Thông tin hoặc ảnh đã đổi. Chọn lại món từ Kho để xem bản mới.');
    }
  }

  function remapPhotos(doc, previous, current) {
    // URL ảnh chứa dấu nhận dạng nội dung, thứ tự trên web có thể đổi.
    let photos = doc.photos.map(photo => {
      const index = current.indexOf(previous[photo.index]);
      return index < 0 ? StoryModel.photo(current.length) : {...photo, index};
    });
    let layout = doc.layout;
    if (photos.length > current.length) {
      layout = 'clean';
      photos = [photos.find(photo => photo.index < current.length) || StoryModel.photo(0)];
    }
    // apply lấp ô ảnh bị mất bằng một góc còn trống.
    return StoryModel.apply({...doc, layout, photos}, current.length);
  }

  function normalized(text) {
    return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
  }

  function filter() {
    const words = normalized(search.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const button of grid.children) {
      button.hidden = !words.every(word => /^#\d+$/.test(word)
        ? Number(button.dataset.code) === Number(word.slice(1)) : button.dataset.search.includes(word));
      if (!button.hidden) count++;
    }
    if (products.length) message.textContent = count
      ? count + ' sản phẩm · Chọn một món để chỉnh ảnh'
      : 'Không tìm thấy món này. Thử tên khác hoặc xóa mã tìm kiếm.';
    grid.scrollTop = 0;
  }

  function busy(state) {
    grid.inert = state;
    search.disabled = refresh.disabled = state;
    dialog.setAttribute('aria-busy',String(state));
  }

  async function load(item) {
    const {signal} = request;
    busy(true);
    message.textContent = 'Đang mở ảnh #' + item.code + '…';
    try {
      const images = await Promise.all(item.photos.map(async url => {
        const image = new Image();
        image.src = url;
        await image.decode().catch(() => { throw new Error('Ảnh đã đổi hoặc chưa tải được. Bấm đọc lại Kho.'); });
        return image;
      }));
      await verify(item,signal);
      if (signal.aborted) return;
      choose(item,images);
      dialog.close();
    } catch (error) {
      if (!signal.aborted) message.textContent = error.message;
    } finally {
      if (!signal.aborted) busy(false);
    }
  }

  function card(item) {
    const button = document.createElement('button');
    button.dataset.code = item.code;
    button.dataset.search = normalized(item.code + ' ' + item.name);
    const image = new Image();
    image.loading = 'lazy';
    image.alt = '';
    image.onerror = () => { image.hidden = true; };
    image.src = item.photos[0];
    const label = document.createElement('strong');
    label.textContent = item.name;
    const price = document.createElement('b');
    price.textContent = item.price.toLocaleString('vi-VN') + ' đ';
    const info = document.createElement('span');
    info.textContent = '#' + item.code + ' · ' + item.photos.length + ' ảnh';
    button.append(image,info,label,price);
    button.onclick = () => load(item);
    return button;
  }

  async function open(target) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    const issues = $('#stockIssues');
    issues.hidden = true;
    products = [];
    grid.replaceChildren();
    search.value = '';
    message.textContent = 'Đang kiểm tra ảnh và giá trong Kho…';
    if (!dialog.open) dialog.showModal();
    busy(true);
    try {
      const data = await catalog(signal);
      if (signal.aborted) return;
      products = data.products;
      issues.hidden = !products.length || !data.issues.length;
      issues.querySelector('p').textContent = data.issues.join(' ');
      if (target) {
        const matches = products.filter(p => target.id ? p.id === target.id : p.code === target.code);
        if (matches.length === 1) {
          await load(matches[0]);
          if (!dialog.open || signal.aborted) return;
        } else {
          message.textContent = 'Chưa mở được #' + target.code + '. Kiểm tra giá, tình trạng bán và ảnh công khai.';
        }
      }
      grid.replaceChildren(...products.map(card));
      busy(false);
      if (!target) filter();
      if (!products.length) message.textContent = data.issues.join(' ') || 'Kho chưa có sản phẩm đủ điều kiện.';
      if (matchMedia('(pointer:fine)').matches) search.focus();
    } catch (error) {
      if (signal.aborted) return;
      busy(false);
      message.textContent = error.message;
    }
  }

  function init(onChoose) {
    choose = onChoose;
    dialog.onclose = () => {
      if (dialog.open) return;
      request.abort();
      grid.replaceChildren();
      products = [];
    };
    $('#pickStock').onclick = () => open();
    refresh.onclick = () => open();
    search.oninput = filter;
  }

  return {init, open, verify, remapPhotos};
})();
