'use strict';

// Được gọi trong needs-worker. Chỉ đọc dữ liệu cục bộ, trả từng trang
// bằng các trường hiển thị tường minh, không chuyển nguyên bản ghi khách.
const {parse} = require('./assistant-question');
const {sales} = require('./market-capital');
const {inventory,day} = require('./item-insights');
const {comparisons,compareView} = require('./market-offers');
const {MarketSourcing} = require('./market-sourcing');
const {median} = require('./market');
const finance = require('./order-finance');
const {active,clean,fold,code,safeLink,DAY} = require('./needs-match');

const money = n => n.toLocaleString('vi-VN')+' ₫';
const date = iso => iso ? iso.split('-').reverse().join('/') : 'Thiếu ngày';
const join = (...parts) => parts.filter(Boolean).join(' · ');
const nameOf = row => join(row.code,clean(row.name,150)) || 'Chưa ghi tên';
const inRange = (date,range) => !range || (date>=range.from && date<=range.to);

function scope({range,term}) {
  const period = range && (range.from===range.to ? date(range.to) : date(range.from)+' – '+date(range.to));
  return join(period,term && 'Lọc “'+term+'”');
}

function matches(term, label, stt='') {
  if (!term) return true;
  if (/^\d+$/.test(term)) return !!stt && Number(stt)===Number(term);
  const words = new Set(fold(label).split(/[^a-z0-9]+/));
  return term.split(/[\s-]+/).every(word=>words.has(word));
}

function proof(q, rows, render) {
  const limit = 12;
  const offset = q.offset>=rows.length ? 0 : q.offset;
  return {offset,limit,total:rows.length,rows:rows.slice(offset,offset+limit).map(render)};
}

function salesAnswer(engine,q,now) {
  const all = sales(engine.x,engine.dict,'',now).filter(r=>matches(q.term,r.name,r.code));
  const sold = all.filter(r=>inRange(r.date,q.range));
  const metric = q.gross ? 'Lãi gộp' : 'Doanh số';
  const groups = new Map();
  let total = 0, count = 0, ungrouped = 0, noCost = 0;
  for (const r of sold) {
    if (q.rank==='brand') r.group = r.item.brand;
    if (q.rank==='model') r.group = r.item.sku && r.item.brand+' '+r.item.model;
    if (q.rank==='item') r.group = join(r.orderId && 'Đơn #'+r.orderId,nameOf(r));
    if (q.rank && !r.group) { ungrouped++; continue; }
    if (q.gross && !r.cost) { noCost++; continue; }
    const value = q.gross ? r.price-r.cost : r.price;
    count++;
    total += value;
    if (q.rank) {
      const key = q.rank==='item' ? r : r.group;
      if (!groups.has(key)) groups.set(key,{name:r.group,count:0,value:0});
      r.summary = groups.get(key);
      r.summary.count++;
      r.summary.value += value;
    }
  }
  const sorted = [...groups.values()].sort((a,b)=>b.value-a.value);
  let title = metric+' '+money(total)+' từ '+count+' giao dịch';
  let ranking;
  if (!count) {
    title = sold.length ? 'Chưa đủ dữ liệu để tính '+metric.toLowerCase() : 'Chưa có giao dịch khớp câu hỏi';
  } else if (q.rank) {
    const top = sorted[0];
    const tied = sorted.filter(g=>g.value===top.value);
    const unit = {brand:'hãng',model:'mẫu',item:'món'}[q.rank];
    title = (tied.length>1 ? tied.length+' '+unit+' đồng hạng' : top.name)+' · '+metric.toLowerCase()+' cao nhất '+money(top.value);
    ranking = sorted.slice(0,5).map(g=>join(g.name,money(g.value),g.count+' giao dịch'));
    sold.sort((a,b)=>(b.summary?.value ?? -Infinity)-(a.summary?.value ?? -Infinity));
  }
  const undated = q.range && all.filter(r=>!r.date).length;
  return {
    title,ranking,
    note:join('Hàng nhà đã chốt',!q.range && 'Mọi thời điểm',scope(q),
      q.gross ? 'Giá bán trừ vốn trong Kho, trước chi phí' : 'Tính theo giá bán, kể cả đơn đang chờ tiền'),
    warning:join(undated && undated+' giao dịch thiếu ngày bán ngoài kỳ tính',
      ungrouped && 'Bỏ qua '+ungrouped+' giao dịch chưa rõ hãng hoặc mẫu',
      noCost && 'Bỏ qua '+noCost+' giao dịch thiếu vốn'),
    ...proof(q,sold,r=>({
      label:nameOf(r),orderId:r.orderId,
      detail:join(date(r.date),!r.orderId && 'Ghi bán cũ hoặc Kho',q.rank && q.rank!=='item' && (r.group||'Chưa rõ nhóm'),q.gross && 'Chốt '+money(r.price)),
      value:q.gross ? (r.cost ? 'Lãi '+money(r.price-r.cost) : 'Thiếu vốn') : money(r.price)
    }))
  };
}

