'use strict';
// Tính theo đồng nguyên. Không nhân với 1.03 để tránh vượt nhầm một mốc tròn.
function webPrice(price) {
  if (!Number.isSafeInteger(price) || price <= 0 || price > 1e12) return null;
  const rounded = step => Math.ceil(price * 103 / (100 * step)) * step;
  const high = rounded(100000);
  return high * 100 <= price * 105 ? high : rounded(50000);
}
if (typeof module === 'object' && module.exports) module.exports = { webPrice };
