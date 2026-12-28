'use strict';
/* Tab Khách: gom mọi khách của các acc theo NGƯỜI, từ bình luận dưới bài (pcmt) và tin nhắn (inbox_msg): chủ app dán tay
   hoặc tiện ích trình duyệt đưa về (mess-feed.js, khoá mess:acc:mã chat).
   Không đụng tới Facebook. Gộp người chỉ là dòng nối trong inbox_link, dữ liệu gốc giữ nguyên. */
const { randomUUID } = require('node:crypto');
const { isAnonName } = require('./core');
const { fold } = require('./needs-match');
const { person, facebook, zalo } = require('./customers');
const { exactLabel } = require('./price-sync');
const { readComment, SURE, MAYBE } = require('./buyer-reply');
const { waitContext } = require('./post-state');
const { tables } = require('./inbox-schema');

const HOUR = 3600e3, DAY = 24 * HOUR;
const TABS = ['can', 'ib', 'hen', 'xong'], BOXES = ['chat', 'cho', 'zalo'];
const NO_NAME = 'Khách chưa rõ tên';
const KEY = /^(?:fb:[a-z\d][a-z\d._-]{0,119}|zalo:0\d{9}|pcmt:\d{1,15}|msg:\d{1,15}|mess:[\w-]{1,40}:\d{5,30})$/i;
const fail = (message, http = 400) => { throw Object.assign(new Error(message), { http }); };

/* Cột được trả lại khi Hoàn tác. Không có replyAt: lịch tự đáp đã huỷ thì không phát lại. */
const UNDO = {
  pcmt: { pk: ['id'], cols: ['replied', 'handled', 'replyText', 'buyer', 'closedAt', 'dismissedAt', 'repliedAt'] },
  inbox_msg: { pk: ['id'], cols: ['acc', 'box', 'name', 'personId', 'link', 'text', 'itemId', 'at', 'seenAt', 'answeredAt', 'closedAt'] },
  inbox_person: { pk: ['key'], cols: ['itemId', 'nextAt', 'note', 'leadId', 'snoozedAt', 'updatedAt'] },
  inbox_link: { pk: ['a', 'b'], cols: ['kind', 'at'] },
  inbox_check: { pk: ['acc'], cols: ['at'] },
  mess_chat: { pk: ['acc', 'tid'], cols: ['skip'] }
};

const COMMENT = `SELECT c.id, c.postId, c.author, c.authorId, c.text, c.buyer, c.replied, c.replyText, c.handled, c.replyAt, c.replyNote,
  c.askedAt, c.seenAt, c.closedAt, c.repliedAt, c.facebookId, p.link, p.groupName, p.acc, p.jobId, p.postedAt,
  COALESCE(NULLIF(p.itemId,''), j.itemId, '') itemId
  FROM pcmt c JOIN ppost p ON p.id = c.postId LEFT JOIN pjob j ON j.id = p.jobId
  WHERE c.buyer > 0 AND c.verified = 1 AND c.dismissedAt = 0`;

