'use strict';

const { publicationLink } = require('./publication-review');
const { upAdvice, countFrom, SPAN_DAYS } = require('./up-advice');
const { NOTE: NO_BOX } = require('./up-block');

const DAY = 86400000;
const VN_OFFSET = 7 * 60 * 60 * 1000;
const LIVE = "(p.status = 'ok' AND COALESCE(p.link, '') != '')";
const APPROVED = "(p.confirmedAt > 0 OR (p.status IN ('ok','mat') AND p.link != ''))";
const NOT_LIVE = "p.status IN ('tu_choi','khong_len')";
const REMOVED = "p.status IN ('da_go','mat')";
const PENDING = "p.status = 'cho_duyet'";
const EXPIRED = "p.status = 'het_han'";
const NOT_FOUND = "p.status = 'khong_thay'";
const UNCERTAIN = `COALESCE(NOT (${LIVE} OR ${PENDING} OR ${NOT_LIVE} OR ${REMOVED} OR ${NOT_FOUND} OR ${EXPIRED}),1)`;
const FIX = `(${LIVE} AND p.reviewNote LIKE 'Sai số thứ tự%')`;
const FILTERS = {
  fix: ['needsFix', FIX],
  live: ['posts', LIVE], pending: ['pending', PENDING], review: ['uncertain', UNCERTAIN],
  failed: ['notPublished', NOT_LIVE], removed: ['removed', REMOVED], notfound: ['notFound', NOT_FOUND], expired: ['expired', EXPIRED]
};
const COUNTS = `COUNT(*) attempts,
  COALESCE(SUM(${LIVE}),0) posts, COALESCE(SUM(${FIX}),0) needsFix, COALESCE(SUM(${APPROVED}),0) approved,
  COALESCE(SUM(${PENDING}),0) pending, COALESCE(SUM(${NOT_LIVE}),0) notPublished,
  COALESCE(SUM(${REMOVED}),0) removed, COALESCE(SUM(${UNCERTAIN}),0) uncertain, COALESCE(SUM(${NOT_FOUND}),0) notFound, COALESCE(SUM(${EXPIRED}),0) expired,
  COALESCE(SUM(CASE WHEN ${LIVE} THEN p.buyers END),0) buyers,
  COALESCE(SUM(CASE WHEN ${LIVE} THEN p.cmts END),0) cmts`;

const BY_ACC = `SELECT acc, ${COUNTS} FROM ppost p WHERE p.postedAt >= ? AND p.postedAt < ? GROUP BY acc ORDER BY attempts DESC`;

const nameRows = (store, s, rows) => rows.map(r => ({ ...r, accName: store.accName(r.acc, s) }));
const vietnamMidnight = time => Math.floor((time + VN_OFFSET) / DAY) * DAY - VN_OFFSET;

function reportPeriod(value, now) {
  const today = vietnamMidnight(now);
  if (value === 'today') return { period: value, days: 1, since: today, until: today + DAY };
  if (value === 'yesterday') return { period: value, days: 1, since: today - DAY, until: today };
  const days = Math.max(1, Math.min(90, Math.floor(Number(value)) || 30));
  return { period: String(days), days, since: now - days * DAY, until: now + 1 };
}

function notionPostingDates(x, since) {
  const time = 'COALESCE(NULLIF(p.publishedAt,0), NULLIF(p.confirmedAt,0), p.postedAt)';
  return x.prepare(`SELECT p.itemId id, MAX(${time}) at
    FROM ppost p JOIN items i ON i.id=p.itemId
    WHERE ${LIVE} AND MAX(${time}, p.confirmedAt) >= ? GROUP BY p.itemId`).all(since);
}

function confirmationSource(row) {
  if (!row.link && !row.confirmedAt) return '';
  if (row.reason?.startsWith('Radar thấy bài trên nhóm')) return 'radar';
  if (row.reason?.startsWith('Em xác nhận bằng link bài Facebook')) return 'manual';
  return 'facebook';
}

