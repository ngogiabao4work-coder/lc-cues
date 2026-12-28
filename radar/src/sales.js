'use strict';

const M = require('./match');
const finance = require('./order-finance');
const split = require('./stock-split');
const photos = require('./sale-photos');
const { facebookProfile, priceVnd, validSaleDate } = require('../public/sale-input');

const DAY = 86400000;
const STAGES = ['new', 'contacted', 'quoted', 'deposit', 'won', 'lost'];
const SOURCES = {
  radar: {
    select: `SELECT 'radar' source, p.id sourceId, p.author name, p.authorId personId, p.text, p.text context, p.link,
      p.groupName, COALESCE(p.postedApprox,p.capturedAt) seenAt, '' itemId, p.product, p.status = 'xong' contacted
      FROM posts p`,
    live: `p.intent = 'MUA' AND p.own = 0 AND p.dupOf IS NULL AND COALESCE(p.status,'') != 'xoa'`,
    key: 'p.id'
  },
  comment: {
    select: `SELECT 'comment' source, c.id sourceId, c.cAuthor name, c.cAuthorId personId, c.text, p.text context, p.link,
      p.groupName, c.capturedAt seenAt, '' itemId, p.product, c.status = 'xong' contacted
      FROM comments c LEFT JOIN posts p ON p.id = c.postId`,
    live: `c.kind = 'MUA' AND COALESCE(c.status,'') != 'xoa'`,
    key: 'c.id'
  },
  publication: {
    select: `SELECT 'publication' source, CAST(c.id AS TEXT) sourceId, c.author name, c.authorId personId, c.text, p.text context, p.link,
      p.groupName, c.seenAt, COALESCE(NULLIF(p.itemId,''),j.itemId,'') itemId,
      COALESCE(NULLIF(i.name,''),NULLIF(p.title,''),j.title,'') product, c.replied = 1 contacted
      FROM pcmt c JOIN ppost p ON p.id = c.postId LEFT JOIN pjob j ON j.id = p.jobId
      LEFT JOIN items i ON i.id = COALESCE(NULLIF(p.itemId,''),j.itemId)`,
    live: 'c.buyer = 1 AND c.verified = 1 AND c.dismissedAt = 0',
    key: 'CAST(c.id AS TEXT)'
  },
  // Tin dán tay ở tab Khách. Chỉ để tạo hồ sơ khi ghi bán, không liệt kê trong danh sách khách mới.
  inbox: {
    listed: false,
    select: `SELECT 'inbox' source, CAST(m.id AS TEXT) sourceId, m.name,
      CASE WHEN m.personId LIKE 'fb:%' THEN substr(m.personId,4) ELSE '' END personId, m.text, '' context, m.link,
      '' groupName, m.at seenAt, m.itemId, COALESCE(i.name,'') product, m.answeredAt > 0 contacted
      FROM inbox_msg m LEFT JOIN items i ON i.id = m.itemId`,
    live: 'm.closedAt = 0',
    key: 'CAST(m.id AS TEXT)'
  }
};
const invalid = (message, http = 400) => Object.assign(new Error(message), { http });
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const canCancelOrder = order => order.driveState !== 'moving' && !order.notionWriteUncertain && ['none', 'queued', 'blocked'].includes(order.notionState);
const leadFacebook = id => /^[a-z\d][a-z\d._-]*$/i.test(id || '') ? facebookProfile('facebook.com/' + id)?.url || '' : '';

function money(value, label) {
  const n = Number(value ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) throw invalid(label + ' phải là số tiền VND nguyên và không âm');
  return n;
}

function safeFacebook(link) {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.com', 'www.fb.com'].includes(u.hostname) ? u.href : '';
  } catch { return ''; }
}

