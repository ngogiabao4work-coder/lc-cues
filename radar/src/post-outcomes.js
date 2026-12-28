'use strict';

const live = "p.status='ok' AND COALESCE(p.link,'')!='' AND p.postedAt>0";
const dimensions = 'p.id,p.gid,p.groupName,p.acc,p.text,p.coverInfo,p.priceAt,p.postedAt';
const reject = (message, http=400) => { throw Object.assign(Error(message), {http}); };

// Báo cáo theo ngày chốt. Đơn nhập bù chỉ biết ngày nên lấy hết ngày đó,
// nhưng không nhận nguồn mới hơn thời điểm tạo đơn. Cây tách từ dòng nhiều cây tính cho bài của dòng gốc.
const sales = `WITH sold AS (
  SELECT o.id,COALESCE((SELECT itemId FROM stock_split WHERE newId=o.itemId),o.itemId) itemId,o.leadId,o.itemName,
    MIN(o.at,COALESCE(unixepoch(l.saleDate,'+1 day','utc')*1000-1,o.at)) at
  FROM sales_order o LEFT JOIN item_sold_local l ON l.orderId=o.id AND l.itemId=o.itemId
  WHERE o.cancelledAt=0 AND o.notionState NOT LIKE 'undo_%'
) `;

function routes(x) {
  x.exec(`CREATE TABLE IF NOT EXISTS post_order_source(
      orderId INTEGER PRIMARY KEY REFERENCES sales_order(id), source TEXT NOT NULL,
      postId INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS post_web_day(
      day TEXT PRIMARY KEY, views INTEGER, contacts INTEGER, revision INTEGER NOT NULL DEFAULT 1);`);

  function order(id) {
    if (!Number.isSafeInteger(id) || id<1) reject('Mã đơn không hợp lệ.');
    const row = x.prepare(sales + `SELECT o.id,o.itemId,o.leadId,o.at,a.revision FROM sold o
      LEFT JOIN post_order_source a ON a.orderId=o.id WHERE o.id=?`).get(id);
    if (!row) reject('Đơn đã hủy hoặc không còn tồn tại.',409);
    return row;
  }
  // Chỉ chọn bài của cây này hoặc bài có bình luận đã xác minh trong chính hồ sơ chốt đơn.
  function choices(o, postId) {
    const posts = x.prepare(`SELECT p.id,p.groupName,p.gid,p.acc,p.postedAt,substr(p.text,1,100) caption
      FROM ppost p WHERE ${live} AND p.postedAt<=? AND p.id IN (
        SELECT id FROM ppost WHERE itemId=? AND itemId!=''
        UNION
        SELECT c.postId FROM sales_source s JOIN pcmt c ON c.id=s.sourceId
        WHERE s.leadId=? AND s.source='publication' AND c.buyer=1 AND c.verified=1
          AND c.dismissedAt=0 AND c.seenAt<=?
      ) ${postId ? 'AND p.id=?' : ''} ORDER BY p.postedAt DESC,p.id DESC`);
    return posts.all(o.at,o.itemId,o.leadId,o.at,...(postId?[postId]:[]));
  }
  function saveSource({id,source,postId,revision}) {
    const o = order(id);
    if (!['post','web','other','unknown','auto'].includes(source)) reject('Nguồn đơn không hợp lệ.');
    if (source==='post' && (!Number.isSafeInteger(postId) || postId<1 || !choices(o,postId).length)) {
      reject('Bài chưa lên, đăng sau ngày chốt hoặc không liên quan đến đơn này.');
    }
    if (revision !== (o.revision || 0)) reject('Nguồn đã đổi ở cửa sổ khác. Làm mới để kiểm tra.',409);
    x.prepare(`INSERT INTO post_order_source(orderId,source,postId) VALUES(?,?,?)
      ON CONFLICT(orderId) DO UPDATE SET source=excluded.source,postId=excluded.postId,revision=revision+1`)
      .run(id,source,source==='post'?postId:0);
    return {ok:true};
  }
  function saveWeb({day,views,contacts,revision}) {
    const {valid,day:localDate} = require('./item-insights');
    if (!valid(day) || day<'2000-01-01' || day>localDate(Date.now())) reject('Ngày thống kê không hợp lệ.');
    for (const n of [views,contacts]) {
      if (n!==null && (!Number.isSafeInteger(n) || n<0 || n>1e9)) reject('Nhập số lượt nguyên không âm hoặc để trống.');
    }
    const old = x.prepare('SELECT revision FROM post_web_day WHERE day=?').get(day);
    if (revision !== (old?.revision || 0)) reject('Số liệu đã đổi ở cửa sổ khác. Làm mới để kiểm tra.',409);
    x.prepare(`INSERT INTO post_web_day(day,views,contacts) VALUES(?,?,?)
      ON CONFLICT(day) DO UPDATE SET views=excluded.views,contacts=excluded.contacts,revision=revision+1`)
      .run(day,views,contacts);
    return {ok:true};
  }
  return {
    'GET /api/post/order-options': (_,u) => choices(order(Number(u.searchParams.get('id')))),
    'POST /api/post/order-source': saveSource,
    'POST /api/post/web-day': saveWeb
  };
}