function stockAnswer(engine,q,now) {
  const current = inventory(engine.x,now).filter(r=>r.kind!=='bundle' &&
    ['available','held'].includes(r.state) && (!q.group || r.kind===q.group) && matches(q.term,join(r.code,r.name),r.code));
  const undated = current.filter(r=>!Number.isFinite(r.age)).length;
  const rows = current.filter(r=>{
    if (!q.operator) return true;
    if (!Number.isFinite(r.age)) return false;
    if (q.operator==='duoi') return r.age<q.days;
    if (['tu','it nhat'].includes(q.operator)) return r.age>=q.days;
    return r.age>q.days;
  }).sort((a,b)=>(b.age??-1)-(a.age??-1));
  const oldest = rows[0];
  let title = rows.length+' món trong kho';
  if (!current.length) title = 'Chưa có món trong kho khớp câu hỏi';
  else if (q.byAge && undated===current.length) title = 'Chưa có ngày nhập để tính thời gian tồn';
  else if (q.operator) {
    const op = {tren:'trên',hon:'hơn',qua:'quá',tu:'từ','it nhat':'ít nhất',duoi:'dưới'}[q.operator];
    title = rows.length+' món tồn '+op+' '+q.days+' ngày';
  }
  else if (q.byAge && oldest) title = nameOf(oldest)+' · '+oldest.age+' ngày';
  const kind = {own:'Hàng nhà',kg:'Ký gửi'}[q.group] || 'Hàng nhà và ký gửi';
  return {
    title,
    note:join('Kho hiện tại',scope(q),kind,'Gồm cả món giữ cọc',q.byAge && !q.operator && current.length+' món'),
    warning:undated ? undated+' món thiếu ngày nhập. Mở chi tiết món để bổ sung.' : '',
    ...proof(q,rows,r=>({
      label:nameOf(r),itemKey:r.key,value:Number.isFinite(r.age) ? r.age+' ngày' : 'Thiếu ngày nhập',
      detail:join(r.kind==='kg'?'Ký gửi':'Hàng nhà',r.state==='held' && 'Giữ cọc',r.entered && 'Nhập '+date(r.entered))
    }))
  };
}

const ledgers = {
  pending:['COD chờ thu','remaining'], received:['Đã nhận, gồm cọc','received'],
  owed:['Nợ chủ ký gửi','owed'], paidOwner:['Đã trả chủ','paidOwner'],
  deposit:['Cọc đang giữ','held'], expense:['Chi phí','amount'], capital:['Vốn tồn','cost'],
  unknown:['Đơn chưa đối chiếu'], shipping:['Đơn đang giao'], delivered:['Đơn đã giao'],
  returned:['Đơn đã hoàn hoặc hủy']
};

function ledgerAnswer(x,{filter}) {
  const {rows,totals,more} = finance.report(x,filter);
  const [name,field] = ledgers[filter];
  const count = more ? 'trên '+rows.length : rows.length;
  let title = name+' · '+(field ? money(totals[filter]) : count+' đơn');
  if (!rows.length) title = 'Chưa ghi nhận '+name.toLowerCase();
  if (filter==='capital' && !totals.capital && totals.missingCost) title = 'Chưa có giá vốn để tính vốn tồn';
  const incomplete = ['pending','received'].includes(filter) && totals.unknown;
  return {
    title,filter,
    note:join('Sổ dòng tiền hiện tại',rows.length>12 && 'Hiện 12 dòng đầu, mở sổ để xem tất cả'),
    warning:join(incomplete && incomplete+' đơn chưa đối chiếu',
      filter==='capital' && totals.missingCost && totals.missingCost+' món thiếu vốn'),
    rows:rows.slice(0,12).map(r=>{
      if (filter==='capital') return {label:nameOf({code:r.stt,name:r.name}),itemKey:'i:'+r.itemId,
        value:r.cost>0 ? money(r.cost) : 'Thiếu vốn'};
      const orderId = r.orderId || (r.ref.startsWith('o:') && Number(r.ref.slice(2)));
      const tag = {k:'Ký gửi',l:'Giao dịch cũ',h:'Giữ cọc'}[r.ref[0]];
      const eventAt = filter==='returned' ? r.cancelledAt : filter==='received' ? r.receivedAt : 0;
      const stamp = eventAt ? date(day(eventAt)) : r.at && (filter==='expense'?'Ngày chi ':'Ghi nhận ')+date(day(r.at));
      return {label:clean(r.name)||tag||'Khoản chi #'+r.id,orderId,
        detail:join(stamp,tag,filter==='pending' && r.held && 'Đã cọc '+money(r.held)),
        value:field ? money(r[field]) : r.price ? 'Chốt '+money(r.price) : ''};
    })
  };
}