class SalesStore {
  constructor(db, drive) {
    this.db = db;
    this.x = db.db;
    this.drive = drive;
    this.x.exec(`
      CREATE TABLE IF NOT EXISTS sales_lead (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, personId TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT 'new',
        itemId TEXT NOT NULL DEFAULT '', quote INTEGER NOT NULL DEFAULT 0, deposit INTEGER NOT NULL DEFAULT 0,
        nextAt INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS sales_lead_stage ON sales_lead (stage, nextAt, updatedAt);
      CREATE INDEX IF NOT EXISTS sales_lead_person ON sales_lead (personId);
      CREATE UNIQUE INDEX IF NOT EXISTS sales_lead_hold ON sales_lead (itemId) WHERE stage = 'deposit' AND itemId != '';
      CREATE TABLE IF NOT EXISTS sales_source (
        source TEXT NOT NULL, sourceId TEXT NOT NULL, leadId INTEGER NOT NULL REFERENCES sales_lead(id),
        name TEXT NOT NULL, personId TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, context TEXT NOT NULL,
        link TEXT NOT NULL, groupName TEXT NOT NULL, seenAt INTEGER NOT NULL, itemId TEXT NOT NULL DEFAULT '',
        product TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (source, sourceId)
      );
      CREATE INDEX IF NOT EXISTS sales_source_lead ON sales_source (leadId, seenAt);
      CREATE TABLE IF NOT EXISTS sales_event (
        id INTEGER PRIMARY KEY, leadId INTEGER NOT NULL REFERENCES sales_lead(id), kind TEXT NOT NULL,
        details TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sales_event_lead ON sales_event (leadId, id);
      CREATE TABLE IF NOT EXISTS sales_order (
        id INTEGER PRIMARY KEY, leadId INTEGER NOT NULL REFERENCES sales_lead(id), itemId TEXT NOT NULL,
        itemName TEXT NOT NULL, amount INTEGER NOT NULL, deposit INTEGER NOT NULL, at INTEGER NOT NULL,
        cancelledAt INTEGER NOT NULL DEFAULT 0, notionState TEXT NOT NULL DEFAULT 'none',
        notionScope TEXT NOT NULL DEFAULT '', notionTries INTEGER NOT NULL DEFAULT 0,
        notionNextAt INTEGER NOT NULL DEFAULT 0, notionError TEXT NOT NULL DEFAULT ''
      );
      CREATE UNIQUE INDEX IF NOT EXISTS sales_order_item ON sales_order (itemId) WHERE cancelledAt = 0;
      CREATE UNIQUE INDEX IF NOT EXISTS sales_order_lead ON sales_order (leadId) WHERE cancelledAt = 0;
      CREATE INDEX IF NOT EXISTS sales_order_queue ON sales_order (notionState, notionNextAt);
    `);
    if (!this.x.prepare("SELECT 1 FROM pragma_table_info('sales_source') WHERE name = 'product'").get()) {
      this.x.exec("ALTER TABLE sales_source ADD COLUMN product TEXT NOT NULL DEFAULT ''");
    }
    const columns = new Set(this.x.prepare('PRAGMA table_info(sales_order)').all().map(c => c.name));
    if (!columns.has('notionWriteUncertain')) this.x.exec(`ALTER TABLE sales_order ADD COLUMN notionWriteUncertain INTEGER NOT NULL DEFAULT 0;
      UPDATE sales_order SET notionWriteUncertain=1 WHERE cancelledAt=0 AND
        ((notionState='queued' AND notionTries>0) OR (notionState='blocked' AND notionTries>1));`);
    if (!columns.has('notionUndoNote')) this.x.exec("ALTER TABLE sales_order ADD COLUMN notionUndoNote TEXT NOT NULL DEFAULT ''");
    for (const [name, value] of [['recordKey', ''], ['driveState', 'none'], ['driveData', ''], ['driveError', '']]) {
      if (!columns.has(name)) this.x.exec(`ALTER TABLE sales_order ADD COLUMN ${name} TEXT NOT NULL DEFAULT '${value}'`);
    }
    for (const name of ['driveTries', 'driveNextAt']) {
      if (!columns.has(name)) this.x.exec(`ALTER TABLE sales_order ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
    }
    this.x.exec("CREATE UNIQUE INDEX IF NOT EXISTS sales_order_record_key ON sales_order(recordKey) WHERE recordKey != ''");
    finance.schema(this.x);
    split.schema(this.x);
    photos.schema(this.x);
    require('./inbox-schema').tables(this.x);
  }

  transaction(work) {
    // Khi chốt hóa đơn, mọi recordSale cùng thuộc một giao dịch đồng bộ.
    if (this.writing) return work();
    this.x.exec('BEGIN IMMEDIATE');
    this.writing = true;
    try {
      const result = work();
      this.x.exec('COMMIT');
      return result;
    } catch (e) {
      try { this.x.exec('ROLLBACK'); } catch { }
      throw e;
    } finally {
      this.writing = false;
    }
  }

  inbox(source, offset = 0) {
    const chosen = Object.hasOwn(SOURCES, source) ? [SOURCES[source]] : Object.values(SOURCES).filter(s => s.listed !== false);
    const start = Date.now() - 14 * DAY, limit = 50;
    const sql = chosen.map(s => `${s.select} WHERE ${s.live}`).join(' UNION ALL ');
    const rows = this.x.prepare(`SELECT i.* FROM (${sql}) i WHERE i.seenAt >= ?
      AND NOT EXISTS (SELECT 1 FROM sales_source s WHERE s.source = i.source AND s.sourceId = i.sourceId)
      ORDER BY i.seenAt DESC, i.source, i.sourceId DESC LIMIT ? OFFSET ?`).all(start, limit + 1, offset);
    return { rows: rows.slice(0, limit).map(r => this.cleanSource(r)), more: rows.length > limit };
  }

  cleanSource(r) {
    return { ...r, name: clean(r.name, 160) || 'Khách chưa rõ tên', personId: clean(r.personId, 120),
      groupName: clean(r.groupName, 200), text: clean(r.text, 4000), context: clean(r.context, 4000), product: clean(r.product, 200),
      link: safeFacebook(r.link), itemId: r.itemId || '' };
  }

  source(source, id) {
    const spec = Object.hasOwn(SOURCES, source) && SOURCES[source];
    if (!spec) throw invalid('Nguồn khách không hợp lệ');
    const row = this.x.prepare(`${spec.select} WHERE ${spec.key} = ?`).get(clean(id, 300));
    if (!row) throw invalid('Nguồn khách đã bị dọn hoặc không tồn tại', 404);
    return this.cleanSource(row);
  }

  captureOptions(source, sourceId) {
    const saved = this.x.prepare('SELECT leadId FROM sales_source WHERE source=? AND sourceId=?').get(source, clean(sourceId, 300));
    if (saved) return { id: saved.leadId, options: [] };
    const r = this.source(source, sourceId);
    const options = r.personId ? this.x.prepare(`SELECT l.id,l.name,l.stage,i.name itemName FROM sales_lead l
      LEFT JOIN items i ON i.id=l.itemId WHERE l.personId=? AND l.stage NOT IN ('won','lost') ORDER BY l.updatedAt DESC LIMIT 12`).all(r.personId) : [];
    return { id: null, name: r.name, preview: r, options };
  }

  capture(source, sourceId, targetId = 0) {
    return this.transaction(() => {
      const saved = this.x.prepare('SELECT leadId FROM sales_source WHERE source = ? AND sourceId = ?').get(source, clean(sourceId, 300));
      if (saved) {
        if (targetId && saved.leadId !== targetId) throw invalid('Nguồn này đã nằm trong hồ sơ khách khác', 409);
        return { id: saved.leadId, existing: true };
      }
      const r = this.source(source, sourceId), now = Date.now();
      let id = targetId;
      if (targetId) {
        const lead = this.lead(targetId);
        if (r.personId && lead.personId && lead.personId !== r.personId) throw invalid('Hai nguồn thuộc hai tài khoản khác nhau', 409);
        this.x.prepare(`UPDATE sales_lead SET personId = COALESCE(NULLIF(personId,''),?), updatedAt = ?, revision = revision + 1 WHERE id = ?`)
          .run(r.personId, now, id);
      } else {
        id = Number(this.x.prepare(`INSERT INTO sales_lead (name,personId,stage,createdAt,updatedAt) VALUES(?,?,?,?,?)`)
          .run(r.name, r.personId, r.contacted ? 'contacted' : 'new', now, now).lastInsertRowid);
      }
      this.x.prepare(`INSERT INTO sales_source (source,sourceId,leadId,name,personId,text,context,link,groupName,seenAt,itemId,product)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(source, r.sourceId, id, r.name, r.personId, r.text, r.context, r.link, r.groupName, r.seenAt || now, r.itemId, r.product);
      this.event(id, 'source', { source, name: r.name });
      return { id, existing: false };
    });
  }