function publicationReport(store, params, now = Date.now()) {
  const x = store.x, s = store.settings();
  const range = reportPeriod(params.get('days'), now), { since, until } = range;
  const postedInRange = 'p.postedAt >= ? AND p.postedAt < ?';
  const requested = params.get('status');
  const filter = Object.hasOwn(FILTERS, requested) ? requested : '';
  const [count, condition] = FILTERS[filter] || ['attempts', '1'];
  const limit = 30, q = sql => x.prepare(sql).all(since, until);
  const total = x.prepare(`SELECT ${COUNTS} FROM ppost p WHERE ${postedInRange}`).get(since, until);
  const matched = total[count];
  const lastPage = Math.max(0, Math.ceil(matched / limit) - 1) * limit;
  const offset = Math.max(0, Math.min(lastPage, Math.floor(Number(params.get('offset'))) || 0));
  const detail = x.prepare(`SELECT p.id, p.gid, p.status, p.link, p.acc, p.groupName, p.postedAt, p.publishedAt, p.confirmedAt, p.reviewedAt, p.reason, p.reviewNote, CASE WHEN ${FIX} THEN p.text ELSE '' END fixText,
    COALESCE(NULLIF(p.title,''),j.title,'') title
    FROM ppost p LEFT JOIN pjob j ON j.id = p.jobId WHERE ${postedInRange} AND ${condition}
    ORDER BY p.postedAt DESC, p.id DESC LIMIT ? OFFSET ?`).all(since, until, limit, offset);
  const beforeSend = q(`SELECT status, msg, COUNT(*) n FROM plog WHERE t >= ? AND t < ? AND publicationId = 0
    AND status IN ('loi','bo','chua_vao','chan','dung') AND msg != '' GROUP BY status,msg ORDER BY n DESC LIMIT 6`);
  const dayKeys = [];
  for (let day = vietnamMidnight(since); day < until; day += DAY) {
    dayKeys.push(new Date(day + VN_OFFSET).toISOString().slice(0, 10));
  }
  const uncertainWhy = nameRows(store, s, q(`SELECT p.acc, COALESCE(NULLIF(substr(p.reason, 1, 90), ''), 'Chưa có lý do') why, COUNT(*) n FROM ppost p
    WHERE ${postedInRange} AND (${UNCERTAIN} OR ${NOT_FOUND} OR ${EXPIRED}) GROUP BY p.acc, why ORDER BY n DESC LIMIT 12`));
  const report = {
    ...range, dayKeys, filter, total: { ...total }, matched, more: offset + limit < matched, offset, limit,
    attempts: nameRows(store, s, detail).map(r => ({ ...r, confirmationSource: confirmationSource(r), link: publicationLink(r.link, r.gid) })),
    uncertainWhy, beforeSend
  };
  if (params.get('compact') === '1') return report;   // tab Đối soát chỉ cần danh sách và lý do
  const comments = q(`SELECT a.rowid id, a.kind, a.acc, a.t, a.scheduledAt, a.confirmedAt, a.facebookCommentId AS commentId, a.text, p.gid, p.groupName, p.link,
      COALESCE(NULLIF(p.title,''),j.title,'') title
    FROM pact a JOIN ppost p ON p.id = a.postId LEFT JOIN pjob j ON j.id = p.jobId
    WHERE a.t >= ? AND a.t < ? AND a.kind IN ('first','up','reply') ORDER BY a.t DESC, a.rowid DESC LIMIT 20`);
  const commentTotals = { first: { attempted: 0, published: 0 }, up: { attempted: 0, published: 0 }, reply: { attempted: 0, published: 0 } };
  for (const {kind,attempted,published} of q(`SELECT kind, COUNT(*) attempted, SUM(facebookCommentId != '') published
    FROM pact WHERE t >= ? AND t < ? AND kind IN ('first','up','reply') GROUP BY kind`)) commentTotals[kind] = { attempted, published };
  return {
    ...report,
    byGroup: q(`SELECT gid, MAX(groupName) name, ${COUNTS} FROM ppost p WHERE ${postedInRange}
      GROUP BY gid ORDER BY approved DESC, attempts DESC, gid LIMIT 60`),
    byHour: q(`SELECT CAST(strftime('%H', p.postedAt / 1000, 'unixepoch', '+7 hours') AS INTEGER) hour, ${COUNTS}
      FROM ppost p WHERE ${postedInRange} GROUP BY 1 ORDER BY 1`),
    byAcc: nameRows(store, s, q(BY_ACC)),
    byJob: nameRows(store, s, q(`SELECT p.jobId, MAX(COALESCE(NULLIF(p.title,''),j.title)) title, p.acc, ${COUNTS}
      FROM ppost p LEFT JOIN pjob j ON j.id = p.jobId WHERE ${postedInRange} GROUP BY p.jobId,p.acc ORDER BY attempts DESC LIMIT 60`)),
    weakGroups: q(`SELECT gid, MAX(groupName) name, COUNT(*) attempts, COALESCE(SUM(${UNCERTAIN} OR ${NOT_FOUND} OR ${EXPIRED}),0) unclear FROM ppost p WHERE ${postedInRange}
      GROUP BY gid HAVING attempts >= 5 AND unclear * 10 > attempts * 3 ORDER BY unclear DESC LIMIT 10`),
    commentTotals,
    byDay: q(`SELECT date(p.postedAt / 1000, 'unixepoch', '+7 hours') day, p.acc, ${COUNTS}
      FROM ppost p WHERE ${postedInRange} GROUP BY day, p.acc ORDER BY day`),
    commentsByDay: q(`SELECT date(t / 1000, 'unixepoch', '+7 hours') day, kind, COUNT(*) n, SUM(facebookCommentId != '') ok
      FROM pact WHERE t >= ? AND t < ? AND kind IN ('first','up','reply') GROUP BY day, kind ORDER BY day`),
    comments: nameRows(store, s, comments).map(r => ({ ...r, link: publicationLink(r.link, r.gid) }))
  };
}

