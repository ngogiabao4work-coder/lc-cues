'use strict';
/* ƯỚC TÍNH FACEBOOK ĐANG CHẶN MỖI ACC BAO NHIÊU. Facebook không công bố con số này nên Radar tự đo:
   với mỗi bài acc này đã gửi, xem nhóm đó bình thường cho lên bao nhiêu phần trăm (bài của acc khác 14 ngày qua,
   cộng bài của chính acc này trong 30 ngày trước đó). Cộng lại ra số bài ĐÁNG RA lên, so với số bài THẬT SỰ lên.
   Nhóm duyệt gắt với mọi người có tỷ lệ thấp sẵn nên không làm acc bị oan. Chỉ đọc số đã lưu, không mở Facebook. */
const accHealth = require('./acc-health');
const postProbe = require('./post-probe');

const DAY = 86400000;
const SPAN = 7 * DAY, PEERS = 14 * DAY, OWN = 30 * DAY;
const NEED = { posts: 8, groups: 4, base: 2 };   // ít hơn mức này thì con số chỉ là may rủi
const HEAVY = 0.5, SOME = 0.2;

const results = where => `SELECT p.gid, SUM(${accHealth.RESULT}) live, COUNT(*) n FROM ppost p
  WHERE ${where} AND (${accHealth.RESULT}) IS NOT NULL GROUP BY p.gid`;
/* Kết quả trong khoảng [from, to): bài đã biết kết quả, số bài đáng ra lên, số bài đã lên. */
function measure(x, acc, from, to) {
  const mine = x.prepare(results('p.acc = ? AND p.postedAt >= ? AND p.postedAt < ?')).all(acc, from, to);
  const base = new Map();
  for (const rows of [x.prepare(results('p.acc != ? AND p.postedAt >= ? AND p.postedAt < ?')).all(acc, to - PEERS, to),
    x.prepare(results('p.acc = ? AND p.postedAt >= ? AND p.postedAt < ?')).all(acc, from - OWN, from)])
    for (const r of rows) { const b = base.get(r.gid) || { live: 0, n: 0 }; b.live += r.live; b.n += r.n; base.set(r.gid, b); }
  const out = { sent: 0, live: 0, posts: 0, groups: 0, up: 0, expected: 0 };
  for (const g of mine) {
    out.sent += g.n; out.live += g.live;
    const b = base.get(g.gid);
    if (!b || b.n < NEED.base || !(b.live || g.live)) continue;   // chưa ai lên được ở nhóm này thì không nói được gì
    out.posts += g.n; out.groups++; out.up += g.live; out.expected += g.n * b.live / b.n;
  }
  const enough = out.posts >= NEED.posts && out.groups >= NEED.groups;
  return { ...out, blocked: enough ? Math.max(0, 1 - out.up / Math.max(out.expected, 1e-9)) : null, expected: Math.round(out.expected) };
}
function level(blocked) {
  if (blocked === null) return 'few';
  return blocked >= HEAVY ? 'heavy' : blocked >= SOME ? 'some' : 'ok';
}
function report(store, now = Date.now()) {
  const x = store.x, s = store.settings(), health = postProbe.report(store, now);
  return health.accounts.map(a => {
    // Đang nghỉ thì đo tới lúc bị dừng. Vừa chạy lại thì chỉ tính bài gửi sau đó.
    const stop = accHealth.lastStop(x, a.acc), to = a.pausedUntil && stop ? Math.min(now, stop.t + 1) : now + 1;
    const from = Math.max(to - SPAN, !a.pausedUntil && stop?.until <= now ? stop.until : 0);
    const cur = measure(x, a.acc, from, to), before = measure(x, a.acc, to - 2 * SPAN, to - SPAN);
    const warns = x.prepare("SELECT COUNT(*) n, MAX(t) t FROM acc_event WHERE acc = ? AND kind IN ('facebook','login') AND t > ?").get(a.acc, now - 30 * DAY);
    const usual = store.targetOf(a.acc, s) || s.rampMax, cap = Math.min(usual, Number(s.ramp[a.acc]?.cap) || s.rampStart);
    return { acc: a.acc, name: a.name, level: level(cur.blocked), blocked: cur.blocked === null ? null : Math.round(cur.blocked * 100),
      before: before.blocked === null ? null : Math.round(before.blocked * 100), sent: cur.sent, live: cur.live, posts: cur.posts, groups: cur.groups, up: cur.up, expected: cur.expected, need: NEED.posts,
      pausedUntil: a.pausedUntil, why: a.pausedUntil ? accHealth.pauseWhy(x, a.acc) : '', byFacebook: ['manual', 'facebook', 'login'].includes(stop?.kind) && !!a.pausedUntil,
      stoppedAt: a.pausedUntil && stop ? stop.t : 0, warns: warns.n, warnAt: warns.t || 0,
      probe: a.probe && { next: a.probe.next, last: a.probe.last && { at: a.probe.last.at, result: a.probe.last.result } }, upPausedUntil: store.upPausedUntil(a.acc, s) || 0, cap, usual };
  });
}
module.exports = { measure, level, report, NEED };
