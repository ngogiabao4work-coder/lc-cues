'use strict';
const $ = id => document.getElementById(id), note = text => { $('note').textContent = text; };
const ask = async what => { const r = await chrome.runtime.sendMessage({ do: what }); if (r.error) throw new Error(r.error); return r.value; };
(async () => {
  const { acc = '' } = await chrome.storage.local.get('acc');
  try {
    for (const a of (await ask('accs')).accs) $('acc').add(new Option(a.name, a.id, false, a.id === acc));
    note(acc ? 'Đã nối với Radar.' : 'Chọn nick trước.');
  } catch (e) { note(e.message); }
})();
$('acc').onchange = async () => { await chrome.storage.local.set({ acc: $('acc').value }); note($('acc').value ? 'Đã lưu.' : 'Đã ngừng đọc trình duyệt này.'); };
$('open').onclick = async () => {
  const tabs = await chrome.tabs.query({ url: ['https://www.facebook.com/messages*'] });
  const has = cho => tabs.some(t => /\/requests/.test(t.url) === cho);
  if (!has(false)) await chrome.tabs.create({ url: 'https://www.facebook.com/messages/', pinned: true, active: false });
  if (!has(true)) await chrome.tabs.create({ url: 'https://www.facebook.com/messages/requests/', pinned: true, active: false });
  note('Đã mở hai tab.');
};
$('khuon').onclick = async () => { note('Đang gửi…'); try { await ask('khuon'); note('Đã gửi. Báo Claude là xong.'); } catch (e) { note(e.message); } };
