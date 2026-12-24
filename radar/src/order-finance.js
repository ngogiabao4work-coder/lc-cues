'use strict';

const { priceVnd } = require('../public/sale-input');
const { autoKeys } = require('./match');

function reject(message, http = 400) {
  throw Object.assign(new Error(message), { http });
}
function amount(value, label) {
  if (value == null || value === '' || value === 0 || value === '0') return 0;
  return priceVnd(value) || reject('Kiểm tra ' + label + ' (VND).');
}
const text = value => String(value ?? '').trim().slice(0,160);

function terms(input, price, priorDeposit = 0) {
  const channel = input.channel ?? 'facebook';
  if (!['facebook','zalo','store'].includes(channel)) reject('Chọn nơi khách mua.');
  const contact = channel === 'facebook' ? '' : text(input.contact);
  if (channel === 'zalo' && !contact) reject('Nhập số hoặc tài khoản Zalo của khách.');
  const method = input.method ?? 'unknown';
  if (!['cod','ck','tm','unknown'].includes(method)) reject('Chọn cách thu tiền.');
  const deposit = amount(input.deposit, 'tiền cọc') || priorDeposit;
  if (priorDeposit && deposit !== priorDeposit) reject('Tiền cọc khác với hồ sơ đang giữ món.',409);
  if (deposit > price) reject('Giá chốt phải bằng hoặc lớn hơn tiền cọc');
  const ship = amount(input.ship, 'phí giao khách trả');
  const tradeName = text(input.tradeName);
  const tradeValue = amount(input.tradeValue,'giá nhận đổi');
  const resale = amount(input.resale,'giá bán lại');
  if ((tradeValue || tradeName || resale) && (!tradeValue || !tradeName)) reject('Nhập tên cây nhận đổi và giá nhận.');
  if (tradeValue > price) reject('Giá nhận đổi vượt giá bán.');
  const balance = price - tradeValue + ship - deposit;
  if (balance < 0) reject('Tiền cọc cộng giá nhận đổi vượt tổng đơn.');
  return { channel, contact, method, deposit, ship, tradeName, tradeValue, resale, balance };
}

function schema(x) {
  x.exec(`
    CREATE TABLE IF NOT EXISTS invoice_discount (
      orderId INTEGER PRIMARY KEY REFERENCES sales_order(id), amount INTEGER NOT NULL, shipping INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sales_payment (
      ref TEXT PRIMARY KEY, channel TEXT NOT NULL, contact TEXT NOT NULL, method TEXT NOT NULL,
      ship INTEGER NOT NULL, delivery TEXT NOT NULL, receivedAt INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1, deposit INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sales_trade (
      orderId INTEGER PRIMARY KEY REFERENCES sales_order(id), itemId TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      value INTEGER NOT NULL, resale INTEGER NOT NULL, originalCost INTEGER
    );
    CREATE TABLE IF NOT EXISTS sales_expense (
      id INTEGER PRIMARY KEY, ref TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL,
      at INTEGER NOT NULL, requestId TEXT NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS sales_expense_ref ON sales_expense(ref);
    CREATE TABLE IF NOT EXISTS sales_extra (
      ref TEXT PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sales_kg_return (
      ref TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, price INTEGER NOT NULL,
      at INTEGER NOT NULL, cancelledAt INTEGER NOT NULL, reason TEXT NOT NULL
    );
  `);
}

