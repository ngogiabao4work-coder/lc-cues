'use strict';
const $ = id => document.getElementById(id), note = text => { $('note').textContent = text; };
const ask = async (what, more) => { const r = await chrome.runtime.sendMessage({ do: what, ...more }); if (r.error) throw new Error(r.error); return r.value; };
(async () => {
  const { acc = '' } = await chrome.storage.local.get('acc');
  try {
    const { accs } = await ask('accs');
    for (const a of accs) $('acc').add(new Option(a.name, a.id, false, a.id === acc));
    note(!acc ? 'Chọn nick trước.' : accs.some(a => a.id === acc) ? 'Đã nối với Radar.' : 'Nick đã chọn không còn trong Radar. Chọn lại.');
  } catch (e) { note(e.message); }
})();
$('acc').onchange = async () => {
  const { acc: old } = await chrome.storage.local.get('acc');
  await chrome.storage.local.set({ acc: $('acc').value });
  if (old && old !== $('acc').value) await ask('stop', { acc: old }).catch(() => {});
  note($('acc').value ? 'Đã lưu.' : 'Đã ngừng đọc trình duyệt này.');
};
$('open').onclick = async () => {
  if (!$('acc').value) return note('Chọn nick trước.');
  $('open').disabled = true;   // bấm đúp không mở bốn tab
  const tabs = await chrome.tabs.query({ url: ['https://www.facebook.com/messages*', 'https://www.messenger.com/*'] });
  const has = cho => tabs.some(t => /\/requests/.test(t.url) === cho);
  if (!has(false)) await chrome.tabs.create({ url: 'https://www.facebook.com/messages/', pinned: true, active: false });
  if (!has(true)) await chrome.tabs.create({ url: 'https://www.facebook.com/messages/requests/', pinned: true, active: false });
  $('open').disabled = false;
  note('Đã mở hai tab.');
};
$('khuon').onclick = async () => { note('Đang gửi…'); try { await ask('khuon'); note('Đã gửi. Báo Claude là xong.'); } catch (e) { note(e.message); } };
