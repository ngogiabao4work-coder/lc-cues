'use strict';
const M = require('./match');
const { catOf, stripNum } = require('./drive');

function categoryOf(name, spec) {
  const explicit = M.norm(spec?.type || '').replace(/^co /, '').trim();
  const title = M.norm(stripNum(name)).replace(/^co /, '').trim();
  const kind = catOf(explicit) || catOf(title);
  if (kind) return kind;
  if (spec?.full || /^(full|nguyen cay|co danh|danh|play)\b/.test(explicit || title)) return 'nguyen bo';
  const source = explicit + ' ' + title;
  if (/\b(shaft|can)\b/.test(source)) return 'ngon';
  if (/\bbutt\b/.test(source)) return 'chuoi';
  if (/\b(tui|case)\b/.test(source)) return 'bao';
  if (/\b(phu kien|gang tay|lo|phan|dau tay|tip|noi dai|bao ve ren|chalk)\b/.test(source)) return 'phu kien';
  return 'khac';
}
const { connection } = require('./web/notion');
const { priceVnd } = require('../public/sale-input');
const { consignCode, openConsignJobs } = require('./consign-stock');

const fields = { dang:'price', up:'priceUp', web:'priceWeb' };
const numbers = row => ({dang:row.price || null, up:row.priceUp || null, web:row.priceWeb || null});
const same = (a,b) => a && b && Object.keys(fields).every(k => (a[k] ?? null) === (b[k] ?? null));
const error = (message,http=400) => Object.assign(Error(message),{http,priceError:true});
const rounded = n => Math.max(0,Math.round(Number(n) || 0));
function priceLogger(sql) {
  const insert = sql.prepare('INSERT INTO item_price_log(itemId,oldPrice,newPrice,at,kind,[by]) VALUES(?,?,?,?,?,?)');
  return (id,before,after,by) => {
    const at = Date.now();
    if(rounded(before.price)!==rounded(after.price)||rounded(before.priceUp)!==rounded(after.priceUp))
      require('./job-prices').onChange(sql,id,before);
    for (const [kind,key] of Object.entries(fields)) {
      const a = rounded(before[key]), b = rounded(after[key]);
      if (a !== b) insert.run(id,a,b,at,kind,by);
    }
  };
}
function parse(input,kg) {
  if (!input || !Object.hasOwn(input,'up') || !kg && !Object.hasOwn(input,'web')) throw error('Nhập đủ các ô giá');
  if (kg && input.web != null) throw error('Ký gửi chỉ có giá đăng và giá up');
  const out = {};
  for (const key of Object.keys(fields)) {
    const v = input[key];
    if (key !== 'dang' && (v == null || v === '')) out[key] = null;
    else if (!(out[key] = priceVnd(v))) throw error('Kiểm tra giá '+({dang:'đăng',up:'up',web:'web'})[key]);
  }
  return out;
}
function conflict(snapshot,edited,local=false) {
  return Object.assign(error(local ? 'Giá trong Radar vừa thay đổi' : 'Giá trên Notion vừa thay đổi',409),
    { conflict:{snapshot,edited,local} });
}

