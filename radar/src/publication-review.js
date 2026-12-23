'use strict';

const { strip } = require('./core');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ORIGIN = 'https://www.facebook.com';
const HOST = /^(?:(?:www|m|web)\.)?facebook\.com$/i;
const GROUP = /^[\w.-]+$/;
const POST_BODY = '[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"]';
const ARTICLES = '[role="article"]:not([role="article"] *),article:not(article *)';
const CARD_REF = 'a[href*="/posts/"],a[href*="/permalink/"],a[href*="multi_permalinks="],a[href*="set=pcb."],a[href*="set=gm."]';
const VIEWS = [
  { status: 'ok', path: 'my_posted_content' },
  { status: 'cho_duyet', path: 'my_pending_content' },
  { status: 'tu_choi', path: 'my_declined_content' },
  { status: 'da_go', path: 'my_removed_content' }
];

function facebookUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value).trim());
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && HOST.test(url.hostname)) return url;
  } catch { }
  return null;
}

function publicationLink(value, gid, { allowComment = true } = {}) {
  const url = facebookUrl(value);
  if (!url || (!allowComment && (url.searchParams.has('comment_id') || url.searchParams.has('reply_comment_id')))) return '';
  const direct = url.pathname.match(/^\/groups\/([\w.-]+)\/(?:posts|permalink)\/(\d+)\/?$/i);
  const group = url.pathname.match(/^\/groups\/([\w.-]+)\/?$/i);
  const id = direct?.[2] || (group && url.searchParams.get('multi_permalinks'));
  if (!/^\d+$/.test(id || '') || String(direct?.[1] || group?.[1]).toLowerCase() !== String(gid).toLowerCase()) return '';
  return `${ORIGIN}/groups/${gid}/posts/${id}`;
}

/* Mã bài lấy được từ 1 link trong khung bài. Facebook thật:
   - mốc giờ của bài KHÔNG có href cho tới khi rê chuột → không trông vào nó được
   - ảnh trong bài có link /photo/?fbid=…&set=pcb.<mã bài> (hoặc set=gm.<mã bài>) → chắc chắn nhất
   - link "multi_permalinks=<mã bài>", /groups/<nhóm>/posts/<mã>, /permalink.php?story_fbid=<mã> */
function postIdFromHref(value, gid, { allowComment = false } = {}) {
  const url = facebookUrl(value);
  if (!url) return '';
  if (!allowComment && (url.searchParams.has('comment_id') || url.searchParams.has('reply_comment_id'))) return '';
  const direct = url.pathname.match(/^\/groups\/([\w.-]+)\/(?:posts|permalink)\/(\d+)\/?$/i);
  if (direct) return String(direct[1]).toLowerCase() === String(gid).toLowerCase() || !/^\d+$/.test(direct[1]) ? direct[2] : '';
  const group = url.pathname.match(/^\/groups\/([\w.-]+)\/?$/i);
  if (group && /^\d+$/.test(url.searchParams.get('multi_permalinks') || '')) return url.searchParams.get('multi_permalinks');
  if (/^\/photo(?:\.php)?\/?$/i.test(url.pathname)) return (String(url.searchParams.get('set') || '').match(/^(?:pcb|gm)\.(\d+)$/) || [])[1] || '';
  if (/^\/permalink\.php$/i.test(url.pathname)) return /^\d+$/.test(url.searchParams.get('story_fbid') || '') ? url.searchParams.get('story_fbid') : '';
  return '';
}
const postLink = (gid, id) => /^\d+$/.test(String(id || '')) && GROUP.test(String(gid || '')) ? `${ORIGIN}/groups/${gid}/posts/${id}` : '';
/* chữ bài trên Facebook có thể bị cắt "… Xem thêm" → so phần đầu (đủ dài) với caption đã gửi */
function captionMatch(shown, expected) {
  const raw = String(shown || ''), cut = /(?:…|\.\.\.)?\s*(?:xem thêm|see more)\s*$/i.test(raw);
  const got = normalizedCaption(raw.replace(/(?:…|\.\.\.)?\s*(?:xem thêm|see more)\s*$/i, ''));
  if (!got || !expected) return '';
  if (got === expected) return 'exact';
  if (cut && got.length >= Math.min(24, expected.length) && expected.startsWith(got)) return 'prefix';
  return '';
}

