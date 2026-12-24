'use strict';
const INVENTORY = '35d87e87109a4ce99f627afd801c0e49';
const CSKH = '3d56cfbac6be800ab863000b0d763cc4';
const RELATION = 'Khách Hàng.';
const CLOSED = 'Ngày Chốt đơn ';
const ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1';

function mockNotionSale() {
  const stock = {
    'Trạng Thái': { type:'select', select:{ options:[{name:'Còn hàng'},{name:'Đã bán'}] } },
    'Giá Bán': { type:'number' }, 'Ngày Bán': { type:'date' },
    [RELATION]: { id:'relation-id', type:'relation', relation:{data_source_id:CSKH} }
  };
  const customers = { 'Khách Hàng': {type:'title'}, Facebook:{type:'url'}, [CLOSED]:{type:'date'}, 'Zalo / SĐT':{type:'url'} };
  const pages = Object.create(null), calls = [], oldRelations = new Map();
  let created = 0;
  const other = {};
  function makeStock(id, source = INVENTORY, relation = []) {
    return pages[id] = { id, parent:{type:'data_source_id',data_source_id:source}, properties:{
      'Trạng Thái': {type:'select',select:{name:'Còn hàng'}}, 'Giá Bán':{type:'number',number:null},
      'Ngày Bán':{type:'date',date:null}, [RELATION]:{id:'relation-id',type:'relation',relation:relation.map(id=>({id})),has_more:false}
    } };
  }
  function makeCustomer(id, facebookLink, date = null, createdAt = '2026-10-01T00:00:00Z', name = 'Khách cũ') {
    return pages[id] = { id, created_time:createdAt, parent:{type:'data_source_id',data_source_id:CSKH}, properties:{
      'Khách Hàng':{type:'title',title:[{plain_text:name}]}, Facebook:{type:'url',url:facebookLink},
      [CLOSED]:{type:'date',date:date?{start:date}:null}, 'Zalo / SĐT':{type:'url',url:null}
    } };
  }
  function request(_token, path, method = 'GET', body) {
    calls.push({ path,method,body });
    if (path==='/v1/data_sources/'+INVENTORY) return { id:INVENTORY,properties:structuredClone(stock) };
    if (path==='/v1/data_sources/'+CSKH) {
      if (other.denied) throw Object.assign(new Error('private ntn_mock925'),{status:403});
      return {id:CSKH,properties:structuredClone(customers)};
    }
    if (path==='/v1/data_sources/'+CSKH+'/query' && method==='POST') {
      const results=Object.values(pages).filter(p=>p.parent.data_source_id===CSKH&&(body.filter.url.contains ?
        p.properties.Facebook?.url?.toLowerCase().includes(body.filter.url.contains.toLowerCase()) : p.properties.Facebook?.url===body.filter.url.equals));
      results.sort((a,b)=>Date.parse(a.created_time)-Date.parse(b.created_time));
      return {results:structuredClone(other.emptyQuery?[]:results.slice(0,body.page_size)),has_more:!other.emptyQuery&&results.length>body.page_size};
    }
    if (path==='/v1/pages' && method==='POST') {
      if(body.parent.data_source_id!==CSKH) throw new Error('Sai nguồn khách giả');
      const c=body.properties, id='c'+String(++created).padStart(31,'0');
      return structuredClone(makeCustomer(id,c.Facebook.url,c[CLOSED].date.start,'2026-12-09T00:00:00Z',c['Khách Hàng'].title[0].text.content));
    }
    const [,id,cursor]=path.match(/^\/v1\/pages\/([a-f\d]{32})\/properties\/relation-id(?:\?start_cursor=(.*))?$/)||[];
    if(id && method==='GET'){
      const all=oldRelations.get(id);
      const part=cursor?all.slice(25):all.slice(0,25);
      return {results:part.map(id=>({type:'relation',relation:{id}})),has_more:!cursor&&all.length>25,next_cursor:'more'};
    }
    const page=pages[path.split('/').at(-1)];
    if(!page) throw Object.assign(new Error('Trang giả không tìm thấy'),{status:404});
    if (method==='PATCH') {
      const update=other.unverifiedPatch&&page.parent.data_source_id===INVENTORY?structuredClone(page):page;
      if (body.in_trash) update.in_trash=true;
      for(const [k,v] of Object.entries(body.properties||{})) Object.assign(update.properties[k],v);
      if(body.properties?.[RELATION]&&update===page){
        update.properties[RELATION].has_more=false;
        oldRelations.delete(page.id);
      }
      return structuredClone(update);
    }
    return structuredClone(page);
  }
  makeStock(ITEM);
  return { stock,customers,pages,makeCustomer,makeStock,request,calls,other,oldRelations };
}
module.exports = { mockNotionSale, INVENTORY, CSKH, RELATION, CLOSED, ITEM };
