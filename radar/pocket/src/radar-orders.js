import {createHash} from 'node:crypto';
import {normalizeOrder, verifyOrder} from './orders.js';
import {fail} from './store.js';
import {receipt} from './record.js';

// An item may leave the public catalog before the seller opens its order.
// Bind by the same unit key used in web/build.js, never by a reused code alone.
export function radarOrders(store, readOrder) {
  const sql = store.db;
  sql.exec(`CREATE TABLE IF NOT EXISTS pocket_units(
      unitKey TEXT PRIMARY KEY, product TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pocket_orders(
      orderId INTEGER PRIMARY KEY, unitKey TEXT NOT NULL,
      recordId INTEGER UNIQUE NOT NULL REFERENCES records(id), revision INTEGER NOT NULL);`);
  function remember() {
    const save = sql.prepare('INSERT OR REPLACE INTO pocket_units VALUES(?,?)');
    store.transaction(() => {
      for (const product of store.catalog.products) {
        if (/^[0-9a-f]{32}$/.test(product.unitKey)) save.run(product.unitKey, JSON.stringify(product));
      }
    });
  }
  function inspect(id) {
    if (!Number.isSafeInteger(id) || id <= 0) fail('Nhập số đơn trên Radar.');
    let raw;
    try { raw = readOrder(id); }
    catch { fail('Chưa đọc được đơn. Kiểm tra số đơn trên Radar.', 409); }
    if (raw?.id !== id || !raw.itemId) fail('Không xác định được cây của đơn.', 409);
    const key = createHash('sha256').update('lc-cues:unit:' + raw.itemId).digest('hex').slice(0,32);
    const link = sql.prepare('SELECT * FROM pocket_orders WHERE orderId=?').get(id);
    if (link && link.unitKey !== key) fail('Đơn đã đổi cây. Kiểm tra lại trên Radar.', 409);
    if (raw.cancelledAt > 0 && link) return {link, cancelled:true};
    const order = normalizeOrder(raw, id);
    if (link && order.revision < link.revision) fail('Phiên bản thanh toán cũ hơn sổ.', 409);
    const saved = sql.prepare('SELECT product FROM pocket_units WHERE unitKey=?').get(key);
    if (!saved) fail('Sổ chưa có ảnh và mã cây của đơn này. Hãy cập nhật kho trước khi bán.', 409);
    const product = link ? store.record(link.recordId).receipt.product : JSON.parse(saved.product);
    const input = verifyOrder(order, product, raw.itemId);
    const preview = {id, code:product.code, name:product.name, due:order.due, revision:order.revision, input};
    const stamp = createHash('sha256').update(JSON.stringify([preview,key])).digest('hex');
    return {link, key, product, preview:{...preview, stamp}};
  }
  function refresh(id, stamp) {
    return store.transaction(() => {
      const {link, key, product, preview, cancelled} = inspect(id);
      if (cancelled) {
        sql.prepare('UPDATE records SET voided=1,access=NULL,rev=rev+1 WHERE id=? AND voided=0').run(link.recordId);
        return {voided:true};
      }
      if (stamp && stamp !== preview.stamp) fail('Đơn đã thay đổi. Xem lại trước khi lưu.', 409);
      if (!link) {
        if (!stamp) fail('Xem lại đơn trước khi lưu.', 409);
        const input = preview.input;
        if (sql.prepare('SELECT 1 FROM records WHERE reference=? OR (code=? AND voided=0)').get(input.reference, input.code))
          fail('Hồ sơ trùng mã đơn hoặc mã cây. Kiểm tra lại trong Sổ Pocket.', 409);
        const result = store.insertReceipt(receipt(input,[product]));
        sql.prepare('INSERT INTO pocket_orders VALUES(?,?,?,?)').run(id,key,result.id,preview.revision);
        return {id:result.id};
      }
      const payload = JSON.stringify(receipt(preview.input,[product]));
      sql.prepare('UPDATE records SET payload=?,rev=rev+1 WHERE id=? AND payload<>?').run(payload,link.recordId,payload);
      sql.prepare('UPDATE pocket_orders SET revision=? WHERE orderId=? AND revision<>?').run(preview.revision,id,preview.revision);
      return {id:link.recordId};
    });
  }
  function check(recordId) {
    const link = sql.prepare('SELECT orderId FROM pocket_orders WHERE recordId=?').get(recordId);
    return link ? refresh(link.orderId) : null;
  }
  return {remember, inspect, refresh, check};
}