/* Mỗi acc đang dùng một dòng. Acc đã gỡ mà còn số trong kỳ thì giữ lại để tổng khớp với danh sách. */
function byAccount(s, found, line, total) {
  const accounts = s.accs.map(a => line(a.id, a.name || a.id));
  for (const acc of found) if (!s.accs.some(a => a.id === acc)) accounts.push({ ...line(acc, acc || 'Chưa rõ acc'), removed: true });
  for (const row of accounts) for (const k of Object.keys(total)) total[k] += row[k];
  return { accounts, total };
}
/* Trang chủ: mỗi acc một dòng, gộp còn 3 kết quả. Cùng kỳ và cách đếm với danh sách lượt gửi. */
function accountSummary(store, value, now = Date.now()) {
  const { period, since, until } = reportPeriod(value, now), s = store.settings();
  const rows = new Map(store.x.prepare(BY_ACC).all(since, until).map(r => [r.acc, r]));
  const line = (acc, name) => {
    const r = rows.get(acc) || { attempts: 0, posts: 0, pending: 0, uncertain: 0, buyers: 0 };
    const waiting = r.pending + r.uncertain;
    return { acc, name, sent: r.attempts, live: r.posts, waiting, failed: r.attempts - r.posts - waiting, buyers: r.buyers };
  };
  return { period, ...byAccount(s, rows.keys(), line, { sent: 0, live: 0, waiting: 0, failed: 0, buyers: 0 }) };
}
/* Trang chủ: lượt up đã xong trong kỳ. Lượt chưa tới giờ và lượt gỡ vì món đã bán thì không tính. */
const UP_SKIPS = { 'hết lượt hôm nay': 'full', 'bài đang tự nổi': 'hot', 'lỡ giờ (acc bận, không kịp mở bài)': 'busy', [NO_BOX]: 'noBox' };
function upRates(store, value, now = Date.now(), from = 0) {
  const { period, since: start, until } = reportPeriod(value, now), since = Math.max(start, from), rows = new Map();
  const empty = () => ({ done: 0, unsure: 0, skipped: 0, full: 0, hot: 0, busy: 0, noBox: 0 });
  const at = acc => { if (!rows.has(acc)) rows.set(acc, empty()); return rows.get(acc); };
  for (const r of store.x.prepare(`SELECT acc, SUM(facebookCommentId != '') done, SUM(facebookCommentId = '') unsure
    FROM pact WHERE kind = 'up' AND t >= ? AND t < ? GROUP BY acc`).all(since, until)) Object.assign(at(r.acc), { done: r.done, unsure: r.unsure });
  for (const r of store.x.prepare(`SELECT p.acc, u.skipNote note, COUNT(*) n FROM pup u JOIN ppost p ON p.id = u.postId
    WHERE u.doneAt >= ? AND u.doneAt < ? AND u.skipNote != '' GROUP BY p.acc, u.skipNote`).all(since, until)) {
    const reason = UP_SKIPS[r.note];
    if (!reason) continue;
    at(r.acc)[reason] += r.n;
    at(r.acc).skipped += r.n;
  }
  return { period, ...byAccount(store.settings(), rows.keys(), (acc, name) => ({ acc, name, ...(rows.get(acc) || empty()) }), empty()) };
}
/* Gợi ý của thẻ Tỷ lệ up: 7 ngày gần nhất, bỏ phần số liệu trước lần đổi cài đặt up gần nhất. */
function upSuggestion(store, now = Date.now()) {
  const s = store.settings();
  if (!s.upOn) return null;
  const { since: start, until } = reportPeriod(SPAN_DAYS, now), since = Math.max(start, countFrom(s.upChangedAt, s.upDays));
  if (since >= now) return null;
  const { days } = store.x.prepare(`SELECT COUNT(DISTINCT date(t / 1000, 'unixepoch', '+7 hours')) days FROM (
    SELECT t FROM pact WHERE kind = 'up' AND t >= ? AND t < ?
    UNION ALL SELECT doneAt FROM pup WHERE skipNote != '' AND skipNote != 'món đã bán' AND doneAt >= ? AND doneAt < ?)`).get(since, until, since, until);
  return upAdvice({ rows: upRates(store, SPAN_DAYS, now, since).accounts, days, perDay: s.upPerDay, span: Math.ceil((now - since) / DAY) });
}
const countToFix = (store, now = Date.now()) => store.x.prepare(`SELECT COUNT(*) n FROM ppost p WHERE p.postedAt >= ? AND ${FIX}`).get(reportPeriod(30, now).since).n;

