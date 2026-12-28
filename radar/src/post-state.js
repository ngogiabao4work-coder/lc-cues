'use strict';
const { spinCount, capIssues } = require('./poster');
const { waitReason } = require('./buyer-reply');
const { consignCode } = require('./consign-stock');
const cache = new WeakMap();

/* Câu lý do app chưa tự đáp, dùng chung cho Bài đăng và tab Khách. */
function waitContext(st, s, now) {
  const at = new Date(now), minute = at.getHours() * 60 + at.getMinutes(), issues = new Map(), budgets = new Map();
  const once = (map, key, read) => { if (!map.has(key)) map.set(key, read()); return map.get(key); };
  return c => waitReason(c, { now, on: s.on, replyOn: s.replyOn,
    inWindow: minute >= s.win[0] && minute <= s.win[1], pausedUntil: Number(s.pausedUntil[c.acc] || 0),
    budget: once(budgets, c.acc, () => st.commentBudget(c.acc, s)), issue: once(issues, c.jobId, () => st.replyIssue(st.job(c.jobId))) });
}

/* Mã để tìm bài: số thứ tự Kho, còn món ký gửi là mã sổ KG012 kèm mã thư mục K03 nếu có.
   Đọc cả món đã bán để bài cũ vẫn tìm ra theo mã. */
function jobCodes(st) {
  const stock = new Map(st.statement('stateCodes', 'SELECT id, stt FROM items WHERE stt > 0').all().map(r => [r.id, String(r.stt).padStart(3, '0')]));
  const ledger = st.statement('hasLedger', "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='kg_item'").get();
  const consign = new Map(ledger ? st.statement('stateConsign', 'SELECT id, job FROM kg_item WHERE job > 0').all().map(r => [r.job, consignCode(r.id)]) : []);
  return j => stock.get(j.itemId) || [consign.get(j.id), String(j.srcDir || '').split(/[\\/]/).pop().match(/^\s*(KG?\d{1,4})\s/i)?.[1]].filter(Boolean).join(' ');
}

function readPostState(poster, newBuyerCount, revision) {
  const st = poster.store;
  // Giá Kho và tên các món trong bài tổng cũng thay đổi nội dung, dù updatedAt không đổi.
  if (revision == null || cache.get(st)?.revision !== revision) {
    cache.set(st, { revision, entries: new Map() });
  }
  const { entries } = cache.get(st);
  return st.withPlanContext(() => {
    const s = st.settings();
    const items = st.statement('stateItems', `SELECT id, name, status, price, stt FROM items WHERE status != 'Đã bán'
      AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=items.id AND o.cancelledAt=0)
      ORDER BY name`).all();
    const saleOrders = new Map(st.statement('stateOrders', "SELECT itemId,id FROM sales_order WHERE cancelledAt=0 AND recordKey!=''").all().map(row => [row.itemId, row.id]));
    const itemById = new Map(items.map(r => [r.id, r]));
    const totals = new Map(st.statement('stateTotals', `SELECT jobId, MAX(postedAt) t, COUNT(*) n, SUM(buyers) b
      FROM ppost WHERE status='ok' AND link!='' GROUP BY jobId`).all().map(r => [r.jobId,r]));
    const code = jobCodes(st);
    const jobs = st.jobs().map(j => { const gs = st.groupsOf(j, s); const acc = st.accFor(j, s);
      const lastAt = totals.get(j.id) || {};
      let cached = entries.get(j.id);
      if (!cached || cached.updatedAt !== j.updatedAt) {
        const caps = Object.fromEntries(s.accs.map(a => {
          const c = st.captionFor(j, a.id);
          return [a.id, { spins: spinCount(c.text), issues: [...capIssues(c.text, s.banned),
            ...(c.missing ? ['có {giá} nhưng món chưa có giá bán'] : [])] }];
        }));
        cached = { updatedAt: j.updatedAt, caps, warnings: st.priceTextReport(j,s).unsure };
        entries.set(j.id, cached);
      }
      const manualIssue = st.stockIssue(j, true);
      if (j.kind === 'tong' && manualIssue) {
        const blocked = st.soldMembers(j);
        if (blocked.length) j.blockedMembers = blocked.map(m => {
          const item = st.memberInfo(m);
          const reason = st.itemStockIssue(m.itemId);
          const sold = item.status === 'Đã bán' || /đã bán|đã chốt/i.test(reason);
          return {n:m.n,itemId:m.itemId,name:item.name,reason:sold?'Đã bán':reason,sold};
        });
      }
      if (j.kind === 'tong') j.setupIssue = st.tongSetupIssue(j, s);
      return { ...j, code: code(j), priceWarnings: cached.warnings, nGroups: gs.length, accNow: acc, due: acc && !manualIssue ? st.dueGroups(j, acc, s).length : 0,
        manualIssue, autoIssue: st.stockIssue(j), refused: st.holdText(j), priceMissing: !!j.itemId && !st.priceOf(j), saleOrderId: saleOrders.get(j.itemId) || 0,
        caps: cached.caps,
        item: itemById.get(j.itemId) || null, lastAt: lastAt.t || 0, posts: lastAt.n || 0, buyers: lastAt.b || 0 }; });
    const buyerRows = st.statement('stateBuyers', `SELECT c.*, p.link, p.groupName, p.acc, p.jobId, p.postedAt, j.title FROM pcmt c JOIN ppost p ON p.id = c.postId
      LEFT JOIN pjob j ON j.id = p.jobId WHERE c.buyer > 0 AND c.dismissedAt = 0 AND c.closedAt = 0 AND c.verified = ? ORDER BY c.replied = 1, CASE WHEN c.askedAt > 0 THEN c.askedAt ELSE c.seenAt END DESC, c.id DESC LIMIT 60`);
    const wait = waitContext(st, s, Date.now());
    const cust = buyerRows.all(1).map(c => ({ ...c, wait: wait(c) }));
    return { ...poster.status(), settings: { ...s, ramp: undefined }, jobs, lists: st.lists().map(l => ({ ...l })), items, customers: cust,
      unverifiedCustomers: buyerRows.all(0),
      newBuyers: newBuyerCount(),
      reviewCount: st.reviewPublications(1)[0]?.total || 0, mixInfo: st.tongMix(), upInfo: st.upSummary(), hourWeights: st.hourWeights() };
  });
}
// Một ảnh chụp ngắn hạn chỉ dùng cho giao diện. Lệnh đăng, bán và xếp lịch vẫn đọc trực tiếp.
function stateReader(poster, count, revisions, clock = Date.now) {
  let snapshot;
  return (_, u) => {
    const now = clock(), day = new Date(now).toDateString();
    if (u.searchParams.has('v') && snapshot && snapshot.rev === revisions.planVer &&
        day === snapshot.day && now < snapshot.until) {
      return { ...snapshot.data, ...poster.status(), newBuyers: count(), calculatedAt: snapshot.at };
    }
    const data = readPostState(poster, count, revisions.captionVer);
    snapshot = { data, rev: revisions.planVer, day, at: now, until: now + 8000 };
    return { ...data, calculatedAt: now };
  };
}
module.exports = { readPostState, stateReader, waitContext };