function orderAnswer(x,{id}) {
  const order = x.prepare('SELECT id,itemName,amount,deposit,cancelledAt,notionState FROM sales_order WHERE id=?').get(id);
  if (!order) return {title:'Chưa tìm thấy đơn #'+id, note:'Kiểm tra lại số đơn trong sổ dòng tiền.',filter:'all'};
  const p = finance.details(x,order);
  const states = {new:'Chưa giao',shipping:'Đang giao',delivered:'Đã giao',returned:'Đã hoàn',cancelled:'Đã hủy'};
  return {
    title:join('Đơn #'+id,states[p.delivery],p.method==='cod' && 'COD'),
    note:join('Giá chốt '+money(order.amount),p.ship && 'Phí giao '+money(p.ship),p.trade && 'Nhận đổi '+money(p.trade.value)),
    warning:order.notionState.startsWith('undo_') ? 'Đơn đang hoàn tác.' : '',
    rows:[{label:clean(order.itemName),orderId:id,detail:'Đã nhận '+money(p.received),value:'Còn thu '+money(p.left)}]
  };
}

function buyersAnswer(engine,q,now) {
  const rows = [];
  if (q.searching) {
    for (const r of engine.rows.values()) {
      const product = join(r.brand,r.model,r.type);
      if (!active(r) || (r.untilAt && r.untilAt<=now) || !inRange(day(r.at),q.range) || !matches(q.term,product)) continue;
      rows.push({person:r.person ? 'fb:'+r.person : r.id, name:r.name, product, at:r.at, needId:r.id, source:r.source});
    }
  } else {
    const start = q.range ? Date.parse(q.range.from+'T00:00:00') : 0;
    const until = q.range ? Date.parse(q.range.to+'T23:59:59.999') : now;
    const comments = engine.x.prepare(
      'SELECT c.author name,c.authorId person,c.seenAt at,p.link,i.stt,'+
      "COALESCE(NULLIF(i.name,''),NULLIF(p.title,''),j.title,'') product "+
      'FROM pcmt c JOIN ppost p ON p.id=c.postId LEFT JOIN pjob j ON p.jobId=j.id '+
      "LEFT JOIN items i ON i.id=COALESCE(NULLIF(p.itemId,''),j.itemId) "+
      'WHERE c.verified=1 AND c.buyer=1 AND c.dismissedAt=0 AND c.seenAt BETWEEN ? AND ?');
    for (const r of comments.iterate(start,Math.min(until,now))) {
      if (!matches(q.term,r.product,r.stt)) continue;
      r.person = clean(r.person);
      rows.push(r);
    }
  }
  rows.sort((a,b)=>b.at-a.at);
  const people = new Set(rows.map(r=>r.person).filter(Boolean));
  const unknown = rows.filter(r=>!r.person).length;
  const unit = q.searching ? 'nhu cầu' : 'lượt hỏi';
  let title = rows.length ? join(people.size+' khách có mã',rows.length+' '+unit) : 'Chưa ghi nhận '+unit+' phù hợp';
  let ranking;
  if (q.rank && people.size) {
    const groups = new Map();
    for (const row of rows) {
      const key = code(row.product);
      if (!row.person || !key) continue;
      if (!groups.has(key)) groups.set(key,{name:clean(row.product),buyers:new Set()});
      groups.get(key).buyers.add(row.person);
    }
    const sorted = [...groups.values()].sort((a,b)=>b.buyers.size-a.buyers.size);
    if (sorted.length) {
      const tied = sorted.filter(g=>g.buyers.size===sorted[0].buyers.size);
      title = join(tied.length>1 ? tied.length+' mẫu đồng hạng' : sorted[0].name,sorted[0].buyers.size+' khách');
      ranking = sorted.slice(0,5).map(r=>join(r.name,r.buyers.size+' khách'));
      rows.sort((a,b)=>(groups.get(code(b.product))?.buyers.size||0)-(groups.get(code(a.product))?.buyers.size||0));
    }
  }
  return {
    title,ranking,
    note:join(q.searching ? 'Đã ghi nhớ · Nhu cầu còn hiệu lực' : 'Bình luận hỏi mua đã xác minh trên bài của shop',scope(q)),
    warning:unknown ? unknown+' lượt thiếu mã khách, chỉ tính vào lượt hỏi.' : '',
    ...proof(q,rows,r=>({label:clean(r.name)||'Khách ẩn danh',detail:join(clean(r.product),r.source),value:date(day(r.at)),
      needId:r.needId,url:safeLink(r.link,true)}))
  };
}