  list(stage = 'open', q = '', offset = 0) {
    const condition = stage === 'all' ? '' : stage === 'open' ? "AND l.stage NOT IN ('won','lost')" : 'AND l.stage = ?';
    const params = STAGES.includes(stage) ? [stage] : [];
    const search = clean(q, 160).replace(/[\\%_]/g, '\\$&');
    const rows = this.x.prepare(`SELECT l.id,l.name,l.stage,l.quote,l.deposit,l.nextAt,l.updatedAt,
      COALESCE(o.itemName,i.name,'') itemName, (SELECT COUNT(*) FROM sales_source s WHERE s.leadId=l.id) sources
      FROM sales_lead l LEFT JOIN items i ON i.id=l.itemId
      LEFT JOIN sales_order o ON o.leadId=l.id AND o.cancelledAt=0
      WHERE (l.name LIKE ? ESCAPE '\\' OR COALESCE(o.itemName,i.name,'') LIKE ? ESCAPE '\\') ${condition}
      ORDER BY CASE WHEN l.nextAt > 0 AND l.stage NOT IN ('won','lost') THEN 0 ELSE 1 END,
      CASE WHEN l.nextAt > 0 THEN l.nextAt END, l.updatedAt DESC, l.id DESC LIMIT 51 OFFSET ?`)
      .all('%' + search + '%', '%' + search + '%', ...params, offset);
    const counts = Object.fromEntries(this.x.prepare('SELECT stage,count(*) n FROM sales_lead GROUP BY stage').all().map(r => [r.stage,r.n]));
    return { rows: rows.slice(0, 50), more: rows.length > 50, counts };
  }

