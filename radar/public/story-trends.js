'use strict';

function storyTrends(matchingControls) {
  const panel = document.querySelector('#trends');
  if (!panel) return;
  const source = 'https://tokchart.com/tiktok-trending-songs';
  const title = document.createElement('h3');
  title.textContent = 'Thịnh hành trên TikTok';
  const meta = document.createElement('div');
  const hint = document.createElement('p');
  hint.textContent = 'Để nghe và ghép tại đây, thêm tệp “Tên bài - Nghệ sĩ” vào thư viện.';
  const status = document.createElement('div');
  status.setAttribute('role','status');
  const list = document.createElement('ol');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Thử lại';
  retry.hidden = true;
  panel.append(title, meta, hint, list, status, retry);

  function external(url, text) {
    const link = document.createElement('a');
    link.href = url;
    link.textContent = text;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function showSource(date) {
    const day = date ? date.split('-').reverse().join('/') + ' · ' : '';
    meta.replaceChildren('Toàn cầu · ' + day, external(source,'Tokchart'));
  }

  function row({rank, title, artist}) {
    const entry = document.createElement('li');
    entry.value = rank;
    const number = document.createElement('span');
    number.textContent = rank;
    number.setAttribute('aria-hidden','true');
    const text = document.createElement('div');
    const song = document.createElement('strong');
    song.textContent = title;
    const creator = document.createElement('small');
    creator.textContent = artist;
    text.title = title + ' — ' + artist;
    text.append(song,creator);
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.title = 'Sao chép tên bài';
    copy.setAttribute('aria-label',copy.title + ' ' + title);
    copy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/></svg>';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(title);
        copy.classList.add('copied');
        copy.title = 'Đã sao chép';
        setTimeout(() => {
          copy.classList.remove('copied');
          copy.title = 'Sao chép tên bài';
        },1600);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(song);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = 'Tên bài đã được chọn. Bấm Ctrl+C để sao chép.';
      }
    };
    const find = external('https://www.tiktok.com/search?q=' + encodeURIComponent(title + ' ' + artist),'');
    find.title = 'Tìm trên TikTok';
    find.setAttribute('aria-label',find.title + ' ' + title);
    find.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>';
    entry.append(number,text,copy,find);
    const actions = matchingControls(title, artist);
    if (actions) entry.append(actions);
    return entry;
  }

  let chart = [];
  function refresh() {
    list.replaceChildren(...chart.map(row));
  }

  let loading = false;
  let refreshed = 0;
  async function load() {
    if (loading || Date.now() - refreshed < 6 * 60 * 60 * 1000) return;
    loading = true;
    retry.hidden = true;
    status.textContent = 'Đang lấy danh sách…';
    try {
      const response = await fetch('/api/post/story/trends', {cache:'no-store',signal:AbortSignal.timeout(11000)});
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!data.date || !data.songs.length) throw new Error();
      showSource(data.date);
      chart = data.songs;
      refresh();
      retry.hidden = !data.stale;
      status.textContent = data.stale ? 'Chưa cập nhật được. Đang dùng danh sách đã lưu.' : '';
      if (!data.stale) refreshed = Date.now();
    } catch {
      status.textContent = 'Chưa lấy được danh sách. Em có thể mở Tokchart hoặc thử lại.';
      retry.hidden = false;
    } finally {
      loading = false;
    }
  }

  showSource();
  retry.onclick = load;
  document.querySelector('#sound').addEventListener('click',load);
  return refresh;
}
