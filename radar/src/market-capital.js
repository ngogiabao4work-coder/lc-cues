'use strict';

const C=require('./core');
const {DAY,clean,code}=require('./needs-match');
const {product,compatible}=require('./market-offers');
const {validSaleDate}=require('../public/sale-input');
const {day}=require('./item-insights');
const {median}=require('./market');

// Đơn mới có thể có cả dấu bán cục bộ lẫn giá đồng bộ về Kho.
// Chỉ lấy giá chốt một lần. Món đã hủy không được trở lại qua bản sao cũ.
const salesQuery=String.raw`
  WITH sold AS (
    SELECT o.id orderId,o.itemId,o.itemName,o.amount,
      COALESCE(NULLIF(l.saleDate,''),date(o.at/1000,'unixepoch','localtime')) soldOn
    FROM sales_order o LEFT JOIN item_sold_local l ON l.itemId=o.itemId AND l.orderId=o.id
    WHERE o.cancelledAt=0 AND o.notionState NOT LIKE 'undo_%'
    UNION ALL
    SELECT 0,l.itemId,'',l.price,l.saleDate FROM item_sold_local l
    -- Lần bán riêng trong Kho phải được ghi sau lần hủy cuối cùng.
    WHERE l.orderId=0 AND NOT EXISTS (
      SELECT 1 FROM sales_order o WHERE o.itemId=l.itemId
        AND (o.cancelledAt=0 OR o.cancelledAt>=l.soldAt)
    )
    UNION ALL
    SELECT 0,i.id,'',i.soldPrice,i.saleDate FROM items i
    WHERE i.status='Đã bán' AND i.soldPrice>0
      AND NOT EXISTS (SELECT 1 FROM item_sold_local l WHERE l.itemId=i.id)
      AND NOT EXISTS (SELECT 1 FROM sales_order o WHERE o.itemId=i.id)
  )
  SELECT s.orderId,s.amount,s.soldOn,COALESCE(NULLIF(s.itemName,''),i.name) name,i.cost*i.qty cost,i.qty,i.stt,e.entered
  FROM sold s LEFT JOIN items i ON i.id=s.itemId LEFT JOIN item_entry e ON e.ref='i:'||s.itemId
  WHERE s.amount>0 ORDER BY s.soldOn DESC,s.orderId DESC`;

function sales(x,dict,ptype,now) {
  const rows=[],today=day(now);
  for(const sale of x.prepare(salesQuery).iterate()) {
    if(!Number.isSafeInteger(sale.amount))continue;
    const item=product({text:sale.name},dict);
    if(ptype && C.catGroup(item.type)!==ptype)continue;
    const date=validSaleDate(sale.soldOn)?sale.soldOn:'';
    if(date>today)continue;
    const days=date && validSaleDate(sale.entered) && sale.entered<=date ?
      Math.round((Date.parse(date)-Date.parse(sale.entered))/DAY) : null;
    const cost=Number.isSafeInteger(sale.cost) && sale.cost>0?sale.cost:null;
    rows.push({item,cost,days,price:sale.amount,each:sale.amount/(sale.qty || 1),date,orderId:sale.orderId,
      name:clean(sale.name),code:sale.stt?String(sale.stt).padStart(3,'0'):''});
  }
  return rows;
}

function saleProof({orderId,name,code,date,price,days}) {
  return {orderId,name,code,date,price,days};
}
function duration(rows) {
  // Bán trong ngày là 0 ngày hợp lệ. median() dùng cho giá sẽ bỏ số 0.
  const days=rows.map(r=>r.days).filter(v=>v!==null).sort((a,b)=>a-b);
  const count=days.length;
  return {dated:count,days:count?(days[(count-1)>>1]+days[count>>1])/2:null};
}
const byDemand=(a,b)=>b.customers-a.customers || b.transactions-a.transactions || b.listings-a.listings;

