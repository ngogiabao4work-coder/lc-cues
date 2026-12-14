'use strict';
// Chặn cả lời gọi trực tiếp từ tiện ích cũ. Đường đăng duy nhất là src/web/deploy.js.
async function deployCatalog() {
  throw Object.assign(new Error('Radar đã ngừng đăng Firebase. Dùng Web → Đăng web.'), {http:410});
}
module.exports = { deployCatalog };
