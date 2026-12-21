'use strict';

const { randomUUID } = require('node:crypto');
const { priceVnd, facebookProfile } = require('../../public/sale-input');
const { label } = require('../consign');
const { consignCode } = require('../consign-stock');
const { invoice } = require('./invoice');

// Dữ liệu ký gửi chỉ dành cho màn Hóa đơn. Không ghép vào danh sách dựng website.
function consignedProducts(consign) {
  if (!consign) return [];
  return consign.all().filter(item => item.state==='open' && item.status!=='daban' &&
    !consign.removing.has(item.id)).map(item => ({
      id:'kg:'+item.id, code:consignCode(item.id), name:label(item.title || item.name).name,
      price:item.price || item.asking || null, rev:item.rev, updatedAt:item.updatedAt || 0,
      needsDue:!item.due
    }));
}

function resolveLines(lines, stock, consign) {
  if (!Array.isArray(lines) || !lines.length || lines.length>30) throw Error('Chọn từ 1 đến 30 món trên mỗi hóa đơn.');
  const products = new Map(stock.filter(r=>!r.sold && r.code).map(r=>[r.id,r]));
  for (const item of consignedProducts(consign)) products.set(item.id,item);
  const selected = new Set();
  return lines.map(line => {
    const price = priceVnd(line?.price);
    if (!price) throw Error('Nhập giá chốt từng món từ 1 đến 1 tỷ đồng.');
    if (line.manual===true) {
      const name = String(line.name || '').trim().replace(/\s+/g,' ');
      if (!name || name.length>130 || line.id) throw Error('Nhập tên món viết tay, tối đa 130 ký tự.');
      return {kind:'manual', code:'', name, price};
    }
    const row = products.get(line.id);
    if (!row) throw Error('Có món đã bán hoặc không còn trong kho. Tải lại danh sách.');
    if (selected.has(row.id)) throw Error('Món #'+row.code+' đã có trên hóa đơn.');
    selected.add(row.id);
    if (line.id.startsWith('kg:')) {
      const record = consign.get(Number(row.id.slice(3)));
      const photos = consign.folders.get(record.dir)?.photos || [];
      return {...row, kind:'consign', price, listed:row.price, dir:record.dir, photos,
        photoRoot:consign.drive.root(), due:record.due};
    }
    return {kind:'home', id:row.id, name:row.name, code:row.code, price, listed:row.price,
      specs:row.specs, photos:row.photos, dir:row.dir, updatedAt:row.updatedAt};
  });
}

// Chia giá sau giảm theo tỷ lệ từng dòng. Ưu tiên các món đã giữ cọc cao,
// tính bằng đồng nguyên và dồn sai số làm tròn vào phần còn lại.
function splitPrices(rows, total, prices) {
  let weight = rows.reduce((sum,row)=>sum+row.price,0);
  let minimum = rows.reduce((sum,row)=>sum+row.floor,0);
  if (total > weight) throw Error('Tiền cọc thêm vượt giá các món chưa giữ cọc.');
  if (total < minimum) throw Error('Giảm chiết khấu để giữ đủ tiền cọc và giá bán từng món.');
  rows.sort((a,b)=>b.floor/b.price - a.floor/a.price);
  for (const {index,price,floor} of rows) {
    if (floor > price) throw Error('Giá bán của món thấp hơn cọc đã giữ.');
    minimum -= floor;
    const rounded = Number((BigInt(total)*BigInt(price)+BigInt(Math.floor(weight/2)))/BigInt(weight));
    prices[index] = Math.min(total-minimum,Math.max(floor,rounded));
    total -= prices[index];
    weight -= price;
  }
}

