'use strict';
/* NHÓM DUYỆT LÂU: nhóm bắt mọi người chờ duyệt hay chỉ một acc? Chỉ đọc số đã lưu, không mở Facebook.
   - Bài "có chờ duyệt" phải có dấu vết: đang cho_duyet, plog ghi cho_duyet lúc gửi, lần đối soát cuối còn thấy trong mục
     Chờ duyệt, hoặc giờ Facebook ghi trên bài muộn hơn hẳn lúc gửi. Không có dấu vết thì coi như lên thẳng, không có giờ chờ.
   - Bài đang chờ chỉ tính tới lần cuối đối soát còn THẤY nó chờ (reviewedAt), không tính tới bây giờ: app tắt 3 ngày không phải nhóm duyệt 3 ngày.
   - Bài đã lên: ưu tiên giờ Facebook ghi; không có thì lấy lúc Radar thấy bài (gần đúng, luôn muộn hơn thực tế). */
const { LIVE, APPROVED, PENDING, NOT_LIVE, REMOVED, EXPIRED, confirmationSource } = require('./post-report');
const { REVIEW_WAIT } = require('./publication-review');

const HOUR = 3600000, DAY = 24 * HOUR;
const LONG_WAIT = 24 * HOUR;       // chờ từ 1 ngày mới là lâu: đối soát tự chạy có thể trễ hơn nửa ngày vì qua đêm và phải xếp hàng
const DEAD_WAIT = 3 * DAY;         // chờ quá 3 ngày vẫn chưa lên thì coi là không lên (nhóm duyệt chậm thường mất 2-3 ngày)
const FACEBOOK_LATE = HOUR;        // giờ trên bài muộn hơn lúc gửi từ 1 tiếng: bài đã phải chờ
const CHECK_GAP = 12 * HOUR;       // trong lúc bài chờ mà acc nghỉ đối soát lâu hơn mức này (app tắt) thì không biết bài chờ bao lâu
const MIN_JUDGED = 3;              // mỗi acc cần ít nhất 3 bài có kết quả mới đem ra so
const RECENT = 10;                 // chỉ xét 10 bài có kết quả gần nhất của acc, vì nhóm có thể mới đổi sang duyệt bài
const MOSTLY = 2 / 3;              // từ 2/3 số bài trở lên thì coi là thói quen của nhóm
const NEVER_MIN = 5;               // gửi từ 5 bài đủ thời gian mà không lên bài nào mới khuyên bỏ nhóm
const UNCLEAR_MAX = 0.2;           // quá 1/5 số bài chưa rõ kết quả thì chưa đủ chắc để khuyên bỏ nhóm

const ROWS = `SELECT p.acc, p.gid, p.groupName, p.link, p.reason, p.postedAt, p.publishedAt, p.confirmedAt,
    CASE WHEN p.reviewNote = '' THEN p.reviewedAt ELSE 0 END seenAt,
    ${LIVE} live, ${PENDING} pending, (${NOT_LIVE} OR ${REMOVED} OR ${EXPIRED}) notLive,
    ${APPROVED} up, ${EXPIRED} expired, p.status = 'tu_choi' refused, ${NOT_LIVE} OR p.status = 'da_go' failed,
    EXISTS (SELECT 1 FROM plog l WHERE l.publicationId = p.id AND l.publicationId > 0 AND l.status = 'cho_duyet') sentPending
  FROM ppost p WHERE p.postedAt >= ? AND p.postedAt <= ? ORDER BY p.postedAt DESC, p.id DESC`;

const cleanDays = value => Math.max(7, Math.min(90, Math.floor(Number(value)) || 30));
const hours = ms => Math.max(1, Math.round(ms / HOUR));
const median = list => {
  const a = list.slice().sort((x, y) => x - y), mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
};
const join = names => names.length > 1 ? names.slice(0, -1).join(', ') + ' và ' + names.at(-1) : names[0];

/* Các quãng acc nghỉ đối soát quá CHECK_GAP, kể cả trước lần đầu và sau lần cuối (visits xếp cũ → mới). */
function restsOf(visits) {
  const at = [-Infinity, ...visits, Infinity], rests = [];
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > CHECK_GAP) rests.push([at[i - 1], at[i]]);
  return rests;
}
/* Từ lúc bài tới hạn đối soát đến lúc thấy bài, acc phải đối soát đều suốt. Chỉ xem lần liền trước là chưa đủ:
   app tắt lâu rồi mở lại thì mọi nhóm sau nhóm đầu tiên đều có lần liền trước rất gần. */
const checkedRegularly = (rests, sent, seen) =>
  !rests.some(([from, to]) => Math.min(to, seen) - Math.max(from, sent + REVIEW_WAIT) > CHECK_GAP);

/* result: 'slow' = chờ lâu hoặc bị từ chối, 'normal' = lên trong ngày, '' = chưa kết luận được.
   wait = giờ chờ duyệt đo được, stuck = chắc chắn không lên, proven = đã chờ ít nhất bằng này. */
