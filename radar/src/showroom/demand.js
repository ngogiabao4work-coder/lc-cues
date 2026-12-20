'use strict';

const { parseQuery, recommend } = require('../web/template/assets/advisor');
const { fold } = require('../web/template/assets/catalog-tools');

// Dùng cùng quy tắc với trợ lý chọn cơ. Chỉ gửi nhóm, số lượng và mã tham chiếu
// đến Radar, không đính kèm lời nhắn hoặc liên hệ vào báo cáo.
function summarizeDemand(db, available, held) {
  const products = available ? [...available.values()] : [];
  const reserved = new Set(held);
  const stock = products.filter(p => !reserved.has(p.code));
  const contacts = new Set();
  const groups = new Map();
  const cache = new Map();
  const waiting = new Set();
  const rows = db.prepare(
    "SELECT r.id,r.contactKey,r.kind,r.code,r.message,r.budget,h.query AS reference,a.code AS target " +
    "FROM requests r LEFT JOIN huntReferences h ON h.request=r.id " +
    "LEFT JOIN alertTargets a ON a.request=r.id " +
    "WHERE r.kind IN ('hunt','alert') AND r.status IN ('new','reviewing','confirmed') " +
    "ORDER BY r.createdAt DESC,r.rowid DESC"
  );

  function add(dimension, label, row, budget, candidates, needsStock) {
    if (!label) return;
    const key = dimension + ':' + fold(label);
    if (!groups.has(key)) groups.set(key, {
      dimension, label, people:new Set(), gaps:new Set(), examples:[], codes:new Set(),
      minBudget:null, maxBudget:null
    });
    const group = groups.get(key);
    if (!group.people.has(row.contactKey) && group.examples.length < 3) group.examples.push(row.id);
    group.people.add(row.contactKey);
    if (needsStock) group.gaps.add(row.contactKey);
    if (budget) {
      group.minBudget = Math.min(group.minBudget ?? budget, budget);
      group.maxBudget = Math.max(group.maxBudget ?? budget, budget);
    }
    for (const p of candidates) if (group.codes.size < 3) group.codes.add(p.code);
  }

  for (const row of rows.iterate()) {
    contacts.add(row.contactKey);
    const alert = row.kind === 'alert';
    const source = row.target || row.code;
    // Khi mã được dùng lại, alertTargets cũ bị xóa. Không gán cây mới cho khách cũ.
    const item = (!alert || row.target) && available?.get(source);
    const query = alert ? '' : row.reference ?
      row.reference + ' ' + row.message.replace(/#K?\d+\b/gi, '') : row.message;
    const key = JSON.stringify([query, source, row.budget, alert, !!row.target]);
    if (!cache.has(key)) {
      const criteria = parseQuery(query, products);
      const max = Math.min(row.budget || Infinity, criteria.max || Infinity);
      const budget = Number.isFinite(max) ? max : null;
      const code = source || criteria.code;
      const product = item || (!alert && available?.get(code));
      const fields = product && !row.reference ? parseQuery(
        [product.type, product.brand, product.name].filter(Boolean).join(' '), products
      ) : null;
      const brands = criteria.brands.length ? criteria.brands : fields?.brands || [];
      const model = (criteria.model || fields?.model || '').toUpperCase();
      const type = criteria.type || fields?.type || '';
      const topic = [type, brands.join(' / '), model, criteria.material, criteria.joint].filter(Boolean).join(' · ');
      const specific = !!(code || topic);
      let candidates = [];
      // Khách theo dõi giá không phải đơn đặt tìm. Chỉ tổng hợp mã họ theo dõi.
      if (!alert && available && specific && !criteria.unknownJoint) {
        const options = stock.filter(p => !budget || (p.displayPrice && p.displayPrice <= budget));
        if (code && !row.reference) {
          const exact = options.filter(p=>p.code === code);
          const explicit = criteria.type || criteria.brands.length || criteria.model || criteria.material ||
            criteria.joint || criteria.min || criteria.max || criteria.weightG || criteria.tipMm || criteria.condition;
          candidates = explicit ? recommend(exact, query).results : exact;
        } else candidates = recommend(options, query).results;
      }
      const needsStock = !!available && !alert && specific && !criteria.unknownJoint && !candidates.length;
      cache.set(key,{code, brands, model, type, topic, budget, candidates, needsStock});
    }
    const {code, brands, model, type, topic, budget, candidates, needsStock} = cache.get(key);
    if (needsStock) waiting.add(row.contactKey);
    const record = (dimension,label) => add(dimension,label,row,budget,candidates,needsStock);
    record('topic',topic || (code ? '#' + code : 'Cần hỏi thêm thông số'));
    if (code) record('code','#' + code);
    for (const brand of brands) record('brand',brand);
    record('model',model);
    record('type',type);
  }

  const topics = [...groups.values()].map(group => ({
    dimension:group.dimension, label:group.label, count:group.people.size,
    waiting:group.gaps.size, minBudget:group.minBudget,maxBudget:group.maxBudget,
    examples:group.examples, codes:[...group.codes]
  })).sort((a,b) => b.waiting - a.waiting || b.count - a.count || a.label.localeCompare(b.label,'vi'));
  return {count:contacts.size,waiting:waiting.size,hasCatalog:!!available,topics};
}

module.exports = { summarizeDemand };
