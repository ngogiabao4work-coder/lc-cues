'use strict';
/* Mẫu bài tổng theo loại hàng: món nào thuộc loại nào, caption mẫu Long đã lưu và kiểu ảnh dùng lần trước. */
const {catOf} = require('./drive');
const TYPES = ['chuoi','ngon','pha','nhay','pha nhay','bao','nguyen bo'];
const LOOK = ['style','own','tidy','max','numbers','edge','tint'];
const invalid = message => { throw Object.assign(Error(message),{http:400}); };

/* Thư mục Drive đã nối cho biết đúng loại. Chưa nối thì đoán theo tên món. */
function read(db) {
  const cats = {};
  for (const r of db.db.prepare(`SELECT i.id,i.name,d.cat FROM items i LEFT JOIN itemdir l ON l.itemId=i.id
    LEFT JOIN drivedirs d ON d.dir=l.dir WHERE i.status!='Đã bán'`).all()) {
    const type = TYPES.includes(r.cat) ? r.cat : catOf(r.name);
    if (type) cats[r.id] = type;
  }
  return {cats,...db.getSettings().postTong};
}

function save(db,store,b) {
  const kit = {...db.getSettings().postTong};
  if (b.look) {
    const look = store.tongLook(b.look);
    kit.look = Object.fromEntries(LOOK.filter(k=>k in look).map(k=>[k,look[k]]));
    kit.look.tone = !!look.tone;   // ghi cả khi tắt, vì bài mới mặc định bật
  }
  if (b.type!==undefined) {
    if (b.type!=='all' && !TYPES.includes(b.type)) invalid('Loại hàng không hợp lệ');
    const caption = String(b.caption||'').trim();
    if (caption.length>5000) invalid('Caption mẫu tối đa 5.000 ký tự.');
    kit.captions = {...kit.captions,[b.type]:caption};
    if (!caption) delete kit.captions[b.type];
  }
  db.saveSettings({postTong:kit});
  return kit;
}
module.exports = {TYPES,read,save};
