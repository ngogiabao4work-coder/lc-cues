'use strict';

document.getElementById('openPocket').addEventListener('click', openPocketTab);
document.getElementById('openPocketBook').addEventListener('click', openPocketTab);

async function openPocketTab(event) {
  const button = event.currentTarget;
  if (button.disabled) return;
  // Mở ngay trong thao tác bấm, trước khi đợi Radar chuẩn bị kho và mã một lần.
  const tab = window.open('about:blank', '_blank');
  if (!tab) {
    flash('Trình duyệt đang chặn tab mới. Cho phép cửa sổ bật lên của Radar rồi bấm LC Pocket lần nữa.', 7000, true);
    return;
  }
  tab.opener = null;
  const loading = tab.document;
  loading.title = 'LC Pocket';
  loading.documentElement.lang = 'vi';
  loading.body.style.cssText = 'margin:3rem;background:#f8f3e8;color:#114c44;font:16px system-ui';
  loading.body.textContent = 'Đang mở LC Pocket…';
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    const {entry} = await api('/api/pocket/open', 'POST', {book:button.id === 'openPocketBook'}, true);
    const match = typeof entry === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/#login\/[A-Za-z0-9_-]{32}$/.exec(entry);
    if (!match || Number(match[1]) > 65535) {
      throw new Error('Địa chỉ LC Pocket chưa hợp lệ. Hãy cập nhật Radar và thử lại.');
    }
    if (!tab.closed && tab.document === loading) tab.location.replace(entry);
  } catch (error) {
    if (!tab.closed && loading.defaultView === tab) tab.close();
    flash('Chưa mở được LC Pocket. ' + (error.message || 'Hãy kiểm tra Radar và thử lại.'), 7000, true);
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}