function netPrices(items, total, deposits, extraDeposit = 0) {
  const prices = [];
  const rows = items.map((item,index)=>({
    index, price:item.price, held:deposits.has(item.id), floor:deposits.get(item.id) || 1
  }));
  splitPrices(rows,total,prices);
  // Chỉ món chưa giữ cọc mới nhận được cọc thêm. Nếu chia theo tỷ lệ
  // chưa đủ, dành đúng khoản này cho cả nhóm rồi chia lại trong từng nhóm.
  const available = rows.filter(row=>!row.held);
  if (available.reduce((sum,row)=>sum+prices[row.index],0) < extraDeposit) {
    splitPrices(available,extraDeposit,prices);
    splitPrices(rows.filter(row=>row.held),total-extraDeposit,prices);
  }
  return prices;
}

// Lưu bản xem trước ngắn hạn trên máy. Lúc xác nhận, chỉ nhận mã bản xem trước
// và đối chiếu lại tồn kho, không nhận lại tổng tiền hay tên hàng từ trình duyệt.
function invoiceCart({rows,consign,settings,db,remover}) {
  const previews = new Map();
  const maxAge = 60*60*1000;
  async function resolve(lines) {
    const stock = lines.some(line=>line?.id && !String(line.id).startsWith('kg:')) ? (await rows()).rows : [];
    return resolveLines(lines,stock,consign);
  }

  async function preview(b) {
    if (b.record || b.sold || b.confirm) throw Error('Xuất ảnh trước khi xác nhận ghi bán.');
    if (!Array.isArray(b.lines)) throw Error('Chọn món để xuất hóa đơn.');
    const items = await resolve(b.lines);
    const link=facebookProfile(b.facebookLink)?.url;
    let prior=0;
    const deposits=new Map();
    if (link && remover?.sales?.saleLead) {
      const url=new URL(link);
      const person=url.searchParams.get('id') || url.pathname.slice(1);
      const held=new Map();
      for (const item of items) {
        if (item.kind!=='home') continue;
        const lead=remover.sales.saleLead({itemId:item.id},person);
        if (lead?.deposit && !held.has(lead.id)) {
          held.set(lead.id,lead.deposit);
          deposits.set(item.id,lead.deposit);
        }
      }
      prior=[...held.values()].reduce((sum,value)=>sum+value,0);
    }
    if (prior && (!b.deposit || b.deposit==='0')) {
      b={...b, deposit:prior, payMode:b.payMode==='cod' ? 'coc' : b.payMode};
    }
    const key = randomUUID();
    const number = key.slice(0,8).toUpperCase();
    const {image,message,note,pay,sale} = await invoice(items,b,settings.config(),{
      number,channel:db.getSettings().browserChannel,minimumPrice:prior+items.length-deposits.size
    });
    if (pay.deposit<prior) throw Error('Tiền cọc thấp hơn khoản đã giữ trong hồ sơ khách.');
    const prices=netPrices(items,sale.price,deposits,pay.deposit-prior);
    for (const [id,draft] of previews) {
      if (Date.now()-draft.at > maxAge || previews.size >= 30) previews.delete(id);
    }
    const config = db.getSettings();
    previews.set(key,{at:Date.now(), key, number, items, sale, pay, prices,
      source:config.notionSyncedSource, customers:config.notionCustomerSource});
    return {key, image, message, note, recorded:false, prior, deposit:pay.deposit, mode:pay.mode,
      allocation:pay.discount ? {prices,net:sale.price,ship:pay.total-sale.price,discount:pay.discount} : undefined};
  }

  async function current(key) {
    const draft = previews.get(key);
    if (!draft || Date.now()-draft.at > maxAge) throw Error('Bản xem trước đã hết hạn. Xuất lại ảnh trước khi ghi.');
    const {items} = draft;
    const latest = await resolve(items.map(item => ({...item, manual:item.kind==='manual'})));
    const config = db.getSettings();
    if (JSON.stringify(latest)!==JSON.stringify(items) || draft.source!==config.notionSyncedSource ||
        draft.customers!==config.notionCustomerSource) {
      throw Error('Kho hoặc nguồn Notion vừa thay đổi. Kiểm tra và xuất lại ảnh.');
    }
    return draft;
  }
  return {preview,current};
}

module.exports = {invoiceCart,consignedProducts,netPrices};
