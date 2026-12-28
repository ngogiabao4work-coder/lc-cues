'use strict';

function storyMedia({draft, activate, update, commit, toast, render, onStatus, playMusic, pauseMusic, stopPreview, release}) {
  const $ = selector => document.querySelector(selector);
  const sources = new Map();
  const project = {version:0, tracks:[], activeId:null};
  let pending = false, saving = false, conflict = false;
  let video, recording, animation, loading;
  const track = () => project.tracks.find(t => t.id === draft().productId);
  const seek = $('#seek');
  const clip = $('#clip');
  const time = n => Number(n.toFixed(2));
  const active = id => sources.get(id);

  async function persist() {
    pending = true;
    if (saving || conflict) return;
    saving = true;
    onStatus('Đang lưu…');
    try {
      while (pending) {
        pending = false;
        project.version = await StoryLibrary.save(project);
      }
      onStatus('Đã lưu trên máy');
    } catch (error) {
      pending = true;
      conflict = error.http === 409;
      onStatus('Chưa lưu', 'Tệp trên máy · ' + error.message, conflict ? null : persist);
    } finally {
      saving = false;
    }
  }

  function save() {
    const item = track();
    if (!item) return;
    const { productId, ...values } = draft();
    if (!values.invalidPrice) delete item.invalidPrice;
    if (!values.music) {
      delete item.music;
      delete item.musicFile;
    }
    Object.assign(item, structuredClone(values));
    persist();
  }

  function thumbnail(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const w = source.videoWidth || source.naturalWidth;
    const h = source.videoHeight || source.naturalHeight;
    const factor = Math.max(width/w, height/h);
    canvas.getContext('2d').drawImage(source, (width-w*factor)/2, (height-h*factor)/2, w*factor, h*factor);
    return canvas;
  }

  async function filmstrip(source) {
    const frames = $('#frames');
    frames.replaceChildren();
    const copy = source.cloneNode();
    copy.muted = true;
    copy.preload = 'auto';
    const key = loading = {};
    try {
      for (let i = 0; i < 9; i++) {
        if (loading !== key) return;
        await new Promise((resolve,reject) => {
          const timer = setTimeout(reject,4000);
          copy.onseeked = () => { clearTimeout(timer); resolve(); };
          copy.onerror = reject;
          copy.currentTime = source.duration * (i + .5) / 9;
        });
        if (loading === key) frames.append(thumbnail(copy,84,86));
      }
    } catch {
      // Trình duyệt vẫn có thể phát tệp dù không đọc được từng khung nhỏ.
    } finally {
      copy.removeAttribute('src');
      copy.load();
    }
  }

  function paintTime() {
    if (!video || recording) return;
    const {start,end} = draft();
    seek.value = video.currentTime;
    $('#position').textContent = video.currentTime.toFixed(1) + ' / ' + end.toFixed(1) + 's';
    if (video.currentTime >= end && !video.paused) video.pause();
    if (!video.paused && video.currentTime < start) video.currentTime = start;
    render($('#art'));
  }

  function tick() {
    paintTime();
    if (video && !video.paused && !recording) animation = requestAnimationFrame(tick);
  }

  function connect(source) {
    cancelAnimationFrame(animation);
    loading = null;
    if (video) {
      video.onplay = video.onpause = video.onseeked = null;
      video.pause();
    }
    video = source instanceof HTMLVideoElement ? source : null;
    clip.hidden = !video;
    document.body.classList.toggle('has-video', !!video);
    $('#export span').textContent = video ? 'Xuất MP4' : 'Tải ảnh';
    if (!video) return;
    $('#playClip').textContent = '▶';
    $('#playClip').ariaLabel = 'Phát video';
    for (const input of clip.querySelectorAll('input')) input.max = video.duration;
    video.onended = () => { if (!recording) pauseMusic(); };
    video.onplay = () => {
      if (recording) return;
      $('#playClip').textContent = 'Ⅱ';
      $('#playClip').ariaLabel = 'Tạm dừng';
      cancelAnimationFrame(animation);
      tick();
    };
    video.onpause = () => {
      if (!recording && video.paused) pauseMusic();
      $('#playClip').textContent = '▶';
      $('#playClip').ariaLabel = 'Phát video';
      cancelAnimationFrame(animation);
    };
    video.onseeked = paintTime;
    video.currentTime = draft().start;
    filmstrip(video);
  }

  function sync() {
    if (recording) return;
    const item = track();
    const current = active(item?.id);
    if ((current instanceof HTMLVideoElement ? current : null) !== video) connect(current);
    for (const button of document.querySelectorAll('[data-track]')) {
      button.setAttribute('aria-pressed', button.dataset.track === item?.id);
    }
    if (!video) return;
    const { start, end, muted } = draft();
    video.muted = muted;
    $('#audioClip').textContent = muted ? 'Bật tiếng' : 'Tắt tiếng';
    $('#leftCut').value = start;
    $('#rightCut').value = end;
    $('#inPoint').value = time(start);
    $('#outPoint').value = time(end);
    $('.cut').style.setProperty('--from', start / video.duration * 100 + '%');
    $('.cut').style.setProperty('--to', end / video.duration * 100 + '%');
    if (video.currentTime < start || video.currentTime > end) video.currentTime = start;
    seek.value = video.currentTime;
    $('#position').textContent = video.currentTime.toFixed(1) + ' / ' + end.toFixed(1) + 's';
  }

  function select(item, photos) {
    if (draft().productId !== item.id && (track() || !active(draft().productId))) commit();
    const {file,id,musicFile,...data} = item;
    project.activeId = id;
    activate({productId:id, ...structuredClone(data)}, photos || [active(id)]);
    showFiles(false);
  }

  function selectStock(stock, photos) {
    let item = project.tracks.find(entry => entry.stock?.id === stock.id);
    const changed = !item || JSON.stringify(item.stock) !== JSON.stringify(stock);
    if (!item) {
      const doc = StoryModel.create('price', photos.length);
      doc.photos[0].index = 0;
      item = {id:crypto.randomUUID(), doc, stock};
      project.tracks.unshift(item);
    } else if (changed) {
      item.doc = StoryStock.remapPhotos(item.doc, item.stock.photos, stock.photos);
      item.stock = stock;
      toast('Kho đã thay đổi. Kiểm tra lại ảnh và giá trên tin.');
    }
    const shouldSave = changed || project.activeId !== item.id;
    list();
    select(item, photos);
    if (shouldSave) persist();
  }

  function list() {
    $('#tracks').replaceChildren();
    $('#localFiles').hidden = !project.tracks.length;
    for (const item of project.tracks) {
      const row = document.createElement('div');
      const open = document.createElement('button');
      const remove = document.createElement('button');
      const source = active(item.id);
      open.dataset.track = item.id;
      const name = item.stock ? '#' + item.stock.code + ' · ' + item.stock.name : item.file.name;
      open.title = name;
      if (item.stock) open.className = 'stockItem';
      const label = document.createElement('span');
      label.textContent = name;
      if (source) open.append(thumbnail(source,92,108));
      open.append(label);
      if (item.end) open.append('▶');
      open.disabled = !source && !item.stock;
      open.onclick = () => {
        if (item === track()) return showFiles(false);
        if (item.stock) return StoryStock.open(item.stock);
        select(item);
        persist();
      };
      remove.textContent = '×';
      remove.ariaLabel = 'Bỏ ' + name + ' khỏi thư viện';
      remove.onclick = () => {
        if (!confirm('Bỏ bản nháp “' + name + '” khỏi thư viện trên máy?')) return;
        project.tracks = project.tracks.filter(t => t !== item);
        if (project.activeId === item.id) {
          const next = project.tracks.find(t => active(t.id));
          project.activeId = next?.id || project.tracks[0]?.id || null;
          if (track() || draft().productId === item.id) {
            if (next) select(next);
            else activate(null);
          }
        }
        if (source) URL.revokeObjectURL(source.src);
        release(item.id);
        sources.delete(item.id);
        list();
        update();
        persist();
      };
      row.append(open,remove);
      $('#tracks').append(row);
    }
  }

  async function decode(file) {
    const source = await StoryLibrary.decode(file);
    if (source instanceof HTMLVideoElement && (!Number.isFinite(source.duration) || source.duration <= 0)) {
      URL.revokeObjectURL(source.src);
      throw new Error('Chưa đọc được thời lượng. Chọn MP4 có thời lượng xác định.');
    }
    return source;
  }

  async function add(files) {
    if (!files.length || recording || $('#import').disabled) return;
    $('#import').disabled = true;
    const added = [];
    try {
      for (const file of files) {
        try {
          const source = await decode(file);
          const id = crypto.randomUUID();
          const doc = StoryModel.create('clean', 1);
          if ((source.videoWidth || source.naturalWidth) > (source.videoHeight || source.naturalHeight)) {
            doc.photos[0].fit = 'contain';
            doc.blur = true;
          }
          sources.set(id,source);
          added.push({id,file,doc,title:'',price:0,code:'',start:0,end:source.duration || 0,muted:false});
        } catch (error) { toast(error.message); }
      }
      if (!added.length) return;
      project.tracks.unshift(...added);
      list();
      select(added[0]);
      persist();
    } finally { $('#import').disabled = false; }
  }

  async function copySample() {
    const original = draft();
    const {productId, doc} = original;
    const item = StoryProducts.find(p => p.id === productId);
    const copy = structuredClone(doc);
    // Giữ riêng chữ và logo để tiếp tục chỉnh cả sau khi thêm nhạc.
    const background = document.createElement('canvas');
    const plain = structuredClone(doc);
    for (const key of ['name','price','code','custom','logo']) plain[key].visible = false;
    render(background,plain);
    const blob = await new Promise(resolve => background.toBlob(resolve,'image/png'));
    if (!blob || draft().productId !== productId) throw new Error('Không lấy được ảnh mẫu.');
    const file = new File([blob],item.name + '.png',{type:blob.type});
    const source = await decode(file);
    if (original !== draft() || productId !== draft().productId) {
      URL.revokeObjectURL(source.src);
      throw new Error('Đã chuyển sang tin khác.');
    }
    const id = crypto.randomUUID();
    const clean = StoryModel.create('clean',1);
    for (const key of ['name','price','code','custom','logo']) clean[key] = copy[key];
    const created = {id,file,doc:clean,title:item.name,price:item.price,code:item.code,start:0,end:0,muted:false};
    sources.set(id,source);
    project.tracks.unshift(created);
    list();
    select(created);
  }

  async function exportVideo(music) {
    const dialog = $('#encoding');
    const controller = new AbortController();
    dialog.oncancel = dialog.querySelector('button').onclick = () => controller.abort();
    video?.pause();
    recording = true;
    dialog.showModal();
    try {
      const {start,end,muted} = draft();
      return await StoryVideo.export({ video, start, end, muted, music, draw:render, signal:controller.signal,
        onProgress:progress => { dialog.querySelector('progress').value = progress; } });
    } finally {
      recording = false;
      dialog.close();
      paintTime();
    }
  }

  function showFiles(open) {
    document.body.classList.toggle('files-open',open);
    $('#files').setAttribute('aria-expanded',open);
  }

  async function init() {
    StoryStock.init(selectStock);
    $('#files').onclick = () => showFiles(!document.body.classList.contains('files-open'));
    $('#closeFiles').onclick = () => showFiles(false);
    $('#import').onclick = () => $('#mediaFiles').click();
    $('#mediaFiles').onchange = e => {
      const files = Array.from(e.target.files);
      e.target.value = '';
      add(files);
    };
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => {
      e.preventDefault();
      if (!$('dialog[open]')) add(Array.from(e.dataTransfer.files));
    });
    window.addEventListener('beforeunload', e => {
      if (saving || pending || recording) { e.preventDefault(); e.returnValue = true; }
    });
    $('#playClip').onclick = () => {
      stopPreview();
      if (!video.paused) return video.pause();
      if (draft().music) return playMusic();
      if (video.currentTime >= draft().end - .02) video.currentTime = draft().start;
      video.play().catch(() => toast('Chưa phát được video.'));
    };
    $('#audioClip').onclick = () => {
      const data = draft();
      data.muted = !data.muted;
      if (!data.muted && data.music && !data.music.original) data.music.original = .25;
      commit();
    };
    seek.oninput = () => {
      pauseMusic();
      video.pause();
      video.currentTime = Math.max(draft().start, Math.min(+seek.value, draft().end));
    };
    for (const id of ['leftCut','rightCut','inPoint','outPoint']) {
      const input = $('#' + id);
      function change() {
        pauseMusic();
        video.pause();
        const data = draft();
        const gap = Math.min(video.duration, .1);
        if (id === 'leftCut' || id === 'inPoint') {
          data.start = Math.max(0, Math.min(+input.value, data.end-gap));
          video.currentTime = data.start;
        } else {
          data.end = Math.min(video.duration, Math.max(+input.value, data.start+gap));
          video.currentTime = data.end;
        }
        sync();
      }
      if (input.type === 'range') input.oninput = change;
      input.onchange = () => { change(); commit(); };
    }
    try {
      Object.assign(project,await StoryLibrary.open());
      for (const item of project.tracks) {
        if (!item.musicFile) delete item.music;
        if (item.stock) continue;
        try { sources.set(item.id, await decode(item.file)); }
        catch (error) { toast(error.message); }
      }
      list();
      const item = project.tracks.find(t => t.id === project.activeId);
      const url = new URL(location.href);
      const code = url.searchParams.get('stock');
      if (code && /^\d{3,9}$/.test(code)) {
        url.searchParams.delete('stock');
        StoryStock.open({code});
        document.querySelector('#stockDialog').addEventListener('close', () => {
          history.replaceState(history.state,'',url);
        }, {once:true});
      } else if (item && localStorage.getItem('story_source') === 'local') {
        if (item.stock) StoryStock.open(item.stock);
        else if (active(item.id)) select(item);
      }
    } catch (error) { toast(error.message); }
  }

  return {init, save, sync, exportVideo, copySample, track, active,
    get video() { return video; }, get saving() { return saving; }};
}
