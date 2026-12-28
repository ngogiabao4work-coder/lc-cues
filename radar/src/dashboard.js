'use strict';

const { pendingCount } = require('./order-finance');
const { accountSummary, upRates, upSuggestion, countToFix } = require('./post-report');
const { statusLine } = require('./auto-review');
const accLimits = require('./acc-limits');
const postRefused = require('./post-refused');

// Ngày lịch theo máy, cùng múi giờ với Lịch đăng. Tính khoảng bằng ngày UTC
// để không mất một ngày khi thời gian tiết kiệm ánh sáng thay đổi.
const DAY = 86400000;
const day = n => new Date(n).toISOString().slice(0,10);
const offset = (date,n) => day(Date.parse(date) + n * DAY);
const midnight = date => new Date(date + 'T00:00:00').getTime();
const valid = date => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && day(Date.parse(date)) === date;

function period(params, now) {
  const today = day(now - new Date(now).getTimezoneOffset() * 60000);
  let from = today, to = today;
  const month = today.slice(0,8) + '01';
  switch (params.get('period') || 'today') {
    case 'today': break;
    case 'yesterday': from = to = offset(today,-1); break;
    case 'week': from = offset(today,-6); break;
    case 'days30': from = offset(today,-29); break;
    case 'month': from = month; break;
    case 'lastMonth': to = offset(month,-1); from = to.slice(0,8) + '01'; break;
    case 'custom': from = params.get('from'); to = params.get('to'); break;
    default: from = null;
  }
  if (!valid(from) || !valid(to) || from > to || to > today || from < '2000-01-01' || to > offset(from,365))
    throw Object.assign(new Error('Chọn từ 1 đến 366 ngày, không quá hôm nay.'), {http:400});
  const days = 1 + (Date.parse(to)-Date.parse(from))/DAY;
  return {today,from,to,days,prevFrom:offset(from,-days),prevTo:offset(from,-1),
    chartFrom:days === 1 ? offset(to,-6) : from};
}

// Một lần ghi bán tạo cả đơn và dấu đã bán. Chỉ dùng dấu riêng cho dữ liệu cũ.
// Danh sách trường tường minh để thông tin khách, tài khoản và cấu hình không lọt ra.
const SALES = `WITH sold AS (
  SELECT COALESCE(NULLIF(l.saleDate,''), date(o.at/1000,'unixepoch','localtime')) AS d,
         o.amount AS amount, i.cost*i.qty AS cost, o.itemName AS name, o.id AS id
    FROM sales_order o LEFT JOIN item_sold_local l ON l.itemId=o.itemId AND l.orderId=o.id
    LEFT JOIN items i ON i.id=o.itemId WHERE o.cancelledAt=0 AND o.notionState NOT LIKE 'undo_%'
  UNION ALL
  SELECT l.saleDate, l.price, i.cost*i.qty, i.name, 0 FROM item_sold_local l LEFT JOIN items i ON i.id=l.itemId
    WHERE l.orderId=0 AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=l.itemId AND o.cancelledAt=0)
) `;
const empty = () => ({orders:0, amount:0, cost:0, gross:0, priced:0, missing:0, unpriced:0});
function sales(sql, range) {
  const {chartFrom,prevFrom,from,to,today} = range;
  const month = today.slice(0,8) + '01';
  // Dùng chung một lượt đọc cả khi đang xem một kỳ trong quá khứ.
  let monthAmount = 0;
  const data = sql.prepare(SALES + `SELECT d,COUNT(*) orders, SUM(COALESCE(amount,0)) amount,
    SUM(CASE WHEN cost>0 AND amount>0 THEN cost ELSE 0 END) cost,
    SUM(CASE WHEN cost>0 AND amount>0 THEN amount-cost ELSE 0 END) gross,
    COUNT(*) FILTER (WHERE cost>0 AND amount>0) priced,
    COUNT(*) FILTER (WHERE COALESCE(cost,0)<=0) missing,
    COUNT(*) FILTER (WHERE COALESCE(amount,0)<=0) unpriced
    FROM sold WHERE d BETWEEN ? AND ? OR d BETWEEN ? AND ? GROUP BY d`)
    .all(chartFrom < prevFrom ? chartFrom : prevFrom,to,month,today);
  const current = empty(), previous = empty(), byDay = new Map();
  for (const row of data) {
    if (row.d >= month) monthAmount += row.amount;
    if (row.d >= prevFrom && row.d <= to) {
      const totals = row.d < from ? previous : current;
      for (const k of Object.keys(totals)) totals[k] += row[k];
    }
    byDay.set(row.d,row);
  }
  const series = [];
  for (let d=chartFrom; d<=to; d=offset(d,1)) {
    const r = byDay.get(d);
    series.push({date:d, amount:r?.amount || 0, orders:r?.orders || 0});
  }
  return {current, previous, series, monthAmount};
}