function readPost(p, rests) {
  const out = { result: '', wait: null, stuck: !!p.failed, proven: 0 };
  if (p.up) {
    const source = confirmationSource(p);
    const late = source === 'facebook' && p.publishedAt - p.postedAt;   // giờ thẻ Radar chỉ là ước lượng nên không dùng
    const held = p.sentPending || late >= FACEBOOK_LATE;
    const exact = p.publishedAt > 0 && (late >= FACEBOOK_LATE || (!held && late !== false));
    const took = Math.max(0, exact ? late : p.confirmedAt > 0 ? p.confirmedAt - p.postedAt : Infinity);
    if (took < LONG_WAIT) out.result = 'normal';   // thấy bài trong ngày thì chắc chắn không chờ lâu, dù đối soát trễ
    const known = exact || (source !== 'manual' && Number.isFinite(took) && (took < LONG_WAIT || checkedRegularly(rests, p.postedAt, p.confirmedAt)));
    if (held && known) {
      out.wait = took;
      if (took >= LONG_WAIT) out.result = 'slow';
    }
    return out;
  }
  if (p.pending || p.expired) {   // hết hạn mà lần xem cuối còn chờ duyệt thì vẫn là bài chờ
    out.proven = Math.max(0, p.seenAt - p.postedAt);
    out.stuck = out.proven >= DEAD_WAIT;
    if (out.proven >= LONG_WAIT) out.result = 'slow';
  } else if (p.refused) out.result = 'slow';
  return out;
}

const counts = () => ({ sent: 0, live: 0, waiting: 0, notLive: 0, unknown: 0 });
function count(row, p) {
  row.sent++;
  row[p.live ? 'live' : p.pending ? 'waiting' : p.notLive ? 'notLive' : 'unknown']++;
}

/* Thói quen của nhóm với một acc: slow, normal, mixed, few */
function habit(a) {
  if (a.judged < MIN_JUDGED) return 'few';
  const share = a.slow / a.judged;
  return share >= MOSTLY ? 'slow' : share <= 1 - MOSTLY ? 'normal' : 'mixed';
}

function advise(g, days) {
  const list = g.accs;
  if (!g.up && g.stuck >= NEVER_MIN && g.unclear <= (g.stuck + g.unclear) * UNCLEAR_MAX) {
    const sent = `gửi ${g.sent} bài trong ${days} ngày` + (g.unclear ? `, chưa thấy bài nào lên, còn ${g.unclear} bài chưa rõ kết quả.` : ' mà chưa lên bài nào.');
    return ['never', list.length > 1 ? `Đã ${sent} Em nên bỏ nhóm này.`
      : `${list[0].name} đã ${sent} Em nên bỏ nhóm này, hoặc thử một bài bằng acc khác trước khi bỏ.`];
  }
  const by = kind => list.filter(a => a.habit === kind);
  const slow = by('slow'), normal = by('normal'), mixed = by('mixed'), names = rows => join(rows.map(a => a.name));
  const wait = rows => rows.some(a => a.refused) ? 'chờ duyệt lâu hoặc bị từ chối' : 'chờ duyệt lâu';
  if (!normal.length && slow.length + mixed.length > 1) {
    const all = [...slow, ...mixed];
    return ['all', mixed.length
      ? `${names(all)} đều có bài phải ${wait(all)}. Nhiều khả năng nhóm duyệt mọi người, chuyển acc khó giúp được.`
      : `${names(all)} đều phải ${wait(all)}. Nhiều khả năng nhóm duyệt mọi người, chuyển acc không giúp được.`];
  }
  const stuck = slow.filter(a => !a.removed), open = normal.filter(a => !a.removed);
  if (stuck.length) {
    // acc kia phải lên được trong lúc acc này đang chờ, kẻo nhóm vừa đổi sang duyệt mọi người mà lại khuyên chuyển
    const since = Math.min(...stuck.map(a => a.slowSince)), recent = open.filter(a => a.normalAt >= since), to = recent.filter(a => !a.behind);
    if (to.length) return ['one', `${names(stuck)} phải ${wait(stuck)}, còn ${names(to)} lên bình thường. Em thử chuyển bài sang ${to.length > 1 ? 'một trong các acc này' : names(to)}.`];
    if (recent.length) return ['few', `Chưa đủ số để so: ${names(stuck)} phải ${wait(stuck)}, còn ${names(recent)} cũng có bài gửi hơn 1 ngày chưa lên.`];
    return ['few', open.length
      ? `Chưa đủ số để so: ${names(stuck)} phải ${wait(stuck)}, còn ${names(open)} chưa có bài mới lên trong thời gian đó.`
      : `Chưa đủ số để so: ${names(stuck)} phải ${wait(stuck)} nhưng chưa có acc khác đủ bài.`];
  }
  const doubt = list.filter(a => a.habit === 'few' && a.slow);
  if (!open.length || doubt.length) return ['few', doubt.length
    ? `Chưa đủ số để so: ${names(doubt)} có bài phải ${wait(doubt)} nhưng còn ít bài.`
    : 'Chưa đủ số để so, cần thêm bài đã có kết quả.'];
  const behind = open.filter(a => a.behind >= MIN_JUDGED);
  if (behind.length) return ['few', `Chưa đủ số để so: ${names(behind)} có nhiều bài gửi hơn 1 ngày chưa lên, cần đối soát lại.`];
  return ['ok', mixed.length ? `${names(open)} lên bình thường, ${names(mixed)} có lúc phải ${wait(mixed)}.` : 'Bài lên bình thường.'];
}