// Một đơn chỉ có một nguồn. Không suy từ tên người mua hay bài gần ngày bán nhất.
function attributed(x, from, now) {
  const orders = [];
  const rows = x.prepare(sales + `SELECT o.id,o.at,o.itemName,a.source,a.revision,a.postId,
      COUNT(s.sourceId) evidence,COUNT(p.id) matched,MIN(p.id) firstPost,MAX(p.id) lastPost
    FROM sold o LEFT JOIN post_order_source a ON a.orderId=o.id
    LEFT JOIN sales_source s ON s.leadId=o.leadId
    LEFT JOIN pcmt c ON s.source='publication' AND c.id=s.sourceId AND c.buyer=1
      AND c.verified=1 AND c.dismissedAt=0 AND c.seenAt<=o.at
    LEFT JOIN ppost p ON p.id=c.postId AND p.itemId=o.itemId AND p.itemId!='' AND ${live}
      AND p.postedAt<=c.seenAt
    WHERE o.at BETWEEN ? AND ?
    GROUP BY o.id ORDER BY o.at DESC,o.id DESC`);
  const lookup = x.prepare(`SELECT ${dimensions},(${live}) live FROM ppost p WHERE p.id=? AND p.postedAt<=?`);
  const posts = new Map();
  for (const r of rows.iterate(from,now)) {
    const auto = !r.source || r.source==='auto';
    const certain = r.matched && r.evidence===r.matched && r.firstPost===r.lastPost;
    const id = auto && certain ? r.firstPost : r.postId;
    const post = id && lookup.get(id,r.at);
    if (post) {
      post.orders = (posts.get(id)?.orders || 0)+1;
      posts.set(id,post);
    }
    const source = post ? 'post' : ['web','other'].includes(r.source) ? r.source : 'unknown';
    orders.push({id:r.id,at:r.at,name:r.itemName,revision:r.revision||0,source,auto,
      postId:post?.id,group:post?.groupName || post?.gid});
  }
  // Giao dịch cũ và ký gửi thiếu mã sales_order. Chỉ hiện để đối chiếu.
  const extra = x.prepare(`SELECT * FROM (
    SELECT 'Ký gửi' kind,name,closedAt at FROM kg_item WHERE state='sold'
    UNION ALL
    SELECT 'Đơn cũ',i.name,COALESCE(unixepoch(l.saleDate,'utc')*1000,l.soldAt)
      FROM item_sold_local l LEFT JOIN items i ON i.id=l.itemId
      WHERE l.orderId=0 AND NOT EXISTS (
        SELECT 1 FROM sales_order o WHERE o.itemId=l.itemId AND o.cancelledAt=0)
  ) WHERE at BETWEEN ? AND ?`);
  for (const r of extra.iterate(from,now)) orders.push({...r,source:'unknown'});
  orders.sort((a,b)=>b.at-a.at);
  return {orders,posts};
}

function outcomes(x,from,now,day,compare) {
  const {orders,posts} = attributed(x,from,now);
  const query = x.prepare(`SELECT ${dimensions},p.status,1 live,c.id comment,c.authorId
    FROM ppost p LEFT JOIN pcmt c ON c.postId=p.id AND c.buyer=1 AND c.verified=1 AND c.dismissedAt=0
    WHERE ${live} AND p.postedAt BETWEEN ? AND ? ORDER BY p.postedAt,p.id`);
  for (const p of query.iterate(from,now)) {
    p.orders = posts.get(p.id)?.orders || 0;
    compare.add(p);
  }
  // Đơn trong kỳ có thể xuất phát từ bài cũ. Chỉ tính đơn, không tăng lượt đăng trong kỳ.
  for (const p of posts.values()) if (!p.live || p.postedAt<from) compare.add(p,true);
  const web = x.prepare('SELECT day,views,contacts,revision FROM post_web_day WHERE day BETWEEN ? AND ? ORDER BY day DESC')
    .all(from?day(from):'',day(now));
  return {today:day(now),from:from?day(from):'',orders,web,details:compare.finish()};
}

module.exports = {routes,outcomes,attributed};
