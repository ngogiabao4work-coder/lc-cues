'use strict';

// Chỉ trả vốn khi người dùng yêu cầu hiển thị trong Bảng giá.
function margins(x, rows) {
  const owned = new Map(x.prepare("SELECT id,cost FROM items WHERE status='Còn hàng'").all()
    .map(r => ['i:'+r.id,{id:r.id, cost:r.cost}]));
  for (const r of x.prepare("SELECT id,job,due FROM kg_item WHERE state='open' AND job IS NOT NULL").iterate()) {
    owned.set('k:'+r.id,{id:'kg:'+r.job,cost:r.due,kg:true});
  }
  const details = [];
  for (const r of rows) {
    const item = owned.get(r.key);
    if (!item || !['available','held'].includes(r.state)) continue;
    details.push({id:item.id, kg:!!item.kg, cost:item.cost>0?item.cost:null, age:r.age, buyers:r.buyers});
  }
  return details;
}

module.exports = {margins};