function groupApproval(store, value, now = Date.now()) {
  const x = store.x, s = store.settings(), days = cleanDays(value), since = now - days * DAY;
  const visits = new Map(), rests = new Map(), groups = new Map();
  for (const v of x.prepare("SELECT acc, t FROM pact WHERE kind = 'review' AND t >= ? ORDER BY t").iterate(since)) {
    if (!visits.has(v.acc)) visits.set(v.acc, []);
    visits.get(v.acc).push(v.t);
  }
  for (const [acc, list] of visits) rests.set(acc, restsOf(list));
  const never = restsOf([]);
  for (const p of x.prepare(ROWS).iterate(since, now)) {
    const gid = p.gid || '', acc = p.acc || '';
    let g = groups.get(gid);
    if (!g) groups.set(gid, g = { gid, name: '', ...counts(), up: 0, stuck: 0, unclear: 0, accs: new Map() });
    g.name ||= p.groupName || '';   // dòng mới nhất đọc trước nên giữ tên mới nhất
    let a = g.accs.get(acc);
    if (!a) {
      const removed = !s.accs.some(row => row.id === acc);
      const name = removed ? (acc ? acc + ' (đã gỡ)' : 'Chưa rõ acc') : store.accName(acc, s) || acc;
      g.accs.set(acc, a = { acc, name, removed, ...counts(), waits: [], oldest: 0, judged: 0, slow: 0, refused: 0, slowSince: 0, normalAt: 0, up: 0, behind: 0 });
    }
    count(g, p); count(a, p);
    const r = readPost(p, rests.get(acc) || never);
    if (p.up) { g.up++; a.up++; }
    else if (r.stuck) g.stuck++;
    else if (!p.pending || (!r.proven && now - p.postedAt >= DEAD_WAIT)) g.unclear++;
    // chờ hơn 1 ngày và gửi sau bài lên gần nhất, kể cả khi lần kiểm cuối bị lỗi trang nên chưa chứng minh được
    if (!a.up && (p.pending || (p.expired && p.sentPending)) && now - p.postedAt > LONG_WAIT) a.behind++;
    if (r.wait !== null) a.waits.push(r.wait);
    if (p.pending) a.oldest = Math.max(a.oldest, r.proven);
    if (r.result && a.judged < RECENT) {
      a.judged++;
      if (r.result === 'slow') { a.slow++; a.refused += p.refused; a.slowSince = p.postedAt; }
      else a.normalAt ||= p.postedAt;
    }
  }
  const place = a => { const i = s.accs.findIndex(row => row.id === a.acc); return i < 0 ? s.accs.length : i; };
  const rows = [...groups.values()].map(g => {
    g.accs = [...g.accs.values()].sort((a, b) => place(a) - place(b) || b.sent - a.sent);   // đúng thứ tự acc trong Cài đặt
    for (const a of g.accs) a.habit = habit(a);
    const [advice, text] = advise(g, days);
    const accs = g.accs.map(a => ({ acc: a.acc, name: a.name, sent: a.sent, live: a.live, waiting: a.waiting, notLive: a.notLive, unknown: a.unknown,
      typicalHours: a.waits.length ? hours(median(a.waits)) : null, timed: a.waits.length, oldestHours: a.oldest ? hours(a.oldest) : null }));
    const oldest = Math.max(...accs.map(a => a.oldestHours || 0));
    return { gid: g.gid, name: g.name || g.gid || 'Chưa rõ nhóm', url: /^[\w.-]+$/.test(g.gid) ? 'https://www.facebook.com/groups/' + g.gid : '', advice, text,
      sent: g.sent, live: g.live, waiting: g.waiting, notLive: g.notLive, unknown: g.unknown, oldestHours: oldest || null, accs };
  });
  const rank = g => g.advice === 'few' && !g.waiting ? 5 : ['never', 'one', 'all', 'few', 'ok'].indexOf(g.advice);
  return { days, groups: rows.sort((a, b) => rank(a) - rank(b) || b.waiting - a.waiting || b.sent - a.sent || a.gid.localeCompare(b.gid)) };
}

module.exports = { groupApproval };
