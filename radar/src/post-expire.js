'use strict';
/* XOÁ BÀI QUÁ 1 THÁNG. Long chỉ giữ bài của mình trong 30 ngày. Mặc định tắt, Long tự bật ở tab Đối soát.
   Xoá trên Facebook thì không lấy lại được, nên phải khớp đủ bốn điều mới bấm: đúng link Radar đã lưu, đúng chữ đã đăng,
   menu là menu của bài mình (không có Báo cáo hay Gỡ bài của quản trị viên), và hộp hỏi lại đúng là hỏi xoá bài.
   Thiếu một điều thì bỏ qua, ghi lý do, để Long tự xoá. Mỗi acc tối đa 10 bài một ngày, chỉ chạy lúc acc rảnh. */
const accHealth = require('./acc-health');
const accLimits = require('./acc-limits');
const { inPageComments } = require('./comments');
const { publicationLink, captionMatch, normalizedCaption } = require('./publication-review');

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const KEEP = 30 * DAY, PER_DAY = 10, GAP = [25 * MINUTE, 60 * MINUTE];
const RETRY = 3 * DAY, TRIES = 3;
const ASKED = 7 * DAY;
const CALM = 7 * DAY;      // vừa bị Facebook cảnh báo thì một tuần không xoá
const FAILS = 3;           // ba bài liền không xoá được thì nghỉ một ngày, có thể Facebook đổi giao diện
const minuteOf = t => new Date(t).getHours() * 60 + new Date(t).getMinutes();
const between = ([a, b]) => a + Math.random() * (b - a);
const wait = (page, a, b) => page.waitForTimeout(between([a, b]));

