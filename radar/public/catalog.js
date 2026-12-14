'use strict';

window.CatalogUI = (() => {
  const el = id => document.getElementById(id);
  const time = value => new Date(value).toLocaleString('vi-VN');
  let version = -1, requestId = 0, warningAt = 0;

  function load(settings) {
    for (const key of ['catalogOn', 'catalogDb', 'catalogSite']) el('s_' + key).value = settings[key];
    el('catalogOpen').href = 'https://' + settings.catalogSite + '.web.app/';
    el('catalogNotion').href = 'https://www.notion.so/' + settings.catalogDb;
  }

  function render(box, state) {
    const expanded = box.querySelector('details')?.open;
    const line = document.createElement('div');
    const last = state.lastDeploy ? 'Đã đăng lên ' + state.lastSite + '.web.app lúc ' + time(state.lastDeploy) : 'Chưa đăng web';
    const activity = state.running ? 'Đang cập nhật…' : state.result === 'unchanged' ? 'Nội dung không đổi' : '';
    const next = state.nextAt ? (state.lastError ? 'Thử lại lúc ' : 'Lượt tiếp theo lúc ') + time(state.nextAt) : '';
    const checked = state.lastCheck ? 'Kiểm tra thành công lúc ' + time(state.lastCheck) : '';
    line.textContent = ['Catalog', last, checked, activity, next].filter(Boolean).join(' · ');
    box.replaceChildren(line);
    if (state.overdue) {
      const warning = document.createElement('div');
      warning.className = 'warnline';
      warning.setAttribute('role', 'alert');
      warning.textContent = 'Catalog có thay đổi chờ đăng từ 24 giờ trở lên. Kiểm tra lỗi hoặc bấm Cập nhật web ngay.';
      box.append(warning);
    }
    if (state.lastError && !state.running) {
      const warning = document.createElement('div');
      warning.className = 'warnline';
      warning.textContent = state.lastError;
      box.append(warning);
    }
    if (!state.skipped.length) return;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = state.skipped.length + ' mục bị bỏ qua hoặc thiếu ảnh';
    details.open = !!expanded;
    const list = document.createElement('ul');
    list.style.cssText = 'max-height:15rem;overflow:auto;padding-left:1.3em';
    for (const item of state.skipped) {
      const entry = document.createElement('li');
      entry.textContent = item.name + ' — ' + item.reason;
      list.append(entry);
    }
    details.append(summary, list);
    box.append(details);
  }

  function show(state) {
    version = state.version;
    warningAt = state.overdue ? 0 : state.warningAt;
    const box = el('pc_catalog');
    box.hidden = !state.enabled && !state.running && !state.lastDeploy && !state.lastError && !state.lastRun &&
      !state.lastCheck && !state.overdue;
    if (!box.hidden) render(box, state);
    render(el('catalogStatus'), state);
    el('catalogRun').disabled = state.running;
  }

  async function refresh(current) {
    if (version === current && (!warningAt || Date.now() < warningAt)) return;
    const id = ++requestId;
    const state = await api('/api/catalog/status', 'GET', null, true).catch(() => null);
    if (state && requestId === id) show(state);
  }

  async function save() {
    const settings = await api('/api/settings', 'POST', {
      catalogOn: el('s_catalogOn').value === 'true',
      catalogDb: el('s_catalogDb').value.trim(),
      catalogSite: el('s_catalogSite').value.trim(),
    });
    load(settings);
  }

  el('catalogSave').onclick = ButtonUI.action(async () => {
    await save();
    await refresh();
    flash('Đã lưu Catalog');
  });
  el('catalogRun').onclick = ButtonUI.action(async () => {
    await save();
    const state = await api('/api/catalog/run', 'POST', {});
    requestId++;
    show(state);
  });
  return { load, refresh };
})();