const commentKey = r => person({ personId: r.authorId, name: r.author }) || 'pcmt:' + r.id;
const messageKey = r => r.personId || 'msg:' + r.id;
const rank = key => key.startsWith('fb:') ? 0 : key.startsWith('zalo:') ? 1 : 2;
const better = (a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
const pair = (a, b) => a < b ? [a, b] : [b, a];

function commentEvent(r) {
  const link = r.link && /^\d+$/.test(r.facebookId) ? r.link.replace(/[?#].*$/, '') + '?comment_id=' + r.facebookId : r.link || '';
  return { ref: 'pcmt:' + r.id, key: commentKey(r), source: 'comment', acc: r.acc || '', name: r.author || '', text: r.text || '',
    at: r.askedAt || r.seenAt || 0, approx: true, group: r.groupName || '', link, itemId: r.itemId,
    state: r.closedAt ? 'closed' : r.replied === 1 ? 'answered' : r.replied === -1 ? 'unsure' : 'open',
    reply: r.replyText || '', maybe: r.buyer === MAYBE, doneAt: r.closedAt || (r.replied === 1 ? r.repliedAt || r.seenAt : 0), row: r };
}
function messageEvent(r) {
  return { ref: 'msg:' + r.id, key: messageKey(r), source: r.box, acc: r.acc, name: r.name, text: r.text, at: r.at, approx: r.personId.startsWith('mess:'),
    group: '', link: r.link, itemId: r.itemId, state: r.closedAt ? 'closed' : r.answeredAt ? 'answered' : 'open',
    reply: '', maybe: false, doneAt: r.closedAt || r.answeredAt, row: r };
}
const isOpen = e => e.state === 'open' || e.state === 'unsure';
const arrived = e => e.row.seenAt || e.at;   // lúc app biết câu này, không phải giờ ước lượng khách hỏi

/* Tách khối chữ chủ app dán: link Facebook / Zalo, số di động, dòng đầu ngắn là tên, còn lại là tin. */
const LINK = /(?:\bhttps?:\/\/|(?<![\w@./-])(?:(?:www|m|web|mbasic|chat)\.)?(?:facebook\.com|fb\.com|fb\.me|messenger\.com|m\.me|zalo\.me)\/)[^\s<>"']+/gi;
const HOSTS = /^(?:(?:www|m|web|mbasic)\.)?facebook\.com$|^(?:www\.)?(?:fb\.com|fb\.me|messenger\.com)$|^m\.me$|^(?:(?:www|chat)\.)?zalo\.me$/;
function safeUrl(value) {
  const text = String(value || '').trim().replace(/[.,;:!?)\]]+$/, '');
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : 'https://' + text);
    return u.protocol === 'https:' && HOSTS.test(u.hostname) && !u.username && !u.password && !u.port ? u.href.slice(0, 500) : '';
  } catch { return ''; }
}
function linkPerson(link) {
  if (!link) return '';
  const u = new URL(link);
  if (u.hostname.endsWith('zalo.me')) return zalo(u.pathname.slice(1).replace(/\/$/, ''));
  // Link hộp thoại Messenger không phải mã người.
  return /^\/messages(?:\/|$)/i.test(u.pathname) ? '' : facebook(link);
}
const GREETING = /^(?:alo|chào|chao|hi|hello|dạ|ok|shop|ad)(?![\p{L}])/iu;
function parsePaste(raw, name, link) {
  const links = [];
  const text = raw.replace(LINK, found => { const safe = safeUrl(found); if (!safe) return found; links.push(safe); return ''; });
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  let phone = '';
  for (const m of text.matchAll(/(?<!\d)(?:\+?84|0)(?:[ .-]?\d){9}(?!\d)/g)) if ((phone = zalo(m[0]))) break;
  let who = String(name || '').trim().slice(0, 160);
  const first = lines[0] || '';
  if (!who && lines.length > 1 && first.length <= 40 && first.split(/\s+/).length <= 6 && !/[?!:]|\d{3}/.test(first) && !GREETING.test(first) && readComment(first).buyer !== SURE) who = lines.shift();
  if (who && lines[0] === who) lines.shift();
  const all = link ? [link, ...links] : links;
  return { name: who || NO_NAME, personId: all.map(linkPerson).find(Boolean) || phone, link: all[0] || '', text: lines.join('\n') };
}

function draftFor(item) {
  if (!item) return 'Dạ em chào mình, mình đang quan tâm cây nào ạ?';
  if (item.stock === 'het') return `Dạ ${item.name} hết rồi ạ. Mình xem thử cây khác bên em nha, em gửi ảnh cho.`;
  if (item.price > 0) return `Dạ ${item.name} còn ạ, giá ${exactLabel(item.price)}. Mình cần xem thêm ảnh thì em gửi nha.`;
  return `Dạ ${item.name} còn ạ. Để em báo giá cho mình nha.`;
}