function offerSnapshot(engine,range,now) {
  const market = engine.market ??= new MarketSourcing(engine);
  market.at = now;
  const scope = {days:7,region:'',ptype:''};
  if (!range) return market.snapshot(scope,now);

  const start = Date.parse(range.from+'T00:00:00');
  const end = Math.min(Date.parse(range.to+'T23:59:59.999'),now);
  // Dùng chung dữ liệu Thị trường theo số ngày tròn. Kỳ đã kết thúc
  // cần khóa riêng để bài đăng sau kỳ không che bài cũ khi gỡ trùng.
  scope.days = Math.ceil((end-start+1)/DAY);
  if (end<now) scope.to = range.to;
  const cache = market.snapshot(scope,end);
  // Bài mới nhất được giữ trước, nên có thể cắt phần dư đầu kỳ sau khi gỡ trùng.
  if (cache.calendar?.start!==start) {
    cache.calendar = {start,offers:cache.offers.filter(r=>r.at>=start)};
  }
  return cache.calendar;
}

function offersAnswer(engine,q,now) {
  const cache = offerSnapshot(engine,q.range,now);
  const {offers} = cache;
  const name = r => join(r.item.brand,r.item.model,r.item.variant,r.item.type);
  const matchesQuery = r => matches(q.term,name(r));
  const note = join('Giá rao lẻ',scope(q),!q.range && '7 ngày qua');
  if (q.low) {
    cache.compared ??= comparisons(offers);
    const rows = cache.compared.filter(c=>c.low && matchesQuery(c.row));
    return {
      title:rows.length+' bài rao thấp hơn trung vị ít nhất 15%',
      note:join(note,'Cùng mẫu, phiên bản và tình trạng'),
      warning:!rows.length ? 'Cần ít nhất 3 bài đối chiếu có giá và liên kết rõ để xác định bài giá thấp.' : '',
      ...proof(q,rows,c=>({
        label:name(c.row),value:money(c.row.price),url:c.row.url,
        detail:join(c.row.condition,c.count+' bài đối chiếu','Trung vị '+money(c.median)),sources:compareView(c).sources
      }))
    };
  }
  if (cache.search?.term!==q.term) {
    cache.search = {term:q.term,rows:offers.filter(matchesQuery)};
  }
  const {rows} = cache.search;
  const prices = rows.filter(r=>r.price && r.item.sku);
  const groups = new Set(prices.map(r=>r.item.key));
  let title = 'Chưa đủ bài rao có hãng, mẫu và giá rõ';
  if (groups.size===1) title = 'Giá rao trung vị '+money(median(prices.map(r=>r.price)));
  if (groups.size>1) title = 'Có nhiều mẫu hoặc phiên bản. Hãy ghi rõ mẫu cần so giá.';
  return {
    title,note:join(note,prices.length+'/'+rows.length+' bài đủ giá và mẫu'),
    warning:groups.size===1 && prices.length<3 ? 'Dưới 3 bài có giá rõ. Mức tham khảo còn ít dữ liệu.' : '',
    ...proof(q,rows,r=>({label:name(r),detail:join(date(day(r.at)),r.condition,r.problem),
      value:r.price ? money(r.price) : 'Chưa rõ giá',url:r.url}))
  };
}

function answer(engine,body,now) {
  const query = parse(body,now);
  if (query.kind==='clarify') return {title:'Cần làm rõ câu hỏi',note:query.note,clarify:true};
  // Cùng một phiên đọc cho số tổng và các dòng căn cứ khi cửa sổ khác
  // vừa nhận COD hoặc sửa ngày nhập. Dùng lại giao dịch ngoài nếu có.
  engine.x.exec('SAVEPOINT assistant_read');
  try {
    switch (query.kind) {
      case 'stock': return stockAnswer(engine,query,now);
      case 'sales': return salesAnswer(engine,query,now);
      case 'order': return orderAnswer(engine.x,query);
      case 'finance': return ledgerAnswer(engine.x,query);
      case 'buyers': return buyersAnswer(engine,query,now);
      case 'offers': return offersAnswer(engine,query,now);
    }
  } finally { engine.x.exec('RELEASE assistant_read'); }
}

module.exports = {answer};