function valuations(offers,sold,needs) {
  const groups=new Map(),bySku=new Map();
  function group(item) {
    if(!groups.has(item.key)) {
      const g={item,sales:[],offers:[],buyers:new Set()};
      groups.set(item.key,g);
      if(!bySku.has(item.sku))bySku.set(item.sku,[]);
      bySku.get(item.sku).push(g);
    }
    return groups.get(item.key);
  }
  for(const row of sold)if(row.item.sku)group(row.item).sales.push(row);
  for(const row of offers)if(row.item.sku)group(row.item).offers.push(row);
  for(const need of needs) {
    if(!need.item.sku)continue;
    const matches=bySku.get(need.item.sku)?.filter(g=>compatible(need.item,g.item));
    if(!matches?.length)group(need.item).buyers.add(need.customer);
    else for(const g of matches)g.buyers.add(need.customer);
  }
  const rows=[];
  for(const {item,sales,offers,buyers} of groups.values()) {
    const priced=offers.filter(o=>o.price);
    const label=[item.brand+' '+item.model,item.variant,item.type].filter(Boolean).join(' · ');
    rows.push({label,customers:buyers.size,transactions:sales.length,...duration(sales),
      listings:offers.length,priced:priced.length,asking:median(priced.map(o=>o.price))||null,
      closed:median(sales.map(s=>s.each))||null,
      sales:sales.slice(0,5).map(saleProof),
      posts:priced.filter(o=>o.url).slice(0,5).map(o=>({price:o.price,url:o.url}))});
  }
  return rows.sort(byDemand);
}

function band(price) {
  if(!price)return '';
  if(price<3e6)return 'Dưới 3 triệu';
  if(price<5e6)return '3 đến dưới 5 triệu';
  if(price<1e7)return '5 đến dưới 10 triệu';
  return 'Từ 10 triệu';
}
function advice(r) {
  if(r.costed<3 || r.dated<3)return 'Chưa đủ 3 giá vốn hoặc 3 mốc nhập và bán';
  if(r.gross<=0)return 'Hạn chế gom · lãi gộp chưa dương';
  if(r.days>60)return 'Hạn chế gom · thường mất hơn 60 ngày để bán';
  if(!r.customers && r.listings>=3)return 'Hạn chế gom · có nguồn bán, chưa thấy khách tìm';
  if(r.days<=30 && r.roi>=10 && r.customers>=2 && r.customers>=r.listings)
    return 'Xem xét nhập · quay vòng nhanh, có khách tìm';
  return 'Theo dõi thêm giá và nhu cầu';
}

function capital(offers,sold,needs,dimension) {
  const groups=new Map();
  function group(item,price) {
    let label=item.brand;
    if(dimension==='model')label=item.sku ? item.brand+' '+item.model : '';
    if(dimension==='band')label=band(price);
    if(!label)return null;
    const key=code(label);
    if(!groups.has(key))groups.set(key,{label,sales:[],buyers:new Set(),listings:0});
    return groups.get(key);
  }
  let missing=0;
  for(const row of sold) {
    const g=group(row.item,row.each);
    if(g)g.sales.push(row);
    else missing++;
  }
  for(const row of offers) {
    const g=group(row.item,row.price);
    if(g)g.listings++;
  }
  for(const need of needs)group(need.item,need.max)?.buyers.add(need.customer);
  const rows=[];
  for(const {label,sales,buyers,listings} of groups.values()) {
    let invested=0,gross=0,costed=0;
    for(const s of sales)if(s.cost) {
      invested+=s.cost;
      gross+=s.price-s.cost;
      costed++;
    }
    const row={label,listings,customers:buyers.size,transactions:sales.length,costed,
      gross:costed?gross:null,roi:invested?Math.round(gross*1000/invested)/10:null,
      ...duration(sales),sales:sales.slice(0,5).map(saleProof)};
    rows.push({...row,advice:advice(row)});
  }
  return {rows:rows.sort((a,b)=>b.transactions-a.transactions||byDemand(a,b)),missing};
}

module.exports={sales,valuations,capital};
