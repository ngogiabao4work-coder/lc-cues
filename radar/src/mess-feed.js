'use strict';
/* Nhận danh sách chat mà tiện ích trình duyệt (tien-ich-messenger/) đọc được, biến thành khách trong tab Khách.
   Radar không mở và không gọi Facebook. Mỗi cuộc chat nhớ câu cuối đã thấy để biết câu nào mới. */
const fs = require('node:fs');
const path = require('node:path');
const { norm, matchItem } = require('./match');
const { tables } = require('./inbox-schema');
const { version } = require('../tien-ich-messenger/manifest.json');

const ORIGIN = 'chrome-extension://bckpfplaogelpngjflppagmckccfigki';   // mã cố định theo "key" trong manifest.json
const HOUR = 3600e3, DAY = 24 * HOUR, LIVE = 60e3, HOLD = 10e3;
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
    const known = Number.isFinite(row.ago) && row.ago >= 0;
    return { tid, link, name: row.name.trim().slice(0, 160).toWellFormed(), text: row.text.trim().slice(0, 2000).toWellFormed(),
      unread: row.unread === true ? 1 : 0, mine: row.mine === true, ago: known ? row.ago : 0, known };
  }

  /* Hai tab có thể cắt cùng một câu ở hai chỗ khác nhau. */
  function sameText(a, b) {
    if (a === b) return true;
    const [short, long] = a.length < b.length ? [a, b] : [b, a], cut = short.replace(/(?:…|\.{3})$/, '');
    return cut !== short && cut.length >= 20 && long.startsWith(cut);
  }
  /* Món khách nhắc tới, chỉ nhận khi đúng một món trong kho khớp. */
  function itemOf(text) {
    const n = norm(text), hits = db.itemsInStock().filter(it => matchItem(it, n));
    return hits.length === 1 ? hits[0].id : '';
  }

  /* Trả về 1 nếu có tin mới của khách.
     Lần đầu nối một acc thì chat đã đọc là chuyện cũ. Từ lúc nối về sau, chat mới xuất hiện đều là khách, kể cả khi chủ app đã đọc trên điện thoại. */
  function save(acc, box, r, now, since) {
    const old = chat(acc, r.tid), at = now - r.ago, key = chatKey(acc, r.tid);
    // Facebook chỉ ghi "3 giờ", nên giờ tính ra có thể muộn hơn thật tối đa một đơn vị. Trừ đi rồi mà vẫn sau lần trước thì chắc chắn là tin khác.
    const unit = r.ago < HOUR ? 60e3 : r.ago < DAY ? HOUR : r.ago < 7 * DAY ? DAY : r.ago < 28 * DAY ? 7 * DAY : Infinity;
    const later = old && r.known && at - unit > old.at;
    // Đã nhận vào Tin nhắn thì dòng còn sót bên Tin chờ là bản cũ.
    if (old?.box === 'chat' && box === 'cho' && !later) return 0;
    const same = old && sameText(old.text, r.text), again = same && (later || old.box === box && r.unread > old.unread);
    // Đang bỏ qua: không ghi câu mới của khách, để lúc cho hiện lại thì câu đó tự vào danh sách.
    if (old?.skip && !r.mine) return 0;
    const fresh = old ? !same || again : (r.unread || box === 'cho' || r.known && at > since) && r.ago <= 14 * DAY;
    if (!old || !same || again || old.unread !== r.unread || old.box !== box || old.name !== r.name || old.link !== r.link)
      x.prepare(`INSERT INTO mess_chat (acc, tid, box, name, link, text, unread, at, mineAt) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(acc, tid) DO UPDATE SET box = excluded.box, name = excluded.name, link = excluded.link, text = excluded.text, unread = excluded.unread,
          at = excluded.at, mineAt = MAX(mineAt, excluded.mineAt)`)
        .run(acc, r.tid, box, r.name, r.link, r.text, r.unread, fresh ? at : Math.min(old?.at ?? at, at), r.mine && fresh ? at : 0);
    // Tin chủ app từng dán tay kèm link của chính cuộc chat này thì gộp vào, không thành hai dòng.
    const pasted = `acc = ? AND personId NOT LIKE 'mess:%' AND instr(link || '/', ?)`, thread = '/t/' + r.tid + '/';
    if (!old) for (const m of x.prepare(`SELECT id, personId FROM inbox_msg WHERE ${pasted}`).all(acc, thread))
      x.prepare("INSERT OR IGNORE INTO inbox_link (a, b, kind, at) VALUES (?, ?, 'gop', ?)").run(...[m.personId || 'msg:' + m.id, key].sort(), now);
    if (r.mine) {
      if (fresh) x.prepare(`UPDATE inbox_msg SET answeredAt = ? WHERE (personId = ? OR ${pasted}) AND answeredAt = 0 AND closedAt = 0`).run(now, key, acc, thread);
      return 0;
    }
    if (!fresh) return 0;
    if (x.prepare('SELECT 1 FROM inbox_msg WHERE personId = ? AND text = ? AND answeredAt = 0 AND closedAt = 0').get(key, r.text)) return 0;
    x.prepare('INSERT INTO inbox_msg (acc, box, name, personId, link, text, itemId, at, seenAt) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(acc, box, r.name, key, r.link, r.text, itemOf(r.text), at, now);
    return 1;
  }

  function take(acc, tabs, browser = '', extension = version) {
    const now = clock(), views = {}, rows = new Map();
    for (const t of Array.isArray(tabs) ? tabs.slice(0, 10) : []) {
      const box = t?.view === 'cho' ? 'cho' : 'chat', state = STATES.includes(t?.state) ? t.state : 'khongthay';
      const good = (Array.isArray(t?.rows) ? t.rows.slice(0, 60) : []).map(clean).filter(Boolean);
      if (!views[box] || good.length > views[box].n) views[box] = { state, n: good.length };
      // Cùng một cuộc chat hiện ở nhiều tab: tin tab Tin nhắn hơn Tin chờ, cùng loại thì tin tab đứng trước.
      for (const r of good) if (!rows.has(r.tid) || box === 'chat' && rows.get(r.tid).box === 'cho') rows.set(r.tid, { box, r });
    }
    // Hai trình duyệt chọn cùng một nick thì tin của nick này bị ghi nhầm cho nick kia, phải báo.
    const browsers = new Map([...(live.get(acc)?.browsers || [])].filter(([, at]) => now - at < LIVE));
    if (browser) browsers.set(browser, now);
    live.set(acc, { at: now, views, browsers, old: extension !== version });
    if (browser && browsers.keys().next().value !== browser) return 0;   // chỉ tin trình duyệt nối trước
    if (Object.keys(views).length) x.prepare('INSERT OR IGNORE INTO mess_acc (acc, since) VALUES (?, ?)').run(acc, now);
    let added = 0;
    if (rows.size) {
      x.exec('BEGIN IMMEDIATE');
      try {
        const { since } = x.prepare('SELECT since FROM mess_acc WHERE acc = ?').get(acc);
        for (const { box, r } of rows.values()) added += save(acc, box, r, now, since);
        x.exec('COMMIT');
      } catch (e) { x.exec('ROLLBACK'); throw e; }
    }
    return added;
  }

  /* 'chat' và 'cho' của một acc: đang đọc, trống, không thấy danh sách, tab ngủ, chưa mở tab, hoặc null khi trình duyệt chưa nối. */
  function status(acc) {
    const s = live.get(acc);
    if (!s || s.gone || clock() - s.at > LIVE) return s || x.prepare('SELECT 1 FROM mess_acc WHERE acc = ?').get(acc) ? { at: s?.at || 0, chat: 'mat', cho: 'mat' } : null;
    return { at: s.at, twice: s.browsers.size > 1, old: s.old, chat: s.views.chat?.state || 'chuamo', cho: s.views.cho?.state || 'chuamo' };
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
      res?.on('close', () => {
        if (!res.writableEnded && live.has(acc)) live.get(acc).gone = true;   // trình duyệt tắt giữa chừng
        finish();
      });
      if (orders.has(acc)) finish();
    });
  }

  async function handle(req, res, send, readBody) {
    if (req.method !== 'POST' || req.headers.origin !== ORIGIN) return send(res, 403, { error: 'Chỉ nhận từ tiện ích LC Radar.' });
    let body;
    try { body = await readBody(req, 1024 * 1024); }
    catch (e) { return send(res, e.http || 400, { error: e.http === 413 ? 'Tiện ích gửi quá nhiều một lúc.' : 'Tiện ích gửi sai dạng.' }); }
    const accs = accounts();
    if (typeof body?.khuon === 'string') {
      try { fs.writeFileSync(path.join(dataDir, 'messenger-khuon.txt'), body.khuon.slice(0, 200e3)); }
      catch { return send(res, 500, { error: 'Radar chưa lưu được khuôn trang. Thử lại.' }); }
    }
    if (!body?.acc) return send(res, 200, { accs });
    if (!accs.some(a => a.id === body.acc)) return send(res, 400, { error: 'Nick này không còn trong Radar. Chọn lại trong tiện ích.' });
    if (body.stop === true) {   // chủ app bỏ chọn nick này trong tiện ích
      const browsers = live.get(body.acc)?.browsers;
      browsers?.delete(String(body.browser || '').slice(0, 40));
      if (!browsers?.size) { live.delete(body.acc); x.prepare('DELETE FROM mess_acc WHERE acc = ?').run(body.acc); }
      return send(res, 200, { accs });
    }
    take(body.acc, body.tabs, String(body.browser || '').slice(0, 40), body.version);
    return send(res, 200, { open: await next(body.acc, res) });
  }

  const skipped = () => ({ rows: x.prepare('SELECT acc, tid, name FROM mess_chat WHERE skip > 0 ORDER BY skip DESC LIMIT 200').all()
    .map(r => ({ key: chatKey(r.acc, r.tid), name: r.name, acc: poster.store.accName(r.acc) })) });

  const folder = () => ({ dir: path.join(__dirname, '..', 'tien-ich-messenger') });

  return { take, status, handle, routes: { 'POST /api/mess/open': open, 'GET /api/mess/folder': folder, 'GET /api/mess/skip': skipped } };
}

module.exports = { createFeed, ORIGIN };
