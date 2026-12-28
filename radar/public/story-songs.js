'use strict';

function storySongs({read, attach, stop, toast, media}) {
  const $ = selector => document.querySelector(selector);
  const panel = $('#musicPanel');
  const picker = $('#pickMusic');
  const search = $('#songSearch');
  const status = $('#songStatus');
  const list = $('#songList');
  const audio = $('#songPreview');
  const starters = [
    {id:'pha-bang', title:'Phá băng', style:'Funk sôi động', duration:16},
    {id:'nhung-xanh', title:'Nhung xanh', style:'Chill nhẹ', duration:16},
  ];
  let library = [], preview, selected, revision = 0;
  const refreshTrends = storyTrends(matchingControls);

  function normalize(text) {
    return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }

  function matchingControls(title, artist) {
    const name = normalize(title);
    const by = normalize(artist);
    if (!name || !by) return;
    // Phân biệt “A B - C” với “A - B C”, kể cả khi tên bài đã có dấu gạch ngang.
    const matches = library.filter(song => {
      for (const separator of song.title.matchAll(/[-–—]/g)) {
        const left = normalize(song.title.slice(0,separator.index));
        const right = normalize(song.title.slice(separator.index + 1));
        if ((left === name && right === by) || (left === by && right === name)) return true;
      }
      return false;
    });
    if (matches.length !== 1) return;
    return controls(matches[0], true);
  }

  async function getFile(song) {
    if (song.file) return song.file;
    if (!starters.includes(song)) throw new Error();
    const response = await fetch('/story-audio/' + song.id + '.mp3');
    if (!response.ok) throw new Error();
    song.file = new File([await response.blob()],song.title + '.mp3',{type:'audio/mpeg',lastModified:0});
    return song.file;
  }

  function stopPreview() {
    if (!preview) return;
    preview.button.setAttribute('aria-pressed','false');
    preview.button.title = 'Nghe thử';
    preview = null;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src');
    audio.load();
  }

  async function audition(song, button) {
    if (picker.disabled) return;
    if (preview?.button === button) return stopPreview();
    stop();
    media.video?.pause();
    const request = {button};
    preview = request;
    button.setAttribute('aria-pressed','true');
    button.title = 'Dừng nghe';
    try {
      const file = await getFile(song);
      if (preview !== request) return;
      audio.src = URL.createObjectURL(file);
      audio.volume = .75;
      await audio.play();
    } catch {
      if (preview !== request) return;
      stopPreview();
      toast('Chưa phát được bài này. Thử lại hoặc chọn bài khác.');
    }
  }

  function controls(song, match = false) {
    const row = document.createElement('div');
    row.className = 'songRow';
    const play = document.createElement('button');
    play.className = 'songPlay';
    play.title = 'Nghe thử';
    play.setAttribute('aria-label','Nghe thử ' + song.title);
    play.setAttribute('aria-pressed','false');
    play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3 21 12 6 21Z"/><rect x="5" y="4" width="14" height="16" rx="2"/></svg>';
    play.onclick = () => audition(song,play);
    const details = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = match ? 'Từ thư viện' : song.title;
    name.title = song.title;
    const label = document.createElement('small');
    label.textContent = (song.style || 'Trên máy') + ' · ' + Math.ceil(song.duration) + 's';
    details.append(name,label);
    const use = document.createElement('button');
    use.className = 'useSong';
    use.textContent = selected === song ? 'Đang dùng' : 'Dùng';
    use.disabled = selected === song;
    use.setAttribute('aria-label',use.textContent + ' ' + song.title);
    use.onclick = () => busy(() => attach(() => getFile(song)));
    row.append(play,details,use);
    if (!match && !song.style) {
      const remove = document.createElement('button');
      remove.className = 'icon forgetSong';
      remove.title = 'Xóa khỏi thư viện';
      remove.setAttribute('aria-label',remove.title + ' ' + song.title);
      remove.textContent = '×';
      remove.onclick = () => busy(async () => {
        if (!confirm('Xóa “' + song.title + '” khỏi thư viện? Các tin đã ghép vẫn giữ nhạc.')) return;
        await StoryLibrary.deleteSong(song.id);
        await reload();
      });
      row.append(remove);
    }
    return row;
  }

  function render() {
    stopPreview();
    search.hidden = library.length < 3;
    if (search.hidden) search.value = '';
    const query = normalize(search.value);
    const songs = [...library,...starters].filter(song => normalize(song.title).includes(query));
    list.replaceChildren(...songs.map(song => controls(song)));
    if (!songs.length) list.textContent = 'Chưa tìm thấy bài này.';
  }

  function sync(force = false) {
    const file = media.track()?.musicFile;
    const song = file && [...library,...starters].find(item => {
      if (item.style) return file.lastModified === 0 && file.name === item.title + '.mp3';
      return item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified;
    });
    $('#keepSong').hidden = !file || !!song;
    if (!force && selected === song) return;
    selected = song;
    render();
    refreshTrends();
  }

  async function reload() {
    const request = ++revision;
    const saved = await StoryLibrary.listSongs();
    if (request !== revision) return;
    saved.sort((a,b) => b.added - a.added);
    if (saved.length === library.length &&
        saved.every((song,i) => song.id === library[i].id && song.added === library[i].added)) return;
    library = saved;
    sync(true);
  }

  async function busy(action) {
    if (picker.disabled) return;
    picker.disabled = true;
    panel.setAttribute('aria-busy','true');
    status.textContent = '';
    $('#removeMusic').disabled = true;
    try {
      await action();
    } catch {
      toast('Chưa xử lý được nhạc. Kiểm tra tệp và dung lượng lưu trên máy.');
    } finally {
      picker.disabled = false;
      $('#removeMusic').disabled = false;
      panel.removeAttribute('aria-busy');
    }
  }

  async function remember(file, duration) {
    const digest = await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    const id = btoa(String.fromCharCode(...new Uint8Array(digest)));
    const title = file.name.replace(/\.[^.]+$/, '');
    await StoryLibrary.saveSong({id,title,file,duration,added:Date.now()});
  }

  function add(files) {
    if (!files.length) return;
    busy(async () => {
      stopPreview();
      search.value = '';
      let skipped = 0;
      try {
        for (const [index,file] of files.entries()) {
          status.textContent = 'Đang đọc ' + (index + 1) + '/' + files.length + '…';
          if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|ogg|aac)$/i.test(file.name)) {
            skipped++;
            continue;
          }
          let duration;
          try {
            duration = files.length === 1 ? await attach(() => file) : (await read(file)).duration;
          } catch {
            skipped++;
            continue;
          }
          if (duration) await remember(file,duration);
        }
      } finally {
        status.textContent = '';
        await reload();
      }
      if (skipped) toast('Không đọc được ' + skipped + ' tệp. Thử MP3, WAV hoặc M4A.');
      else if (files.length > 1) status.textContent = 'Đã lưu trên máy. Chọn bài để ghép.';
    });
  }

  audio.onended = stopPreview;
  audio.onerror = () => {
    if (!preview) return;
    stopPreview();
    toast('Chưa phát được bài này. Thử lại hoặc chọn bài khác.');
  };
  search.oninput = render;
  picker.onclick = () => $('#musicFile').click();
  $('#musicFile').onchange = event => {
    add(Array.from(event.target.files));
    event.target.value = '';
  };
  $('#keepSong').onclick = () => busy(async () => {
    const file = media.track().musicFile;
    await remember(file,(await read(file)).duration);
    await reload();
  });
  panel.addEventListener('drop', event => {
    const files = Array.from(event.dataTransfer.files);
    if (!files.some(file => file.type.startsWith('audio/'))) return;
    event.preventDefault();
    event.stopPropagation();
    add(files);
  });
  render();
  $('#sound').addEventListener('click',() => reload().catch(() => {
    status.textContent = 'Chưa mở được nhạc đã lưu trên máy.';
  }));
  return {sync,stopPreview};
}