function record(x, orderId, at, date, cost, data) {
  const { channel, contact, method, deposit, ship, tradeName, tradeValue, resale, balance } = data;
  const received = balance === 0 || ['ck','tm'].includes(method);
  x.prepare(`INSERT INTO sales_payment (ref,channel,contact,method,ship,delivery,receivedAt,deposit)
    VALUES(?,?,?,?,?,?,?,?)`).run('o:'+orderId,channel,contact,method,ship,
      channel === 'store' && received ? 'delivered' : 'new', received ? at : 0,deposit);
  if (!tradeValue) return;
  const itemId = 'trade:' + orderId;
  x.prepare('INSERT INTO sales_trade(orderId,itemId,name,value,resale,originalCost) VALUES(?,?,?,?,?,?)')
    .run(orderId,itemId,tradeName,tradeValue,resale,cost);
  x.prepare(`INSERT INTO items(id,name,status,cost,price,url,keys,updatedAt)
    VALUES(?,?,'Còn hàng',?,?,'',?,?)`).run(itemId,tradeName,tradeValue,resale || null,JSON.stringify(autoKeys(tradeName)),at);
  x.prepare('INSERT INTO item_entry(ref,entered) VALUES(?,?)').run('i:'+itemId,date);
}

function reserveUndo(x, orderId) {
  const trade = x.prepare('SELECT itemId FROM sales_trade WHERE orderId=?').get(orderId);
  if (!trade) return;
  const sold = x.prepare('SELECT 1 FROM sales_order WHERE itemId=? AND cancelledAt=0').get(trade.itemId);
  const held = x.prepare("SELECT 1 FROM sales_lead WHERE itemId=? AND stage='deposit'").get(trade.itemId);
  const posted = x.prepare("SELECT 1 FROM sqlite_schema WHERE name='pjob'").get() &&
    x.prepare('SELECT 1 FROM pjob WHERE itemId=? AND archivedAt=0').get(trade.itemId);
  const item = x.prepare('SELECT status FROM items WHERE id=?').get(trade.itemId);
  if (sold || held || posted || item?.status !== 'Còn hàng') {
    reject('Cây nhận đổi đã thay đổi, có bài đăng, đang giữ cọc hoặc đã bán. Kiểm tra trước khi hoàn đơn.',409);
  }
  x.prepare("UPDATE items SET status='Chờ hoàn đổi' WHERE id=?").run(trade.itemId);
}

function finishUndo(x, orderId) {
  x.prepare(`UPDATE items SET status='Đã xoá',updatedAt=? WHERE status='Chờ hoàn đổi'
    AND id=(SELECT itemId FROM sales_trade WHERE orderId=?)`).run(Date.now(),orderId);
  x.prepare(`UPDATE sales_payment SET revision=revision+1,
    delivery=CASE WHEN delivery='new' THEN 'cancelled' ELSE 'returned' END WHERE ref=?`).run('o:'+orderId);
}

// Giá mới làm mất hiệu lực xác nhận đang mở. Khoản đã nhận phải giữ nguyên.
function reviseLocalPrice(x, itemId) {
  if (!x.prepare("SELECT 1 FROM sqlite_schema WHERE name='sales_payment'").get()) return;
  const edit = x.prepare(`INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery)
    VALUES(?,'facebook','','unknown',0,'new') ON CONFLICT(ref) DO UPDATE SET
    revision=sales_payment.revision+1 WHERE sales_payment.receivedAt=0`).run('l:'+itemId);
  if (!edit.changes) reject('Đã xác nhận thu tiền. Giữ nguyên giá bán khi bổ sung thông tin.',409);
}

