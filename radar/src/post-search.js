'use strict';

const {performance}=require('node:perf_hooks');
const {strip}=require('./core');
const table='radar_post_search';
const word=(column,value)=>column+':"'+value.replaceAll('"','""')+'"';
const usable=value=>[...value].length>=3 && !value.includes('\0');

function postSearch(db) {
  let ready=false, build;
  function warm() {
    if(build) return build;
    build=initialize().catch(()=>{
      try {
        db.exec('DROP TRIGGER IF EXISTS temp.radar_text_insert; DROP TRIGGER IF EXISTS temp.radar_text_update; '+
          'DROP TRIGGER IF EXISTS temp.radar_text_delete; DROP TABLE IF EXISTS temp.'+table);
      } catch { /* Cơ sở dữ liệu đã đóng khi thoát app. */ }
      return false;
    });
    return build;
  }

  async function initialize() {
    db.function('lcr_search_fold',{deterministic:true},strip);
    const col=(row,key)=>'COALESCE('+row+'.'+key+", 'null')";
    const fold=(row,author)=>'lcr_search_fold('+col(row,'text')+" || ' ' || "+
      (author?col(row,'author')+" || ' ' || ":'')+col(row,'product')+')';
    const add=row=>'INSERT INTO '+table+'(rowid, search, keywords) SELECT '+row+'.rowid,'+fold(row,true)+','+fold(row,false);
    const drop=row=>'DELETE FROM '+table+' WHERE rowid='+row+'.rowid';
    const high=db.prepare('SELECT MAX(rowid) last FROM posts').get().last;
    db.exec('SAVEPOINT radar_text_search');
    try {
      // Cơ sở dữ liệu gốc vẫn dùng được bằng Radar cũ. Chỉ mục này thuộc phiên hiện tại.
      db.exec("CREATE VIRTUAL TABLE temp."+table+" USING fts5(search, keywords, content='', contentless_delete=1, tokenize='trigram case_sensitive 1')");
      db.exec("CREATE TEMP TRIGGER radar_text_insert AFTER INSERT ON main.posts BEGIN "+drop('NEW')+"; "+add('NEW')+"; END");
      db.exec("CREATE TEMP TRIGGER radar_text_update AFTER UPDATE OF text, author, product ON main.posts "+
        "WHEN OLD.text IS NOT NEW.text OR OLD.author IS NOT NEW.author OR OLD.product IS NOT NEW.product BEGIN "+
        drop('OLD')+"; "+add('NEW')+"; END");
      db.exec("CREATE TEMP TRIGGER radar_text_delete AFTER DELETE ON main.posts BEGIN "+drop('OLD')+"; END");
      db.exec('RELEASE radar_text_search');
    } catch (err) {
      db.exec('ROLLBACK TO radar_text_search; RELEASE radar_text_search');
      throw err;
    }

    const next=db.prepare('SELECT MAX(rowid) last FROM (SELECT rowid FROM posts WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?)');
    const clear=db.prepare('DELETE FROM '+table+' WHERE rowid>? AND rowid<=?');
    const insert=db.prepare(add('p')+' FROM main.posts p WHERE p.rowid>? AND p.rowid<=?');
    let position=Number.MIN_SAFE_INTEGER, count=100;
    while(high!==null && position<high) {
      // Cho mạng, giao diện và vòng quét cơ hội chạy giữa các đợt lập chỉ mục.
      await new Promise(resolve=>setTimeout(resolve,8));
      const start=performance.now();
      const {last}=next.get(position,high,count);
      if(last===null) break;
      db.exec('SAVEPOINT radar_text_batch');
      try {
        clear.run(position,last);
        insert.run(position,last);
        db.exec('RELEASE radar_text_batch');
      } catch (err) {
        db.exec('ROLLBACK TO radar_text_batch; RELEASE radar_text_batch');
        throw err;
      }
      position=last;
      count=Math.min(250,Math.max(12,Math.floor(count*12/Math.max(1,performance.now()-start))));
    }
    return ready=true;
  }

  const search=(q,keywords)=>{
    const parts=[];
    const text=strip(q);
    if (usable(text)) parts.push(word('search',text));
    if (keywords.length && keywords.every(usable)) parts.push('('+keywords.map(k=>word('keywords',k)).join(' OR ')+')');
    if(!parts.length) return null;
    if(!ready) { void warm(); return null; }
    return parts.join(' AND ');
  };
  search.warm=warm;
  return search;
}
module.exports={postSearch};