  lead(id) {
    const row = this.x.prepare('SELECT * FROM sales_lead WHERE id = ?').get(id);
    if (!row) throw invalid('Không tìm thấy hồ sơ khách', 404);
    return row;
  }

  detail(id) {
    const lead = this.lead(id);
    const sources = this.x.prepare(`SELECT s.*, COALESCE(NULLIF(s.product,''),NULLIF(i.name,''),NULLIF(p.product,''),pub.title,'') relatedProduct
      FROM sales_source s
      LEFT JOIN items i ON i.id=s.itemId
      LEFT JOIN comments c ON s.source='comment' AND c.id=s.sourceId
      LEFT JOIN posts p ON p.id=CASE s.source WHEN 'radar' THEN s.sourceId WHEN 'comment' THEN c.postId END
      LEFT JOIN pcmt cm ON s.source='publication' AND cm.id=s.sourceId
      LEFT JOIN ppost pub ON pub.id=cm.postId
      WHERE s.leadId=? ORDER BY s.seenAt DESC,s.rowid DESC`).all(id).map(({ relatedProduct, ...row }) => this.cleanSource({ ...row, product: relatedProduct }));
    const events = this.x.prepare('SELECT * FROM sales_event WHERE leadId=? ORDER BY id DESC LIMIT 100').all(id)
      .map(r => ({ ...r, details: JSON.parse(r.details) }));
    const openOrder = this.x.prepare('SELECT id FROM sales_order WHERE leadId=? AND cancelledAt=0').get(id);
    const order = openOrder ? this.orderSync(openOrder.id) : null;
    const related = lead.personId ? this.x.prepare(`SELECT id,name,stage FROM sales_lead WHERE personId=? AND id!=? ORDER BY updatedAt DESC LIMIT 10`).all(lead.personId, id) : [];
    const available = this.inventory(id);
    if (lead.itemId) {
      const selected = this.x.prepare('SELECT id,name,price,status,url FROM items WHERE id=?').get(lead.itemId) || null;
      lead.item = selected ? { ...selected, issue: this.stockIssue(lead.itemId, lead.id), ...(this.drive?.photosOf(lead.itemId) || {}) } : null;
    }
    const clue = M.norm(sources.map(s => s.text + ' ' + s.context).join(' ').slice(0, 12000));
    const exact = new Set(sources.map(s => s.itemId).filter(Boolean));
    const matches = this.db.itemsInStock().filter(it => M.matchItem(it, clue)).map(it => it.id);
    return { lead, sources, events, order, related, available, suggestions: available.filter(i => exact.has(i.id) || matches.includes(i.id)).map(i => i.id) };
  }

  event(id, kind, details) {
    this.x.prepare('INSERT INTO sales_event(leadId,kind,details,at) VALUES(?,?,?,?)').run(id, kind, JSON.stringify(details), Date.now());
  }

  activeOrder(itemId) {
    return this.x.prepare('SELECT id,leadId,recordKey FROM sales_order WHERE itemId=? AND cancelledAt=0').get(itemId);
  }

  orderSync(id) {
    const order = this.x.prepare(`SELECT id,leadId,itemId,itemName,amount,deposit,at,notionState,notionError,notionWriteUncertain,
      driveState,driveData,driveError,cancelledAt FROM sales_order WHERE id=?`).get(id);
    if (!order) throw invalid('Đơn không tồn tại', 404);
    const { driveData, ...status } = order;
    const sale = this.recordedSale(order);
    const canLinkPhotos = !!sale && order.driveState === 'blocked' && !order.notionState.startsWith('undo_') && !JSON.parse(driveData).to;
    const payment = finance.details(this.x, order);
    // Đơn của cây tách từ dòng nhiều cây: sourceId là dòng gốc giữ ảnh và bài đăng, left là số cây dòng đó còn.
    const source = this.x.prepare(`SELECT i.id sourceId,CASE WHEN i.status='Còn hàng' THEN i.qty ELSE 0 END "left"
      FROM stock_split s JOIN items i ON i.id=s.itemId WHERE s.newId=?`).get(order.itemId);
    const photoReturn = this.x.prepare('SELECT error FROM photo_return WHERE orderId=?').get(id);
    const stt = this.x.prepare('SELECT stt FROM items WHERE id=?').get(order.itemId)?.stt;
    return { ...status, ...source, code:stt ? String(stt).padStart(3,'0') : '', ...(photoReturn && { photoReturn }), unified: !!sale, buyer:sale?.buyer || '', date:sale?.date || '', canLinkPhotos, payment,
      canCancel: !order.cancelledAt && canCancelOrder(order) };
  }