function details(x, order) {
  const ref = 'o:'+order.id;
  const p = x.prepare(`SELECT p.*,d.amount discount,d.shipping shipDiscount FROM sales_payment p
    LEFT JOIN invoice_discount d ON d.orderId=? WHERE p.ref=?`).get(order.id,ref);
  // resale là giá lúc chốt để đối chiếu khi gửi lại đơn. Giá hiện tại lấy từ Kho.
  const trade = x.prepare(`SELECT t.itemId,t.name,t.value,t.resale,t.originalCost,i.status,i.price FROM sales_trade t
    LEFT JOIN items i ON i.id=t.itemId WHERE t.orderId=?`).get(order.id);
  const expenses = x.prepare('SELECT COALESCE(SUM(amount),0) n FROM sales_expense WHERE ref=?');
  const expense = expenses.get(ref).n;
  const due = order.amount - (trade?.value || 0) + (p?.ship || 0);
  const reversed = order.cancelledAt || order.notionState.startsWith('undo_');
  const received = reversed ? 0 : p?.receivedAt ? due : order.deposit;
  let resaleProfit = null;
  if (!reversed && trade?.status === 'Đã bán') {
    const sale = x.prepare('SELECT orderId,price FROM item_sold_local WHERE itemId=?').get(trade.itemId);
    if (sale?.price > 0) {
      const saleRef = sale.orderId ? 'o:'+sale.orderId : 'l:'+trade.itemId;
      resaleProfit = sale.price - trade.value - expenses.get(saleRef).n;
    }
  }
  return {
    ref, channel:p?.channel || 'facebook', contact:p?.contact || '', method:p?.method || 'unknown',
    discount:p?.discount || 0, shipDiscount:p?.shipDiscount || 0,
    ship:p?.ship || 0, revision:p?.revision || 0, receivedAt:p?.receivedAt || 0, received,
    delivery:order.cancelledAt ? (p?.delivery === 'returned' ? 'returned' : 'cancelled') : p?.delivery || 'new',
    left:reversed ? 0 : Math.max(0,due-received), expense,
    trade:trade && { ...trade, difference:order.amount-trade.value, resaleProfit,
      realized:reversed ? 0 : trade.originalCost > 0 ? order.amount-trade.originalCost-expense : null,
      expected:!reversed && trade.status === 'Còn hàng' && trade.price ? trade.price-trade.value : null }
  };
}

// Lấy khoản cọc đúng một lần. Đơn chốt đã thay thế hồ sơ cọc.
// Mỗi lần bán ký gửi gắn với thời điểm chốt để tránh dùng lại lần thu cũ.
const FLOW = `WITH sources AS (
  SELECT 'o:'||o.id ref, o.id orderId, o.itemName name,o.itemId,o.at,o.cancelledAt,o.notionState,
    o.amount price,o.deposit,COALESCE(t.value,0) trade,0 owed,0 paidOwner,'' owner
    FROM sales_order o LEFT JOIN sales_trade t ON t.orderId=o.id
  UNION ALL
  SELECT 'k:'||id||':'||COALESCE(closedAt,0),NULL,name,'',closedAt,0,'',final,0,0,
    CASE WHEN COALESCE(paidAt,0)=0 THEN due ELSE 0 END,
    CASE WHEN paidAt>0 THEN due ELSE 0 END,owner FROM kg_item WHERE state='sold'
  UNION ALL
  SELECT ref,NULL,name,'',at,0,'',price,0,0,0,0,'' FROM sales_extra
  UNION ALL
  SELECT ref,NULL,name,'',at,cancelledAt,'',price,0,0,0,0,owner FROM sales_kg_return
  UNION ALL
  SELECT 'h:'||id,NULL,name,itemId,updatedAt,0,'',deposit,deposit,0,0,0,'' FROM sales_lead
    WHERE stage='deposit' AND NOT EXISTS(SELECT 1 FROM sales_order o WHERE o.leadId=sales_lead.id AND o.cancelledAt=0)
  UNION ALL
  SELECT 'l:'||l.itemId,NULL,i.name,l.itemId,l.soldAt,0,'',l.price,0,0,0,0,''
    FROM item_sold_local l LEFT JOIN items i ON i.id=l.itemId WHERE l.orderId=0
    AND NOT EXISTS(SELECT 1 FROM sales_order o WHERE o.itemId=l.itemId AND o.cancelledAt=0)
), orders AS (
  SELECT s.*,COALESCE(p.method,'unknown') method,COALESCE(p.revision,0) revision,
    COALESCE(p.delivery,'new') delivery,COALESCE(p.receivedAt,0) receivedAt,
    (s.cancelledAt>0 OR s.notionState GLOB 'undo_*') reversed,
    CASE WHEN s.orderId IS NOT NULL THEN s.deposit ELSE COALESCE(p.deposit,s.deposit) END held,
    COALESCE(p.ship,0) ship,
    COALESCE(s.price,0)-s.trade+COALESCE(p.ship,0) due
    FROM sources s LEFT JOIN sales_payment p ON p.ref=s.ref
), entries AS (
  SELECT *,CASE WHEN reversed THEN 0 WHEN receivedAt>0 THEN due ELSE held END received,
    CASE WHEN NOT reversed AND receivedAt=0 THEN MAX(0,due-held) ELSE 0 END remaining
    FROM orders
) `;
const CAPITAL = ` FROM items i WHERE i.status='Còn hàng'
  AND NOT EXISTS (SELECT 1 FROM item_sold_local l WHERE l.itemId=i.id)
  AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0)
  AND NOT EXISTS (SELECT 1 FROM itemdir m JOIN drivedirs d ON m.dir=d.dir WHERE m.itemId=i.id AND d.place='ban')`;