const normalizedCaption = text => strip(String(text || '')).replace(/[^\p{L}\p{N}]+/gu, '');
const needsReview = p => p.status === 'cho_duyet' || p.status === 'khong_ro' || (p.status === 'ok' && !p.link);
const reviewDelay = (p, now) => now - p.postedAt < 6 * HOUR ? HOUR : now - p.postedAt < DAY ? 3 * HOUR : 6 * HOUR;

function cardTime(machine, label, now) {
  const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(machine || '') ? Date.parse(machine) : NaN;
  const unix = /^\d{10}$/.test(machine || '') ? Number(machine) * 1000 : NaN;
  const exact = Number.isFinite(iso) ? iso : unix;
  if (Number.isFinite(exact) && exact > 0 && exact <= now + MINUTE) return { from: exact, until: exact, exact };

  const text = strip(label).replace(/\s+/g, ' ').trim();
  const relative = text.match(/^(\d+)\s*(giay|seconds?|phut|minutes?|gio|hours?|ngay|days?|tuan|weeks?)(?:\s|$)/);
  if (relative) {
    const unit = ({ giay: 1000, phut: MINUTE, gio: HOUR, ngay: DAY, tuan: 7 * DAY })[relative[2]]
      || ({ second: 1000, minute: MINUTE, hour: HOUR, day: DAY, week: 7 * DAY })[relative[2].replace(/s$/, '')];
    return { from: now - (Number(relative[1]) + 1) * unit, until: now - Number(relative[1]) * unit, exact: 0 };
  }
  if (/^(vua xong|just now|bay gio)$/.test(text)) return { from: now - MINUTE, until: now, exact: 0 };
  const date = text.match(/^(\d{1,2})\s*thang\s*(\d{1,2})(?:\s+(\d{4}))?(?:\s+luc\s+(\d{1,2}):(\d{2}))?$/);
  if (!date) return null;
  const [, day, month, year, h, m] = date;
  const y = year ? Number(year) : new Date(now).getFullYear();
  let t = new Date(y, Number(month) - 1, Number(day), Number(h || 0), Number(m || 0));
  if (t.getDate() !== Number(day) || t.getMonth() !== Number(month) - 1 || Number(h || 0) > 23 || Number(m || 0) > 59) return null;
  if (!year && t.getTime() > now + MINUTE) t.setFullYear(y - 1);
  if (t.getTime() > now + MINUTE) return null;
  return { from: t.getTime(), until: t.getTime() + (h ? MINUTE : DAY) - 1, exact: h ? t.getTime() : 0 };
}

function extractCards(articles, messageSelector) {
  const within = (a, e) => e.closest('[role="article"],article') === a;
  return articles.map((a, index) => {
    const messages = [...a.querySelectorAll(messageSelector)].filter(e => within(a, e));
    const links = [...a.querySelectorAll('a')].filter(e => within(a, e)).map(e => {
      const clock = e.querySelector('time[datetime],abbr[data-utime]');
      return {
        href: e.getAttribute('href') ? e.href : '', label: e.getAttribute('aria-label') || e.innerText || '',
        machine: clock?.getAttribute('datetime') || clock?.getAttribute('data-utime') || e.getAttribute('data-utime') || ''
      };
    });
    const reasons = [...a.querySelectorAll('[aria-label],p,[dir="auto"]')].filter(e => within(a, e) && !messages.some(m => m.contains(e)))
      .map(e => e.getAttribute('aria-label') || e.innerText || '')
      .filter(s => /^(lý do(?: từ chối| gỡ bài)?\s*[:：]|reason(?: for (?:declining|removal))?\s*[:：])/i.test(s.trim()));
    return { index, messages: messages.map(e => e.innerText || ''), links, reason: reasons.sort((a, b) => a.length - b.length)[0]?.trim().slice(0, 320) || '' };
  });
}

function cardLink(card, gid, now) {
  const ids = new Map();
  let clock = null;
  for (const item of card.links) {
    const when = cardTime(item.machine, item.label, now);
    if (when && (!clock || (when.exact && !clock.exact))) clock = when;
    const id = item.href ? postIdFromHref(item.href, gid) : '';
    if (!id) continue;
    if (!ids.has(id) || when?.exact || (!ids.get(id) && when)) ids.set(id, when);
  }
  if (ids.size !== 1) return null;
  const [[id, when]] = ids;
  return { link: postLink(gid, id), id, when: when || clock };
}