  recordedSale(order) {
    return this.x.prepare(`SELECT price,saleDate date,facebookLink,customerName buyer,saleNote note,notionCustomerId,previousPrice,channel
      FROM item_sold_local WHERE itemId=? AND orderId=?`).get(order.itemId, order.id);
  }

  saleLead(input, personId) {
    if (input.leadId) return this.lead(input.leadId);
    if (!personId) return null;
    const eligible = this.x.prepare(`SELECT * FROM sales_lead WHERE personId=? COLLATE NOCASE
      AND stage NOT IN ('won','lost') AND (itemId=? OR itemId='')`).all(personId, input.itemId);
    const exact = eligible.filter(lead => lead.itemId === input.itemId);
    const matches = exact.length ? exact : eligible;
    if (matches.length > 1) throw invalid('Có nhiều hồ sơ của khách cho món này. Kiểm tra lại liên kết Facebook và món đang bán.', 409);
    return matches[0] || null;
  }

  // Dùng cùng điều kiện ngay trước khi ghi CSKH và trong giao dịch chốt đơn.
  newSaleTerms(input, facebookUrl) {
    const { itemId, price } = input;
    const profile = facebookUrl ? new URL(facebookUrl) : null;
    const personId = profile ? profile.searchParams.get('id') || profile.pathname.slice(1) : '';
    const lead = this.saleLead(input, personId);
    if (input.leadId) {
      this.verifyRevision(lead, input.revision);
      if (lead.itemId !== itemId) throw invalid('Món trong hồ sơ vừa thay đổi, mở lại form ghi bán.', 409);
      if (['lost','won'].includes(lead.stage)) throw invalid('Hồ sơ đã đóng. Mở lại hồ sơ trước khi chốt.', 409);
    }
    if (facebookUrl && lead && leadFacebook(lead.personId) && leadFacebook(lead.personId) !== facebookUrl) {
      throw invalid('Link Facebook khác tài khoản đang gắn với hồ sơ. Kiểm tra lại người mua.', 409);
    }
    const data = finance.terms(input,price,lead?.deposit);
    const issue = this.stockIssue(itemId, lead?.id);
    if (issue) throw invalid(issue, 409);
    return { lead, data };
  }

