'use strict';
const M = require('../match');
const { labels, specs } = require('./validate');
const { facebookProfile } = require('../../public/sale-input');
const { findCustomers } = require('../customer-match');

const aliases = {
  type:['Loại gậy'], brand:['Thương hiệu'], joint:['Loại ren'], condition:['Tình trạng (%)'],
  tipMm:['Size ngọn (mm)','Đường kính tẩy'], spa:['Spa','Đã qua spa'], size:['Kích cỡ bao'],
  price:['Giá bán đề xuất'], name:['Tên']
};
const fields = { ...labels, price:'Giá bán đề xuất', priceUp:'Giá up', priceWeb:'Giá web', name:'Tên' };
function column(properties, key) {
  const names = [fields[key], ...(aliases[key] || [])];
  return Object.keys(properties).find(k => names.includes(k.trim()));
}
function readSpecs(page) {
  const p = page.properties || {}, out = {};
  for (const k of Object.keys(labels)) {
    const x = p[column(p,k)];
    if (!x) continue;
    let v = x[x.type];
    if (x.type === 'rich_text') v = v.map(t => t.plain_text).join('');
    if (x.type === 'select' || x.type === 'status') v = v?.name;
    if (k === 'spa' && typeof v === 'string') v = /^(đã qua spa|đã spa)$/i.test(v) ? true : /^(chưa qua spa|chưa spa)$/i.test(v) ? false : null;
    if (['condition','tipMm'].includes(k) && typeof v === 'string') v = Number(v.replace('%','').replace(',','.'));
    if (k === 'condition' && v > 0 && v < 1) v = Math.round(v * 100);
    out[k] = v;
  }
  return { ...specs(out), updatedAt: Date.parse(page.last_edited_time) || 0 };
}
const rich = content => content ? [{type:'text',text:{content}}] : [];
function property(col, value) {
  switch (col.type) {
    case 'title': return { title: rich(value) };
    case 'rich_text': return { rich_text: rich(String(value ?? '')) };
    case 'number': return { number: value == null ? null : col.number?.format === 'percent' ? value / 100 : value };
    case 'checkbox': return { checkbox: !!value };
    case 'select': case 'status': return { [col.type]:value ? {name:value} : null };
    default: throw Error('Kiểu cột Notion chưa hỗ trợ');
  }
}
function patchFor(schema, patch) {
  const result = {}, values = specs(patch);
  for (const key of Object.keys(patch)) {
    if (!Object.hasOwn(fields,key)) throw Error('Ô không được phép sửa');
    const name = column(schema,key);
    if (!name) throw Error('Kho thiếu cột ' + fields[key] + '. Tạo cột Web rồi thử lại.');
    const col = schema[name];
    let v = values[key];
    if (key === 'priceUp' || key === 'priceWeb') {
      v = patch[key];
      if (col.type !== 'number' || col.number?.format === 'percent' ||
          (v != null && (!Number.isSafeInteger(v) || v <= 0 || v > 1e9))) throw Error('Kiểm tra cột ' + fields[key]);
    }
    if (key === 'price') {
      v = patch.price;
      if (!Number.isSafeInteger(v) || v <= 0 || v > 1e9 || col.type !== 'number' || col.number?.format === 'percent') throw Error('Kiểm tra giá bán đề xuất');
    }
    if (key === 'name' && !(v = String(patch.name || '').trim().slice(0,160))) throw Error('Nhập tên cây');
    if (v == null && patch[key] != null && patch[key] !== '') throw Error('Giá trị không hợp lệ cho ' + fields[key]);
    if (key === 'full' && col.type !== 'checkbox') throw Error('Cột Full cây cần kiểu checkbox');
    if (key === 'spa' && col.type !== 'checkbox' && v != null) v = v ? 'Đã qua spa' : 'Chưa qua spa';
    result[name] = property(col, v);
  }
  return result;
}

