'use strict';

const StoryStorage = (() => {
  let version;
  let pending = null;
  let unconfirmed = null;
  let saving = false;
  let conflict = false;
  let lastTemplates;

  async function request(options) {
    const response = await fetch('/api/post/story', {
      cache: 'no-store', signal: AbortSignal.timeout(15000), ...options,
    }).catch(() => { throw new Error('Chưa kết nối được với Radar.'); });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw Object.assign(new Error(data?.error || 'Radar chưa xử lý được Story.'), { http: response.status });
    }
    if (!Number.isSafeInteger(data?.version)) throw new Error('Chưa đọc được phiên bản Story.');
    return data;
  }

  async function load() {
    const data = await request();
    version = data.version;
    lastTemplates = structuredClone(data.templates);
    return { draft: data.draft, templates: data.templates };
  }

  function save({ draft, templates }) {
    pending = structuredClone({ draft, templates });
    retry();
  }

  // Kết nối có thể rớt sau khi SQLite đã ghi. Chỉ nhận lần ghi đúng nội dung đã gửi.
  async function reconcile() {
    const state = await request();
    const stored = {draft:state.draft, templates:state.templates};
    if (state.version === version + 1 && JSON.stringify(stored) === JSON.stringify(unconfirmed)) {
      version = state.version;
      lastTemplates = state.templates;
      if (pending === unconfirmed) pending = null;
    }
    unconfirmed = null;
  }

  async function retry() {
    if (saving || !pending || conflict) return;
    saving = true;
    StoryStorage.onStatus?.('saving', 'Đang lưu…');
    try {
      if (unconfirmed) await reconcile();
      // Mỗi lần chỉ gửi một bản. Giữ lại lần sửa mới nhất nếu người dùng tiếp tục chỉnh.
      while (pending) {
        const snapshot = pending;
        unconfirmed = snapshot;
        const result = await request({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ version, ...snapshot }),
        });
        version = result.version;
        lastTemplates = snapshot.templates;
        unconfirmed = null;
        if (pending === snapshot) pending = null;
      }
    } catch (error) {
      saving = false;
      conflict = error.http === 409;
      StoryStorage.onStatus?.(conflict ? 'conflict' : 'error', error.message, lastTemplates);
      return;
    }
    saving = false;
    StoryStorage.onStatus?.('saved', 'Đã lưu');
  }

  window.addEventListener('beforeunload', event => {
    if (!pending) return;
    event.preventDefault();
    event.returnValue = true;
  });

  return { load, save, retry, get conflict() { return conflict; }, get saving() { return saving; }, onStatus: null };
})();