  recordSale(input, scope = '', photo = {}) {
    const buyer = clean(input.buyer, 160), price = priceVnd(input.price);
    const useFacebook = (input.channel ?? 'facebook') === 'facebook';
    const customer = useFacebook ? facebookProfile(input.facebookLink) : { url:'' }, date = input.date;
    const note = clean(input.note, 200), key = clean(input.recordKey, 64);
    if (!buyer) throw invalid('Nhập tên khách');
    if (!price) throw invalid('Nhập giá bán hợp lệ, tối đa 1 tỷ');
    if (!validSaleDate(date)) throw invalid('Nhập ngày bán hợp lệ');
    if (!customer) throw invalid('Nhập link Facebook của khách để nối đúng người trên Notion');
    if (!/^[a-z\d-]{16,64}$/i.test(key)) throw invalid('Yêu cầu ghi bán không hợp lệ. Mở lại form để thử.');
    if (input.confirm !== true) throw invalid('Xác nhận ghi bán');
    const itemId = clean(input.itemId, 180);
    if (!itemId) throw invalid('Chọn món trước khi ghi bán');

    return this.transaction(() => {
      const previous = this.x.prepare('SELECT * FROM sales_order WHERE recordKey=?').get(key) ||
        this.x.prepare('SELECT * FROM sales_order WHERE itemId=? AND cancelledAt=0').get(itemId);
      if (previous) {
        const old = this.recordedSale(previous);
        if (previous.cancelledAt) throw invalid('Giao dịch này đã được hoàn tác. Mở form mới nếu ghi bán lại.', 409);
        const payment = finance.details(this.x,previous);
        const data = finance.terms(input,price);
        if (old && previous.itemId === itemId && (!input.leadId || previous.leadId === input.leadId) &&
            data.channel === payment.channel && data.contact === payment.contact && data.ship === payment.ship &&
            data.method === payment.method && (!data.deposit || previous.deposit === data.deposit) &&
            data.tradeName === (payment.trade?.name || '') && data.tradeValue === (payment.trade?.value || 0) &&
            data.resale === (payment.trade?.resale || 0) &&
            old.price === price && old.date === date && old.buyer === buyer && old.facebookLink === customer.url && old.note === note) {
          return this.orderSync(previous.id);
        }
        throw invalid('Món đã có giao dịch bán. Mở đơn đã ghi để xem kết quả.', 409);
      }

      const { lead, data } = this.newSaleTerms({ ...input, itemId, price }, customer.url);
      const { deposit, channel } = data;

      const x = this.x, now = Date.now();
      const item = x.prepare('SELECT name,price,cost FROM items WHERE id=?').get(itemId);
      // sales_order.leadId bắt buộc và duy nhất với đơn đang mở. Chỉ cấp khoá,
      // không sao chép thông tin người mua sang hồ sơ hay ghi hoạt động mới.
      const id = lead?.id || Number(x.prepare(`INSERT INTO sales_lead (name,stage,createdAt,updatedAt)
        VALUES ('','won',?,?)`).run(now,now).lastInsertRowid);
      const orderId = Number(x.prepare(`INSERT INTO sales_order (leadId,itemId,itemName,amount,deposit,at,notionState,notionScope,notionNextAt,
        recordKey,driveState,driveData) VALUES(?,?,?,?,?,?,'queued',?,?,?,'queued',?)`)
        .run(id, itemId, item.name, price, deposit, now, scope, now, key, JSON.stringify(photo)).lastInsertRowid);
      x.prepare(`INSERT INTO item_sold_local (itemId,soldAt,saleDate,price,facebookLink,customerName,saleNote,orderId,previousPrice,channel)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(itemId, now, date, price, customer.url, buyer, note, orderId, item.price,channel);
      finance.record(x,orderId,now,date,item.cost,data);
      if (itemId.startsWith('trade:')) {
        x.prepare(`UPDATE sales_order SET notionState='none',notionNextAt=0,driveState='skipped' WHERE id=?`).run(orderId);
      }
      x.prepare("UPDATE items SET status='Đã bán', price=?, updatedAt=? WHERE id=?").run(price, now, itemId);
      if (lead) x.prepare(`UPDATE sales_lead SET itemId=?,stage='won',
        nextAt=0,updatedAt=?,revision=revision+1 WHERE id=?`).run(itemId,now,id);
      this.db.invalidateItemCache();
      return this.orderSync(orderId);
    });
  }

  // Thử đủ điều kiện ghi bán rồi bỏ hết, để phiếu còn sai thì chưa tách cây trên Notion. Trả về mã hồ sơ khách.
  rehearse(input) {
    const undo = new Error('rehearse');
    let leadId = 0;
    try {
      this.transaction(() => {
        leadId = this.recordSale(input).leadId;
        throw undo;
      });
    } catch (error) { if (error !== undo) throw error; }
    this.db.invalidateItemCache();
    // Hồ sơ vừa tạo lúc thử đã bị bỏ, chỉ trả về hồ sơ có sẵn.
    return this.x.prepare('SELECT id FROM sales_lead WHERE id=?').get(leadId)?.id || 0;
  }

  // Dòng còn từ 2 cây thì một khách giữ cọc không chặn những cây còn lại.
  hold(itemId, leadId = 0) {
    const row = this.deposit(itemId, leadId);
    return row && !(this.x.prepare('SELECT qty FROM items WHERE id=?').get(itemId)?.qty > 1) ? row : undefined;
  }

  deposit(itemId, leadId = 0) {
    return this.x.prepare("SELECT id FROM sales_lead WHERE itemId=? AND stage='deposit' AND id!=?").get(itemId, leadId);
  }

  stockIssue(itemId, leadId = 0) {
    if (this.activeOrder(itemId)) return 'Món đã chốt trên LC Radar';
    if (this.hold(itemId, leadId)) return 'Món đang được giữ cọc cho khách khác';
    const item = this.x.prepare('SELECT status FROM items WHERE id=?').get(itemId);
    if (!item) return 'Món không còn trong danh sách kho';
    if (this.drive?.dirSold(itemId)) return 'Ảnh món nằm trong thư mục Đã Bán';
    if (item.status !== 'Còn hàng') return 'Kho chưa xác nhận món còn hàng';
    return '';
  }

  inventory(leadId) {
    return this.x.prepare(`SELECT i.id,i.name,i.price FROM items i WHERE i.status='Còn hàng'
      AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id AND o.cancelledAt=0)
      AND (i.qty>1 OR NOT EXISTS (SELECT 1 FROM sales_lead l WHERE l.itemId=i.id AND l.stage='deposit' AND l.id!=?))
      ORDER BY i.name`).all(leadId).filter(i => !this.drive?.dirSold(i.id));
  }

  verifyRevision(row, revision) {
    if (row.revision !== revision) throw invalid('Hồ sơ vừa được cập nhật. Tải lại trước khi lưu tiếp.', 409);
  }

  save(id, revision, input) {
    return this.transaction(() => {
      const prev = this.lead(id);
      this.verifyRevision(prev, revision);
      if (prev.stage === 'won') throw invalid('Đơn đã chốt. Xem phần đơn hàng để xử lý.', 409);
      const stage = String(input.stage);
      if (!STAGES.includes(stage) || stage === 'won') throw invalid('Trạng thái khách không hợp lệ');
      const name = clean(input.name, 160) || prev.name, itemId = clean(input.itemId, 180);
      const quote = money(input.quote, 'Giá báo'), deposit = stage === 'deposit' ? money(input.deposit, 'Tiền cọc') : 0;
      const nextAt = Number(input.nextAt || 0), note = clean(input.note, 3000);
      if (!Number.isSafeInteger(nextAt) || nextAt < 0 || nextAt > Date.now() + 5 * 365 * DAY) throw invalid('Mốc nhắc lại không hợp lệ');
      if (['quoted','deposit'].includes(stage) && (!itemId || !quote)) throw invalid('Chọn món và nhập giá báo trước khi lưu');
      if (stage === 'deposit' && (!deposit || deposit > quote)) throw invalid('Tiền cọc phải lớn hơn 0 và không vượt giá báo');
      if (stage === 'deposit' && this.deposit(itemId, id)) throw invalid('Món đang được giữ cọc cho khách khác', 409);
      if (itemId && (prev.itemId !== itemId || (['quoted','deposit'].includes(stage) && (prev.stage !== stage || prev.quote !== quote || prev.deposit !== deposit)))) {
        const issue = this.stockIssue(itemId, id);
        if (issue) throw invalid(issue, 409);
      }
      const updated = { stage, itemId, quote, deposit, nextAt, note, name };
      if (Object.entries(updated).every(([k,v]) => prev[k] === v)) return { id };
      this.x.prepare(`UPDATE sales_lead SET name=?,stage=?,itemId=?,quote=?,deposit=?,nextAt=?,note=?,updatedAt=?,revision=revision+1 WHERE id=?`)
        .run(name, stage, itemId, quote, deposit, nextAt, note, Date.now(), id);
      const itemName = itemId && this.x.prepare('SELECT name FROM items WHERE id=?').get(itemId)?.name;
      this.event(id, 'update', { from: prev.stage, stage, itemName: itemName || '', quote, deposit, nextAt, note });
      if (prev.stage === 'deposit' || stage === 'deposit') this.db.invalidateItemCache();
      return { id };
    });
  }

  close(id, revision, amount, notionScope = '') {
    amount = money(amount, 'Giá chốt');
    if (!amount) throw invalid('Nhập giá chốt đơn');
    return this.transaction(() => {
      const lead = this.lead(id);
      if (lead.stage === 'won') {
        const order = this.x.prepare('SELECT id,amount FROM sales_order WHERE leadId=? AND cancelledAt=0').get(id);
        if (order?.amount === amount) return { id: order.id };
        throw invalid('Đơn đã được chốt với giá khác', 409);
      }
      this.verifyRevision(lead, revision);
      if (lead.stage === 'lost') throw invalid('Mở lại hồ sơ trước khi chốt');
      if (!lead.itemId) throw invalid('Gắn món trước khi chốt');
      if (amount < lead.deposit) throw invalid('Giá chốt phải bằng hoặc lớn hơn tiền cọc');
      const issue = this.stockIssue(lead.itemId, id);
      if (issue) throw invalid(issue, 409);
      const item = this.x.prepare('SELECT name FROM items WHERE id=?').get(lead.itemId);
      const now = Date.now();
      const order = this.x.prepare(`INSERT INTO sales_order (leadId,itemId,itemName,amount,deposit,at,notionState,notionScope,notionNextAt)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(id, lead.itemId, item.name, amount, lead.deposit, now, notionScope ? 'queued' : 'none', notionScope, notionScope ? now : 0);
      this.x.prepare("UPDATE sales_lead SET stage='won', nextAt=0, updatedAt=?, revision=revision+1 WHERE id=?").run(now, id);
      this.event(id, 'order', { itemName: item.name, amount, deposit: lead.deposit });
      this.db.invalidateItemCache();
      return { id: Number(order.lastInsertRowid) };
    });
  }

