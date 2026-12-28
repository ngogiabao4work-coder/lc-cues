'use strict';
/* Cứ khoảng 10 giây đọc các tab Messenger đang mở rồi đưa về Radar trong máy. Không tự mở, không tải lại trang.
   Chỉ chuyển trang khi chủ app bấm "mở chat" trong Radar. */
const PAGES = ['https://www.facebook.com/messages*', 'https://www.messenger.com/*'];
const THREAD = /^https:\/\/www\.(?:facebook\.com\/messages|messenger\.com)\/(?:[\w-]+\/)*t\/\d{5,30}\/?$/;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let running = false;

async function read(tab) {
  if (tab.discarded || tab.frozen) return { view: /\/requests/.test(tab.url) ? 'cho' : 'chat', state: 'ngu', rows: [] };
  // Trình duyệt không được cho tab này ngủ, ngủ rồi thì không thấy tin mới.
  if (tab.autoDiscardable) await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  const done = chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['doc.js'] }).then(r => r[0]?.result, () => null);
  return await Promise.race([done, wait(5000)]) || { view: /\/requests/.test(tab.url) ? 'cho' : 'chat', state: 'ngu', rows: [] };
}

/* Tab vừa dùng đứng trước: mở trùng hai tab cùng loại thì Radar tin tab đó, tab kia có thể đứng im với danh sách cũ. */
async function readAll() {
  const tabs = (await chrome.tabs.query({ url: PAGES })).sort((a, b) => b.active - a.active || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return Promise.all(tabs.map(read));
}

async function send(body) {
  const { radar = 'http://localhost:5177' } = await chrome.storage.local.get('radar');
  const r = await fetch(radar + '/api/mess/feed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}

async function openChat({ url, view }) {
  if (!THREAD.test(url)) return;
  const tabs = await chrome.tabs.query({ url: PAGES });
  const tab = tabs.find(t => /\/requests/.test(t.url) === (view === 'cho'));
  const there = tab && tab.url.replace(/\/?(?:[?#].*)?$/, '') === url.replace(/\/$/, '');   // đang mở đúng chat đó thì đừng tải lại, mất chữ đang gõ
  const shown = !tab ? await chrome.tabs.create({ url }) : await chrome.tabs.update(tab.id, there ? { active: true } : { url, active: true });
  await chrome.windows.update(shown.windowId, { focused: true });
}

/* Mã riêng của trình duyệt này, để Radar biết khi hai trình duyệt chọn trùng một nick. */
async function me() {
  const { browser = crypto.randomUUID() } = await chrome.storage.local.get('browser');
  await chrome.storage.local.set({ browser });
  return browser;
}

async function run() {
  if (running) return;
  running = true;
  try {
    const browser = await me();
    for (;;) {
      const { acc } = await chrome.storage.local.get('acc');
      if (!acc) break;
      const start = Date.now();
      const answer = await send({ acc, browser, version: chrome.runtime.getManifest().version, tabs: await readAll() });   // Radar giữ câu trả lời tối đa 10 giây, có lệnh mở chat thì trả ngay
      await chrome.action.setBadgeText({ text: '' });
      if (answer.open) await openChat(answer.open);
      else await wait(Math.max(0, 5000 - (Date.now() - start)));   // hai trình duyệt chọn cùng một nick thì cũng không hỏi dồn dập
    }
  } catch { await chrome.action.setBadgeText({ text: '!' }).catch(() => {}); }   // Radar đang tắt: báo thức thử lại sau 30 giây
  finally { running = false; }
}

const begin = () => { chrome.alarms.create('doc', { periodInMinutes: 0.5 }); void run(); };
chrome.runtime.onInstalled.addListener(begin);
chrome.runtime.onStartup.addListener(begin);
chrome.alarms.onAlarm.addListener(run);
chrome.storage.onChanged.addListener(run);

chrome.runtime.onMessage.addListener((msg, _, reply) => {
  (async () => {
    if (msg.do === 'accs') return send({ acc: '' });
    if (msg.do === 'stop') return send({ acc: msg.acc, browser: await me(), stop: true });
    if (msg.do === 'khuon') {
      const parts = [];
      for (const t of await chrome.tabs.query({ url: PAGES })) parts.push(await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['khuon.js'] }).then(r => r[0].result, () => 'tab đang ở trang lỗi'));
      if (!parts.length) throw new Error('Chưa mở tab Messenger nào.');
      return send({ acc: '', khuon: parts.join('\n\n======\n\n') });
    }
  })().then(value => reply({ value }), e => reply({ error: e.message === 'Failed to fetch' ? 'Chưa mở LC Radar trên máy.' : e.message }));
  return true;
});
