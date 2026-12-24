'use strict';

const { facebookProfile, priceVnd } = require('../../public/sale-input');
const { money } = require('./invoice-html');

function checkout({db,cart,notion,remover,consign,runSaleSync}) {
  const x=db.db;
  x.exec(`CREATE TABLE IF NOT EXISTS invoice_batch (
    id TEXT PRIMARY KEY, at INTEGER NOT NULL, orders TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoice_consigned (
    ref TEXT PRIMARY KEY, batch TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL,
    customerSource TEXT NOT NULL, customerId TEXT NOT NULL, date TEXT NOT NULL,
    due INTEGER NOT NULL, price INTEGER NOT NULL, attempted INTEGER DEFAULT 0, page TEXT DEFAULT ''
  );`);
  const waiting = x.prepare("SELECT * FROM invoice_consigned WHERE batch=? AND page=''");
  const previous = x.prepare('SELECT orders FROM invoice_batch WHERE id=?');

  function pending() {
    return x.prepare(`SELECT batch,COUNT(*) count,MIN(date) date FROM invoice_consigned
      WHERE page='' GROUP BY batch ORDER BY date`).all();
  }

  async function sync(key) {
    const saved=previous.get(key);
    if (!saved) throw Error('Không tìm thấy hóa đơn đã ghi.');
    const result={sold:true, orderIds:JSON.parse(saved.orders), pending:0};
    const lines=waiting.all(key);
    if (!lines.length) return result;
    try {
      const remote=notion();
      const statusType=await remote.consignmentSchema();
      const pages=consign.pages;
      for (const line of lines) {
        const id=Number(line.ref.split(':')[1]);
        const check=()=>{
          const cfg=db.getSettings();
          if (cfg.notionSyncedSource!==line.source || cfg.notionCustomerSource!==line.customerSource) {
            throw Error('Nguồn Notion đã đổi. Kiểm tra lại trước khi đồng bộ ký gửi.');
          }
          const item=consign.get(id);
          if (item.state!=='sold' || line.ref!=='k:'+item.id+':'+item.closedAt || item.final!==line.price || item.due!==line.due) {
            throw Error('Món ký gửi đã thay đổi. Kiểm tra giao dịch trước khi ghi Notion.');
          }
        };
        check();
        const page=await remote.soldConsignment(line,statusType,()=>{
          check();
          if (line.attempted && Date.now()-line.attempted<60000) {
            throw Error('Đang chờ Notion xác nhận dòng vừa tạo. Thử lại sau một phút.');
          }
          x.prepare('UPDATE invoice_consigned SET attempted=? WHERE ref=?').run(Date.now(),line.ref);
        },pages?.pageOf(id));
        x.prepare('UPDATE invoice_consigned SET page=? WHERE ref=?').run(page,line.ref);
        pages?.link(id,page,'sold');
      }
    } catch (error) {
      result.pending=waiting.all(key).length;
      result.note='Đã ghi bán trên máy. Còn '+result.pending+' món ký gửi chờ Notion. '+error.message;
    }
    return result;
  }

  function plan(draft,dues) {
    const {sale,items,pay}=draft;
    const link=facebookProfile(sale.facebookLink)?.url;
    if (!link) throw Error('Nhập link Facebook khách rồi xuất lại ảnh để ghi CSKH.');
    if (!['ck','tm','coc','cod'].includes(pay.mode)) throw Error('Kiểm tra cách thanh toán.');
    const method=pay.mode==='coc' ? 'cod' : pay.mode;
    const held=new Set();
    const parts=items.map((item,index)=>{
      const data={...sale, price:draft.prices[index], itemId:item.id, recordKey:draft.key+'-'+index, confirm:true,
        method, deposit:0, ship:index===0 ? pay.total-sale.price : 0};
      if (item.kind==='home') {
        if (remover.removing.has(item.id)) throw Error('Món đang được xử lý. Kiểm tra lại kho.');
        const {lead}=remover.sales.newSaleTerms(data,link);
        if (lead?.deposit && !held.has(lead.id)) {
          held.add(lead.id);
          data.deposit=lead.deposit;
        }
      }
      if (item.kind==='consign') {
        data.due=item.due || priceVnd(dues?.[item.id]);
        if (!data.due) throw Error('Cần nhập tiền hoàn về chủ cho '+item.code+'.');
      }
      return {item,data};
    });
    // Giữ cọc đã gắn từng mã, chia phần còn lại theo thứ tự trên hóa đơn.
    let rest=pay.deposit-parts.reduce((n,p)=>n+p.data.deposit,0);
    if (rest<0) throw Error('Tiền cọc trong hồ sơ là '+money(pay.deposit-rest)+'. Sửa cọc rồi xuất lại ảnh.');
    for (const {data} of parts) {
      if (data.deposit) continue;
      data.deposit=Math.min(rest,data.price);
      rest-=data.deposit;
    }
    if (rest) throw Error('Tiền cọc không khớp các món đang giữ. Kiểm tra trước khi ghi bán.');
    return parts;
  }

  function saveExtra(draft,item,data,index,customerId,now) {
    let ref;
    if (item.kind==='consign') {
      const id=Number(item.id.slice(3));
      const record=consign.get(id);
      if (!record.due) x.prepare('UPDATE kg_item SET due=? WHERE id=?').run(data.due,id);
      consign.change({action:'sell',id,rev:item.rev,updatedAt:item.updatedAt,expected:item.listed,final:data.price});
      ref='k:'+id+':'+consign.get(id).closedAt;
      const title=item.code+' · '+item.name+' · LC-'+draft.number;
      x.prepare(`INSERT INTO invoice_consigned(ref,batch,title,source,customerSource,customerId,date,due,price)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(ref,draft.key,title,draft.source,draft.customers,customerId,data.date,data.due,data.price);
    } else {
      ref='m:'+draft.key+':'+index;
      x.prepare('INSERT INTO sales_extra(ref,name,price,at) VALUES(?,?,?,?)').run(ref,item.name,data.price,now);
    }
    const paid=data.method!=='cod' || data.deposit===data.price+data.ship;
    x.prepare(`INSERT INTO sales_payment(ref,channel,contact,method,ship,delivery,receivedAt,deposit)
      VALUES(?,'facebook','',?,?,'new',?,?)`).run(ref,data.method,data.ship,paid ? now : 0,data.deposit);
  }

  // Đơn một món cũ và giỏ nhiều món dùng cùng giao dịch để xuất lại
  // đúng giá gốc, phí giao và chiết khấu đã chốt.
  function recordOrder(data, originalPrice, originalShip) {
    if (data.price===originalPrice && data.ship===originalShip) return remover.record(data);
    return remover.sales.transaction(()=>{
      const order = remover.record(data);
      x.prepare('INSERT INTO invoice_discount(orderId,amount,shipping) VALUES(?,?,?)')
        .run(order.id,originalPrice-data.price,originalShip-data.ship);
      return order;
    });
  }

  async function confirm(input) {
    const {key,sold,dues}=input;
    if (input.confirm!==true || typeof sold!=='boolean' || typeof key!=='string') throw Error('Xác nhận đúng hóa đơn trước khi ghi.');
    if (previous.get(key)) return sync(key);
    const draft=await cart.current(key);
    const remote=notion();
    const hasConsigned=draft.items.some(item=>item.kind==='consign');
    if (sold && hasConsigned) await remote.consignmentSchema();
    const customerId=await remote.customer(draft.sale,()=>{
      if (sold) plan(draft,dues);
    });
    if (!sold) return {recorded:true,sold:false};
    try {
      if (hasConsigned && !customerId) throw Error('Chưa xác nhận mã khách trên Notion.');
      await cart.current(key);
      const parts=plan(draft,dues);
      for (const part of parts) if (part.item.kind==='home') part.data=await remover.takeOne(part.data);
      const ids=[];
      remover.sales.transaction(()=>{
        const now=Date.now();
        for (const [index,{item,data}] of parts.entries()) {
          if (item.kind==='home') {
            const order=recordOrder(data,item.price,index===0 ? draft.pay.ship : 0);
            ids.push(order.id);
            if (customerId) x.prepare('UPDATE item_sold_local SET notionCustomerId=? WHERE orderId=?').run(customerId,order.id);
          } else saveExtra(draft,item,data,index,customerId,now);
        }
        x.prepare('INSERT INTO invoice_batch(id,at,orders) VALUES(?,?,?)').run(key,now,JSON.stringify(ids));
      });
      if (ids.length) runSaleSync();
    } catch (error) {
      throw Error('Đã lưu CSKH, chưa ghi bán. '+error.message);
    }
    return sync(key);
  }
  return {pending,confirm,sync,recordOrder};
}

module.exports = {checkout};
