'use strict';
/* Nhận danh sách chat mà tiện ích trình duyệt (tien-ich-messenger/) đọc được, biến thành khách trong tab Khách.
   Radar không mở và không gọi Facebook. Mỗi cuộc chat nhớ câu cuối đã thấy để biết câu nào mới. */
const fs = require('node:fs');
const path = require('node:path');
const { tables } = require('./inbox-schema');

const ORIGIN = 'chrome-extension://bckpfplaogelpngjflppagmckccfigki';   // mã cố định theo "key" trong manifest.json
const DAY = 864e5, LIVE = 90e3, HOLD = 10e3;
const STATES = ['ok', 'trong', 'khongthay', 'ngu'];
const LINK = /^https:\/\/www\.(?:facebook\.com\/messages|messenger\.com)\/(?:[\w-]+\/)*t\/(\d{5,30})\/?$/;
const fail = (message, http = 400) => { throw Object.assign(new Error(message), { http }); };
const chatKey = (acc, tid) => 'mess:' + acc + ':' + tid;

function createFeed({ db, poster, dataDir, clock = Date.now, hold = HOLD }) {
  const x = db.db, live = new Map(), waiting = new Map(), orders = new Map();
  tables(x);
  const accounts = () => poster.store.settings().accs.map(a => ({ id: a.id, name: a.name }));
  const chat = (acc, tid) => x.prepare('SELECT * FROM mess_chat WHERE acc = ? AND tid = ?').get(acc, tid);

  function clean(row) {
    const link = typeof row?.link === 'string' ? row.link : '', tid = LINK.exec(link)?.[1];
    if (!tid || tid !== row.id || typeof row.name !== 'string' || typeof row.text !== 'string' || !row.name.trim() || !row.text.trim()) return null;
    return { tid, link, name: row.name.trim().slice(0, 160), text: row.text.trim().slice(0, 2000), unread: row.unread === true ? 1 : 0, mine: row.mine === true,
      ago: Number.isFinite(row.ago) && row.ago >= 0 ? row.ago : 0 };
  }

  /* Trả về 1 nếu có tin mới của khách. Lần đầu thấy một cuộc chat: chỉ lấy tin chưa đọc hoặc tin chờ trong 14 ngày, còn lại coi như chuyện cũ. */
  function save(acc, box, r, now) {
    const old = chat(acc, r.tid), at = now - r.ago, key = chatKey(acc, r.tid);
    const again = old && old.text === r.text && old.box === box && r.unread > old.unread;   // khách gửi lại đúng câu cũ
    const fresh = old ? old.text !== r.text || again : (r.unread || box === 'cho') && r.ago <= 14 * DAY;
    if (!old || old.text !== r.text || old.unread !== r.unread || old.box !== box || old.name !== r.name || old.link !== r.link)
      x.prepare(`INSERT INTO mess_chat (acc, tid, box, name, link, text, unread, at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(acc, tid) DO UPDATE SET box = excluded.box, name = excluded.name, link = excluded.link, text = excluded.text, unread = excluded.unread, at = excluded.at`)
        .run(acc, r.tid, box, r.name, r.link, r.text, r.unread, at);
    if (r.mine) {
      if (!old || old.text !== r.text) x.prepare('UPDATE inbox_msg SET answeredAt = ? WHERE personId = ? AND answeredAt = 0 AND closedAt = 0').run(now, key);
      return 0;
    }
    if (!fresh || old?.skip) return 0;
    if (x.prepare('SELECT 1 FROM inbox_msg WHERE personId = ? AND text = ? AND answeredAt = 0 AND closedAt = 0').get(key, r.text)) return 0;
    x.prepare('INSERT INTO inbox_msg (acc, box, name, personId, link, text, at) VALUES (?,?,?,?,?,?,?)').run(acc, box, r.name, key, r.link, r.text, at);
    return 1;
  }

  function take(acc, tabs) {
    const now = clock(), views = {}, rows = new Map();
    for (const t of Array.isArray(tabs) ? tabs.slice(0, 10) : []) {
      const box = t?.view === 'cho' ? 'cho' : 'chat', state = STATES.includes(t?.state) ? t.state : 'khongthay';
      const good = (Array.isArray(t?.rows) ? t.rows.slice(0, 60) : []).map(clean).filter(Boolean);
      if (!views[box] || good.length > views[box].n) views[box] = { state, n: good.length };
      // Cùng một cuộc chat hiện ở cả hai tab thì tin theo tab Tin nhắn.
      for (const r of good) if (!rows.has(r.tid) || box === 'chat') rows.set(r.tid, { box, r });
    }
    live.set(acc, { at: now, views });
    let added = 0;
    if (rows.size) {
      x.exec('BEGIN IMMEDIATE');
      try {
        for (const { box, r } of rows.values()) added += save(acc, box, r, now);
        x.exec('COMMIT');
      } catch (e) { x.exec('ROLLBACK'); throw e; }
    }
    return added;
  }

  /* 'chat' và 'cho' của một acc: đang đọc, trống, không thấy danh sách, tab ngủ, chưa mở tab, hoặc null khi trình duyệt chưa nối. */
  function status(acc) {
    const s = live.get(acc);
    if (!s || clock() - s.at > LIVE) return s ? { at: s.at, chat: 'mat', cho: 'mat' } : null;
    return { at: s.at, chat: s.views.chat?.state || 'chuamo', cho: s.views.cho?.state || 'chuamo' };
  }

  function open(body) {
    const [, acc, tid] = /^mess:([\w-]{1,40}):(\d{5,30})$/.exec(body?.key) || [];
    const c = acc && chat(acc, tid);
    if (!c) fail('Không còn cuộc chat này. Tải lại danh sách.', 404);
    const s = status(acc);
    if (!s || s.chat === 'mat') fail(`Trình duyệt của ${poster.store.accName(acc)} chưa nối với Radar. Mở trình duyệt đó lên rồi bấm lại.`, 409);
    orders.set(acc, { open: { url: c.link, view: c.box }, until: clock() + 30e3 });
    waiting.get(acc)?.();
    return { ok: true };
  }
  /* Giữ câu trả lời tối đa 10 giây để bấm "mở chat" là trình duyệt nhận ngay. */
  function next(acc, res) {
    return new Promise(resolve => {
      waiting.get(acc)?.();
      const finish = () => {
        clearTimeout(timer);
        if (waiting.get(acc) === finish) waiting.delete(acc);
        const order = orders.get(acc);
        if (order) orders.delete(acc);
        resolve(order && order.until > clock() ? order.open : null);
      };
      const timer = setTimeout(finish, hold);
      waiting.set(acc, finish);
      res?.on('close', finish);   // trình duyệt tắt giữa chừng
      if (orders.has(acc)) finish();
    });
  }

  async function handle(req, res, send, readBody) {
    if (req.method !== 'POST' || req.headers.origin !== ORIGIN) return send(res, 403, { error: 'Chỉ nhận từ tiện ích LC Radar.' });
    const body = await readBody(req, 1024 * 1024), accs = accounts();
    if (typeof body?.khuon === 'string') fs.writeFileSync(path.join(dataDir, 'messenger-khuon.txt'), body.khuon.slice(0, 200e3));
    if (!body?.acc) return send(res, 200, { accs });
    if (!accs.some(a => a.id === body.acc)) return send(res, 400, { error: 'Nick này không còn trong Radar. Chọn lại trong tiện ích.' });
    take(body.acc, body.tabs);
    return send(res, 200, { open: await next(body.acc, res) });
  }

  const skipped = () => ({ rows: x.prepare('SELECT acc, tid, name FROM mess_chat WHERE skip > 0 ORDER BY skip DESC LIMIT 200').all()
    .map(r => ({ key: chatKey(r.acc, r.tid), name: r.name, acc: poster.store.accName(r.acc) })) });
  function unskip(body) {
    const [, acc, tid] = /^mess:([\w-]{1,40}):(\d{5,30})$/.exec(body?.key) || [];
    if (!acc || !x.prepare('UPDATE mess_chat SET skip = 0 WHERE acc = ? AND tid = ?').run(acc, tid).changes) fail('Không còn cuộc chat này.', 404);
    return { ok: true };
  }

  return { take, status, handle, routes: { 'POST /api/mess/open': open, 'GET /api/mess/skip': skipped, 'POST /api/mess/unskip': unskip } };
}

module.exports = { createFeed, ORIGIN };