function createInbox({ db, poster, sales, webWaiting, feed, clock = Date.now }) {
  const x = db.db, st = poster.store;
  tables(x);
  let last = null; // thao tác gần nhất, chỉ giữ trong bộ nhớ để Hoàn tác

  const accounts = () => st.settings().accs;
  function graph() {
    const links = x.prepare('SELECT a, b, kind FROM inbox_link').all(), parent = new Map();
    const find = k => { let p = k; while (parent.has(p)) p = parent.get(p); if (p !== k) parent.set(k, p); return p; };
    for (const l of links) {
      if (l.kind !== 'gop') continue;
      const a = find(l.a), b = find(l.b);
      if (a !== b) better(a, b) < 0 ? parent.set(b, a) : parent.set(a, b);
    }
    const members = new Map();
    for (const l of links) if (l.kind === 'gop') for (const k of [l.a, l.b]) {
      const root = find(k);
      if (!members.has(root)) members.set(root, new Set([root]));
      members.get(root).add(k);
    }
    return { find, of: k => [...(members.get(find(k)) || [k])], different: links.filter(l => l.kind === 'khac') };
  }

  /* Câu và tin thuộc đúng các khoá này, không giới hạn ngày. */
  function eventsOf(keys) {
    const want = new Set(keys);
    const ids = prefix => JSON.stringify(keys.filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)));
    const comments = x.prepare(`${COMMENT} AND (c.id IN (SELECT value FROM json_each(?)) OR lower(c.authorId) IN (SELECT lower(value) FROM json_each(?)))`)
      .all(ids('pcmt:'), ids('fb:'));
    const messages = x.prepare(`SELECT * FROM inbox_msg WHERE id IN (SELECT value FROM json_each(?)) OR personId IN (SELECT value FROM json_each(?))`)
      .all(ids('msg:'), JSON.stringify(keys));
    return [...comments.map(commentEvent), ...messages.map(messageEvent)].filter(e => want.has(e.key));
  }

  /* Dữ liệu 14 ngày, cộng câu chưa đáp và người đang có hẹn (không giới hạn ngày). */
  function load(now) {
    const g = graph();
    const states = x.prepare('SELECT * FROM inbox_person').all();
    const planned = [...new Set(states.filter(s => s.nextAt > 0).flatMap(s => g.of(s.key)))];
    const since = now - 14 * DAY, shown = now - 7 * DAY;
    const comments = x.prepare(`${COMMENT} AND ((c.closedAt = 0 AND c.replied != 1) OR c.seenAt >= ? OR c.repliedAt >= ? OR c.closedAt >= ?)`).all(since, shown, shown);
    const messages = x.prepare('SELECT * FROM inbox_msg WHERE (closedAt = 0 AND answeredAt = 0) OR at >= ? OR answeredAt >= ? OR closedAt >= ?').all(since, shown, shown);
    const events = new Map();
    for (const e of [...comments.map(commentEvent), ...messages.map(messageEvent), ...(planned.length ? eventsOf(planned) : [])]) events.set(e.ref, e);

    const groups = new Map();
    const group = key => {
      const root = g.find(key);
      if (!groups.has(root)) groups.set(root, { key: root, members: g.of(root), events: [], states: [] });
      return groups.get(root);
    };
    for (const e of events.values()) group(e.key).events.push(e);
    for (const s of states) {
      const root = g.find(s.key);
      if (groups.has(root)) groups.get(root).states.push(s);
    }
    const checks = new Map(x.prepare('SELECT acc, at FROM inbox_check').all().map(r => [r.acc, r.at]));
    const won = new Map(x.prepare(`SELECT id, updatedAt FROM sales_lead WHERE stage = 'won'
      AND id IN (SELECT leadId FROM inbox_person WHERE leadId > 0)`).all().map(r => [r.id, r.updatedAt]));
    const mine = new Map(x.prepare('SELECT acc, tid, mineAt FROM mess_chat WHERE mineAt > 0').all().map(r => ['mess:' + r.acc + ':' + r.tid, r.mineAt]));
    const people = [];
    for (const p of groups.values()) if (describe(p, checks, won, mine, now)) people.push(p);
    return { people, checks, graph: g };
  }

  /* Ghép ghi chú của các khoá đã gộp: mỗi trường lấy giá trị mới nhất có điền. */
  function merged(states) {
    const rows = [...states].sort((a, b) => b.updatedAt - a.updatedAt);
    const pick = (field, empty) => rows.find(r => r[field])?.[field] || empty;
    return { itemId: pick('itemId', ''), nextAt: pick('nextAt', 0), note: pick('note', ''), leadId: pick('leadId', null),
      snoozedAt: rows.find(r => r.nextAt)?.snoozedAt || 0 };
  }

  /* Đã hẹn thì các câu cũ chờ tới giờ hẹn; khách nhắn tiếp thì lên lại Cần đáp. Ghi bán xong thì các câu trước lúc bán coi như xong. */
  function describe(p, checks, won, mine, now) {
    p.events.sort((a, b) => b.at - a.at || (a.ref < b.ref ? 1 : -1));
    Object.assign(p, merged(p.states));
    const soldAt = won.get(p.leadId) || 0;
    if (p.nextAt && p.snoozedAt <= soldAt) p.nextAt = 0;
    // Tới giờ hẹn rồi mà chủ app đã nhắn trong Messenger thì coi như xong hẹn.
    if (p.nextAt && p.nextAt <= now && p.members.some(k => mine.get(k) >= p.nextAt)) p.nextAt = 0;
    const seen = Math.max(soldAt, p.nextAt > now ? p.snoozedAt : 0);
    p.open = p.events.filter(e => isOpen(e) && arrived(e) > seen);
    p.due = p.nextAt > 0 && p.nextAt <= now;
    const invited = p.events.filter(e => e.source === 'comment' && e.state === 'answered' && e.doneAt > soldAt && e.doneAt > now - 2 * DAY && !(checks.get(e.acc) > e.doneAt) &&
      !p.events.some(m => (m.source === 'chat' || m.source === 'cho') && m.at > e.doneAt));
    const live = p.events.filter(e => e.state !== 'closed');
    const latest = Math.max(0, ...live.map(e => e.doneAt || e.at));
    if (p.open.length || p.due) p.status = 'can';
    else if (p.nextAt > now) p.status = 'hen';
    else if (invited.length) p.status = 'ib';
    else if (latest > now - 7 * DAY) p.status = 'xong';
    else return false;
    p.maybe = p.open.length > 0 && p.open.every(e => e.maybe);
    const sure = p.open.filter(e => !e.maybe);
    p.waitSince = p.status === 'can' ? (p.open.length ? Math.min(...(sure.length ? sure : p.open).map(e => e.at)) : p.nextAt)
      : p.status === 'hen' ? p.nextAt : p.status === 'ib' ? Math.min(...invited.map(e => e.doneAt)) : latest;
    p.name = p.events.find(e => e.name && e.name !== NO_NAME)?.name || NO_NAME;
    p.accs = [...new Set(p.events.map(e => e.acc).filter(Boolean))];
    p.itemId ||= p.events.find(e => e.itemId)?.itemId || '';
    return true;
  }

  const order = {
    can: (a, b) => b.due - a.due || a.maybe - b.maybe || a.waitSince - b.waitSince,
    ib: (a, b) => a.waitSince - b.waitSince,
    hen: (a, b) => a.waitSince - b.waitSince,
    xong: (a, b) => b.waitSince - a.waitSince
  };

  function itemsById(ids) {
    return new Map(x.prepare('SELECT id, name, price FROM items WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify([...new Set(ids.filter(Boolean))])).map(r => [r.id, r]));
  }

  /* Cùng tên (bỏ dấu) và có thêm dấu hiệu. Chỉ gợi ý, không tự gộp. */
  function suggestions(people, g, now) {
    const names = new Map();
    for (const p of people) {
      if (p.name === NO_NAME || isAnonName(p.name)) continue;
      const name = fold(p.name);
      if (!names.has(name)) names.set(name, []);
      names.get(name).push(p);
    }
    const apart = new Set(g.different.map(l => pair(g.find(l.a), g.find(l.b)).join('|')));
    const out = new Map();
    const invitedThenWrote = (a, b) => a.events.some(c => c.source === 'comment' && c.state === 'answered' && c.doneAt > now - 2 * DAY &&
      b.events.some(m => (m.source === 'chat' || m.source === 'cho') && m.acc === c.acc && Math.abs(m.at - c.doneAt) <= 2 * DAY));
    const askedAndWrote = (a, b) => a.events.some(c => c.source === 'comment' && isOpen(c) &&
      b.events.some(m => (m.source === 'chat' || m.source === 'cho') && m.acc === c.acc && Math.abs(m.at - c.at) <= 2 * DAY));
    const sameItem = (a, b) => a.events.some(one => one.itemId && b.events.some(two => two.itemId === one.itemId && Math.abs(one.at - two.at) <= 2 * DAY));
    for (const same of names.values()) for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++) {
      const a = same[i], b = same[j];
      if (apart.has(pair(a.key, b.key).join('|'))) continue;
      const why = sameItem(a, b) ? 'Cùng tên, cùng hỏi một món' : invitedThenWrote(a, b) || invitedThenWrote(b, a) ? 'Cùng tên, mới mời ib thì có tin nhắn'
        : askedAndWrote(a, b) || askedAndWrote(b, a) ? 'Cùng tên, vừa hỏi dưới bài vừa nhắn tin' : '';
      if (!why) continue;
      for (const [from, to] of [[a, b], [b, a]]) {
        if (!out.has(from.key)) out.set(from.key, []);
        out.get(from.key).push({ key: to.key, name: to.name, why });
      }
    }
    return out;
  }

  function present(rows, people, g, items, now) {
    const stocks = new Map(), suggest = suggestions(people, g, now);
    const itemOf = p => {
      const item = items.get(p.itemId);
      if (!item) return null;
      const cache = item.id + '|' + (p.leadId || 0);
      if (!stocks.has(cache)) stocks.set(cache, sales.stockIssue(item.id, p.leadId || 0) ? 'het' : 'con');
      return { id: item.id, name: item.name, price: item.price || 0, stock: stocks.get(cache) };
    };
    const build = () => {
      const needWait = rows.some(p => p.events.some(e => e.source === 'comment' && e.state === 'open'));
      const wait = needWait ? waitContext(st, st.settings(), now) : null;
      return rows.map(p => {
        const item = itemOf(p), ids = [p.key, ...p.members.filter(k => k !== p.key)];
        const profile = ids.find(k => k.startsWith('fb:')), phone = ids.find(k => k.startsWith('zalo:'));
        const url = profile ? (/^\d+$/.test(profile.slice(3)) ? 'https://www.facebook.com/profile.php?id=' : 'https://www.facebook.com/') + profile.slice(3)
          : phone ? 'https://zalo.me/' + phone.slice(5) : p.events.find(e => e.source !== 'comment' && e.link)?.link || '';
        const chats = p.events.filter(e => e.key.startsWith('mess:')), chat = (chats.find(isOpen) || chats[0])?.key || '';
        return { key: p.key, name: p.name, url, accs: p.accs, channels: [...new Set(p.events.map(e => e.source))], status: p.status, maybe: p.maybe,
          due: p.due, waitSince: p.waitSince, item, nextAt: p.nextAt, note: p.note, leadId: p.leadId, draft: item || !chat ? draftFor(item) : '',
          chat, merged: ids.slice(1), suggest: suggest.get(p.key) || [],
          events: p.events.slice(0, 20).map(({ ref, source, acc, text, at, approx, group, link, state, reply, row }) => ({
            ref, source, acc, text, at, approx, group, link, state, reply,
            wait: source === 'comment' && state === 'open' ? wait(row) : '' })) };
      });
    };
    return st.withPlanContext(build);
  }

  function get(params) {
    const now = clock(), tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'can';
    const acc = params.get('acc') || '', q = fold(params.get('q') || '');
    const { people, checks, graph: g } = load(now);
    const items = itemsById(people.map(p => p.itemId));
    const match = people.filter(p => !acc || p.accs.includes(acc));
    const found = q && match.filter(p => fold([p.name, items.get(p.itemId)?.name, ...p.members].join(' ')).includes(q) || p.events.some(e => fold(e.text).includes(q)));
    // Đang tìm thì ra khách ở mọi mục.
    const chosen = (q ? TABS : [tab]).flatMap(t => (found || match).filter(p => p.status === t).sort(order[t]));
    const waiting = people.filter(p => p.status === 'can').sort(order.can), oldest = waiting.reduce((a, b) => b.waitSince < a.waitSince ? b : a, waiting[0]);
    let web = null;
    try { const n = webWaiting?.(); if (Number.isFinite(n)) web = n; } catch { }
    return {
      now, summary: { can: waiting.length, ib: people.filter(p => p.status === 'ib').length, oldest: oldest && { name: oldest.name, waitSince: oldest.waitSince } },
      tabs: Object.fromEntries(TABS.map(t => [t, match.filter(p => p.status === t).length])),
      skipped: x.prepare('SELECT COUNT(*) n FROM mess_chat WHERE skip > 0').get().n,
      accs: accounts().map(a => ({ id: a.id, name: a.name,
        can: people.filter(p => p.status === 'can' && p.accs.includes(a.id)).length,
        ib: people.filter(p => p.status === 'ib' && p.accs.includes(a.id)).length, checkedAt: checks.get(a.id) || 0, mess: feed?.status(a.id) || null })),
      web, rows: present(chosen.slice(0, 100), people, g, items, now), more: chosen.length > 100
    };
  }

  /* ---------- Hoàn tác ---------- */
  const where = table => UNDO[table].pk.map(c => c + ' = ?').join(' AND ');
  const read = (table, id) => x.prepare(`SELECT ${[...UNDO[table].pk, ...UNDO[table].cols].join(',')} FROM ${table} WHERE ${where(table)}`).get(...id) || null;
  const changed = (table, before, after) => UNDO[table].cols.filter(c => !before || !after || before[c] !== after[c]);
  function recount(changes) {
    const ids = changes.filter(c => c.table === 'pcmt').map(c => c.id[0]);
    if (ids.length) for (const r of x.prepare('SELECT DISTINCT postId FROM pcmt WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids))) st.updateCommentCounts(r.postId);
  }
  /* refs: [[bảng, [khoá chính]]] mà work() có thể đổi. Trả về mã hoàn tác, hoặc null nếu không đổi gì. */
  function tracked(list, work) {
    const refs = [...new Map(list.map(ref => [JSON.stringify(ref), ref])).values()];
    const before = refs.map(([table, id]) => read(table, id));
    work();
    const changes = refs.map(([table, id], i) => ({ table, id, before: before[i], after: read(table, id) }))
      .filter(c => (c.before || c.after) && changed(c.table, c.before, c.after).length);
    recount(changes);
    if (!changes.length) return null;
    last = { token: randomUUID(), at: clock(), changes };
    return last.token;
  }
  function undo(token) {
    if (!last || last.token !== token || clock() - last.at > 60e3) fail('Đã hết thời gian hoàn tác. Tải lại danh sách.', 409);
    const { changes } = last;
    sales.transaction(() => {
      for (const c of [...changes].reverse()) {
        const now = read(c.table, c.id), cols = changed(c.table, c.before, c.after);
        if (c.after ? !now || cols.some(k => now[k] !== c.after[k]) : now) fail('Dữ liệu vừa thay đổi nên không hoàn tác được. Tải lại danh sách.', 409);
        if (!c.before) x.prepare(`DELETE FROM ${c.table} WHERE ${where(c.table)}`).run(...c.id);
        else if (!c.after) {
          const all = [...UNDO[c.table].pk, ...UNDO[c.table].cols];
          x.prepare(`INSERT INTO ${c.table} (${all.join(',')}) VALUES (${all.map(() => '?').join(',')})`).run(...all.map(k => c.before[k]));
        } else x.prepare(`UPDATE ${c.table} SET ${cols.map(k => k + ' = ?').join(',')} WHERE ${where(c.table)}`).run(...cols.map(k => c.before[k]), ...c.id);
      }
      recount(changes);
    });
    last = null;
  }

  /* ---------- Thao tác ---------- */
  const validKey = key => { if (typeof key !== 'string' || !KEY.test(key)) fail('Khách không hợp lệ. Tải lại danh sách.'); return key; };
  function resolve(key, g = graph()) {
    const members = g.of(validKey(key)), events = eventsOf(members);
    const states = x.prepare('SELECT * FROM inbox_person WHERE key IN (SELECT value FROM json_each(?))').all(JSON.stringify(members));
    if (!events.length && !states.length) fail('Không còn khách này. Tải lại danh sách.', 404);
    events.sort((a, b) => b.at - a.at);
    return { key: g.find(key), members, events, states, ...merged(states) };
  }
  /* Ghi vào khoá đại diện; các khoá đã gộp có sẵn dòng thì ghi theo, để giá trị cũ không sống lại. */
  function stateKeys(p) { return [...new Set([p.key, ...p.states.map(s => s.key)])]; }
  const stateRefs = p => stateKeys(p).map(k => ['inbox_person', [k]]);
  function saveState(p, values) {
    const names = Object.keys(values);
    for (const key of stateKeys(p)) {
      x.prepare(`INSERT INTO inbox_person (key, ${names.join(',')}, updatedAt) VALUES (?, ${names.map(() => '?').join(',')}, ?)
        ON CONFLICT(key) DO UPDATE SET ${names.map(n => n + ' = excluded.' + n).join(',')}, updatedAt = excluded.updatedAt`)
        .run(key, ...names.map(n => values[n]), clock());
    }
  }
  const eventRefs = events => events.map(e => [e.source === 'comment' ? 'pcmt' : 'inbox_msg', [e.row.id]]);
  const checkItem = itemId => {
    const id = String(itemId || '').trim();
    if (id && !x.prepare('SELECT 1 FROM items WHERE id = ?').get(id)) fail('Không còn món này trong kho.', 404);
    return id;
  };
  const checkAcc = acc => { if (!accounts().some(a => a.id === acc)) fail('Chọn tài khoản Facebook.'); return acc; };

  function add(b) {
    if (!BOXES.includes(b.box)) fail('Chọn nơi nhận tin: chat, tin chờ hoặc Zalo.');
    const acc = b.box === 'zalo' && !b.acc ? '' : checkAcc(b.acc);
    const raw = typeof b.raw === 'string' ? b.raw.trim() : '';
    if (!raw) fail('Dán tin của khách vào trước.');
    if (raw.length > 4000) fail('Tin dài quá 4000 ký tự. Cắt bớt rồi dán lại.');
    let link = '';
    if (b.link) { link = safeUrl(b.link); if (!link) fail('Link chỉ nhận Facebook, Messenger hoặc Zalo (https).'); }
    const m = parsePaste(raw, b.name, link), itemId = checkItem(b.itemId), now = clock();
    // Cuộc chat này Radar đang tự đọc thì vào chung một người.
    const tid = /\/messages\/(?:[\w-]+\/)*t\/(\d{5,30})\/?$/.exec(m.link)?.[1];
    if (!m.personId && tid && read('mess_chat', [acc, tid])) m.personId = `mess:${acc}:${tid}`;
    const id = Number(x.prepare('INSERT INTO inbox_msg (acc, box, name, personId, link, text, itemId, at) VALUES (?,?,?,?,?,?,?,?)')
      .run(acc, b.box, m.name, m.personId, m.link, m.text, itemId, now).lastInsertRowid);
    last = { token: randomUUID(), at: now, changes: [{ table: 'inbox_msg', id: [id], before: null, after: read('inbox_msg', [id]) }] };
    return { key: graph().find(m.personId || 'msg:' + id), undo: last.token };
  }

  /* Danh sách trên màn hình cũ tối đa 15 giây. Câu tới sau lúc đó thì chủ app chưa thấy, nút bấm không được đụng vào. */
  const seenUntil = (b, now) => Number.isSafeInteger(b.seen) && b.seen > 0 && b.seen < now ? b.seen : now;
  function answered(p, now, seen) {
    const open = p.events.filter(e => isOpen(e) && arrived(e) <= seen), due = p.nextAt > 0 && p.nextAt <= now;
    return tracked([...eventRefs(open), ...stateRefs(p)], () => {
      for (const e of open) {
        if (e.source === 'comment') {
          st.manualReply(e.row.id, true);
          x.prepare('UPDATE pcmt SET repliedAt = ? WHERE id = ?').run(now, e.row.id);
        } else x.prepare('UPDATE inbox_msg SET answeredAt = ? WHERE id = ?').run(now, e.row.id);
      }
      if (due) saveState(p, { nextAt: 0 });
    });
  }
  function closeEvent(e, now) {
    if (e.source === 'comment') x.prepare('UPDATE pcmt SET closedAt = ?, replyAt = 0, handled = 1 WHERE id = ? AND closedAt = 0').run(now, e.row.id);
    else x.prepare('UPDATE inbox_msg SET closedAt = ? WHERE id = ? AND closedAt = 0').run(now, e.row.id);
  }
  function close(people, now, seen = now) {
    const events = people.flatMap(p => p.events.filter(e => e.state !== 'closed' && arrived(e) <= seen));
    return tracked([...eventRefs(events), ...people.flatMap(stateRefs)], () => {
      for (const e of events) closeEvent(e, now);
      for (const p of people) if (p.nextAt) saveState(p, { nextAt: 0 });
    });
  }
  function notBuyer(p, now) {
    // Cuộc chat Messenger: bỏ qua luôn các tin sau.
    const chats = p.members.filter(k => k.startsWith('mess:')).map(k => k.split(':').slice(1));
    return tracked([...eventRefs(p.events), ...stateRefs(p), ...chats.map(id => ['mess_chat', id])], () => {
      for (const id of chats) x.prepare('UPDATE mess_chat SET skip = ? WHERE acc = ? AND tid = ?').run(now, ...id);
      // Không đè mã hoàn tác của nút Xóa bên Bài đăng.
      const keep = st.lastBuyerRemoval;
      for (const e of p.events) {
        if (e.source === 'comment') st.dismissCustomers(e.row.id);
        else closeEvent(e, now);
      }
      st.lastBuyerRemoval = keep;
      if (p.nextAt) saveState(p, { nextAt: 0 });
    });
  }

  /* Hiện lại người đã bỏ qua, kể cả bình luận của người đó bị bỏ trong cùng lần bấm. */
  function unskip(key) {
    const g = graph(), members = g.of(validKey(key)), chats = members.filter(k => k.startsWith('mess:')).map(k => k.split(':').slice(1));
    const at = Math.max(0, ...chats.map(id => read('mess_chat', id)?.skip || 0));
    if (!at) fail('Người này không còn trong danh sách bỏ qua.', 404);
    const ids = prefix => JSON.stringify(members.filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)));
    const comments = x.prepare(`SELECT id FROM pcmt WHERE dismissedAt BETWEEN ? AND ? AND (id IN (SELECT value FROM json_each(?))
      OR lower(authorId) IN (SELECT lower(value) FROM json_each(?)))`).all(at - 5e3, at + 5e3, ids('pcmt:'), ids('fb:'));
    const messages = x.prepare('SELECT id FROM inbox_msg WHERE closedAt = ? AND personId IN (SELECT value FROM json_each(?))').all(at, JSON.stringify(members));
    return tracked([...chats.map(id => ['mess_chat', id]), ...comments.map(c => ['pcmt', [c.id]]), ...messages.map(m => ['inbox_msg', [m.id]])], () => {
      for (const m of messages) x.prepare('UPDATE inbox_msg SET closedAt = 0 WHERE id = ?').run(m.id);
      for (const id of chats) x.prepare('UPDATE mess_chat SET skip = 0 WHERE acc = ? AND tid = ?').run(...id);
      for (const c of comments) x.prepare('UPDATE pcmt SET dismissedAt = 0 WHERE id = ?').run(c.id);
    });
  }

  function sell(b) {
    const p = resolve(b.key);
    const itemId = checkItem(b.itemId || p.itemId || p.events.find(e => e.itemId)?.itemId);
    if (!itemId) fail('Chọn món trước khi ghi bán.');
    return sales.transaction(() => {
      const sources = x.prepare(`SELECT source, sourceId, leadId FROM sales_source WHERE (source = 'publication' AND sourceId IN (SELECT value FROM json_each(?)))
        OR (source = 'inbox' AND sourceId IN (SELECT value FROM json_each(?)))`)
        .all(...['comment', 'message'].map(kind => JSON.stringify(p.events.filter(e => (e.source === 'comment') === (kind === 'comment')).map(e => String(e.row.id)))));
      const usable = id => {
        const lead = id && x.prepare('SELECT * FROM sales_lead WHERE id = ?').get(id);
        return lead && !['won', 'lost'].includes(lead.stage) && (lead.stage !== 'deposit' || lead.itemId === itemId) ? lead : null;
      };
      // Hồ sơ đúng món trước; khách đổi ý sang cây khác thì dùng tiếp hồ sơ đang mở.
      const open = [p.leadId, ...sources.map(s => s.leadId)].map(usable).filter(Boolean);
      let lead = open.find(l => l.itemId === itemId) || open[0];
      const issue = sales.stockIssue(itemId, lead?.id);
      if (issue) fail(`Chưa bán được món này: ${issue}. Chọn món khác.`, 409);
      if (!lead) {
        const taken = new Set(sources.map(s => s.source + ':' + s.sourceId));
        // Ưu tiên câu dưới bài của đúng món để Thống kê biết đơn đến từ bài nào.
        const free = p.events.filter(e => !taken.has((e.source === 'comment' ? 'publication:' : 'inbox:') + e.row.id))
          .sort((a, b) => (b.source === 'comment') - (a.source === 'comment') || (b.itemId === itemId) - (a.itemId === itemId) || a.maybe - b.maybe || b.at - a.at)[0];
        let id;
        if (free) id = sales.capture(free.source === 'comment' ? 'publication' : 'inbox', String(free.row.id)).id;
        else {
          const name = p.events.find(e => e.name && e.name !== NO_NAME)?.name || NO_NAME, now = clock();
          const fb = [p.key, ...p.members].find(k => k.startsWith('fb:'));
          id = Number(x.prepare('INSERT INTO sales_lead (name, personId, createdAt, updatedAt) VALUES (?,?,?,?)')
            .run(name, fb ? fb.slice(3) : '', now, now).lastInsertRowid);
        }
        lead = sales.lead(id);
      }
      // Giá đã báo là của cây cũ nên bỏ khi đổi món.
      if (lead.itemId !== itemId) sales.save(lead.id, lead.revision, { ...lead, itemId, ...(lead.itemId && { quote: 0, stage: 'contacted' }) });
      saveState(p, { leadId: lead.id, itemId });
      return { leadId: lead.id, itemId, undo: null };
    });
  }

  function link(a, b, kind) {
    validKey(a); validKey(b);
    const g = graph(), one = resolve(a, g), two = resolve(b, g);
    if (one.key === two.key && kind === 'gop') return null;
    const [from, to] = one.key === two.key ? pair(a, b) : pair(one.key, two.key);
    const refs = [['inbox_link', [from, to]]];
    // Gộp thì bỏ dấu "khác người" cũ giữa hai nhóm.
    const old = kind === 'gop' ? g.different.filter(l => (one.members.includes(l.a) && two.members.includes(l.b)) || (one.members.includes(l.b) && two.members.includes(l.a))) : [];
    refs.push(...old.map(l => ['inbox_link', [l.a, l.b]]));
    return tracked(refs, () => {
      for (const l of old) x.prepare('DELETE FROM inbox_link WHERE a = ? AND b = ?').run(l.a, l.b);
      x.prepare('INSERT INTO inbox_link (a, b, kind, at) VALUES (?,?,?,?) ON CONFLICT(a, b) DO UPDATE SET kind = excluded.kind, at = excluded.at')
        .run(from, to, kind, clock());
    });
  }
  function split(key) {
    validKey(key);
    const rows = x.prepare("SELECT a, b FROM inbox_link WHERE kind = 'gop' AND (a = ? OR b = ?)").all(key, key);
    return tracked(rows.map(r => ['inbox_link', [r.a, r.b]]), () => {
      x.prepare("DELETE FROM inbox_link WHERE kind = 'gop' AND (a = ? OR b = ?)").run(key, key);
    });
  }

  const actions = {
    add,
    sell,
    undo: b => { undo(b.token); return { undo: null }; },
    answered: b => sales.transaction(() => ({ undo: answered(resolve(b.key), clock(), seenUntil(b, clock())) })),
    close: b => sales.transaction(() => ({ undo: close([resolve(b.key)], clock(), seenUntil(b, clock())) })),
    notbuyer: b => ({ undo: notBuyer(resolve(b.key), clock()) }),
    unskip: b => sales.transaction(() => ({ undo: unskip(b.key) })),
    snooze: b => sales.transaction(() => {
      const p = resolve(b.key), at = Number(b.at), now = clock();
      if (!Number.isSafeInteger(at) || at < 0 || (at && (at <= now || at > now + 5 * 365 * DAY))) fail('Chọn giờ hẹn sau lúc này.');
      const values = { nextAt: at, snoozedAt: at ? seenUntil(b, now) : 0, ...(typeof b.note === 'string' && { note: b.note.trim().slice(0, 1000) }) };
      return { undo: tracked(stateRefs(p), () => saveState(p, values)) };
    }),
    item: b => sales.transaction(() => {
      const p = resolve(b.key), itemId = checkItem(b.itemId);
      return { undo: tracked(stateRefs(p), () => saveState(p, { itemId })) };
    }),
    checked: b => sales.transaction(() => {
      const acc = checkAcc(b.acc);
      return { undo: tracked([['inbox_check', [acc]]], () => x.prepare('INSERT INTO inbox_check (acc, at) VALUES (?,?) ON CONFLICT(acc) DO UPDATE SET at = excluded.at').run(acc, clock())) };
    }),
    merge: b => sales.transaction(() => ({ undo: link(b.a, b.b, 'gop') })),
    split: b => sales.transaction(() => ({ undo: split(b.key) })),
    different: b => sales.transaction(() => ({ undo: link(b.a, b.b, 'khac') })),
    clear: b => sales.transaction(() => {
      if (b.tab !== 'xong' && b.tab !== 'ib') fail('Chỉ dọn được mục Đã mời ib hoặc Xong.');
      const now = clock(), { people } = load(now);
      return { undo: close(people.filter(p => p.status === b.tab), now) };
    })
  };

  function post(body) {
    if (!body || !Object.hasOwn(actions, body.action)) fail('Thao tác không hợp lệ.');
    return { ok: true, ...actions[body.action](body) };
  }

  return { get, post, routes: { 'GET /api/inbox': (_, u) => get(u.searchParams), 'POST /api/inbox': post } };
}

module.exports = { createInbox, parsePaste, safeUrl };
