'use strict';

window.StoryLibrary = (() => {
  const empty = () => ({ version: 0, tracks: [], activeId: null });

  function connect(name = 'lc-radar-story') {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        if (name === 'lc-radar-songs') {
          request.result.createObjectStore('songs', {keyPath:'id'});
          return;
        }
        request.result.createObjectStore('draft');
        request.result.createObjectStore('media');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }

  // Thư viện nhạc có vòng đời riêng. Gỡ một bài không ảnh hưởng đến tệp đã ghép trong nháp.
  async function songs(mode, action) {
    const db = await connect('lc-radar-songs');
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('songs', mode);
        const query = action(tx.objectStore('songs'));
        tx.oncomplete = () => resolve(query.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  // Phiên bản, thứ tự tin và tệp gốc phải cùng được ghi hoặc cùng được hoàn tác.
  async function transact(mode, action) {
    let db;
    try {
      db = await connect();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['draft', 'media'], mode);
        const draft = tx.objectStore('draft');
        const media = tx.objectStore('media');
        const request = draft.get('current');
        let result, failure;
        function abort(error) {
          failure = error;
          tx.abort();
        }
        request.onsuccess = () => {
          try {
            result = action(request.result || empty(), draft, media, abort);
          } catch (error) {
            abort(error);
          }
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(failure || tx.error);
      });
    } catch (error) {
      if (error?.http === 409) throw error;
      if (error?.name === 'QuotaExceededError') throw new Error('Trình duyệt hết chỗ lưu. Giảm số ảnh hoặc video rồi lưu lại.');
      throw new Error('Chưa đọc hoặc lưu được nháp. Kiểm tra quyền lưu dữ liệu của trình duyệt.');
    } finally {
      db?.close();
    }
  }

  function open() {
    return transact('readonly', (state, draft, media, abort) => {
      for (const track of state.tracks) {
        if (track.stock) continue;
        const request = media.get(track.id);
        request.onsuccess = () => {
          if (!(request.result instanceof File)) return abort(new Error('Thiếu tệp gốc.'));
          track.file = request.result;
        };
      }
      return state;
    });
  }

  async function save({ version, tracks, activeId }) {
    const files = new Map();
    const metadata = tracks.map(({ id, file, ...fields }) => {
      if (typeof id !== 'string' || !id || files.has(id) || (!fields.stock && !(file instanceof File))) {
        throw new Error('Kiểm tra lại tệp và mã từng tin trước khi lưu.');
      }
      files.set(id, file);
      return { id, ...fields };
    });
    if (files.size && !files.has(activeId)) throw new Error('Chọn một tin trước khi lưu.');
    const next = { version: version + 1, tracks: structuredClone(metadata), activeId: files.size ? activeId : null };
    return transact('readwrite', (state, draft, media) => {
      if (state.version !== version) {
        throw Object.assign(new Error('Nháp đã đổi ở cửa sổ khác. Tải lại để xem bản mới.'), { http: 409 });
      }
      // Mỗi lần nhập tệp có mã mới. Chỉnh chữ và cắt đoạn chỉ cần lưu thông số.
      const existing = new Set(state.tracks.map(track => track.id));
      for (const [id, file] of files) if (file && !existing.has(id)) media.add(file, id);
      for (const id of existing) if (!files.has(id)) media.delete(id);
      draft.put(next, 'current');
      return next.version;
    });
  }

  function firstFrame(video, url) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(false), 30000);
      function finish(ok) {
        clearTimeout(timer);
        video.onloadeddata = video.onerror = null;
        if (ok) resolve();
        else reject(new Error('Chưa đọc được khung hình đầu tiên.'));
      }
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.onloadeddata = () => finish(video.videoWidth && video.videoHeight);
      video.onerror = () => finish(false);
      video.src = url;
    });
  }

  async function decode(file) {
    if (!file?.size) throw new Error('Tệp trống. Chọn ảnh hoặc video khác.');
    const url = URL.createObjectURL(file);
    const video = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
    try {
      if (video) {
        const player = document.createElement('video');
        await firstFrame(player, url);
        return player;
      }
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } catch {
      URL.revokeObjectURL(url);
      throw new Error(video ? 'Chưa mở được video. Thử tệp MP4 dùng H.264 hoặc WebM.' :
        'Chưa mở được ảnh. Thử tệp JPEG, PNG hoặc WebP.');
    }
  }

  return {
    open, save, decode,
    listSongs:() => songs('readonly', store => store.getAll()),
    saveSong:song => songs('readwrite', store => store.put(song)),
    deleteSong:id => songs('readwrite', store => store.delete(id)),
  };
})();