function matchCard(cards, p, usedIds, status, now) {
  const forms = require('./list-text').shownForms(p.text), expected = forms[0];
  const seen = new Map();
  for (const card of cards) {
    const ref = cardLink(card, p.gid, now);
    if (!ref || usedIds.has(ref.id)) continue;
    const sameId = p.facebookId && ref.id === p.facebookId;
    if (p.facebookId && !sameId) continue;
    if (!sameId) {
      if (expected.length < 16 || !card.messages.some(text => forms.some(form => captionMatch(text, form)))) continue;
      if (!ref.when || ref.when.until < p.postedAt - 5 * MINUTE) continue;
      if (status !== 'ok' && ref.when.from > p.postedAt + DAY) continue;
    }
    seen.set(ref.id, { ...ref, reason: card.reason });
  }
  return seen.size === 1 ? [...seen.values()][0] : null;
}

async function advanceCards(page, articles) {
  const more = page.getByRole('button', { name: /^(Xem thêm bài viết|Tải thêm bài viết|See more posts|Load more posts)$/i }).first();
  const signature = await articles.last().evaluate((el, ref) =>
    [el.querySelector(ref)?.href || '', (el.textContent || '').trim().slice(0, 300)], CARD_REF).catch(() => []);
  const count = await articles.count(), hasMore = await more.isVisible().catch(() => false);
  if (hasMore) await more.click({ timeout: 1200 }).catch(() => {});
  else {
    await articles.last().evaluate(el => {
      el.scrollIntoView({ block: 'end' });
      let container = el.parentElement;
      while (container && !(/auto|scroll/.test(getComputedStyle(container).overflowY) && container.scrollHeight > container.clientHeight + 4)) container = container.parentElement;
      (container || window).scrollBy(0, 300);
    }, undefined, { timeout: 1200 }).catch(() => {});
  }
  const advanced = await page.waitForFunction(({ selector, ref, signature, count }) => {
    const nodes = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
    const last = nodes.at(-1);
    return nodes.length !== count || (last?.querySelector(ref)?.href || '') !== signature[0] ||
      (last?.textContent || '').trim().slice(0, 300) !== signature[1];
  }, { selector: ARTICLES, ref: CARD_REF, signature, count }, { timeout: 1400 }).then(() => true, () => false);
  if (advanced || hasMore || await more.isVisible().catch(() => true)) return { advanced, exhausted: false };
  if (await page.getByRole('progressbar').filter({ visible: true }).count()) return { advanced, exhausted: false };
  const exhausted = await articles.last().evaluate(el => {
    let container = el.parentElement;
    while (container && !(/auto|scroll/.test(getComputedStyle(container).overflowY) && container.scrollHeight > container.clientHeight + 4)) container = container.parentElement;
    const scroller = container || document.scrollingElement;
    return !!scroller && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 4;
  }, undefined, { timeout: 1200 }).catch(() => false);
  return { advanced, exhausted };
}

/* ---------- v4.3: ĐỐI SOÁT THEO NHÓM ----------
   Mỗi acc + mỗi nhóm chỉ mở trang "Nội dung của bạn" 1 lần cho mỗi mục (Đã đăng / Chờ duyệt / Bị từ chối / Đã gỡ),
   đọc hết thẻ bài (cuộn tới khi qua lượt gửi cũ nhất), rồi KHỚP CÙNG LÚC mọi lượt gửi của nhóm đó:
     - mã bài (facebookId lúc gửi) khớp mã thẻ → chắc chắn nhất
     - không có mã: chữ caption khớp (y hệt > cắt "Xem thêm") + giờ trên thẻ hợp với giờ gửi
     - mỗi thẻ chỉ gán cho 1 lượt, mỗi lượt 1 thẻ; ưu tiên khớp mạnh, rồi giờ gần nhất
     - 2 thẻ ngang nhau cho cùng 1 lượt (không phân biệt được) → để lại, không đoán
   Thẻ đã thuộc lượt gửi khác (taken) không bao giờ được gán. */
