'use strict';

// Dòng Kho "KG012 · tên" là món ký gửi số 12. Trả về 0 nếu tên không mang mã của món nào trong sổ.
const CODE = /^\s*KG0*(\d+)(?!\d)/i;
function consignRow(x, name) {
  const id = Number(CODE.exec(name)?.[1]) || 0;
  return id && x.prepare('SELECT id FROM kg_item WHERE id=?').get(id)?.id || 0;
}

function consignCode(id) {
  return 'KG' + String(id).padStart(3,'0');
}

// Bài cũ có thể chưa gắn sổ ký gửi. Khi đã gắn, sổ quyết định món còn bán được hay không.
function openConsignJobs(x) {
  const hasLedger = x.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='kg_item'").get();
  return `SELECT j.id,j.title,j.price,j.priceUp,j.images,j.active,j.status,j.itemId,
      ${hasLedger ? 'k.id' : 'NULL'} AS consignId
    FROM pjob j ${hasLedger ? 'LEFT JOIN kg_item k ON k.job=j.id' : ''}
    WHERE j.kind='kygui' AND j.archivedAt=0 AND j.status!='daban'
    ${hasLedger ? "AND (k.id IS NULL OR k.state='open')" : ''}`;
}

module.exports = { consignCode, consignRow, openConsignJobs };
