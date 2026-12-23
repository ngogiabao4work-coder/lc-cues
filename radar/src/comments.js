'use strict';
/* v1.9 – đọc BÌNH LUẬN dưới 1 bài Facebook (trang bài đã mở sẵn trong `page`).
   Facebook hay đổi giao diện nên đọc theo nhiều cách (nhãn aria "Bình luận của …", vai trò article lồng nhau). Không đọc được thì trả mảng rỗng, không báo lỗi. */

function inPageComments(publication = null) {
  /* v1.9.1 – theo trang Facebook thật (mẫu 09/11): mỗi bình luận là role="article", aria-label = "Bình luận dưới tên <Tên> vào 2 phút trước"
     (phản hồi: "Phản hồi bình luận của A dưới tên <Tên>…"). Tên nằm trong link /groups/…/user/<mã>/, nội dung nằm trong span[lang] (không phải nút "Theo dõi"). */
  const T = el => (el.innerText || el.textContent || '').replace(/​/g, '').trim();
  const LAB = /^(bình luận|binh luan|comment|phản hồi|reply|trả lời)/i;
  const ARTICLE = '[role="article"]';
  const isComment = a => LAB.test((a.getAttribute('aria-label') || '').trim());
  const articles = [...document.querySelectorAll(ARTICLE)];
  if (publication) {
    for (const attr of ['data-lcr-comment', 'data-lcr-post', 'data-lcr-comment-box', 'data-lcr-open-comment']) {
      document.querySelectorAll('[' + attr + ']').forEach(a => a.removeAttribute(attr));
    }
  }
  const arts = articles.filter(isComment);
  const TIME = /(vừa xong|\d+\s?(giây|phút|giờ|ngày|tuần|tháng|năm|[smhdwy])\b)/i;
  const own = (a, el) => el.closest('[role="article"]') === a;          // phần tử thuộc CHÍNH bình luận này (không phải phản hồi lồng bên trong)
  const hrefs = a => [...a.querySelectorAll('a[href]')].filter(x => own(a, x));
  function postRef(href) {
    try {
      const u = new URL(href, location.href);
      const m = u.pathname.match(/^\/groups\/([\w.-]+)\/(?:posts|permalink)\/(\d+)\/?$/i);
      if (!m || !/^https:\/\/(?:(?:www|m|web)\.)?facebook\.com$/.test(u.origin)) return null;
      return { key: m[1].toLowerCase() + '/' + m[2], commentId: u.searchParams.get('comment_id'), replyId: u.searchParams.get('reply_comment_id') };
    } catch { return null; }
  }
  function profile(link) {
    const u = new URL(link.href);
    if (!/^https:\/\/(?:(?:www|m|web)\.)?facebook\.com$/.test(u.origin)) return '';
    const id = u.pathname.match(/^\/groups\/[\w.-]+\/user\/(\d+)\/?$/i)?.[1]
      || (u.pathname === '/profile.php' && u.searchParams.get('id'));
    if (/^\d+$/.test(id || '')) return id;
    const slug = u.pathname.match(/^\/([a-z0-9.]{3,})\/?$/i)?.[1]?.toLowerCase();
    return slug && !/^(groups|photo|watch|reel|share|hashtag|events|pages|story\.php|permalink\.php|login|profile\.php|marketplace|facebook)$/.test(slug) ? slug : '';
  }
  const nameKey = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const expected = publication && postRef(publication);
  // Mã bài có thể nằm ở link bài, link ghim trong nhóm hoặc link album ảnh.
  const storyKey = href => {
    try {
      const u = new URL(href, location.href);
      if (!/^https:\/\/(?:(?:www|m|web)\.)?facebook\.com$/.test(u.origin) || u.searchParams.has('comment_id') || u.searchParams.has('reply_comment_id')) return '';
      const direct = postRef(u.href);
      if (direct) return direct.key;
      const group = u.pathname.match(/^\/groups\/([\w.-]+)\/?$/i);
      const pinned = u.searchParams.get('multi_permalinks');
      if (group && /^\d+$/.test(pinned || '')) return group[1].toLowerCase() + '/' + pinned;
      if (!/^\/photo(?:\.php)?\/?$/i.test(u.pathname)) return '';
      return (String(u.searchParams.get('set') || '').match(/^(?:pcb|gm)\.(\d+)$/) || [])[1] || '';
    } catch { return ''; }
  };
  const dialogOf = a => a.closest('[role="dialog"]');
  const mainOf = a => a.closest('[role="main"], main');
  const surfaceOf = a => dialogOf(a) || mainOf(a);
  const visible = a => {
    const r = a.getBoundingClientRect();
    return r.width > 0 && r.height > 0 &&
      (a.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? getComputedStyle(a).visibility === 'visible');
  };
  const stories = new Map();
  if (expected) {
    for (const a of articles) if (!isComment(a)) stories.set(a, { matches: 0, foreign: false });
    const id = expected.key.split('/')[1];
    for (const a of stories.keys()) {
      const keys = hrefs(a).map(l => storyKey(l.href)).filter(Boolean);
      if (!keys.length) continue;
      const matches = keys.filter(k => k === expected.key || k === id || k.split('/').at(-1) === id).length;   // nhóm có tên riêng: link ghi /groups/<tên>/posts/<mã>
      for (let story = a; stories.has(story); story = story.parentElement?.closest(ARTICLE)) {
        const entry = stories.get(story);
        entry.matches += matches;
        entry.foreign ||= keys.length > matches;
      }
    }
  }
  const identified = [...stories].filter(([, info]) => info.matches > 0);
  const candidates = new Set(identified.filter(([a, info]) => !info.foreign && visible(a)).map(([a]) => a));
  const roots = [...candidates].filter(a => {
    for (let parent = a.parentElement?.closest(ARTICLE); parent; parent = parent.parentElement?.closest(ARTICLE)) {
      if (candidates.has(parent) && surfaceOf(parent) === surfaceOf(a)) return false;
    }
    return true;
  });
  const rank = a => dialogOf(a) ? 2 : mainOf(a) ? 1 : 0;
  const area = a => { const r = a.getBoundingClientRect(); return r.width * r.height; };
  roots.sort((a, b) => rank(b) - rank(a) || area(b) - area(a));
  let root = roots[0];
  const samePage = expected && postRef(location.href)?.key.split('/').at(-1) === expected.key.split('/').at(-1);
  if (!root && !identified.length && samePage && /^\/groups\/[\w.-]+\/posts\/\d+\/?$/i.test(location.pathname)) {
    const insideMain = [...stories].filter(([a]) => mainOf(a));
    if (insideMain.length === 1 && !insideMain[0][1].foreign && visible(insideMain[0][0])) root = insideMain[0][0];
    // v4.3.8: Facebook thật (đã đăng nhập) mở bài thành hộp thoại "Bài viết của <tên>"; nội dung bài trong hộp thoại KHÔNG phải role=article.
    // Trang còn có hộp thoại Messenger (link /messages/, có ô gõ) → tuyệt đối không nhận.
    if (!root) {
      const id = expected.key.split('/')[1], gid = expected.key.split('/')[0];
      const postDialogs = [...document.querySelectorAll('[role="dialog"]')].filter(d => visible(d)
        && !d.querySelector('a[href*="/messages/"]') && !/messenger|đoạn chat|chats?\b/i.test(d.getAttribute('aria-label') || ''));
      const info = postDialogs.map(d => {
        const links = [...d.querySelectorAll('a[href]')].filter(l => !(l.closest(ARTICLE) && isComment(l.closest(ARTICLE))));
        const keys = links.map(l => storyKey(l.href)).filter(Boolean).map(k => k.split('/').at(-1));
        const head = (d.querySelector('h1, h2, [role="heading"]')?.textContent || '').trim();
        const box = [...d.querySelectorAll('[role="textbox"][contenteditable="true"]')].some(t => /^(bình luận|viết bình luận|comment|write a comment)/i.test((t.getAttribute('aria-label') || t.getAttribute('aria-placeholder') || '').trim()));
        return { d, hasId: keys.includes(id), foreign: keys.some(k => k !== id), group: links.some(l => { try { return new URL(l.href).pathname.toLowerCase().startsWith('/groups/' + gid); } catch { return false; } }),
          postHead: /^(bài viết của|.+['’]s post$|post by)/i.test(head), box };
      }).filter(x => !x.foreign);
      // v4.3.9: FB lồng 2 hộp thoại "Bài viết của …" (1208×816 chứa 700×752) → cùng 1 bài; chỉ giữ hộp thoại TRONG CÙNG.
      const nested = info.filter(x => !info.some(o => o !== x && x.d.contains(o.d)));
      info.length = 0; info.push(...nested);
      const byId = info.filter(x => x.hasId);
      const byHead = info.filter(x => x.postHead && x.box);
      const pick = byId.length === 1 ? byId[0] : !byId.length && byHead.length === 1 ? byHead[0] : null;
      if (pick) {
        const inner = [...stories.keys()].filter(a => pick.d.contains(a) && !a.parentElement?.closest(ARTICLE));
        root = inner.length === 1 ? inner[0] : pick.d;
      }
    }
  }
  root?.setAttribute('data-lcr-post', '');
  if (root) {
    const surface = surfaceOf(root);
    const mark = (attr, selector, label) => {
      const allowed = [...(surface || document).querySelectorAll(selector)].filter(el =>
        visible(el) && surfaceOf(el) === surface && label(el) && !(el.closest(ARTICLE) && isComment(el.closest(ARTICLE))));   // ô gõ có nhãn "Bình luận dưới tên …" giống nhãn bình luận – chỉ loại ô nằm TRONG một bình luận (ô phản hồi)
      const inner = allowed.filter(el => root.contains(el));
      const external = samePage ? allowed.filter(el => !el.closest(ARTICLE) && !el.closest('[role="feed"]')) : [];
      const matches = inner.length ? inner : external;
      if (matches.length === 1) matches[0].setAttribute(attr, '');
    };
    const composer = /^(viết bình luận|bình luận|write a comment|comment)/i;
    mark('data-lcr-comment-box', '[role="textbox"][contenteditable="true"]', el => composer.test(el.getAttribute('aria-label') || ''));
    mark('data-lcr-open-comment', '[role="button"], button', el => /^(viết bình luận|bình luận|write a comment|comment)$/i.test(el.getAttribute('aria-label') || T(el)));
  }
  const diagnostics = !root && publication ? {
    url: location.href, dialog: !!document.querySelector('[role="dialog"]'), articles: articles.length,
    allArticles: articles.slice(0, 12).map(a => ({ ariaLabel: (a.getAttribute('aria-label') || '').slice(0, 60), comment: isComment(a), inDialog: !!dialogOf(a), inMain: !!mainOf(a), links: a.querySelectorAll('a[href]').length })),
    dialogs: [...document.querySelectorAll('[role="dialog"]')].slice(0, 6).map(d => { const r = d.getBoundingClientRect(); return { label: (d.getAttribute('aria-label') || '').slice(0, 50), head: (d.querySelector('h1, h2, [role="heading"]')?.textContent || '').trim().slice(0, 50), w: Math.round(r.width), h: Math.round(r.height), visible: visible(d), messenger: !!d.querySelector('a[href*="/messages/"]'), textboxes: [...d.querySelectorAll('[role="textbox"]')].map(t => (t.getAttribute('aria-label') || t.getAttribute('aria-placeholder') || '').slice(0, 40)), links: d.querySelectorAll('a[href]').length, idLinks: [...d.querySelectorAll('a[href]')].map(l => storyKey(l.href)).filter(Boolean).slice(0, 5) }; }),
    dialogLinks: [...(document.querySelector('[role="dialog"]')?.querySelectorAll('a[href]') || [])].slice(0, 25).map(l => { try { const u = new URL(l.href); return u.pathname + (u.searchParams.get('set') ? '?set=' + u.searchParams.get('set') : '') + (u.searchParams.get('multi_permalinks') ? '?mp=' + u.searchParams.get('multi_permalinks') : ''); } catch { return ''; } }),
    candidates: identified.map(([a, info]) => {
      const r = a.getBoundingClientRect();
      return { ariaLabel: a.getAttribute('aria-label') || '', nested: !!a.parentElement?.closest(ARTICLE),
        inMain: !!mainOf(a), inDialog: !!dialogOf(a), width: Math.round(r.width), height: Math.round(r.height), links: info.matches };
    })
  } : null;
  const owner = root && [...stories].filter(([a, info]) => (a === root || (root.contains(a) && info.matches > 0)) && !info.foreign)
    .flatMap(([a]) => hrefs(a)).find(l => l.closest('h1,h2,h3,h4,[role="heading"]') && profile(l) && T(l))
    // khung bài là hộp thoại: người đăng là link hồ sơ đầu tiên trong tiêu đề bài, ngoài mọi bình luận
    || (root && !root.matches(ARTICLE) ? [...root.querySelectorAll('a[href]')].find(l => !(l.closest(ARTICLE) && isComment(l.closest(ARTICLE))) && l.closest('h1,h2,h3,h4,[role="heading"],strong') && profile(l) && T(l)) : null);
  const ownerId = owner ? profile(owner) : '';
  const seen = new Set(), out = [], ownComments = [];
  let unread = false;
  for (const [slot, a] of arts.slice(0, 150).entries()) {
    const lab = (a.getAttribute('aria-label') || '').trim();
    // tên: sau "dưới tên" (hoặc "của / by"), bỏ phần thời gian phía sau
    let name = '';
    const m = lab.match(/dưới tên\s+(.+)$/i) || lab.match(/(?:của|bởi|by)\s+(.+)$/i);
    if (m) name = m[1].replace(/\s+(vào|cách đây|lúc|about|on)\s+.*$/i, '').replace(/\s+\d+\s?(giây|phút|giờ|ngày|tuần|tháng|năm|seconds?|minutes?|hours?|days?|weeks?|months?|years?|[smhdwy])\s*(trước|ago)?$/i, '').replace(/\s+(to|cho|tới)\s+.*'s comment$/i, '').trim();
    const links = hrefs(a);
    const refs = expected ? links.map(l => postRef(l.href)).filter(Boolean) : [];
    const sameId = ref => !!expected && ref.key.split('/').at(-1) === expected.key.split('/').at(-1);   // so theo mã bài, nhóm có thể ghi bằng tên riêng
    const permalink = refs.find(ref => sameId(ref) && /^\d+$/.test(ref.replyId || ref.commentId || ''));
    const parent = a.parentElement?.closest(ARTICLE);
    if (publication) {
      if (!root || !visible(a) || surfaceOf(a) !== surfaceOf(root) || refs.some(ref => !sameId(ref) && (ref.commentId || ref.replyId))) continue;
      let parentPost = parent;
      while (parentPost && isComment(parentPost)) parentPost = parentPost.parentElement?.closest(ARTICLE);
      if (parentPost && parentPost !== root && !root.contains(parentPost)) continue;
      // v4.2: chỉ nhận bình luận có link comment_id thuộc ĐÚNG bài này. Trước đây nhận cả bình luận "nằm trong khung bài" → đọc nhầm bình luận bài khác
      if (!permalink) { if (root?.contains(a)) unread = true; continue; }
    }
    const au = publication ? links.find(x => profile(x) && name && nameKey(T(x)) === nameKey(name))
      : links.find(x => /\/user\/\d+|profile\.php\?id=\d+|facebook\.com\/(?!groups\/|photo|watch|reel|share|hashtag|events|pages\/|story\.php|permalink\.php)[A-Za-z0-9.]{3,}\/?(\?|$)/.test(x.href) && T(x));
    if (!name && au) name = T(au);
    let authorId = '';
    if (publication) {
      authorId = au ? profile(au) : '';
      if (!authorId && (!permalink || !/(ẩn danh|anonymous)/i.test(name))) { unread = true; continue; }
    } else if (au) { const mm = au.href.match(/\/user\/(\d+)/) || au.href.match(/profile\.php\?id=(\d+)/); authorId = mm ? mm[1] : ''; }
    const tA = links.find(x => TIME.test(T(x)) && T(x).length < 30);
    const tl = tA ? T(tA) : '';
    // nội dung: ưu tiên khối có thuộc tính lang (Facebook gắn cho phần chữ bình luận); bỏ chữ trong link (tên, giờ) và nút ("Theo dõi", "Thích", "Phản hồi")
    let text = '';
    const langs = [...a.querySelectorAll('[lang]')].filter(x => own(a, x) && !x.closest('a, button, [role="button"]') &&
      (!publication || !a.contains(x.parentElement?.closest('[lang]')) || x.parentElement.closest('[lang]') === a));
    if (langs.length) text = langs.map(T).filter(Boolean).join('\n');
    if (!text) {
      const blocks = [...a.querySelectorAll('div[dir="auto"], span[dir="auto"]')].filter(b => own(a, b) && !b.closest('a, button, [role="button"]') &&
        (!publication || !b.querySelector('[role="article"], [role="button"], button')));
      for (const b of blocks) { const t = T(b); if (t.length > text.length && t !== name) text = t; }
    }
    if ((!publication || !au) && name && text.startsWith(name + ' ')) text = text.slice(name.length + 1).trim();
    if (!text || !name || text === name) { unread = true; continue; }
    const id = permalink?.replyId || permalink?.commentId || '';
    const key = publication ? id || JSON.stringify([authorId, name, text]) : name + '|' + text.slice(0, 80);
    if (seen.has(key)) continue; seen.add(key);
    const reply = publication ? !!(permalink?.replyId || (parent && isComment(parent)) || /^(phản hồi|reply|trả lời)/i.test(lab)) : !!parent;
    const target = publication ? String(slot) : '';
    const comment = { author: name.slice(0, 80), authorId, text: text.slice(0, 1200), time: tl, lab: lab.slice(0, 160), reply, ...(publication && { order: slot }) };
    if (publication && authorId && authorId === ownerId) {
      ownComments.push({ ...comment, id, parentId: permalink?.replyId ? permalink.commentId || '' : '' });
      continue;
    }
    if (target) a.setAttribute('data-lcr-comment', target);
    out.push(publication ? { ...comment, id, target, parentId: permalink?.replyId ? permalink.commentId || '' : '' } : comment);
  }
  return publication ? { comments: out, ownComments, confirmed: !!root,
    messages: [...(root?.querySelectorAll('[data-ad-preview="message"],[data-ad-comet-preview="message"],[data-ad-rendering-role="story_message"]') || [])].map(m => m.innerText || ''), unread, diagnostics } : out;
}

const { openReplies } = require('./comment-replies');
async function readComments(page, { expand = 3, wait = 6000, publication = null, waiting = null } = {}) {
  try {
    await page.waitForSelector('[role="article"]', { timeout: wait }).catch(() => { });
    let result = publication ? await page.evaluate(inPageComments, publication) : null;
    const scope = publication ? ':is([data-lcr-post], [data-lcr-comment]) ' : '';
    const selector = ['div[role="button"]', 'span[role="button"]'].map(s => scope + s).join(', ');
    for (let i = 0; i < expand; i++) {
      const more = page.locator(selector).filter({ hasText: /^(xem thêm bình luận|xem các bình luận trước|view more comments|view previous comments|xem \d+ bình luận khác|view \d+ more comments)/i }).first();
      if (!(await more.count().catch(() => 0))) break;
      await more.click({ timeout: 2000 }).catch(() => { });
      await page.waitForTimeout(900 + Math.floor(Math.random() * 700));
      if (publication) result = await page.evaluate(inPageComments, publication);
    }
    if (publication && waiting && result.confirmed) {
      const targets = waiting(result).map(c => c.target);
      if (targets.length && await openReplies(page, targets)) result = await page.evaluate(inPageComments, publication);
    }
    return publication ? result : await page.evaluate(inPageComments);
  } catch { return publication ? { comments: [], confirmed: false, unread: true } : []; }
}
module.exports = { readComments, inPageComments };
