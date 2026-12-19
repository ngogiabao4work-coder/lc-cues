'use strict';
const {strip} = require('./core');

const { timedJob } = require('./perf');

// Chỉ mục và mốc tiến độ cùng giao dịch. Trigger bền vững bắt cả thay đổi giữa hai lần mở.
class PostSearch {
  constructor(x) {
    this.x=x;
    this.ready=false;
    x.function('radar_text',(text,author,product)=>strip(text+' '+author+' '+product));
    x.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS main.radar_search USING fts5(body,content='',contentless_delete=1,tokenize='trigram case_sensitive 1');
      CREATE TABLE IF NOT EXISTS radar_dirty(id INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS radar_search_meta(id INTEGER PRIMARY KEY CHECK(id=1),after INTEGER NOT NULL,n INTEGER NOT NULL);
      INSERT OR IGNORE INTO radar_search_meta VALUES(1,0,0);`);
    for (const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE OF text, author, product','NEW']]) {
      x.exec('CREATE TRIGGER IF NOT EXISTS radar_dirty_'+ref+op[0]+' AFTER '+op+' ON main.posts BEGIN '+
        'INSERT INTO radar_dirty(id) VALUES('+ref+'.rowid) ON CONFLICT DO NOTHING; END');
    }
    this.meta=x.prepare('SELECT after,n FROM radar_search_meta WHERE id=1');
    this.add=x.prepare('INSERT INTO radar_search(rowid,body) SELECT rowid,radar_text(text,author,product) FROM posts WHERE rowid>? AND rowid<=? ORDER BY rowid');
    this.next=x.prepare('SELECT max(r) last FROM (SELECT rowid r FROM posts WHERE rowid>? ORDER BY rowid LIMIT ?)');
    this.advance=x.prepare('UPDATE radar_search_meta SET after=?,n=n+? WHERE id=1');
    this.changed=x.prepare('SELECT 1 FROM radar_dirty LIMIT 1');
    this.after=this.meta.get().after;
  }
  atomic(fn) {
    this.x.exec('SAVEPOINT sync_search');
    try {
      fn();
      this.x.exec('RELEASE sync_search');
    } catch (e) { this.x.exec('ROLLBACK TO sync_search; RELEASE sync_search'); throw e; }
  }
  step(n=160) {
    if (this.ready) return true;
    const from=this.meta.get().after;
    const end=this.next.get(from,n).last;
    if (end==null) {
      this.refresh();
      this.after=this.meta.get().after;
      return this.ready=true;
    }
    this.atomic(()=>{
      const added=this.add.run(from,end).changes;
      this.advance.run(end,added);
      // Đoạn vừa dựng đã bao gồm các thay đổi mới nhất.
      this.x.prepare('DELETE FROM radar_dirty WHERE id>? AND id<=?').run(from,end);
    });
    this.after=end;
    return false;
  }
  refresh() {
    if (!this.changed.get()) return;
    this.atomic(()=>this.x.exec(`
      DELETE FROM radar_search WHERE rowid IN (SELECT id FROM radar_dirty);
      INSERT INTO radar_search(rowid,body) SELECT rowid,radar_text(text,author,product) FROM posts WHERE rowid IN (SELECT id FROM radar_dirty);
      UPDATE radar_search_meta SET after=MAX(after,COALESCE((SELECT MAX(rowid) FROM posts),0)),n=(SELECT COUNT(*) FROM posts) WHERE id=1;
      DELETE FROM radar_dirty;`));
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
function startSearch(db,active = () => false) {
  const start = performance.now();
  const next=()=>{
    try {
      if (!db.search) db.search=new PostSearch(db.db);
      const began = performance.now();
      if (!timedJob(db, 'post-search.step', () => db.search.step(active() ? 60 : 120))) {
        const pause = Math.min(300, Math.max(60, (performance.now() - began) * 2));
        setTimeout(next,pause).unref();
      }
      else db.log('info', 'Chỉ mục tìm kiếm: '+db.search.meta.get().n+' bài · '+Math.round(performance.now()-start)+' ms');
    } catch {
      db.search=null;
      try { db.log('warn','Chưa tạo được chỉ mục tìm kiếm, dùng bộ lọc cũ.'); } catch {}
    }
  };
  setTimeout(next,1500).unref();
}
module.exports={PostSearch,startSearch};