const PENDING = "remaining>0 AND method='cod'";
function pendingCount(x) {
  return x.prepare(FLOW + 'SELECT COUNT(*) n FROM entries WHERE ' + PENDING).get().n;
}

function report(x, filter = 'all', offset = 0) {
  const filters = {
    all:'1', received:'received>0', deposit:'held>0 AND NOT reversed AND receivedAt=0',
    pending:PENDING, unknown:"receivedAt=0 AND method='unknown' AND NOT reversed AND ref NOT LIKE 'h:%'",
    owed:'owed>0', paidOwner:'paidOwner>0', returned:'reversed',
    shipping:"delivery='shipping' AND NOT reversed", delivered:"delivery='delivered' AND NOT reversed",
    expense:'', capital:''
  };
  if (!Object.hasOwn(filters,filter) || !Number.isSafeInteger(offset) || offset<0) reject('Bộ lọc không hợp lệ.');
  const totals = x.prepare(FLOW + `SELECT COALESCE(SUM(received),0) received,
    COALESCE(SUM(held) FILTER (WHERE ${filters.deposit}),0) deposit,
    COALESCE(SUM(remaining) FILTER (WHERE ${filters.pending}),0) pending,
    COUNT(*) FILTER (WHERE ${filters.unknown}) unknown,
    COALESCE(SUM(owed),0) owed,COALESCE(SUM(paidOwner),0) paidOwner,
    (SELECT COALESCE(SUM(amount),0) FROM sales_expense) expense,
    (SELECT COALESCE(SUM(i.cost*i.qty) FILTER (WHERE i.cost>0),0) ${CAPITAL}) capital,
    (SELECT COUNT(*) ${CAPITAL} AND COALESCE(i.cost,0)<=0) missingCost
    FROM entries`).get();
  totals.net = totals.received - totals.paidOwner - totals.expense;
  let sql = FLOW + 'SELECT * FROM entries WHERE ' + filters[filter] + ' ORDER BY at DESC,ref';
  if (filter==='capital') sql = "SELECT i.id itemId,i.stt,i.name||CASE WHEN i.qty>1 THEN ' ×'||i.qty ELSE '' END name,i.cost*i.qty cost "+CAPITAL+' ORDER BY cost DESC,i.id';
  if (filter==='expense') sql = 'SELECT * FROM sales_expense ORDER BY id DESC';
  const rows = x.prepare(sql + ' LIMIT 41 OFFSET ?').all(offset);
  return { totals, rows:rows.slice(0,40), more:rows.length>40 };
}