  finishCancellation(order, note, restored = false) {
    const now = Date.now();
    const sale = this.recordedSale(order);
    finance.finishUndo(this.x,order.id);
    if (sale) {
      this.x.prepare('DELETE FROM item_sold_local WHERE itemId=? AND orderId=?').run(order.itemId, order.id);
      this.x.prepare("UPDATE items SET status='Còn hàng',price=?,updatedAt=? WHERE id=?").run(sale.previousPrice, now, order.itemId);
      // Notion vừa được gỡ giá, ngày và khách của lần bán này.
      if (restored) this.x.prepare("UPDATE items SET notionSaleStatus='Còn hàng',soldPrice=NULL,saleDate='',customerIds='[]' WHERE id=?").run(order.itemId);
    }
    this.x.prepare(`UPDATE sales_order SET cancelledAt=?,notionState='cancelled',notionNextAt=0,notionError='',notionWriteUncertain=0,
      driveError='',notionUndoNote=? WHERE id=?`).run(now, note, order.id);
    this.x.prepare("UPDATE sales_lead SET stage='contacted', deposit=0, updatedAt=?, revision=revision+1 WHERE id=?").run(now, order.leadId);
    if (!sale) this.event(order.leadId, 'cancel', { itemName: order.itemName, amount: order.amount, note, ...(restored ? { notionRestored: true } : {}) });
    this.db.invalidateItemCache();
    return { id: order.id };
  }