const VIEW_NOTE = {
  ok: 'Facebook ghi nhận bài trong mục Đã đăng',
  cho_duyet: 'Facebook vẫn ghi nhận bài trong mục Chờ duyệt',
  tu_choi: 'Facebook ghi nhận bài bị từ chối. Chưa thấy lý do trên bài.',
  da_go: 'Facebook ghi nhận bài đã gỡ. Chưa thấy lý do trên bài.'
};
function candidates(cards, p, taken, status, now) {
  const expected = normalizedCaption(p.text), out = [];
  for (const card of cards) {
    const ref = card.ref || cardLink(card, p.gid, now);
    if (!ref || taken.has(ref.id)) continue;
    if (p.facebookId) { if (ref.id === p.facebookId) out.push({ card, ref, strength: 3, gap: 0 }); continue; }
    if (expected.length < 16) continue;
    const kind = card.messages.map(t => captionMatch(t, expected)).sort().find(Boolean);   // 'exact' < 'prefix' theo thứ tự chữ
    if (!kind || !ref.when) continue;
    if (ref.when.until < p.postedAt - 5 * MINUTE) continue;                          // thẻ cũ hơn lượt gửi → bài lần trước
    if (ref.when.from > p.postedAt + (status === 'ok' ? 3 * DAY : DAY)) continue;      // quá xa sau lượt gửi
    const mid = ref.when.exact || (ref.when.from + ref.when.until) / 2;
    out.push({ card, ref, strength: kind === 'exact' ? 2 : 1, gap: Math.abs(mid - p.postedAt), exact: !!ref.when.exact });
  }
  return out;
}
function assignCards(cards, posts, taken, status, now) {
  const pairs = [], result = new Map(), cardUsed = new Set(), ambiguous = new Set();
  for (const p of posts) {
    const list = candidates(cards, p, taken, status, now).sort((a, b) => b.strength - a.strength || a.gap - b.gap);
    // 2 thẻ cùng độ mạnh, giờ không chính xác và cách nhau < 10 phút → không phân biệt được
    if (list.length > 1 && list[0].strength === list[1].strength && !list[0].exact && Math.abs(list[0].gap - list[1].gap) < 10 * MINUTE && list[0].ref.id !== list[1].ref.id) { ambiguous.add(p.id); continue; }
    for (const c of list) pairs.push({ p, ...c });
  }
  pairs.sort((a, b) => b.strength - a.strength || a.gap - b.gap);
  for (const x of pairs) {
    if (result.has(x.p.id) || cardUsed.has(x.ref.id)) continue;
    result.set(x.p.id, { status, facebookId: x.ref.id, link: status === 'ok' ? x.ref.link : '',
      publishedAt: status === 'ok' && x.ref.when?.exact >= x.p.postedAt - 5 * MINUTE ? x.ref.when.exact : 0,
      reason: ['tu_choi', 'da_go'].includes(status) && x.card.reason ? x.card.reason : VIEW_NOTE[status],
      how: x.strength === 3 ? 'mã bài' : x.strength === 2 ? 'chữ + giờ' : 'phần đầu chữ + giờ' });
    cardUsed.add(x.ref.id);
  }
  return { result, ambiguous };
}
async function readView(page, gid, view, posts, checkAccess) {
  const expected = `/groups/${gid}/${view.path}`;
  const unread = { checked: false, cards: 0, withId: 0, reachedOldest: false, parsed: [] };
  const res = await page.goto(ORIGIN + expected + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await checkAccess(page);
  const current = facebookUrl(page.url());
  if (!res?.ok() || !current || current.pathname.replace(/\/$/, '').toLowerCase() !== expected.toLowerCase()) return unread;
  const title = page.getByRole('heading', { name: /^(Nội dung của bạn|Your content)$/i });
  if (!await title.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) return unread;
  const articles = page.locator(ARTICLES).filter({ visible: true });
  const empty = page.getByText(/^(Không có bài viết nào để hiển thị\.?|No posts to show\.?)$/i).first();
  await articles.first().or(empty).first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => { });
  const now = Date.now(), oldest = Math.min(...posts.map(p => p.postedAt));
  const byId = new Map(), observed = new Set();
  const collect = async () => {
    const raw = await articles.evaluateAll(extractCards, POST_BODY);
    for (const c of raw) {
      const ref = cardLink(c, gid, now);
      observed.add(ref?.id || JSON.stringify([c.index, c.messages, c.links]));
      if (ref) byId.set(ref.id, { ...c, ref });
    }
    return raw;
  };
  let raw = await collect();
  // mở "Xem thêm" ở thẻ có phần đầu giống caption của lượt nào đó (tối đa 8 thẻ)
  const prefixes = posts.filter(p => !p.facebookId).map(p => normalizedCaption(p.text)).filter(e => e.length >= 24);
  const expand = async list => {
    let n = 0;
    for (const c of list) {
      if (n >= 8) break;
      const cut = c.messages.some(m => /(?:xem thêm|see more)\s*$/i.test(m) && prefixes.some(e => { const h = normalizedCaption(m.replace(/(?:…|\.\.\.)?\s*(?:xem thêm|see more)\s*$/i, '')); return h.length >= 24 && e.startsWith(h); }));
      if (!cut) continue;
      const more = articles.nth(c.index).getByRole('button', { name: /^(Xem thêm|See more)$/i }).first();
      if (await more.isVisible().catch(() => false)) { await more.click({ timeout: 1500 }).catch(() => { }); n++; }
    }
    if (n) raw = await collect();
  };
  await expand(raw);
  const older = () => [...byId.values()].some(c => c.ref.when?.until && c.ref.when.until < oldest - HOUR);
  let exhausted = false;
  for (let k = 0; k < 12 && raw.length && !older(); k++) {
    const moved = await advanceCards(page, articles);
    exhausted = moved.exhausted;
    if (!moved.advanced) break;
    raw = await collect();
    await expand(raw);
  }
  const reachedOldest = older(), withId = byId.size, cards = observed.size;
  // v5.38.0: đọc được thẻ mà không lấy được mã bài → lưu mẫu 3 thẻ đầu (tối đa 1 lần/giờ) để sửa bộ đọc theo giao diện Facebook mới
  if (cards && !withId && Date.now() - (readView.sampledAt || 0) > HOUR) {
    readView.sampledAt = Date.now();
    try {
      const html = await articles.evaluateAll(list => list.slice(0, 3).map(el => el.outerHTML.replace(/<script[\s\S]*?<\/script>/gi, '')).join('\n<!-- ===== THẺ TIẾP ===== -->\n'));
      const dir = require('node:path').join(require('./data-dir').resolveDataDir(), 'post-shots');
      require('node:fs').mkdirSync(dir, { recursive: true });
      require('node:fs').writeFileSync(require('node:path').join(dir, `doi-soat-the-${gid}-${view.path.replace(/\W+/g, '_')}-${Date.now()}.html`), `<!-- ${page.url()} -->\n` + html);
    } catch { }
  }
  const trulyEmpty = cards === 0 && await empty.isVisible().catch(() => false);
  const checked = trulyEmpty || (withId > 0 && (reachedOldest || exhausted));
  return { checked, cards, withId, reachedOldest, parsed: [...byId.values()] };
}
/* posts: các lượt cần đối soát của CÙNG acc + CÙNG nhóm. Trả Map(id → kết quả) + ghi chú cho lượt chưa thấy */
async function readGroupStatuses(page, gid, posts, taken, checkAccess, stopped = () => false) {
  const out = new Map();
  if (!GROUP.test(gid)) { for (const p of posts) out.set(p.id, { note: 'Mã nhóm không hợp lệ' }); return { results: out, complete: false }; }
  let left = posts.slice(), read = 0, unparsed = 0;
  const used = new Set(taken);
  for (const view of VIEWS) {
    if (!left.length) break;
    if (stopped()) break;
    const { checked, cards, withId, parsed } = await readView(page, gid, view, left, checkAccess);
    if (checked) read++;
    else if (!withId) unparsed += cards;
    const { result, ambiguous } = assignCards(parsed, left, used, view.status, Date.now());
    for (const [id, r] of result) { out.set(id, r); used.add(r.facebookId); }
    for (const id of ambiguous) if (!out.has(id)) out.set(id, { note: 'Có 2 bài giống nhau trong nhóm, chưa phân biệt được lượt nào – em mở nhóm kiểm tra' , ambiguous: true });
    left = left.filter(p => !result.has(p.id));
  }
  const complete = read === VIEWS.length;
  const note = complete ? 'Không thấy bài trong Đã đăng / Chờ duyệt / Bị từ chối / Đã gỡ của nhóm'
    : unparsed ? `Đọc được ${unparsed} thẻ nhưng không lấy được mã bài. App sẽ kiểm tra lại sau.`
    : read ? 'Chỉ đọc được một phần trang Nội dung của bạn. App sẽ kiểm tra lại sau.' : 'Chưa đọc được trang Nội dung của bạn trên Facebook.';
  for (const p of left) if (!out.get(p.id)?.ambiguous) out.set(p.id, { note, notFound: complete });
  return { results: out, complete };
}
async function readPublicationStatus(page, p, usedIds, checkAccess, stopped = () => false) {
  const { results } = await readGroupStatuses(page, p.gid, [p], usedIds, checkAccess, stopped);
  return results.get(p.id) || { note: 'Đã dừng kiểm tra' };
}

module.exports = { publicationLink, postIdFromHref, postLink, captionMatch, normalizedCaption, needsReview, readPublicationStatus, readGroupStatuses, assignCards, reviewDelay, cardTime, matchCard };