function operations({db,poster,inventory,scanner,saleCheck,webRequests}, today, now, postingPeriod) {
  const sql = db.db;
  const stock = sql.prepare(`SELECT COUNT(*) available, COALESCE(SUM(i.cost*i.qty) FILTER (WHERE i.cost>0),0) capital,
    COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales_lead l WHERE l.itemId=i.id AND l.stage='deposit')) held,
    COUNT(*) FILTER (WHERE COALESCE(i.cost,0)<=0) missingCost,
    COUNT(*) FILTER (WHERE COALESCE(i.price,0)<=0 AND NOT (COALESCE(i.qty,1)<2 AND EXISTS (SELECT 1 FROM sales_lead l WHERE l.itemId=i.id AND l.stage='deposit'))) missingPrice,
    COALESCE(SUM(i.price*i.qty) FILTER (WHERE i.price>0),0) listed,
    COUNT(*) FILTER (WHERE e.entered IS NULL) undated,
    COUNT(*) FILTER (WHERE e.entered<?) older30,
    COALESCE(SUM(i.cost*i.qty) FILTER (WHERE e.entered<? AND i.cost>0),0) capital30,
    COUNT(*) FILTER (WHERE e.entered<?) older60,
    COALESCE(SUM(i.cost*i.qty) FILTER (WHERE e.entered<? AND i.cost>0),0) capital60
    FROM items i LEFT JOIN item_entry e ON e.ref='i:'||i.id WHERE i.status='Còn hàng'
    AND NOT EXISTS (SELECT 1 FROM itemdir m JOIN drivedirs d ON d.dir=m.dir WHERE m.itemId=i.id AND d.place='ban')
    AND NOT EXISTS (SELECT 1 FROM item_sold_local l WHERE l.itemId=i.id)
    AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0)`).get(offset(today,-30),offset(today,-30),offset(today,-60),offset(today,-60));
  const kg = sql.prepare(`SELECT COUNT(*) FILTER (WHERE state='open') available,
    COUNT(*) FILTER (WHERE state='sold' AND COALESCE(paidAt,0)=0 AND due>0) unpaid,
    COALESCE(SUM(due) FILTER (WHERE state='sold' AND COALESCE(paidAt,0)=0 AND due>0),0) owed,
    COUNT(*) FILTER (WHERE state='sold' AND COALESCE(due,0)<=0) unknown
    FROM kg_item`).get();
  const settings = poster.store.settings();
  const summary = accountSummary(poster.store, postingPeriod, now);
  const posting = {...summary, activity:poster.activity(), autoReview:statusLine(poster,now), accounts:summary.accounts.map(({acc,...row}) => ({...row,
    target:row.removed ? 0 : poster.store.targetOf(acc,settings),
    held:!!poster.runners?.[acc]?.hold,
    pausedUntil:Number(settings.pausedUntil?.[acc]) > now ? Number(settings.pausedUntil[acc]) : 0
  }))};
  const rates = upRates(poster.store, postingPeriod, now);
  const up = {...rates, accounts:rates.accounts.map(({acc,...row}) => row), advice:upSuggestion(poster.store, now)};
  const {notion,drive} = inventory.status();
  const sync = source => ({configured:!!source.configured, busy:!!source.busy, error:!!source.configured && !!source.error, at:Number(source.lastAt)||0});
  const web = key => {
    try { return JSON.parse(sql.prepare('SELECT v FROM web_settings WHERE k=?').get(key)?.v || 'null') || {}; }
    catch { return {}; /* Bản ghi cũ hỏng không được làm mất số liệu bán hàng. */ }
  };
  const published = web('published'), publish = web('publishState');
  const systems = {notion:sync(notion), drive:sync(drive), scanning:!!scanner.status.running, published:Number(published.at) || 0,
    web:{failing:publish.fails > 0 ? Number(publish.since) || 0 : 0, unchecked:published.verified === false}};
  // Lượt chờ đối soát không mất theo ngày, nên lấy đúng tổng của bảng Đối soát lượt gửi.
  const tasks = {pending:pendingCount(sql), review:saleCheck.count(), backlog:notion.backlog || 0,
    publications:poster.store.reviewPublications(1)[0]?.total || 0,
    paused:posting.accounts.filter(a => a.pausedUntil).length, fix:countToFix(poster.store, now), refused:postRefused.total(poster.store),
    scanStopped:(scanner.status.accounts || []).filter(a => a.alert).length, blind:(scanner.status.accounts || []).filter(a => a.blind && !a.alert).length,
    webHeld:publish.problems?.length || 0, webRequests:webRequests?.() || 0};
  return {stock,kg,posting,up,systems,tasks,limits:accLimits.report(poster.store, now)};
}

function createDashboard(deps) {
  const sql = deps.db.db;
  return (params, now=Date.now()) => {
    const range = period(params, now);
    const {from,to,today} = range;
    if (params.get('detail')==='1') {
      const page = Math.max(0,Math.min(100000, Number.parseInt(params.get('page'),10)||0));
      const rows = sql.prepare(SALES + `SELECT id,d,name,amount,cost FROM sold WHERE d BETWEEN ? AND ?
        ORDER BY d DESC, name, amount, cost LIMIT 51 OFFSET ?`).all(from,to,page*50);
      return {rows:rows.slice(0,50),more:rows.length>50};
    }
    const consign = sql.prepare(`SELECT COUNT(*) orders, COALESCE(SUM(final),0) amount,
      COALESCE(SUM(final-due) FILTER (WHERE due>0 AND final>0),0) gross,
      COUNT(*) FILTER (WHERE COALESCE(due,0)<=0 OR COALESCE(final,0)<=0) missing
      FROM kg_item WHERE state='sold' AND closedAt>=? AND closedAt<?`).get(midnight(from),midnight(offset(to,1)));
    return {at:now,range,...sales(sql,range),consign,...operations(deps,today,now,params.get('posting') || 'today')};
  };
}

module.exports = {createDashboard,period};