function table(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS post_expire (postId INTEGER PRIMARY KEY, acc TEXT, state TEXT DEFAULT '', tries INTEGER DEFAULT 0,
    nextAt INTEGER DEFAULT 0, at INTEGER DEFAULT 0, note TEXT DEFAULT '')`);
}

/* Bài đã lên quá 30 ngày mà chưa xoá. Món đã bán trước, rồi bài cũ nhất.
   Khách vừa hỏi mua dưới bài trong 7 ngày thì để lại, kẻo mất chỗ đang nói chuyện. */
const LIVE = `COALESCE(NULLIF(p.publishedAt, 0), p.postedAt)`;
const SOLD = `(j.id IS NULL OR j.status = 'daban' OR COALESCE((SELECT i.status = 'Đã bán' FROM items i WHERE i.id = p.itemId), 0))`;
const FROM = `FROM ppost p LEFT JOIN pjob j ON j.id = p.jobId LEFT JOIN post_expire e ON e.postId = p.id
  WHERE p.acc = ? AND p.status = 'ok' AND p.link != '' AND ${LIVE} < ?
  AND NOT EXISTS (SELECT 1 FROM pcmt c WHERE c.postId = p.id AND c.buyer = 1 AND c.seenAt > ?)`;
const OPEN = ` AND COALESCE(e.state, '') = ''`, since = now => [now - KEEP, now - ASKED];
const candidates = (x, acc, now, limit, due = false) => x.prepare(`SELECT p.id, p.acc, p.gid, p.groupName, p.link, p.text, ${LIVE} at, ${SOLD} sold,
    COALESCE(NULLIF(p.title, ''), j.title, '') title, COALESCE(e.tries, 0) tries ${FROM}${OPEN} ${due ? 'AND COALESCE(e.nextAt, 0) <= ?' : ''}
  ORDER BY sold DESC, at, p.id LIMIT ?`).all(...[acc, ...since(now), ...(due ? [now] : []), limit]);

const today = (x, acc, now) => x.prepare("SELECT COUNT(*) n, MAX(t) t FROM pact WHERE acc = ? AND kind = 'del' AND t >= ?").get(acc, new Date(now).setHours(0, 0, 0, 0));
/* Vì sao lúc này acc chưa được xoá. '' là được. */
function heldWhy(st, acc, s, now) {
  const x = st.x;
  if (st.paused(acc, s)) return 'acc đang nghỉ';
  if (x.prepare("SELECT 1 FROM acc_event WHERE acc = ? AND kind IN ('facebook','login') AND t > ? LIMIT 1").get(acc, now - CALM)) return 'Facebook vừa cảnh báo trong 7 ngày';
  if (accLimits.level(accLimits.measure(x, acc, now - 7 * DAY, now + 1).blocked) === 'heavy') return 'acc đang bị chặn nhiều';
  const last = x.prepare('SELECT state, at FROM post_expire WHERE acc = ? ORDER BY at DESC, postId DESC LIMIT ?').all(acc, FAILS);
  if (last.length === FAILS && last[0].at > now - DAY && last.every(r => r.state === '' || r.state === 'bo')) return FAILS + ' bài liền chưa xoá được, mai thử lại';
  return '';
}

/* Gọi trong nhịp chung của máy đăng khi acc rảnh. */
function tick(eng, r, s, now = Date.now()) {
  const st = eng.store, acc = r.acc.id;
  if (!s.expireOn || r.busy || r.queue.length || now < (r.nextExpire || 0) || minuteOf(now) < s.win[0] || minuteOf(now) > s.win[1]) return;
  const done = today(st.x, acc, now);
  if (done.t && now - done.t < GAP[0]) return;
  r.nextExpire = now + 10 * MINUTE;
  if (done.n >= PER_DAY || heldWhy(st, acc, s, now) || !candidates(st.x, acc, now, 1, true).length) return;
  r.nextExpire = now + between(GAP);
  r.enqueue({ kind: 'expire', id: 0 });
}

const DELETE = /^(?:x[oó][aá]|xoá) bài viết$|^chuyển (?:bài viết )?vào thùng rác$|^delete post$|^move to trash$/i;
const NOT_MINE = /^(?:báo cáo|gỡ bài|chặn|cấm|report|remove post|ban |block )/i;
const ASK = /(?:xóa|xoá) bài viết|chuyển.{0,20}thùng rác|delete (?:this )?post|move.{0,20}trash/i;
const firstLine = text => String(text || '').normalize('NFC').split('\n').map(s => s.trim()).find(Boolean) || '';

/* Trang đang mở đúng link của bài. Trả '' khi đã bấm xoá, hoặc lý do không bấm. */
async function removeOwn(page, link, text, allowed) {
  const view = await page.evaluate(inPageComments, link);
  if (!view.confirmed) return 'chưa nhận ra đúng khung bài';
  const expected = normalizedCaption(text);
  if (!expected || !view.messages.some(m => captionMatch(m, expected))) return 'chữ trên bài khác chữ Radar đã đăng';
  const scope = page.locator('[role="dialog"]:has([data-lcr-post]), [role="dialog"][data-lcr-post]').last();
  const area = await scope.count() ? scope : page.locator('[data-lcr-post]');
  const more = area.getByRole('button', { name: /^(?:hành động (?:với|đối với|cho) bài viết này|actions for this post)$/i }).filter({ visible: true });
  if (await more.count() !== 1) return 'không thấy nút ba chấm của bài';
  await more.click();
  await wait(page, 900, 1800);
  const items = page.locator('[role="menu"] [role="menuitem"]').filter({ visible: true });
  const names = (await items.allInnerTexts()).map(firstLine), picks = names.flatMap((name, i) => DELETE.test(name) ? [i] : []);
  const leave = async why => { await page.keyboard.press('Escape').catch(() => { }); return why; };
  if (names.some(name => NOT_MINE.test(name))) return leave('menu không phải của bài mình');
  if (picks.length !== 1) return leave('menu không có mục Xoá bài viết');
  await items.nth(picks[0]).click();
  await wait(page, 900, 1800);
  const ask = page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).filter({ hasText: ASK })
    .getByRole('button', { name: /^(?:xóa|xoá|chuyển|delete|move)$/i }).filter({ visible: true });
  if (await ask.count() !== 1) return leave('không thấy đúng hộp hỏi xoá bài');
  if (!allowed()) return leave('vừa dừng');
  await ask.click();
  return '';
}

async function run(r) {
  const { checkWarn, isGone } = require('./poster');
  const { pageText } = require('./fb-warning');
  const st = r.st, x = st.x, acc = r.acc.id, start = Date.now();
  const allowed = () => { const s = st.settings(); return s.on && s.expireOn && !r.stopFlag && !r.eng.updating && !st.paused(acc, s); };
  if (!allowed() || heldWhy(st, acc, st.settings(), start) || today(x, acc, start).n >= PER_DAY) return;
  const p = candidates(x, acc, start, 1, true)[0];
  if (!p) return;
  const where = `"${p.title || 'Bài cũ'}" ở nhóm ${p.groupName || p.gid}`;
  const save = (state, note, tries = p.tries) => x.prepare('INSERT OR REPLACE INTO post_expire (postId, acc, state, tries, nextAt, at, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, acc, state, tries, state ? 0 : Date.now() + RETRY, Date.now(), note);
  const fail = why => {
    const tries = p.tries + 1;
    save(tries >= TRIES ? 'bo' : '', why, tries);
    r.log('warn', `Chưa xoá được bài cũ ${where}: ${why}`);
  };
  const link = publicationLink(p.link, p.gid);
  if (!link) return fail('link bài không đúng dạng');
  r.phase = 'Xoá bài quá 1 tháng: ' + (p.groupName || p.gid);
  const page = await r.launch().then(() => r.page);
  // 'con' là bài còn đó, 'mat' là Facebook báo không còn, chữ khác là lý do chưa mở được.
  const open = async () => {
    const res = await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await wait(page, 3000, 6000);
    await checkWarn(page);
    if (await isGone(page)) return 'mat';
    return res?.ok() && publicationLink(page.url(), p.gid) === link ? 'con' : 'link mở ra trang khác';
  };
  let clicked = false;
  try {
    const seen = await open();
    if (seen === 'mat') return save('mat', 'Bài không còn trên Facebook');
    if (seen !== 'con') return fail(seen);
    const before = { before: await pageText(page) };
    const why = await removeOwn(page, link, p.text, () => {
      if (!allowed()) return false;
      st.act(acc, 'del');   // tính vào mức ngày trước khi bấm, kẻo app tắt giữa chừng thì đếm thiếu
      return clicked = true;
    });
    if (why === 'vừa dừng') return;
    if (why) return fail(why);
    await wait(page, 4000, 8000);
    await checkWarn(page, before);
    if (await open() === 'con' && (await page.evaluate(inPageComments, link)).confirmed) return fail('đã bấm xoá nhưng bài còn hiện');
    save('xong', '');
    r.log('info', `Đã xoá bài quá 1 tháng ${where}`);
  } catch (e) {
    fail(e.blocked ? 'Facebook cảnh báo' : clicked ? 'đã bấm xoá, chưa đọc lại được trang' : 'không mở được bài');
    if (e.blocked) throw e;
  }
}

function report(store, now = Date.now()) {
  const x = store.x, s = store.settings(), soon = [], stuck = [];
  const accounts = s.accs.map(a => {
    const count = x.prepare(`SELECT COUNT(*) n ${FROM}${OPEN}`).get(a.id, ...since(now)).n;
    for (const p of candidates(x, a.id, now, 5)) soon.push({ title: p.title, group: p.groupName || p.gid, acc: a.name, at: p.at, link: p.link, sold: !!p.sold });
    return { name: a.name, waiting: count, today: today(x, a.id, now).n, why: s.expireOn && count ? heldWhy(store, a.id, s, now) : '' };
  });
  for (const r of x.prepare(`SELECT p.link, p.title, p.gid, p.groupName, p.acc, e.note, e.state FROM post_expire e JOIN ppost p ON p.id = e.postId
    WHERE e.state = 'bo' OR (e.state = '' AND e.tries > 0) ORDER BY e.state DESC, e.at DESC LIMIT 20`).all())
    stuck.push({ title: r.title, group: r.groupName || r.gid, acc: store.accName(r.acc, s), link: r.link, note: r.note, final: r.state === 'bo' });
  const done = x.prepare("SELECT COUNT(*) n FROM post_expire WHERE state = 'xong' AND at > ?").get(now - 30 * DAY).n;
  return { on: s.expireOn, auto: s.on, days: KEEP / DAY, perDay: PER_DAY, accounts, soon: soon.sort((a, b) => b.sold - a.sold || a.at - b.at), stuck, done };
}
function set(store, on) {
  if (typeof on !== 'boolean') throw Object.assign(Error('Chọn bật hoặc tắt'), { http: 400 });
  store.db.saveSettings({ postExpireOn: on });
  return report(store);
}

module.exports = { table, tick, run, report, set, removeOwn, candidates, heldWhy, PER_DAY };