function createPrices({db,inventory,settings,request}) {
  const sql = db.db;
  const available = id => !db.itemUnavailable?.(id);
  const get = id => {
    const kg = /^kg:\d+$/.test(id);
    const row = kg ? sql.prepare(openConsignJobs(sql) + ' AND j.id=?').get(Number(id.slice(3)))
      : sql.prepare("SELECT id, price, priceUp, priceWeb, webSpec FROM items WHERE id=? AND status='Còn hàng'").get(id);
    if (!row || !kg && !available(id)) throw error('Món không còn trong danh sách đang bán',409);
    return row;
  };
  const history = id => sql.prepare('SELECT oldPrice,newPrice,kind,[by],at FROM item_price_log WHERE itemId=? ORDER BY at DESC,id DESC LIMIT 5').all(id);
  function list() {
    const stock = sql.prepare("SELECT id, name, stt, price, priceUp, priceWeb, webSpec FROM items WHERE status='Còn hàng' ORDER BY stt DESC, name").all().filter(r=>available(r.id));
    // Một món có thể nằm trong nhiều bài, kể cả bài tổng. Chỉ đếm món một lần.
    const posting = new Set();
    const inStock = new Set(stock.map(row=>row.id));
    for (const job of sql.prepare("SELECT kind,itemId,members FROM pjob WHERE active=1 AND archivedAt=0 AND status!='daban' AND kind!='kygui'").all()) {
      if (job.kind !== 'tong') { posting.add(job.itemId); continue; }
      let members;
      try { members = JSON.parse(job.members || '[]'); } catch { continue; }
      if (Array.isArray(members) && members.every(m=>inStock.has(m?.itemId))) {
        for (const member of members) posting.add(member.itemId);
      }
    }
    const kg = sql.prepare(openConsignJobs(sql) + ' ORDER BY j.title').all();
    const latest = sql.prepare('SELECT at FROM item_price_log WHERE itemId=? ORDER BY at DESC,id DESC LIMIT 1');
    return [...stock,...kg].map(row => {
      const consign = typeof row.id === 'number', id = consign ? 'kg:'+row.id : row.id;
      const name = consign ? row.title : row.name;
      const spec = consign ? null : JSON.parse(row.webSpec || '{}');
      const label = consign ? 'Ký gửi' : spec?.type || name.split(' ')[0] || 'Khác';
      const image = consign && JSON.parse(row.images || '[]')[0];
      const code = consign ? (row.consignId ? consignCode(row.consignId) : 'KG'+row.id)
        : row.stt ? String(row.stt).padStart(3,'0') : '—';
      return { id, name, type:label, category:categoryOf(name,spec), code, kg:consign, posting:consign ? !!row.active : posting.has(id), ...numbers(row), at:latest.get(id)?.at || 0,
        legacy:!consign && legacy(id) || null, cover:image ? '/media/'+row.id+'/'+encodeURIComponent(image) : '' };
    });
  }

  // Chỉ bản 5.9 đọc ô cũ. Xoá cùng giao dịch SQLite sau khi Notion xác nhận.
  const legacy = id => settings?.get('item:'+id,{}).override || null;
  function commit(id,before,values,by,edited) {
    const kg = id.startsWith('kg:');
    const {dang:price,up:priceUp,web:priceWeb} = values;
    const now = Date.now();
    sql.exec('BEGIN IMMEDIATE');
    try {
      if (kg) {
        sql.prepare('UPDATE pjob SET price=?,priceUp=?,updatedAt=MAX(updatedAt+1,?) WHERE id=?').run(price,priceUp,now,before.id);
        if (before.consignId) sql.prepare('UPDATE kg_item SET asking=? WHERE id=?').run(price,before.consignId);
      } else {
        const specs = JSON.parse(before.webSpec || '{}');
        if (edited) specs.updatedAt = edited;
        sql.prepare('UPDATE items SET price=?,priceUp=?,priceWeb=?,webSpec=?,updatedAt=? WHERE id=?')
          .run(price,priceUp,priceWeb,JSON.stringify(specs),now,id);
        if (legacy(id)) {
          const {override,...rest} = settings.get('item:'+id);
          settings.set('item:'+id,rest);
        }
      }
      priceLogger(sql)(id,before,{price,priceUp,priceWeb},by);
      sql.exec('COMMIT');
    } catch (e) { sql.exec('ROLLBACK'); throw e; }
    db.invalidateItemCache?.();
    let message = by === 'notion' ? 'Đã giữ giá Notion' : 'Đã lưu lên Notion';
    if (kg) message = 'Đã lưu giá ký gửi';
    if (id.startsWith('trade:')) message = 'Đã lưu giá cây nhận đổi trên máy';
    return { ...values, at:history(id)[0]?.at || 0, edited, by, message };
  }
  async function save(id,input,{expected,resolve,migrate}={}) {
    const kg = id.startsWith('kg:'), before = get(id), known = numbers(before);
    if (migrate && legacy(id) !== input.web) return; // Một lượt lưu trước đã xử lý giá này.
    const values = parse(input,kg);
    if (expected && !same(expected,known)) {
      throw conflict(known,0,true);
    }
    if (kg || id.startsWith('trade:')) return commit(id,before,values,'app');
    let result = values, by = 'app';
    const check = page => {
      const row = get(id), remote = numbers(M.pagePrices(page));
      if (!same(numbers(row),known)) throw error('Giá vừa đổi, mở lại món để kiểm tra',409);
      const edited = Date.parse(page.last_edited_time) || 0;
      const confirmed = ['app','notion'].includes(resolve?.choice) && same(resolve.snapshot,remote) && resolve.edited === edited;
      if (confirmed && resolve.choice === 'notion') {
        result = remote;
        by = 'notion';
        return null;
      }
      if (same(values,remote)) return null; // Thử lại sau khi PATCH thành công nhưng mất phản hồi.
      // So cả giá vì Notion có thể trả cùng mốc thời gian cho hai lần sửa sát nhau.
      const pendingLegacy = legacy(id) && remote.web && remote.web !== values.web;
      if (!confirmed && (resolve || !same(known,remote) || pendingLegacy)) {
        throw conflict(remote,edited);
      }
      return migrate ? {priceWeb:values.web} : {price:values.dang,priceUp:values.up,priceWeb:values.web};
    };
    let saved;
    try {
      saved = await connection(db,inventory,request).prices(id,check);
    } catch (e) {
      if (e.priceError) throw e;
      throw error('Chưa lưu được lên Notion. Kiểm tra kết nối, quyền sửa Kho và kiểu cột số rồi thử lại.',502);
    }
    const current = get(id);
    if (!same(numbers(current),known) && !same(numbers(current),result)) throw error('Kho vừa đồng bộ, tải lại giá trước khi lưu',409);
    return commit(id,current,result,by,Date.parse(saved?.last_edited_time) || 0);
  }

  // Dùng chung một hàng đợi cho bảng, hộp thoại, Quản trị web và chuyển dữ liệu cũ.
  let tail = Promise.resolve();
  function setItemPrices(id,values,options) {
    const next = tail.then(()=>save(String(id),values,options));
    tail = next.catch(()=>{});
    return next;
  }
  async function migrateOverrides() {
    if (!settings) return;
    for (const row of sql.prepare("SELECT id,price,priceUp,priceWeb FROM items WHERE status='Còn hàng'").all()) {
      const web = legacy(row.id);
      if (!web || !available(row.id)) continue;
      const expected = numbers(row);
      try { await setItemPrices(row.id,{...expected,web},{expected,migrate:true}); }
      catch { db.log?.('warn','Còn giá web cũ chưa chuyển. Kiểm tra trong Kho → Bảng giá.'); }
    }
  }
  function detail(id) {
    const row = get(id), kg = id.startsWith('kg:');
    const {priceMx} = require('./price-sync');
    return {id,kg,...numbers(row), legacy:!kg && legacy(id) || null, history:history(id),
      preview:{first:priceMx(row.price),up:priceMx(row.priceUp || row.price)}};
  }
  return { list, detail, setItemPrices, migrateOverrides, history:id=>{get(id);return history(id);}, legacy };
}
module.exports = { createPrices, priceLogger, categoryOf };