function connection(db, inventory, request = M.notionRequestPaced) {
  const cfg = db.getSettings(), scope = inventory.writableScope(cfg);
  if (!scope || inventory.notions?.error) throw Error('Đồng bộ Kho Notion thành công trước khi ghi');
  const source = M.notionId(cfg.notionSyncedSource), api = '/v1/data_sources/' + source;
  const call = (path, method = 'GET', body) => {
    if (inventory.writableScope() !== scope || db.getSettings().notionToken !== cfg.notionToken) throw Error('Nguồn Kho vừa đổi');
    return request(cfg.notionToken, path, method, body);
  };
  const customerApi = () => '/v1/data_sources/' + M.notionId(cfg.notionCustomerSource);
  const priceKey = cols => Object.keys(cols).find(k => ['Giá chốt LC','Giá bán','Giá Bán'].includes(k.trim()) && cols[k].type === 'number');
  const parent = data_source_id => ({ type:'data_source_id', data_source_id });
  return {
    async prepare() {
      const cols = (await call(api)).properties, add = {};
      for (const [key,name] of Object.entries(labels)) {
        if (column(cols,key)) continue;
        const type = ['condition','tipMm'].includes(key) ? 'number' : key === 'full' ? 'checkbox' : 'rich_text';
        add[name] = { [type]:{} };
      }
      if (Object.keys(add).length) await call(api,'PATCH',{properties:add});
      const customers = (await call(customerApi())).properties;
      if (!priceKey(customers)) {
        if (customers['Giá chốt LC']) throw Error('Cột Giá chốt LC trong CSKH cần kiểu số');
        await call(customerApi(),'PATCH',{properties:{'Giá chốt LC':{number:{}}}});
        add['Giá chốt LC'] = true;
      }
      return Object.keys(add);
    },
    async jobExtras(id,ref,expected,next) {
      const J=require('../job-prices'), name=J.column, url='/v1/pages/'+M.notionId(id);
      const check=async()=>{
        const page=await call(url), state=page.properties?.['Trạng Thái'];
        if(page.archived||page.in_trash||M.notionId(page.parent?.data_source_id)!==source||state&&state[state.type]?.name!=='Còn hàng')
          throw Error('Món không còn trong Kho');
        const prop=page.properties?.[name];
        if(prop && prop.type!=='rich_text')throw Error('Cột Giá phụ Radar phải có kiểu văn bản');
        const all=J.decode(J.parsePage(prop)), current=all[ref]||[];
        if(J.eq(current,next))return null;
        if(!J.eq(current,expected))throw Object.assign(Error('Giá phụ trên Notion vừa đổi. Đồng bộ Kho rồi mở lại bài.'),{http:409});
        if(next.length)all[ref]=next;else delete all[ref];
        return Object.keys(all).length?JSON.stringify(all):'';
      };
      if(await check()===null)return;
      const col=(await call(api)).properties[name];
      if(col && col.type!=='rich_text')throw Error('Cột Giá phụ Radar phải có kiểu văn bản');
      if(!col)await call(api,'PATCH',{properties:{[name]:{rich_text:{}}}});
      const content=await check();
      if(content===null)return;
      const rich_text=(content.match(/[\s\S]{1,1900}/gu)||[]).map(chunk=>({type:'text',text:{content:chunk}}));
      await call(url,'PATCH',{properties:{[name]:{rich_text}}});
      inventory.notionWrites++;
      if(await check()!==null)throw Error('Chưa xác nhận giá phụ trên Notion');
    },
    async prices(id, decide) {
      const url = '/v1/pages/' + M.notionId(id);
      const read = async () => {
        const page = await call(url);
        if (page.archived || page.in_trash || M.notionId(page.parent?.data_source_id) !== source) throw Error('Món không còn thuộc Kho');
        const state = page.properties?.['Trạng Thái'];
        if (state && state[state.type]?.name !== 'Còn hàng') throw Error('Món không còn hàng trên Notion');
        return page;
      };
      // Chỉ tạo cột thiếu sau khi kiểm tra xung đột. Đọc lại ngay trước PATCH.
      let page = await read(), patch = decide(page);
      if (!patch) return page;
      const schema = (await call(api)).properties, add = {};
      for (const key of ['priceUp','priceWeb']) {
        if (column(schema,key)) continue;
        add[fields[key]] = { number:{} };
        schema[fields[key]] = { type:'number',number:{} };
      }
      patchFor(schema,patch);
      if (Object.keys(add).length) await call(api,'PATCH',{properties:add});
      page = await read();
      patch = decide(page);
      if (!patch) return page;
      const properties = patchFor(schema,patch);
      const saved = await call(url,'PATCH',{properties});
      inventory.notionWrites++;
      const verified = saved?.properties ? saved : await read();
      const actual = M.pagePrices(verified);
      if (Object.entries(patch).some(([key,n]) => actual[key] !== n) ||
          inventory.writableScope() !== scope || db.getSettings().notionToken !== cfg.notionToken) {
        throw Error('Chưa xác nhận giá trên Notion');
      }
      return verified;
    },
    async save(id, patch, expected) {
      const url = '/v1/pages/' + M.notionId(id);
      const current = await call(url);
      if (current.archived || current.in_trash || M.notionId(current.parent?.data_source_id) !== source) throw Error('Món không còn thuộc Kho');
      if (expected && Date.parse(current.last_edited_time) !== expected) throw Error('Món vừa đổi trên Notion, tải lại trước khi lưu');
      const properties = patchFor((await call(api)).properties, patch);
      await call(url,'PATCH',{properties});
      inventory.notionWrites++;
    },
    async create(folder, beforeWrite) {
      const cols = (await call(api)).properties, name = require('../drive').stripNum(folder.name).trim();
      const dup = await call(api+'/query','POST',{filter:{property:'Tên',title:{equals:name}},page_size:1});
      if (dup.results.length || dup.has_more) throw Error('Kho đã có tên này, kiểm tra nối ảnh');
      if (beforeWrite && (cols.STT?.type !== 'unique_id' || cols['Tên']?.type !== 'title' ||
          !['status','select'].includes(cols['Trạng Thái']?.type) || name !== folder.name)) {
        throw Error('Kiểm tra cột STT, Tên và Trạng Thái trên Kho.');
      }
      const properties = patchFor(cols, folder.type ? {name, type:folder.type} : {name});
      properties['Trạng Thái'] = property(cols['Trạng Thái'], 'Còn hàng');
      if (beforeWrite) await beforeWrite();
      const page = await call('/v1/pages','POST',{parent:parent(source), properties});
      inventory.notionWrites++;
      if (beforeWrite && (page.in_trash || page.archived || M.notionId(page.parent?.data_source_id)!==source)) {
        throw Error('Chưa xác nhận được nguồn của trang vừa tạo.');
      }
      return M.notionId(page.id);
    },
    async customer(sale, beforeWrite) {
      const url = customerApi(), cols = (await call(url)).properties, key = priceKey(cols);
      if (!key) throw Error('CSKH thiếu cột giá kiểu số. Bấm Tạo cột Web trước.');
      const link = facebookProfile(sale.facebookLink)?.url;
      if (!link) throw Error('Nhập link Facebook khách để ghi CSKH');
      // Trùng khách thì lấy dòng tạo trước, giống lúc ghi bán trong Kho.
      const [page] = (await findCustomers(body => call(url+'/query','POST',body),link)).filter(p => !p.archived && !p.in_trash);
      const properties = { [key]:{number:sale.price} };
      if (page && M.notionId(page.parent?.data_source_id) !== M.notionId(cfg.notionCustomerSource)) throw Error('Kiểm tra lại nguồn CSKH');
      if (!page?.properties['Khách Hàng']?.title?.length) properties['Khách Hàng'] = {title:rich(sale.buyer)};
      if (db.getSettings().notionCustomerSource !== cfg.notionCustomerSource) throw Error('Nguồn CSKH vừa đổi. Kiểm tra lại khách.');
      beforeWrite?.(link);
      if (!page) {
        properties.Facebook = {url:link};
        if (cols['Ngày Chốt đơn ']) properties['Ngày Chốt đơn '] = {date:{start:sale.date}};
        const added = await call('/v1/pages','POST',{parent:parent(M.notionId(cfg.notionCustomerSource)), properties});
        return added.id && M.notionId(added.id);
      }
      await call('/v1/pages/'+M.notionId(page.id),'PATCH',{properties});
      return M.notionId(page.id);
    },
    async consignmentSchema() {
      const cols = (await call(api)).properties;
      M.requireNotionColumns(cols,{'Tên':'title','Giá Thu':'number','Giá Bán':'number','Ngày Bán':'date','Khách Hàng.':'relation'},'Kho Notion');
      const status = cols['Trạng Thái'];
      if (!['status','select'].includes(status?.type) || !status[status.type]?.options?.some(o=>o.name==='Đã bán')) {
        throw Error('Kiểm tra trạng thái Đã bán trong Kho Notion.');
      }
      if (M.notionId(cols['Khách Hàng.'].relation.data_source_id)!==M.notionId(cfg.notionCustomerSource)) {
        throw Error('Nguồn khách của Kho đã đổi. Đồng bộ lại Notion.');
      }
      return status.type;
    },
    async soldConsignment(line, statusType, beforeCreate, linked = '') {
      // Mỗi lần bán có mã riêng. Đọc lại cùng mã sau khi mất phản hồi tạo trang.
      const query = await call(api+'/query','POST',{filter:{property:'Tên',title:{equals:line.title}},page_size:2});
      if (query.has_more || query.results.length>1) throw Error('Trùng dòng ký gửi. Kiểm tra Kho Notion.');
      let page = query.results[0];
      if (!page) {
        beforeCreate();
        // Món đã có dòng KG đang Còn hàng thì ghi vào dòng đó, không tạo dòng thứ hai.
        const open = linked && await call('/v1/pages/'+linked);
        const reuse = open && !open.archived && !open.in_trash && M.notionId(open.parent?.data_source_id)===source;
        const target = reuse ? ['/v1/pages/'+linked,'PATCH',{}] : ['/v1/pages','POST',{parent:parent(source)}];
        page = await call(target[0],target[1],{...target[2],properties:{
          'Tên':{title:rich(line.title)}, 'Trạng Thái':{[statusType]:{name:'Đã bán'}},
          'Giá Thu':{number:line.due}, 'Giá Bán':{number:line.price}, 'Ngày Bán':{date:{start:line.date}},
          'Khách Hàng.':{relation:[{id:line.customerId}]}
        }});
        inventory.notionWrites++;
      }
      const fields=page.properties;
      if (page.archived || page.in_trash || M.notionId(page.parent?.data_source_id)!==source ||
          fields?.['Trạng Thái']?.[statusType]?.name!=='Đã bán' || fields['Giá Thu']?.number!==line.due ||
          fields['Giá Bán']?.number!==line.price || fields['Ngày Bán']?.date?.start!==line.date ||
          !fields['Khách Hàng.']?.relation?.some(c=>M.notionId(c.id)===line.customerId)) {
        throw Error('Dòng ký gửi trên Notion chưa khớp. Kiểm tra trước khi thử lại.');
      }
      return M.notionId(page.id);
    }
  };
}
module.exports = { readSpecs, patchFor, connection };