// v4.3.24: thống kê từng món của 1 acc – đăng từ bao giờ, bao nhiêu lượt, bao nhiêu bài lên, khách hỏi
function itemStats(store, acc, now = Date.now()) {
  const x = store.x; acc = String(acc || '');
  if (!acc || acc === 'all') return { acc, rows: [] };
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  const hasTable = x.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?");
  const sold = new Set(x.prepare("SELECT id FROM items WHERE status='Đã bán'").all().map(r => r.id));
  if (hasTable.get('sales_order')) {
    for (const row of x.prepare('SELECT itemId FROM sales_order WHERE cancelledAt=0').all()) sold.add(row.itemId);
  }
  const closedConsign = hasTable.get('kg_item')
    ? new Set(x.prepare("SELECT job FROM kg_item WHERE state!='open'").all().map(r => r.job))
    : new Set();
  const available = row => {
    if (row.kind === 'kygui') return !closedConsign.has(row.jobId);
    const ids = row.kind === 'tong' ? store.jobItems(store.dejob(row)) : [row.itemId];
    return !ids.some(id => id && (sold.has(id) || store.dirSold?.(id)));
  };
  const rows = x.prepare(`SELECT j.id jobId, j.title, j.itemId, j.members, j.active, COALESCE(j.kind,'') kind, COALESCE(j.status,'') status,
      MIN(p.postedAt) firstAt, MAX(p.postedAt) lastAt, COUNT(p.id) sends,
      COALESCE(SUM(${LIVE}),0) live, COALESCE(SUM(p.postedAt >= ?),0) today, COALESCE(SUM(p.postedAt >= ?),0) week,
      COALESCE(SUM(CASE WHEN ${LIVE} THEN p.buyers END),0) buyers, COALESCE(SUM(CASE WHEN ${LIVE} THEN p.cmts END),0) cmts
    FROM pjob j LEFT JOIN ppost p ON p.jobId = j.id AND p.acc = ?
    WHERE j.archivedAt=0 AND COALESCE(j.status,'')!='daban'
      AND ((j.acc = ? AND j.active = 1) OR p.id IS NOT NULL)
    GROUP BY j.id`).all(d0.getTime(), now - 7 * DAY, acc, acc)
    .filter(available)
    .map(({ itemId, members, ...r }) => ({ ...r, days: r.firstAt ? Math.floor((d0.getTime() - new Date(r.firstAt).setHours(0, 0, 0, 0)) / DAY) + 1 : 0 }))
    .sort((a, b) => (b.active - a.active) || (b.days - a.days) || (b.sends - a.sends));
  return { acc, accName: store.accName(acc, store.settings()), rows };
}

module.exports = { publicationReport, accountSummary, upRates, countToFix, notionPostingDates, itemStats, upSuggestion,
  LIVE, APPROVED, PENDING, NOT_LIVE, REMOVED, EXPIRED, confirmationSource };
