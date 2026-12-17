'use strict';
const C=require('./core');
const DAY=86400e3;
function dealerKeys(db) {
  return new Set([...db.dealerSet(),...db.authorList('dealer'),...db.authorList('black')]);
}

// Tất cả người hỏi của bài, kể cả Dealer và bình luận đã xử lý.
// Người có nhiều bình luận chỉ được tính một lần trong mỗi nhóm.
function hot(db,postIds,now=Date.now(),dealers=dealerKeys(db)) {
  const map=new Map();
  if (!postIds.length) return map;
  const person="COALESCE(NULLIF(c.akey,''), NULLIF(c.cAuthorId,''), NULLIF(c.cAuthor,''),c.id)";
  const rows=db.db.prepare(`SELECT c.postId,p.intent pIntent,p.link,p.product,p.brand,p.model,p.ptype,p.price,p.region,
      p.postedApprox,p.capturedAt pAt,p.author pAuthor,p.groupName,
      COUNT(DISTINCT ${person}) FILTER(WHERE c.kind='MUA') nguoiHoi,
      COUNT(DISTINCT ${person}) FILTER(WHERE c.kind='MUA' AND c.akey IN (SELECT value FROM json_each(?))) dealerHoi,
      COUNT(DISTINCT ${person}) FILTER(WHERE c.kind IN ('NGUON','THO')) nguoiChao
    FROM comments c JOIN posts p ON p.id=c.postId
    WHERE c.postId IN (SELECT value FROM json_each(?)) GROUP BY c.postId`)
    .all(JSON.stringify([...dealers]),JSON.stringify(postIds));
  for (const r of rows) {
    r.at=r.postedApprox || r.pAt;
    const age=now-r.at;
    r.diem=10*Math.min(r.nguoiHoi,10)+(age<6*3600e3?12:age<DAY?6:0)+(r.price>0?8:0)+(r.region==='HCM'?5:0);
    map.set(r.postId,r);
  }
  return map;
}

function query(db,{kind='MUA',days=3,region='',status='new',q='',limit=300,totalOnly=false,includeDealer=false,sort='prio'}={}) {
  const now=Date.now(), search=C.strip(q).trim(), hidden=dealerKeys(db);
  const w=["c.kind!='UP'"], args=[];
  if (days>0) { w.push('c.capturedAt>?'); args.push(now-days*DAY); }
  if (region) { w.push('p.region=?'); args.push(region); }
  if (status==='new') {
    w.push("COALESCE(p.status,'') NOT IN ('xoa','xong') AND (c.kind!='MUA' OR c.capturedAt>=?)");
    args.push(now-2*DAY);
  } else if (status && status!=='all') {w.push('c.status=?');args.push(status);}
  const counts={MUA:0,NGUON:0,THO:0,KHAC:0}, groups=new Map();
  const cols=search?', c.text,c.cAuthor,p.product,p.text AS pText':'';
  // Lấy cột nhẹ để đếm và xếp cả nhóm trước khi tải nội dung.
  const candidates=db.db.prepare(`SELECT c.id,c.postId,c.akey,c.kind,c.status,c.capturedAt${cols}
    FROM comments c JOIN posts p ON p.id=c.postId WHERE ${w.join(' AND ')} ORDER BY c.capturedAt DESC`);
  let total=0;
  for(const r of candidates.iterate(...args)) {
    if (search && !C.strip([r.text,r.cAuthor,r.product,r.pText].join(' ')).includes(search)) continue;
    const visible=(status!=='new'||!r.status) && (includeDealer||!hidden.has(r.akey));
    if (visible && counts[r.kind]<5000) counts[r.kind]++;
    if (kind && kind!==r.kind) continue;
    const keepHeader=kind==='MUA' && status==='new' && !search;
    if (!visible && !keepHeader) continue;
    if (!groups.has(r.postId)) groups.set(r.postId,{postId:r.postId,latest:r.capturedAt,ids:[]});
    if (!visible) continue;
    groups.get(r.postId).ids.push(r.id);
    total++;
  }
  total=Math.min(total,5000);
  if(totalOnly) return {total};
  const stats=db.commentHot([...groups.keys()],now,hidden);
  const ordered=[...groups.values()].filter(g=>{
    const h=stats.get(g.postId);
    return g.ids.length || (h?.pIntent==='BAN' && h.nguoiHoi>=3);
  });
  ordered.sort((a,b)=>{
    const x=stats.get(a.postId),y=stats.get(b.postId);
    return (sort==='new'?b.latest-a.latest:y.diem-x.diem) || y.at-x.at || b.latest-a.latest || a.postId.localeCompare(b.postId);
  });
  const ids=ordered.flatMap(g=>g.ids).slice(0,Math.min(5000,Math.max(0,limit)));
  const rows=db.db.prepare(`SELECT c.*,p.link,p.product,p.text pText,p.groupName,p.region,p.author pAuthor,
      p.intent pIntent,p.price,p.postedApprox,p.capturedAt pAt,p.ptype,p.brand,p.model
    FROM json_each(?) j JOIN comments c ON c.id=j.value JOIN posts p ON p.id=c.postId ORDER BY j.key`).all(JSON.stringify(ids));
  for(const r of rows) r.dealer=Number(hidden.has(r.akey));
  const showing=new Set(rows.map(r=>r.postId));
  const headers=ordered.filter(g=>!g.ids.length || showing.has(g.postId)).map(g=>stats.get(g.postId));
  return {total,counts,rows,headers};
}
module.exports={dealerKeys,query,hot};