  cancelOrder(id, revision, reason, returnPhotos) {
    const note = clean(reason, 500);
    if (!note) throw invalid('Ghi lý do hủy đơn');
    return this.transaction(() => {
      this.verifyRevision(this.lead(id), revision);
      const order = this.x.prepare('SELECT * FROM sales_order WHERE leadId=? AND cancelledAt=0').get(id);
      if (!order) throw invalid('Đơn đã được hủy', 409);
      if (!canCancelOrder(order)) throw invalid('Đơn có yêu cầu ghi Notion đang thực hiện, chưa xác nhận được hoặc đã ghi. Kiểm tra đồng bộ trước khi điều chỉnh.', 409);
      finance.reserveUndo(this.x,order.id);
      if (order.recordKey) {
        if (!returnPhotos) throw invalid('Chưa thể hoàn tác ảnh của đơn này', 409);
        returnPhotos(order);
      }
      return this.finishCancellation(order, note);
    });
  }

  requestNotionUndo(id, revision, reason, scope) {
    const note = clean(reason, 500);
    if (!note) throw invalid('Ghi lý do hoàn tác đơn');
    return this.transaction(() => {
      this.verifyRevision(this.lead(id), revision);
      const order = this.x.prepare("SELECT * FROM sales_order WHERE leadId=? AND cancelledAt=0 AND notionState='sent'").get(id);
      if (!order || !scope || order.notionScope !== scope) throw invalid('Đơn hoặc nguồn Notion chưa sẵn sàng để hoàn tác', 409);
      if (order.driveState === 'moving') throw invalid('Chờ Drive hoàn tất bước đang chạy trước khi hoàn tác', 409);
      finance.reserveUndo(this.x,order.id);
      this.db.invalidateItemCache();
      if (this.x.prepare('SELECT 1 FROM item_sold_local WHERE itemId=? AND orderId!=?').get(order.itemId, order.id)) {
        throw invalid('Món đang có một giao dịch bán riêng trong kho', 409);
      }
      const now = Date.now();
      this.x.prepare("UPDATE sales_order SET notionState='undo_queued', notionNextAt=?, notionUndoNote=?, notionTries=0, notionError='' WHERE id=?").run(now, note, order.id);
      this.x.prepare('UPDATE sales_lead SET revision=revision+1, updatedAt=? WHERE id=?').run(now, id);
      if (!order.recordKey) this.event(id, 'undo_requested', { itemName: order.itemName, note });
      return { id: order.id };
    });
  }

  finishNotionUndo(orderId, returnPhotos) {
    return this.transaction(() => {
      const order = this.x.prepare("SELECT * FROM sales_order WHERE id=? AND cancelledAt=0 AND notionState='undo_writing'").get(orderId);
      if (!order) throw invalid('Yêu cầu hoàn tác đã thay đổi', 409);
      if (order.recordKey) {
        if (!returnPhotos) throw invalid('Chưa thể hoàn tác ảnh của đơn này', 409);
        returnPhotos(order);
      }
      this.x.prepare("UPDATE items SET status='Còn hàng', updatedAt=? WHERE id=? AND status='Đã bán' AND NOT EXISTS (SELECT 1 FROM item_sold_local WHERE itemId=?)")
        .run(Date.now(), order.itemId, order.itemId);
      return this.finishCancellation(order, order.notionUndoNote, true);
    });
  }
}

module.exports = { SalesStore, STAGES, leadFacebook };
