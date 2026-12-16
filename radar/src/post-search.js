'use strict';
const {strip} = require('./core');

// Chỉ nằm trong kết nối SQLite của Radar, không đi theo bản sao DB.
// Dùng bảng thay đổi nhỏ để ghi bài không phụ thuộc vào FTS và có thể rollback.
class PostSearch {
  constructor(x) {
    this.x=x;
    this.after=0;
    this.ready=false;
    x.function('radar_text',(text,author,product)=>strip(text+' '+author+' '+product));
    x.exec("CREATE VIRTUAL TABLE temp.radar_search USING fts5(body,content='',contentless_delete=1,tokenize='trigram case_sensitive 1')");
    x.exec('CREATE TEMP TABLE radar_dirty(id INTEGER PRIMARY KEY)');
    for (const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE OF text, author, product','NEW']]) {
      x.exec('CREATE TEMP TRIGGER radar_dirty_'+ref+op[0]+' AFTER '+op+' ON main.posts BEGIN '+
        'INSERT INTO radar_dirty(id) VALUES('+ref+'.rowid) ON CONFLICT DO NOTHING; END');
    }
    this.add=x.prepare('INSERT INTO radar_search(rowid,body) SELECT rowid,radar_text(text,author,product) FROM posts WHERE rowid>? ORDER BY rowid LIMIT ?');
    this.next=x.prepare('SELECT max(r) n FROM (SELECT rowid r FROM posts WHERE rowid>? ORDER BY rowid LIMIT ?)');
    this.changed=x.prepare('SELECT 1 FROM radar_dirty LIMIT 1');
  }
  step(n=160) {
    if (this.ready) return true;
    const end=this.next.get(this.after,n).n;
    if (end==null) return this.ready=true;
    this.add.run(this.after,n);
    this.after=end;
    return false;
  }
  refresh() {
    if (!this.changed.get()) return;
    this.x.exec('SAVEPOINT sync_search');
    try {
      this.x.exec('DELETE FROM radar_search WHERE rowid IN (SELECT id FROM radar_dirty);'+
        'INSERT INTO radar_search(rowid,body) SELECT rowid,radar_text(text,author,product) FROM posts WHERE rowid IN (SELECT id FROM radar_dirty);'+
        'DELETE FROM radar_dirty; RELEASE sync_search');
    } catch (e) { this.x.exec('ROLLBACK TO sync_search; RELEASE sync_search'); throw e; }
  }
  match(q,keywords) {
    if (!this.ready) return '';
    const word=strip(q);
    const keys=String(keywords||'').split(/[,;\n]+/).map(strip).filter(Boolean);
    const simple=t=>t.length<=128 && Array.from(t).length>=3 && !/[\x00-\x1f"\uD800-\uDFFF]/u.test(t);
    const quote=t=>'"'+t+'"';
    // Từ khoá không tìm trong tên tác giả. JS vẫn so lại đúng hai trường và xử lý cụm đặc biệt.
    const parts=[];
    if (simple(word)) parts.push(quote(word));
    if (keys.length && keys.length<=16 && keys.every(k=>simple(k)&&!/\s/.test(k))) {
      parts.push('('+keys.map(quote).join(' OR ')+')');
    }
    if (!parts.length) return '';
    this.refresh();
    return parts.join(' AND ');
  }
}
function startSearch(db) {
  const next=()=>{
    try {
      if (!db.search) db.search=new PostSearch(db.db);
      if (!db.search.step()) setTimeout(next,25).unref();
    } catch {
      db.search=null;
      try { db.log('warn','Chưa tạo được chỉ mục tìm kiếm, dùng bộ lọc cũ.'); } catch {}
    }
  };
  setTimeout(next,1500).unref();
}
module.exports={PostSearch,startSearch};