function undoConsignedSale(x,row,reason,at) {
  const id=Number(row.ref.split(':')[1]);
  const item=x.prepare("SELECT * FROM kg_item WHERE id=? AND state='sold'").get(id);
  if (!item || item.paidAt || !item.final) reject('Cần đối chiếu giao dịch với chủ trước khi hoàn.',409);
  // Khách trả hàng cho cửa hàng. Giữ lại sổ lần bán cũ và để chủ shop tự bật đăng lại.
  x.prepare('INSERT INTO sales_kg_return(ref,name,owner,price,at,cancelledAt,reason) VALUES(?,?,?,?,?,?,?)')
    .run(row.ref,item.name,item.owner,item.final,item.closedAt || 0,at,reason);
  x.prepare("UPDATE kg_item SET state='open',closedAt=NULL,final=NULL,lastPhotos='[]',goneAt=0,rev=rev+1 WHERE id=?").run(id);
  // Dòng ký gửi chưa kịp ghi Đã bán lên Notion thì khỏi ghi nữa.
  if (x.prepare("SELECT 1 FROM sqlite_schema WHERE name='invoice_consigned'").get()) x.prepare("DELETE FROM invoice_consigned WHERE ref=? AND page=''").run(row.ref);
  if (item.job) x.prepare(`UPDATE pjob SET status='dang',active=0,soldAt=0,note='',updatedAt=?
    WHERE id=? AND kind='kygui'`).run(at,item.job);
  x.prepare("INSERT INTO kg_event(item,action,amount,at) VALUES(?,'buyer_return',?,?)").run(id,item.final,at);
  row.delivery='returned';
}

function change(sales, b) {
  const x = sales.x, ref = text(b.ref);
  return sales.transaction(() => {
    const row = x.prepare(FLOW+'SELECT * FROM entries WHERE ref=?').get(ref);
    if (!row || ref.startsWith('h:') || row.reversed) reject('Đơn đã thay đổi hoặc đang hoàn tác.',409);
    if (row.revision!==b.revision) reject('Đơn vừa được cập nhật. Mở lại để kiểm tra.',409);
    const at = Date.now();
    if (b.action==='return' && ref.startsWith('k:') && b.confirm===true && text(b.reason)) {
      undoConsignedSale(x,row,text(b.reason),at);
    } else if (b.action==='expense') {
      const note = text(b.note), value = amount(b.amount,'chi phí');
      if (!note || !value || typeof b.requestId!=='string' || !/^[a-z\d-]{16,64}$/i.test(b.requestId)) reject('Nhập khoản chi và nội dung.');
      x.prepare('INSERT INTO sales_expense(ref,amount,note,at,requestId) VALUES(?,?,?,?,?)')
        .run(ref,value,note,at,b.requestId);
    } else if (b.action==='cod' && row.method==='unknown' && !row.receivedAt && row.due>0) {
      row.method='cod';
      if (ref.startsWith('k:')) row.held=amount(b.deposit,'cọc ký gửi');
      if (row.held>=row.due) reject('Tiền cọc phải nhỏ hơn số tiền cần thu COD.');
    } else if (b.action==='ship' && row.delivery==='new') row.delivery='shipping';
    else if (b.action==='deliver' && ['new','shipping'].includes(row.delivery)) row.delivery='delivered';
    else if (b.action==='receive' && !row.receivedAt && row.due>0 && b.confirm===true) {
      row.receivedAt=at;
      if (row.method==='cod') row.delivery='delivered';
    } else reject('Kiểm tra lại trạng thái giao hàng và số tiền.',409);
    x.prepare(`INSERT INTO sales_payment(ref,channel,contact,method,delivery,receivedAt,ship,deposit)
      VALUES(?,'facebook','',?,?,?,?,?) ON CONFLICT(ref) DO UPDATE SET
      delivery=excluded.delivery,method=excluded.method,receivedAt=excluded.receivedAt,deposit=excluded.deposit,
      revision=sales_payment.revision+1`).run(ref,row.method,row.delivery,row.receivedAt,row.ship,row.held);
    return {ok:true};
  });
}

module.exports = { schema, terms, record, reserveUndo, finishUndo, reviseLocalPrice, details, pendingCount, report, change };
