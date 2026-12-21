'use strict';
const C = require('./core');
const M = require('./match');
const { openConsignJobs } = require('./consign-stock');
const DAY = 86400e3;
const fields = 'id, text, brand, model, ptype, price, intent, own, dupOf';
const kind = value => {
  if (/^Ngọn/.test(value)) return 'ngon';
  if (/^Nguyên/.test(value)) return 'bo';
  return ({Chuôi:'chuoi', Phá:'pha', Nhảy:'nhay', Bao:'bao'})[value] || '';
};
const types = (name, type) => {
  const result = M.typeOf(name);
  return result.length ? result : [kind(type)].filter(Boolean);
};

// Chỉ đưa tên và giá bán vào kết quả. Model chung một dòng (PS, ...) cần kiểm mã số.
function prepare(it, dict) {
  const p = C.extractProduct(it.name,dict);
  const keys = it.keysMine ? it.keys : M.autoKeys(it.name);
  const type = types(it.name,p.type);
  const digitKey = keys.some(k=>/\d/.test(k));
  return {id:it.id, name:it.name, price:it.price, jobId:it.jobId, type, brand:p.brand, model:p.model,
    re:M.keyRe(keys), digitKey, manual:!!it.keysMine};
}

function matches(p, items) {
  if (p.intent!=='MUA' || p.own!==0 || p.dupOf) return [];
  const result = [], type = kind(p.ptype);
  let normalized;
  for (const it of items) {
    const sameType = type && it.type.includes(type);
    const sameBrand = p.brand && p.brand === it.brand;
    let level;
    if (sameBrand) {
      const sameModel = it.model && it.model === p.model;
      const keyword = (it.manual || it.digitKey) && M.matchItem(it,normalized ??= M.norm(p.text || ''));
      if (keyword || (sameModel && !it.manual && (!it.digitKey || /\d/.test(it.model)))) level = 'A';
      else if (sameType) level = 'B';
    }
    if (!level && sameType && p.price>0 && it.price>0 &&
        it.price*100>=p.price*80 && it.price*100<=p.price*115) level = 'C';
    if (level) result.push({id:it.id, name:it.name, price:it.price, jobId:it.jobId, level});
  }
  return result.sort((a,b)=>a.level.localeCompare(b.level));
}

// Bộ chỉ mục tạm theo kết nối. Không ghi lại hàng nghìn dòng posts hoặc kích hoạt FTS khi kho đổi.
class StockIndex {
  constructor(store) {
    this.store=store;
    const x=this.x=store.db;
    x.exec(`CREATE TEMP TABLE radar_stock(postId TEXT PRIMARY KEY, matchLevel TEXT, matchItems TEXT) WITHOUT ROWID;
      CREATE TEMP TABLE stock_dirty(id TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TEMP TRIGGER stock_insert AFTER INSERT ON posts WHEN NEW.intent='MUA'
        BEGIN INSERT OR IGNORE INTO stock_dirty VALUES(NEW.id); END;
      CREATE TEMP TRIGGER stock_update AFTER UPDATE OF brand,model,ptype,price,intent,own,dupOf,text ON posts
        WHEN OLD.intent='MUA' OR NEW.intent='MUA'
        BEGIN INSERT OR IGNORE INTO stock_dirty VALUES(NEW.id); END;
      CREATE TEMP TRIGGER stock_delete AFTER DELETE ON posts BEGIN
        DELETE FROM radar_stock WHERE postId=OLD.id; DELETE FROM stock_dirty WHERE id=OLD.id; END;`);
    this.write=x.prepare('INSERT OR REPLACE INTO radar_stock VALUES(?,?,?)');
    this.remove=x.prepare('DELETE FROM radar_stock WHERE postId=?');
    this.get=x.prepare('SELECT * FROM radar_stock WHERE postId=?');
    this.clean=x.prepare('DELETE FROM stock_dirty WHERE id=?');
  }
  inventory() {
    const exists=name=>this.x.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    const ordered=exists('sales_order') ? new Set(this.x.prepare('SELECT itemId FROM sales_order WHERE cancelledAt=0').all().map(r=>r.itemId)) : new Set();
    const rows=this.store.itemsInStock().filter(it=>!ordered.has(it.id));
    if (exists('pjob')) {
      const consign=this.x.prepare(`SELECT id AS jobId,title AS name,price,itemId FROM (${openConsignJobs(this.x)})
        WHERE status='dang' AND active=1 ORDER BY id`).all();
      for(const j of consign) if(!ordered.has(j.itemId)) rows.push({...j,id:'kg:'+j.jobId});
    }
    return rows;
  }
  update(p) {
    const found=matches(p,this.items);
    if (found.length) this.write.run(p.id,found[0].level,JSON.stringify(found));
    else this.remove.run(p.id);
    this.clean.run(p.id);
  }
  sync(days=14,force=false) {
    const items=this.inventory(), dict=this.store.cdict();
    const stamp=JSON.stringify(items.map(it=>[it.id,it.name,it.price,it.keysMine,it.keys]));
    const since=days>0 ? Date.now()-Math.max(days,14)*DAY : 0;
    const full=force || stamp!==this.stamp || dict!==this.dict || this.since>since;
    if(full) {
      this.items=items.map(it=>prepare(it,dict));
      this.x.exec('DELETE FROM radar_stock; DELETE FROM stock_dirty');
      const rows=this.x.prepare(`SELECT ${fields} FROM posts WHERE intent='MUA' AND own=0
        AND COALESCE(dupOf,'')='' AND COALESCE(postedApprox,capturedAt)>=?`);
      for (const p of rows.iterate(since)) {
        const found=matches(p,this.items);
        if(found.length) this.write.run(p.id,found[0].level,JSON.stringify(found));
      }
      this.since=since;
      this.stamp=stamp;
      this.dict=dict;
    } else {
      for(const p of this.x.prepare(`SELECT ${fields} FROM posts WHERE id IN (SELECT id FROM stock_dirty)`).all()) this.update(p);
    }
  }
  decorate(rows) {
    for(const r of rows) {
      if (r.intent !== 'MUA' || r.dealer || r.black) continue;
      const hit=this.get.get(r.id);
      if (!hit) continue;
      r.matchLevel=hit.matchLevel;
      r.matchItems=JSON.parse(hit.matchItems);
    }
  }
}
module.exports={StockIndex,matches,prepare};
